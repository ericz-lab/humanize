/**
 * The Space's agent route, called with this app's own token (ai-space docs/app-spec.md, `agents`):
 * start a chat turn (a background run streamed as server-sent events), attach to a run again, stop
 * it. The Space picks the runtime and keeps the run going when nobody listens. This app never starts
 * a model CLI itself. Adapted from the web-slides app (src/space.ts).
 */

/** `model`: `runtime/tier` on this machine (the Space refuses `machine:…` for an agent chat). */
export type ChatStart = { message: string; sessionId?: string; permissionMode?: string; model?: string };
/**
 * One runtime/tier pair the agent's chat may pick (ai-space src/space/panel/view.ts, `modelOptions`):
 * `unavailable` is why it cannot be picked now ("signed-out", "offline"). `machine` is for picks on
 * other machines, which an agent chat does not take yet: the Space sends none, the app offers none.
 */
export type ModelOption = { value: string; runtime: string; tier: string; model: string; unavailable?: string; machine?: string };
/** What the Space says about this app's agent: its choices and the runtime a new chat starts on. */
export type ModelChoices = { options: ModelOption[]; defaultRuntime: string | null };

/** A started (or re-attached) run: its id and its event stream, `data:` lines with their `id:` sequence. */
export type RunStream = { runId: string; events: AsyncIterable<{ seq: number | null; data: string }> };

export class SpaceError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export type Space = {
  chat(agent: string, body: ChatStart): Promise<RunStream>;
  attach(agent: string, runId: string, after: number): Promise<RunStream>;
  stop(agent: string, runId: string): Promise<void>;
  /** The agent's model choices, from `GET /api/agents` (the agent's entry: `runtime`, `modelOptions`). */
  models(agent: string): Promise<ModelChoices>;
};

/** This app's agent in a `GET /api/agents` answer (not a peer's copy of it): its choices, this machine's only. */
export function choicesOf(body: unknown, id: string): ModelChoices {
  const agents = (body as { agents?: unknown } | null)?.agents;
  if (!Array.isArray(agents)) throw new SpaceError(502, "the Space sent no agent list");
  const a = (agents as Record<string, unknown>[]).find((x) => x && x.id === id && !x.peer);
  if (!a) return { options: [], defaultRuntime: null };
  const options: ModelOption[] = [];
  for (const o of Array.isArray(a.modelOptions) ? (a.modelOptions as Record<string, unknown>[]) : []) {
    if (!o || typeof o.value !== "string" || typeof o.runtime !== "string" || typeof o.tier !== "string" || o.machine || o.value.includes(":")) continue;
    options.push({ value: o.value, runtime: o.runtime, tier: o.tier, model: typeof o.model === "string" ? o.model : "", ...(typeof o.unavailable === "string" && o.unavailable ? { unavailable: o.unavailable } : {}) });
  }
  return { options, defaultRuntime: typeof a.runtime === "string" && a.runtime ? a.runtime : null };
}


/** Server-sent events, one `{ seq, data }` per `data:` line, as they arrive. */
export async function* sseEvents(body: ReadableStream<Uint8Array>): AsyncIterable<{ seq: number | null; data: string }> {
  const reader = body.pipeThrough(new TextDecoderStream() as unknown as ReadableWritablePair<string, Uint8Array>).getReader();
  let buf = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += value.replace(/\r\n/g, "\n");
      let at: number;
      while ((at = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, at);
        buf = buf.slice(at + 2);
        let seq: number | null = null;
        for (const row of block.split("\n")) {
          if (row.startsWith("id:")) {
            const n = Number(row.slice(3).trim());
            if (Number.isFinite(n)) seq = n;
          } else if (row.startsWith("data:")) yield { seq, data: row.slice(5).trim() };
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

/** `agent` is the agent's name inside this app; the route is /api/agents/<app>/<agent>. */
export function spaceClient(apiUrl: string, token: string, app: string, fetcher: typeof fetch = fetch): Space {
  const root = apiUrl.replace(/\/$/, "");
  const base = (agent: string) => `${root}/api/agents/${app}/${agent}`;
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  const call = async (url: string, init?: RequestInit): Promise<Response> => {
    let res: Response;
    try {
      // A turn can think for longer than Bun's default fetch timeout before its first byte.
      res = await fetcher(url, { ...init, headers, ...({ timeout: false } as object) });
    } catch (e) {
      throw new SpaceError(0, `the Space is not answering: ${(e as Error).message}`);
    }
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      let msg = text;
      try {
        msg = (JSON.parse(text) as { error?: string }).error ?? text;
      } catch {
        // plain text
      }
      throw new SpaceError(res.status, msg.slice(0, 300) || `HTTP ${res.status}`);
    }
    return res;
  };
  const stream = (res: Response, runId: string): RunStream => {
    if (!res.body) throw new SpaceError(502, "the Space sent no event stream");
    return { runId, events: sseEvents(res.body) };
  };
  return {
    async chat(agent, body) {
      const res = await call(`${base(agent)}/chat`, { method: "POST", body: JSON.stringify(body) });
      const runId = res.headers.get("x-run-id");
      if (!runId) throw new SpaceError(502, "the Space did not name the run");
      return stream(res, runId);
    },
    async attach(agent, runId, after) {
      return stream(await call(`${base(agent)}/runs/${encodeURIComponent(runId)}/events?after=${after}`), runId);
    },
    async stop(agent, runId) {
      await call(`${base(agent)}/runs/${encodeURIComponent(runId)}/stop`, { method: "POST", body: "{}" });
    },
    async models(agent) {
      const res = await call(`${root}/api/agents?icons=manifest`);
      const body = await res.json().catch(() => null);
      return choicesOf(body, `${app}/${agent}`);
    },
  };
}

/** One line for a tool call, the way a person reads it: "Writing result.json", "Running bun …". */
export function toolLine(name: string, input: unknown): string {
  const i = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const file = typeof i.file_path === "string" ? i.file_path : typeof i.path === "string" ? i.path : "";
  const base = file ? file.split(/[\\/]/).filter(Boolean).slice(-1)[0] ?? file : "";
  const short = (s: string, n = 120) => {
    const flat = s.replace(/\s+/g, " ").trim();
    return flat.length > n ? `${flat.slice(0, n - 1)}…` : flat;
  };
  const lower = name.toLowerCase();
  if (lower === "write") return base ? `Writing ${base}` : "Writing a file";
  if (lower === "edit" || lower === "multiedit" || lower === "apply_patch") return base ? `Editing ${base}` : "Editing a file";
  if (lower === "read") return base ? `Reading ${base}` : "Reading a file";
  if (lower === "glob" || lower === "grep") return `Searching ${short(String(i.pattern ?? ""), 60)}`.trim();
  if (lower === "bash" || lower === "shell" || lower === "exec_command") {
    let cmd = Array.isArray(i.command) ? i.command.join(" ") : String(i.command ?? i.cmd ?? "");
    // Codex wraps every command in a login shell: show the command itself.
    const wrapped = /^(?:\/bin\/)?(?:ba|z)?sh\s+-l?c\s+(['"])([\s\S]*)\1\s*$/.exec(cmd.trim());
    if (wrapped) cmd = wrapped[2]!;
    // Absolute paths read as their last segment ("…/items/x/result.json" → "result.json").
    cmd = cmd.replace(/(^|[\s"'=])\/[^\s"']*\/([^/\s"']+)/g, "$1$2");
    return cmd ? `Running ${short(cmd)}` : "Running a command";
  }
  if (lower === "todowrite") return "Planning";
  return file ? `${name} ${base}` : name;
}

export type Parsed = { session?: string; text?: string; step?: string; stepId?: string; result?: string; error?: string; status?: string; done?: boolean };

/** One `data:` line of a run: Claude Code stream-json shapes on every runtime, plus the Space's error and done. */
export function parseEvent(line: string): Parsed {
  let ev: Record<string, unknown>;
  try {
    ev = JSON.parse(line) as Record<string, unknown>;
  } catch {
    return {};
  }
  if (!ev || typeof ev !== "object") return {};
  const out: Parsed = {};
  if (ev.type === "system" && ev.subtype === "init") {
    if (typeof ev.session_id === "string") out.session = ev.session_id;
  } else if (ev.type === "assistant") {
    const content = (ev.message as { content?: unknown } | undefined)?.content;
    if (Array.isArray(content)) {
      const texts: string[] = [];
      for (const c of content as Record<string, unknown>[]) {
        if (c?.type === "text" && typeof c.text === "string" && c.text.trim()) texts.push(c.text.trim());
        else if (c?.type === "tool_use" && typeof c.name === "string") {
          out.step = toolLine(c.name, c.input);
          if (typeof c.id === "string") out.stepId = c.id;
        }
      }
      if (texts.length) out.text = texts.join("\n\n");
    }
  } else if (ev.type === "result") {
    if (typeof ev.session_id === "string") out.session = ev.session_id;
    if (ev.is_error) out.error = typeof ev.result === "string" && ev.result ? ev.result : "the runtime reported an error";
    else if (typeof ev.result === "string" && ev.result.trim()) out.result = ev.result.trim();
  } else if (ev.type === "error") {
    out.error = typeof ev.error === "string" ? ev.error : "the run failed";
    if (typeof ev.status === "string") out.status = ev.status;
  } else if (ev.type === "done") out.done = true;
  return out;
}
