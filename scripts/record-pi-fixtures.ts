// Records raw event samples through the real CoreEngine (pi-agent-core 1.5.1 + this project's retry layer and bash) + the Task 2A fake server; rules in tests/fixtures/core-events/README.md
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { CoreEngine } from "../packages/engine-runner/src/core-engine.js";
import { createInterceptCoordinator } from "../packages/engine-runner/src/intercept-coordinator.js";
import { RETRY_POLICY } from "../packages/engine-runner/src/model-request-retry.js";
import { fakeModelsJson, startFakeOpenAIServer, type ScriptedTurn } from "../tests/helpers/fake-openai-server.js";

export type Scenario = "text" | "tool" | "retry" | "retry-drop";

const SCENARIOS: Record<Scenario, { prompt: string; turns: ScriptedTurn[] }> = {
  text: { prompt: "say hello", turns: [{ kind: "text", chunks: ["Hello", ", ", "world"] }] },
  tool: {
    prompt: "read hello.txt",
    turns: [
      { kind: "toolCall", name: "bash", args: { command: "cat hello.txt" }, id: "call_fixture_1" },
      { kind: "text", chunks: ["The file ", "says hello."] },
    ],
  },
  retry: {
    prompt: "say hello",
    turns: [
      { kind: "error", status: 500, body: { error: { message: "scripted internal server error" } } },
      { kind: "text", chunks: ["recov", "ered"] },
    ],
  },
  "retry-drop": {
    prompt: "say hello",
    turns: [
      { kind: "drop", chunks: ["par", "tial-"] },
      { kind: "text", chunks: ["recov", "ered"] },
    ],
  },
};

export async function recordPiFixture(scenario: Scenario, output: string): Promise<void> {
  const { prompt, turns } = SCENARIOS[scenario];
  const server = await startFakeOpenAIServer(turns);
  const root = mkdtempSync(join(tmpdir(), "fp-rec-"));
  const savedRetry = { ...RETRY_POLICY };
  Object.assign(RETRY_POLICY, { maxRetries: 2, baseDelayMs: 20 }); // same count and backoff as the fast config in 0B.2
  try {
    const cwd = join(root, "work");
    mkdirSync(cwd);
    writeFileSync(join(cwd, "hello.txt"), "hello from fixture\n");
    const modelsPath = join(root, "models.json");
    writeFileSync(modelsPath, JSON.stringify(fakeModelsJson(server.baseUrl)));
    const rawPath = join(root, "raw.jsonl");

    // all interceptions are allowed; recording goes through the engine's own --record-pi-events path (serialized on receipt)
    const coordinator: ReturnType<typeof createInterceptCoordinator> = createInterceptCoordinator({
      send: (m) => queueMicrotask(() => m.type === "intercept_request" && coordinator.respond({ type: "intercept_decision", requestId: "d", callId: m.callId, decision: "allow" })),
      interceptTimeoutMs: 5000,
      confirmTimeoutMs: 5000,
    });
    let terminal = "";
    const engine = new CoreEngine({
      modelsPath, workDir: cwd, sessionsRoot: join(root, "sessions"), coordinator, recordPiEventsPath: rawPath,
      emit: (e) => { if (e.type.startsWith("run.") && e.type !== "run.started") terminal = e.type; },
    });
    await engine.run({ type: "start_task", requestId: "r", sessionId: "s", prompt, model: { provider: "fake", id: "fake-model" }, contextFiles: [], interceptMode: "callback" });

    if (terminal !== "run.settled") throw new Error(`expected run.settled, got ${terminal}`);
    if (server.errors.length) throw new Error(`fake server errors: ${server.errors.join("; ")}`);
    if (server.requests.length !== turns.length) throw new Error(`expected ${turns.length} requests, got ${server.requests.length}`);
    const stable = (k: string, v: unknown) => (k === "timestamp" || k === "durationMs") && typeof v === "number" ? 0 : v;
    const body = readFileSync(rawPath, "utf8").trimEnd().split("\n").map((l) => redact(JSON.stringify(JSON.parse(l), stable), root)).join("\n") + "\n";
    for (const leak of [root, tmpdir(), homedir()]) if (body.includes(leak)) throw new Error(`redaction missed: ${leak}`);
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, body);
  } finally {
    Object.assign(RETRY_POLICY, savedRetry);
    await server.close();
    rmSync(root, { recursive: true, force: true });
  }
}

/** Replace machine-specific paths with stable placeholders; longer ones first so the home dir rule does not truncate them. */
function redact(line: string, root: string): string {
  const rules: Array<[string, string]> = [
    [realpathSync(root), "<tmp>"],
    [root, "<tmp>"],
    [homedir(), "<home>"],
  ];
  for (const [from, to] of rules) line = line.replaceAll(from, to);
  return line;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { scenario: { type: "string" }, output: { type: "string" } } });
  if (!values.scenario || !(values.scenario in SCENARIOS) || !values.output) {
    console.error(`usage: pnpm tsx scripts/record-pi-fixtures.ts --scenario <${Object.keys(SCENARIOS).join("|")}> --output <path>`);
    process.exit(2);
  }
  await recordPiFixture(values.scenario as Scenario, values.output);
  console.log(`recorded ${values.scenario} -> ${values.output}`);
}
