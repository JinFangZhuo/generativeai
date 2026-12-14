type TestStatus = "pass" | "fail" | "error" | "skip";
export interface TestRun {
  cmd: string;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  output: string;
  tests: Record<string, TestStatus>;
}
export interface Verdict {
  fixed: boolean;
  checks: { label: string; ok: boolean; detail?: string }[];
  reproTests: string[];
  regressions: string[];
  changedFiles: string[];
}
/** Per-test results from `python -m unittest -v` or `pytest -v` output; empty when the format is unknown */
export function parseTests(out: string): Record<string, TestStatus> {
  const res: Record<string, TestStatus> = {};
  const lines = out.split(/\r?\n/);
  const map = (s: string): TestStatus | undefined =>
    /^ok\b|^PASSED/.test(s)
      ? "pass"
      : /^FAIL|^FAILED/.test(s)
        ? "fail"
        : /^ERROR/.test(s)
          ? "error"
          : /^skipped|^SKIPPED/.test(s)
            ? "skip"
            : undefined;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    const py = /^(\S+::\S+)\s+(PASSED|FAILED|ERROR|SKIPPED)/.exec(l);
    if (py) {
      res[py[1]!] = map(py[2]!)!;
      continue;
    }
    const ut = /^(\w+) \(([\w.]+)\)/.exec(l);
    if (!ut || ut[2] === "unittest.loader._FailedTest") continue;
    const id = ut[2]!.endsWith("." + ut[1]) ? ut[2]! : `${ut[2]}.${ut[1]}`;
    // status is on the same line, or on the next line when the test has a docstring
    const tail = /\.\.\. (.+)$/.exec(l) ?? /\.\.\. (.+)$/.exec(lines[i + 1] ?? "");
    const st = tail ? map(tail[1]!) : undefined;
    if (st) res[id] = st;
  }
  return res;
}

export const isTestPath = (f: string) =>
  /(^|\/)(tests?|__tests__|spec)\//.test(f) ||
  /(^|\/)test_[^/]*\.py$|_test\.(py|go)$|\.(test|spec)\.[cm]?[jt]sx?$/.test(f);

export function judge(
  base: TestRun,
  after: TestRun,
  repro: TestRun | undefined,
  files: { status: string; path: string }[],
): Verdict {
  const testFiles = files.filter((f) => f.status[0] !== "D" && isTestPath(f.path)).map((f) => f.path);
  const parsed = [base, repro, after].some((run) => run && Object.keys(run.tests).length > 0);
  const candidates = new Set([...Object.keys(after.tests), ...Object.keys(repro?.tests ?? {})]);
  const newTests = [...candidates].filter((t) => !Object.hasOwn(base.tests, t));
  const regressions = Object.entries(base.tests)
    .filter(([t, s]) => s === "pass" && after.tests[t] !== "pass")
    .map(([t]) => `${t} (${after.tests[t] ?? "missing"})`);
  // A timeout, collection error or missing test cannot establish a regression.
  const reproFails =
    !!repro &&
    !repro.timedOut &&
    repro.exitCode === 1 &&
    (!parsed || newTests.some((t) => repro.tests[t] === "fail"));
  const newPass = newTests.every((t) => after.tests[t] === "pass");
  const suiteOk = after.exitCode === 0 && !after.timedOut;
  const codeFiles = files.filter((f) => !isTestPath(f.path)).map((f) => f.path);
  const short = (t: string) => t.split(/[.:]+/).at(-1) ?? t;
  const checks = [
    {
      label: "Agent added or changed a test",
      ok: testFiles.length > 0,
      detail: testFiles.join(", ") || "no test file changed",
    },
    {
      label: "New test fails on the original code",
      ok: reproFails,
      detail: !repro
        ? "nothing to check"
        : parsed && newTests.length
          ? newTests.map((t) => `${short(t)}: ${repro.tests[t] ?? "error"}`).join("; ")
          : `exit code ${repro.exitCode}`,
    },
    {
      label: "Code under test was changed",
      ok: codeFiles.length > 0,
      detail: codeFiles.join(", ") || "only tests changed",
    },
    {
      label: "New test passes on the fixed code",
      ok: suiteOk && newPass,
      detail:
        parsed && newTests.length
          ? newTests.map((t) => `${short(t)}: ${after.tests[t]}`).join("; ")
          : `exit code ${after.exitCode}`,
    },
    {
      label: "Full test suite passes",
      ok: suiteOk,
      detail: after.timedOut ? "timed out" : `exit code ${after.exitCode}`,
    },
    {
      label: "No regressions",
      ok: !base.timedOut && base.exitCode !== null && regressions.length === 0,
      detail: base.timedOut
        ? "Baseline timed out"
        : base.exitCode === null
          ? "Baseline failed to start"
          : regressions.length
            ? regressions.join(", ")
            : `${Object.values(base.tests).filter((s) => s === "pass").length} previously passing test(s) still pass`,
    },
  ];
  return {
    fixed: checks.every((c) => c.ok),
    checks,
    reproTests: newTests,
    regressions,
    changedFiles: files.map((f) => f.path),
  };
}
