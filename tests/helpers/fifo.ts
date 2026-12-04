import { execFileSync } from "node:child_process";
import { closeSync, constants, openSync, readSync, writeSync } from "node:fs";

// Fault injection via the diagnostics file, without a product switch (engine.md process exit): the test holds the read end so the runner opening the write end does not block

/** Create a FIFO and open its read end non-blocking (without reading); returns the read-end fd. Closing it later makes the runner's writes get EPIPE (cleanup failure) */
export function fifoReader(path: string): number {
  execFileSync("mkfifo", [path]);
  return openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
}

/** Fill the pipe buffer (read end must be open and not read): the runner's blocking write gets stuck in the thread pool and the recorder's close never completes (cleanup timeout). Steps down to 1 byte, so it does not depend on macOS/Linux buffer sizes */
export function fillFifo(path: string): void {
  const w = openSync(path, constants.O_WRONLY | constants.O_NONBLOCK);
  try {
    for (const size of [65536, 4096, 1]) {
      const b = Buffer.alloc(size);
      for (;;) {
        try {
          writeSync(w, b);
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code === "EAGAIN") break;
          throw e;
        }
      }
    }
  } finally {
    closeSync(w);
  }
}

/** Wait for the runner to open the write end: a non-blocking read returns 0 (EOF) with no writer, and EAGAIN or data once a writer exists */
export async function writerOpened(fd: number, timeoutMs = 8000): Promise<void> {
  const buf = Buffer.alloc(65536);
  for (const t0 = performance.now(); performance.now() - t0 < timeoutMs; await new Promise((r) => setTimeout(r, 5))) {
    try {
      if (readSync(fd, buf) > 0) return;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EAGAIN") return;
      throw e;
    }
  }
  throw new Error(`FIFO writer not opened within ${timeoutMs} ms`);
}
