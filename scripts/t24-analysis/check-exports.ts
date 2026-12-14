// Runtime check of the pi-coding-agent package root exports (only looks at typeof / function parameter counts; calls no model)
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
const pi: any = await import(pathToFileURL(join(realpathSync("node_modules/@earendil-works/pi-coding-agent"), "dist/index.js")).href);
const names = ["createReadTool", "createEditTool", "createWriteTool", "createBashTool", "createGrepTool", "createFindTool", "createLsTool",
  "createReadToolDefinition", "createEditToolDefinition", "createWriteToolDefinition", "createBashToolDefinition", "createGrepToolDefinition",
  "createCodingTools", "createReadOnlyTools", "createAllTools", "createLocalBashOperations", "truncateHead", "truncateTail", "truncateLine",
  "DEFAULT_MAX_LINES", "DEFAULT_MAX_BYTES", "withFileMutationQueue",
  "compact", "prepareCompaction", "shouldCompact", "findCutPoint", "generateSummary", "estimateTokens", "calculateContextTokens", "DEFAULT_COMPACTION_SETTINGS", "serializeConversation"];
for (const n of names) {
  const v = pi[n];
  console.log(n.padEnd(28), v === undefined ? "NOT EXPORTED" : typeof v === "function" ? `function/${v.length}` : JSON.stringify(v));
}
const t = pi.createReadTool("/tmp");
console.log("createReadTool(...) keys:", Object.keys(t).join(","));
