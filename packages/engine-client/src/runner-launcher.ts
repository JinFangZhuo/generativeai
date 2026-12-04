import { spawn } from "node:child_process";
import { EngineClient } from "./engine-client.js";

/** engine.md process exit: must be clearly longer than the runner's internal shutdown bound (cleanup 5 + fallback 1 + wait-for-close 1 = 7 seconds) */
export const STOP_TIMEOUT_MS = 10_000;

/** at: exit time, performance.now(); error: the process failed to start (code/signal are null in that case) */
export type RunnerExit = { code: number | null; signal: NodeJS.Signals | null; at: number; error?: Error };

// On macOS kill(-pgid) reports EPERM when only unreaped zombies remain in the group: treat as no live processes
const gone = (e: unknown) => ["ESRCH", "EPERM"].includes((e as NodeJS.ErrnoException).code!);
export function killGroup(pgid: number): void {
  try {
    process.kill(-pgid, "SIGKILL");
  } catch (e) {
    if (!gone(e)) throw e;
  }
}
export function groupAlive(pgid: number): boolean {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (e) {
    if (gone(e)) return false;
    throw e;
  }
}

export interface RunnerProcess {
  /** Also the process group id (detached); undefined if the process failed to start */
  readonly pid: number | undefined;
  /** The RUNNER_LISTENING port from stdout; rejects if the runner exits first */
  readonly listening: Promise<number>;
  readonly exit: Promise<RunnerExit>;
  stderr(): string;
  /** Connect to the runner; a terminal event or connection close is recorded as an exit signal */
  connect(): Promise<EngineClient>;
  /** Send cancel (when connected) and record an exit signal */
  cancel(): void;
  /** Send SIGTERM and record an exit signal */
  terminate(): void;
  /** Wait for the runner to exit, at most until "earliest exit signal + stop deadline", then force-kill the whole process group; if no signal yet, now counts as the signal */
  stop(): Promise<RunnerExit & { forced: boolean; stopWaitMs: number }>;
}

/**
 * Launcher (9A): runs the runner CLI in its own process group (detached). The stop deadline is timed with a monotonic clock from the earliest exit signal (engine.md process exit):
 * sending cancel or SIGTERM, receiving a terminal event, or connection close. The runner's idle timeout is invisible to the launcher and is not covered.
 * Known limitation: pi's bash tool runs in its own session, outside the runner group; tools still running when the runner is force-killed may be left behind (engine.md tool processes).
 */
export function spawnRunner(opts: { args: string[]; cwd?: string; env?: NodeJS.ProcessEnv; stopTimeoutMs?: number }): RunnerProcess {
  const stopTimeoutMs = opts.stopTimeoutMs ?? STOP_TIMEOUT_MS;
  const child = spawn(process.execPath, opts.args, { cwd: opts.cwd, env: opts.env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  let err = "";
  child.stderr.on("data", (d) => (err += d));
  const exit = new Promise<RunnerExit>((ok) => {
    child.on("exit", (code, signal) => ok({ code, signal, at: performance.now() }));
    // A failed start (e.g. ENOENT) emits only error, not exit; errors after start (e.g. kill failure) still wait for exit
    child.on("error", (error) => child.pid === undefined && ok({ code: null, signal: null, at: performance.now(), error }));
  });
  const listening = new Promise<number>((ok, fail) => {
    let out = "";
    child.stdout.on("data", (d) => {
      out += d;
      const m = /^RUNNER_LISTENING (\d+)\n/.exec(out);
      if (m) ok(Number(m[1]));
    });
    void exit.then(({ code, signal, error }) =>
      fail(new Error(error ? `runner failed to start: ${error.message}` : `runner exited with code ${code} (signal ${signal}) before listening`)),
    );
  });
  listening.catch(() => {});
  let stopAt: number | undefined;
  const signalled = () => void (stopAt ??= performance.now());
  let client: EngineClient | undefined;

  return {
    pid: child.pid,
    listening,
    exit,
    stderr: () => err,
    async connect() {
      client = await EngineClient.connect(`ws://127.0.0.1:${await listening}`);
      void client.exitSignal.then(signalled);
      return client;
    },
    cancel() {
      signalled();
      try {
        client?.cancel();
      } catch {} // Already disconnected: the disconnect itself makes the runner cancel and exit
    },
    terminate() {
      signalled();
      child.kill("SIGTERM");
    },
    async stop() {
      signalled();
      let timer: NodeJS.Timeout | undefined;
      const exited = await Promise.race([exit, new Promise<undefined>((ok) => (timer = setTimeout(() => ok(undefined), Math.max(0, stopAt! + stopTimeoutMs - performance.now()))))]);
      clearTimeout(timer);
      if (!exited && child.pid !== undefined) killGroup(child.pid);
      const e = await exit;
      return { ...e, forced: !exited, stopWaitMs: Math.max(0, Math.round(e.at - stopAt!)) };
    },
  };
}
