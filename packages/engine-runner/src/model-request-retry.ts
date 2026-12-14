import { setTimeout as delay } from "node:timers/promises";
import type { StreamFn } from "@earendil-works/pi-agent-core";
import { createAssistantMessageEventStream, isContextOverflow, isRetryableAssistantError, type AssistantMessage, type AssistantMessageEvent } from "@earendil-works/pi-ai";

/** #14: core has no automatic retry. Same as the default retry of the earlier pi sessions: at most 3 retries, backoff 2/4/8 seconds (engine.md timeouts and defaults). Tests can lower it */
export const RETRY_POLICY = { maxRetries: 3, baseDelayMs: 2000 };

type End = Extract<AssistantMessageEvent, { type: "done" | "error" }>;

// Return immediately when aborted: the backoff is up to 8 seconds, longer than the 5-second cleanup limit
const sleep = (ms: number, signal?: AbortSignal) => delay(ms, undefined, { signal }).catch(() => {});

/**
 * Wrap a retry layer around the stream function: retry only errors pi-ai judges transient (429, 5xx, connection errors, etc.); context overflow is not retried.
 * Downstream (core's agent-loop) sees only one assistant message: later attempts' start is swallowed, and partial is replaced by the later attempt's deltas;
 * deltas already emitted by a failed attempt are not retracted (agent-events.md 2.2). core emits no message_end for a retried attempt,
 * so onRetry reports it before the next attempt starts; if aborted during backoff there is no further retry, and this failure goes downstream as the final result and is reported only once.
 */
export function withRetry(streamFn: StreamFn, onRetry: (failed: AssistantMessage, attempt: number) => void, policy = RETRY_POLICY): StreamFn {
  return (model, context, options) => {
    const out = createAssistantMessageEventStream();
    const signal = options?.signal;
    void (async () => {
      let started = false;
      for (let attempt = 1; ; attempt++) {
        const inner = await streamFn(model, context, options);
        let end: End | undefined;
        for await (const e of inner) {
          if (e.type === "done" || e.type === "error") end = e;
          else if (e.type !== "start" || !started) {
            started ||= e.type === "start";
            out.push(e);
          }
        }
        if (!end) return out.end(await inner.result());
        const failed = end.type === "error" ? end.error : undefined;
        const retry = failed && attempt <= policy.maxRetries && !isContextOverflow(failed, model.contextWindow) && isRetryableAssistantError(failed);
        if (retry) await sleep(policy.baseDelayMs * 2 ** (attempt - 1), signal);
        if (!retry || signal?.aborted) return out.push(end);
        onRetry(failed, attempt);
      }
    })().catch((e: unknown) => {
      // The stream function itself threw (pi-ai usually puts errors into an error event): end as a model error so downstream does not wait forever
      const error: AssistantMessage = {
        role: "assistant", content: [], api: model.api, provider: model.provider, model: model.id,
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: "error", errorMessage: e instanceof Error ? e.message : String(e), timestamp: Date.now(),
      };
      out.push({ type: "error", reason: "error", error });
    });
    return out;
  };
}
