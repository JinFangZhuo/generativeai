import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAgentSession, SessionManager, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { StartTask } from "../../packages/engine-protocol/src/index.js";
import { loadModelRuntime } from "../../packages/engine-runner/src/model-config.js";
import { createPiSession, type ThinkingLevel } from "../../packages/engine-runner/src/pi-session.js";
import { createRestrictedResourceLoader } from "../../packages/engine-runner/src/restricted-resource-loader.js";
import { startFakeOpenAIServer, type FakeOpenAIServer, type ScriptedTurn } from "../helpers/fake-openai-server.js";

// Deterministically observe the request bodies pi 1.5.1 sends to an OpenAI-compatible endpoint (measurement report: .superpowers/sdd/2026-11-25-T2-eval-framework/request-capture-report.md)
process.env.PI_OFFLINE = "1";
const SECRET = "SECRET-THOUGHT-1";
// Verbatim match of model.compat / model.pi in eval/configs/qwen3.6.yaml
const QWEN_COMPAT = { thinkingFormat: "qwen", supportsDeveloperRole: false, supportsStore: false, supportsReasoningEffort: false, thinkingTokenBudgetField: "thinking_budget" };
const QWEN_MODEL = { id: "fake-model", reasoning: true, input: ["text"], contextWindow: 262144, maxTokens: 8192 };
const EVAL_TOOLS = ["read", "bash", "edit", "write", "grep", "find", "ls"];
const TOOL_THEN_TEXT: ScriptedTurn[] = [
  { kind: "toolCall", name: "bash", args: { command: "echo hi" }, id: "c1", reasoning: [SECRET.slice(0, 7), SECRET.slice(7)] },
  { kind: "text", chunks: ["done"] },
];

let root: string;
let servers: FakeOpenAIServer[];
const p = (...s: string[]) => join(root, ...s);
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fp-cap-")));
  for (const d of ["scratch", "model", "work", "sessions"]) mkdirSync(p(d));
  servers = [];
});
afterEach(async () => {
  try { await Promise.all(servers.map((s) => s.close())); } finally { rmSync(root, { recursive: true, force: true }); }
});

const task: StartTask = { type: "start_task", requestId: "r1", sessionId: "s1", prompt: "go", model: { provider: "fake", id: "fake-model" }, contextFiles: [], interceptMode: "callback" };
const decide = async () => ({ decision: "allow" as const });

/** Run one prompt the way the runner does (createPiSession) and return all request bodies the fake server received */
async function capture(o: { turns: ScriptedTurn[]; compat?: object; model?: object; thinkingLevel?: ThinkingLevel; extension?: (pi: ExtensionAPI) => void }) {
  const s = await startFakeOpenAIServer(o.turns);
  servers.push(s);
  const providers = { fake: { baseUrl: s.baseUrl, api: "openai-completions", apiKey: "fake-key", compat: { ...QWEN_COMPAT, ...o.compat }, models: [{ ...QWEN_MODEL, ...o.model }] } };
  writeFileSync(p("model/models.json"), JSON.stringify({ providers }));
  const signal = new AbortController().signal;
  const thinkingLevel = o.thinkingLevel ?? "low";
  let session;
  if (!o.extension) {
    ({ session } = await createPiSession({ task, modelsPath: p("model/models.json"), workDir: p("work"), scratchDir: p("scratch"), sessionsRoot: p("sessions"), tools: EVAL_TOOLS, thinkingLevel, decide, signal }));
  } else {
    // Same assembly as createPiSession plus one platform extension (createPiSession does not accept extra extensions)
    const modelRuntime = await loadModelRuntime(p("model/models.json"), p("scratch"));
    const restricted = await createRestrictedResourceLoader({ scratchDir: p("scratch"), contextFiles: [], extensionFactories: [o.extension] });
    ({ session } = await createAgentSession({
      cwd: p("work"), agentDir: p("scratch"), modelRuntime, model: modelRuntime.getModel("fake", "fake-model")!, thinkingLevel, tools: EVAL_TOOLS,
      resourceLoader: restricted.loader, settingsManager: restricted.settingsManager, sessionManager: SessionManager.inMemory(p("work")),
    }));
  }
  await session.prompt("go");
  session.dispose();
  expect(s.errors).toEqual([]);
  expect(s.requests.length).toBe(o.turns.length);
  return s.requests as any[];
}
const assistantOf = (req: any) => req.messages.find((m: any) => m.role === "assistant");

describe.sequential("pi 1.5.1 request body capture: is previous-turn thinking sent back", () => {
  it("eval Qwen config (thinkingFormat qwen, low): pi 1.5.1 sends previous-turn thinking back verbatim as assistant.reasoning_content", async () => {
    const [first, second] = await capture({ turns: TOOL_THEN_TEXT });
    expect(first).toMatchObject({ enable_thinking: true, thinking_budget: 2048, max_completion_tokens: 8192 });
    expect(assistantOf(second)).toEqual({
      role: "assistant",
      content: null,
      reasoning_content: SECRET, // two streamed deltas joined back into the original
      tool_calls: [{ id: "c1", type: "function", function: { name: "bash", arguments: '{"command":"echo hi"}' } }],
    });
    expect(JSON.stringify(second).split(SECRET).length - 1).toBe(1); // only in this one place
  });

  it("compat.requiresThinkingAsText:true: does not disable send-back, just moves thinking into assistant.content text", async () => {
    const [, second] = await capture({ turns: TOOL_THEN_TEXT, compat: { requiresThinkingAsText: true } });
    const a = assistantOf(second);
    expect(a.content).toEqual([{ type: "text", text: SECRET }]);
    expect(a).not.toHaveProperty("reasoning_content");
  });

  it.each([
    ["thinkingLevel off (enable_thinking:false, but the endpoint still returns reasoning_content)", { thinkingLevel: "off" as const }],
    ["model.reasoning:false", { model: { reasoning: false } }],
    ["compat.thinkingFormat openai", { compat: { thinkingFormat: "openai" } }],
    ["compat.requiresReasoningContentOnAssistantMessages:false", { compat: { requiresReasoningContentOnAssistantMessages: false } }],
  ])("%s: still sent back as reasoning_content (not an off switch)", async (_name, o) => {
    const [, second] = await capture({ turns: TOOL_THEN_TEXT, ...o });
    expect(assistantOf(second).reasoning_content).toBe(SECRET);
  });

  it("platform extension context event strips thinking content items: no thinking in the second request (the only verified way to disable it without modifying pi)", async () => {
    const strip = (pi: ExtensionAPI) => {
      pi.on("context", (event) => ({
        messages: event.messages.map((m: any) => (m.role === "assistant" ? { ...m, content: m.content.filter((b: any) => b.type !== "thinking") } : m)),
      }));
    };
    const [, second] = await capture({ turns: TOOL_THEN_TEXT, extension: strip });
    expect(JSON.stringify(second)).not.toContain(SECRET);
    expect(assistantOf(second)).not.toHaveProperty("reasoning_content");
    expect(assistantOf(second).tool_calls[0].id).toBe("c1"); // the tool call itself is kept
  });
});

describe.sequential("pi 1.5.1 request body capture: effect of contextWindow", () => {
  const TEXT: ScriptedTurn[] = [{ kind: "text", chunks: ["ok"] }];

  it("short conversation: first request body is identical for contextWindow 262144 and 65536", async () => {
    const [big] = await capture({ turns: TEXT });
    const [small] = await capture({ turns: TEXT, model: { contextWindow: 65536 } });
    expect(small).toEqual(big);
    expect(big).toMatchObject({ max_completion_tokens: 8192, thinking_budget: 2048 });
  });

  // clampMaxTokensToContext (pi-ai dist/api/simple-options.js:13): lowers the output limit when remaining window is insufficient; the thinking budget is then clamped to the new limit
  it("with a tiny window (8000), max_completion_tokens is clamped to the remaining window and thinking_budget is clamped to the new limit; other fields unchanged", async () => {
    const [big] = await capture({ turns: TEXT });
    const [tiny] = await capture({ turns: TEXT, model: { contextWindow: 8000 } });
    expect(tiny.max_completion_tokens).toBeLessThan(8192);
    expect(tiny.thinking_budget).toBe(tiny.max_completion_tokens - 1024); // < 2048: leaves 1024 for the answer
    const { max_completion_tokens: _a, thinking_budget: _b, ...restTiny } = tiny;
    const { max_completion_tokens: _c, thinking_budget: _d, ...restBig } = big;
    expect(restTiny).toEqual(restBig);
  });
});
