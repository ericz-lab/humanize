/** The app's HTTP surface, relative to its own origin: the JSON API under api/ and the page's event stream api/live. */
import { AppError, errorResponse } from "./errors.ts";
import { parseDecisions, parseItemForm, parseMessage, parseMessageModel } from "./form.ts";
import type { LiveEvent, Runner } from "./runner.ts";

const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "cache-control": "no-store" } });

/** Writes come from the app's own page only: never from another site or a sandboxed document (Origin: null). */
export function sameOrigin(req: Request): boolean {
  if (req.method === "GET" || req.method === "HEAD") return true;
  const origin = req.headers.get("origin");
  if (origin === "null") return false;
  if (origin) {
    try {
      return new URL(origin).host === (req.headers.get("host") ?? new URL(req.url).host);
    } catch {
      return false;
    }
  }
  const site = req.headers.get("sec-fetch-site");
  return !site || site === "same-origin" || site === "none";
}

type Handler = (req: Request & { params: Record<string, string> }) => Response | Promise<Response>;
const wrap = (fn: Handler): Handler => async (req) => {
  try {
    if (!sameOrigin(req)) throw new AppError("cross_origin", 403);
    return await fn(req);
  } catch (e) {
    return errorResponse(e);
  }
};

const body = async (req: Request) => {
  try {
    return await req.json();
  } catch {
    throw new AppError("bad_request");
  }
};

/** A file name for the download: the title in ASCII, else "edit". */
export function downloadName(title: string, ext: string): string {
  const ascii = title.normalize("NFKD").replace(/[^\x20-\x7e]/g, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).toLowerCase();
  return `${ascii || "edit"}.${ext}`;
}

/** The real title as a file name for `filename*=UTF-8''…`: no characters a file system refuses, at most 60. */
export function downloadNameUtf8(title: string, ext: string): string {
  const trim = (s: string) => s.replace(/^[.\-\s…]+|[.\-\s…]+$/g, "");
  const tidy = title.normalize("NFC").replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, "-").replace(/\s+/g, "-").replace(/-[\p{P}-]*-/gu, "-");
  const name = trim(Array.from(trim(tidy)).slice(0, 60).join(""));
  return `${name || "edit"}.${ext}`;
}

const rfc5987 = (s: string) => encodeURIComponent(s).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export function liveStream(runner: Runner, signal: AbortSignal, keepaliveMs = 20_000): Response {
  const enc = new TextEncoder();
  let off = () => {};
  let timer: ReturnType<typeof setInterval> | undefined;
  const stream = new ReadableStream<Uint8Array>({
    start(ctrl) {
      const close = () => {
        off();
        if (timer) clearInterval(timer);
        try {
          ctrl.close();
        } catch {
          // already closed
        }
      };
      const send = (s: string) => {
        try {
          ctrl.enqueue(enc.encode(s));
        } catch {
          close();
        }
      };
      send(": hello\n\n");
      off = runner.subscribe((e: LiveEvent) => send(`data: ${JSON.stringify(e)}\n\n`));
      timer = setInterval(() => send(": keepalive\n\n"), keepaliveMs);
      signal.addEventListener("abort", close);
    },
    cancel() {
      off();
      if (timer) clearInterval(timer);
    },
  });
  return new Response(stream, { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" } });
}

export function apiRoutes(runner: Runner) {
  return {
    "/api/items": {
      GET: wrap(() => json({ ok: true, items: runner.store.items() })),
      // JSON { text, kind, strength, sample?, model? }
      POST: wrap(async (req) => {
        const { item, message } = await runner.create(parseItemForm(await body(req)));
        return json({ ok: true, item, message }, 202);
      }),
    },
    "/api/items/:id": {
      GET: wrap((req) => {
        const item = runner.must(req.params.id!);
        return json({ ok: true, item, original: runner.store.original(item.id), messages: runner.store.messages(item.id), view: runner.view(item.id) });
      }),
      DELETE: wrap(async (req) => {
        await runner.remove(req.params.id!);
        return json({ ok: true });
      }),
    },
    "/api/items/:id/messages": {
      POST: wrap(async (req) => {
        runner.must(req.params.id!);
        const b = await body(req);
        const message = await runner.send(req.params.id!, parseMessage(b), parseMessageModel(b));
        return json({ ok: true, message }, 202);
      }),
    },
    "/api/models": {
      GET: wrap(async () => json({ ok: true, ...(await runner.models()) })),
    },
    "/api/items/:id/retry": {
      POST: wrap(async (req) => json({ ok: true, message: await runner.retry(req.params.id!) }, 202)),
    },
    "/api/items/:id/stop": {
      POST: wrap(async (req) => json({ ok: true, stopped: await runner.stop(req.params.id!) })),
    },
    "/api/items/:id/decisions": {
      // { decisions: { <changeId>: "accepted" | "rejected" | null } } or { all: "accepted" | "rejected" | null }
      POST: wrap(async (req) => {
        runner.must(req.params.id!);
        const v = runner.decide(req.params.id!, parseDecisions(await body(req)));
        return json({ ok: true, decisions: v.decisions, counts: v.counts, final: v.final });
      }),
    },
    "/api/items/:id/download": {
      // ?format=md (default) or txt: the final text under the person's decisions.
      GET: wrap((req) => {
        const item = runner.must(req.params.id!);
        const v = runner.view(item.id);
        if (!v) throw new AppError("no_result", 404);
        const ext = new URL(req.url).searchParams.get("format") === "txt" ? "txt" : "md";
        return new Response(`${v.final}\n`, {
          headers: {
            "content-type": `${ext === "md" ? "text/markdown" : "text/plain"}; charset=utf-8`,
            "content-disposition": `attachment; filename="${downloadName(item.title, ext)}"; filename*=UTF-8''${rfc5987(downloadNameUtf8(item.title, ext))}`,
            "cache-control": "no-store",
          },
        });
      }),
    },
    "/api/live": { GET: (req: Request) => liveStream(runner, req.signal) },
  };
}
