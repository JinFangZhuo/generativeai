// Offline stats over raw pi events recorded by the runner (--record-pi-events): per-question model request count, aborts, errors, stop reasons and usage.
// Usage: pnpm tsx scripts/t1-usage.ts --record-dir <dir> [--context-window <n>] [--output <json>]; reads files only, no keys, no network, no message text in the output.
// Definition: one model request = one role=assistant message_end (pi-agent-core emits it on stream end, error and abort).
// message_update is a delta of the same message and turn_end/agent_end carry copies of it, so none are counted; on retry the failed attempt has its own message_end (stopReason error), and each counts once.
// Stop reason is pi's stopReason (stop/toolUse/length/error/aborted); length means truncated at the output limit; lastStopReason is the stop reason of the question's last request.
// Context overflow (10C, based on Ollama 0.40.15 measurements, see implementation notes Task 10C) lists request numbers per question (1-based). Prompt total = input + cacheRead + cacheWrite:
// - exceededError: stopReason error and errorMessage contains "exceeds the available context size" (explicit HTTP 400); its own category, not counted in errored;
// - promptDecrease (main criterion): prompt total within a question is lower than the previous request with usage. Context only grows, so a drop means the server silently discarded earlier messages.
//   Failed/aborted requests, missing usage and all-zero usage (not reported by the server) are excluded from comparison; the chain restarts after compaction_end;
// - cacheReadDrop (supporting): cacheRead < previous prompt total - 16, i.e. the prefix cache chain broke; skipped when the file never has cacheRead (server does not report cache).
//   Relies on services that cache prefixes per token; block-based caching or a cleared cache (e.g. model reload) gives false positives, so adjust the tolerance per service;
// - outputOverWindow: prompt total + output exceeds --context-window (Ollama silent context shift);
// - possibleOverflowUnverified: aborted or usage-missing requests whose estimate of previous prompt total + previous output + appended tool result chars / 3 exceeds the window.
//   Only a possible overflow that cannot be verified: neither a confirmed overflow nor a wrong answer; "3 chars ~ 1 token" is biased toward English and code and underestimates CJK text.
// The last two are null when --context-window is not given, meaning not checked.
// Blind spot: a silent drop may be masked by newly appended tool results so the prompt total does not fall (the real silent drop in 10C pre-check (b) did not trigger the main criterion), so read both criteria together;
// clean stats do not mean no overflow. The real fix is in T3: estimate length before sending and stop proactively near the window.
// shortcut: requests without a message_end (e.g. process killed) cannot be counted; the protocol already has model.request.finished (T2-3), switch to it once the eval framework uses it.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

export type Usage = { input: number; output: number; cacheRead: number; cacheWrite: number; reasoning: number; total: number };
export type Overflow = {
  exceededError: number[]; promptDecrease: number[]; cacheReadDrop: number[];
  outputOverWindow: number[] | null; possibleOverflowUnverified: number[] | null;
};
export type FileStats = {
  id: string; requests: number; aborted: number; errored: number; usageMissing: number; usage: Usage;
  stopReasons: Record<string, number>; lastStopReason: string | null; overflow: Overflow;
};

const zero = (): Usage => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, total: 0 });
const KEYS = ["input", "output", "cacheRead", "cacheWrite", "reasoning"] as const;
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const EXCEEDED = /exceeds the available context size/i;
const CACHE_TOLERANCE = 16;

export function countFile(id: string, text: string, contextWindow?: number): FileStats {
  const o: Overflow = {
    exceededError: [], promptDecrease: [], cacheReadDrop: [],
    outputOverWindow: contextWindow ? [] : null, possibleOverflowUnverified: contextWindow ? [] : null,
  };
  const s: FileStats = { id, requests: 0, aborted: 0, errored: 0, usageMissing: 0, usage: zero(), stopReasons: {}, lastStopReason: null, overflow: o };
  let prev: { prompt: number; output: number } | null = null;
  let charsSince = 0; // Tool result chars appended since the last request with usage
  let anyCache = false;
  text.split("\n").forEach((line, i) => {
    if (!line.trim()) return;
    let e: any;
    try {
      e = JSON.parse(line);
    } catch {
      throw new Error(`${id}: line ${i + 1}: not valid JSON`);
    }
    if (typeof e !== "object" || e === null) throw new Error(`${id}: line ${i + 1}: not a JSON object`);
    if (e.type === "compaction_end") prev = null;
    if (e.type === "message_end" && e.message?.role === "toolResult" && Array.isArray(e.message.content))
      for (const c of e.message.content) if (typeof c?.text === "string") charsSince += c.text.length;
    if (e.type !== "message_end" || e.message?.role !== "assistant") return;
    s.requests++;
    const reason = typeof e.message.stopReason === "string" ? e.message.stopReason : "missing";
    s.stopReasons[reason] = (s.stopReasons[reason] ?? 0) + 1;
    s.lastStopReason = reason;
    if (e.message.stopReason === "aborted") s.aborted++;
    if (e.message.stopReason === "error") {
      if (EXCEEDED.test(String(e.message.errorMessage ?? ""))) o.exceededError.push(s.requests);
      else s.errored++;
    }
    const u = e.message.usage;
    const hasUsage = typeof u === "object" && u !== null;
    const estimate = () => {
      if (contextWindow && prev && prev.prompt + prev.output + charsSince / 3 > contextWindow) o.possibleOverflowUnverified!.push(s.requests);
    };
    if (!hasUsage) {
      s.usageMissing++;
      return estimate();
    }
    for (const k of KEYS) s.usage[k] += num(u[k]);
    s.usage.total += num(u.totalTokens);
    if (reason === "aborted") return estimate(); // Usage of an aborted request is zero or incomplete
    if (reason === "error") return; // Failed requests have zero usage and are excluded from overflow criteria
    const prompt = num(u.input) + num(u.cacheRead) + num(u.cacheWrite);
    if (prompt + num(u.output) === 0) return; // Server did not report usage: not a decrease; the chain continues from the previous one
    if (num(u.cacheRead) > 0) anyCache = true;
    if (prev && prompt < prev.prompt) o.promptDecrease.push(s.requests);
    if (prev && num(u.cacheRead) < prev.prompt - CACHE_TOLERANCE) o.cacheReadDrop.push(s.requests);
    if (contextWindow && prompt + num(u.output) > contextWindow) o.outputOverWindow!.push(s.requests);
    prev = { prompt, output: num(u.output) };
    charsSince = 0;
  });
  if (!anyCache) o.cacheReadDrop = [];
  return s;
}

export function summarizeDir(dir: string, contextWindow?: number) {
  const names = readdirSync(dir).filter((f) => f.endsWith(".jsonl")).sort();
  if (!names.length) throw new Error(`no .jsonl files in ${dir}`);
  const files = names.map((f) => countFile(f.slice(0, -".jsonl".length), readFileSync(join(dir, f), "utf8"), contextWindow));
  const windowed = contextWindow ? 0 : (null as number | null);
  const overflow = { exceededError: 0, promptDecrease: 0, cacheReadDrop: 0, outputOverWindow: windowed, possibleOverflowUnverified: windowed };
  const total = { requests: 0, aborted: 0, errored: 0, usageMissing: 0, usage: zero(), stopReasons: {} as Record<string, number>, overflow };
  for (const f of files) {
    for (const k of ["requests", "aborted", "errored", "usageMissing"] as const) total[k] += f[k];
    for (const k of Object.keys(total.usage) as (keyof Usage)[]) total.usage[k] += f.usage[k];
    for (const [r, n] of Object.entries(f.stopReasons)) total.stopReasons[r] = (total.stopReasons[r] ?? 0) + n;
    for (const k of ["exceededError", "promptDecrease", "cacheReadDrop"] as const) overflow[k] += f.overflow[k].length;
    if (overflow.outputOverWindow !== null) overflow.outputOverWindow += f.overflow.outputOverWindow!.length;
    if (overflow.possibleOverflowUnverified !== null) overflow.possibleOverflowUnverified += f.overflow.possibleOverflowUnverified!.length;
  }
  return { contextWindow: contextWindow ?? null, ...(!contextWindow && { note: "--context-window not given; output crossing the window and possible overflow of aborted requests were not checked (outputOverWindow and possibleOverflowUnverified are null)" }), files, total };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { values: v } = parseArgs({ options: { "record-dir": { type: "string" }, "context-window": { type: "string" }, output: { type: "string" } } });
    if (!v["record-dir"]) throw new Error("required --record-dir <dir> [--context-window <n>] [--output <json>]");
    const cw = v["context-window"];
    if (cw !== undefined && !/^[1-9]\d*$/.test(cw)) throw new Error(`--context-window must be a positive integer, got ${cw}`);
    const json = JSON.stringify(summarizeDir(v["record-dir"], cw === undefined ? undefined : Number(cw)), null, 2) + "\n";
    if (v.output) writeFileSync(v.output, json);
    else process.stdout.write(json);
  } catch (e) {
    process.stderr.write(`t1-usage: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exit(2);
  }
}
