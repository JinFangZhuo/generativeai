import { describe, expect, it, vi } from "vitest";
import type { SequencedEvent } from "../../packages/engine-protocol/src/index.js";
import { barrier, launchRunner, messages, task, userTexts } from "../helpers/runner-harness.js";

// T24-3: steers reach a real runner child process via the protocol (steer message); for the three categories see engine.md "Steer" and steer-state-machine.md 3.3 (revised 2026-11-29)
const T = 60_000;
const TERMINAL = new Set(["run.settled", "run.failed", "run.cancelled"]);
const allow = async () => ({ decision: "allow" as const });
const undelivered = (events: SequencedEvent[]) => events.filter((e) => e.type === "steer.undelivered") as Extract<SequencedEvent, { type: "steer.undelivered" }>[];
/** Undelivered reports all come before the single terminal event */
function beforeTerminal(events: SequencedEvent[]) {
  const end = events.findIndex((e) => TERMINAL.has(e.type));
  expect(end).toBe(events.length - 1);
  for (const e of undelivered(events)) expect(events.indexOf(e)).toBeLessThan(end);
}
const tool = { kind: "toolCall" as const, name: "bash", args: { command: "true" }, id: "c1" };
const inAny = (reqs: unknown[], t: string) => reqs.some((r) => userTexts(r).includes(t));
const gate = () => { let open!: () => void; const p = new Promise<void>((r) => (open = r)); return { p, open }; };

describe.sequential("steers reach the runner via the protocol", () => {
  it("3 sent in a row during tool execution: the next request has 3 separate user messages right after the tool result, in send order, not concatenated; delivered ones are not reported", async () => {
    const { s, client, events, errors } = await launchRunner([tool, { kind: "text", chunks: ["done"] }]);
    client.onIntercept(async () => {
      for (const t of ["S1", "S2", "S3"]) client.steer(t); // waiting on interception is part of the tool execution phase; the decision is sent only after the steers
      return allow();
    });
    await client.start(task());
    expect(await client.waitForEnd()).toMatchObject({ type: "run.settled" });
    expect(s.requests).toHaveLength(2);
    expect(userTexts(s.requests[0])).toEqual(["go"]);
    expect(userTexts(s.requests[1])).toEqual(["go", "S1", "S2", "S3"]);
    const m = messages(s.requests[1]);
    const toolAt = m.findIndex((x) => x.role === "tool" && x.tool_call_id === "c1");
    expect(m.slice(toolAt + 1).map((x) => x.role)).toEqual(["user", "user", "user"]);
    expect(undelivered(events)).toEqual([]);
    expect(errors).toEqual([]);
  }, T);

  it("steer before the run (idle): not_running, never enters any request of a later task", async () => {
    const { s, client, errors } = await launchRunner([{ kind: "text", chunks: ["ok"] }]);
    client.steer("EARLY");
    await vi.waitFor(() => expect(errors).toMatchObject([{ code: "not_running", requestId: expect.any(String) }]), { timeout: 8000, interval: 10 });
    await client.start(task());
    expect(await client.waitForEnd()).toMatchObject({ type: "run.settled" });
    expect(inAny(s.requests, "EARLY")).toBe(false);
  }, T);

  it("A1: steer while the turn 2 request is in flight, then that request gets a non-retryable 400 -> steer.undelivered{queued} arrives before run.failed, the steer is in no request", async () => {
    const g = gate();
    const { s, client, events, errors } = await launchRunner([tool, { kind: "error", status: 400, gate: g.p }]);
    client.onIntercept(allow);
    await client.start(task());
    await vi.waitFor(() => expect(s.requests).toHaveLength(2), { timeout: 8000, interval: 10 });
    client.steer("LATE");
    await barrier(client, errors); // the runner has handed LATE to core, the 2nd request is still pending
    g.open(); // the 400 makes core hard-exit without taking the queue again (V2)
    expect(await client.waitForEnd()).toMatchObject({ type: "run.failed" });
    expect(undelivered(events)).toMatchObject([{ texts: ["LATE"], reason: "queued" }]);
    beforeTerminal(events);
    expect(s.requests).toHaveLength(2);
    expect(inAny(s.requests, "LATE")).toBe(false);
  }, T);

  it("A2: steer during the last text reply -> core runs one more turn, the 3rd request contains it exactly once, no undelivered report", async () => {
    const g = gate();
    const { s, client, events, errors } = await launchRunner([tool, { kind: "text", chunks: ["a", "b", "c"], gate: g.p }, { kind: "text", chunks: ["after"] }]);
    client.onIntercept(allow);
    let sent = false;
    client.onEvent((e) => {
      events.push(e);
      // first text chunk of turn 2: the last chunk waits for the gate, so the steer lands during this streamed reply
      if (e.type === "text.delta" && !sent) {
        sent = true;
        client.steer("MID");
        void barrier(client, errors).then(g.open);
      }
    });
    await client.start(task());
    expect(await client.waitForEnd()).toMatchObject({ type: "run.settled" });
    expect(s.requests).toHaveLength(3);
    expect(userTexts(s.requests[1])).toEqual(["go"]);
    expect(userTexts(s.requests[2]).filter((t) => t === "MID")).toHaveLength(1);
    expect(undelivered(events)).toEqual([]);
  }, T);

  it("A3: steer while turn 2 is pending, then cancel -> queued then no_response before run.cancelled; the two are disjoint and their union is all undelivered steers", async () => {
    const { s, client, events } = await launchRunner([tool, { kind: "hang" }]);
    client.onIntercept(async () => {
      client.steer("S1"); // enters the 2nd request, but that request is cancelled and gets no response
      return allow();
    });
    await client.start(task());
    await vi.waitFor(() => expect(s.requests).toHaveLength(2), { timeout: 8000, interval: 10 });
    client.steer("S2"); // one connection is handled in order: the steer is recorded before the cancel
    client.cancel();
    expect(await client.waitForEnd()).toMatchObject({ type: "run.cancelled" });
    const u = undelivered(events);
    expect(u.map((e) => e.reason)).toEqual(["queued", "no_response"]);
    const [queued, noResponse] = u.map((e) => e.texts);
    expect(queued!.filter((t) => noResponse!.includes(t))).toEqual([]);
    expect([...queued!, ...noResponse!].sort()).toEqual(["S1", "S2"]);
    expect(queued).toEqual(["S2"]);
    beforeTerminal(events);
    expect(userTexts(s.requests[1])).toEqual(["go", "S1"]);
    expect(inAny(s.requests, "S2")).toBe(false);
  }, T);
});
