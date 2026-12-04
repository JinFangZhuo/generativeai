import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSession, AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import type { SequencedEvent, StartTask, TerminalEvent } from "@forgepilot/engine-protocol";
import type { createInterceptCoordinator } from "./intercept-coordinator.js";
import { convertPiEvent } from "./pi-event-converter.js";
import { createPiSession, type ThinkingLevel } from "./pi-session.js";
import { createRawEventRecorder } from "./raw-event-recorder.js";
import { createRunEvents } from "./run-events.js";

export const CLEANUP_LIMIT_MS = 5000;
export const RECORDER_OPEN_LIMIT_MS = 5_000;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * One engine runs exactly one task. The terminal outcome is the first observed cause (pi's agent_settled, cancel, startup failure) and is never overwritten;
 * run.settled / run.cancelled are published only after cleanup succeeds; on cleanup failure or timeout a run.failed with the reason is published instead and run/cancel reject.
 */
export class PiEngine {
  #disposed = false;
  #outcome: TerminalEvent | undefined;
  #run: Promise<void> | undefined;
  #stop: Promise<void> | undefined; // cleanup has started: no more progress events are published
  #startStop: (() => Promise<void>) | undefined; // cancel can trigger it only once the session exists; earlier cancels are handled by run after creation

  constructor(
    private readonly opts: {
      modelsPath: string;
      workDir: string;
      sessionsRoot: string;
      tools?: string[];
      thinkingLevel?: ThinkingLevel;
      coordinator: ReturnType<typeof createInterceptCoordinator>;
      emit: (event: SequencedEvent) => void;
      recordPiEventsPath?: string;
    },
  ) {}

  get disposed(): boolean {
    return this.#disposed;
  }

  run(task: StartTask): Promise<void> {
    if (this.#run) return Promise.reject(new Error("PiEngine runs only one task"));
    return (this.#run = this.#execute(task));
  }

  async cancel(): Promise<void> {
    if (!this.#run) return; // idle: no-op
    this.#outcome ??= { type: "run.cancelled" };
    this.#startStop?.().catch(() => {}); // failures are reported via this.#run
    await this.#run;
  }

  async #execute(task: StartTask): Promise<void> {
    const { coordinator } = this.opts;
    const events = createRunEvents(task.sessionId, this.opts.emit);
    let recorder = this.opts.recordPiEventsPath ? createRawEventRecorder(this.opts.recordPiEventsPath) : undefined;
    const abort = new AbortController(); // signal for the intercept extension: after abort, new decide calls return block immediately instead of hanging
    let scratchDir: string | undefined;
    let session: AgentSession | undefined;
    let lastAssistant: { stopReason?: string; errorMessage?: string } | undefined;
    let stopBegun!: () => void;
    const stopping = new Promise<void>((r) => (stopBegun = r)); // pi's prompt may never return: once cleanup starts, run follows the cleanup result

    const stop = () =>
      (this.#stop ??= (stopBegun(), (async () => {
        let timer: NodeJS.Timeout | undefined;
        try {
          await Promise.race([
            (async () => {
              // best-effort steps in order: keep going after a failed step (scratchDir holds pi's state files and must be deleted), then throw the first error
              let first: { e: unknown } | undefined;
              for (const step of [
                () => coordinator.cancelAll("cancelled"),
                () => abort.abort(),
                () => session?.abort(), // 0B: disposing without aborting first means no settled event and tools keep running
                () => session?.dispose(),
                () => recorder?.close(),
                () => scratchDir && rm(scratchDir, { recursive: true, force: true }),
              ])
                try {
                  await step();
                } catch (e) {
                  first ??= { e };
                }
              if (first) throw first.e;
            })(),
            new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(`timed out after ${CLEANUP_LIMIT_MS} ms`)), CLEANUP_LIMIT_MS))),
          ]);
        } catch (e) {
          const original = this.#outcome?.type === "run.failed" ? `; run failed: ${this.#outcome.reason}` : "";
          const reason = `cleanup failed: ${message(e)}${original}`;
          events.finish({ type: "run.failed", reason });
          throw new Error(reason);
        } finally {
          clearTimeout(timer);
        }
        this.#disposed = true;
        events.finish(this.#outcome ?? { type: "run.failed", reason: "pi finished without agent_settled" });
      })()));

    const onPiEvent = (raw: AgentSessionEvent) => {
      recorder?.record(raw);
      if (raw.type === "agent_end") lastAssistant = raw.messages.findLast((m) => m.role === "assistant") as typeof lastAssistant;
      // 0B.2: agent_settled is the only final quiescence signal; agent_end and single model errors may both be retried
      // After a natural finish no agent_settled{aborted} arrives to flip the outcome: _startRun's finally awaits _emitAgentSettled before prompt() resolves (0B.2), and only then is stop entered
      if (raw.type === "agent_settled")
        this.#outcome ??= raw.aborted
          ? { type: "run.cancelled" }
          : lastAssistant?.stopReason === "error"
            ? { type: "run.failed", reason: lastAssistant.errorMessage ?? "model error" }
            : { type: "run.settled" };
      // The aborted request only ends during cleanup's abort: let only model.request.finished through; it is emitted before finish() (engine.md 2.3)
      for (const e of convertPiEvent(raw)) if (!this.#stop || e.type === "model.request.finished") events.publish(e);
    };

    // Failing to open the diagnostics file is a startup failure (engine.md first-event rule): before creating the session or running tools, wait for whichever comes first of open result, time limit and cancel
    if (recorder) {
      let timer: NodeJS.Timeout | undefined;
      try {
        await Promise.race([
          recorder.opened,
          new Promise<void>((r) => (this.#startStop = async () => r())), // cancel() has already set #outcome; this only ends the wait
          new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(`timed out after ${RECORDER_OPEN_LIMIT_MS} ms`)), RECORDER_OPEN_LIMIT_MS))),
        ]);
      } catch (e) {
        this.#outcome ??= { type: "run.failed", reason: `cannot open --record-pi-events file: ${message(e)}` };
      } finally {
        clearTimeout(timer);
        this.#startStop = undefined; // cancels from here until the session exists are still handled by run after creation (engine.md 2.3)
      }
      if (this.#outcome) {
        recorder = undefined; // not opened: cleanup does not close it, otherwise a stuck open would drag close out to the cleanup timeout
        return stop();
      }
    }
    try {
      scratchDir = await mkdtemp(join(tmpdir(), "fp-run-")); // exclusive per run; pi's auth/models-store are written here
      const created = await createPiSession({
        task, modelsPath: this.opts.modelsPath, workDir: this.opts.workDir, scratchDir,
        sessionsRoot: this.opts.sessionsRoot, tools: this.opts.tools, thinkingLevel: this.opts.thinkingLevel, decide: coordinator.decide, signal: abort.signal,
      });
      session = created.session;
      session.subscribe(onPiEvent);
      events.publish({ type: "run.started", snapshot: created.snapshot });
    } catch (e) {
      this.#outcome = { type: "run.failed", reason: message(e) }; // startup failure takes precedence over an earlier cancel: the first event must be run.started or run.failed
      return stop();
    }

    this.#startStop = stop;
    if (!this.#outcome) {
      try {
        await Promise.race([session.prompt(task.prompt), stopping]); // resolves even if the model ultimately fails; rejects only when the run never started
      } catch (e) {
        this.#outcome ??= { type: "run.failed", reason: message(e) };
      }
    }
    return stop();
  }
}
