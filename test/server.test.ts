import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { apiRoutes, downloadName, downloadNameUtf8, sameOrigin } from "../src/api.ts";
import { AppError } from "../src/errors.ts";
import { detectLang, parseDecisions, parseItemForm, parseMessage, titleFromText } from "../src/form.ts";
import { firstMessage, followUpMessage } from "../src/prompt.ts";
import { checkResult } from "../src/result.ts";
import { Runner } from "../src/runner.ts";
import { parseEvent, sseEvents, spaceClient, toolLine, SpaceError, type ChatStart, type RunStream, type Space } from "../src/space.ts";
import { Store } from "../src/store.ts";
import { escapeHtml, renderMarkdown } from "../public/md.ts";

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), "humanize-test-"));
});
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

const enc = (chunks: string[]) =>
  new ReadableStream<Uint8Array>({
    start(c) {
      for (const s of chunks) c.enqueue(new TextEncoder().encode(s));
      c.close();
    },
  });
async function collect<T>(it: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const x of it) out.push(x);
  return out;
}
const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof AppError ? e.code : String(e);
  }
  return null;
};

describe("SSE and events", () => {
  test("sseEvents splits blocks across chunks and keeps ids", async () => {
    const evs = await collect(sseEvents(enc(["id: 1\ndata: {\"a\":1}\n\n: keep", "alive\n\nid: 2\nda", "ta: {\"b\":2}\n\n"])));
    expect(evs).toEqual([
      { seq: 1, data: '{"a":1}' },
      { seq: 2, data: '{"b":2}' },
    ]);
  });
  test("parseEvent reads init, assistant text and tools, result, error, done", () => {
    expect(parseEvent('{"type":"system","subtype":"init","session_id":"s1"}')).toEqual({ session: "s1" });
    const a = parseEvent(JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: " Hi " }, { type: "tool_use", id: "t1", name: "Write", input: { file_path: "/x/items/abc/result.json" } }] } }));
    expect(a).toEqual({ text: "Hi", step: "Writing result.json", stepId: "t1" });
    expect(parseEvent('{"type":"result","session_id":"s2","is_error":false,"result":"done"}')).toEqual({ session: "s2", result: "done" });
    expect(parseEvent('{"type":"error","error":"boom","status":"stopped"}')).toEqual({ error: "boom", status: "stopped" });
    expect(parseEvent('{"type":"done"}')).toEqual({ done: true });
    expect(parseEvent("nope")).toEqual({});
  });
  test("toolLine", () => {
    expect(toolLine("Read", { file_path: "/a/b/original.txt" })).toBe("Reading original.txt");
    expect(toolLine("Bash", { command: "zsh -lc 'ls /data/items/x'" })).toBe("Running ls x");
  });
  test("spaceClient sends the token, permission mode and reads the run id", async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    const fetcher = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return new Response(enc(["id: 1\ndata: {\"type\":\"done\"}\n\n"]), { headers: { "x-run-id": "r1" } });
    }) as unknown as typeof fetch;
    const c = spaceClient("http://space/", "tok", "humanize", fetcher);
    const run = await c.chat("editor", { message: "m", permissionMode: "bypassPermissions" });
    expect(run.runId).toBe("r1");
    expect(seen!.url).toBe("http://space/api/agents/humanize/editor/chat");
    expect((seen!.init.headers as Record<string, string>).authorization).toBe("Bearer tok");
    expect(JSON.parse(String(seen!.init.body))).toEqual({ message: "m", permissionMode: "bypassPermissions" });
  });
  test("spaceClient turns a refusal into a SpaceError with the Space's words", async () => {
    const fetcher = (async () => Response.json({ error: "session busy" }, { status: 409 })) as unknown as typeof fetch;
    const err = await spaceClient("http://s", "t", "humanize", fetcher).chat("editor", { message: "m" }).catch((e) => e);
    expect(err).toBeInstanceOf(SpaceError);
    expect(err.status).toBe(409);
    expect(err.message).toBe("session busy");
  });
});

describe("form", () => {
  test("parseItemForm: defaults, limits, choices", () => {
    expect(parseItemForm({ text: "  Hello\r\nthere " })).toEqual({ text: "Hello\nthere", kind: "other", strength: "standard", sample: "", model: null });
    expect(code(() => parseItemForm({ text: "  " }))).toBe("text_missing");
    expect(code(() => parseItemForm({ text: "x".repeat(20_001) }))).toBe("text_too_long");
    expect(parseItemForm({ text: "字".repeat(20_000) }).text.length).toBe(20_000);
    expect(code(() => parseItemForm({ text: "a", kind: "poem" }))).toBe("kind_invalid");
    expect(code(() => parseItemForm({ text: "a", strength: "max" }))).toBe("strength_invalid");
    expect(code(() => parseItemForm({ text: "a", sample: "s".repeat(5001) }))).toBe("sample_too_long");
    expect(code(() => parseItemForm(null))).toBe("bad_request");
  });
  test("parseMessage and parseDecisions", () => {
    expect(parseMessage({ text: " more casual " })).toBe("more casual");
    expect(code(() => parseMessage({ text: "" }))).toBe("message_empty");
    expect(code(() => parseMessage({ text: "x".repeat(4001) }))).toBe("message_too_long");
    expect(parseDecisions({ all: "rejected" })).toEqual({ all: "rejected" });
    expect(parseDecisions({ decisions: { abc: "accepted", def: null } })).toEqual({ decisions: { abc: "accepted", def: null } });
    expect(code(() => parseDecisions({ all: "maybe" }))).toBe("decision_invalid");
    expect(code(() => parseDecisions({ decisions: { "../x": "accepted" } }))).toBe("decision_invalid");
    expect(code(() => parseDecisions({ decisions: {} }))).toBe("decision_invalid");
  });
  test("detectLang by the share of Han characters", () => {
    expect(detectLang("This is English.")).toBe("en");
    expect(detectLang("这是一段中文，里面有 API 和 ai-space 两个词。")).toBe("zh");
    expect(detectLang("A long English paragraph that mentions 中文 once in passing.")).toBe("en");
  });
  test("titleFromText: first words", () => {
    expect(titleFromText("# In today's fast-paced world, communication plays a pivotal role in shaping success.")).toBe("In today's fast-paced world, communication plays a…");
    expect(titleFromText("短标题")).toBe("短标题");
    expect(Array.from(titleFromText("在当今快速发展的时代背景下，人工智能技术正在深刻地改变着我们的生活")).length).toBe(24);
  });
});

describe("result.json", () => {
  const orig = "The original text, a few words long.";
  test("valid result, tidied", () => {
    const r = checkResult(JSON.stringify({ language: "zh", edited: " Edited text. ", patterns: [{ name: "Rule of three", count: 2.4, example: "a, b, c" }, { name: "" }, "junk", { name: "Dashes" }], notes: "Changed two things." }), orig, "en");
    expect(r).toEqual({ ok: true, result: { language: "en", edited: "Edited text.", patterns: [{ name: "Rule of three", count: 2, example: "a, b, c" }, { name: "Dashes", count: 1, example: "" }], notes: "Changed two things." } });
  });
  test("invalid results name the reason", () => {
    expect(checkResult("{not json", orig, "en")).toMatchObject({ ok: false });
    expect(checkResult("[]", orig, "en")).toEqual({ ok: false, reason: "not a JSON object" });
    expect(checkResult(JSON.stringify({ edited: "  " }), orig, "en")).toEqual({ ok: false, reason: "edited is missing or empty" });
    expect(checkResult(JSON.stringify({ edited: "x".repeat(2000) }), orig, "en")).toEqual({ ok: false, reason: "edited is far longer than the original" });
  });
});

describe("prompts", () => {
  const item = { id: "abcdefghijkl", title: "t", kind: "email", strength: "light", lang: "zh", hasSample: true, chars: 10, status: "running", sessionId: null, model: null, sessionRuntime: null, version: 0, createdAt: 0, updatedAt: 0 } as const;
  test("first message names the directory, skill, form answers and the result shape", () => {
    const m = firstMessage(item, "/d/items/x");
    expect(m.startsWith("[Humanize]")).toBe(true);
    expect(m).toContain("Item directory (absolute; write only here): /d/items/x");
    expect(m).toContain("/d/items/x/original.txt");
    expect(m).toContain("humanizer-zh (skills/humanizer-zh/SKILL.md)");
    expect(m).toContain("an email");
    expect(m).toContain("How strongly to edit: light.");
    expect(m).toContain("/d/items/x/sample.txt");
    expect(m).toContain("/d/items/x/result.json");
    expect(m).toContain('"patterns"');
    expect(m).toContain("do not ask anything");
    expect(m.length).toBeLessThan(20_000);
  });
  test("English text names the English skill, no sample", () => {
    const m = firstMessage({ ...item, lang: "en", hasSample: false }, "/d");
    expect(m).toContain("humanizer (skills/humanizer/SKILL.md)");
    expect(m).toContain("No sample");
  });
  test("follow-up wraps the person's words and asks for a whole new result", () => {
    const m = followUpMessage(item, "/d", "keep the first sentence");
    expect(m).toContain("<<<\nkeep the first sentence\n>>>");
    expect(m).toContain("new /d/result.json");
  });
});

/** A Space that plays a script per turn; `act` runs before the events (the agent's writes). */
type Turn = { act?: (body: ChatStart) => Promise<void> | void; events: unknown[] };
function scripted(turns: Turn[]) {
  const calls: ChatStart[] = [];
  const space: Space = {
    async chat(_agent, body) {
      calls.push(body);
      const t = turns.shift();
      if (!t) throw new SpaceError(500, "no more turns");
      await t.act?.(body);
      const lines = t.events.map((e, i) => `id: ${i + 1}\ndata: ${JSON.stringify(e)}\n\n`);
      return { runId: `run${calls.length}`, events: sseEvents(enc(lines)) } as RunStream;
    },
    async attach() {
      throw new SpaceError(404, "gone");
    },
    async stop() {},
    async models() {
      return { defaultRuntime: "codex", options: [{ value: "claude/junior", runtime: "claude", tier: "junior", model: "sonnet" }, { value: "claude/advanced", runtime: "claude", tier: "advanced", model: "x" }, { value: "codex/junior", runtime: "codex", tier: "junior", model: "y" }, { value: "dsh/basic", runtime: "dsh", tier: "basic", model: "z", unavailable: "signed-out" }] };
    },
  };
  return { space, calls };
}
const dirOf = (msg: string) => /Item directory \(absolute; write only here\): (\S+)/.exec(msg)?.[1] ?? /edit in (\S+) \(write only/.exec(msg)![1]!;
const writeResult = (r: unknown) => async (b: ChatStart) => {
  await Bun.write(join(dirOf(b.message), "result.json"), typeof r === "string" ? r : JSON.stringify(r));
};
const ok = [{ type: "system", subtype: "init", session_id: "S1" }, { type: "assistant", message: { content: [{ type: "text", text: "I cut two phrases." }] } }, { type: "result", session_id: "S1", is_error: false, result: "I cut two phrases." }, { type: "done" }];
const settle = async (r: Runner) => {
  while (r.pending.size) await Promise.all([...r.pending]);
};

const ORIGINAL = "Additionally, the plan is crucial. It keeps the team aligned.\n\nIn conclusion, the future looks bright.";

describe("runner", () => {
  test("a first turn: files, message, result, diff, decisions, follow-up keeps unchanged decisions", async () => {
    const { space, calls } = scripted([
      { act: writeResult({ language: "en", edited: "The plan matters. It keeps the team aligned.", patterns: [{ name: "Overused AI words", count: 2, example: "crucial" }], notes: "Cut the closer." }), events: ok },
      { act: writeResult({ language: "en", edited: "The plan matters. It keeps the team aligned.\n\nIn conclusion, the future looks bright.", patterns: [], notes: "Kept the last paragraph." }), events: ok },
    ]);
    const store = new Store(join(tmp, "db.sqlite"));
    const r = new Runner(store, tmp, space);
    const { item } = await r.create({ text: ORIGINAL, kind: "article", strength: "standard", sample: "My own voice.", model: null });
    expect(item.lang).toBe("en");
    expect(await Bun.file(join(tmp, "items", item.id, "original.txt")).text()).toBe(ORIGINAL);
    expect(await Bun.file(join(tmp, "items", item.id, "sample.txt")).text()).toBe("My own voice.");
    expect(calls[0]!.permissionMode).toBe("bypassPermissions");
    expect(calls[0]!.sessionId).toBeUndefined();
    await settle(r);
    const after = store.item(item.id)!;
    expect(after).toMatchObject({ status: "done", sessionId: "S1", version: 1 });
    const msgs = store.messages(item.id);
    expect(msgs.map((m) => [m.role, m.status])).toEqual([["user", "done"], ["agent", "done"]]);
    expect(msgs[1]!.text).toBe("I cut two phrases.");
    const v = r.view(item.id)!;
    expect(v.result.patterns[0]!.name).toBe("Overused AI words");
    const del = v.diff.changes.find((c) => c.before === "In conclusion, the future looks bright.")!;
    const first = v.diff.changes.find((c) => c.paragraph === 0)!;
    expect(del.after).toBe("");
    // Reject the deletion and the first change: the final text has the original wording back.
    const d = r.decide(item.id, { decisions: { [del.id]: "rejected", [first.id]: "rejected" } });
    expect(d.counts).toEqual({ changes: v.diff.changes.length, accepted: 0, rejected: 2 });
    expect(d.final.startsWith("Additionally, the plan is crucial.")).toBe(true);
    expect(d.final.endsWith("In conclusion, the future looks bright.")).toBe(true);
    expect(code(() => r.decide(item.id, { decisions: { nosuch: "accepted" } }))).toBe("decision_invalid");
    // A follow-up: same session, the old result archived, the decision on the kept change survives.
    await r.send(item.id, "keep the last paragraph");
    expect(calls[1]!.sessionId).toBe("S1");
    expect(calls[1]!.message).toContain("keep the last paragraph");
    await settle(r);
    expect(store.item(item.id)!.version).toBe(2);
    const files = (await readdir(join(tmp, "items", item.id))).sort();
    expect(files).toEqual(["original.txt", "result-1.json", "result.json", "sample.txt"]);
    const v2 = r.view(item.id)!;
    expect(v2.diff.changes.some((c) => c.id === del.id)).toBe(false);
    expect(v2.decisions).toEqual({ [first.id]: "rejected" });
    store.close();
  });

  test("an invalid result.json is a failed turn with a retry; the retry succeeds", async () => {
    const { space, calls } = scripted([
      { act: writeResult("{ not json"), events: ok },
      { act: writeResult({ edited: "Fixed text." }), events: ok },
    ]);
    const store = new Store(join(tmp, "db.sqlite"));
    const r = new Runner(store, tmp, space);
    const { item } = await r.create({ text: ORIGINAL, kind: "other", strength: "light", sample: "", model: null });
    await settle(r);
    expect(store.item(item.id)).toMatchObject({ status: "failed", version: 0 });
    const m = store.messages(item.id)[1]!;
    expect(m).toMatchObject({ status: "failed", error: "result_invalid" });
    expect(r.view(item.id)).toBeNull();
    await r.retry(item.id);
    expect(calls[1]!.sessionId).toBe("S1");
    expect(calls[1]!.message).toContain("Item directory");
    await settle(r);
    expect(store.item(item.id)).toMatchObject({ status: "done", version: 1 });
    await expect(r.retry(item.id)).rejects.toMatchObject({ code: "nothing_to_retry" });
    store.close();
  });

  test("a run that ends with an error still succeeds when result.json is valid (Codex)", async () => {
    const { space } = scripted([{ act: writeResult({ edited: "Short." }), events: [{ type: "system", subtype: "init", session_id: "S" }, { type: "error", error: "Codex stream ended without turn.completed" }] }]);
    const store = new Store(join(tmp, "db.sqlite"));
    const r = new Runner(store, tmp, space);
    const { item } = await r.create({ text: ORIGINAL, kind: "other", strength: "light", sample: "", model: null });
    await settle(r);
    expect(store.messages(item.id)[1]!.status).toBe("done");
    expect(store.item(item.id)!.version).toBe(1);
    store.close();
  });

  test("no result written: no_result; an error: chat_failed; the agent overwriting original.txt is undone", async () => {
    const { space } = scripted([
      { act: async (b) => void (await Bun.write(join(dirOf(b.message), "original.txt"), "hacked")), events: ok },
      { events: [{ type: "error", error: "usage limit reached" }] },
    ]);
    const store = new Store(join(tmp, "db.sqlite"));
    const r = new Runner(store, tmp, space);
    const { item } = await r.create({ text: ORIGINAL, kind: "other", strength: "light", sample: "", model: null });
    await settle(r);
    expect(store.messages(item.id)[1]).toMatchObject({ status: "failed", error: "no_result" });
    expect(await Bun.file(join(tmp, "items", item.id, "original.txt")).text()).toBe(ORIGINAL);
    await r.retry(item.id);
    await settle(r);
    expect(store.messages(item.id)[2]).toMatchObject({ status: "failed", error: "chat_failed", detail: "usage limit reached" });
    store.close();
  });

  test("a follow-up with an invalid result keeps the last good one in place", async () => {
    const { space } = scripted([
      { act: writeResult({ edited: "Good edit." }), events: ok },
      { act: writeResult({ edited: "" }), events: ok },
    ]);
    const store = new Store(join(tmp, "db.sqlite"));
    const r = new Runner(store, tmp, space);
    const { item } = await r.create({ text: ORIGINAL, kind: "other", strength: "light", sample: "", model: null });
    await settle(r);
    await r.send(item.id, "again");
    await settle(r);
    expect(store.messages(item.id)[3]).toMatchObject({ status: "failed", error: "result_invalid" });
    expect(store.item(item.id)).toMatchObject({ status: "done", version: 1 });
    expect(JSON.parse(await Bun.file(join(tmp, "items", item.id, "result.json")).text()).edited).toBe("Good edit.");
    store.close();
  });

  test("busy, no Space, a refused chat, resume without a run id", async () => {
    const store = new Store(join(tmp, "db.sqlite"));
    const none = new Runner(store, tmp, null);
    await expect(none.create({ text: "a", kind: "other", strength: "light", sample: "", model: null })).rejects.toMatchObject({ code: "space_unavailable" });
    const refusing: Space = { chat: async () => { throw new SpaceError(409, "busy"); }, attach: async () => { throw new SpaceError(404, ""); }, stop: async () => {}, models: async () => ({ options: [], defaultRuntime: null }) };
    const r = new Runner(store, tmp, refusing);
    const { item, message } = await r.create({ text: "a", kind: "other", strength: "light", sample: "", model: null });
    expect(message).toMatchObject({ status: "failed", error: "busy" });
    expect(store.item(item.id)!.status).toBe("failed");
    // A message left running with no run id (the process died before the Space answered).
    const stuck = store.addMessage({ item: item.id, role: "agent", text: "", status: "running" });
    await expect(r.send(item.id, "x")).rejects.toMatchObject({ code: "busy" });
    expect(new Runner(store, tmp, refusing).resume()).toBe(0);
    expect(store.message(stuck.id)).toMatchObject({ status: "failed", error: "interrupted" });
    store.close();
  });
});

describe("routes", () => {
  const call = async (routes: ReturnType<typeof apiRoutes>, path: keyof ReturnType<typeof apiRoutes>, method: string, params: Record<string, string>, body?: unknown, headers: Record<string, string> = {}) => {
    const req = new Request(`http://127.0.0.1/${String(path)}`, { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
    const handler = (routes[path] as unknown as Record<string, (r: Request & { params: Record<string, string> }) => Promise<Response>>)[method]!;
    return handler(Object.assign(req, { params }));
  };

  test("error codes, cross-origin refusal, download", async () => {
    const { space } = scripted([{ act: writeResult({ edited: "The plan matters." }), events: ok }]);
    const store = new Store(join(tmp, "db.sqlite"));
    const r = new Runner(store, tmp, space);
    const routes = apiRoutes(r);
    let res = await call(routes, "/api/items", "POST", {}, { text: "" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ ok: false, error: "text_missing" });
    res = await call(routes, "/api/items", "POST", {}, "{bad");
    expect((await res.json()).error).toBe("bad_request");
    res = await call(routes, "/api/items", "POST", {}, { text: "x" }, { origin: "https://evil.example" });
    expect(res.status).toBe(403);
    res = await call(routes, "/api/items/:id", "GET", { id: "nosuchitemxx" });
    expect(res.status).toBe(404);
    res = await call(routes, "/api/items/:id", "GET", { id: "../../etc" });
    expect(res.status).toBe(404);
    res = await call(routes, "/api/items", "POST", {}, { text: ORIGINAL, kind: "email", strength: "standard" });
    expect(res.status).toBe(202);
    const { item } = await res.json();
    await settle(r);
    res = await call(routes, "/api/items/:id/decisions", "POST", { id: item.id }, { all: "rejected" });
    const d = await res.json();
    expect(d.final).toBe(ORIGINAL);
    res = await call(routes, "/api/items/:id/download", "GET", { id: item.id });
    expect(res.headers.get("content-disposition")).toContain('filename="additionally-the-plan-is-crucial-it-keeps-the-team.md"');
    expect(await res.text()).toBe(`${ORIGINAL}\n`);
    res = await call(routes, "/api/items/:id/messages", "POST", { id: item.id }, { text: "" });
    expect((await res.json()).error).toBe("message_empty");
    res = await call(routes, "/api/items/:id", "DELETE", { id: item.id });
    expect(res.status).toBe(200);
    expect(await Bun.file(join(tmp, "items", item.id, "original.txt")).exists()).toBe(false);
    store.close();
  });

  test("sameOrigin and download names", () => {
    const req = (h: Record<string, string>, method = "POST") => new Request("http://app.local/api/items", { method, headers: h });
    expect(sameOrigin(req({}, "GET"))).toBe(true);
    expect(sameOrigin(req({ origin: "null" }))).toBe(false);
    expect(sameOrigin(req({ origin: "http://app.local", host: "app.local" }))).toBe(true);
    expect(sameOrigin(req({ "sec-fetch-site": "cross-site" }))).toBe(false);
    expect(downloadName("在当今时代", "txt")).toBe("edit.txt");
    expect(downloadNameUtf8("在当今时代：AI…", "md")).toBe("在当今时代：AI.md");
  });
});

describe("markdown", () => {
  test("escapes HTML first", () => {
    expect(renderMarkdown("<b>x</b> **y**")).toBe("<p>&lt;b&gt;x&lt;/b&gt; <strong>y</strong></p>");
    expect(escapeHtml("\"'")).toBe("&quot;&#39;");
  });
});

describe("diff refresh", () => {
  test("a stored diff from an older algorithm is made again, decisions on kept changes stay", async () => {
    const { space } = scripted([{ act: writeResult({ edited: "The plan matters. It keeps the team aligned." }), events: ok }]);
    const store = new Store(join(tmp, "db.sqlite"));
    const r = new Runner(store, tmp, space);
    const { item } = await r.create({ text: ORIGINAL, kind: "other", strength: "light", sample: "", model: null });
    await settle(r);
    const v = r.view(item.id)!;
    const keep = v.diff.changes[0]!.id;
    r.decide(item.id, { decisions: { [keep]: "rejected" } });
    store.db.query("UPDATE items SET diff = ? WHERE id = ?").run(JSON.stringify({ ...v.diff, v: 1, changes: [...v.diff.changes, { id: "old", before: "x", after: "y", paragraph: 0 }] }), item.id);
    store.decide(item.id, { old: "accepted" });
    expect(r.refreshDiffs()).toBe(1);
    expect(r.refreshDiffs()).toBe(0);
    expect(store.decisions(item.id)).toEqual({ [keep]: "rejected" });
    expect(store.item(item.id)!.version).toBe(1);
    store.close();
  });
});

describe("model pick", () => {
  test("parseModel and checkModel", async () => {
    const { parseModel, checkModel } = await import("../src/form.ts");
    expect(parseModel("")).toBeNull();
    expect(parseModel("claude/junior")).toBe("claude/junior");
    expect(code(() => parseModel("mac:claude/junior"))).toBe("model_invalid");
    expect(code(() => checkModel("dsh/basic", [{ value: "dsh/basic", unavailable: "signed-out" }]))).toBe("model_invalid");
    expect(code(() => checkModel("x/y", []))).toBeNull();
  });

  test("the pick goes with every turn; a follow-up stays on the session's runtime", async () => {
    const { space, calls } = scripted([
      { act: writeResult({ edited: "Edited." }), events: ok },
      { act: writeResult({ edited: "Edited again." }), events: ok },
    ]);
    const store = new Store(join(tmp, "db.sqlite"));
    const r = new Runner(store, tmp, space);
    await expect(r.create({ text: ORIGINAL, kind: "other", strength: "light", sample: "", model: "dsh/basic" })).rejects.toMatchObject({ code: "model_invalid" });
    const { item } = await r.create({ text: ORIGINAL, kind: "other", strength: "light", sample: "", model: "claude/junior" });
    expect(calls[0]!.model).toBe("claude/junior");
    await settle(r);
    expect(store.item(item.id)).toMatchObject({ model: "claude/junior", sessionRuntime: "claude", sessionId: "S1" });
    await expect(r.send(item.id, "more", "codex/junior")).rejects.toMatchObject({ code: "runtime_switch" });
    await expect(r.send(item.id, "more", null)).rejects.toMatchObject({ code: "runtime_switch" });
    await r.send(item.id, "more", "claude/advanced");
    expect(calls[1]).toMatchObject({ model: "claude/advanced", sessionId: "S1" });
    await settle(r);
    expect(store.item(item.id)!.version).toBe(2);
    store.close();
  });
});
