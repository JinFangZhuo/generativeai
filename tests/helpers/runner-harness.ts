import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, vi } from "vitest";
import { killGroup, spawnRunner, type EngineClient } from "../../packages/engine-client/src/index.js";
import type { ClientMessage, ProtocolError, SequencedEvent, StartTask } from "../../packages/engine-protocol/src/index.js";
import { fakeModelsJson, startFakeOpenAIServer, type ScriptedTurn } from "./fake-openai-server.js";

const MAIN = join(import.meta.dirname, "../../packages/engine-runner/src/main.ts");

/**
 * Real runner child process (spawnRunner) + fake server + EngineClient; when the test ends, force-kills the runner group, closes the connection and server, and deletes the temp directory.
 * setup runs before the runner starts (it can prepare the work directory); its return value is merged into the runner's environment variables.
 */
export async function launchRunner(turns: ScriptedTurn[], setup?: (p: (...s: string[]) => string) => NodeJS.ProcessEnv | void) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "fp-rh-")));
  const p = (...s: string[]) => join(root, ...s);
  for (const d of ["model", "work", "sessions"]) mkdirSync(p(d));
  const env = setup?.(p);
  const s = await startFakeOpenAIServer(turns);
  writeFileSync(p("model/models.json"), JSON.stringify(fakeModelsJson(s.baseUrl)));
  const runner = spawnRunner({
    args: ["--import", "tsx", MAIN, "--port", "0", "--models", p("model/models.json"), "--workdir", p("work"), "--sessions-root", p("sessions"), "--idle-timeout-ms", "10000"],
    env: { ...process.env, ...env },
  });
  let client: EngineClient | undefined;
  onTestFinished(async () => {
    try {
      if (runner.pid !== undefined) killGroup(runner.pid);
      await runner.exit;
      await client?.close();
      await s.close();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  client = await runner.connect();
  const events: SequencedEvent[] = [];
  const errors: ProtocolError[] = [];
  client.onEvent((e) => events.push(e));
  client.onError((e) => errors.push(e));
  return { p, s, client, events, errors };
}

let barriers = 0;
/**
 * Messages on one connection are handled in order: send a non-matching confirm_response and wait for its stale_response, and any message sent before it (e.g. steer) has already been handled by the runner.
 * EngineClient has no public method for sending arbitrary messages, so this borrows its private send (which also does schema validation before sending).
 */
export async function barrier(client: EngineClient, errors: ProtocolError[]) {
  const requestId = `barrier-${++barriers}`;
  (client as unknown as { send(m: ClientMessage): void }).send({ type: "confirm_response", requestId, confirmId: "no-such-confirm", approved: true, by: "test" });
  await vi.waitFor(() => expect(errors.some((e) => e.requestId === requestId && e.code === "stale_response")).toBe(true), { timeout: 8000, interval: 5 });
}

export const task = (o: Partial<StartTask> = {}): Omit<StartTask, "type" | "requestId"> => ({
  sessionId: "s1", prompt: "go", model: { provider: "fake", id: "fake-model" }, contextFiles: [], interceptMode: "callback", ...o,
});

type Body = { messages: { role: string; content: unknown; tool_call_id?: string }[] };
const text = (c: unknown) => (typeof c === "string" ? c : Array.isArray(c) ? c.map((x) => (x as { text?: string }).text ?? "").join("") : "");
/** The user message texts in one request, in order */
export const userTexts = (req: unknown) => (req as Body).messages.filter((m) => m.role === "user").map((m) => text(m.content));
export const messages = (req: unknown) => (req as Body).messages;
