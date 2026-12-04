import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WebSocket as WsSocket, WebSocketServer as WsServer } from "ws";
import { EngineClient } from "../../packages/engine-client/src/index.js";
import type { ProtocolError, SequencedEvent, StartTask } from "../../packages/engine-protocol/src/index.js";
import { startRunnerServer } from "../../packages/engine-runner/src/runner-server.js";
import { fakeModelsJson, startFakeOpenAIServer, TOOL, type FakeOpenAIServer, type ScriptedTurn } from "../helpers/fake-openai-server.js";

// The root package does not depend on ws: the stub server borrows ws from the engine-client package
const { WebSocketServer } = createRequire(join(import.meta.dirname, "../../packages/engine-client/package.json"))("ws") as typeof import("ws");

type Runner = Awaited<ReturnType<typeof startRunnerServer>>;
let root: string;
let servers: FakeOpenAIServer[];
let runners: Runner[];
let clients: EngineClient[];
let stubs: WsServer[];
const p = (...s: string[]) => join(root, ...s);

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fp-ec-")));
  for (const d of ["model", "work", "sessions"]) mkdirSync(p(d));
  servers = [];
  runners = [];
  clients = [];
  stubs = [];
});
afterEach(async () => {
  vi.restoreAllMocks();
  try {
    await Promise.all(clients.map((c) => c.close()));
    await Promise.all(runners.map((r) => r.close()));
    await Promise.all(servers.map((s) => s.close()));
    await Promise.all(stubs.map((w) => new Promise((r) => { for (const c of w.clients) c.terminate(); w.close(r); })));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

async function setup(turns: ScriptedTurn[], o: Partial<Parameters<typeof startRunnerServer>[0]> = {}) {
  const s = await startFakeOpenAIServer(turns);
  servers.push(s);
  writeFileSync(p("model/models.json"), JSON.stringify(fakeModelsJson(s.baseUrl)));
  const runner = await startRunnerServer({ port: 0, modelsPath: p("model/models.json"), workDir: p("work"), sessionsRoot: p("sessions"), idleTimeoutMs: 5000, ...o });
  runners.push(runner);
  const client = await EngineClient.connect(`ws://127.0.0.1:${runner.port}`);
  clients.push(client);
  const events: SequencedEvent[] = [];
  const errors: ProtocolError[] = [];
  client.onEvent((e) => events.push(e));
  client.onError((e) => errors.push(e));
  return { s, runner, client, events, errors };
}

/** Misbehaving server: onMessage decides how to reply to each received message */
async function stub(onMessage: (m: { type: string; requestId: string }, ws: WsSocket) => void) {
  const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  stubs.push(wss);
  await new Promise((r) => wss.once("listening", r));
  wss.on("connection", (ws) => ws.on("message", (d) => onMessage(JSON.parse(String(d)), ws)));
  const client = await EngineClient.connect(`ws://127.0.0.1:${(wss.address() as { port: number }).port}`);
  clients.push(client);
  return client;
}

const task = (o: Partial<StartTask> = {}): Omit<StartTask, "type" | "requestId"> => ({
  sessionId: "s1", prompt: "go", model: { provider: "fake", id: "fake-model" }, contextFiles: [], interceptMode: "callback", ...o,
});
const lastReq = (s: FakeOpenAIServer) => JSON.stringify(s.requests.at(-1));
const types = (ev: SequencedEvent[]) => ev.map((e) => e.type);

describe.sequential("engine-client: start and termination", () => {
  it("text/termination: start resolves after accepted, events arrive via onEvent, waitForEnd returns run.settled; a later normal close does not override the result, repeated calls get the cached result", async () => {
    const { runner, client, events, errors } = await setup([{ kind: "text", chunks: ["Hel", "lo"] }]);
    await client.start(task());
    const end = await client.waitForEnd();
    expect(end).toMatchObject({ type: "run.settled", sessionId: "s1" });
    expect(types(events)).toEqual(["run.started", "text.delta", "text.delta", "model.request.finished", "message.completed", "run.settled"]);
    expect(events.at(-1)).toBe(end);
    expect(await runner.done).toEqual({ ok: true });
    await client.close(); // Ensure the client has finished handling the close event
    expect(await client.waitForEnd()).toBe(end);
    expect(errors).toEqual([]);
  }, 10_000);

  it("first event after accepted is run.failed (no run.started): waitForEnd returns that terminal event normally", async () => {
    const { client, events } = await setup([]);
    await client.start(task({ model: { provider: "fake", id: "nope" } }));
    const end = await client.waitForEnd();
    expect(end).toMatchObject({ type: "run.failed", reason: expect.stringMatching(/nope/) });
    expect(types(events)).toEqual(["run.failed"]);
  }, 10_000);

  it("start rejection does not hang: when the first start is rejected (not_implemented / local validation failure) both start and waitForEnd reject, onError is not called; can retry on the same connection after fixing", async () => {
    const { s, client, errors } = await setup([{ kind: "text", chunks: ["ok"] }]);
    const waiting = client.waitForEnd();
    await expect(client.start(task({ interceptMode: "policy" }))).rejects.toThrow(/not_implemented/);
    await expect(waiting).rejects.toThrow(/not_implemented/);
    await expect(client.start(task({ prompt: " " }))).rejects.toThrow(/prompt/);
    await expect(client.waitForEnd()).rejects.toThrow(/prompt/);
    expect(errors).toEqual([]);
    expect(s.requests.length).toBe(0);
    await client.start(task());
    expect(await client.waitForEnd()).toMatchObject({ type: "run.settled" });
  }, 10_000);

  it("second start while running is rejected: only the second start rejects, existing waits are unaffected", async () => {
    const { client, errors } = await setup(TOOL("echo hi > ok.marker"));
    let second: Promise<unknown> | undefined;
    client.onIntercept(async () => {
      second = client.start(task({ sessionId: "s2" })).then(() => "accepted", (e: Error) => e.message);
      await second;
      return { decision: "allow" };
    });
    const waiting = client.waitForEnd();
    await client.start(task());
    expect(await waiting).toMatchObject({ type: "run.settled", sessionId: "s1" });
    expect(await second).toMatch(/already_running/);
    expect(errors).toEqual([]);
    expect(existsSync(p("work/ok.marker"))).toBe(true);
  }, 10_000);
});

describe.sequential("engine-client: interception and confirmation", () => {
  it("block reason is passed through to the model and the tool does not run", async () => {
    const { s, client, events } = await setup(TOOL("touch denied.marker"));
    const seen: unknown[] = [];
    client.onIntercept(async (req) => (seen.push(req), { decision: "block", reason: "NO_TOUCH" }));
    await client.start(task());
    expect(await client.waitForEnd()).toMatchObject({ type: "run.settled" });
    expect(seen).toEqual([{ callId: "c1", toolName: "bash", input: { command: "touch denied.marker" } }]);
    expect(events.find((e) => e.type === "tool.finished")).toMatchObject({ isError: true });
    expect(existsSync(p("work/denied.marker"))).toBe(false);
    expect(lastReq(s)).toMatch(/NO_TOUCH/);
  }, 10_000);

  it("confirmation: onConfirm receives ConfirmRequest; on rejection the confirmer's by and reason are passed through to the model", async () => {
    const { s, client } = await setup(TOOL("touch denied.marker"));
    const seen: unknown[] = [];
    client.onIntercept(async () => ({ decision: "confirm", reason: "needs human" }));
    client.onConfirm(async (req) => (seen.push(req), { approved: false, by: "tester", reason: "DENIED_BY_TESTER" }));
    await client.start(task());
    expect(await client.waitForEnd()).toMatchObject({ type: "run.settled" });
    expect(seen).toEqual([expect.objectContaining({ callId: "c1", toolName: "bash", reason: "needs human", input: { command: "touch denied.marker" } })]);
    expect(existsSync(p("work/denied.marker"))).toBe(false);
    expect(lastReq(s)).toMatch(/rejected by tester: DENIED_BY_TESTER/);
  }, 10_000);

  it("confirmation approved: tool runs", async () => {
    const { client } = await setup(TOOL("echo hi > ok.marker"));
    client.onIntercept(async () => ({ decision: "confirm", reason: "needs human" }));
    client.onConfirm(async () => ({ approved: true, by: "tester" }));
    await client.start(task());
    expect(await client.waitForEnd()).toMatchObject({ type: "run.settled" });
    expect(existsSync(p("work/ok.marker"))).toBe(true);
  }, 10_000);

  const confirm = async () => ({ decision: "confirm" as const, reason: "needs human" });
  it.each<[string, (c: EngineClient) => void, RegExp]>([
    ["no onIntercept", () => {}, /engine-client.*onIntercept/],
    ["onIntercept throws", (c) => c.onIntercept(async () => { throw new Error("BOOM_I"); }), /BOOM_I/],
    ["onIntercept returns an invalid Decision (block without reason)", (c) => c.onIntercept(async () => ({ decision: "block" }) as never), /engine-client.*invalid/],
    ["no onConfirm", (c) => c.onIntercept(confirm), /rejected by engine-client: .*onConfirm/],
    ["onConfirm throws", (c) => { c.onIntercept(confirm); c.onConfirm(() => { throw new Error("BOOM_C"); }); }, /rejected by engine-client: .*BOOM_C/],
    ["onConfirm throws an error with an empty message", (c) => { c.onIntercept(confirm); c.onConfirm(async () => { throw new Error(""); }); }, /rejected by engine-client: handler failed/],
    ["onConfirm throws a value that cannot be stringified", (c) => { c.onIntercept(confirm); c.onConfirm(async () => { throw Object.create(null); }); }, /rejected by engine-client: handler failed/],
    ["onConfirm returns an invalid Confirmation (rejection without reason)", (c) => { c.onIntercept(confirm); c.onConfirm(async () => ({ approved: false, by: "tester" })); }, /rejected by engine-client: .*invalid/],
  ])("%s: sends a rejection with a reason, tool does not run", async (_n, register, reason) => {
    const { s, client, errors } = await setup(TOOL("touch denied.marker"));
    register(client);
    await client.start(task());
    expect(await client.waitForEnd()).toMatchObject({ type: "run.settled" });
    expect(existsSync(p("work/denied.marker"))).toBe(false);
    expect(lastReq(s)).toMatch(reason);
    expect(errors).toEqual([]);
  }, 10_000);

  it("protocol errors unrelated to a call (late decision after timeout -> stale_response) go to onError, task ends normally", async () => {
    // Slow down the second model reply so the task is still running when the late decision arrives
    const turns: ScriptedTurn[] = [TOOL("touch denied.marker")[0], { kind: "text", chunks: ["a", "b", "c"], chunkDelayMs: 200 }];
    const { client, errors } = await setup(turns, { interceptTimeoutMs: 100 });
    client.onIntercept(() => new Promise((r) => setTimeout(() => r({ decision: "allow" }), 200)));
    await client.start(task());
    expect(await client.waitForEnd()).toMatchObject({ type: "run.settled" });
    await vi.waitFor(() => expect(errors).toEqual([expect.objectContaining({ code: "stale_response", requestId: expect.any(String) })]));
    expect(existsSync(p("work/denied.marker"))).toBe(false);
  }, 10_000);
});

describe.sequential("engine-client: connection failure and close", () => {
  it("disconnect before terminal event: waitForEnd rejects, does not fabricate run.cancelled", async () => {
    const events: SequencedEvent[] = [];
    const client = await stub((m, ws) => {
      ws.send(JSON.stringify({ type: "accepted", requestId: m.requestId, sessionId: "s1" }));
      ws.close(1000);
    });
    client.onEvent((e) => events.push(e));
    await client.start(task());
    await expect(client.waitForEnd()).rejects.toThrow(/closed/);
    expect(events).toEqual([]);
  });

  it("two starts pending at once: when the first is rejected before accepted and the second is accepted, waitForEnd (obtained early or late) gets the second task's terminal event", async () => {
    const got: { requestId: string }[] = [];
    const client = await stub((m, ws) => {
      got.push(m);
      if (got.length < 2) return;
      ws.send(JSON.stringify({ type: "error", requestId: got[0].requestId, code: "not_implemented", message: "no" }));
      ws.send(JSON.stringify({ type: "accepted", requestId: got[1].requestId, sessionId: "s2" }));
      ws.send(JSON.stringify({ type: "event", event: { type: "run.settled", sessionId: "s2", seq: 1, at: new Date().toISOString() } }));
    });
    const early = client.waitForEnd();
    const first = client.start(task({ interceptMode: "policy" }));
    const second = client.start(task({ sessionId: "s2" }));
    await expect(first).rejects.toThrow(/not_implemented/);
    await second;
    expect(await early).toMatchObject({ type: "run.settled", sessionId: "s2" });
    expect(await client.waitForEnd()).toMatchObject({ type: "run.settled", sessionId: "s2" });
  });

  it("onEvent / onError callbacks throw: caught by the client and written to stderr, later events still arrive and the terminal result still settles", async () => {
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const client = await stub((m, ws) => {
      ws.send(JSON.stringify({ type: "error", requestId: "unrelated", code: "stale_response", message: "late" }));
      ws.send(JSON.stringify({ type: "accepted", requestId: m.requestId, sessionId: "s1" }));
      const at = new Date().toISOString();
      ws.send(JSON.stringify({ type: "event", event: { type: "text.delta", text: "hi", sessionId: "s1", seq: 1, at } }));
      ws.send(JSON.stringify({ type: "event", event: { type: "run.settled", sessionId: "s1", seq: 2, at } }));
    });
    const seen: string[] = [];
    client.onEvent((e) => { seen.push(e.type); throw new Error("EVENT_BOOM"); });
    client.onError(() => { throw new Error("ERROR_BOOM"); });
    await client.start(task());
    expect(await client.waitForEnd()).toMatchObject({ type: "run.settled" });
    expect(seen).toEqual(["text.delta", "run.settled"]);
    const out = stderr.mock.calls.map((a) => String(a[0])).join("");
    expect(out).toMatch(/onError.*ERROR_BOOM/);
    expect(out.match(/onEvent.*EVENT_BOOM/g)).toHaveLength(2);
  });

  it("invalid server message: connection fails, pending start and waitForEnd both reject, later starts also reject", async () => {
    const client = await stub((_m, ws) => ws.send(JSON.stringify({ type: "accepted" })));
    const waiting = client.waitForEnd();
    await expect(client.start(task())).rejects.toThrow(/invalid runner message/);
    await expect(waiting).rejects.toThrow(/invalid runner message/);
    await expect(client.start(task())).rejects.toThrow();
  });

  it("invalid server message while running: waits on an accepted task reject", async () => {
    const client = await stub((m, ws) => {
      ws.send(JSON.stringify({ type: "accepted", requestId: m.requestId, sessionId: "s1" }));
      ws.send(JSON.stringify({ type: "event", event: { type: "run.settled" } }));
    });
    await client.start(task());
    await expect(client.waitForEnd()).rejects.toThrow(/invalid runner message/);
  });

  it("close(): before start, closes the connection and settles waits; later start is rejected", async () => {
    const { runner, client } = await setup([]);
    const waiting = client.waitForEnd();
    await client.close();
    await expect(waiting).rejects.toThrow(/closed/);
    await expect(client.start(task())).rejects.toThrow(/closed/);
    expect(await runner.done).toEqual({ ok: true });
  }, 10_000);

  it("cancel(): cancelling while running yields run.cancelled, tool does not run", async () => {
    const { client } = await setup(TOOL("touch never.marker"));
    client.onIntercept(() => {
      client.cancel();
      return new Promise(() => {}); // The decision never arrives; the cancel releases the wait
    });
    await client.start(task());
    expect(await client.waitForEnd()).toMatchObject({ type: "run.cancelled" });
    expect(existsSync(p("work/never.marker"))).toBe(false);
  }, 10_000);
});
