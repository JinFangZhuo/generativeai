import { Agent, type AgentMessage, type AgentTool } from "@earendil-works/pi-agent-core";
import { createFauxCore, fauxAssistantMessage, fauxToolCall, type AssistantMessage } from "@earendil-works/pi-ai";
import fc from "fast-check";
import { expect, it } from "vitest";
import { createSteerLedger } from "../../packages/engine-runner/src/steer-ledger.js";

// T24-1 property test: real Agent (unmodified) + the runner's delivery ledger (packages/engine-runner/src/steer-ledger.ts; since T24-3 this tests the product code itself).
// Design in steer-state-machine.md section 4; every moment is triggered synchronously in a controlled callback, no real time is used.
// Since T24-3, three categories by request (author 2026-11-29: "delivery is defined as three categories, every steer belongs to exactly one"):
// delivered = appeared in some request and that request got a response; queued = never entered a request; no_response = entered requests but none got a response.
// Steers that were not accepted (not_running before the run, run_finished after it) are not in the three categories.

type Outcome = "delivered" | "queued" | "no_response" | "not_running" | "run_finished";

const HOOKS = [
  "idleBefore", "start", "msgUpdate", "toolRunning", "betweenToolSettles", "beforeToolCall", "afterToolCall",
  "finishTurn", "turnEnd", "prepareNextTurn", "prepareRequest", "steerMessageEnd", "agentEnd", "idleAfter",
] as const;
type Hook = (typeof HOOKS)[number];
type Turn = { kind: "text" } | { kind: "error" } | { kind: "tools"; n: number; keys: number[] };
type Action = { turn: number; at: Hook; what: "steer" | "steer2" | "abort" };
type Scenario = {
  script: Turn[]; actions: Action[]; steeringMode: "all" | "one-at-a-time";
  toolExecution: "parallel" | "sequential"; finishTurnEndAt: number | null;
};

const turnArb: fc.Arbitrary<Turn> = fc.oneof(
  // error has a low weight: it ends the run immediately, and with equal weights delivered steers would drop to a third
  { arbitrary: fc.constant({ kind: "text" as const }), weight: 3 },
  { arbitrary: fc.constant({ kind: "error" as const }), weight: 1 }, // model error: core hard-exits and does not take the queue again (steer-state-machine.md V2)
  { arbitrary: fc.record({ kind: fc.constant("tools" as const), n: fc.integer({ min: 1, max: 3 }), keys: fc.array(fc.nat(9), { minLength: 3, maxLength: 3 }) }), weight: 3 },
);
const scenarioArb: fc.Arbitrary<Scenario> = fc.record({
  script: fc.array(turnArb, { minLength: 1, maxLength: 6 }),
  actions: fc.array(fc.record({ turn: fc.nat(3), at: fc.constantFrom(...HOOKS), what: fc.constantFrom("steer" as const, "steer2" as const, "abort" as const) }), { maxLength: 8 }),
  steeringMode: fc.constantFrom("all" as const, "one-at-a-time" as const),
  toolExecution: fc.constantFrom("parallel" as const, "sequential" as const),
  finishTurnEndAt: fc.option(fc.nat(6)),
});

type Req = { users: string[]; reply: Promise<AssistantMessage>; run: 1 | 2 };
const userText = (m: AgentMessage) =>
  m.role !== "user" ? undefined : typeof m.content === "string" ? m.content : m.content.map((c) => (c.type === "text" ? c.text : "")).join("");
const flush = () => new Promise((r) => setImmediate(r));

async function runScenario(sc: Scenario) {
  const faux = createFauxCore({});
  const model = faux.getModel();
  const reqs: Req[] = [];
  let run: 1 | 2 = 1;
  const streamFn: typeof faux.streamSimple = (m, ctx, o) => {
    const s = faux.streamSimple(m, ctx, o);
    reqs.push({ users: ctx.messages.map((x) => userText(x as AgentMessage)).filter((t): t is string => t !== undefined), reply: s.result(), run });
    if (faux.getPendingResponseCount() === 0) faux.appendResponses([fauxAssistantMessage("done")]); // steer brings extra turns
    return s;
  };

  // controlled moment: action runs synchronously once, only in run 1, at the first occurrence of the hook while the current request index (from 0; before the first request is sent also counts as 0) equals turn
  const fired = new Set<number>();
  const steers: { text: string; at: Hook }[] = [];
  let abortFired = false;
  let finishTurnEnded = false;
  const outcomes = new Map<string, Outcome[]>();
  let agent!: Agent;
  const ledger = createSteerLedger();
  const cur = () => Math.max(0, reqs.length - 1);
  const fire = (at: Hook) => {
    if (run !== 1) return;
    sc.actions.forEach((a, i) => {
      if (fired.has(i) || a.at !== at || (!at.startsWith("idle") && a.turn !== cur())) return;
      fired.add(i);
      HIT.add(at);
      if (a.what === "abort") { abortFired = true; agent.abort(); return; }
      for (let k = a.what === "steer2" ? 2 : 1; k > 0; k--) {
        const text = `S${steers.length + 1}`;
        steers.push({ text, at });
        const r = ledger.steer(text);
        if (r !== "ok") outcomes.set(text, [...(outcomes.get(text) ?? []), r]);
      }
    });
  };

  // in parallel mode, once all tools have started, release them one by one in the generated order; in sequential mode, release on start
  let batch: string[] = [];
  let batchKeys: number[] = [];
  let pendingKeys: number[] = [];
  const gates = new Map<string, () => void>();
  const started = new Set<string>();
  const drive = async (ids: string[]) => {
    for (const id of ids) { fire("betweenToolSettles"); gates.get(id)?.(); await flush(); }
  };
  const tool: AgentTool = {
    name: "t", label: "t", description: "t", parameters: { type: "object", properties: {} },
    execute: async (id, _args, signal) => {
      fire("toolRunning");
      const gate = new Promise<void>((r) => gates.set(id, r));
      const aborted = new Promise<void>((r) => (signal?.aborted ? r() : signal?.addEventListener("abort", () => r(), { once: true })));
      started.add(id);
      if (sc.toolExecution === "sequential") void drive([id]);
      else if (batch.every((b) => started.has(b))) void drive(batch.map((b, i) => [b, batchKeys[i]] as const).sort((x, y) => x[1] - y[1]).map(([b]) => b));
      await Promise.race([gate, aborted]);
      return { content: [{ type: "text", text: signal?.aborted ? "aborted" : "ok" }], details: {} };
    },
  };

  agent = new Agent({
    streamFn: ledger.wrap(streamFn),
    initialState: { model, tools: [tool] },
    steeringMode: sc.steeringMode,
    toolExecution: sc.toolExecution,
    beforeToolCall: async () => { fire("beforeToolCall"); return undefined; },
    afterToolCall: async () => { fire("afterToolCall"); return undefined; },
    finishTurn: async () => {
      fire("finishTurn");
      if (run === 1 && sc.finishTurnEndAt === cur()) { finishTurnEnded = true; return { action: "end" }; }
      return undefined;
    },
    prepareNextTurn: async () => { fire("prepareNextTurn"); return undefined; },
    prepareRequest: async () => { fire("prepareRequest"); return undefined; },
  });
  agent.subscribe((e) => {
    if (e.type === "agent_start") fire("start");
    else if (e.type === "message_update") fire("msgUpdate");
    else if (e.type === "turn_end") fire("turnEnd");
    else if (e.type === "agent_end") fire("agentEnd");
    else if (e.type === "message_end") {
      if (steers.some((s) => s.text === userText(e.message))) fire("steerMessageEnd");
      if (e.message.role === "assistant") {
        batch = e.message.content.flatMap((c) => (c.type === "toolCall" ? [c.id] : []));
        batchKeys = pendingKeys;
        pendingKeys = [];
      }
    }
  });

  let id = 0;
  faux.setResponses(sc.script.map((t) => {
    if (t.kind === "text") return fauxAssistantMessage("text");
    if (t.kind === "error") return fauxAssistantMessage("", { stopReason: "error", errorMessage: "scripted model error" });
    const calls = Array.from({ length: t.n }, () => fauxToolCall("t", {}, { id: `c${++id}` }));
    // the factory is called when the request is sent, before this reply's message_end: hand this turn's completion order keys to batchKeys
    return () => { pendingKeys = t.keys.slice(0, t.n); return fauxAssistantMessage(calls, { stopReason: "toolUse" }); };
  }));

  // same usage as core-engine.ts: start → prompt → settle after it returns (clears the core queue and gives the two kinds of undelivered)
  const runTask = async (prompt: string) => {
    ledger.start(agent);
    await agent.prompt(prompt); // model error and abort both resolve, they do not throw
    return ledger.settle();
  };
  fire("idleBefore");
  const u1 = await runTask("P");
  fire("idleAfter");
  for (const { text: t } of steers) if (!outcomes.has(t)) outcomes.set(t, [u1.queued.includes(t) ? "queued" : u1.noResponse.includes(t) ? "no_response" : "delivered"]);
  const afterRun1 = { queued: agent.hasQueuedMessages(), undelivered: u1 };

  run = 2; // next task: undelivered steers must not be spliced into its requests (Review Focus 1)
  faux.setResponses([fauxAssistantMessage("done2")]);
  const u2 = await runTask("P2");
  const afterRun2 = { queued: agent.hasQueuedMessages(), undelivered: u2 };

  const replies = await Promise.all(reqs.map((r) => r.reply));
  return { reqs, replies, steers, outcomes, afterRun1, afterRun2, abortFired, finishTurnEnded };
}

function check(sc: Scenario, r: Awaited<ReturnType<typeof runScenario>>) {
  const ok = (i: number) => r.replies[i].stopReason !== "aborted" && r.replies[i].stopReason !== "error";
  const run1Error = r.reqs.some((q, i) => q.run === 1 && r.replies[i].stopReason === "error");
  const order = new Map(r.steers.map((s, i) => [s.text, i]));
  const { queued, noResponse } = r.afterRun1.undelivered;
  // author addendum 2: the texts of the two events are disjoint, and their union equals all undelivered steers (each without duplicates)
  expect(queued.filter((t) => noResponse.includes(t)), "P1 queued and no_response are disjoint").toEqual([]);
  expect(new Set([...queued, ...noResponse]).size, "P1 undelivered has no duplicates").toBe(queued.length + noResponse.length);
  for (const t of [...queued, ...noResponse]) expect(["not_running", "run_finished"], `P1 ${t} is an accepted steer`).not.toContain(r.outcomes.get(t)?.[0]);
  for (const { text, at } of r.steers) {
    const o = r.outcomes.get(text) ?? [];
    expect(o, `P1 ${text} has exactly one outcome`).toHaveLength(1);
    const outcome = o[0];
    SEEN.add(outcome!);
    const run1 = r.reqs.map((q, i) => [q, i] as const).filter(([q]) => q.run === 1 && q.users.includes(text));
    // the three categories are defined by requests (P3–P5), independent of the session record
    expect(outcome === "delivered", `P3 ${text}: delivered ⇔ some request carrying it got a response`).toBe(run1.some(([, i]) => ok(i)));
    if (outcome === "queued" || outcome === "not_running" || outcome === "run_finished")
      expect(r.reqs.some((q) => q.users.includes(text)), `P4 ${text} is in no request (including the next task)`).toBe(false);
    if (outcome === "no_response") expect(run1.length > 0 && !run1.some(([, i]) => ok(i)), `P5 ${text}`).toBe(true);
    if (at === "idleBefore") expect(outcome, `steer before run ${text}`).toBe("not_running");
    if (at === "idleAfter") expect(outcome, `steer after run ${text}`).toBe("run_finished");
    // P10: with no abort, no model error and no finishTurn→end, all steers sent during the run (before agent_end) are delivered.
    // a model error is a hard exit just like abort (agent-loop.js:148-158 calls finishTurn and emits turn_end first, then returns without taking the queue; V2), see the fixed case below
    if (!r.abortFired && !run1Error && !r.finishTurnEnded && !["idleBefore", "idleAfter", "agentEnd"].includes(at)) expect(outcome, `P10 ${text}@${at}`).toBe("delivered");
  }
  let prev = new Set<string>();
  for (const [i, q] of r.reqs.entries()) {
    const ss = q.users.filter((u) => order.has(u));
    expect(new Set(ss).size, `P2 request ${i} has no duplicates`).toBe(ss.length);
    expect(ss.map((s) => order.get(s)!), `P7 request ${i} FIFO`).toEqual([...ss].map((s) => order.get(s)!).sort((a, b) => a - b));
    for (const s of prev) expect(ss, `P6 request ${i} monotonic`).toContain(s);
    if (sc.steeringMode === "one-at-a-time") expect(ss.filter((s) => !prev.has(s)).length, `P8 request ${i}`).toBeLessThanOrEqual(1);
    prev = new Set(ss);
  }
  expect([r.afterRun1.queued, r.afterRun2.queued, r.afterRun2.undelivered], "P9 after wrap-up the core queue is empty, nothing left over for the next task").toEqual([false, false, { queued: [], noResponse: [] }]);
}

const SEED = 20261129;
const HIT = new Set<Hook>(); // hook moments where action actually ran (fixed seed, deterministic result)
const SEEN = new Set<Outcome>(); // outcomes that actually occurred

it("every steer is delivered exactly once or reported, and never leaks into the next task (fast-check)", async () => {
  await fc.assert(fc.asyncProperty(scenarioArb, async (sc) => check(sc, await runScenario(sc))), { numRuns: 300, seed: SEED });
  expect(HOOKS.filter((h) => !HIT.has(h)), "all 14 hook moments must have actually triggered action").toEqual([]);
  expect([...SEEN].sort(), "all five outcomes actually occurred").toEqual(["delivered", "no_response", "not_running", "queued", "run_finished"]);
}, 120_000);

// counterexample found by seed 20261129 after adding error turns (with the three turn kinds equally weighted; P10 did not exclude model errors then): a steer in the finishTurn of the failing turn,
// core hard-exits without taking the queue → the ledger reports undelivered (queued since T24-3), and it does not enter the next task's requests. Pinned here to verify the ledger catches the V2 window.
it("steer during finishTurn of a model-error turn is reported undelivered and does not leak (frozen counterexample)", async () => {
  const sc: Scenario = {
    script: [{ kind: "error" }, { kind: "tools", n: 1, keys: [0, 0, 0] }],
    actions: [{ turn: 0, at: "finishTurn", what: "steer" }],
    steeringMode: "all", toolExecution: "parallel", finishTurnEndAt: null,
  };
  const r = await runScenario(sc);
  expect(r.replies.map((x) => x.stopReason)).toEqual(["error", "stop"]);
  expect(r.outcomes.get("S1")).toEqual(["queued"]);
  expect(r.reqs.some((q) => q.users.includes("S1"))).toBe(false);
  check(sc, r);
});
