import type { AgentTool } from "@earendil-works/pi-agent-core";
import { ToolError, toolResult } from "./result.js";
import { hardLinkWarning, pathHelp, readReal, resolveInRoots, type ToolRoots } from "./roots.js";

// Same as pi (none of the 25 reads in the existing T2 trajectories reached it, so kept; 021 decision 3)
const MAX_LINES = 2000;
export const MAX_BYTES = 50 * 1024;
const MAX_LINE_CHARS = 2000;

type Params = { path: string; offset?: number; limit?: number };

/** tools.md 1.4 */
export function createReadTool(roots: ToolRoots): AgentTool<object, Record<string, unknown>> {
  return {
    name: "read",
    label: "read",
    description: `Read a text file. Output lines are numbered like cat -n. Shows at most ${MAX_LINES} lines or 50KB starting at offset (1-based); lines longer than ${MAX_LINE_CHARS} characters are cut. A first line starting with [partial] says what was left out and how to continue. ${pathHelp(roots)}`,
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "File to read." },
        offset: { type: "integer", minimum: 1, description: "First line to show (1-based, default 1)." },
        limit: { type: "integer", minimum: 1, description: "Maximum number of lines to show." },
      },
      required: ["path"],
      additionalProperties: false,
    },
    replay: "safe",
    execute: async (_id, params) => read(roots, params as Params), // core has already validated against parameters
  };
}

function read(roots: ToolRoots, { path, offset = 1, limit }: Params) {
  const { data, nlink } = readReal(resolveInRoots(roots, path, "read"), path);
  if (data.subarray(0, 8000).includes(0)) throw new ToolError(`${path} is a binary file; not shown`);
  const warn = nlink > 1 ? [hardLinkWarning(path, nlink, false)] : [];
  const s = data.toString("utf8");
  if (!s) return toolResult("complete", [...warn, "(empty file)"].join("\n"));
  const lines = s.split("\n");
  if (s.endsWith("\n")) lines.pop(); // a trailing newline does not count as an extra line (unlike pi)
  const total = lines.length;
  if (offset > total) throw new ToolError(`offset ${offset} is beyond end of file (${total} lines)`);
  const want = limit === undefined ? total : Math.min(total, offset - 1 + limit); // last requested line
  const out: string[] = [];
  let bytes = 0;
  let cut = 0;
  let byBytes = false;
  for (let i = offset - 1; i < want && out.length < MAX_LINES; i++) {
    const long = lines[i]!.length > MAX_LINE_CHARS;
    const line = long ? lines[i]!.slice(0, MAX_LINE_CHARS) : lines[i]!;
    const b = Buffer.byteLength(line) + (out.length ? 1 : 0); // counted like pi: raw bytes plus the newlines between lines
    if (bytes + b > MAX_BYTES) {
      byBytes = true;
      break;
    }
    bytes += b;
    if (long) cut++;
    out.push(`${String(i + 1).padStart(6)}\t${line}${long ? ` [line cut: ${lines[i]!.length} chars]` : ""}`);
  }
  const end = offset - 1 + out.length;
  const notes: string[] = [];
  if (end < want) notes.push(`showing lines ${offset}-${end} of ${total}${byBytes ? " (50KB limit)" : ""}; continue with offset=${end + 1}`);
  if (cut) notes.push(`${cut} lines longer than ${MAX_LINE_CHARS} chars were cut`);
  const head = notes.length ? [`[partial] ${notes.join("; ")}`, ...warn] : warn; // [partial] is always on the first line (tools.md 1.1)
  if (end === want && want < total) out.push(`[${total - end} more lines; continue with offset=${end + 1}]`); // the limit given by the model is reached first
  return toolResult(notes.length ? "partial" : "complete", [...head, ...out].join("\n"));
}
