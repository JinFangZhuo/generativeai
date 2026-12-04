import { parseArgs } from "node:util";
import { PI_BUILTIN_TOOLS, PI_THINKING_LEVELS, type ThinkingLevel } from "./pi-session.js";
import { startRunnerServer } from "./runner-server.js";

// engine.md external programs and offline mode: when tools like rg are missing, pi must not download them (it would write to ~/.pi/agent/bin)
process.env.PI_OFFLINE = "1";

// stdout carries only one line for the launcher: RUNNER_LISTENING <port>; all other diagnostics go to stderr
function fail(message: string, code = 2): never {
  process.stderr.write(`runner: ${message}\n`);
  process.exit(code);
}

let values: Record<string, string | undefined>;
try {
  ({ values } = parseArgs({
    options: Object.fromEntries(
      ["port", "models", "workdir", "sessions-root", "intercept-timeout-ms", "confirm-timeout-ms", "idle-timeout-ms", "record-pi-events", "tools", "thinking"].map((k) => [k, { type: "string" as const }]),
    ),
  }));
} catch (e) {
  fail((e as Error).message);
}

const required = (name: string) => values[name] ?? fail(`--${name} is required`);
const int = (name: string) => {
  const v = values[name];
  if (v === undefined) return undefined;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 ? n : fail(`--${name} must be a non-negative integer`);
};

// Accept only exact built-in tool names: wildcards, +/- and mcp__ change pi's selection semantics, and unknown names are silently ignored by pi
const tools = values.tools?.split(",");
if (tools?.some((t) => !PI_BUILTIN_TOOLS.includes(t))) fail(`--tools must be a comma-separated list of pi built-in tools (${PI_BUILTIN_TOOLS.join(", ")}), got ${JSON.stringify(values.tools)}`);

const thinking = values.thinking as ThinkingLevel | undefined;
if (thinking !== undefined && !PI_THINKING_LEVELS.includes(thinking)) fail(`--thinking must be one of ${PI_THINKING_LEVELS.join(", ")}, got ${JSON.stringify(thinking)}`);

const opts = {
  port: int("port") ?? 0,
  modelsPath: required("models"),
  workDir: required("workdir"),
  sessionsRoot: required("sessions-root"),
  tools,
  thinkingLevel: thinking,
  interceptTimeoutMs: int("intercept-timeout-ms"),
  confirmTimeoutMs: int("confirm-timeout-ms"),
  idleTimeoutMs: int("idle-timeout-ms"),
  recordPiEventsPath: values["record-pi-events"],
};

const server = await startRunnerServer(opts).catch((e: Error) => fail(`failed to listen: ${e.message}`, 1));
process.stdout.write(`RUNNER_LISTENING ${server.port}\n`);
for (const sig of ["SIGTERM", "SIGINT"] as const) process.once(sig, () => void server.close());
// The exit code reflects only the cleanup result; exit directly instead of waiting for the event loop to drain a prompt pi may still have pending
process.exit((await server.done).ok ? 0 : 1);
