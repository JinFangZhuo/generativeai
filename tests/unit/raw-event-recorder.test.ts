import { Writable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { createRawEventRecorder } from "../../packages/engine-runner/src/raw-event-recorder.js";

let finishDestroy = () => {};
// Simulates fs.WriteStream: a failed write destroys the stream; _destroy completes asynchronously like closing an fd, and the 'error' event is only emitted after it completes
vi.mock("node:fs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:fs")>()),
  createWriteStream: () =>
    new Writable({
      write: (_chunk, _enc, cb) => cb(Object.assign(new Error("write EPIPE"), { code: "EPIPE" })),
      destroy: (err, cb) => void (finishDestroy = () => cb(err)),
    }),
}));

describe("createRawEventRecorder", () => {
  it("close after a write failure, with the stream destroyed but 'error' not yet emitted: close reports the original write error, not end-after-destroy", async () => {
    const recorder = createRawEventRecorder("unused.jsonl");
    recorder.record({ type: "agent_start" });
    await new Promise((r) => setImmediate(r)); // write failure handled, stream destroyed; _destroy not finished, 'error' not emitted
    const closing = recorder.close();
    finishDestroy();
    await expect(closing).rejects.toThrow(/EPIPE/);
  });
});
