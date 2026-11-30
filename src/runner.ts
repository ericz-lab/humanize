/**
 * The items and their conversations with the editor agent: create an item from the form, send a
 * follow-up into the same session, retry a failed turn, read each run's events into its message,
 * check result.json when a run ends, stop, delete, attach again at boot to runs that were going,
 * and the person's decisions. Everything that changes goes out to the page's event stream.
 *
 * A turn succeeds when it leaves a valid result.json written during the turn, whatever the run's
 * last event says (on Codex a finished run can end with "stream ended without turn.completed").
 */
import { mkdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { counts, finalText, type Counts, type Decision, type Diff } from "../public/final.ts";
import { DIFF_VERSION, diffTexts } from "./diff.ts";
import { AppError } from "./errors.ts";
import { charCount, checkModel, detectLang, runtimeOf, titleFromText, type DecisionInput, type ItemForm } from "./form.ts";
import { firstMessage, followUpMessage, freshMessage } from "./prompt.ts";
import { checkResult, type Result } from "./result.ts";
import { parseEvent, SpaceError, type ModelChoices, type RunStream, type Space } from "./space.ts";
import type { Item, Message, Part, Store } from "./store.ts";

export type View = { result: Result; diff: Diff; decisions: Record<string, Decision>; counts: Counts; final: string };
export type LiveEvent =
  | { type: "item"; item: Item }
  | { type: "message"; message: Message }
  | { type: "decisions"; id: string; decisions: Record<string, Decision> }
  | { type: "gone"; id: string };

export const ITEM_ID = /^[a-z0-9]{12}$/;
const MAX_PARTS = 400;

export function newId(): string {
  const a = "abcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => a[b % a.length]).join("");
}

export class Runner {
  private listeners = new Set<(e: LiveEvent) => void>();
  private reading = new Set<number>();
  /** When each running agent message's turn began (ms), to tell a fresh result.json from an old one. */
  private began = new Map<number, number>();
  readonly pending = new Set<Promise<void>>();
  private retryMs: number;
  private modelCache: { at: number; value: ModelChoices } | null = null;

  constructor(
    readonly store: Store,
    readonly dataDir: string,
    readonly space: Space | null,
    readonly agent = "editor",
    opts: { retryMs?: number } = {},
  ) {
    this.retryMs = opts.retryMs ?? 1000;
  }

  /**
   * The editor's model choices on this machine, as the Space lists them, kept 30 s. Without a Space,
   * or when it does not answer: none (`stale` then), and a pick is left for the Space to judge.
   */
  async models(): Promise<ModelChoices & { stale?: true }> {
    if (!this.space) return { options: [], defaultRuntime: null };
    const c = this.modelCache;
    if (c && Date.now() - c.at < 30_000) return c.value;
    try {
      const value = await this.space.models(this.agent);
      this.modelCache = { at: Date.now(), value };
      return value;
    } catch {
      return { options: [], defaultRuntime: null, stale: true };
    }
  }

  dir(id: string): string {
    if (!ITEM_ID.test(id)) throw new AppError("not_found", 404);
    return join(this.dataDir, "items", id);
  }

  subscribe(fn: (e: LiveEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(e: LiveEvent) {
    for (const fn of this.listeners) {
      try {
        fn(e);
      } catch {
        // a closed stream
      }
    }
  }
  private emitItem(d: Item) {
    this.emit({ type: "item", item: d });
  }
  private emitMessage(m: Message) {
    this.emit({ type: "message", message: m });
  }

  must(id: string): Item {
    const d = ITEM_ID.test(id) ? this.store.item(id) : null;
    if (!d) throw new AppError("not_found", 404);
    return d;
  }

  /** The current result with the diff, the decisions, their counts and the final text; null before the first. */
  view(id: string): View | null {
    const v = this.store.view(id);
    if (!v) return null;
    const decisions = this.store.decisions(id);
    return { ...v, decisions, counts: counts(v.diff, decisions), final: finalText(v.diff, decisions) };
  }

  async create(form: ItemForm): Promise<{ item: Item; message: Message }> {
    if (!this.space) throw new AppError("space_unavailable", 503);
    const choices = await this.models();
    checkModel(form.model, choices.options);
    const id = newId();
    const dir = this.dir(id);
    await mkdir(dir, { recursive: true });
    await Bun.write(join(dir, "original.txt"), form.text);
    if (form.sample) await Bun.write(join(dir, "sample.txt"), form.sample);
    const item = this.store.addItem({
      id, title: titleFromText(form.text), kind: form.kind, strength: form.strength, lang: detectLang(form.text),
      hasSample: !!form.sample, chars: charCount(form.text), original: form.text, model: form.model,
    });
    this.store.addMessage({ item: id, role: "user", text: form.text, status: "done" });
    const reply = this.store.addMessage({ item: id, role: "agent", text: "", status: "running" });
    this.emitItem(item);
    const m = await this.start(item, reply, firstMessage(item, dir), undefined, form.model ? runtimeOf(form.model) : choices.defaultRuntime);
    return { item: this.store.item(id)!, message: m };
  }

  /**
   * A follow-up from the composer. `model`: undefined keeps the item's pick, null is the Space's
   * default, a `runtime/tier` sets it. A session stays on the runtime it started on: a pick on
   * another runtime is refused (`runtime_switch`), another tier of the same runtime is fine.
   */
  async send(id: string, text: string, model?: string | null): Promise<Message> {
    if (!this.space) throw new AppError("space_unavailable", 503);
    let item = this.must(id);
    if (this.store.running(id).length) throw new AppError("busy", 409);
    if (model !== undefined) {
      const choices = await this.models();
      checkModel(model, choices.options);
      const runtime = model ? runtimeOf(model) : choices.defaultRuntime;
      if (item.sessionId && item.sessionRuntime && runtime && runtime !== item.sessionRuntime) throw new AppError("runtime_switch", 409, item.sessionRuntime);
      if (model !== item.model) item = this.store.patchItem(id, { model });
    }
    const user = this.store.addMessage({ item: id, role: "user", text, status: "done" });
    this.emitMessage(user);
    return this.turn(item, text);
  }

  /** The last turn again, after it failed: the form's turn, or the last follow-up. */
  async retry(id: string): Promise<Message> {
    if (!this.space) throw new AppError("space_unavailable", 503);
    const item = this.must(id);
    if (this.store.running(id).length) throw new AppError("busy", 409);
    const msgs = this.store.messages(id);
    const last = msgs[msgs.length - 1];
    if (!last || last.role !== "agent" || last.status === "done") throw new AppError("nothing_to_retry", 409);
    const users = msgs.filter((m) => m.role === "user");
    const lastUser = users[users.length - 1];
    if (!lastUser) throw new AppError("nothing_to_retry", 409);
    return this.turn(item, users.length === 1 ? null : lastUser.text);
  }

  /** One turn: `text` null is the form's turn (again). */
  private async turn(item: Item, text: string | null): Promise<Message> {
    const dir = this.dir(item.id);
    const reply = this.store.addMessage({ item: item.id, role: "agent", text: "", status: "running" });
    this.emitItem(this.store.patchItem(item.id, { status: "running" }));
    const session = item.sessionId ?? undefined;
    let message: string;
    if (text === null) message = firstMessage(item, dir);
    else if (!session) message = freshMessage(item, dir, text);
    else message = followUpMessage(item, dir, text);
    const runtime = session ? null : item.model ? runtimeOf(item.model) : (await this.models()).defaultRuntime;
    return this.start(item, reply, message, session, runtime);
  }

  /** `runtime`: for a new session, the runtime it will run on (recorded; a follow-up stays on it). */
  private async start(item: Item, reply: Message, message: string, sessionId: string | undefined, runtime: string | null): Promise<Message> {
    this.emitMessage(reply);
    this.began.set(reply.id, Date.now());
    let run: RunStream;
    try {
      run = await this.space!.chat(this.agent, { message, ...(sessionId ? { sessionId } : {}), ...(item.model ? { model: item.model } : {}), permissionMode: "bypassPermissions" });
    } catch (e) {
      const busy = e instanceof SpaceError && e.status === 409;
      const done = this.store.finishMessage(reply.id, "failed", busy ? "busy" : "chat_failed", (e as Error).message);
      this.began.delete(reply.id);
      this.emitMessage(done);
      this.emitItem(this.store.patchItem(item.id, { status: item.version ? "done" : "failed" }));
      return done;
    }
    if (!sessionId && runtime) this.emitItem(this.store.patchItem(item.id, { sessionRuntime: runtime }));
    const m = this.store.patchMessage(reply.id, { runId: run.runId });
    this.emitMessage(m);
    this.read(m.id, run);
    return m;
  }

  private read(id: number, first: RunStream | null) {
    if (this.reading.has(id)) return;
    this.reading.add(id);
    const p = this.consume(id, first).finally(() => {
      this.reading.delete(id);
      this.pending.delete(p);
    });
    this.pending.add(p);
  }

  /**
   * result.json after a turn: `fresh` when it was written during the turn; then checked. A valid
   * new result is stored (the one before kept as result-<n>.json); an invalid one is replaced by
   * the last valid result, so the page and the next turn see that one.
   */
  async collect(id: string, since: number): Promise<{ state: "new" | "none" } | { state: "invalid"; reason: string }> {
    const dir = this.dir(id);
    const original = this.store.original(id);
    // The agent must not touch original.txt; if it did, the server's copy wins.
    const onDisk = await Bun.file(join(dir, "original.txt")).text().catch(() => null);
    if (onDisk !== original) await Bun.write(join(dir, "original.txt"), original);
    const path = join(dir, "result.json");
    const st = await stat(path).catch(() => null);
    if (!st || st.mtimeMs < since - 2000) return { state: "none" };
    const item = this.must(id);
    const prev = this.store.view(id);
    const checked = checkResult(await Bun.file(path).text(), original, item.lang);
    if (!checked.ok) {
      if (prev) await Bun.write(path, `${JSON.stringify(prev.result, null, 2)}\n`);
      return { state: "invalid", reason: checked.reason };
    }
    if (prev) await Bun.write(join(dir, `result-${item.version}.json`), `${JSON.stringify(prev.result, null, 2)}\n`);
    const next = this.store.setResult(id, checked.result, diffTexts(original, checked.result.edited));
    this.emitItem(next);
    this.emit({ type: "decisions", id, decisions: this.store.decisions(id) });
    return { state: "new" };
  }

  private async consume(id: number, first: RunStream | null): Promise<void> {
    const start = this.store.message(id);
    if (!start) return;
    const itemId = start.item;
    const since = this.began.get(id) ?? start.createdAt;
    const seen = new Set<string>();
    let run = first;
    let error = "";
    let status = "";
    let ended = false;
    for (let attempt = 0; attempt < 5 && !ended; attempt++) {
      const m = this.store.message(id);
      if (!m || m.status !== "running" || !m.runId) return;
      if (!run) {
        if (attempt > 0) await Bun.sleep(this.retryMs * attempt);
        try {
          run = await this.space!.attach(this.agent, m.runId, m.lastSeq);
        } catch (e) {
          if (e instanceof SpaceError && e.status === 404) {
            error = "interrupted";
            break;
          }
          continue;
        }
      }
      try {
        for await (const ev of run.events) {
          const cur = this.store.message(id);
          if (!cur) return;
          const p = parseEvent(ev.data);
          const patch: Parameters<Store["patchMessage"]>[1] = {};
          if (ev.seq !== null) patch.lastSeq = ev.seq;
          if (p.session) {
            const d = this.store.item(itemId);
            if (d && d.sessionId !== p.session) this.store.patchItem(itemId, { sessionId: p.session });
          }
          let parts: Part[] | null = null;
          if (p.text) {
            parts = [...cur.parts, { k: "text", v: p.text }];
            patch.text = cur.text ? `${cur.text}\n\n${p.text}` : p.text;
          }
          if (p.step && !(p.stepId && seen.has(p.stepId))) {
            if (p.stepId) seen.add(p.stepId);
            parts = [...(parts ?? cur.parts), { k: "step", v: p.step }];
          }
          if (p.result && !cur.text && !patch.text) {
            parts = [...(parts ?? cur.parts), { k: "text", v: p.result }];
            patch.text = p.result;
          }
          if (parts) patch.parts = parts.slice(-MAX_PARTS);
          // The Space's error event ends the run: nothing to attach to again.
          if (p.error) {
            error = p.error;
            status = p.status ?? status;
            ended = true;
          }
          if (p.done) ended = true;
          const keys = Object.keys(patch);
          if (keys.length === 1 && keys[0] === "lastSeq") this.store.patchMessage(id, patch);
          else if (keys.length) this.emitMessage(this.store.patchMessage(id, patch));
        }
      } catch {
        // the stream broke; attach again below
      }
      run = null;
    }
    this.began.delete(id);
    const m = this.store.message(id);
    if (!m || m.status !== "running") return;
    if (!this.store.item(itemId)) return;
    const got = await this.collect(itemId, since).catch((e) => ({ state: "invalid" as const, reason: (e as Error).message }));
    let done: Message;
    if (got.state === "new") done = this.store.finishMessage(id, "done");
    else if (got.state === "invalid") done = this.store.finishMessage(id, "failed", "result_invalid", got.reason);
    else if (status === "stopped") done = this.store.finishMessage(id, "stopped");
    else if (error === "interrupted") done = this.store.finishMessage(id, "failed", "interrupted");
    else if (ended && !error) done = this.store.finishMessage(id, "failed", "no_result");
    else done = this.store.finishMessage(id, "failed", "chat_failed", error || "the event stream closed before the run ended");
    this.emitMessage(done);
    const item = this.store.item(itemId);
    if (item) this.emitItem(this.store.patchItem(itemId, { status: item.version ? "done" : "failed" }));
  }

  /** At boot: diffs made by an older version of src/diff.ts are made again from the stored result. */
  refreshDiffs(): number {
    let n = 0;
    for (const item of this.store.items()) {
      const v = this.store.view(item.id);
      if (!v || v.diff.v === DIFF_VERSION) continue;
      this.store.setDiff(item.id, diffTexts(this.store.original(item.id), v.result.edited));
      n++;
    }
    return n;
  }

  /** At boot: attach again to the runs that were going when the process stopped. */
  resume(): number {
    let n = 0;
    for (const m of this.store.running()) {
      if (!this.space || !m.runId) {
        this.emitMessage(this.store.finishMessage(m.id, "failed", this.space ? "interrupted" : "space_unavailable"));
        const d = this.store.item(m.item);
        if (d) this.store.patchItem(d.id, { status: d.version ? "done" : "failed" });
        continue;
      }
      this.began.set(m.id, m.createdAt);
      this.read(m.id, null);
      n++;
    }
    return n;
  }

  async stop(id: string): Promise<boolean> {
    this.must(id);
    const m = this.store.running(id)[0];
    if (!m) return false;
    if (this.space && m.runId) {
      try {
        await this.space.stop(this.agent, m.runId);
        return true;
      } catch {
        // the run is gone: close the message here
      }
    }
    this.emitMessage(this.store.finishMessage(m.id, "stopped"));
    const d = this.store.item(id)!;
    this.emitItem(this.store.patchItem(id, { status: d.version ? "done" : "failed" }));
    return true;
  }

  async remove(id: string): Promise<void> {
    this.must(id);
    await this.stop(id).catch(() => false);
    this.store.removeItem(id);
    await rm(this.dir(id), { recursive: true, force: true });
    this.emit({ type: "gone", id });
  }

  /** Accept or reject changes of the current result (null: undecided again). */
  decide(id: string, input: DecisionInput): View {
    this.must(id);
    const v = this.store.view(id);
    if (!v) throw new AppError("no_result", 409);
    const ids = new Set(v.diff.changes.map((c) => c.id));
    let d: Record<string, Decision | null>;
    if (input.all !== undefined) d = Object.fromEntries([...ids].map((c) => [c, input.all!]));
    else {
      d = input.decisions ?? {};
      for (const k of Object.keys(d)) if (!ids.has(k)) throw new AppError("decision_invalid", 400, k);
    }
    this.store.decide(id, d);
    const decisions = this.store.decisions(id);
    this.emit({ type: "decisions", id, decisions });
    return this.view(id)!;
  }
}
