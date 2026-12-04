import { createWriteStream } from "node:fs";

/** Writes raw pi events line by line to a JSONL diagnostics file; the recording is complete only if close() succeeds, and any write error is thrown from close(). */
export function createRawEventRecorder(path: string): { opened: Promise<void>; record(raw: unknown): void; close(): Promise<void> } {
  const out = createWriteStream(path, { mode: 0o600 });
  let error: unknown;
  out.on("error", (e) => (error ??= e));
  const opened = new Promise<void>((ok, fail) => (out.once("open", () => ok()), out.once("error", fail)));
  opened.catch(() => {}); // not an unhandled rejection when nobody awaits it
  return {
    /** Resolves when the file opens, rejects with the reason when opening fails; never settles if opening hangs (e.g. a FIFO with no reader) */
    opened,
    record(raw) {
      if (error) return;
      try {
        out.write(JSON.stringify(raw) + "\n"); // serialize on receipt: some of pi's fields are shared objects that keep changing
      } catch (e) {
        error ??= e;
      }
    },
    // Report the earliest error (e.g. ENOENT on open), not the later end-after-destroy; the 'error' event is only emitted once the stream is destroyed, until then the earliest error is only in out.errored
    close: () => new Promise<void>((ok, fail) => out.end((e?: Error | null) => { const first = error ?? out.errored ?? e; return first ? fail(first) : ok(); })),
  };
}
