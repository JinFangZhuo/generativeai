import test from "node:test";
import assert from "node:assert/strict";
import { judge, parseTests } from "../console/verification.ts";

const files = [
  { status: "M", path: "cart.py" },
  { status: "A", path: "tests/test_price.py" },
];
const base = { exitCode: 0, timedOut: false, tests: { existing: "pass" } };
const after = { ...base, tests: { existing: "pass", coupon: "pass" } };
const repro = { ...base, exitCode: 1, tests: { existing: "pass", coupon: "fail" } };

test("accepts explicit red to green evidence", () => {
  assert.equal(judge(base, after, repro, files).fixed, true);
});
for (const [reason, changes] of Object.entries({
  timeout: { timedOut: true },
  crash: { exitCode: null },
  stopped: { exitCode: 2 },
  missing: { tests: { existing: "fail" } },
  error: { tests: { coupon: "error" } },
  skipped: { tests: { coupon: "skip" } },
})) {
  test("rejects inconclusive reproduction - " + reason, () => {
    assert.equal(judge(base, after, { ...repro, ...changes }, files).fixed, false);
  });
}
test("prevents losing existing or newly introduced tests", () => {
  assert.equal(judge(base, { ...after, tests: { coupon: "pass" } }, repro, files).fixed, false);
  assert.equal(judge(base, base, repro, files).fixed, false);
  assert.equal(judge(base, after, repro, files.slice(1)).fixed, false);
  assert.equal(judge({ ...base, timedOut: true }, after, repro, files).fixed, false);
});
test("parses unittest with docstrings, pytest, and missing output", () => {
  assert.deepEqual(parseTests("test_a (a.Case)\r\na docstring ... ok\r\ntest_x.py::test_b FAILED"), {
    "a.Case.test_a": "pass",
    "test_x.py::test_b": "fail",
  });
  assert.deepEqual(parseTests("runner aborted"), {});
});
