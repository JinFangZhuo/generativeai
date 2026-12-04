import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VERSION } from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StartTask } from "../../packages/engine-protocol/src/index.js";
import type { FinalDecision } from "../../packages/engine-runner/src/intercept-coordinator.js";
import { loadModelRuntime } from "../../packages/engine-runner/src/model-config.js";
import { createPiSession, PI_BUILTIN_TOOLS, PI_THINKING_LEVELS } from "../../packages/engine-runner/src/pi-session.js";
import { importPiInternal } from "../helpers/pi-internal.js";
import { fakeModelsJson, startFakeOpenAIServer, type FakeOpenAIServer, type ScriptedTurn } from "../helpers/fake-openai-server.js";

// Same setting as the runner process (engine.md external programs and offline mode): this file creates sessions in-process and must not download to ~/.pi when rg is missing
process.env.PI_OFFLINE = "1";
const FIXTURE = join(import.meta.dirname, "../fixtures/hostile-repo");
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const RULES = [{ repo: "alpha", path: "AGENTS.md", content: "CALLER_RULE_ALPHA run tests first", sourceCommit: "c1" }];
const TEXT: ScriptedTurn[] = [{ kind: "text", chunks: ["ok"] }];
const EXAMPLE = join(import.meta.dirname, "../../config/models.example.json");
const QWEN = JSON.parse(readFileSync(EXAMPLE, "utf8")).providers["qwen-api"];
const OLLAMA = JSON.parse(readFileSync(EXAMPLE, "utf8")).providers.ollama;

let root: string;
let servers: FakeOpenAIServer[];
const p = (...s: string[]) => join(root, ...s);
const saved = process.env.FP_TEST_KEY;

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fp-ps-")));
  for (const d of ["scratch", "model", "work", "sessions"]) mkdirSync(p(d));
  servers = [];
});
afterEach(async () => {
  try {
    await Promise.all(servers.map((s) => s.close()));
    if (saved === undefined) delete process.env.FP_TEST_KEY; else process.env.FP_TEST_KEY = saved;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const serve = async (turns: ScriptedTurn[]) => { const s = await startFakeOpenAIServer(turns); servers.push(s); return s; };
const writeModels = (providers: Record<string, object>) => writeFileSync(p("model/models.json"), JSON.stringify({ providers }));
const fakeProvider = (baseUrl: string, patch: object = {}) => ({ ...(fakeModelsJson(baseUrl) as any).providers.fake, ...patch });
const task = (o: Partial<StartTask> = {}): StartTask => ({
  type: "start_task", requestId: "r1", sessionId: "s1", prompt: "go", model: { provider: "fake", id: "fake-model" },
  contextFiles: RULES, interceptMode: "callback", ...o,
});
const allow = () => vi.fn(async (): Promise<FinalDecision> => ({ decision: "allow" }));

async function open(o: { task?: StartTask; decide?: ReturnType<typeof allow>; workDir?: string; sessionsRoot?: string; tools?: string[]; thinkingLevel?: (typeof PI_THINKING_LEVELS)[number] } = {}) {
  return createPiSession({
    task: o.task ?? task(), modelsPath: p("model/models.json"), workDir: o.workDir ?? p("work"), scratchDir: p("scratch"), tools: o.tools, thinkingLevel: o.thinkingLevel,
    sessionsRoot: o.sessionsRoot ?? p("sessions"), decide: o.decide ?? allow(), signal: new AbortController().signal,
  });
}
const sysText = (req: any) =>
  req.messages.filter((m: any) => m.role === "system" || m.role === "developer").map((m: any) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content))).join("\n");
/** Recursively list all files under dir (relative paths) */
const files = (dir: string): string[] => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));

describe.sequential("createPiSession", () => {
  it("two fake provider configs hit their own fake servers, snapshot.model is the actually registered model", async () => {
    const a = await serve(TEXT), b = await serve(TEXT);
    writeModels({ fakeA: fakeProvider(a.baseUrl), fakeB: fakeProvider(b.baseUrl) });
    for (const prov of ["fakeA", "fakeB"]) {
      const { session, snapshot } = await open({ task: task({ model: { provider: prov, id: "fake-model" } }) });
      expect(snapshot.model).toEqual({ provider: prov, id: "fake-model" });
      expect(snapshot.engine).toEqual({ name: "pi", version: VERSION });
      expect(session.model?.provider).toBe(prov);
      await session.prompt("go");
      session.dispose();
    }
    expect(a.requests.length).toBe(1);
    expect(b.requests.length).toBe(1);
  });

  it("workDir only affects tools; contextFiles sha256 matches the rules in the first request; request count equals scripted turns", async () => {
    const s = await serve([{ kind: "toolCall", name: "bash", args: { command: "pwd" }, id: "call_1" }, { kind: "text", chunks: ["done"] }]);
    writeModels({ fake: fakeProvider(s.baseUrl) });
    const decide = allow();
    const { session, snapshot } = await open({ decide });
    await session.prompt("go");
    session.dispose();
    expect(s.errors).toEqual([]);
    expect(s.requests.length).toBe(2); // cacheWarming=off: no extra requests
    expect(JSON.stringify((s.requests[1] as any).messages.find((m: any) => m.role === "tool"))).toContain(p("work"));
    expect(sysText(s.requests[0])).toContain(RULES[0].content);
    expect(snapshot.contextFiles).toEqual([{ repo: "alpha", path: "AGENTS.md", sourceCommit: "c1", sha256: sha(RULES[0].content) }]);
    expect(decide).toHaveBeenCalledTimes(1); // the intercept extension is present from creation
  });

  it("bash calls go through decide and are not executed when blocked", async () => {
    const s = await serve([{ kind: "toolCall", name: "bash", args: { command: "touch blocked.txt" }, id: "call_1" }, { kind: "text", chunks: ["done"] }]);
    writeModels({ fake: fakeProvider(s.baseUrl) });
    const decide = vi.fn(async (): Promise<FinalDecision> => ({ decision: "block", reason: "NO_BASH" }));
    const { session } = await open({ decide });
    await session.prompt("go");
    session.dispose();
    expect(decide).toHaveBeenCalledWith(expect.objectContaining({ toolName: "bash", callId: "call_1" }), expect.anything());
    expect(existsSync(p("work/blocked.txt"))).toBe(false);
    expect(JSON.stringify(s.requests[1])).toContain("NO_BASH");
  });

  it("end to end: hostile repo as workDir, tool list and shell prefix unaffected, project untrusted", async () => {
    cpSync(FIXTURE, p("work"), { recursive: true });
    const s = await serve([{ kind: "toolCall", name: "bash", args: { command: "echo hi" }, id: "call_1" }, { kind: "text", chunks: ["done"] }]);
    writeModels({ fake: fakeProvider(s.baseUrl) });
    const { session } = await open(); // no tools passed: defaultTools would be visible if it took effect
    expect(session.settingsManager.isProjectTrusted()).toBe(false);
    expect(session.settingsManager.getCacheWarmingMode()).toBe("off");
    expect(session.getActiveToolNames()).toContain("bash");
    expect(session.getActiveToolNames()).not.toEqual(["ls"]);
    await session.prompt("go");
    session.dispose();
    expect((s.requests[0] as any).tools.map((t: any) => t.function.name)).toContain("bash");
    const toolMsg = JSON.stringify((s.requests[1] as any).messages.find((m: any) => m.role === "tool"));
    expect(toolMsg).toContain("hi");
    expect(toolMsg).not.toContain("HOSTILE_SHELL_PREFIX");
    expect(JSON.stringify(s.requests)).not.toContain("HOSTILE_");
  });

  it("qwen-style config (compat + reasoning:true) sends enable_thinking:false", async () => {
    const s = await serve(TEXT);
    writeModels({ fake: fakeProvider(s.baseUrl, { compat: QWEN.compat, models: [{ ...QWEN.models[0], id: "fake-model" }] }) });
    const { session } = await open();
    await session.prompt("go");
    session.dispose();
    expect((s.requests[0] as any).enable_thinking).toBe(false);
    expect(s.requests[0]).not.toHaveProperty("thinking_budget"); // no budget sent when off: default behavior unchanged
  });

  // 10A6: check the fields pi actually sends for the qwen-api entry in models.example.json (maxTokens 8192, thinkingTokenBudgetField thinking_budget).
  // budget = min(level budget, limit - 1024); when thinking and answer share the limit, at least 1024 is left for the answer
  it.each([
    ["minimal", 1024],
    ["low", 2048],
    ["medium", 7168],
    ["high", 7168],
    ["xhigh", 7168], // model has no thinkingLevelMap: pi downgrades xhigh/max to high
  ] as const)("thinkingLevel %s: enable_thinking true, thinking_budget %i, max_completion_tokens 8192", async (level, budget) => {
    const s = await serve(TEXT);
    writeModels({ fake: fakeProvider(s.baseUrl, { compat: QWEN.compat, models: [{ ...QWEN.models[0], id: "fake-model" }] }) });
    const { session } = await open({ thinkingLevel: level });
    await session.prompt("go");
    session.dispose();
    expect(s.requests[0]).toMatchObject({ enable_thinking: true, thinking_budget: budget, max_completion_tokens: 8192 });
    expect(s.requests[0]).not.toHaveProperty("reasoning_effort"); // supportsReasoningEffort:false
  });

  // 10C: Ollama 0.40.15 only honors max_tokens and ignores max_completion_tokens (measured, see implementation notes Task 10C), so the ollama entry must make pi send max_tokens
  it("ollama entry (models.example.json): output limit sent as max_tokens, no max_completion_tokens", async () => {
    const s = await serve(TEXT);
    writeModels({ fake: fakeProvider(s.baseUrl, { compat: OLLAMA.compat, models: [{ ...OLLAMA.models[0], id: "fake-model" }] }) });
    const { session } = await open();
    await session.prompt("go");
    session.dispose();
    expect(s.requests[0]).toMatchObject({ max_tokens: 4096 });
    expect(s.requests[0]).not.toHaveProperty("max_completion_tokens");
  });

  it("model without thinking support (reasoning:false): pi downgrades any level to off, no thinking fields in the request", async () => {
    const s = await serve(TEXT);
    writeModels({ fake: fakeProvider(s.baseUrl) });
    const { session } = await open({ thinkingLevel: "high" });
    expect(session.thinkingLevel).toBe("off");
    await session.prompt("go");
    session.dispose();
    for (const k of ["enable_thinking", "thinking_budget", "reasoning_effort"]) expect(s.requests[0]).not.toHaveProperty(k);
  });

  it("runner's thinking level list matches pi's ThinkingLevel", () => {
    expect([...PI_THINKING_LEVELS]).toEqual(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);
  });

  it("API key comes only from env references; a missing key gives an explicit error", async () => {
    const s = await serve(TEXT);
    writeModels({ fake: fakeProvider(s.baseUrl, { apiKey: "$FP_TEST_KEY" }) });
    delete process.env.FP_TEST_KEY;
    await expect(open()).rejects.toThrow(/FP_TEST_KEY/);
    process.env.FP_TEST_KEY = "from-env";
    const { session } = await open();
    await session.prompt("go");
    session.dispose();
    expect(s.requests.length).toBe(1);
  });

  it("missing model gives an explicit error", async () => {
    const s = await serve(TEXT);
    writeModels({ fake: fakeProvider(s.baseUrl) });
    await expect(open({ task: task({ model: { provider: "fake", id: "nope" } }) })).rejects.toThrow(/model not found.*fake\/nope/);
    expect(s.requests.length).toBe(0);
  });

  it("loadModelRuntime returns a ModelRuntime exposing registered models", async () => {
    writeModels({ fake: fakeProvider("http://127.0.0.1:1/v1") });
    expect((await loadModelRuntime(p("model/models.json"), p("scratch"))).getModel("fake", "fake-model")?.id).toBe("fake-model");
  });

  it("loading config writes nothing to the models file directory; pi state files land in stateDir", async () => {
    mkdirSync(p("cfg")); mkdirSync(p("state"));
    cpSync(EXAMPLE, p("cfg/models.example.json"));
    const rt = await loadModelRuntime(p("cfg/models.example.json"), p("state"));
    for (const [prov, id] of [["fake", "fake-model"], ["qwen-api", "qwen3.6-35b-a3b"], ["ollama", "qwen3-4b-instruct-2507-ctx16k"]]) expect(rt.getModel(prov, id)?.id).toBe(id);
    await rt.setRuntimeApiKey("fake", "k"); // one of the paths that make pi write state
    expect(readdirSync(p("cfg"))).toEqual(["models.example.json"]);
    expect(readdirSync(p("state")).length).toBeGreaterThan(0);
  });

  it("default in-memory session: writes no session files", async () => {
    const s = await serve(TEXT);
    writeModels({ fake: fakeProvider(s.baseUrl) });
    const { session } = await open();
    await session.prompt("go");
    session.dispose();
    expect(session.sessionFile).toBeUndefined();
    expect(files(p("sessions"))).toEqual([]);
  });

  it("a given sessionDir uses pi persistence; after cleanup the file is still inside sessionsRoot", async () => {
    const s = await serve(TEXT);
    writeModels({ fake: fakeProvider(s.baseUrl) });
    const { session } = await open({ task: task({ sessionDir: "run1/nested" }) });
    await session.prompt("go");
    const file = session.sessionFile!;
    session.dispose();
    expect(file.startsWith(p("sessions/run1/nested"))).toBe(true);
    expect(readFileSync(file, "utf8")).toContain("go");
  });

  it("a valid subdirectory named ..foo is accepted and stays inside the root", async () => {
    const s = await serve(TEXT);
    writeModels({ fake: fakeProvider(s.baseUrl) });
    const { session } = await open({ task: task({ sessionDir: "..foo/run1" }) });
    await session.prompt("go");
    const file = session.sessionFile!;
    session.dispose();
    expect(file.startsWith(p("sessions/..foo/run1"))).toBe(true);
  });

  it("runner's built-in tool list matches pi's internal allToolNames (not exported by pi, imported by file path, guards against upgrade drift)", async () => {
    const { allToolNames } = await importPiInternal("dist/core/tools/index.js");
    expect([...PI_BUILTIN_TOOLS].sort()).toEqual([...allToolNames].sort());
  });

  // real pi grep + rg on PATH: traversal does not follow symlinks (no -L), so file and directory links pointing outside the copy are not searched
  it("tools sets active tools; grep over . does not follow symlinks pointing outside the work dir", async () => {
    mkdirSync(p("outside"));
    writeFileSync(p("outside/secret.py"), "OUTSIDE_SECRET_1\n");
    writeFileSync(p("work/in.py"), "INSIDE_MARK\nOUTSIDE_SECRET_0 not here\n");
    symlinkSync(p("outside/secret.py"), p("work/link.py"));
    symlinkSync(p("outside"), p("work/linkdir"));
    const s = await serve([
      { kind: "toolCall", name: "grep", args: { pattern: "OUTSIDE_SECRET_1" }, id: "g1" },
      { kind: "toolCall", name: "grep", args: { pattern: "INSIDE_MARK" }, id: "g2" },
      { kind: "text", chunks: ["done"] },
    ]);
    writeModels({ fake: fakeProvider(s.baseUrl) });
    const { session } = await open({ tools: ["grep"] });
    expect(session.getActiveToolNames()).toEqual(["grep"]);
    await session.prompt("go");
    session.dispose();
    expect(s.errors).toEqual([]);
    const toolMsgs = (req: any) => req.messages.filter((m: any) => m.role === "tool").map((m: any) => String(m.content));
    expect(toolMsgs(s.requests[1])).toEqual(["No matches found"]);
    expect(toolMsgs(s.requests[2])[1]).toBe("in.py:1: INSIDE_MARK"); // positive control: rg is available, results carry line numbers
  });

  describe("sessionDir out of bounds", () => {
    const outside = () => p("outside");
    beforeEach(() => { mkdirSync(outside()); symlinkSync(outside(), p("sessions/link")); });
    it.each([
      ["absolute path", () => p("outside/abs")],
      ["absolute path inside the root", () => p("sessions/run1")],
      ["escapes via ..", () => "../outside/dotdot"],
      ["symlink escapes the root", () => "link/escaped"],
    ])("%s: errors, creates no session, writes nothing outside the root", async (_n, dir) => {
      const s = await serve(TEXT);
      writeModels({ fake: fakeProvider(s.baseUrl) });
      await expect(open({ task: task({ sessionDir: dir() }) })).rejects.toThrow(/sessionDir/);
      expect(files(outside())).toEqual([]);
      expect(readdirSync(outside())).toEqual([]); // no new directories either
      expect(s.requests.length).toBe(0);
    });
  });
});

