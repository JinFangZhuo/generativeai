import { parseClientMessage, type ProtocolError, type RunnerMessage } from "@forgepilot/engine-protocol";
import { WebSocket, WebSocketServer } from "ws";
import { debugLog } from "./debug-log.js";
import { createInterceptCoordinator } from "./intercept-coordinator.js";
import type { ThinkingLevel } from "./core-agent.js";
import { CLEANUP_LIMIT_MS, CoreEngine } from "./core-engine.js";

const TERMINAL = new Set(["run.settled", "run.failed", "run.cancelled"]);
// Backstop beyond the engine's own cleanup limit: done must resolve even if run/cancel never return. Measured from finish(); a cancel during very slow session creation may exceed it and record ok:false; leftover processes are cleaned up by the launcher via the process group (contract)
const STOP_BACKSTOP_MS = CLEANUP_LIMIT_MS + 1000;
// Upper bound for waiting on the client's close frame; on timeout force-disconnect so exit is not delayed by the client (ws waits 30 seconds by default)
const CLIENT_CLOSE_MS = 1000;
const log = (s: string) => process.stderr.write(`runner: ${s}\n`);

/** If an invalid message is still JSON with a requestId, echo it back (contract: may be absent when unparseable) */
function requestIdOf(raw: string): string | undefined {
  try {
    const id = JSON.parse(raw)?.requestId;
    return typeof id === "string" && id.trim() ? id : undefined;
  } catch {
    return undefined;
  }
}

/**
 * One runner serves one client and one task (engine.md §2). Terminal events are published only by the engine;
 * termination, cancel, disconnect, idle timeout or an external close() all take the same shutdown path: wait for the engine to finish (with a backstop limit) -> close connection and listener -> resolve done.
 */
export async function startRunnerServer(opts: {
  port: number;
  modelsPath: string;
  workDir: string;
  sessionsRoot: string;
  tools?: string[];
  thinkingLevel?: ThinkingLevel;
  interceptTimeoutMs?: number;
  confirmTimeoutMs?: number;
  recordPiEventsPath?: string;
  idleTimeoutMs?: number;
}): Promise<{ port: number; close(): Promise<void>; done: Promise<{ ok: boolean }> }> {
  const wss = new WebSocketServer({
    host: "127.0.0.1",
    port: opts.port,
    // Browser pages always send Origin, the launcher's process client never does: reject at handshake (403) so it does not take the single client slot (engine.md connection origin)
    verifyClient: ({ req }, done) => done(req.headers.origin === undefined, 403),
  });
  await new Promise<void>((resolve, reject) => {
    wss.once("listening", resolve);
    wss.once("error", reject);
  });
  wss.on("error", (e) => log(`server error: ${e.message}`));

  let client: WebSocket | undefined;
  let state: "idle" | "running" | "stopping" | "finished" = "idle";
  let run: Promise<boolean> | undefined; // whether the engine cleaned up successfully
  let finishing: Promise<void> | undefined;
  let resolveDone!: (r: { ok: boolean }) => void;
  const done = new Promise<{ ok: boolean }>((r) => (resolveDone = r));

  // Never throws: a send failure means the client disconnected, and the close event takes the cancel path (throwing into the engine's event listener would break the engine)
  const send = (m: RunnerMessage) => {
    try {
      if (client?.readyState === WebSocket.OPEN) client.send(JSON.stringify(m));
    } catch (e) {
      log(`send failed: ${(e as Error).message}`);
    }
  };
  const error = (requestId: string | undefined, code: ProtocolError["code"], message: string) =>
    send({ type: "error", ...(requestId && { requestId }), code, message });

  const coordinator = createInterceptCoordinator({
    send,
    interceptTimeoutMs: opts.interceptTimeoutMs ?? 30_000,
    confirmTimeoutMs: opts.confirmTimeoutMs ?? 600_000,
  });
  const engine = new CoreEngine({
    modelsPath: opts.modelsPath,
    workDir: opts.workDir,
    sessionsRoot: opts.sessionsRoot,
    tools: opts.tools,
    thinkingLevel: opts.thinkingLevel,
    recordPiEventsPath: opts.recordPiEventsPath,
    coordinator,
    emit: (event) => {
      if (TERMINAL.has(event.type)) state = "finished";
      send({ type: "event", event });
    },
  });

  const finish = () =>
    (finishing ??= (async () => {
      clearTimeout(idle);
      let ok = true;
      if (run) {
        debugLog(`finish: state=${state}`);
        if (state === "running") {
          state = "stopping";
          engine.cancel().catch(() => {}); // the result is reported via run
        }
        let timer: NodeJS.Timeout | undefined;
        ok = await Promise.race([run, new Promise<boolean>((r) => (timer = setTimeout(() => r(false), STOP_BACKSTOP_MS)))]);
        clearTimeout(timer);
        if (!ok) log("engine cleanup failed or timed out");
      }
      state = "finished"; // set before waiting for close: a start_task arriving after this gets run_finished and never starts the engine
      client?.close(1000);
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([new Promise((r) => wss.close(r)), new Promise((r) => (timer = setTimeout(r, CLIENT_CLOSE_MS)))]);
      clearTimeout(timer);
      for (const ws of wss.clients) ws.terminate();
      debugLog(`finish: done ok=${ok}`);
      resolveDone({ ok });
    })());

  const idle = setTimeout(finish, opts.idleTimeoutMs ?? 30_000);

  function onMessage(raw: string) {
    const parsed = parseClientMessage(raw);
    if (!parsed.ok) return error(requestIdOf(raw), "invalid_message", parsed.error);
    const m = parsed.message;
    switch (m.type) {
      case "start_task":
        if (state === "finished") {
          error(m.requestId, "run_finished", "the task has finished; start a new runner");
          return void client?.close(1000);
        }
        if (state !== "idle") return error(m.requestId, "already_running", "a task is already running");
        if (m.interceptMode === "policy" || m.resume) return error(m.requestId, "not_implemented", "policy mode and resume are not supported in T1");
        if (m.sessionDir !== undefined) return error(m.requestId, "not_implemented", "sessionDir is not supported until session storage (T25)");
        state = "running";
        clearTimeout(idle);
        send({ type: "accepted", requestId: m.requestId, sessionId: m.sessionId });
        run = engine.run(m).then(
          () => true,
          (e) => (log(`engine: ${(e as Error).message}`), false),
        );
        void run.then(finish);
        return;
      case "cancel":
        if (state === "running") void finish(); // no-op when idle; already shutting down when stopping/finished
        return;
      case "steer": {
        // engine.md 2.5: the engine decides idle / before run.started (not_running) and after the report (run_finished); a rejection does not close the connection
        const r = state === "finished" ? "run_finished" : engine.steer(m.text);
        if (r !== "ok") error(m.requestId, r, `${r === "not_running" ? "no task is running" : "the task has finished"}; send it as a new task`);
        return;
      }
      default:
        if (!coordinator.respond(m).ok) error(m.requestId, "stale_response", "no pending request matches this response");
    }
  }

  wss.on("connection", (ws) => {
    ws.on("error", (e) => log(`client error: ${e.message}`));
    if (client || finishing) return ws.close(1008, "runner accepts a single client");
    client = ws;
    idle.refresh(); // restart the not-started idle timer on connect
    ws.on("message", (data) => onMessage(String(data)));
    ws.on("close", (code) => (debugLog(`ws close code=${code}`), void finish())); // disconnect: cancel and exit without waiting for reconnect
  });

  return { port: (wss.address() as { port: number }).port, close: finish, done };
}
