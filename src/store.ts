/**
 * The app's records in one SQLite file under the data directory: the items (what the form said,
 * the original text, the agent's session, the current result and its diff), the messages of each
 * item's conversation, and the person's accept/reject decisions per change.
 */
import { Database } from "bun:sqlite";
import type { Decision, Diff } from "../public/final.ts";
import type { Kind, Lang, Strength } from "./form.ts";
import type { Result } from "./result.ts";

/** `running`: a turn is going; `done`: the last turn ended (a result may exist); `failed`: no result. */
export type ItemStatus = "running" | "done" | "failed";

export type Item = {
  id: string;
  title: string;
  kind: Kind;
  strength: Strength;
  lang: Lang;
  hasSample: boolean;
  /** Characters in the original. */
  chars: number;
  status: ItemStatus;
  sessionId: string | null;
  /** The person's model pick (`runtime/tier`); null: the Space's default. */
  model: string | null;
  /** The runtime the session runs on; a follow-up stays on it. Null: no session yet. */
  sessionRuntime: string | null;
  /** How many results the agent has written (0: none yet). */
  version: number;
  createdAt: number;
  updatedAt: number;
};

export type MessageStatus = "done" | "running" | "failed" | "stopped";
export type Part = { k: "text" | "step"; v: string };
export type Message = {
  id: number;
  item: string;
  role: "user" | "agent";
  text: string;
  parts: Part[];
  status: MessageStatus;
  error: string | null;
  detail: string | null;
  runId: string | null;
  lastSeq: number;
  createdAt: number;
  finishedAt: number | null;
};

type ItemRow = {
  id: string; title: string; kind: string; strength: string; lang: string; has_sample: number; chars: number; original: string;
  status: string; session_id: string | null; model: string | null; session_runtime: string | null; version: number; result: string | null; diff: string | null; created_at: number; updated_at: number;
};
type MessageRow = {
  id: number; item: string; role: string; text: string; steps: string; status: string; error: string | null; detail: string | null;
  run_id: string | null; last_seq: number; created_at: number; finished_at: number | null;
};

const itemOf = (r: ItemRow): Item => ({
  id: r.id, title: r.title, kind: r.kind as Kind, strength: r.strength as Strength, lang: r.lang as Lang, hasSample: !!r.has_sample,
  chars: r.chars, status: r.status as ItemStatus, sessionId: r.session_id, model: r.model ?? null, sessionRuntime: r.session_runtime ?? null, version: r.version, createdAt: r.created_at, updatedAt: r.updated_at,
});
const messageOf = (r: MessageRow): Message => ({
  id: r.id, item: r.item, role: r.role as Message["role"], text: r.text, parts: JSON.parse(r.steps) as Part[], status: r.status as MessageStatus,
  error: r.error, detail: r.detail, runId: r.run_id, lastSeq: r.last_seq, createdAt: r.created_at, finishedAt: r.finished_at,
});

export type NewItem = Pick<Item, "id" | "title" | "kind" | "strength" | "lang" | "hasSample" | "chars"> & { original: string; model?: string | null };

/** Columns added after the first build: added in place to an older file, nothing dropped. */
const ADDED: Record<string, [string, string][]> = { items: [["model", "TEXT"], ["session_runtime", "TEXT"]] };

export class Store {
  readonly db: Database;
  constructor(path: string, private now: () => number = Date.now) {
    this.db = new Database(path, { create: true });
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS items (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, kind TEXT NOT NULL, strength TEXT NOT NULL, lang TEXT NOT NULL,
        has_sample INTEGER NOT NULL DEFAULT 0, chars INTEGER NOT NULL, original TEXT NOT NULL, status TEXT NOT NULL,
        session_id TEXT, version INTEGER NOT NULL DEFAULT 0, result TEXT, diff TEXT,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT, item TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
        role TEXT NOT NULL, text TEXT NOT NULL, steps TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL,
        error TEXT, detail TEXT, run_id TEXT, last_seq INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL, finished_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS messages_item ON messages(item, id);
      CREATE TABLE IF NOT EXISTS decisions (
        item TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE, change_id TEXT NOT NULL, state TEXT NOT NULL,
        PRIMARY KEY (item, change_id)
      );
    `);
    for (const [table, cols] of Object.entries(ADDED)) {
      const have = new Set((this.db.query(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name));
      for (const [name, type] of cols) if (!have.has(name)) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
    }
  }

  close() {
    this.db.close();
  }

  addItem(d: NewItem): Item {
    const t = this.now();
    this.db
      .query("INSERT INTO items (id, title, kind, strength, lang, has_sample, chars, original, model, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'running', ?, ?)")
      .run(d.id, d.title, d.kind, d.strength, d.lang, d.hasSample ? 1 : 0, d.chars, d.original, d.model ?? null, t, t);
    return this.item(d.id)!;
  }

  item(id: string): Item | null {
    const r = this.db.query("SELECT * FROM items WHERE id = ?").get(id) as ItemRow | null;
    return r ? itemOf(r) : null;
  }

  original(id: string): string {
    const r = this.db.query("SELECT original FROM items WHERE id = ?").get(id) as { original: string } | null;
    return r?.original ?? "";
  }

  /** The current result and its diff, or null before the first. */
  view(id: string): { result: Result; diff: Diff } | null {
    const r = this.db.query("SELECT result, diff FROM items WHERE id = ?").get(id) as { result: string | null; diff: string | null } | null;
    if (!r?.result || !r.diff) return null;
    return { result: JSON.parse(r.result) as Result, diff: JSON.parse(r.diff) as Diff };
  }

  /** Newest first. */
  items(): Item[] {
    return (this.db.query("SELECT * FROM items ORDER BY created_at DESC, rowid DESC").all() as ItemRow[]).map(itemOf);
  }

  patchItem(id: string, p: Partial<Pick<Item, "title" | "status" | "sessionId" | "model" | "sessionRuntime">>): Item {
    const sets: string[] = [];
    const vals: (string | number | null)[] = [];
    if (p.title !== undefined) sets.push("title = ?"), vals.push(p.title);
    if (p.status !== undefined) sets.push("status = ?"), vals.push(p.status);
    if (p.sessionId !== undefined) sets.push("session_id = ?"), vals.push(p.sessionId);
    if (p.model !== undefined) sets.push("model = ?"), vals.push(p.model);
    if (p.sessionRuntime !== undefined) sets.push("session_runtime = ?"), vals.push(p.sessionRuntime);
    sets.push("updated_at = ?");
    vals.push(this.now());
    this.db.query(`UPDATE items SET ${sets.join(", ")} WHERE id = ?`).run(...vals, id);
    const d = this.item(id);
    if (!d) throw new Error(`no item ${id}`);
    return d;
  }

  /**
   * A new result: stored with its diff, the version raised, and the decisions for changes that no
   * longer exist dropped (a change id is its before/after pair, so a kept pair keeps its decision).
   */
  setResult(id: string, result: Result, diff: Diff): Item {
    const keep = new Set(diff.changes.map((c) => c.id));
    this.db.transaction(() => {
      this.db.query("UPDATE items SET result = ?, diff = ?, version = version + 1, updated_at = ? WHERE id = ?").run(JSON.stringify(result), JSON.stringify(diff), this.now(), id);
      for (const r of this.db.query("SELECT change_id FROM decisions WHERE item = ?").all(id) as { change_id: string }[]) {
        if (!keep.has(r.change_id)) this.db.query("DELETE FROM decisions WHERE item = ? AND change_id = ?").run(id, r.change_id);
      }
    })();
    return this.item(id)!;
  }

  /** A diff made again (a newer algorithm) for the same result: the version stays, stale decisions go. */
  setDiff(id: string, diff: Diff) {
    const keep = new Set(diff.changes.map((c) => c.id));
    this.db.transaction(() => {
      this.db.query("UPDATE items SET diff = ? WHERE id = ?").run(JSON.stringify(diff), id);
      for (const r of this.db.query("SELECT change_id FROM decisions WHERE item = ?").all(id) as { change_id: string }[]) {
        if (!keep.has(r.change_id)) this.db.query("DELETE FROM decisions WHERE item = ? AND change_id = ?").run(id, r.change_id);
      }
    })();
  }

  decisions(id: string): Record<string, Decision> {
    const out: Record<string, Decision> = {};
    for (const r of this.db.query("SELECT change_id, state FROM decisions WHERE item = ?").all(id) as { change_id: string; state: Decision }[]) out[r.change_id] = r.state;
    return out;
  }

  /** null clears a decision. Unknown change ids are the caller's to refuse. */
  decide(id: string, d: Record<string, Decision | null>) {
    this.db.transaction(() => {
      for (const [change, state] of Object.entries(d)) {
        if (state === null) this.db.query("DELETE FROM decisions WHERE item = ? AND change_id = ?").run(id, change);
        else this.db.query("INSERT INTO decisions (item, change_id, state) VALUES (?, ?, ?) ON CONFLICT(item, change_id) DO UPDATE SET state = excluded.state").run(id, change, state);
      }
    })();
  }

  removeItem(id: string) {
    this.db.query("DELETE FROM items WHERE id = ?").run(id);
  }

  addMessage(m: { item: string; role: Message["role"]; text: string; status: MessageStatus }): Message {
    const r = this.db
      .query("INSERT INTO messages (item, role, text, status, created_at, finished_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id")
      .get(m.item, m.role, m.text, m.status, this.now(), m.status === "running" ? null : this.now()) as { id: number };
    return this.message(r.id)!;
  }

  message(id: number): Message | null {
    const r = this.db.query("SELECT * FROM messages WHERE id = ?").get(id) as MessageRow | null;
    return r ? messageOf(r) : null;
  }

  messages(item: string): Message[] {
    return (this.db.query("SELECT * FROM messages WHERE item = ? ORDER BY id").all(item) as MessageRow[]).map(messageOf);
  }

  running(item?: string): Message[] {
    const rows = item
      ? this.db.query("SELECT * FROM messages WHERE status = 'running' AND item = ? ORDER BY id").all(item)
      : this.db.query("SELECT * FROM messages WHERE status = 'running' ORDER BY id").all();
    return (rows as MessageRow[]).map(messageOf);
  }

  patchMessage(id: number, p: Partial<Pick<Message, "text" | "parts" | "runId" | "lastSeq">>): Message {
    const sets: string[] = [];
    const vals: (string | number | null)[] = [];
    if (p.text !== undefined) sets.push("text = ?"), vals.push(p.text);
    if (p.parts !== undefined) sets.push("steps = ?"), vals.push(JSON.stringify(p.parts));
    if (p.runId !== undefined) sets.push("run_id = ?"), vals.push(p.runId);
    if (p.lastSeq !== undefined) sets.push("last_seq = ?"), vals.push(p.lastSeq);
    if (sets.length) this.db.query(`UPDATE messages SET ${sets.join(", ")} WHERE id = ?`).run(...vals, id);
    return this.message(id)!;
  }

  finishMessage(id: number, status: Exclude<MessageStatus, "running">, error?: string, detail?: string): Message {
    this.db
      .query("UPDATE messages SET status = ?, error = ?, detail = ?, finished_at = ? WHERE id = ?")
      .run(status, error ?? null, detail ? detail.slice(0, 1000) : null, this.now(), id);
    return this.message(id)!;
  }
}
