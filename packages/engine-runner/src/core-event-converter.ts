import { StopReasonSchema, type ProgressEvent } from "@forgepilot/engine-protocol";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

const num = (v: unknown) => (typeof v === "number" ? v : 0);

function requestFinished(m: Obj): ProgressEvent[] {
  const parsed = StopReasonSchema.safeParse(m.stopReason);
  if (!parsed.success) return [];
  const stopReason = parsed.data;
  const u = isObj(m.usage) ? m.usage : {};
  const usage = { input: num(u.input), output: num(u.output), cacheRead: num(u.cacheRead), cacheWrite: num(u.cacheWrite), reasoning: num(u.reasoning) };
  const unknown = !usage.input && !usage.output && !usage.cacheRead && !usage.cacheWrite;
  const errorMessage = stopReason === "error" && typeof m.errorMessage === "string" ? { errorMessage: m.errorMessage.slice(0, 500) } : {};
  return [{ type: "model.request.finished", stopReason, usage: unknown ? null : usage, ...errorMessage }];
}

/**
 * Convert raw core events (including the retry layer's model_request_retry) into progress events. Reads only text_delta's delta and message_end's message content,
 * never the still-changing partial. Produces no terminal events; unknown or malformed events return [].
 */
export function convertCoreEvent(raw: unknown): ProgressEvent[] {
  if (!isObj(raw)) return [];
  switch (raw.type) {
    case "message_update": {
      const a = raw.assistantMessageEvent;
      if (isObj(a) && a.type === "text_delta" && typeof a.delta === "string") return [{ type: "text.delta", text: a.delta }];
      return [];
    }
    case "message_end": {
      const m = raw.message;
      if (!isObj(m) || m.role !== "assistant") return [];
      const done = requestFinished(m);
      if (m.stopReason === "error" || m.stopReason === "aborted" || !Array.isArray(m.content)) return done;
      const text = m.content
        .flatMap((c) => (isObj(c) && c.type === "text" && typeof c.text === "string" ? [c.text] : []))
        .join("");
      return text === "" ? done : [...done, { type: "message.completed", role: "assistant", text }];
    }
    case "model_request_retry": // failed attempt reported by the retry layer (model-request-retry.ts)
      return isObj(raw.message) ? requestFinished(raw.message) : [];
    case "tool_execution_start":
      if (typeof raw.toolCallId !== "string" || typeof raw.toolName !== "string") return [];
      return [{ type: "tool.started", callId: raw.toolCallId, toolName: raw.toolName, input: raw.args ?? null }];
    case "tool_execution_end":
      if (typeof raw.toolCallId !== "string" || typeof raw.toolName !== "string") return [];
      return [{ type: "tool.finished", callId: raw.toolCallId, toolName: raw.toolName, isError: raw.isError === true, output: raw.result ?? null }];
    default:
      return [];
  }
}
