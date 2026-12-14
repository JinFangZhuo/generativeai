import { appendFileSync } from "node:fs";

// Debug log for troubleshooting (T24-5b): when FP_RUNNER_DEBUG_LOG=<path> is set, append one line "millisecond-timestamp pid event" per event; when unset, do nothing.
// timestamp = performance.timeOrigin + performance.now(): monotonic within a process, and comparable with times computed the same way across processes and in tests
const path = process.env.FP_RUNNER_DEBUG_LOG;
export const debugLog = (event: string): void => {
  if (!path) return;
  try {
    appendFileSync(path, `${(performance.timeOrigin + performance.now()).toFixed(3)} ${process.pid} ${event}\n`);
  } catch {} // failing to write the debug log does not affect the run
};
