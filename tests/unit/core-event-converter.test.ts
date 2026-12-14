import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { convertCoreEvent } from "../../packages/engine-runner/src/core-event-converter.js";
import { ProgressEventSchema, type ProgressEvent } from "../../packages/engine-protocol/src/index.js";

// Since T24-2 the fake-model samples are recorded by core (core-events); the 10B/10C real API samples are still recordings from the pi-coding-agent period, with the same event names and shapes as core
const CORE = join(import.meta.dirname, "../fixtures/core-events");
const PI = join(import.meta.dirname, "../fixtures/pi-events");
const file = (name: string) => join(name.startsWith("real-") ? PI : CORE, `${name}.jsonl`);
const replay = (name: string): ProgressEvent[] =>
  readFileSync(file(name), "utf8").trimEnd().split("\n")
    .flatMap((l) => convertCoreEvent(JSON.parse(l)));
const deltas = (es: ProgressEvent[]) => es.flatMap((e) => (e.type === "text.delta" ? [e.text] : [])).join("");
const completed = (es: ProgressEvent[]) => es.flatMap((e) => (e.type === "message.completed" ? [e.text] : []));
const TERMINAL = ["run.settled", "run.failed", "run.cancelled"];
// 10B real API samples: the first two have thinking off, run3 has thinking on (low); the 10C local Ollama sample has thinking off
const REAL_API_OFF = ["real-qwen-api-send-notice", "real-qwen-api-run2-normalize-name", "real-ollama-audit-event"];
const REAL_API = [...REAL_API_OFF, "real-qwen-api-run3-thinking-send-notice"];
const rawLines = (name: string): any[] =>
  readFileSync(file(name), "utf8").trimEnd().split("\n").map((l) => JSON.parse(l));

describe("convertCoreEvent replays core fake-model samples", () => {
  it("text-only: concatenated deltas match the completed message", () => {
    const es = replay("text-only");
    expect(deltas(es)).toBe("Hello, world");
    expect(completed(es)).toEqual(["Hello, world"]);
  });

  it("tool-call-then-text: tool start/finish correlated by callId, output keeps its structure", () => {
    const es = replay("tool-call-then-text");
    const started = es.find((e) => e.type === "tool.started");
    const finished = es.find((e) => e.type === "tool.finished");
    expect(started).toEqual({ type: "tool.started", callId: "call_fixture_1", toolName: "bash", input: { command: "cat hello.txt" } });
    expect(finished).toMatchObject({ type: "tool.finished", callId: "call_fixture_1", toolName: "bash", isError: false });
    expect((finished as any).output.content[0].text).toBe("hello from fixture\nexit code: 0");
    expect(JSON.parse(JSON.stringify(finished))).toEqual(finished);
    expect(deltas(es)).toBe("The file says hello.");
    // an assistant message with only tool calls and no text produces no message.completed
    expect(completed(es)).toEqual(["The file says hello."]);
  });

  it("retry: intermediate failure produces no terminal event, final text is only recovered", () => {
    const es = replay("retry");
    expect(es.some((e) => TERMINAL.includes(e.type))).toBe(false);
    expect(completed(es)).toEqual(["recovered"]);
    expect(deltas(es)).toBe("recovered");
  });

  it("retry-drop: text.delta from the failed attempt is not retracted, but message.completed is only recovered", () => {
    const es = replay("retry-drop");
    expect(deltas(es)).toBe("partial-recovered");
    expect(completed(es)).toEqual(["recovered"]);
    expect(es.some((e) => TERMINAL.includes(e.type))).toBe(false);
  });

  it("does not convert message_end of user messages, and does not rely on partial", () => {
    expect(convertCoreEvent({ type: "message_end", message: { role: "user", content: [{ type: "text", text: "hi" }] } })).toEqual([]);
    const ev = { type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "ab", partial: { content: [{ type: "text", text: "ZZZZ" }] } } };
    expect(convertCoreEvent(ev)).toEqual([{ type: "text.delta", text: "ab" }]);
  });

  it("an aborted assistant message produces no message.completed (only model.request.finished)", () => {
    const ev = { type: "message_end", message: { role: "assistant", stopReason: "aborted", content: [{ type: "text", text: "x" }] } };
    expect(convertCoreEvent(ev).map((e) => e.type)).toEqual(["model.request.finished"]);
  });

  it("unknown or malformed events return an empty array without throwing", () => {
    for (const raw of [null, undefined, 1, "x", [], {}, { type: "nope" }, { type: "agent_settled", aborted: false },
      { type: "agent_end", willRetry: true }, { type: "message_update" }, { type: "message_end" },
      { type: "tool_execution_start" }, { type: "model_request_retry" }, { type: "model_request_retry", message: { role: "assistant" } }]) {
      expect(convertCoreEvent(raw)).toEqual([]);
    }
  });

  it("no sample produces a terminal event", () => {
    for (const n of ["text-only", "tool-call-then-text", "retry", "retry-drop", ...REAL_API])
      expect(replay(n).some((e) => TERMINAL.includes(e.type))).toBe(false);
  });
});

describe("convertCoreEvent replays 10B real API samples (qwen-api/qwen3.6-35b-a3b)", () => {
  it("send-notice: switches to read after bash is denied, tool start/finish paired by callId, completed message matches deltas", () => {
    const es = replay("real-qwen-api-send-notice");
    const started = es.filter((e) => e.type === "tool.started");
    const finished = es.filter((e) => e.type === "tool.finished");
    expect(started.map((e) => e.toolName)).toEqual(["bash", ...Array(9).fill("read")]);
    expect(new Set(finished.map((e) => e.callId))).toEqual(new Set(started.map((e) => e.callId)));
    const denied = finished.find((e) => e.callId === started[0].callId) as any;
    expect(denied).toMatchObject({ toolName: "bash", isError: true });
    expect(denied.output.content[0].text).toBe("bash is not available for this task; use read to read files");
    expect(finished.filter((e) => e.toolName === "read").every((e) => !(e as any).isError)).toBe(true);
    expect(started[1]).toMatchObject({ toolName: "read", input: { path: "notify.py" } });
    for (const e of es) expect(ProgressEventSchema.safeParse(JSON.parse(JSON.stringify(e))).success).toBe(true);
    expect(completed(es)).toEqual(['[{"path":"orders.py","line":7}]']);
    expect(deltas(es)).toBe('[{"path":"orders.py","line":7}]');
  });

  it("run2-normalize-name: grep results carry line numbers; a message with both text and tool calls still produces message.completed", () => {
    const es = replay("real-qwen-api-run2-normalize-name");
    const started = es.filter((e) => e.type === "tool.started");
    const finished = es.filter((e) => e.type === "tool.finished") as any[];
    expect(started.map((e) => e.toolName)).toEqual(["grep", "read", "read", "read", "read"]);
    expect(started[0]).toMatchObject({ input: { pattern: "normalize_name" } });
    expect(new Set(finished.map((e) => e.callId))).toEqual(new Set(started.map((e) => e.callId)));
    expect(finished.every((e) => e.isError === false)).toBe(true);
    const grep = finished.find((e) => e.toolName === "grep");
    expect(grep.output.content[0].text.split("\n")).toContain("cli.py:7:     name = normalize_name(argv[2])");
    for (const e of es) expect(ProgressEventSchema.safeParse(JSON.parse(JSON.stringify(e))).success).toBe(true);
    const texts = completed(es);
    expect(texts).toHaveLength(3); // two intermediate "text + read" messages, plus the final answer
    expect(texts[2].endsWith('[{"path":"cli.py","line":7},{"path":"billing.py","line":9}]')).toBe(true);
    expect(deltas(es)).toBe(texts.join(""));
  });

  it("run3-thinking-send-notice: thinking does not enter text.delta or message.completed, final answer is JSON only", () => {
    const n = "real-qwen-api-run3-thinking-send-notice";
    const es = replay(n);
    const started = es.filter((e) => e.type === "tool.started");
    expect(started.map((e) => e.toolName)).toEqual(["read", "grep", "read", "read"]);
    for (const e of es) expect(ProgressEventSchema.safeParse(JSON.parse(JSON.stringify(e))).success).toBe(true);
    // sample content: every request has a thinking content item and reasoning usage > 0
    const ends = rawLines(n).filter((e) => e.type === "message_end" && e.message.role === "assistant").map((e) => e.message);
    expect(ends).toHaveLength(3);
    const thoughts = ends.flatMap((m) => m.content.filter((c: any) => c.type === "thinking").map((c: any) => c.thinking as string));
    expect(thoughts).toHaveLength(3);
    for (const m of ends) expect(m).toMatchObject({ thinkingLevel: "low", usage: { reasoning: expect.any(Number) } });
    expect(ends.every((m) => m.usage.reasoning > 0)).toBe(true);
    // No part of the raw thinking text enters any event or field of the converted output (checked before the exact comparison below, so leaks are reported here).
    // Thinking quotes file contents that are already in tool results: only check pieces absent from "raw events with thinking removed"; if they appear in the output they can only come from thinking
    const strings = (v: unknown): string[] =>
      typeof v === "string" ? [v] : v && typeof v === "object" ? Object.values(v).flatMap(strings) : [];
    const withoutThinking = (v: unknown): unknown =>
      Array.isArray(v) ? v.map(withoutThinking).filter((x) => x !== undefined)
      : v && typeof v === "object" ? (/^thinking/.test(String((v as any).type)) ? undefined : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, withoutThinking(x)])))
      : v;
    const all = es.flatMap(strings).join("\0"); // \0-separated, so a piece cannot match across two values
    const legit = rawLines(n).map(withoutThinking).flatMap(strings).join("\0");
    let checked = 0;
    for (const t of thoughts) {
      expect(t.trim()).not.toBe("");
      // Split the text into non-overlapping 20-char pieces, plus the last 20 chars for a short tail; shorter pieces (like ".") would collide with normal output, so none are used
      const pieces = [...Array(Math.floor(t.length / 20)).keys()].map((i) => t.slice(i * 20, i * 20 + 20)).concat(t.slice(-20));
      for (const piece of pieces) {
        if (!piece.trim() || legit.includes(piece)) continue;
        checked++;
        expect(all, `thinking leaked: ${JSON.stringify(piece)}`).not.toContain(piece);
      }
    }
    expect(checked).toBeGreaterThan(50); // the three thinking blocks total about 1.5k chars, about 78 pieces, most of them unique to thinking
    expect(completed(es)).toEqual(['[{"path": "orders.py", "line": 8}]']);
    expect(deltas(es)).toBe('[{"path": "orders.py", "line": 8}]');
  });

  it("sample content check (thinking-off samples): no thinking stream events, assistant messages only text/toolCall, reasoning usage 0, thinkingLevel off", () => {
    for (const n of REAL_API_OFF) {
      const raws = rawLines(n);
      const updates = raws.filter((e) => e.type === "message_update").map((e) => e.assistantMessageEvent.type);
      expect(updates.some((t: string) => /thinking/.test(t))).toBe(false);
      const ends = raws.filter((e) => e.type === "message_end" && e.message.role === "assistant").map((e) => e.message);
      expect(ends.length).toBeGreaterThan(0);
      for (const m of ends) {
        expect(m.content.every((c: any) => c.type === "text" || c.type === "toolCall")).toBe(true);
        expect(m.usage.reasoning).toBe(0);
        expect(m.thinkingLevel).toBe("off");
      }
    }
  });
});

describe("convertCoreEvent replays 10C local Ollama sample (ollama/qwen3-4b-instruct-2507-ctx16k)", () => {
  it("audit-event: tool call delivered in one go (single toolcall_delta), grep start/finish paired, completed message matches deltas", () => {
    const n = "real-ollama-audit-event";
    const toolDeltas = rawLines(n).filter((e) => e.type === "message_update" && e.assistantMessageEvent.type === "toolcall_delta");
    expect(toolDeltas).toHaveLength(1);
    const es = replay(n);
    const started = es.filter((e) => e.type === "tool.started");
    const finished = es.filter((e) => e.type === "tool.finished") as any[];
    expect(started).toHaveLength(1);
    expect(started[0]).toMatchObject({ toolName: "grep", input: { pattern: "audit_event\\s*\\(", path: "." } });
    expect(finished.map((e) => [e.callId, e.isError])).toEqual([[started[0].callId, false]]);
    expect(finished[0].output.content[0].text.split("\n")).toContain('orders.py:9:     audit.audit_event("order", user)');
    for (const e of es) expect(ProgressEventSchema.safeParse(JSON.parse(JSON.stringify(e))).success).toBe(true);
    expect(completed(es)).toEqual(['[{"path":"notify.py","line":5},{"path":"orders.py","line":9}]']);
    expect(deltas(es)).toBe(completed(es)[0]);
  });
});

describe("thinking on (engine.md thinking levels: thinking content does not enter the final answer text)", () => {
  it("thinking deltas produce no text.delta; message.completed joins only text content items, excluding thinking", () => {
    const es = [
      { type: "message_update", assistantMessageEvent: { type: "thinking_start", contentIndex: 0 } },
      { type: "message_update", assistantMessageEvent: { type: "thinking_delta", contentIndex: 0, delta: "THINK-MARK reasoning" } },
      { type: "message_update", assistantMessageEvent: { type: "thinking_end", contentIndex: 0, content: "THINK-MARK reasoning" } },
      { type: "message_update", assistantMessageEvent: { type: "text_delta", contentIndex: 1, delta: "[]" } },
      {
        type: "message_end",
        message: { role: "assistant", stopReason: "stop", content: [{ type: "thinking", thinking: "THINK-MARK reasoning" }, { type: "text", text: "[]" }] },
      },
    ].flatMap((e) => convertCoreEvent(e));
    expect(es).toEqual([{ type: "text.delta", text: "[]" }, { type: "model.request.finished", stopReason: "stop", usage: null }, { type: "message.completed", role: "assistant", text: "[]" }]);
  });

  it("an assistant message with only thinking and no text (e.g. calling a tool right after thinking) produces no message.completed", () => {
    expect(convertCoreEvent({ type: "message_end", message: { role: "assistant", stopReason: "toolUse", content: [{ type: "thinking", thinking: "x" }] } }).map((e) => e.type)).toEqual(["model.request.finished"]);
  });
});

describe("tool event null normalization", () => {
  it("missing args / result yields null, and still passes the schema after a JSON round trip", () => {
    const es = [
      ...convertCoreEvent({ type: "tool_execution_start", toolCallId: "c", toolName: "t" } as never),
      ...convertCoreEvent({ type: "tool_execution_end", toolCallId: "c", toolName: "t", isError: false } as never),
    ];
    expect(es).toHaveLength(2);
    expect(es[0]).toMatchObject({ type: "tool.started", input: null });
    expect(es[1]).toMatchObject({ type: "tool.finished", output: null });
    for (const e of es) {
      expect(ProgressEventSchema.safeParse(JSON.parse(JSON.stringify(e))).success).toBe(true);
    }
  });
});

describe("model.request.finished", () => {
  const finished = (es: ProgressEvent[]) => es.filter((e): e is Extract<ProgressEvent, { type: "model.request.finished" }> => e.type === "model.request.finished");
  const U1 = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, reasoning: 0 };
  it("retry: failed attempt (the retry layer's model_request_retry) has usage null with errorMessage, followed by one stop", () => {
    expect(rawLines("retry").filter((r) => r.type === "model_request_retry").map((r) => r.attempt)).toEqual([1]);
    const f = finished(replay("retry"));
    expect(f).toHaveLength(2);
    expect(f[0]).toMatchObject({ stopReason: "error", usage: null });
    expect(f[0]!.errorMessage).toEqual(expect.any(String));
    expect(f[1]).toEqual({ type: "model.request.finished", stopReason: "stop", usage: U1 });
  });
  it("tool-call-then-text: one toolUse and one stop", () => {
    expect(finished(replay("tool-call-then-text")).map((e) => [e.stopReason, e.usage])).toEqual([["toolUse", U1], ["stop", U1]]);
  });
  const msg = (m: object) => convertCoreEvent({ type: "message_end", message: { role: "assistant", content: [], stopReason: "aborted", ...m } });
  it("all-zero or missing usage -> null; missing reasoning -> 0; errorMessage truncated to 500 and only present on error", () => {
    expect(msg({ usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } })[0]).toMatchObject({ usage: null });
    expect(msg({})[0]).toMatchObject({ stopReason: "aborted", usage: null });
    expect(msg({ usage: { input: 0, output: 0, cacheRead: 3, cacheWrite: 0 } })[0]).toMatchObject({ usage: { cacheRead: 3, reasoning: 0 } });
    const e = msg({ stopReason: "error", errorMessage: "x".repeat(900) })[0] as any;
    expect(e.errorMessage).toHaveLength(500);
    expect("errorMessage" in (msg({ errorMessage: "ignored" })[0] as object)).toBe(false);
  });
  // Checks the pi/provider accounting convention (reasoning is included in output, total includes cache reads), not converter logic; kept at the author's request
  it("real recording run3: reasoning is included in output, input+cacheRead+output = totalTokens", () => {
    const n = "real-qwen-api-run3-thinking-send-notice";
    const raws = rawLines(n).filter((r) => r.type === "message_end" && r.message.role === "assistant" && r.message.usage.totalTokens > 0);
    expect(raws.length).toBeGreaterThan(0);
    const f = finished(replay(n)).filter((e) => e.usage);
    expect(f).toHaveLength(raws.length);
    f.forEach((e, i) => {
      const u = e.usage!, t = raws[i].message.usage;
      expect(u.reasoning).toBeGreaterThan(0);
      expect(u.reasoning).toBeLessThanOrEqual(u.output);
      expect(t.input + t.cacheRead + t.output).toBe(t.totalTokens);
      expect(u).toEqual({ input: t.input, output: t.output, cacheRead: t.cacheRead, cacheWrite: t.cacheWrite, reasoning: t.reasoning });
    });
  });
});

