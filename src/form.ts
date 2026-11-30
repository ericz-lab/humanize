/** The new-item form, the composer and the decisions, checked before anything is stored. */
import { AppError } from "./errors.ts";

export const LIMITS = { text: 20_000, sample: 5_000, message: 4_000 } as const;
export const KINDS = ["article", "email", "social", "document", "other"] as const;
export const STRENGTHS = ["light", "standard", "thorough"] as const;
export type Kind = (typeof KINDS)[number];
export type Strength = (typeof STRENGTHS)[number];
export type Lang = "zh" | "en";
/** `model`: the person's pick, `runtime/tier`; null: the Space's default. */
export type ItemForm = { text: string; kind: Kind; strength: Strength; sample: string; model: string | null };

/** A model pick: `runtime/tier` of this machine (`machine:` refused: an agent chat runs here). */
export const MODEL_PICK = /^[a-z0-9][a-z0-9_-]*\/[a-z0-9][a-z0-9._-]*$/;

/** Empty is the default (null); anything else must have the shape, at most 100 characters. */
export function parseModel(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw !== "string" || raw.length > 100 || !MODEL_PICK.test(raw.trim())) throw new AppError("model_invalid");
  return raw.trim();
}

/** With the Space's choices known, a pick must be one of them and available now; unknown choices leave it to the Space. */
export function checkModel(model: string | null | undefined, options: { value: string; unavailable?: string; machine?: string }[]): void {
  if (model == null || !options.length) return;
  if (!options.some((o) => o.value === model && !o.unavailable && !o.machine)) throw new AppError("model_invalid", 400, model);
}

export const runtimeOf = (model: string) => model.slice(0, model.indexOf("/"));

const str = (body: Record<string, unknown>, k: string) => (typeof body[k] === "string" ? (body[k] as string) : "");

/** Characters as the person counts them (code points, so an emoji is one). */
export const charCount = (s: string) => Array.from(s).length;

export function parseItemForm(raw: unknown): ItemForm {
  if (!raw || typeof raw !== "object") throw new AppError("bad_request");
  const body = raw as Record<string, unknown>;
  const text = str(body, "text").replace(/\r\n?/g, "\n").trim();
  if (!text) throw new AppError("text_missing");
  if (charCount(text) > LIMITS.text) throw new AppError("text_too_long", 400, String(LIMITS.text));
  const kind = str(body, "kind") || "other";
  if (!(KINDS as readonly string[]).includes(kind)) throw new AppError("kind_invalid");
  const strength = str(body, "strength") || "standard";
  if (!(STRENGTHS as readonly string[]).includes(strength)) throw new AppError("strength_invalid");
  const sample = str(body, "sample").replace(/\r\n?/g, "\n").trim();
  if (charCount(sample) > LIMITS.sample) throw new AppError("sample_too_long", 400, String(LIMITS.sample));
  return { text, kind: kind as Kind, strength: strength as Strength, sample, model: parseModel(body.model) };
}

/** The composer's `model`: undefined when the body has none (the item keeps its pick), null for "" (the default). */
export function parseMessageModel(body: unknown): string | null | undefined {
  if (!body || typeof body !== "object" || !("model" in body)) return undefined;
  return parseModel((body as { model?: unknown }).model);
}

export function parseMessage(body: unknown): string {
  const text = body && typeof body === "object" && typeof (body as { text?: unknown }).text === "string" ? (body as { text: string }).text.trim() : "";
  if (!text) throw new AppError("message_empty");
  if (charCount(text) > LIMITS.message) throw new AppError("message_too_long", 400, String(LIMITS.message));
  return text;
}

/**
 * Decisions: `{ decisions: { <changeId>: "accepted" | "rejected" | null } }` (null clears one), or
 * `{ all: "accepted" | "rejected" | null }` for every change of the current result.
 */
export type DecisionInput = { all?: "accepted" | "rejected" | null; decisions?: Record<string, "accepted" | "rejected" | null> };
export function parseDecisions(raw: unknown): DecisionInput {
  if (!raw || typeof raw !== "object") throw new AppError("bad_request");
  const body = raw as Record<string, unknown>;
  const ok = (v: unknown) => v === "accepted" || v === "rejected" || v === null;
  if ("all" in body) {
    if (!ok(body.all)) throw new AppError("decision_invalid");
    return { all: body.all as DecisionInput["all"] };
  }
  const d = body.decisions;
  if (!d || typeof d !== "object" || Array.isArray(d)) throw new AppError("decision_invalid");
  const out: Record<string, "accepted" | "rejected" | null> = {};
  const entries = Object.entries(d as Record<string, unknown>);
  if (!entries.length || entries.length > 5000) throw new AppError("decision_invalid");
  for (const [k, v] of entries) {
    if (!/^[a-z0-9]{1,16}$/.test(k) || !ok(v)) throw new AppError("decision_invalid", 400, k);
    out[k] = v as "accepted" | "rejected" | null;
  }
  return { decisions: out };
}

/** Which skill: Chinese when Han characters are at least 40% of the letters (Han + Latin), else English. */
export function detectLang(text: string): Lang {
  const han = (text.match(/\p{Script=Han}/gu) ?? []).length;
  const latin = (text.match(/\p{Script=Latin}/gu) ?? []).length;
  if (!han) return "en";
  return han / (han + latin) >= 0.4 ? "zh" : "en";
}

/** The first words of the text, as the item's title. */
export function titleFromText(text: string): string {
  const line = text.split("\n").map((l) => l.replace(/^[#>*\-\s]+/, "").trim()).find(Boolean) ?? "";
  const chars = Array.from(line);
  if (/\p{Script=Han}/u.test(line.slice(0, 20))) return chars.length > 24 ? `${chars.slice(0, 23).join("")}…` : line;
  const words = line.split(/\s+/);
  let out = "";
  for (const w of words) {
    if ((out + " " + w).trim().length > 56) return `${out}…`;
    out = (out + " " + w).trim();
    if (out.split(" ").length >= 9 && words.length > 9) return `${out}…`;
  }
  return out;
}
