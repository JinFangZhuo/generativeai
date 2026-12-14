// T1 read-only acceptance: each of the five questions gets a fresh runner (own process group), a fresh in-memory session and a temporary git copy of the sample; grades each question and writes a report.
// Usage: pnpm tsx scripts/t1-real-run.ts --models <config> --model <provider/id> --record-dir <dir> --output <report> [--max-tool-calls 30] [--thinking off]
// Keys and other env are injected by the outer Node process; this script does not read .env, nor does it parse the raw pi events recorded by the runner.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { parse as parseYaml } from "yaml";
import { readGitContextFiles, spawnRunner, STOP_TIMEOUT_MS, type EngineClient, type RunnerProcess } from "../packages/engine-client/src/index.js";
import type { ContextFile, Decision, RunSnapshot, SequencedEvent, ToolRequest } from "../packages/engine-protocol/src/index.js";
import { gradeAnswer, type CallSite, type GradeResult } from "./t1-grade.js";

export const QUESTION_TIMEOUT_MS = 120_000;
export const MAX_TOOL_CALLS = 30;
/** Level passed to the runner and written to the report when --thinking is not given (matches the runner default) */
const DEFAULT_THINKING = "off";
const ROOT = join(import.meta.dirname, "..");
const MAIN = join(ROOT, "packages/engine-runner/src/main.ts");
const FIXTURES = join(ROOT, "tests/fixtures");
const PROXY = join(ROOT, "eval/runtime/model-proxy.mjs");
/** ADR 022 item 5: sampling params are the same as the control group, taken from this eval config's sampling and written into every request by the model proxy */
const SAMPLING_CONFIG = "eval/configs/qwen3.6.yaml";
const PROXY_START_TIMEOUT_MS = 15_000;
/** The runner reaches the model only via the proxy and needs no secrets: strip key-like variables (same rule as the bash tool); the real key lives only in the proxy process */
const SECRET_ENV = /KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL/i;
/** Tools declared to the model (runner --tools) and allowed by the interceptor; both the prompt and denial reasons are generated from it */
export const TOOLS = ["read", "search"] as const;
const TOOL_LIST = TOOLS.join(", ");
/** The runner activates only TOOLS (from T24-5 read and search are this project's tools; at T24-2 there was only bash) */
const RUNNER_TOOLS = TOOLS.join(",");
const STEPS = "First use the tools to inspect the files you need, and answer only after confirming; in the final answer output only a JSON array, do not wrap it in a code block, and do not add any explanatory text.";
const EXAMPLE = '[{"path":"example.py","line":12}]'; // The sample has no example.py: the example contains no real answer

type Question = { id: string; question: string; answers: CallSite[] };
export type RunOptions = {
  modelsPath: string;
  model: { provider: string; id: string };
  recordDir: string;
  sampleDir?: string;
  questionTimeoutMs?: number;
  stopTimeoutMs?: number;
  maxToolCalls?: number;
  /** Passed through verbatim to runner --thinking, validated by the runner; off when not given */
  thinking?: string;
};
export type QuestionResult = {
  id: string;
  workDir: string;
  recordFile: string;
  baseCommit?: string;
  engine?: RunSnapshot["engine"];
  contextFiles?: RunSnapshot["contextFiles"];
  terminal?: string;
  answer: string | null;
  /** Graded only after run.settled; service failures are not graded */
  grade?: GradeResult;
  serviceFailure?: string;
  /** Cancelled because tool calls exceeded the per-question limit; not graded */
  limitExceeded?: string;
  /** Calls denied by the caller-side interceptor */
  denials: { toolName: string; input: unknown }[];
  /** Calls to undeclared tools: pi replies "Tool X not found" directly, bypassing the interceptor */
  undeclaredCalls: { toolName: string; input: unknown }[];
  /** Model request count, aborted requests and usage: the script only receives unified run events and cannot get these, so it honestly writes null with the reason */
  modelRequests: { count: null; aborted: null; usage: null; note: string };
  durationMs: number;
  runner: { pid?: number; exitCode: number | null; signal: string | null; forced: boolean; stopWaitMs?: number; stderr: string };
};
export type Report = {
  model: RunOptions["model"];
  modelsConfigSha256: string;
  conditions: {
    startedAt: string;
    source: { commit: string; dirty: boolean };
    modelEntry: ReturnType<typeof modelEntry>;
    sampling: { temperature: number; top_p: number; maxTokens: number | null; source: string; note: string };
    maxToolCalls: number;
    questionTimeoutMs: number;
    tools: readonly string[];
    /** Requested thinking level (runner --thinking); when the model entry has reasoning:false, pi actually runs with off */
    thinking: string;
    /** Version line of grep on PATH (search depends on it, retrieval.md 2.1); null if not found */
    grep: string | null;
  };
  versions: {
    sampleRepoHash: string;
    questionsHash: string;
    recorded: { sampleRepoHash: string; questionsHash: string };
    sources: Record<string, string>;
  };
  questions: QuestionResult[];
  summary: {
    allCorrect: boolean;
    passed: string[];
    formatErrors: { id: string; reason: string }[];
    contentErrors: { id: string; missing: string[]; extra: string[] }[];
    serviceFailures: { id: string; reason: string }[];
    limitExceeded: { id: string; reason: string }[];
  };
};

const MODEL_REQUESTS_NOTE =
  "Unified run events (agent-events.md) do not include model request boundaries, stopReason (including aborted) or usage; this script does not parse raw pi events, so it cannot report request count, aborted requests or cost; compute these separately from the raw events recorded by the runner";
const sha = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const sampleFiles = (dir: string) => readdirSync(dir).filter((f) => /\.(py|md)$/.test(f)).sort();
// Same as tests/unit/sample-repo-answers.test.ts: only .py/.md, name\0content\0 concatenated in name order
const sampleHash = (dir: string) => sha(sampleFiles(dir).map((f) => `${f}\0${readFileSync(join(dir, f), "utf8")}\0`).join(""));

function sourceHashes(): Record<string, string> {
  const files = ["scripts/t1-real-run.ts", "scripts/t1-grade.ts", "eval/runtime/model-proxy.mjs", SAMPLING_CONFIG];
  for (const pkg of ["engine-protocol", "engine-runner", "engine-client"]) {
    const src = join(ROOT, "packages", pkg, "src");
    for (const e of readdirSync(src, { recursive: true, withFileTypes: true }))
      if (e.isFile()) files.push(relative(ROOT, join(e.parentPath, e.name)).split(sep).join("/"));
  }
  return Object.fromEntries(files.sort().map((f) => [f, sha(readFileSync(join(ROOT, f)))]));
}

/** Same rule for provider and model entries: apiKey keeps only a "$ENV_VAR_NAME" reference; literal values and headers (whose values may be literal secrets) are kept out of the report */
const redact = ({ apiKey, headers: _, ...rest }: Record<string, any>): Record<string, any> =>
  ({ ...rest, ...(apiKey !== undefined && { apiKey: /^\$[A-Za-z_]\w*$/.test(apiKey) ? apiKey : "<omitted>" }) });

/** Model config entry for the report (redacted; modelOverrides is not included in the report) */
export function modelEntry(config: { providers?: Record<string, any> }, m: RunOptions["model"]) {
  const { models, modelOverrides: _, ...provider } = config.providers?.[m.provider] ?? {};
  const model = (models as Record<string, any>[] | undefined)?.find((x) => x.id === m.id);
  if (!model) return { provider: null, model: null };
  return { provider: redact(provider), model: redact(model) };
}

/**
 * ADR 022 item 5: start the eval model proxy before the runner (eval/runtime/model-proxy.mjs, listening only on 127.0.0.1), overriding every request with the control group's sampling params.
 * The upstream address and key come from the selected model's provider (the key is given only to the proxy process); returns a models.json pointed at the proxy (key replaced by a placeholder).
 */
export async function startProxy(
  config: { providers?: Record<string, any> },
  m: RunOptions["model"],
  params: { temperature: number; top_p: number },
  { script = PROXY, timeoutMs = PROXY_START_TIMEOUT_MS } = {}, // for tests: swap in a script that never becomes ready, shorten the timeout
) {
  const provider = config.providers?.[m.provider];
  const model = (provider?.models as Record<string, any>[] | undefined)?.find((x) => x.id === m.id);
  if (!model) throw new Error(`model not found in models config: ${m.provider}/${m.id}`);
  const ref = model.apiKey ?? provider.apiKey ?? "";
  const key = ref.startsWith("$") ? process.env[ref.slice(1)] : ref || "none";
  if (!key) throw new Error(`missing environment variable ${ref.slice(1)} for provider ${m.provider}`);
  const route = { base: model.baseUrl ?? provider.baseUrl, keyEnv: "FP_T1_UPSTREAM_KEY", model: m.id, params };
  const dir = mkdtempSync(join(tmpdir(), "fp-t1p-")); // create the temp dir first: any failure after the proxy (holding the real key) starts must kill it
  const child = spawn(process.execPath, [script], {
    env: { PATH: process.env.PATH, FP_PROXY_PORT: "0", FP_PROXY_HOST: "127.0.0.1", FP_PROXY_ROUTES: JSON.stringify({ t1: route }), FP_T1_UPSTREAM_KEY: key },
    stdio: ["ignore", "ignore", "pipe"],
  });
  const exited = new Promise<void>((ok) => child.once("exit", () => ok()));
  const stop = async (sig: NodeJS.Signals) => {
    if (child.exitCode === null && child.signalCode === null) child.kill(sig);
    await exited;
    rmSync(dir, { recursive: true, force: true });
  };
  try {
    let err = "";
    let timer: NodeJS.Timeout | undefined;
    const port = await new Promise<number | undefined>((ok, fail) => {
      timer = setTimeout(() => fail(new Error(`model proxy did not start within ${timeoutMs} ms`)), timeoutMs);
      child.stderr!.on("data", (c) => {
        err += c;
        const hit = /model-proxy listening on (\d+)/.exec(err);
        if (hit) ok(Number(hit[1]));
      });
      void exited.then(() => ok(undefined));
    }).finally(() => clearTimeout(timer));
    if (port === undefined) throw new Error(`model proxy did not start: ${err.trim()}`);
    const { baseUrl: _b, apiKey: _k, ...rest } = model;
    const proxied = { ...provider, baseUrl: `http://127.0.0.1:${port}/t1`, apiKey: "key-is-only-in-the-proxy", models: [rest] };
    writeFileSync(join(dir, "models.json"), JSON.stringify({ providers: { [m.provider]: proxied } }));
    return { modelsPath: join(dir, "models.json"), stop: () => stop("SIGTERM") };
  } catch (e) {
    await stop("SIGKILL");
    throw e;
  }
}

/**
 * Temporary git copy of the sample .py/.md files, committed to main; fixed identity and time, so the same content yields the same base commit. files comes from git ls-files in the copy.
 * The runner's working directory workDir holds plain files exported from the index: search searches hidden files, so the working directory contains no .git (search also excludes .git separately).
 */
export function makeRepo(sampleDir: string, dir: string, workDir: string): { files: string[]; baseCommit: string } {
  mkdirSync(dir);
  const files = sampleFiles(sampleDir);
  for (const f of files) copyFileSync(join(sampleDir, f), join(dir, f));
  const when = "2026-01-01T00:00:00Z";
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_"))), // Inherited GIT_DIR etc. would point at another repository
    GIT_AUTHOR_NAME: "t1", GIT_AUTHOR_EMAIL: "t1@localhost", GIT_AUTHOR_DATE: when,
    GIT_COMMITTER_NAME: "t1", GIT_COMMITTER_EMAIL: "t1@localhost", GIT_COMMITTER_DATE: when,
  };
  const git = (...args: string[]) => execFileSync("git", ["-c", "commit.gpgsign=false", ...args], { cwd: dir, env, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("add", "--", ...files);
  git("commit", "-q", "--no-verify", "-m", "sample");
  git("checkout-index", "-a", `--prefix=${workDir}/`);
  return { files: git("ls-files", "-z").split("\0").filter(Boolean), baseCommit: git("rev-parse", "HEAD").trim() };
}

/** Rules come only from AGENTS.md on the base repo's main ref, not from the worktree */
export const readRules = (dir: string): Promise<ContextFile[]> =>
  readGitContextFiles([{ repo: "sample", repoDir: dir, baseRef: "refs/heads/main", paths: ["AGENTS.md"] }]);

const UNICODE_SPACES = /[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g;
/** Mirrors pi 1.5.1 read/grep path resolution (utils/paths.js resolvePath): normalize whitespace, strip a leading @, expand ~, convert file:// to a path, then resolve relative to cwd.
 * This project's read/search do not strip @ and reject ~ and file: (tools.md 1.3), so this is not exactly the same; it cannot escape: @x is allowed after checking x, and the tool then looks for the literal @x inside the copy */
export function piResolve(input: string, cwd: string): string {
  let s = input.replace(UNICODE_SPACES, " ");
  if (s.startsWith("@")) s = s.slice(1);
  if (s === "~") s = homedir();
  else if (s.startsWith("~/")) s = join(homedir(), s.slice(2));
  if (/^file:\/\//.test(s)) s = fileURLToPath(s);
  return resolve(cwd, s);
}

/**
 * Caller-side interception (author decision 2026-11-24): any tool outside the declared list is denied (second line of defense);
 * read's path and search's path (default ".") must, after resolving symlinks, fall inside the copy and already exist
 * (anything nonexistent is rejected). search has no glob parameter (extra parameters are rejected by core's parameter validation).
 */
export function toolDecision({ toolName, input }: Pick<ToolRequest, "toolName" | "input">, copyDir: string): Decision {
  if (!(TOOLS as readonly string[]).includes(toolName)) return { decision: "block", reason: `${toolName} is not available for this task; available tools: ${TOOL_LIST}` };
  try {
    // Deny when in doubt: if the input is not a plain object, do not rely on pi's argument validation before interception
    if (typeof input !== "object" || input === null || Array.isArray(input)) throw new Error("not an object");
    const raw = (input as { path?: unknown }).path;
    const path = toolName === "search" && raw === undefined ? "." : raw;
    if (typeof path !== "string") throw new Error("no path");
    const root = realpathSync(copyDir);
    const rel = relative(root, realpathSync(piResolve(path, root)));
    if (rel === "" || (rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel))) return { decision: "allow" };
  } catch {} // Missing or unresolvable: deny
  return { decision: "block", reason: `Only existing paths inside the repository copy are accessible; call ${TOOL_LIST} with relative paths` };
}

/**
 * Brake counter: tool.started events (including undeclared tools that pi answers with not found) and interception share one counter, deduplicated by callId;
 * whichever side arrives first counts, so the intercept decision does not depend on the event having arrived. Calls onExceeded once on exceeding the limit; returns whether this call exceeds the limit.
 */
export function createBrake(max: number, onExceeded: () => void) {
  const order = new Map<string, number>();
  let exceeded = false;
  const count = (callId: string) => {
    if (!order.has(callId)) order.set(callId, order.size + 1);
    const over = order.get(callId)! > max;
    if (over && !exceeded) {
      exceeded = true;
      onExceeded();
    }
    return over;
  };
  return { onToolStarted: count, onIntercept: count };
}

/** Environment of the runner child process (without secret variables); the grep version is probed in the same environment */
export const runnerEnv = (tmp: string): NodeJS.ProcessEnv => ({ ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !SECRET_ENV.test(k))), TMPDIR: tmp });

function buildPrompt(q: Question, files: string[]): string {
  return [
    q.question,
    "",
    "Files in the repository:",
    ...files.map((f) => `- ${f}`),
    "",
    `Available tools: ${TOOL_LIST}.`,
    STEPS,
    `Write each call site as {"path": relative path, "line": line number}, for example:`,
    EXAMPLE,
  ].join("\n");
}

export async function runQuestion(q: Question, o: RunOptions): Promise<QuestionResult> {
  const timeoutMs = o.questionTimeoutMs ?? QUESTION_TIMEOUT_MS;
  const maxToolCalls = o.maxToolCalls ?? MAX_TOOL_CALLS;
  const t0 = performance.now();
  const root = realpathSync(mkdtempSync(join(tmpdir(), "fp-t1-")));
  const r: QuestionResult = {
    id: q.id, workDir: join(root, "repo"), recordFile: join(resolve(o.recordDir), `${q.id}.jsonl`),
    answer: null, denials: [], undeclaredCalls: [], modelRequests: { count: null, aborted: null, usage: null, note: MODEL_REQUESTS_NOTE }, durationMs: 0, runner: { exitCode: null, signal: null, forced: false, stderr: "" },
  };
  const failures: string[] = [];
  const TIMEOUT = new Error(`timed out after ${timeoutMs} ms`);
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, fail) => (timer = setTimeout(() => fail(TIMEOUT), timeoutMs)));
  timeout.catch(() => {});
  const within = <T>(p: Promise<T>) => Promise.race([p, timeout]);
  let runner: RunnerProcess | undefined;
  let client: EngineClient | undefined;
  let started = false;
  const events: SequencedEvent[] = [];

  try {
    const gitDir = join(root, "git"); // The base repo is outside the working directory; out-of-bounds paths are denied by the interceptor
    const { files, baseCommit } = makeRepo(o.sampleDir ?? join(FIXTURES, "sample-repo"), gitDir, r.workDir);
    r.baseCommit = baseCommit;
    const contextFiles = await readRules(gitDir);
    for (const d of ["sessions", "tmp"]) mkdirSync(join(root, d));
    runner = spawnRunner({
      args: ["--import", "tsx", MAIN, "--port", "0", "--models", resolve(o.modelsPath), "--workdir", r.workDir, "--sessions-root", join(root, "sessions"), "--record-pi-events", r.recordFile, "--tools", RUNNER_TOOLS, "--thinking", o.thinking ?? DEFAULT_THINKING],
      cwd: ROOT,
      // The runner's scratchDir lives under TMPDIR: point it at this question's temp dir so the finally below removes it even after a force kill
      env: runnerEnv(join(root, "tmp")),
      stopTimeoutMs: o.stopTimeoutMs,
    });
    r.runner.pid = runner.pid;
    client = await within(runner.connect());
    // On exceeding the limit, cancel via the launcher (the stop timeout counts from this moment as usual). For declared tools the cancel is sent before the denial, so pi sends no more model requests (<= limit + 1);
    // undeclared tools bypass interception, so pi may already have sent the next request before the cancel arrives, which is then aborted (<= limit + 2)
    const brake = createBrake(maxToolCalls, () => {
      r.limitExceeded = `tool calls exceeded --max-tool-calls ${maxToolCalls}`;
      runner!.cancel();
    });
    client.onEvent((e) => {
      events.push(e);
      if (e.type !== "tool.started") return;
      if (!(TOOLS as readonly string[]).includes(e.toolName)) r.undeclaredCalls.push({ toolName: e.toolName, input: e.input });
      brake.onToolStarted(e.callId);
    });
    client.onIntercept(async (req) => {
      const d: Decision = brake.onIntercept(req.callId) ? { decision: "block", reason: `Tool calls for this question exceeded the limit of ${maxToolCalls}; task cancelled` } : toolDecision(req, r.workDir);
      if (d.decision !== "allow") r.denials.push({ toolName: req.toolName, input: req.input });
      return d;
    });
    await within(client.start({ sessionId: q.id, prompt: buildPrompt(q, files), model: o.model, contextFiles, interceptMode: "callback" }));
    started = true;
    const end = await within(client.waitForEnd());
    if (end.type === "run.failed") failures.push(`run.failed: ${end.reason}`);
    else if (end.type === "run.cancelled" && !r.limitExceeded) failures.push("run.cancelled");
  } catch (e) {
    failures.push(message(e));
    if (e === TIMEOUT && started) runner?.cancel();
    else runner?.terminate();
  } finally {
    clearTimeout(timer);
    if (runner) {
      const x = await runner.stop();
      r.runner = { pid: runner.pid, exitCode: x.code, signal: x.signal, forced: x.forced, stopWaitMs: x.stopWaitMs, stderr: runner.stderr() };
    }
    await client?.close().catch(() => {});
    rmSync(root, { recursive: true, force: true });
  }

  const startedEvent = events.find((e) => e.type === "run.started");
  if (startedEvent?.type === "run.started") ({ engine: r.engine, contextFiles: r.contextFiles } = startedEvent.snapshot);
  r.terminal = events.find((e) => ["run.settled", "run.failed", "run.cancelled"].includes(e.type))?.type;
  const last = events.findLast((e) => e.type === "message.completed");
  r.answer = last?.type === "message.completed" ? last.text : null;
  if (r.runner.forced) failures.push(`runner force-killed after ${o.stopTimeoutMs ?? STOP_TIMEOUT_MS} ms stop timeout`);
  else if (r.runner.exitCode !== 0) failures.push(`runner exited with code ${r.runner.exitCode} (signal ${r.runner.signal})`);
  if (failures.length) r.serviceFailure = failures.join("; ");
  else if (r.terminal === "run.settled" && !r.limitExceeded) r.grade = gradeAnswer(r.answer ?? "", q.answers);
  r.durationMs = Math.round(performance.now() - t0);
  return r;
}

export async function runAll(o: RunOptions): Promise<Report> {
  const qs = JSON.parse(readFileSync(join(FIXTURES, "sample-repo-questions.json"), "utf8"));
  const questions: Question[] = qs.questions;
  mkdirSync(o.recordDir, { recursive: true });
  const startedAt = new Date().toISOString();
  const config = readFileSync(o.modelsPath);
  const entry = modelEntry(JSON.parse(config.toString()), o.model);
  const { temperature, top_p } = parseYaml(readFileSync(join(ROOT, SAMPLING_CONFIG), "utf8")).sampling;
  const git = (...args: string[]) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" });
  const report: Report = {
    model: o.model,
    modelsConfigSha256: sha(config),
    conditions: {
      startedAt,
      source: { commit: git("rev-parse", "HEAD").trim(), dirty: git("status", "--porcelain") !== "" },
      modelEntry: entry,
      // checked by the integration test against the request body received upstream (fake server)
      sampling: {
        temperature,
        top_p,
        maxTokens: entry.model?.maxTokens ?? null,
        source: SAMPLING_CONFIG,
        note: "temperature and top_p are overridden into every request by the model proxy before the runner (eval/runtime/model-proxy.mjs), same as the control group (ADR 020 items 4 and 11, ADR 022 item 5); the runner does not read the model entry's samplingParams; maxTokens is the limit sent from the model entry, clamped to the remaining context; the field name max_tokens/max_completion_tokens is determined by compat",
      },
      maxToolCalls: o.maxToolCalls ?? MAX_TOOL_CALLS,
      questionTimeoutMs: o.questionTimeoutMs ?? QUESTION_TIMEOUT_MS,
      tools: TOOLS,
      thinking: o.thinking ?? DEFAULT_THINKING,
      grep: spawnSync("grep", ["--version"], { encoding: "utf8", env: runnerEnv(tmpdir()) }).stdout?.split("\n")[0] || null,
    },
    versions: {
      sampleRepoHash: sampleHash(o.sampleDir ?? join(FIXTURES, "sample-repo")),
      questionsHash: sha(JSON.stringify(questions)),
      recorded: { sampleRepoHash: qs.sampleRepoHash, questionsHash: qs.questionsHash },
      sources: sourceHashes(),
    },
    questions: [],
    summary: { allCorrect: false, passed: [], formatErrors: [], contentErrors: [], serviceFailures: [], limitExceeded: [] },
  };
  const s = report.summary;
  const proxy = await startProxy(JSON.parse(config.toString()), o.model, { temperature, top_p });
  try {
    for (const q of questions) {
      const r = await runQuestion(q, { ...o, modelsPath: proxy.modelsPath });
      report.questions.push(r);
      if (r.serviceFailure) s.serviceFailures.push({ id: r.id, reason: r.serviceFailure });
      else if (r.limitExceeded) s.limitExceeded.push({ id: r.id, reason: r.limitExceeded });
      else if (r.grade?.error) s.formatErrors.push({ id: r.id, reason: r.grade.error });
      else if (r.grade?.passed) s.passed.push(r.id);
      else s.contentErrors.push({ id: r.id, missing: r.grade!.missing, extra: r.grade!.extra });
    }
  } finally {
    await proxy.stop();
  }
  s.allCorrect = s.passed.length === questions.length;
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let v: Record<string, string | undefined>;
  try {
    ({ values: v } = parseArgs({ options: Object.fromEntries(["models", "model", "record-dir", "output", "max-tool-calls", "thinking"].map((k) => [k, { type: "string" as const }])) }));
  } catch (e) {
    process.stderr.write(`t1-real-run: ${message(e)}\n`);
    process.exit(2);
  }
  const missing = ["models", "model", "record-dir", "output"].filter((k) => !v[k]);
  const slash = v.model?.indexOf("/") ?? -1;
  if (missing.length || slash <= 0 || slash === v.model!.length - 1) {
    process.stderr.write(`t1-real-run: required --models --model <provider/id> --record-dir --output${missing.length ? `; missing ${missing.join(", ")}` : ""}\n`);
    process.exit(2);
  }
  const max = v["max-tool-calls"] ?? String(MAX_TOOL_CALLS);
  if (!/^[1-9]\d*$/.test(max)) {
    process.stderr.write(`t1-real-run: --max-tool-calls must be a positive integer, got ${max}\n`);
    process.exit(2);
  }
  let report: Report;
  try {
    report = await runAll({ modelsPath: v.models!, model: { provider: v.model!.slice(0, slash), id: v.model!.slice(slash + 1) }, recordDir: v["record-dir"]!, maxToolCalls: Number(max), thinking: v.thinking });
    writeFileSync(v.output!, JSON.stringify(report, null, 2) + "\n");
  } catch (e) {
    // Error before running questions or while writing the report: distinct from wrong answers (1) and bad arguments (2)
    process.stderr.write(`t1-real-run: ${message(e)}\n`);
    process.exit(3);
  }
  process.stdout.write(JSON.stringify(report.summary) + "\n");
  process.exit(report.summary.allCorrect ? 0 : 1);
}
