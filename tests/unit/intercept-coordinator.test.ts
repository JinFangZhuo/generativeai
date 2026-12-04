import { getEventListeners } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createInterceptCoordinator } from "../../packages/engine-runner/src/intercept-coordinator.js";
import { createInterceptExtension } from "../../packages/engine-runner/src/intercept-extension.js";
import type { ConfirmResponse, InterceptDecision, RunnerMessage } from "../../packages/engine-protocol/src/index.js";

const req = { callId: "c1", toolName: "bash", input: { command: "ls" } };
const dec = (d: object, callId = "c1"): InterceptDecision =>
  ({ type: "intercept_decision", requestId: "r", callId, ...d }) as InterceptDecision;
const conf = (confirmId: string, d: object): ConfirmResponse =>
  ({ type: "confirm_response", requestId: "r", confirmId, ...d }) as ConfirmResponse;

let co: ReturnType<typeof createInterceptCoordinator>;
function setup(send?: (m: RunnerMessage) => void) {
  const sent: RunnerMessage[] = [];
  co = createInterceptCoordinator({
    send: (m) => {
      sent.push(m);
      send?.(m);
    },
    interceptTimeoutMs: 200,
    confirmTimeoutMs: 200,
  });
  return sent;
}
afterEach(() => {
  vi.useRealTimers();
  expect(co.pendingCount).toBe(0);
});
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("createInterceptCoordinator", () => {
  it("allow", async () => {
    const sent = setup((m) => m.type === "intercept_request" && queueMicrotask(() => co.respond(dec({ decision: "allow" }))));
    expect(await co.decide(req, new AbortController().signal)).toEqual({ decision: "allow" });
    expect(sent[0]).toMatchObject({ type: "intercept_request", callId: "c1", toolName: "bash" });
  });

  it("block with reason", async () => {
    setup((m) => m.type === "intercept_request" && queueMicrotask(() => co.respond(dec({ decision: "block", reason: "no" }))));
    expect(await co.decide(req, new AbortController().signal)).toEqual({ decision: "block", reason: "no" });
  });

  it("confirm approved -> allow", async () => {
    const sent = setup((m) => {
      if (m.type === "intercept_request") queueMicrotask(() => co.respond(dec({ decision: "confirm", reason: "risky" })));
      if (m.type === "confirm_request") queueMicrotask(() => co.respond(conf(m.confirmId, { approved: true, by: "alice" })));
    });
    expect(await co.decide(req, new AbortController().signal)).toEqual({ decision: "allow" });
    expect(sent[1]).toMatchObject({ type: "confirm_request", callId: "c1", toolName: "bash", reason: "risky", input: { command: "ls" } });
  });

  it("confirm rejected -> block, reason includes rejection reason and by", async () => {
    setup((m) => {
      if (m.type === "intercept_request") queueMicrotask(() => co.respond(dec({ decision: "confirm", reason: "risky" })));
      if (m.type === "confirm_request") queueMicrotask(() => co.respond(conf(m.confirmId, { approved: false, by: "bob", reason: "too dangerous" })));
    });
    const r = await co.decide(req, new AbortController().signal);
    expect(r.decision).toBe("block");
    expect(r).toMatchObject({ reason: expect.stringContaining("too dangerous") });
    expect(r).toMatchObject({ reason: expect.stringContaining("bob") });
  });

  it("intercept timeout -> block", async () => {
    setup();
    const r = await co.decide(req, new AbortController().signal);
    expect(r).toMatchObject({ decision: "block", reason: expect.stringContaining("intercept") });
  });

  it("confirm timeout is timed separately -> block; late approval is stale and does not allow", async () => {
    let confirmId = "";
    const sent = setup((m) => {
      if (m.type === "intercept_request") queueMicrotask(() => co.respond(dec({ decision: "confirm", reason: "risky" })));
      if (m.type === "confirm_request") confirmId = m.confirmId;
    });
    const r = await co.decide(req, new AbortController().signal);
    expect(r).toMatchObject({ decision: "block", reason: expect.stringContaining("confirm") });
    expect(sent.some((m) => m.type === "confirm_request")).toBe(true);
    expect(co.respond(conf(confirmId, { approved: true, by: "alice" }))).toEqual({ ok: false, code: "stale_response" });
    expect(r.decision).toBe("block");
  });

  it("late intercept decision -> stale_response", async () => {
    setup();
    await co.decide(req, new AbortController().signal);
    expect(co.respond(dec({ decision: "allow" }))).toEqual({ ok: false, code: "stale_response" });
  });

  it("send throws -> block", async () => {
    setup(() => {
      throw new Error("ws closed");
    });
    const r = await co.decide(req, new AbortController().signal);
    expect(r).toEqual({ decision: "block", reason: "send failed" });
  });

  it("abort -> block and clean up", async () => {
    setup();
    const ac = new AbortController();
    const p = co.decide(req, ac.signal);
    await tick();
    expect(co.pendingCount).toBe(1);
    ac.abort();
    expect(await p).toEqual({ decision: "block", reason: "aborted" });
  });

  it("already-aborted signal -> block immediately, no request sent", async () => {
    const sent = setup();
    const ac = new AbortController();
    ac.abort();
    expect(await co.decide(req, ac.signal)).toMatchObject({ decision: "block" });
    expect(sent).toHaveLength(0);
  });

  it("cancelAll settles pending waits itself (intercept and confirm phases) with a reason", async () => {
    setup((m) => {
      if (m.type === "intercept_request" && m.callId === "c2") queueMicrotask(() => co.respond(dec({ decision: "confirm", reason: "x" }, "c2")));
    });
    const p1 = co.decide(req, new AbortController().signal);
    await tick();
    expect(co.pendingCount).toBe(1);
    co.cancelAll("run cancelled");
    expect(await p1).toEqual({ decision: "block", reason: "run cancelled" });
    const p2 = co.decide({ ...req, callId: "c2" }, new AbortController().signal);
    await tick();
    expect(co.pendingCount).toBe(1);
    co.cancelAll("run cancelled");
    expect(await p2).toEqual({ decision: "block", reason: "run cancelled" });
  });

  it("duplicate or wrong ID -> stale_response, decision unchanged", async () => {
    setup();
    const p = co.decide(req, new AbortController().signal);
    await tick();
    expect(co.respond(dec({ decision: "allow" }, "other"))).toEqual({ ok: false, code: "stale_response" });
    expect(co.respond(conf("nope", { approved: true, by: "a" }))).toEqual({ ok: false, code: "stale_response" });
    expect(co.respond(dec({ decision: "block", reason: "no" }))).toEqual({ ok: true });
    expect(co.respond(dec({ decision: "allow" }))).toEqual({ ok: false, code: "stale_response" });
    expect(await p).toEqual({ decision: "block", reason: "no" });
  });
});

describe("cleanup, independent timers and duplicate callId", () => {
  const confirmFlow = (m: RunnerMessage) => {
    if (m.type === "intercept_request") queueMicrotask(() => co.respond(dec({ decision: "confirm", reason: "risky" })));
  };

  it("after respond settles, timer and abort listener are both cleaned up (long-lived signal)", async () => {
    vi.useFakeTimers();
    setup((m) => m.type === "intercept_request" && queueMicrotask(() => co.respond(dec({ decision: "allow" }))));
    const ac = new AbortController();
    await co.decide(req, ac.signal);
    expect(vi.getTimerCount()).toBe(0);
    expect(getEventListeners(ac.signal, "abort")).toHaveLength(0);
  });

  it("after cancelAll settles, timer is cleaned up", async () => {
    vi.useFakeTimers();
    setup();
    const p = co.decide(req, new AbortController().signal);
    expect(vi.getTimerCount()).toBe(1);
    co.cancelAll("x");
    await p;
    expect(vi.getTimerCount()).toBe(0);
  });

  it("after abort settles, timer is cleaned up", async () => {
    vi.useFakeTimers();
    setup();
    const ac = new AbortController();
    const p = co.decide(req, ac.signal);
    ac.abort();
    await p;
    expect(vi.getTimerCount()).toBe(0);
  });

  it("after send throws and settles, timer and listener are cleaned up", async () => {
    vi.useFakeTimers();
    setup(() => {
      throw new Error("boom");
    });
    const ac = new AbortController();
    await co.decide(req, ac.signal);
    expect(vi.getTimerCount()).toBe(0);
    expect(getEventListeners(ac.signal, "abort")).toHaveLength(0);
  });

  it("confirm timeout restarts when the confirm request is sent, not sharing the intercept deadline", async () => {
    vi.useFakeTimers();
    const sent = setup();
    const p = co.decide(req, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(150);
    expect(co.respond(dec({ decision: "confirm", reason: "risky" }))).toEqual({ ok: true });
    await vi.advanceTimersByTimeAsync(150);
    expect(sent.map((m) => m.type)).toEqual(["intercept_request", "confirm_request"]);
    expect(co.pendingCount).toBe(1);
    await vi.advanceTimersByTimeAsync(60);
    const r = await p;
    expect(r).toMatchObject({ decision: "block", reason: expect.stringMatching(/confirm.*timed out/) });
  });

  it("duplicate callId: the second blocks immediately without sending, the first still settles normally", async () => {
    const sent = setup();
    const p1 = co.decide(req, new AbortController().signal);
    const r2 = await co.decide(req, new AbortController().signal);
    expect(r2).toEqual({ decision: "block", reason: "duplicate callId" });
    expect(sent).toHaveLength(1);
    expect(co.pendingCount).toBe(1);
    expect(co.respond(dec({ decision: "allow" }))).toEqual({ ok: true });
    expect(await p1).toEqual({ decision: "allow" });
  });

  it("send throws while sending confirm_request -> block", async () => {
    setup((m) => {
      if (m.type === "intercept_request") queueMicrotask(() => co.respond(dec({ decision: "confirm", reason: "risky" })));
      if (m.type === "confirm_request") throw new Error("ws closed");
    });
    const res = await co.decide(req, new AbortController().signal);
    expect(res).toEqual({ decision: "block", reason: "send failed" });
    expect(JSON.stringify(res)).not.toContain("ws closed");
  });

  it("abort during confirm phase -> block aborted", async () => {
    setup(confirmFlow);
    const ac = new AbortController();
    const p = co.decide(req, ac.signal);
    await tick();
    await tick();
    expect(co.pendingCount).toBe(1);
    ac.abort();
    expect(await p).toEqual({ decision: "block", reason: "aborted" });
  });
});

describe("createInterceptExtension", () => {
  function handler(decide: Parameters<typeof createInterceptExtension>[0]) {
    let h: ((e: unknown) => Promise<unknown>) | undefined;
    createInterceptExtension(decide, new AbortController().signal)({ on: (n: string, f: never) => n === "tool_call" && (h = f) } as never);
    return h!;
  }
  const ev = { toolCallId: "c1", toolName: "bash", input: { a: 1 } };

  it("allow returns undefined and passes callId/toolName/input", async () => {
    let got: unknown;
    const h = handler(async (r) => ((got = r), { decision: "allow" }));
    expect(await h(ev)).toBeUndefined();
    expect(got).toEqual({ callId: "c1", toolName: "bash", input: { a: 1 } });
  });

  it("block returns {block:true, reason}", async () => {
    const h = handler(async () => ({ decision: "block", reason: "no" }));
    expect(await h(ev)).toEqual({ block: true, reason: "no" });
  });
});
