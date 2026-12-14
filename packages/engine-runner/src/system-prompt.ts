import type { ContextFile } from "@forgepilot/engine-protocol";
import type { ToolRoots } from "./tools/roots.js";

/** #16: self-written short prompt (verbatim); the T28 report lists it as a difference from pi's default prompt */
export function buildSystemPrompt(roots: ToolRoots, contextFiles: ContextFile[]): string {
  let s = `You are a coding agent working in the repository at ${roots.write}.
Use the tools to inspect and change files; run commands with bash. Read before you edit.
When the task is done, reply with a short summary of what you changed.`;
  const readOnly = roots.read.filter((r) => r !== roots.write);
  if (readOnly.length) s += `\nRead-only repositories: ${readOnly.join(", ")}`; // 019 multi-repository
  for (const f of contextFiles) s += `\n\n<context-file repo="${f.repo}" path="${f.path}" commit="${f.sourceCommit}">\n${f.content}\n</context-file>`;
  return s;
}
