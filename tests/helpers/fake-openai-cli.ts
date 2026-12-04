// CLI wrapper for the fake model server, used by the Python eval tests (and by the runner inside containers).
// Usage: node --import tsx tests/helpers/fake-openai-cli.ts <turns.json> [--host 0.0.0.0] [--requests-out <file>]
// stdout prints only one line, FAKE_LISTENING <baseUrl>; on SIGTERM/SIGINT it writes the received request bodies (JSON array) to --requests-out, closes, and exits.
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { startFakeOpenAIServer, type ScriptedTurn } from "./fake-openai-server.js";

const { values, positionals } = parseArgs({ options: { host: { type: "string" }, "requests-out": { type: "string" } }, allowPositionals: true });
if (positionals.length !== 1) {
  console.error("usage: fake-openai-cli <turns.json> [--host 0.0.0.0] [--requests-out <file>]");
  process.exit(2);
}
const turns = JSON.parse(readFileSync(positionals[0]!, "utf8")) as ScriptedTurn[];
const server = await startFakeOpenAIServer(turns, values.host);
process.stdout.write(`FAKE_LISTENING ${server.baseUrl}\n`);
for (const sig of ["SIGTERM", "SIGINT"] as const) process.once(sig, () => {
  if (values["requests-out"]) writeFileSync(values["requests-out"], JSON.stringify(server.requests));
  void server.close().then(() => process.exit(0));
});
