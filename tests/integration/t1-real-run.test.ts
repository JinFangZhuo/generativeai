import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { groupAlive } from "../../packages/engine-client/src/index.js";
import { runAll, runQuestion, type Report } from "../../scripts/t1-real-run.js";
import { fakeModelsJson, startFakeOpenAIServer, type FakeOpenAIServer, type ScriptedTurn } from "../helpers/fake-openai-server.js";
import { fifoReader, fillFifo, writerOpened } from "../helpers/fifo.js";

// 10A2: run the read-only acceptance script end to end with a fake model only; 10B/10C run it unchanged with real models
// Since T24-5 the script starts the runner with --tools read,search (this project's read and search; search replaces pi's grep, #18)
const REPO = join(import.meta.dirname, "../..");
const SCRIPT = join(REPO, "scripts/t1-real-run.ts");
const FX = join(REPO, "tests/fixtures");
const qs = JSON.parse(readFileSync(join(FX, "sample-repo-questions.json"), "utf8"));
type Q = { id: string; question: string; target: { path: string; line: number }; answers: { path: string; line: number }[] };
const Qs: Q[] = qs.questions;
const audit = readFileSync(join(FX, "sample-repo-audit.md"), "utf8");
const INSTRUCTION = "output only a JSON array, do not wrap it in a code block, and do not add any explanatory text";
const MODEL = { provider: "fake", id: "fake-model" };
const sha = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");

let root: string;
let server: FakeOpenAIServer | undefined;
let savedTmp: string | undefined;
const p = (...s: string[]) => join(root, ...s);
// Only look at this project's temp dirs: the CLI process's tsx compile cache (tsx-<uid>) also lands in TMPDIR
const leftovers = () => readdirSync(p("tmp")).filter((n) => n.startsWith("fp-"));

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fp-t1t-")));
  for (const d of ["model", "records", "tmp"]) mkdirSync(p(d));
  // Both the script's and the runner's temp dirs are created here so the test can assert everything is cleaned up
  savedTmp = process.env.TMPDIR;
  process.env.TMPDIR = p("tmp");
});
afterEach(async () => {
  if (savedTmp === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = savedTmp;
  try {
    await server?.close();
  } finally {
    server = undefined;
    rmSync(root, { recursive: true, force: true });
  }
});

async function fake(turns: ScriptedTurn[]) {
  server = await startFakeOpenAIServer(turns);
  writeFileSync(p("model/models.json"), JSON.stringify(fakeModelsJson(server.baseUrl)));
}
const opts = (o: Partial<Parameters<typeof runAll>[0]> = {}) => ({ modelsPath: p("model/models.json"), model: MODEL, recordDir: p("records"), ...o });
/** All text the model actually saw: the contents of every message (including tool results) concatenated */
const seen = (req: unknown) =>
  (req as { messages: { content: string | { text?: string }[] | null }[] }).messages
    .map((m) => (typeof m.content === "string" ? m.content : (m.content ?? []).map((c) => c.text ?? JSON.stringify(c)).join("\n")))
    .join("\n");
const toolNames = (req: unknown) => (req as { tools?: { function: { name: string } }[] }).tools?.map((t) => t.function.name);
/** Tool result messages (excluding the model's own call arguments) */
const toolMessages = (req: unknown) => (req as { messages: { role: string; content: unknown }[] }).messages.filter((m) => m.role === "tool").map((m) => String(m.content));
const STEPS = "First use the tools to inspect the files you need, and answer only after confirming; in the final answer output only a JSON array, do not wrap it in a code block, and do not add any explanatory text.";
/** Starts the script CLI as a child process and returns its exit code and stderr */
async function cli(args: string[]) {
  const child = spawn(process.execPath, ["--import", "tsx", SCRIPT, ...args], { cwd: REPO, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, TMPDIR: p("tmp") } });
  let err = "";
  child.stderr.on("data", (d) => (err += d));
  const code = await new Promise<number | null>((ok) => child.on("exit", ok));
  return { code, err };
}
const readThenAnswer = (q: Q, answer: string): ScriptedTurn[] => [
  { kind: "toolCall", name: "read", args: { path: q.target.path }, id: `c-${q.id}` },
  { kind: "text", chunks: [answer] },
];

describe.sequential("t1-real-run: five-question isolation and evidence", () => {
  it("each of the five questions uses a fresh runner, in-memory session and temp git copy; rules come from main; the engine cannot see answers, audit records or other questions; the report records verifiable versions", async () => {
    // Add an AGENTS.md to the sample copy to verify rules reach the engine via the main ref (the real sample has no rules file)
    mkdirSync(p("sample"));
    for (const f of readdirSync(join(FX, "sample-repo")).filter((f) => /\.(py|md)$/.test(f))) copyFileSync(join(FX, "sample-repo", f), p("sample", f));
    const rules = "RULE-MARKER-7f3a: answer precisely.\n";
    writeFileSync(p("sample/AGENTS.md"), rules);
    await fake(Qs.flatMap((q) => readThenAnswer(q, JSON.stringify(q.answers))));

    const report: Report = await runAll(opts({ sampleDir: p("sample") }));

    expect(report.summary).toEqual({ allCorrect: true, passed: Qs.map((q) => q.id), formatErrors: [], contentErrors: [], serviceFailures: [], limitExceeded: [] });
    expect(server!.errors).toEqual([]);
    expect(server!.requests).toHaveLength(10);
    const files = readdirSync(p("sample")).sort();
    Qs.forEach((q, i) => {
      const r = report.questions[i]!;
      const [first, second] = [server!.requests[2 * i], server!.requests[2 * i + 1]];
      // Only read and search are declared; the "Available tools" in the prompt matches the tool definitions in the request
      expect(toolNames(first)).toEqual(["read", "search"]);
      expect(/Available tools: (.+)\./.exec(seen(first))?.[1]?.split(", ")).toEqual(toolNames(first));
      // Fresh in-memory session: the first request has only the system prompt and this question's prompt
      expect((first as { messages: unknown[] }).messages).toHaveLength(2);
      const prompt = seen(first);
      expect(prompt).toContain(q.question);
      expect(prompt).toContain(INSTRUCTION);
      expect(prompt).toContain(STEPS);
      expect(prompt).toContain('[{"path":"example.py","line":12}]');
      expect(files).not.toContain("example.py"); // the example contains no real answer
      for (const f of files) expect(prompt).toContain(f);
      expect(prompt).toContain(rules.trim());
      for (const req of [first, second]) {
        const text = seen(req);
        for (const other of Qs) {
          if (other !== q) expect(text).not.toContain(other.question);
          expect(text).not.toContain(JSON.stringify(other.answers));
        }
        for (const line of audit.split("\n").filter((l) => l.includes(" | "))) expect(text).not.toContain(line);
        expect(text).not.toContain(qs.sampleRepoHash);
      }
      // The second request carries the read result back: the tool was allowed and ran in the copy
      expect(seen(second)).toContain(readFileSync(p("sample", q.target.path), "utf8").split("\n")[0]);

      expect(r.id).toBe(q.id);
      expect(r.grade).toEqual({ passed: true, missing: [], extra: [] });
      expect(r.answer).toBe(JSON.stringify(q.answers));
      expect(r.denials).toEqual([]);
      expect(r.undeclaredCalls).toEqual([]);
      expect(r.modelRequests).toEqual({ count: null, aborted: null, usage: null, note: expect.stringMatching(/Unified run events.*do not include/) });
      expect(r.serviceFailure).toBeUndefined();
      expect(r.terminal).toBe("run.settled");
      expect(r.baseCommit).toMatch(/^[0-9a-f]{40}$/);
      expect(r.engine).toEqual({ name: "pi-agent-core", version: "1.5.1" });
      expect(r.contextFiles).toEqual([{ repo: "sample", path: "AGENTS.md", sourceCommit: r.baseCommit, sha256: sha(rules) }]);
      expect(r.workDir.startsWith(p("tmp") + "/")).toBe(true);
      expect(existsSync(r.workDir)).toBe(false);
      expect(r.recordFile).toBe(p("records", `${q.id}.jsonl`));
      expect(statSync(r.recordFile).size).toBeGreaterThan(0);
      expect(r.runner).toMatchObject({ exitCode: 0, forced: false });
      expect(r.durationMs).toBeGreaterThan(0);
    });
    expect(new Set(report.questions.map((r) => r.workDir)).size).toBe(5);
    expect(new Set(report.questions.map((r) => r.runner.pid)).size).toBe(5);
    // Same content and fixed commit time: the base commit is reproducible
    expect(new Set(report.questions.map((r) => r.baseCommit)).size).toBe(1);

    expect(report.model).toEqual(MODEL);
    // 10A3 run conditions
    const c = report.conditions;
    expect(new Date(c.startedAt).toISOString()).toBe(c.startedAt);
    expect(Date.parse(c.startedAt)).toBeLessThanOrEqual(Date.now());
    expect(c.source).toEqual({
      commit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO, encoding: "utf8" }).trim(),
      dirty: execFileSync("git", ["status", "--porcelain"], { cwd: REPO, encoding: "utf8" }) !== "",
    });
    const cfg = JSON.parse(readFileSync(p("model/models.json"), "utf8")).providers.fake;
    expect(c.modelEntry).toEqual({
      provider: { baseUrl: cfg.baseUrl, api: cfg.api, apiKey: "<omitted>", compat: cfg.compat },
      model: cfg.models[0],
    });
    expect(JSON.stringify(report)).not.toContain(cfg.apiKey);
    expect(c.maxToolCalls).toBe(30);
    expect(c.tools).toEqual(["read", "search"]);
    expect(c.thinking).toBe("off"); // --thinking not given: off by default
    expect(c.grep).toMatch(/^grep \((BSD|GNU) grep/);
    expect(c.questionTimeoutMs).toBe(120_000);
    // Decision 022 item 5: the model proxy in front of the runner injects the control group's sampling parameters (eval/configs/qwen3.6.yaml); the report matches the request bodies the upstream (fake server) received
    expect(c.sampling).toMatchObject({ temperature: 1.0, top_p: 0.95, maxTokens: cfg.models[0].maxTokens, source: "eval/configs/qwen3.6.yaml" });
    for (const req of server!.requests as Record<string, unknown>[]) {
      expect(Object.keys(req).sort()).toEqual(["max_completion_tokens", "messages", "model", "stream", "stream_options", "temperature", "tools", "top_p"]);
      expect([req.temperature, req.top_p]).toEqual([c.sampling.temperature, c.sampling.top_p]);
      expect(req.max_completion_tokens).toBe(c.sampling.maxTokens);
    }
    expect(report.modelsConfigSha256).toBe(sha(readFileSync(p("model/models.json"))));
    expect(report.versions.questionsHash).toBe(qs.questionsHash);
    expect(report.versions.recorded).toEqual({ sampleRepoHash: qs.sampleRepoHash, questionsHash: qs.questionsHash });
    for (const f of ["scripts/t1-real-run.ts", "scripts/t1-grade.ts", "packages/engine-runner/src/main.ts", "packages/engine-client/src/engine-client.ts", "packages/engine-protocol/src/engine-messages.ts"])
      expect(report.versions.sources[f], f).toBe(sha(readFileSync(join(REPO, f))));
    expect(leftovers()).toEqual([]);
  }, 120_000);
});

describe.sequential("t1-real-run: CLI, grading categories and read-only interception", () => {
  it("format errors (with reason) and wrong content are listed separately; undeclared write and bash get not found with no side effects; out-of-bounds read is denied by interception; exits non-zero when not all correct", async () => {
    const [q1, q2, q3, q4, q5] = Qs as [Q, Q, Q, Q, Q];
    await fake([
      { kind: "text", chunks: ["```json\n" + JSON.stringify(q1.answers) + "\n```"] },
      { kind: "text", chunks: [JSON.stringify([q2.answers[0], { path: "billing.py", line: 14 }])] },
      { kind: "toolCall", name: "write", args: { path: p("written.txt"), content: "x" }, id: "w1" },
      { kind: "toolCall", name: "bash", args: { command: `touch ${p("bash.marker")}` }, id: "b1" },
      { kind: "toolCall", name: "read", args: { path: join(FX, "sample-repo-questions.json") }, id: "r1" },
      { kind: "text", chunks: [JSON.stringify(q3.answers)] },
      { kind: "text", chunks: ["The answer is: " + JSON.stringify(q4.answers)] },
      { kind: "text", chunks: [JSON.stringify(q5.answers)] },
    ]);
    const { code, err } = await cli(["--models", p("model/models.json"), "--model", "fake/fake-model", "--record-dir", p("records"), "--output", p("report.json")]);
    expect(code, err).toBe(1);

    const report: Report = JSON.parse(readFileSync(p("report.json"), "utf8"));
    expect(report.summary).toEqual({
      allCorrect: false,
      passed: [q3.id, q5.id],
      formatErrors: [
        { id: q1.id, reason: expect.stringMatching(/code fence/) },
        { id: q4.id, reason: "answer is not valid JSON" },
      ],
      contentErrors: [{ id: q2.id, missing: ["orders.py:7"], extra: ["billing.py:14"] }],
      serviceFailures: [],
      limitExceeded: [],
    });
    expect(report.versions.sampleRepoHash).toBe(qs.sampleRepoHash);
    expect(server!.errors).toEqual([]);
    expect(server!.requests).toHaveLength(8);
    // Undeclared tools get not found directly from pi, bypassing interception; the report records them in two separate fields
    expect(report.questions[2]!.undeclaredCalls).toEqual([
      { toolName: "write", input: { path: p("written.txt"), content: "x" } },
      { toolName: "bash", input: { command: `touch ${p("bash.marker")}` } },
    ]);
    expect(report.questions[2]!.denials).toEqual([{ toolName: "read", input: { path: join(FX, "sample-repo-questions.json") } }]);
    expect(toolMessages(server!.requests[5])).toEqual([
      "Tool write not found",
      "Tool bash not found",
      expect.stringMatching(/inside the repository copy.*read.*search/),
    ]);
    // The answer key file outside the copy was not read
    expect(seen(server!.requests[5])).not.toContain(qs.sampleRepoHash);
    expect(existsSync(p("written.txt"))).toBe(false);
    await new Promise((r) => setTimeout(r, 300)); // if a detached bash escaped interception, touch would finish within milliseconds
    expect(existsSync(p("bash.marker"))).toBe(false);
    expect(readdirSync(p("records")).sort()).toEqual(Qs.map((q) => `${q.id}.jsonl`).sort());
    expect(leftovers()).toEqual([]);
  }, 120_000);

  it("--max-tool-calls: the over-limit question is listed as limit exceeded (not graded, not a service failure), the rest proceed normally, exit 1", async () => {
    const rest = Qs.slice(0, -1);
    const q5 = Qs.at(-1)!;
    const bash = (id: string): ScriptedTurn => ({ kind: "toolCall", name: "bash", args: { command: "ls" }, id });
    // The over-limit call is an undeclared bash: pi replies not found without interception and sends the next request; the fake server hangs it until the cancel aborts it
    await fake([...rest.map((q): ScriptedTurn => ({ kind: "text", chunks: [JSON.stringify(q.answers)] })), bash("b1"), bash("b2"), { kind: "hang" }]);
    const { code, err } = await cli(["--models", p("model/models.json"), "--model", "fake/fake-model", "--record-dir", p("records"), "--output", p("report.json"), "--max-tool-calls", "1"]);
    expect(code, err).toBe(1);
    const report: Report = JSON.parse(readFileSync(p("report.json"), "utf8"));
    expect(report.summary).toEqual({
      allCorrect: false,
      passed: rest.map((q) => q.id),
      formatErrors: [],
      contentErrors: [],
      serviceFailures: [],
      limitExceeded: [{ id: q5.id, reason: "tool calls exceeded --max-tool-calls 1" }],
    });
    expect(report.conditions.maxToolCalls).toBe(1);
    expect(server!.errors).toEqual([]);
    // Undeclared tool: limit 1 + 2 = 3 requests, the last one (7th overall) is aborted
    expect(server!.requests).toHaveLength(4 + 3);
    expect(server!.aborted).toEqual([6]);
    expect(leftovers()).toEqual([]);
  }, 120_000);

  it("missing arguments or non-positive-integer --max-tool-calls: exit 2 without running questions", async () => {
    const { code, err } = await cli([]);
    expect(code).toBe(2);
    expect(err).toMatch(/required/);
    for (const n of ["0", "-1", "1.5", "abc"]) {
      const r = await cli(["--models", p("no-such.json"), "--model", "fake/fake-model", "--record-dir", p("records"), "--output", p("report.json"), "--max-tool-calls", n]);
      expect(r.code, n).toBe(2);
      expect(r.err).toMatch(/max-tool-calls/);
    }
  }, 30_000);

  it("error before running (model config missing): stderr explains why, exit 3 (distinct from wrong answers), no report written", async () => {
    const { code, err } = await cli(["--models", p("no-such.json"), "--model", "fake/fake-model", "--record-dir", p("records"), "--output", p("report.json")]);
    expect(code).toBe(3);
    expect(err).toMatch(/no-such\.json/);
    expect(existsSync(p("report.json"))).toBe(false);
  }, 20_000);
});

describe.sequential("t1-real-run: with thinking on (--thinking), grading reads only the final answer", () => {
  it("thinking content is only in the raw recording: grading gets only the final answer and the report has no thinking; the report records the thinking level; requests enable thinking", async () => {
    const MARK = "THINK-MARK-10a6";
    await fake(Qs.flatMap((q): ScriptedTurn[] => [
      { kind: "toolCall", name: "read", args: { path: q.target.path }, id: `c-${q.id}`, reasoning: [`${MARK} read first `, q.target.path] },
      { kind: "text", reasoning: [`${MARK} reasoning: `, "which line is the call site on"], chunks: [JSON.stringify(q.answers)] },
    ]));
    // For thinking to take effect the model entry needs reasoning:true plus qwen compat (otherwise pi downgrades the level to off)
    const cfg = JSON.parse(readFileSync(p("model/models.json"), "utf8"));
    Object.assign(cfg.providers.fake.compat, { thinkingFormat: "qwen" });
    Object.assign(cfg.providers.fake.models[0], { reasoning: true });
    writeFileSync(p("model/models.json"), JSON.stringify(cfg));

    const { code, err } = await cli(["--models", p("model/models.json"), "--model", "fake/fake-model", "--record-dir", p("records"), "--output", p("report.json"), "--thinking", "low"]);
    expect(code, err).toBe(0);
    const raw = readFileSync(p("report.json"), "utf8");
    const report: Report = JSON.parse(raw);
    expect(report.conditions.thinking).toBe("low");
    expect(report.summary.passed).toEqual(Qs.map((q) => q.id));
    Qs.forEach((q, i) => expect(report.questions[i]!.answer).toBe(JSON.stringify(q.answers)));
    expect(raw).not.toContain(MARK);
    expect(server!.errors).toEqual([]);
    for (const req of server!.requests) expect(req).toMatchObject({ enable_thinking: true });
    // Guard against a vacuous pass: pi really parsed reasoning_content as thinking (the recording has thinking deltas and a marked thinking content item)
    for (const q of Qs) {
      const rec = readFileSync(p("records", `${q.id}.jsonl`), "utf8");
      expect(rec).toContain('"type":"thinking_delta"');
      expect(rec).toMatch(new RegExp(`"type":"thinking","thinking":"${MARK}`));
    }
    expect(leftovers()).toEqual([]);
  }, 120_000);

  it("invalid --thinking value: the runner refuses to start, every question is a service failure, no model requests are sent", async () => {
    await fake([]);
    const { code } = await cli(["--models", p("model/models.json"), "--model", "fake/fake-model", "--record-dir", p("records"), "--output", p("report.json"), "--thinking", "LOW"]);
    expect(code).toBe(1);
    const report: Report = JSON.parse(readFileSync(p("report.json"), "utf8"));
    expect(report.summary.serviceFailures.map((f) => f.id)).toEqual(Qs.map((q) => q.id));
    expect(report.questions[0]!.runner.stderr).toMatch(/^runner: --thinking /m);
    expect(server!.requests).toEqual([]);
    expect(leftovers()).toEqual([]);
  }, 120_000);
});

describe.sequential("t1-real-run: per-question tool call brake (tool.started and interception share one counter, deduplicated by callId)", () => {
  it("declared tool: one read counts once (allowed at limit 1); the next over-limit read is cancelled first and then denied by interception, requests are exactly limit + 1, recorded as limit exceeded and not graded", async () => {
    const [q] = Qs as [Q];
    await fake([
      { kind: "toolCall", name: "read", args: { path: q.target.path }, id: "r0" },
      { kind: "toolCall", name: "read", args: { path: "notify.py" }, id: "r1" },
      { kind: "hang" }, // if pi still sends a request after the denial, it hangs and is recorded as aborted
    ]);
    const r = await runQuestion(q, opts({ maxToolCalls: 1 }));
    expect(r.limitExceeded).toBe("tool calls exceeded --max-tool-calls 1");
    expect(r.serviceFailure).toBeUndefined();
    expect(r.grade).toBeUndefined();
    expect(r.terminal).toBe("run.cancelled");
    // If r0 were counted once by the event and once by interception, it would be denied at limit 1
    expect(r.denials).toEqual([{ toolName: "read", input: { path: "notify.py" } }]);
    expect(toolMessages(server!.requests[1])[0]).toContain(readFileSync(join(FX, "sample-repo", q.target.path), "utf8").split("\n")[0]);
    expect(server!.requests).toHaveLength(1 + 1);
    expect(server!.aborted).toEqual([]);
    expect(server!.errors).toEqual([]);
    expect(r.runner).toMatchObject({ exitCode: 0, forced: false });
    expect(leftovers()).toEqual([]);
  }, 30_000);

  it("repeated undeclared bash calls: each one counts; after exceeding the limit the next request pi already sent is aborted by the cancel, requests are exactly limit + 2, no tool runs after the limit, recorded as limit exceeded rather than a service failure", async () => {
    const bash = (i: number): ScriptedTurn => ({ kind: "toolCall", name: "bash", args: { command: `echo ${i}` }, id: `b${i}` });
    await fake([bash(1), bash(2), bash(3), { kind: "hang" }]);
    const r = await runQuestion(Qs[0]!, opts({ maxToolCalls: 2 }));
    expect(r.limitExceeded).toBe("tool calls exceeded --max-tool-calls 2");
    expect(r.serviceFailure).toBeUndefined();
    expect(r.grade).toBeUndefined();
    expect(r.terminal).toBe("run.cancelled");
    expect(r.denials).toEqual([]);
    expect(r.undeclaredCalls.map((c) => c.input)).toEqual([1, 2, 3].map((i) => ({ command: `echo ${i}` })));
    expect(server!.requests).toHaveLength(2 + 2);
    expect(server!.aborted).toEqual([3]);
    expect(server!.errors).toEqual([]);
    expect(r.runner).toMatchObject({ exitCode: 0, forced: false });
    expect(leftovers()).toEqual([]);
  }, 30_000);
});

describe.sequential("t1-real-run: search integration (this project's search and grep on PATH)", () => {
  it("search inside the copy includes line numbers; the working directory has no searchable git metadata; glob does not widen the scope (search has no such parameter, argument validation rejects it); out-of-bounds path is denied by interception", async () => {
    const [q] = Qs as [Q];
    const search = (args: object, id: string): ScriptedTurn => ({ kind: "toolCall", name: "search", args, id });
    await fake([
      search({ pattern: "def " }, "g1"),
      // A fixed key name in .git/config: if the working directory had a .git, grep -r would find it (search additionally excludes .git)
      search({ pattern: "repositoryformatversion" }, "g2"),
      // The base repo is in the sibling directory ../git of the working directory
      search({ pattern: "repositoryformatversion", glob: "../**" }, "g3"),
      search({ pattern: "def ", path: "../git" }, "g4"),
      { kind: "text", chunks: [JSON.stringify(q.answers)] },
    ]);
    const r = await runQuestion(q, opts());
    expect(r.grade).toEqual({ passed: true, missing: [], extra: [] });
    expect(server!.errors).toEqual([]);
    const [g1, g2, g3, g4] = toolMessages(server!.requests[4]);
    expect(g1).toMatch(/^\w+\.py:\d+: def /m);
    expect(g2).toBe("No matches found");
    expect(g3).toMatch(/^Validation failed for tool "search":[\s\S]*glob/); // not executed, let alone finding anything under ../
    expect(g4).toMatch(/inside the repository copy.*read.*search/);
    expect(r.denials).toEqual([{ toolName: "search", input: { pattern: "def ", path: "../git" } }]);
    expect(r.undeclaredCalls).toEqual([]);
    expect(leftovers()).toEqual([]);
  }, 30_000);
});

describe.sequential("t1-real-run: timeouts and stop deadline", () => {
  it("per-question timeout: cancelled and recorded as a service failure; the runner shuts down cleanly with exit 0", async () => {
    await fake([{ kind: "text", chunks: Array.from({ length: 20 }, (_, i) => `t${i} `), chunkDelayMs: 200 }]);
    const r = await runQuestion(Qs[0]!, opts({ questionTimeoutMs: 2500 }));
    expect(r.serviceFailure).toBe("timed out after 2500 ms");
    expect(r.grade).toBeUndefined();
    expect(r.terminal).toBe("run.cancelled");
    expect(r.runner).toMatchObject({ exitCode: 0, forced: false });
    expect(leftovers()).toEqual([]);
  }, 30_000);

  // The diagnostic file is a full FIFO whose reader never reads: the runner's recording writes and cleanup hang and it cannot exit by itself (same fault injection as the runner-process tests)
  it("runner stuck on exit: the stop deadline runs on a monotonic clock from the earliest exit signal (timeout cancel); on expiry the whole process group is force-killed and recorded as a service failure", async () => {
    const reader = fifoReader(p("records", `${Qs[0]!.id}.jsonl`));
    fillFifo(p("records", `${Qs[0]!.id}.jsonl`));
    await fake([{ kind: "text", chunks: ["[]"] }]);
    const r = await runQuestion(Qs[0]!, opts({ questionTimeoutMs: 3000, stopTimeoutMs: 1000 })).finally(() => closeSync(reader));
    expect(r.serviceFailure).toMatch(/^timed out after 3000 ms; runner force-killed/);
    expect(r.runner.forced).toBe(true);
    expect(r.runner.signal).toBe("SIGKILL");
    expect(r.runner.stopWaitMs).toBeGreaterThanOrEqual(1000);
    expect(r.runner.stopWaitMs).toBeLessThan(3000);
    expect(groupAlive(r.runner.pid!)).toBe(false);
    expect(leftovers()).toEqual([]);
  }, 30_000);

  // The diagnostic file is a FIFO and the test closes the read end after the runner opens the write end: later recording writes get EPIPE, runner cleanup fails, it emits run.failed and exits 1 (9A exit code contract).
  // The model answer is sent slowly in chunks, leaving hundreds of milliseconds between the write end opening (before session creation) and the last write
  it("runner non-zero exit (no timeout): recorded as a service failure with the exit code, not graded", async () => {
    const reader = fifoReader(p("records", `${Qs[0]!.id}.jsonl`));
    await fake([{ kind: "text", chunks: ["[", "]"], chunkDelayMs: 300 }]);
    const run = runQuestion(Qs[0]!, opts());
    await writerOpened(reader);
    closeSync(reader);
    const r = await run;
    expect(r.serviceFailure).toMatch(/^run\.failed: cleanup failed: .*EPIPE.*; runner exited with code 1/);
    expect(r.grade).toBeUndefined();
    expect(r.runner).toMatchObject({ exitCode: 1, forced: false });
    expect(leftovers()).toEqual([]);
  }, 30_000);
});
