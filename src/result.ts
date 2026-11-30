/**
 * result.json, as the agent writes it, checked before the page sees it:
 * `{ language, edited, patterns: [{ name, count, example }], notes }`.
 * `edited` must be a non-empty string not wildly longer than the original (at most twice as long
 * plus 400 characters); patterns and notes are tidied (bad entries dropped, lengths capped) rather
 * than refused, because they only describe the edit.
 */
import type { Lang } from "./form.ts";

export type Pattern = { name: string; count: number; example: string };
export type Result = { language: Lang; edited: string; patterns: Pattern[]; notes: string };

export type Checked = { ok: true; result: Result } | { ok: false; reason: string };

const cap = (s: string, n: number) => (Array.from(s).length > n ? `${Array.from(s).slice(0, n - 1).join("")}…` : s);

export function maxEditedLength(original: string): number {
  return Array.from(original).length * 2 + 400;
}

export function checkResult(raw: string, original: string, lang: Lang): Checked {
  let v: unknown;
  try {
    v = JSON.parse(raw.replace(/^﻿/, ""));
  } catch (e) {
    return { ok: false, reason: `not JSON: ${(e as Error).message}` };
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return { ok: false, reason: "not a JSON object" };
  const o = v as Record<string, unknown>;
  if (typeof o.edited !== "string" || !o.edited.trim()) return { ok: false, reason: "edited is missing or empty" };
  const edited = o.edited.replace(/\r\n?/g, "\n").trim();
  if (Array.from(edited).length > maxEditedLength(original)) return { ok: false, reason: "edited is far longer than the original" };
  const patterns: Pattern[] = [];
  if (Array.isArray(o.patterns)) {
    for (const p of o.patterns as unknown[]) {
      if (!p || typeof p !== "object") continue;
      const q = p as Record<string, unknown>;
      if (typeof q.name !== "string" || !q.name.trim()) continue;
      const count = typeof q.count === "number" && Number.isFinite(q.count) ? Math.max(1, Math.min(999, Math.round(q.count))) : 1;
      patterns.push({ name: cap(q.name.trim(), 80), count, example: typeof q.example === "string" ? cap(q.example.trim(), 200) : "" });
      if (patterns.length >= 40) break;
    }
  }
  const notes = typeof o.notes === "string" ? cap(o.notes.trim(), 2000) : "";
  // The server decided the language from the text; the agent's word does not change it.
  return { ok: true, result: { language: lang, edited, patterns, notes } };
}
