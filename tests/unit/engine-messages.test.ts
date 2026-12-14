import { describe, expect, it } from "vitest";
import {
  SequencedEventSchema,
  parseClientMessage,
  parseRunnerMessage,
} from "../../packages/engine-protocol/src/index.js";

const file = (repo: string, path: string) => ({ repo, path, content: "x", sourceCommit: "abc123" });
const start = (over: Record<string, unknown> = {}) => ({
  type: "start_task",
  requestId: "A",
  sessionId: "s1",
  prompt: "do it",
  model: { provider: "fake", id: "m" },
  contextFiles: [file("r1", "AGENTS.md")],
  interceptMode: "callback",
  ...over,
});
const j = JSON.stringify;
const okClient = (m: unknown) => parseClientMessage(j(m)).ok;
const okRunner = (m: unknown) => parseRunnerMessage(j(m)).ok;

describe("start_task", () => {
  it("accepts a complete message, empty contextFiles, optional resume/sessionDir", () => {
    expect(okClient(start())).toBe(true);
    expect(okClient(start({ contextFiles: [] }))).toBe(true);
    expect(okClient(start({ resume: { sessionFileRef: "f" }, sessionDir: "/tmp/x", interceptMode: "policy" }))).toBe(true);
  });
  it("same file name in multiple repos is valid", () => {
    expect(okClient(start({ contextFiles: [file("r1", "AGENTS.md"), file("r2", "AGENTS.md")] }))).toBe(true);
  });
  it("duplicate same repo and same path is rejected", () => {
    const r = parseClientMessage(j(start({ contextFiles: [file("r1", "a.md"), file("r1", "a.md")] })));
    expect(r.ok).toBe(false);
  });
  it.each([
    ["missing contextFiles", { contextFiles: undefined }],
    ["missing prompt", { prompt: undefined }],
    ["empty prompt", { prompt: "" }],
    ["empty requestId", { requestId: "" }],
    ["empty sessionId", { sessionId: "" }],
    ["missing model.id", { model: { provider: "p" } }],
    ["empty model.provider", { model: { provider: "", id: "m" } }],
    ["invalid interceptMode", { interceptMode: "x" }],
    ["empty sessionFileRef", { resume: { sessionFileRef: "" } }],
    ["repo contains /", { contextFiles: [file("a/b", "p")] }],
    ["empty repo", { contextFiles: [file("", "p")] }],
    ["empty sourceCommit", { contextFiles: [{ ...file("r", "p"), sourceCommit: "" }] }],
    ["absolute path", { contextFiles: [file("r", "/etc/passwd")] }],
    ["contains .. segment", { contextFiles: [file("r", "a/../../b")] }],
    ["starts with ..", { contextFiles: [file("r", "../b")] }],
    ["backslash", { contextFiles: [file("r", "a\\b")] }],
    ["empty path", { contextFiles: [file("r", "")] }],
    ["starts with ./", { contextFiles: [file("r", "./a")] }],
    ["// empty segment", { contextFiles: [file("r", "a//b")] }],
    ["trailing /", { contextFiles: [file("r", "a/")] }],
    ["lone . segment", { contextFiles: [file("r", "a/./b")] }],
    ["NUL", { contextFiles: [file("r", "a\u0000b")] }],
    ["Windows drive letter", { contextFiles: [file("r", "C:foo")] }],
    ["Windows drive letter with slash", { contextFiles: [file("r", "C:/foo")] }],
    ["whitespace-only prompt", { prompt: "   " }],
    ["whitespace-only sourceCommit", { contextFiles: [{ ...file("r", "p"), sourceCommit: " " }] }],
  ])("rejects: %s", (_n, over) => {
    expect(okClient(start(over))).toBe(false);
  });
  it("file name containing .. as a substring but not a segment is valid", () => {
    expect(okClient(start({ contextFiles: [file("r", "a..b/c.md")] }))).toBe(true);
  });
});

describe("additional rules", () => {
  it("content allows an empty string", () => {
    expect(okClient(start({ contextFiles: [{ ...file("r", "p"), content: "" }] }))).toBe(true);
  });
  it("unknown fields are ignored and absent from the result", () => {
    const r = parseClientMessage(j({ type: "cancel", requestId: "A", extra: 1 }));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.message).toEqual({ type: "cancel", requestId: "A" });
  });
  it("whitespace-only reason / by is rejected", () => {
    expect(okClient({ type: "intercept_decision", requestId: "A", callId: "c", decision: "block", reason: "  " })).toBe(false);
    expect(okClient({ type: "confirm_response", requestId: "A", confirmId: "k", approved: true, by: " " })).toBe(false);
    expect(okClient({ type: "confirm_response", requestId: "A", confirmId: "k", approved: false, by: "t", reason: " " })).toBe(false);
  });
  it("input key must be present (null is fine)", () => {
    expect(okRunner({ type: "intercept_request", callId: "c", toolName: "bash" })).toBe(false);
    expect(okRunner({ type: "intercept_request", callId: "c", toolName: "bash", input: null })).toBe(true);
    expect(okRunner({ type: "confirm_request", confirmId: "k", callId: "c", toolName: "b", reason: "r" })).toBe(false);
    const ev = { sessionId: "s", seq: 1, at: "2026-11-09T00:00:00Z" };
    expect(SequencedEventSchema.safeParse({ ...ev, type: "tool.started", callId: "c", toolName: "t" }).success).toBe(false);
    expect(SequencedEventSchema.safeParse({ ...ev, type: "tool.started", callId: "c", toolName: "t", input: null }).success).toBe(true);
  });
  it("duplicate (repo,path) is rejected; alternate spellings of the same name are already rejected by path rules", () => {
    expect(okClient(start({ contextFiles: [file("r", "a.md"), file("r", "./a.md")] }))).toBe(false);
  });
  it("error message names the failing field", () => {
    const r = parseClientMessage(j(start({ sessionId: undefined })));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("sessionId");
  });
});

describe("invalid input does not throw", () => {
  it.each(["not json", "", "null", "[]", "42", '{"type":"nope"}', "{}"])("%j", (raw) => {
    for (const p of [parseClientMessage, parseRunnerMessage]) {
      const r = p(raw);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.length).toBeGreaterThan(0);
    }
  });
});

describe("intercept_decision / confirm_response / cancel", () => {
  const dec = (d: Record<string, unknown>) => ({ type: "intercept_decision", requestId: "A", callId: "c1", ...d });
  it("allow needs no reason; block/confirm need a non-empty reason", () => {
    expect(okClient(dec({ decision: "allow" }))).toBe(true);
    expect(okClient(dec({ decision: "block", reason: "no" }))).toBe(true);
    expect(okClient(dec({ decision: "confirm", reason: "rm -rf" }))).toBe(true);
    expect(okClient(dec({ decision: "block" }))).toBe(false);
    expect(okClient(dec({ decision: "block", reason: "" }))).toBe(false);
    expect(okClient(dec({ decision: "confirm" }))).toBe(false);
    expect(okClient(dec({ decision: "maybe" }))).toBe(false);
    expect(okClient(dec({ decision: "allow", callId: "" }))).toBe(false);
  });
  const conf = (d: Record<string, unknown>) => ({ type: "confirm_response", requestId: "A", confirmId: "k1", ...d });
  it("confirmation: approval may omit reason; rejection requires a reason; by is required", () => {
    expect(okClient(conf({ approved: true, by: "tester" }))).toBe(true);
    expect(okClient(conf({ approved: false, by: "tester", reason: "unsafe" }))).toBe(true);
    expect(okClient(conf({ approved: false, by: "tester" }))).toBe(false);
    expect(okClient(conf({ approved: false, by: "tester", reason: "" }))).toBe(false);
    expect(okClient(conf({ approved: true }))).toBe(false);
    expect(okClient(conf({ approved: true, by: "" }))).toBe(false);
    expect(okClient(conf({ by: "t" }))).toBe(false);
  });
  it("cancel", () => {
    expect(okClient({ type: "cancel", requestId: "A" })).toBe(true);
    expect(okClient({ type: "cancel" })).toBe(false);
    expect(okClient({ type: "cancel", requestId: "" })).toBe(false);
  });
  it("steer: text must be non-empty (whitespace only counts as empty)", () => {
    expect(okClient({ type: "steer", requestId: "A", text: "also look at b.ts" })).toBe(true);
    expect(okClient({ type: "steer", requestId: "A", text: "" })).toBe(false);
    expect(okClient({ type: "steer", requestId: "A", text: "  " })).toBe(false);
    expect(okClient({ type: "steer", requestId: "A" })).toBe(false);
    expect(okClient({ type: "steer", text: "x" })).toBe(false);
  });
});

describe("runner messages", () => {
  const ev = { type: "run.settled", sessionId: "s1", seq: 1, at: "2026-11-09T00:00:00.000Z" };
  it("accepted / event / intercept_request / confirm_request / error", () => {
    expect(okRunner({ type: "accepted", requestId: "A", sessionId: "s1" })).toBe(true);
    expect(okRunner({ type: "accepted", requestId: "A" })).toBe(false);
    expect(okRunner({ type: "event", event: ev })).toBe(true);
    expect(okRunner({ type: "event", event: { ...ev, seq: 0 } })).toBe(false);
    expect(okRunner({ type: "event", event: { ...ev, sessionId: "" } })).toBe(false);
    expect(okRunner({ type: "event", event: { ...ev, at: "yesterday" } })).toBe(false);
    expect(okRunner({ type: "event", event: { ...ev, at: "2026-11-09T08:00:00+08:00" } })).toBe(false);
    expect(okRunner({ type: "event", event: { type: "run.settled" } })).toBe(false);
    expect(okRunner({ type: "intercept_request", callId: "c", toolName: "bash", input: { command: "ls" } })).toBe(true);
    expect(okRunner({ type: "intercept_request", callId: "c", toolName: "" })).toBe(false);
    expect(okRunner({ type: "confirm_request", confirmId: "k", callId: "c", toolName: "bash", reason: "r", input: 1 })).toBe(true);
    expect(okRunner({ type: "confirm_request", confirmId: "k", callId: "c", toolName: "bash", input: 1 })).toBe(false);
  });
  it("error: requestId optional, code restricted", () => {
    expect(okRunner({ type: "error", code: "invalid_message", message: "bad" })).toBe(true);
    expect(okRunner({ type: "error", requestId: "A", code: "stale_response", message: "late" })).toBe(true);
    expect(okRunner({ type: "error", requestId: "A", code: "not_running", message: "no task is running" })).toBe(true);
    expect(okRunner({ type: "error", code: "boom", message: "x" })).toBe(false);
    expect(okRunner({ type: "error", code: "internal", message: "" })).toBe(false);
  });
  it("SequencedEventSchema is directly usable", () => {
    expect(SequencedEventSchema.safeParse(ev).success).toBe(true);
    expect(SequencedEventSchema.safeParse({ ...ev, seq: 1.5 }).success).toBe(false);
  });
});

describe("bidirectional validation", () => {
  const client = [
    start(),
    { type: "intercept_decision", requestId: "A", callId: "c", decision: "allow" },
    { type: "confirm_response", requestId: "A", confirmId: "k", approved: true, by: "t" },
    { type: "cancel", requestId: "A" },
  ];
  const runner = [
    { type: "accepted", requestId: "A", sessionId: "s" },
    { type: "event", event: { type: "run.settled", sessionId: "s", seq: 1, at: "2026-11-09T00:00:00Z" } },
    { type: "intercept_request", callId: "c", toolName: "bash", input: {} },
    { type: "confirm_request", confirmId: "k", callId: "c", toolName: "bash", reason: "r", input: {} },
    { type: "error", code: "internal", message: "m" },
  ];
  it("messages of each direction are accepted only by that direction's parser", () => {
    for (const m of client) {
      expect(okClient(m)).toBe(true);
      expect(okRunner(m)).toBe(false);
    }
    for (const m of runner) {
      expect(okRunner(m)).toBe(true);
      expect(okClient(m)).toBe(false);
    }
  });
});

describe("requestId shape", () => {
  // Shape-only check: the second start_task has its own requestId, error{already_running} echoes the same id, and both parse.
  // The real correlation behavior (runner echo) is tested in T1-9A.
  it("start_task(B) and error{requestId:B, already_running} both parse with matching ids, distinct from the first A", () => {
    const first = parseClientMessage(j(start({ requestId: "A" })));
    const second = parseClientMessage(j(start({ requestId: "B" })));
    const err = parseRunnerMessage(j({ type: "error", requestId: "B", code: "already_running", message: "task running" }));
    expect(first.ok && second.ok && err.ok).toBe(true);
    if (first.ok && second.ok && err.ok && err.message.type === "error" && second.message.type === "start_task" && first.message.type === "start_task") {
      expect(err.message.requestId).toBe(second.message.requestId);
      expect(err.message.requestId).not.toBe(first.message.requestId);
    }
  });
});
