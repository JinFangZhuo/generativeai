import { spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { connect as tcpConnect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseRunnerMessage, type RunnerMessage, type StartTask } from "../../packages/engine-protocol/src/index.js";
import { PiEngine } from "../../packages/engine-runner/src/pi-engine.js";
import { startRunnerServer } from "../../packages/engine-runner/src/runner-server.js";
import { fakeModelsJson, startFakeOpenAIServer, TOOL, type FakeOpenAIServer, type ScriptedTurn } from "../helpers/fake-openai-server.js";
import { fifoReader } from "../helpers/fifo.js";

const TERMINAL = new Set(["run.settled", "run.failed", "run.cancelled"]);
type Runner = Awaited<ReturnType<typeof startRunnerServer>>;

let root: string;
let servers: FakeOpenAIServer[];
let runners: Runner[];
const p = (...s: string[]) => join(root, ...s);
const savedTmp = process.env.TMPDIR;

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fp-rs-")));
  for (const d of ["model", "work", "sessions", "tmp"]) mkdirSync(p(d));
  process.env.TMPDIR = p("tmp"); // the engine's scratchDir is created under os.tmpdir(): put it inside this test's root so cleanup can be asserted
  servers = [];
  runners = [];
});
afterEach(async () => {
  vi.restoreAllMocks();
  try {
    await Promise.all(runners.map((r) => r.close()));
    await Promise.all(servers.map((s) => s.close()));
    if (savedTmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = savedTmp;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

async function setup(turns: ScriptedTurn[], o: Partial<Parameters<typeof startRunnerServer>[0]> = {}) {
  const s = await startFakeOpenAIServer(turns);
  servers.push(s);
  writeFileSync(p("model/models.json"), JSON.stringify(fakeModelsJson(s.baseUrl)));
  const runner = await startRunnerServer({ port: 0, modelsPath: p("model/models.json"), workDir: p("work"), sessionsRoot: p("sessions"), ...o });
  runners.push(runner);
  return { s, runner };
}

const start = (o: Partial<StartTask> = {}): StartTask => ({
  type: "start_task", requestId: "A", sessionId: "s1", prompt: "go", model: { provider: "fake", id: "fake-model" },
  contextFiles: [], interceptMode: "callback", ...o,
});

/** Native WebSocket client (built into Node, independent of 9B): collects all messages (each validated against the schema); onMessage can reply immediately */
async function connect(port: number, onMessage?: (m: RunnerMessage, send: (x: unknown) => void) => void) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  const msgs: RunnerMessage[] = [];
  const send = (x: unknown) => ws.send(typeof x === "string" ? x : JSON.stringify(x));
  const closed = new Promise<number>((r) => ws.addEventListener("close", (e) => r(e.code)));
  ws.addEventListener("message", (e) => {
    const parsed = parseRunnerMessage(String(e.data));
    expect(parsed.ok, String(e.data)).toBe(true);
    if (!parsed.ok) return;
    msgs.push(parsed.message);
    onMessage?.(parsed.message, send);
  });
  await new Promise((ok, fail) => { ws.addEventListener("open", ok, { once: true }); ws.addEventListener("error", fail, { once: true }); });
  const until = (pred: (m: RunnerMessage) => boolean) =>
    vi.waitFor(() => { const m = msgs.find(pred); expect(m).toBeDefined(); return m!; }, { timeout: 8000, interval: 10 });
  const events = () => msgs.flatMap((m) => (m.type === "event" ? [m.event] : []));
  return { ws, msgs, send, closed, until, events };
}
type Client = Awaited<ReturnType<typeof connect>>;

const allow = (m: RunnerMessage, send: (x: unknown) => void) => {
  if (m.type === "intercept_request") send({ type: "intercept_decision", requestId: `d-${m.callId}`, callId: m.callId, decision: "allow" });
};
const errors = (c: Client) => c.msgs.filter((m) => m.type === "error");
const scratchLeft = () => readdirSync(p("tmp")).filter((n) => n.startsWith("fp-run-"));
const portClosed = (port: number) =>
  new Promise<boolean>((ok) => { const ws = new WebSocket(`ws://127.0.0.1:${port}`); ws.addEventListener("open", () => { ws.close(); ok(false); }); ws.addEventListener("error", () => ok(true)); });

/** Exactly one terminal event, and it is last; accepted precedes all events */
function checkFlow(c: Client) {
  const i = c.msgs.findIndex((m) => m.type === "accepted");
  expect(i).toBeGreaterThanOrEqual(0);
  expect(c.msgs.findIndex((m) => m.type === "event")).toBeGreaterThan(i);
  const ev = c.events();
  expect(ev.filter((e) => TERMINAL.has(e.type))).toHaveLength(1);
  expect(TERMINAL.has(ev.at(-1)!.type)).toBe(true);
  return ev.map((e) => e.type);
}


describe.sequential("runner server: normal flow", () => {
  it("accepted echoes requestId -> event stream -> run.settled; then connection and listener close, done ok", async () => {
    const { runner } = await setup([{ kind: "text", chunks: ["Hel", "lo"] }]);
    const c = await connect(runner.port);
    c.send(start());
    expect(await c.closed).toBe(1000);
    expect(c.msgs[0]).toEqual({ type: "accepted", requestId: "A", sessionId: "s1" });
    expect(checkFlow(c)).toEqual(["run.started", "text.delta", "text.delta", "model.request.finished", "message.completed", "run.settled"]);
    expect(await runner.done).toEqual({ ok: true });
    expect(await portClosed(runner.port)).toBe(true);
    expect(scratchLeft()).toEqual([]);
  }, 10_000);

  it("decision/confirm round trip: confirm -> tool runs after approval; duplicate decisions and confirms get stale_response (with their own requestId), completed decision unchanged", async () => {
    const { runner } = await setup(TOOL("echo hi > ok.marker"));
    const c = await connect(runner.port, (m, send) => {
      if (m.type === "intercept_request") {
        send({ type: "intercept_decision", requestId: "D1", callId: m.callId, decision: "confirm", reason: "needs human" });
        send({ type: "intercept_decision", requestId: "D2", callId: m.callId, decision: "block", reason: "late" });
      }
      if (m.type === "confirm_request") {
        expect(m).toMatchObject({ callId: "c1", toolName: "bash", reason: "needs human", input: { command: "echo hi > ok.marker" } });
        send({ type: "confirm_response", requestId: "C1", confirmId: m.confirmId, approved: true, by: "tester" });
        send({ type: "confirm_response", requestId: "C2", confirmId: m.confirmId, approved: false, by: "tester", reason: "too late" });
      }
    });
    c.send(start());
    await c.closed;
    expect(checkFlow(c).at(-1)).toBe("run.settled");
    expect(c.events().find((e) => e.type === "tool.finished")).toMatchObject({ isError: false });
    expect(readFileSync(p("work/ok.marker"), "utf8")).toBe("hi\n");
    expect(errors(c)).toEqual([
      expect.objectContaining({ requestId: "D2", code: "stale_response" }),
      expect.objectContaining({ requestId: "C2", code: "stale_response" }),
    ]);
    expect(await runner.done).toEqual({ ok: true });
  }, 10_000);

  it("model ultimately fails: run.failed after accepted; task failure does not affect done (ok:true)", async () => {
    const { runner } = await setup([]);
    const c = await connect(runner.port);
    c.send(start({ model: { provider: "fake", id: "nope" } }));
    await c.closed;
    expect(checkFlow(c)).toEqual(["run.failed"]);
    expect(await runner.done).toEqual({ ok: true });
  }, 10_000);
});

describe.sequential("runner server: pre-start rejections and protocol errors", () => {
  it("policy / resume return not_implemented: no session created, no model request, stays idle and can then start normally", async () => {
    const { s, runner } = await setup([{ kind: "text", chunks: ["ok"] }]);
    const c = await connect(runner.port);
    c.send(start({ requestId: "P", interceptMode: "policy", sessionDir: "sp" }));
    c.send(start({ requestId: "R", resume: { sessionFileRef: "x" }, sessionDir: "sr" }));
    await c.until((m) => m.type === "error" && m.requestId === "R");
    expect(errors(c)).toEqual([
      expect.objectContaining({ requestId: "P", code: "not_implemented" }),
      expect.objectContaining({ requestId: "R", code: "not_implemented" }),
    ]);
    expect(readdirSync(p("sessions"))).toEqual([]);
    expect(s.requests.length).toBe(0);
    expect(scratchLeft()).toEqual([]);
    c.send(start());
    await c.closed;
    expect(checkFlow(c).at(-1)).toBe("run.settled");
  }, 10_000);

  it("malformed input: invalid JSON has no requestId; parseable but invalid fields echo requestId; stays idle", async () => {
    const { runner } = await setup([{ kind: "text", chunks: ["ok"] }]);
    const c = await connect(runner.port);
    c.send("{not json");
    c.send({ type: "start_task", requestId: "BAD", sessionId: "s1" });
    c.send({ type: "nope" });
    await c.until((m) => m.type === "error" && m.requestId === "BAD");
    await vi.waitFor(() => expect(errors(c)).toHaveLength(3));
    expect(errors(c).map((e) => e.type === "error" && [e.code, e.requestId])).toEqual([
      ["invalid_message", undefined], ["invalid_message", "BAD"], ["invalid_message", undefined],
    ]);
    c.send(start());
    await c.closed;
    expect(checkFlow(c).at(-1)).toBe("run.settled");
  }, 10_000);

  it("late decision while idle gets stale_response; cancel is a no-op and does not exit", async () => {
    const { runner } = await setup([{ kind: "text", chunks: ["ok"] }]);
    const c = await connect(runner.port);
    c.send({ type: "cancel", requestId: "X" });
    c.send({ type: "intercept_decision", requestId: "D", callId: "ghost", decision: "allow" });
    await c.until((m) => m.type === "error");
    expect(errors(c)).toEqual([expect.objectContaining({ requestId: "D", code: "stale_response" })]);
    c.send(start());
    await c.closed;
    expect(checkFlow(c).at(-1)).toBe("run.settled");
  }, 10_000);

  it("connection with an Origin header is rejected at handshake and does not take the single client slot", async () => {
    const { runner } = await setup([{ kind: "text", chunks: ["ok"] }]);
    const sock = tcpConnect(runner.port, "127.0.0.1");
    let reply = "";
    sock.on("data", (d) => (reply += d));
    await new Promise((ok) => sock.once("connect", ok));
    sock.write(["GET / HTTP/1.1", "Host: 127.0.0.1", "Origin: http://evil.example", "Upgrade: websocket", "Connection: Upgrade", "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==", "Sec-WebSocket-Version: 13", "", ""].join("\r\n"));
    await new Promise((ok) => sock.once("close", ok));
    expect(reply).toMatch(/^HTTP\/1\.1 403 /);
    expect(reply).not.toMatch(/"type"/); // no runner messages at all
    const c = await connect(runner.port);
    c.send(start());
    expect(await c.closed).toBe(1000);
    expect(c.msgs[0]).toEqual({ type: "accepted", requestId: "A", sessionId: "s1" });
    expect(checkFlow(c).at(-1)).toBe("run.settled");
  }, 10_000);

  it("second connection is rejected; the original connection and task are unaffected", async () => {
    const { runner } = await setup(TOOL("echo hi > ok.marker"));
    const c = await connect(runner.port, allow);
    const second = await connect(runner.port);
    expect(await second.closed).toBe(1008);
    expect(second.msgs).toEqual([]);
    c.send(start());
    await c.closed;
    expect(checkFlow(c).at(-1)).toBe("run.settled");
    expect(existsSync(p("work/ok.marker"))).toBe(true);
  }, 10_000);

  it("second start_task while running: already_running with the second requestId, original task continues", async () => {
    const { runner } = await setup(TOOL("echo hi > ok.marker"));
    const c = await connect(runner.port, (m, send) => {
      if (m.type === "intercept_request") {
        send(start({ requestId: "B", sessionId: "s2" }));
        allow(m, send);
      }
    });
    c.send(start());
    await c.closed;
    expect(c.msgs.filter((m) => m.type === "accepted")).toEqual([{ type: "accepted", requestId: "A", sessionId: "s1" }]);
    expect(errors(c)).toEqual([expect.objectContaining({ requestId: "B", code: "already_running" })]);
    expect(checkFlow(c).at(-1)).toBe("run.settled");
    expect(new Set(c.events().map((e) => e.sessionId))).toEqual(new Set(["s1"]));
    expect(existsSync(p("work/ok.marker"))).toBe(true);
  }, 10_000);
});

describe.sequential("runner server: cancel, disconnect and exit", () => {
  it("cancel (twice) while awaiting a decision: only one run.cancelled, tool not executed, done ok after close", async () => {
    const { s, runner } = await setup(TOOL("touch never.marker"));
    const c = await connect(runner.port, (m, send) => {
      if (m.type === "intercept_request") { send({ type: "cancel", requestId: "X1" }); send({ type: "cancel", requestId: "X2" }); }
    });
    c.send(start());
    expect(await c.closed).toBe(1000);
    expect(checkFlow(c).at(-1)).toBe("run.cancelled");
    expect(errors(c)).toEqual([]);
    expect(await runner.done).toEqual({ ok: true });
    expect(existsSync(p("work/never.marker"))).toBe(false);
    expect(s.requests.length).toBe(1);
    expect(scratchLeft()).toEqual([]);
  }, 10_000);

  it("client disconnects while running: cancel and exit without waiting for reconnect; tool not executed, done ok", async () => {
    const { s, runner } = await setup(TOOL("touch never.marker"));
    const c = await connect(runner.port, (m) => { if (m.type === "intercept_request") c.ws.close(); });
    c.send(start());
    expect(await runner.done).toEqual({ ok: true });
    expect(await portClosed(runner.port)).toBe(true);
    expect(existsSync(p("work/never.marker"))).toBe(false);
    expect(s.requests.length).toBe(1);
    expect(scratchLeft()).toEqual([]);
  }, 10_000);

  it("client disconnects while idle: exit directly, done ok", async () => {
    const { runner } = await setup([]);
    const c = await connect(runner.port);
    c.ws.close();
    expect(await runner.done).toEqual({ ok: true });
  }, 10_000);

  it("idle timeout: exits with no client; closes the connection and exits when connected but never started", async () => {
    const { runner } = await setup([], { idleTimeoutMs: 200 });
    expect(await runner.done).toEqual({ ok: true });
    expect(await portClosed(runner.port)).toBe(true);

    const r2 = await startRunnerServer({ port: 0, modelsPath: p("model/models.json"), workDir: p("work"), sessionsRoot: p("sessions"), idleTimeoutMs: 300 });
    runners.push(r2);
    const c = await connect(r2.port);
    expect(await c.closed).toBe(1000);
    expect(await r2.done).toEqual({ ok: true });
  }, 10_000);

  it("start_task arriving after shutdown has begun (close() before start): not accepted, engine not started", async () => {
    const { s, runner } = await setup([{ kind: "text", chunks: ["ok"] }]);
    const c = await connect(runner.port);
    const closing = runner.close();
    c.send(start());
    await closing;
    expect(await runner.done).toEqual({ ok: true });
    await new Promise((r) => setTimeout(r, 500)); // give a wrongly started engine time to create scratchDir and request the model
    expect(c.msgs.filter((m) => m.type === "accepted")).toEqual([]);
    expect(s.requests.length).toBe(0);
    expect(scratchLeft()).toEqual([]);
  }, 10_000);

  it("client never sends a close frame: done still resolves within seconds, not delayed by ws's 30-second handshake timeout", async () => {
    const { runner } = await setup([]);
    // complete the WebSocket upgrade by hand and then read/write no frames, simulating a client that never replies with a close frame
    const sock = tcpConnect(runner.port, "127.0.0.1");
    await new Promise((ok) => sock.once("connect", ok));
    sock.write(["GET / HTTP/1.1", "Host: 127.0.0.1", "Upgrade: websocket", "Connection: Upgrade", "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==", "Sec-WebSocket-Version: 13", "", ""].join("\r\n"));
    await new Promise((ok) => sock.once("data", ok)); // 101 Switching Protocols
    try {
      const t0 = Date.now();
      await runner.close();
      expect(await runner.done).toEqual({ ok: true });
      expect(Date.now() - t0).toBeLessThan(3000);
    } finally {
      sock.destroy();
    }
  }, 40_000);

  it("external close() while running: client receives run.cancelled then the connection closes; both close and done complete", async () => {
    const { runner } = await setup(TOOL("touch never.marker"));
    let closing: Promise<void> | undefined;
    const c = await connect(runner.port, (m) => { if (m.type === "intercept_request") closing = runner.close(); });
    c.send(start());
    expect(await c.closed).toBe(1000);
    await closing;
    expect(checkFlow(c).at(-1)).toBe("run.cancelled");
    expect(await runner.done).toEqual({ ok: true });
    expect(existsSync(p("work/never.marker"))).toBe(false);
  }, 10_000);

  it("engine cleanup fails: only the engine-published run.failed is forwarded, done ok:false, logged to stderr", async () => {
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    // the reader closes at tool interception: the writer must be open by then, so later recording writes get EPIPE
    const reader = fifoReader(p("raw.fifo"));
    const { runner } = await setup(TOOL("true"), { recordPiEventsPath: p("raw.fifo") });
    const c = await connect(runner.port, (m, send) => { if (m.type === "intercept_request") closeSync(reader); allow(m, send); });
    c.send(start());
    await c.closed;
    expect(checkFlow(c)).toEqual(["run.started", "model.request.finished", "tool.started", "tool.finished", "text.delta", "model.request.finished", "message.completed", "run.failed"]);
    expect((c.events().at(-1) as { reason: string }).reason).toMatch(/cleanup failed: .*EPIPE/);
    expect(await runner.done).toEqual({ ok: false });
    expect(stderr.mock.calls.map((a) => String(a[0])).join("")).toMatch(/cleanup failed/);
  }, 10_000);

  it("engine run never ends: after close(), done still resolves to ok:false within the backstop limit", async () => {
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    vi.spyOn(PiEngine.prototype, "run").mockReturnValue(new Promise<void>(() => {}));
    const { runner } = await setup([]);
    const c = await connect(runner.port);
    c.send(start());
    await c.until((m) => m.type === "accepted");
    const t0 = Date.now();
    await runner.close();
    expect(await runner.done).toEqual({ ok: false });
    expect(Date.now() - t0).toBeLessThan(8000);
    expect(await c.closed).toBe(1000);
  }, 15_000);
});

describe.sequential("runner process entry", () => {
  const MAIN = join(import.meta.dirname, "../../packages/engine-runner/src/main.ts");
  const run = (args: string[]) => {
    const child = spawn(process.execPath, ["--import", "tsx", MAIN, ...args], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    const exit = new Promise<number | null>((r) => child.on("exit", (code) => r(code)));
    return { child, exit, out: () => out, err: () => err };
  };

  it("port already in use: stderr reports failed to listen, exits with 1", async () => {
    const busy = createServer();
    const port = await new Promise<number>((ok) => busy.listen(0, "127.0.0.1", () => ok((busy.address() as { port: number }).port)));
    try {
      const r = run(["--port", String(port), "--models", p("m.json"), "--workdir", p("work"), "--sessions-root", p("sessions")]);
      expect(await r.exit).toBe(1);
      expect(r.err()).toMatch(/failed to listen/);
      expect(r.out()).toBe("");
    } finally {
      busy.close();
    }
  }, 15_000);

  it("invalid integer argument (--idle-timeout-ms abc): nonzero exit, does not listen", async () => {
    const r = run(["--port", "0", "--models", p("m.json"), "--workdir", p("work"), "--sessions-root", p("sessions"), "--idle-timeout-ms", "abc"]);
    expect(await r.exit).not.toBe(0);
    expect(r.err()).toMatch(/--idle-timeout-ms/);
    expect(r.out()).toBe("");
  }, 15_000);

  it("missing --sessions-root: stderr error, nonzero exit, does not listen", async () => {
    const r = run(["--port", "0", "--models", p("m.json"), "--workdir", p("work")]);
    expect(await r.exit).not.toBe(0);
    expect(r.err()).toMatch(/--sessions-root/);
    expect(r.out()).toBe("");
  }, 15_000);

  it("stdout has only one line RUNNER_LISTENING <port>; after SIGTERM cleans up and exits with 0", async () => {
    const r = run(["--port", "0", "--models", p("m.json"), "--workdir", p("work"), "--sessions-root", p("sessions")]);
    await vi.waitFor(() => expect(r.out()).toMatch(/\n$/), { timeout: 10_000, interval: 20 });
    const m = /^RUNNER_LISTENING (\d+)\n$/.exec(r.out());
    expect(m).not.toBeNull(); // no connection probe here: a client disconnect by itself would make the runner exit
    r.child.kill("SIGTERM");
    expect(await r.exit).toBe(0);
    expect(r.out()).toBe(m![0]);
  }, 15_000);
});
