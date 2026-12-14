// A few behavior comparisons (021 decision 3): read truncation, edit zero/multiple matches, write overwrite, search single file and match limit, compared with pi 1.5.1's prerecorded output (pi-reference.jsonl).
// Passing requires identical fields; intentionally different fields are listed in EXPECTED_DIFFS, with an assertion that they really differ (the list must not go stale).
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { callTool, fsChanges, readJsonl, snapshot, subst, toOurArgs } from "../helpers/tool-fixture.js";

const FIXTURE = resolve("tests/fixtures/sample-repo");
const INPUTS = new Map(readJsonl(resolve("tests/fixtures/tool-diff/diff-inputs.jsonl")).map((c) => [c.id, c]));
const PI = new Map(readJsonl(resolve("tests/fixtures/tool-diff/pi-reference.jsonl")).map((c) => [c.id, c]));

/** Intentionally different → # decision */
const EXPECTED_DIFFS: Record<string, Partial<Record<"isError" | "text", string>>> = {
  "read-trunc-lines": { text: "with line numbers, truncation note on the first line [partial] (acceptance 4, design 3.13); total line count is the actual 3000, pi reports 3001 (T24-4 plan Step 1)" },
  "read-trunc-bytes": { text: "as above: with line numbers, first line [partial], total line count 1000 (pi reports 1001)" },
  "edit-not-found": { text: "error text states 0 matches (#9)" },
  "edit-duplicate": { text: "error text states 2 matches (#9)" },
  "write-overwrite": { text: "states overwrote existing file (<old byte count> bytes) (acceptance 4)" },
  // search (T24-5): pi uses rg --hidden, we use grep; single-file hits have the same format, no difference
  "grep-file-path": {},
  "grep-match-limit": { text: "limit hint on the first line [partial] (design 3.13), not at the end; parameter name maxHits (limit in pi)" },
};

/** The source lines or hit lines shown by read / grep: for ours, strip line numbers and [..] hint lines; for pi, strip the trailing \n\n[..] hint */
const shownLines = (toolName: string, text: string, ours: boolean) =>
  toolName !== "read" && toolName !== "grep" ? undefined
  : ours ? text.split("\n").filter((l) => !l.startsWith("[")).map((l) => l.replace(/^ *\d+\t/, ""))
  : text.replace(/\n\n\[[^\n]*\]$/, "").split("\n");

async function runOurs(c: any) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "fp-diff-")));
  const work = join(root, "work");
  try {
    cpSync(FIXTURE, work, { recursive: true });
    if (c.setup) execFileSync("bash", ["-c", c.setup], { cwd: work });
    const before = snapshot(root);
    const r = await callTool({ read: [work], write: work }, c.toolName, toOurArgs(c.toolName, subst(c.args, root, work)));
    return { ...r, fsChanges: fsChanges(root, before, snapshot(root)) };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("behavior comparison: differences from pi 1.5.1 are limited to EXPECTED_DIFFS", () => {
  for (const id of Object.keys(EXPECTED_DIFFS)) {
    it(id, async () => {
      const c = INPUTS.get(id)!;
      const pi = PI.get(id)!;
      const ours = await runOurs(c);
      expect(ours.fsChanges).toEqual(pi.fsChanges);
      expect(shownLines(c.toolName, ours.text, true)).toEqual(shownLines(c.toolName, pi.text, false));
      for (const field of ["isError", "text"] as const) {
        if (EXPECTED_DIFFS[id]![field]) expect(ours[field]).not.toEqual(pi[field]);
        else expect(ours[field]).toEqual(pi[field]);
      }
    });
  }
});
