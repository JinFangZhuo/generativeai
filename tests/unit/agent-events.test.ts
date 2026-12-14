import { describe, expect, it } from "vitest";
import { AgentEventSchema, RunSnapshotSchema } from "../../packages/engine-protocol/src/index.js";

const sha = "a".repeat(64);
const snapshot = {
  engine: { name: "pi", version: "1.5.1" },
  model: { provider: "fake", id: "fake-model" },
  contextFiles: [{ repo: "r", path: "AGENTS.md", sourceCommit: "abc123", sha256: sha }],
};

describe("run.started snapshot validation", () => {
  it("accepts a complete snapshot", () => {
    expect(AgentEventSchema.safeParse({ type: "run.started", snapshot }).success).toBe(true);
    expect(RunSnapshotSchema.safeParse({ ...snapshot, contextFiles: [] }).success).toBe(true);
  });
  it.each([
    ["missing engine", { ...snapshot, engine: undefined }],
    ["missing model.id", { ...snapshot, model: { provider: "fake" } }],
    ["missing contextFiles", { ...snapshot, contextFiles: undefined }],
    ["contextFile missing sourceCommit", { ...snapshot, contextFiles: [{ repo: "r", path: "p", sha256: sha }] }],
    ["sha256 too short", { ...snapshot, contextFiles: [{ ...snapshot.contextFiles[0], sha256: "abc" }] }],
    ["sha256 not hex", { ...snapshot, contextFiles: [{ ...snapshot.contextFiles[0], sha256: "z".repeat(64) }] }],
    ["sha256 uppercase", { ...snapshot, contextFiles: [{ ...snapshot.contextFiles[0], sha256: "A".repeat(64) }] }],
  ])("rejects: %s", (_n, s) => {
    expect(AgentEventSchema.safeParse({ type: "run.started", snapshot: s }).success).toBe(false);
  });
});

describe("other events", () => {
  it("accepts valid progress and terminal events", () => {
    for (const e of [
      { type: "text.delta", text: "x" },
      { type: "message.completed", role: "assistant", text: "x" },
      { type: "tool.started", callId: "c", toolName: "read", input: { path: "a" } },
      { type: "tool.finished", callId: "c", toolName: "read", isError: false, output: { content: [] } },
      { type: "run.settled" },
      { type: "run.failed", reason: "boom" },
      { type: "run.cancelled" },
    ]) expect(AgentEventSchema.safeParse(e).success, JSON.stringify(e)).toBe(true);
  });
  it("rejects unknown types and missing fields", () => {
    expect(AgentEventSchema.safeParse({ type: "nope" }).success).toBe(false);
    expect(AgentEventSchema.safeParse({ type: "run.failed" }).success).toBe(false);
    expect(AgentEventSchema.safeParse({ type: "message.completed", role: "user", text: "x" }).success).toBe(false);
  });
});

describe("model.request.finished", () => {
  const ok = { type: "model.request.finished", stopReason: "stop", usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, reasoning: 0 } };
  it("accepts valid events (usage may be null, error may carry errorMessage)", () => {
    expect(AgentEventSchema.safeParse(ok).success).toBe(true);
    expect(AgentEventSchema.safeParse({ ...ok, stopReason: "error", usage: null, errorMessage: "x" }).success).toBe(true);
  });
  it("rejects unknown stopReason and missing usage", () => {
    expect(AgentEventSchema.safeParse({ ...ok, stopReason: "weird" }).success).toBe(false);
    expect(AgentEventSchema.safeParse({ ...ok, usage: undefined }).success).toBe(false);
  });
});


describe("steer.undelivered", () => {
  it("accepts both reasons and non-empty texts", () => {
    expect(AgentEventSchema.safeParse({ type: "steer.undelivered", texts: ["a", "b"], reason: "queued" }).success).toBe(true);
    expect(AgentEventSchema.safeParse({ type: "steer.undelivered", texts: ["a"], reason: "no_response" }).success).toBe(true);
  });
  it("rejects empty texts and unknown reason", () => {
    expect(AgentEventSchema.safeParse({ type: "steer.undelivered", texts: [], reason: "queued" }).success).toBe(false);
    expect(AgentEventSchema.safeParse({ type: "steer.undelivered", texts: ["a"], reason: "late" }).success).toBe(false);
    expect(AgentEventSchema.safeParse({ type: "steer.undelivered", reason: "queued" }).success).toBe(false);
  });
});
