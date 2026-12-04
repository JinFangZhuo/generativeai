import { execFileSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { groupAlive, killGroup, spawnRunner, type EngineClient, type RunnerProcess } from "../../packages/engine-client/src/index.js";
import { parseRunnerMessage, type ProtocolError, type RunnerMessage, type SequencedEvent, type StartTask } from "../../packages/engine-protocol/src/index.js";
import { fakeModelsJson, startFakeOpenAIServer, TOOL, type FakeOpenAIServer, type ScriptedTurn } from "../helpers/fake-openai-server.js";
import { fifoReader, fillFifo } from "../helpers/fifo.js";

// Across a real child-process boundary: the 9A CLI launches the runner and the 9B client calls it. Exit evidence uses only exit codes, tool process groups, delayed markers and temp dirs, with no product diagnostic messages
const MAIN = join(import.meta.dirname, "../../packages/engine-runner/src/main.ts");
const TERMINAL = new Set(["run.settled", "run.failed", "run.cancelled"]);
const TOOL_SLEEP_S = 2;

// Test timeout: WSL2 VM-wide stalls (soft lockup) can last tens of seconds, so leave plenty of margin; FIFO tests themselves wait for the open or stop deadline (12-17 seconds each)
const T = 60_000;
const T_FIFO = 90_000;

/**
 * Each test calls this once at the start to get its own temp dir, process list and helpers.
 * No file-level shared variables: after a test times out its functions keep running in the background, and with shared root/groups the leftover code would write into the next test's dir
 * (during WSL stalls models.json got overwritten, causing cascading failures); the closure confines leftover code to its own copy.
 */
function setup() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "fp-rp-")));
  const p = (...s: string[]) => join(root, ...s);
  for (const d of ["model", "work", "sessions", "tmp"]) mkdirSync(p(d));
  const servers: FakeOpenAIServer[] = [];
  const clients: EngineClient[] = [];
  // Process groups force-killed at the end: the runner group (launcher's job); tool groups are a test-only fallback (learned via tool.pid) that a real launcher cannot see (engine.md tool processes)
  const groups: number[] = [];
  const exits: Promise<unknown>[] = [];
  let finished = false;

  // Also runs on test failure or timeout: first kill runner and tools by process group and wait for the runner to be reaped, then close the client and fake model server, and delete the temp dir
  onTestFinished(async () => {
    finished = true;
    try {
      for (const g of groups) killGroup(g);
      await Promise.all(exits);
      await Promise.all(clients.map((c) => c.close()));
      await Promise.all(servers.map((s) => s.close()));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  /** Launcher (engine-client's spawnRunner, shared with t1-real-run): runs the runner in its own process group and waits for the RUNNER_LISTENING line on stdout */
  async function launch(turns: ScriptedTurn[], args: string[] = [], env: NodeJS.ProcessEnv = {}, stopTimeoutMs?: number) {
    const s = await startFakeOpenAIServer(turns);
    // The test has already ended (leftover code after a timeout): cleanup already ran, so do not start new servers or processes
    if (finished) {
      await s.close();
      throw new Error("test already finished");
    }
    servers.push(s);
    writeFileSync(p("model/models.json"), JSON.stringify(fakeModelsJson(s.baseUrl)));
    const runner = spawnRunner({
      args: ["--import", "tsx", MAIN, "--port", "0", "--models", p("model/models.json"), "--workdir", p("work"), "--sessions-root", p("sessions"), "--idle-timeout-ms", "10000", ...args],
      // TMPDIR points at the test root: the engine's scratchDir is created under os.tmpdir(), making cross-process cleanup easy to assert
      env: { ...process.env, TMPDIR: p("tmp"), ...env },
      stopTimeoutMs,
    });
    if (runner.pid !== undefined) groups.push(runner.pid);
    exits.push(runner.exit);
    const port = await runner.listening;
    return { s, port, runner, exit: runner.exit, err: runner.stderr, listeningAt: performance.now() };
  }

  async function connect(r: { runner: RunnerProcess }) {
    const client = await r.runner.connect();
    clients.push(client);
    const events: SequencedEvent[] = [];
    const errors: ProtocolError[] = [];
    client.onEvent((e) => events.push(e));
    client.onError((e) => errors.push(e));
    return { client, events, errors };
  }

  const scratchLeft = () => readdirSync(p("tmp")).filter((n) => n.startsWith("fp-run-"));

  /** The tool never ran: the runner has exited, and if a detached bash had been spawned before exit the touch would finish within milliseconds; wait 500 ms before checking so it cannot appear after the assertion */
  async function neverRan(marker: string) {
    await new Promise((r) => setTimeout(r, 500));
    expect(existsSync(p("work", marker))).toBe(false);
  }

  /** The tool is running: its pid was read and the process group is alive right now (so the later "group is gone" check is not vacuous) */
  async function toolRunning() {
    const pid = await vi.waitFor(
      () => {
        const m = /^(\d+)\n$/.exec(existsSync(p("work/tool.pid")) ? readFileSync(p("work/tool.pid"), "utf8") : "");
        expect(m).not.toBeNull();
        return Number(m![1]);
      },
      { timeout: 8000, interval: 10 },
    );
    groups.push(pid);
    expect(groupAlive(pid)).toBe(true);
    return { pid, at: performance.now() };
  }

  /** The tool is not alive: its process group is gone, and the marker still has not appeared after the tool's sleep duration */
  async function toolGone(tool: { pid: number; at: number }) {
    await vi.waitFor(() => expect(groupAlive(tool.pid)).toBe(false), { timeout: 3000, interval: 20 });
    // Negative assertions must wait: if sleep escaped termination, the marker would appear about TOOL_SLEEP_S seconds after the tool started
    const wait = tool.at + TOOL_SLEEP_S * 1000 + 700 - performance.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    expect(existsSync(p("work/late.marker"))).toBe(false);
  }

  return { root, p, groups, exits, launch, connect, scratchLeft, neverRan, toolRunning, toolGone };
}

const task = (o: Partial<StartTask> = {}): Omit<StartTask, "type" | "requestId"> => ({
  sessionId: "s1", prompt: "go", model: { provider: "fake", id: "fake-model" }, contextFiles: [], interceptMode: "callback", ...o,
});
// The tool first writes its pid (pi starts it detached, so the pid is the process group id), and writes the marker only after sleeping: when terminated correctly the marker never appears
const SLOW_TOOL = TOOL(`echo $$ > tool.pid; sleep ${TOOL_SLEEP_S}; touch late.marker`);
const SLOW_TEXT: ScriptedTurn[] = [{ kind: "text", chunks: Array.from({ length: 20 }, (_, i) => `t${i} `), chunkDelayMs: 200 }];
const allow = async () => ({ decision: "allow" as const });
const confirm = async () => ({ decision: "confirm" as const, reason: "needs human" });
const never = () => new Promise<never>(() => {});
// No waiting for reconnect after a disconnect: exits right after cancel cleanup + connection close (at most 1 second)
const DISCONNECT_EXIT_MS = 2500;

/** Exactly one terminal event, and it is last */
function checkFlow(events: SequencedEvent[]) {
  expect(events.filter((e) => TERMINAL.has(e.type))).toHaveLength(1);
  expect(TERMINAL.has(events.at(-1)!.type)).toBe(true);
  return events.map((e) => e.type);
}

describe.sequential("runner process: normal completion and idle exit", () => {
  it("normal completion: single run.settled at the end, no events after it, process exits 0 within 5 seconds, scratchDir cleaned up", async () => {
    const { launch, connect, scratchLeft } = setup();
    const r = await launch([{ kind: "text", chunks: ["Hel", "lo"] }]);
    const { client, events, errors } = await connect(r);
    await client.start(task());
    expect(await client.waitForEnd()).toMatchObject({ type: "run.settled" });
    const endAt = performance.now();
    const exit = await r.exit;
    expect(exit.code).toBe(0);
    expect(exit.at - endAt).toBeLessThan(5000);
    expect(checkFlow(events)).toEqual(["run.started", "text.delta", "text.delta", "model.request.finished", "message.completed", "run.settled"]);
    expect(errors).toEqual([]);
    expect(scratchLeft()).toEqual([]);
  }, T);

  it("no client: exits 0 after idle timeout", async () => {
    const { launch } = setup();
    const r = await launch([], ["--idle-timeout-ms", "300"]);
    const exit = await r.exit;
    expect(exit.code).toBe(0);
    expect(exit.at - r.listeningAt).toBeLessThan(3000);
    expect(r.s.requests).toEqual([]);
  }, T);

  it("connected but never started: closes the connection after idle timeout and exits 0", async () => {
    const { launch, connect } = setup();
    const r = await launch([], ["--idle-timeout-ms", "300"]);
    const { client } = await connect(r);
    const connectedAt = performance.now();
    await expect(client.waitForEnd()).rejects.toThrow(/closed/);
    const exit = await r.exit;
    expect(exit.code).toBe(0);
    expect(exit.at - connectedAt).toBeLessThan(3000);
    expect(r.s.requests).toEqual([]);
  }, T);
});

describe.sequential("runner process: cancel and disconnect", () => {
  it("cancel during slow stream: run.cancelled, model stream not fully read, exits 0", async () => {
    const { launch, connect, scratchLeft } = setup();
    const r = await launch(SLOW_TEXT);
    const { client, events } = await connect(r);
    client.onEvent((e) => {
      events.push(e);
      if (e.type === "text.delta" && events.filter((x) => x.type === "text.delta").length === 1) client.cancel();
    });
    await client.start(task());
    expect(await client.waitForEnd()).toMatchObject({ type: "run.cancelled" });
    expect(checkFlow(events).at(-1)).toBe("run.cancelled");
    expect(events.filter((e) => e.type === "text.delta").length).toBeLessThan(20);
    expect((await r.exit).code).toBe(0);
    expect(scratchLeft()).toEqual([]);
  }, T);

  it("disconnect during slow stream: client wait rejects (no fabricated run.cancelled), runner cancels and exits 0", async () => {
    const { launch, connect, scratchLeft } = setup();
    const r = await launch(SLOW_TEXT);
    const { client, events } = await connect(r);
    let closedAt = 0;
    client.onEvent((e) => {
      events.push(e);
      if (e.type === "text.delta" && !closedAt) (closedAt = performance.now()), void client.close();
    });
    await client.start(task());
    await expect(client.waitForEnd()).rejects.toThrow(/closed/);
    expect(events.some((e) => TERMINAL.has(e.type))).toBe(false);
    const exit = await r.exit;
    expect(exit.code).toBe(0);
    expect(exit.at - closedAt).toBeLessThan(DISCONNECT_EXIT_MS);
    expect(r.s.stats.writes).toBeLessThan(20); // Writing all 20 text chunks takes at least 22 writes
    expect(scratchLeft()).toEqual([]);
  }, T);

  it("cancel while tool runs: run.cancelled, tool process group terminated, delayed marker never appears, exits 0", async () => {
    const { launch, connect, scratchLeft, toolRunning, toolGone } = setup();
    const r = await launch(SLOW_TOOL);
    const { client, events } = await connect(r);
    client.onIntercept(allow);
    await client.start(task());
    const tool = await toolRunning();
    client.cancel();
    expect(await client.waitForEnd()).toMatchObject({ type: "run.cancelled" });
    expect(checkFlow(events).at(-1)).toBe("run.cancelled");
    expect((await r.exit).code).toBe(0);
    await toolGone(tool);
    expect(scratchLeft()).toEqual([]);
  }, T);

  it("disconnect while tool runs: runner cancels and exits 0, tool process group terminated, delayed marker never appears", async () => {
    const { launch, connect, scratchLeft, toolRunning, toolGone } = setup();
    const r = await launch(SLOW_TOOL);
    const { client } = await connect(r);
    client.onIntercept(allow);
    await client.start(task());
    const tool = await toolRunning();
    const closedAt = performance.now();
    await client.close();
    await expect(client.waitForEnd()).rejects.toThrow(/closed/);
    const exit = await r.exit;
    expect(exit.code).toBe(0);
    expect(exit.at - closedAt).toBeLessThan(DISCONNECT_EXIT_MS);
    expect(exit.at).toBeLessThan(tool.at + TOOL_SLEEP_S * 1000); // Did not wait for the tool to finish naturally
    await toolGone(tool);
    expect(scratchLeft()).toEqual([]);
  }, T);

  it("repeated cancel while awaiting decision: single run.cancelled, no protocol error, tool does not run, exits 0", async () => {
    const { launch, connect, scratchLeft, neverRan } = setup();
    const r = await launch(TOOL("touch never.marker"));
    const { client, events, errors } = await connect(r);
    client.onIntercept(() => {
      client.cancel();
      client.cancel();
      return never();
    });
    await client.start(task());
    expect(await client.waitForEnd()).toMatchObject({ type: "run.cancelled" });
    expect(checkFlow(events).at(-1)).toBe("run.cancelled");
    expect((await r.exit).code).toBe(0);
    expect(errors).toEqual([]);
    await neverRan("never.marker");
    expect(r.s.requests.length).toBe(1);
    expect(scratchLeft()).toEqual([]);
  }, T);

  it("disconnect while awaiting decision: exits 0, tool does not run", async () => {
    const { launch, connect, scratchLeft, neverRan } = setup();
    const r = await launch(TOOL("touch never.marker"));
    const { client } = await connect(r);
    let closedAt = 0;
    client.onIntercept(() => ((closedAt = performance.now()), void client.close(), never()));
    await client.start(task());
    await expect(client.waitForEnd()).rejects.toThrow(/closed/);
    const exit = await r.exit;
    expect(exit.code).toBe(0);
    expect(exit.at - closedAt).toBeLessThan(DISCONNECT_EXIT_MS);
    await neverRan("never.marker");
    expect(r.s.requests.length).toBe(1);
    expect(scratchLeft()).toEqual([]);
  }, T);

  it("cancel while awaiting confirmation: run.cancelled, tool does not run, exits 0", async () => {
    const { launch, connect, scratchLeft, neverRan } = setup();
    const r = await launch(TOOL("touch never.marker"));
    const { client, events } = await connect(r);
    client.onIntercept(confirm);
    client.onConfirm(() => (client.cancel(), never()));
    await client.start(task());
    expect(await client.waitForEnd()).toMatchObject({ type: "run.cancelled" });
    expect(checkFlow(events).at(-1)).toBe("run.cancelled");
    expect((await r.exit).code).toBe(0);
    await neverRan("never.marker");
    expect(scratchLeft()).toEqual([]);
  }, T);

  it("disconnect while awaiting confirmation: exits 0, tool does not run", async () => {
    const { launch, connect, scratchLeft, neverRan } = setup();
    const r = await launch(TOOL("touch never.marker"));
    const { client } = await connect(r);
    client.onIntercept(confirm);
    let closedAt = 0;
    client.onConfirm(() => ((closedAt = performance.now()), void client.close(), never()));
    await client.start(task());
    await expect(client.waitForEnd()).rejects.toThrow(/closed/);
    const exit = await r.exit;
    expect(exit.code).toBe(0);
    expect(exit.at - closedAt).toBeLessThan(DISCONNECT_EXIT_MS);
    await neverRan("never.marker");
    expect(scratchLeft()).toEqual([]);
  }, T);
});

describe.sequential("runner process: protocol errors do not affect the task", () => {
  it("late approval: confirmation timeout acts as block, the later approval gets stale_response, tool does not run, task ends normally", async () => {
    const { p, launch, connect } = setup();
    // Slow down the second model reply so the task is still running when the late approval arrives
    const r = await launch([TOOL("touch denied.marker")[0], { kind: "text", chunks: ["a", "b", "c", "d", "e"], chunkDelayMs: 300 }], ["--confirm-timeout-ms", "200"]);
    const { client, events, errors } = await connect(r);
    client.onIntercept(confirm);
    client.onConfirm(() => new Promise((ok) => setTimeout(() => ok({ approved: true, by: "tester" }), 500)));
    await client.start(task());
    expect(await client.waitForEnd()).toMatchObject({ type: "run.settled" });
    expect(errors).toEqual([expect.objectContaining({ code: "stale_response" })]);
    expect(events.find((e) => e.type === "tool.finished")).toMatchObject({ isError: true });
    expect(existsSync(p("work/denied.marker"))).toBe(false);
    expect((await r.exit).code).toBe(0);
  }, T);

  it("second start while running: only the second is rejected (already_running), original task completes, exits 0", async () => {
    const { p, launch, connect } = setup();
    const r = await launch(TOOL("echo hi > ok.marker"));
    const { client, events, errors } = await connect(r);
    let second: Promise<string> | undefined;
    client.onIntercept(async () => {
      second = client.start(task({ sessionId: "s2" })).then(() => "accepted", (e: Error) => e.message);
      await second;
      return { decision: "allow" };
    });
    await client.start(task());
    expect(await client.waitForEnd()).toMatchObject({ type: "run.settled", sessionId: "s1" });
    expect(await second).toMatch(/already_running/);
    expect(errors).toEqual([]);
    expect(new Set(events.map((e) => e.sessionId))).toEqual(new Set(["s1"]));
    expect(readFileSync(p("work/ok.marker"), "utf8")).toBe("hi\n");
    expect((await r.exit).code).toBe(0);
  }, T);

  it("bad JSON: invalid_message with no requestId, runner stays idle without exiting, then starts normally and exits 0", async () => {
    const { launch } = setup();
    // The 9B client validates before sending and cannot send invalid JSON: use Node's built-in WebSocket to send a raw frame
    const r = await launch([{ kind: "text", chunks: ["ok"] }]);
    const ws = new WebSocket(`ws://127.0.0.1:${r.port}`);
    const raw: string[] = [];
    // Only collect inside the listener and assert outside: assertion errors thrown inside a listener do not fail the test
    const msgs = () =>
      raw.map((d) => {
        const parsed = parseRunnerMessage(d);
        expect(parsed.ok, d).toBe(true);
        return (parsed as { message: RunnerMessage }).message;
      });
    const closed = new Promise<number>((ok) => ws.addEventListener("close", (e) => ok(e.code)));
    ws.addEventListener("message", (e) => raw.push(String(e.data)));
    try {
      await new Promise((ok, fail) => { ws.addEventListener("open", ok, { once: true }); ws.addEventListener("error", fail, { once: true }); });
      ws.send("{not json");
      await vi.waitFor(() => expect(msgs()).toEqual([expect.objectContaining({ type: "error", code: "invalid_message" })]));
      expect(msgs()[0]).not.toHaveProperty("requestId");
      ws.send(JSON.stringify({ ...task(), type: "start_task", requestId: "A" }));
      expect(await closed).toBe(1000);
      const ev = msgs().flatMap((m) => (m.type === "event" ? [m.event] : []));
      expect(checkFlow(ev).at(-1)).toBe("run.settled");
      expect((await r.exit).code).toBe(0);
    } finally {
      ws.close();
    }
  }, T);
});

describe.sequential("runner process: failing to open the diagnostics file is a start failure (engine.md first-event rule)", () => {
  it("diagnostics file directory missing: emits only run.failed, tool does not run, exits 0", async () => {
    const { p, launch, connect, neverRan } = setup();
    const r = await launch(TOOL("touch ran.marker"), ["--record-pi-events", p("no-such-dir/raw.jsonl")]);
    const { client, events } = await connect(r);
    client.onIntercept(allow);
    await client.start(task());
    expect(await client.waitForEnd()).toMatchObject({ type: "run.failed", reason: expect.stringMatching(/ENOENT.*no-such-dir/) });
    expect(events.map((e) => e.type)).toEqual(["run.failed"]);
    expect((await r.exit).code).toBe(0);
    await neverRan("ran.marker");
  }, T);

  // FIFO with no reader: the open hangs in the thread pool, neither succeeding nor failing
  it("diagnostics file is a FIFO with no reader: emits run.failed after about 5 seconds (reason contains timed out), tool does not run", async () => {
    const { p, launch, connect, neverRan } = setup();
    execFileSync("mkfifo", [p("raw.fifo")]);
    const r = await launch(TOOL("touch ran.marker"), ["--record-pi-events", p("raw.fifo")]);
    const { client, events } = await connect(r);
    client.onIntercept(allow);
    await client.start(task());
    const t0 = performance.now();
    const end = await client.waitForEnd();
    expect(end).toMatchObject({ type: "run.failed", reason: expect.stringMatching(/timed out/) });
    expect((end as { reason: string }).reason).not.toMatch(/cleanup/);
    expect(performance.now() - t0).toBeGreaterThan(4500);
    expect(events.map((e) => e.type)).toEqual(["run.failed"]);
    // The stuck open may prevent the runner from exiting on its own: a launcher force-kill at the stop deadline also passes
    const stopped = await r.runner.stop();
    expect(stopped.forced || stopped.code === 0).toBe(true);
    await neverRan("ran.marker");
  }, T_FIFO);

  it("cancel received while waiting for open: ends immediately with run.cancelled, tool does not run", async () => {
    const { p, launch, connect, neverRan } = setup();
    execFileSync("mkfifo", [p("raw.fifo")]);
    const r = await launch(TOOL("touch ran.marker"), ["--record-pi-events", p("raw.fifo")]);
    const { client, events } = await connect(r);
    client.onIntercept(allow);
    await client.start(task());
    const t0 = performance.now();
    r.runner.cancel();
    expect(await client.waitForEnd()).toMatchObject({ type: "run.cancelled" });
    expect(performance.now() - t0).toBeLessThan(2000); // Far shorter than the 5-second open deadline
    expect(events.map((e) => e.type)).toEqual(["run.cancelled"]);
    const stopped = await r.runner.stop();
    expect(stopped.forced || stopped.code === 0).toBe(true);
    await neverRan("ran.marker");
  }, T_FIFO);
});

describe.sequential("runner process: cleanup failure and timeout (fault injection)", () => {
  // Close the read end at tool interception: the write end must be open by then (opened before session creation), so later recorder writes get EPIPE
  it("cleanup failure (diagnostics file read end closed, write gets EPIPE): run.failed with cleanup reason, exits 1", async () => {
    const { p, launch, connect } = setup();
    const reader = fifoReader(p("raw.fifo"));
    const r = await launch(TOOL("true"), ["--record-pi-events", p("raw.fifo")]);
    const { client } = await connect(r);
    client.onIntercept(async () => (closeSync(reader), { decision: "allow" as const }));
    await client.start(task());
    expect(await client.waitForEnd()).toMatchObject({ type: "run.failed", reason: expect.stringMatching(/cleanup failed: .*EPIPE/) });
    expect((await r.exit).code).toBe(1);
    expect(r.err()).toMatch(/cleanup failed/);
  }, T);

  // Read end open but not read and pipe full: the runner's recorder writes hang in the thread pool, the recorder's close never completes, and cleanup necessarily exceeds the 5-second deadline
  it("cleanup timeout: run.failed with timeout reason; runner exits 1 once the stuck write is released", async () => {
    const { p, launch, connect } = setup();
    const fd = fifoReader(p("raw.fifo"));
    fillFifo(p("raw.fifo"));
    const r = await launch([{ kind: "text", chunks: ["ok"] }], ["--record-pi-events", p("raw.fifo")]);
    const { client } = await connect(r);
    await client.start(task());
    expect(await client.waitForEnd()).toMatchObject({ type: "run.failed", reason: expect.stringMatching(/cleanup failed: timed out after 5000 ms/) });
    // A blocked syscall makes process.exit hang while reclaiming the libuv thread pool: keep draining the pipe to unblock it so the runner's own exit code can be observed.
    // Keep the read end open until the runner exits: closing it would turn writes into EPIPE, which is not the path this test observes
    const buf = Buffer.alloc(65536);
    const drain = setInterval(() => {
      try {
        while (readSync(fd, buf) > 0);
      } catch {} // EAGAIN: write end is open but no data yet
    }, 20);
    try {
      expect((await r.exit).code).toBe(1);
    } finally {
      clearInterval(drain);
      closeSync(fd);
    }
    expect(r.err()).toMatch(/cleanup failed/);
  }, T);

  it("cleanup timeout and runner stuck on exit: emits run.failed with reason; pi ended the tool before the hang; launcher force-kills the runner group at the stop deadline", async () => {
    const { p, groups, launch, connect, toolRunning, toolGone } = setup();
    const fd = fifoReader(p("raw.fifo"));
    fillFifo(p("raw.fifo"));
    try {
      const r = await launch(SLOW_TOOL, ["--record-pi-events", p("raw.fifo")]);
      const { client } = await connect(r);
      client.onIntercept(allow);
      await client.start(task());
      const tool = await toolRunning();
      const t0 = performance.now();
      r.runner.cancel();
      expect(await client.waitForEnd()).toMatchObject({ type: "run.failed", reason: expect.stringMatching(/cleanup failed: timed out after 5000 ms/) });
      // Cleanup order is session.abort/dispose first, recorder close after: pi ends the tool before the recorder hangs, independent of the launcher (the group kill cannot reach the tool group anyway)
      await toolGone(tool);
      // Launcher stop deadline (engine.md process exit, default 10 seconds, counted from sending cancel): if not exited by then, force-kill the runner's whole process group and treat it as a non-zero exit
      const stopped = await r.runner.stop();
      expect(stopped.forced || stopped.code === 1).toBe(true); // Stuck on exit (force-killed) or exited 1 on its own
      // External timing: the terminal event arrives after about 5 seconds and stop() is called even later, yet the deadline must still count from the cancel
      expect(stopped.at - t0).toBeLessThan(10_000 + 1000);
      expect(groupAlive(groups[0]!)).toBe(false);
    } finally {
      closeSync(fd);
    }
  }, T_FIFO);
});

const toolNames = (req: unknown) => (req as { tools?: { function: { name: string } }[] }).tools?.map((t) => t.function.name);
const sysPrompt = (req: unknown) => String((req as { messages: { role: string; content: unknown }[] }).messages.find((m) => m.role === "system")?.content);
const section = (text: string, name: string) => new RegExp(`<${name}>\\n([\\s\\S]*?)\\n</${name}>`).exec(text)?.[1];
const toolMessages = (req: unknown) => (req as { messages: { role: string; content: unknown }[] }).messages.filter((m) => m.role === "tool").map((m) => String(m.content));

describe.sequential("runner process: active tools --tools and offline (engine.md active tools, external programs and offline)", () => {
  it("no --tools: keeps pi defaults read/bash/edit/write", async () => {
    const { launch, connect } = setup();
    const r = await launch([{ kind: "text", chunks: ["ok"] }]);
    const { client } = await connect(r);
    await client.start(task());
    expect(await client.waitForEnd()).toMatchObject({ type: "run.settled" });
    expect(toolNames(r.s.requests[0])).toEqual(["read", "bash", "edit", "write"]);
    expect((await r.exit).code).toBe(0);
  }, T);

  it("--tools read,grep: request declares only these two tools, system prompt tools/rules sections change accordingly, rules section has no bash rule", async () => {
    const { launch, connect } = setup();
    const r = await launch([{ kind: "text", chunks: ["ok"] }], ["--tools", "read,grep"]);
    const { client } = await connect(r);
    await client.start(task());
    expect(await client.waitForEnd()).toMatchObject({ type: "run.settled" });
    expect(toolNames(r.s.requests[0])).toEqual(["read", "grep"]);
    const sys = sysPrompt(r.s.requests[0]);
    expect(section(sys, "tools")).toMatch(/^- read: .*\n- grep: /);
    const rules = section(sys, "rules")!;
    expect(rules).toBeDefined();
    expect(rules).not.toMatch(/bash/i);
    expect(rules).toContain("Use read to examine files");
    expect((await r.exit).code).toBe(0);
  }, T);

  it.each(["", "nope", "read,nope", "read,", "read,*", "*", "+read", "-bash", "mcp__x", "READ"])("--tools %j: does not listen, exits non-zero, stderr explains why", async (tools) => {
    const { p, groups, exits } = setup();
    const runner = spawnRunner({
      args: ["--import", "tsx", MAIN, "--port", "0", "--models", p("model/models.json"), "--workdir", p("work"), "--sessions-root", p("sessions"), `--tools=${tools}`], // = form: parseArgs will not treat -bash as an option
      env: { ...process.env, TMPDIR: p("tmp") },
    });
    if (runner.pid !== undefined) groups.push(runner.pid);
    exits.push(runner.exit);
    await expect(runner.listening).rejects.toThrow(/before listening/);
    expect((await runner.exit).code).not.toBe(0);
    expect(runner.stderr()).toMatch(/^runner: --tools /m); // Not parseArgs' Unknown option
  }, T);

  // Thinking level (engine.md thinking level): the model entry needs reasoning:true plus qwen compat, otherwise pi downgrades the level to off and pass-through cannot be tested
  it("--thinking low passes through as the pi session thinking level; off when not given", async () => {
    const { p, launch, connect } = setup();
    for (const [args, on] of [[["--thinking", "low"], true], [[], false]] as const) {
      const r = await launch([{ kind: "text", chunks: ["ok"] }], [...args]);
      const cfg = fakeModelsJson(r.s.baseUrl) as { providers: { fake: { compat: object; models: object[] } } };
      Object.assign(cfg.providers.fake.compat, { thinkingFormat: "qwen" });
      Object.assign(cfg.providers.fake.models[0]!, { reasoning: true });
      writeFileSync(p("model/models.json"), JSON.stringify(cfg)); // Model config is read only when the task starts
      const { client } = await connect(r);
      await client.start(task());
      expect(await client.waitForEnd()).toMatchObject({ type: "run.settled" });
      expect(r.s.requests[0]).toMatchObject({ enable_thinking: on });
      expect((await r.exit).code).toBe(0);
    }
  }, T);

  it.each(["", "LOW", "none", "on", "low,high", "2048"])("--thinking %j: does not listen, exits non-zero, stderr explains why", async (level) => {
    const { p, groups, exits } = setup();
    const runner = spawnRunner({
      args: ["--import", "tsx", MAIN, "--port", "0", "--models", p("model/models.json"), "--workdir", p("work"), "--sessions-root", p("sessions"), `--thinking=${level}`],
      env: { ...process.env, TMPDIR: p("tmp") },
    });
    if (runner.pid !== undefined) groups.push(runner.pid);
    exits.push(runner.exit);
    await expect(runner.listening).rejects.toThrow(/before listening/);
    expect((await runner.exit).code).not.toBe(0);
    expect(runner.stderr()).toMatch(/^runner: --thinking /m);
  }, T);

  // PATH is an empty dir (Linux distros often have rg in /usr/bin, so dropping /opt/homebrew cannot simulate a missing rg); the runner is started via process.execPath, not by finding node on PATH.
  // HOME and PI_CODING_AGENT_DIR point at empty dirs: if pi downloaded anything it would be written under the agent dir's bin
  it("without rg, grep returns an error result, no download, nothing written to HOME/.pi", async () => {
    const { p, launch, connect } = setup();
    for (const d of ["bin", "home", "agent"]) mkdirSync(p(d));
    const r = await launch(
      [{ kind: "toolCall", name: "grep", args: { pattern: "x" }, id: "g1" }, { kind: "text", chunks: ["done"] }],
      ["--tools", "read,grep"],
      { PATH: p("bin"), HOME: p("home"), PI_CODING_AGENT_DIR: p("agent") },
    );
    const { client } = await connect(r);
    client.onIntercept(allow);
    await client.start(task());
    expect(await client.waitForEnd()).toMatchObject({ type: "run.settled" });
    expect(toolMessages(r.s.requests[1])).toEqual([expect.stringMatching(/ripgrep \(rg\) is not available/)]);
    expect(readdirSync(p("home"))).toEqual([]);
    expect(readdirSync(p("agent"))).toEqual([]);
    expect((await r.exit).code).toBe(0);
  }, T);
});

describe.sequential("launcher: stop deadline counts only from exit signals (engine.md process exit)", () => {
  // A rejected start is not an exit signal: the task runs longer than the stop deadline, so counting from the rejection would have stop() force-kill a runner that is shutting down normally
  it("after a rejected start (not_implemented / local validation failure), retry on the same connection and finish normally: stop() does not force-kill, exits 0", async () => {
    const { launch, connect } = setup();
    // The model stream takes about 4.5 seconds, clearly longer than the 3-second stop deadline: counting from the rejection would surely exceed it
    const r = await launch([{ kind: "text", chunks: Array.from({ length: 15 }, (_, i) => `c${i} `), chunkDelayMs: 300 }], [], {}, 3000);
    const { client } = await connect(r);
    await expect(client.start(task({ interceptMode: "policy" }))).rejects.toThrow(/not_implemented/);
    await expect(client.start(task({ prompt: " " }))).rejects.toThrow(/prompt/);
    await client.start(task());
    expect(await client.waitForEnd()).toMatchObject({ type: "run.settled" });
    const stopped = await r.runner.stop();
    expect(stopped).toMatchObject({ forced: false, code: 0 });
    expect(stopped.signal).not.toBe("SIGKILL");
  }, T);
});

describe.sequential("launcher: runner process fails to start", () => {
  // A nonexistent cwd makes spawn emit error (ENOENT) without exit, the same path as a missing executable
  it("listening rejects with a reason, exit settles, stop returns immediately without force-kill, connect rejects, caller process does not crash", async () => {
    const { p } = setup();
    const runner = spawnRunner({ args: [MAIN], cwd: p("no-such-dir") });
    expect(runner.pid).toBeUndefined();
    await expect(runner.listening).rejects.toThrow(/ENOENT/);
    expect(await runner.exit).toMatchObject({ code: null, signal: null, error: expect.objectContaining({ code: "ENOENT" }) });
    await expect(runner.connect()).rejects.toThrow(/ENOENT/);
    runner.terminate();
    const t0 = performance.now();
    expect(await runner.stop()).toMatchObject({ forced: false, code: null });
    expect(performance.now() - t0).toBeLessThan(500);
  }, T);
});
