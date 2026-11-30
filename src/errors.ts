/**
 * Every failure the API reports is a code, never page text: the page maps each code to Chinese and
 * English (public/app.ts, `err_<code>`). `detail` carries machine facts (a limit, what the Space said).
 */
export type ErrorCode =
  | "bad_request"
  | "text_missing"
  | "text_too_long"
  | "kind_invalid"
  | "strength_invalid"
  | "sample_too_long"
  | "message_empty"
  | "message_too_long"
  | "decision_invalid"
  | "model_invalid"
  | "runtime_switch"
  | "not_found"
  | "busy"
  | "space_unavailable"
  | "chat_failed"
  | "interrupted"
  | "no_result"
  | "result_invalid"
  | "nothing_to_retry"
  | "cross_origin"
  | "internal";

export class AppError extends Error {
  constructor(readonly code: ErrorCode, readonly status = 400, readonly detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
  }
}

export function errorResponse(e: unknown): Response {
  if (e instanceof AppError) return Response.json({ ok: false, error: e.code, ...(e.detail ? { detail: e.detail } : {}) }, { status: e.status });
  console.error(e);
  return Response.json({ ok: false, error: "internal" }, { status: 500 });
}
