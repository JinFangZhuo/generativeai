import type { Agent, AgentMessage, StreamFn } from "@earendil-works/pi-agent-core";

export type SteerStatus = "ok" | "not_running" | "run_finished";

/**
 * Steer delivery bookkeeping (engine.md 2.5; steer-state-machine.md 3.3, revised 2026-11-29 to the three-way classification by request).
 * Observed at the model request boundary: the context core hands to the stream function contains steer messages by reference (the default convertToLlm is a filter, and normalizeContext only prepends system),
 * so "entered a request" = some stream function call's context.messages contains it; "got a response" = the final reply of that request (including retries) has a stopReason other than error/aborted.
 * The running flag is maintained by this ledger (isStreaming is not used: it is still true during the agent_end listeners, but the queue is no longer taken from).
 */
export function createSteerLedger() {
  let agent: Agent | undefined;
  let state: "idle" | "running" | "finished" = "idle";
  const pending = new Map<AgentMessage, boolean>(); // handed to core, not yet delivered -> whether it has entered a request

  return {
    /** Wrapped outside the retry layer: retries count as the same request */
    wrap: (streamFn: StreamFn): StreamFn => async (model, context, options) => {
      const inRequest = [...pending.keys()].filter((m) => context.messages.includes(m as never));
      for (const m of inRequest) pending.set(m, true);
      const stream = await streamFn(model, context, options);
      // Registered before core's wait on the same result(), so it is always booked before prompt returns
      void stream.result().then((r) => {
        if (r.stopReason === "error" || r.stopReason === "aborted") return;
        for (const m of inRequest) pending.delete(m);
      });
      return stream;
    },
    /** Start accepting steers (after run.started, before prompt) */
    start(a: Agent) {
      agent = a;
      state = "running";
    },
    steer(text: string): SteerStatus {
      if (state !== "running") return state === "idle" ? "not_running" : "run_finished";
      const m: AgentMessage = { role: "user", content: text, timestamp: Date.now() };
      pending.set(m, false);
      agent!.steer(m);
      return "ok";
    },
    /** Called after prompt returns: stop accepting, clear core's queue (not merged into another task), return the two kinds of undelivered (in order received). #6: no continuation run */
    settle(): { queued: string[]; noResponse: string[] } {
      state = "finished";
      const text = (m: AgentMessage) => (m as { content: string }).content;
      const all = [...pending];
      const queued = all.filter(([, sent]) => !sent).map(([m]) => text(m));
      const noResponse = all.filter(([, sent]) => sent).map(([m]) => text(m));
      pending.clear();
      agent?.clearSteeringQueue();
      return { queued, noResponse };
    },
  };
}
