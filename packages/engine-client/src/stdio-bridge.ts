import { createInterface } from "node:readline";
import WebSocket from "ws";
import { spawnRunner } from "./runner-launcher.js";

// Usage: node stdio-bridge.js --runner <runner main.js> -- <runner args...> (engine.md transport: stdio bridge).
// Relay only: one stdin line <-> one text frame, no validation or rewriting; stdout carries only protocol lines.
const argv = process.argv.slice(2);
const sep = argv.indexOf("--");
const runnerMain = argv[argv.indexOf("--runner") + 1];
if (argv[0] !== "--runner" || !runnerMain || sep < 0) {
  console.error("usage: stdio-bridge --runner <runner main.js> -- <runner args...>");
  process.exit(2);
}

const runner = spawnRunner({ args: [runnerMain, ...argv.slice(sep + 1)] });

/** Wait for stdout to flush before exiting so the last lines are not lost */
const quit = (code: number) => process.stdout.write("", () => process.exit(code));

/** Stop the runner and exit according to its result; 137 if the runner was killed by a signal or force-killed at the stop deadline. Runs only once; the first caller decides the exit code */
let finishing = false;
async function finish(forcedCode?: number): Promise<void> {
  if (finishing) return;
  finishing = true;
  const e = await runner.stop();
  process.stderr.write(runner.stderr());
  quit(forcedCode ?? (e.forced || e.signal ? 137 : (e.code ?? 1)));
}

let port: number;
try {
  port = await runner.listening;
} catch {
  const e = await runner.exit;
  process.stderr.write(runner.stderr());
  quit(e.code ?? 1);
  await new Promise(() => {});
}

const ws = new WebSocket(`ws://127.0.0.1:${port!}`);
ws.on("error", (e) => process.stderr.write(`stdio-bridge: ${e.message}\n`));
ws.on("message", (data) => {
  const line = data.toString();
  if (line.includes("\n")) {
    process.stderr.write("stdio-bridge: received a frame containing a newline\n");
    void finish(2); // Runs before the close caused by terminate, guaranteeing exit code 2
    ws.terminate();
    return;
  }
  process.stdout.write(line + "\n");
});
ws.on("close", () => void finish());
ws.on("open", () => {
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", (l) => ws.readyState === WebSocket.OPEN && ws.send(l));
  rl.on("close", () => ws.close()); // stdin EOF: the runner treats it as a disconnect, cancels and exits
});
