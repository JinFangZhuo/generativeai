import type { ProgressEvent, SequencedEvent, TerminalEvent } from "@forgepilot/engine-protocol";

/** The single seq allocator within a session: seq increases contiguously from 1; everything published after finish is ignored. */
export function createRunEvents(
  sessionId: string,
  emit: (event: SequencedEvent) => void,
  now: () => Date = () => new Date(),
): { publish(event: ProgressEvent): void; finish(event: TerminalEvent): void } {
  let seq = 0;
  let done = false;
  const send = (event: ProgressEvent | TerminalEvent) =>
    emit({ ...event, sessionId, seq: ++seq, at: now().toISOString() });
  return {
    publish(event) {
      if (!done) send(event);
    },
    finish(event) {
      if (done) return;
      done = true;
      send(event);
    },
  };
}
