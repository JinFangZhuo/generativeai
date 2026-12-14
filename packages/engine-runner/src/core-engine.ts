import type { Agent, AgentEvent } from "@earendil-works/pi-agent-core";
import type { SequencedEvent, StartTask, TerminalEvent } from "@forgepilot/engine-protocol";
import { createCoreAgent, type ThinkingLevel } from "./core-agent.js";
import { convertCoreEvent } from "./core-event-converter.js";
import { debugLog } from "./debug-log.js";
import type { createInterceptCoordinator } from "./intercept-coordinator.js";
import { createRawEventRecorder } from "./raw-event-recorder.js";
import { createRunEvents } from "./run-events.js";
import { createSteerLedger, type SteerStatus } from "./steer-ledger.js";

export const CLEANUP_LIMIT_MS = 5000;
export const RECORDER_OPEN_LIMIT_MS = 5_000;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * One engine runs exactly one task. The terminal outcome is the first observed cause (prompt returning, cancel, startup failure) and is never overwritten;
 * run.settled / run.cancelled are published only after cleanup succeeds; on cleanup failure or timeout a run.failed with the reason is published instead and run/cancel reject.
 */
export class CoreEngine {
  #disposed = false;
  #outcome: TerminalEvent | undefined;
  #run: Promise<void> | undefined;
  #stop: Promise<void> | undefined; // cleanup has started: no more progress events are published
  #startStop: (() => Promise<void>) | undefined; // cancel can trigger it only once the Agent exists; earlier cancels are handled by run after creation
  readonly #steers = createSteerLedger();

  constructor(
    private readonly opts: {
      modelsPath: string;
      workDir: string;
      /** Session storage is implemented in T25; for now only the parameter is kept, and the runner replies not_implemented to sessionDir */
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
    if (this.#run) return Promise.reject(new Error("CoreEngine runs only one task"));
    return (this.#run = this.#execute(task));
  }

  /** Steer (engine.md 2.5): not_running before run.started; run_finished once the delivery report has been given during cleanup */
  steer(text: string): SteerStatus {
    return this.#steers.steer(text);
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
    const abort = new AbortController(); // signal for the intercept hook: after abort, new decide calls return block immediately instead of hanging
    let agent: Agent | undefined;
    let killProcessGroups: (() => void) | undefined;
    let stopBegun!: () => void;
    const stopping = new Promise<void>((r) => (stopBegun = r)); // prompt may never return: once cleanup starts, run follows the cleanup result

    const stop = () =>
      (this.#stop ??= (stopBegun(), (async () => {
        let timer: NodeJS.Timeout | undefined;
        try {
          await Promise.race([
            (async () => {
              // best-effort steps in order: keep going after a failed step (the recording must be closed), then throw the first error
              let first: { e: unknown } | undefined;
              for (const step of [
                () => coordinator.cancelAll("cancelled"),
                () => abort.abort(),
                () => (debugLog("stop: agent.abort"), agent?.abort()), // abort the model request and tools (bash whole-group SIGKILL); after this core runs no new tool calls
                () => killProcessGroups?.(), // background processes left by tools (tools.md 1.2); placed before the wait so it has run even if the wait times out
                () => agent?.waitForIdle(), // wait for the agent_end listeners to finish; no events come after that
                () => { // core has stopped: the delivery report is the second kind of progress event let through during cleanup (engine.md 2.3), queued first, then no_response
                  const { queued, noResponse } = this.#steers.settle();
                  if (queued.length) events.publish({ type: "steer.undelivered", texts: queued, reason: "queued" });
                  if (noResponse.length) events.publish({ type: "steer.undelivered", texts: noResponse, reason: "no_response" });
                },
                () => recorder?.close(),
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
        events.finish(this.#outcome ?? { type: "run.failed", reason: "agent finished without an outcome" });
      })()));

    // Raw events: core's subscribe events and the retry layer's model_request_retry take the same path
    const onCoreEvent = (raw: AgentEvent | { type: "model_request_retry"; attempt: number; message: unknown }) => {
      recorder?.record(raw);
      // The aborted request only ends during cleanup's abort: let only model.request.finished through; it is emitted before finish() (engine.md 2.3)
      for (const e of convertCoreEvent(raw)) if (!this.#stop || e.type === "model.request.finished") events.publish(e);
    };

    // Failing to open the diagnostics file is a startup failure (engine.md first-event rule): before creating the Agent or running tools, wait for whichever comes first of open result, time limit and cancel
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
        this.#startStop = undefined; // cancels from here until the Agent exists are still handled by run after creation (engine.md 2.3)
      }
      if (this.#outcome) {
        recorder = undefined; // not opened: cleanup does not close it, otherwise a stuck open would drag close out to the cleanup timeout
        return stop();
      }
    }
    try {
      const created = await createCoreAgent({
        task, modelsPath: this.opts.modelsPath, roots: { read: [this.opts.workDir], write: this.opts.workDir },
        tools: this.opts.tools, thinkingLevel: this.opts.thinkingLevel, decide: coordinator.decide, signal: abort.signal,
        onModelRetry: (failed, attempt) => onCoreEvent({ type: "model_request_retry", attempt, message: failed }),
        wrapStreamFn: this.#steers.wrap,
      });
      agent = created.agent;
      killProcessGroups = created.killProcessGroups;
      agent.subscribe(onCoreEvent);
      this.#steers.start(agent); // contract: steers are accepted from run.started on
      events.publish({ type: "run.started", snapshot: created.snapshot });
    } catch (e) {
      this.#outcome = { type: "run.failed", reason: message(e) }; // startup failure takes precedence over an earlier cancel: the first event must be run.started or run.failed
      return stop();
    }

    this.#startStop = stop;
    if (!this.#outcome) {
      try {
        // core has no agent_settled: prompt returning means settled (a final model failure also resolves, with the error in the last assistant message)
        await Promise.race([agent.prompt(task.prompt), stopping]);
        const last = agent.state.messages.findLast((m) => m.role === "assistant");
        this.#outcome ??= last?.stopReason === "error" ? { type: "run.failed", reason: last.errorMessage ?? "model error" } : { type: "run.settled" };
      } catch (e) {
        this.#outcome ??= { type: "run.failed", reason: message(e) };
      }
    }
    return stop();
  }
}
