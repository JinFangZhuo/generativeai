import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { piResolve } from "../../scripts/t1-real-run.js";
import { importPiInternal } from "../helpers/pi-internal.js";

// Compare against resolveToCwd rather than resolveReadPath: read's NFD/curly-quote fallbacks only apply to nonexistent paths, and interception already rejects nonexistent paths
const { resolveToCwd } = await importPiInternal("dist/core/tools/path-utils.js");

describe("piResolve matches pi resolveToCwd", () => {
  const cwd = "/tmp/work dir";
  // Group a: covers each piResolve branch (Unicode whitespace replacement, @ prefix, ~, ~/, file://, final resolve); @~/a.py checks the processing order
  const branchCases = [
    "a\u00A0b.py", "a\u2000b\u2009b\u200Ab.py", "a\u202Fb\u205Fb.py", "a\u3000b.py",
    "@a.py", "@/abs/a.py", "~", "~/a.py", "@~/a.py", "file:///abs/a.py", "a.py",
  ];
  // Group b: path shapes whose behavior pi might change on its own, so a pi upgrade that changes resolveToCwd is caught even if piResolve is unaware
  const shapeCases = ["./a.py", "../x", "..", ".", "", "/abs/a.py", "my file.py", pathToFileURL("/abs/with space/é.py").href];

  it.each([...branchCases, ...shapeCases])("%j", (input) => {
    expect(piResolve(input, cwd)).toBe(resolveToCwd(input, cwd));
  });
});
