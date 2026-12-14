const test = require("node:test"),
  assert = require("node:assert/strict");
const { prices, report } = require("./public/lab-core.js");
test("the $100 cart masks the pricing bug", () => {
  assert.deepEqual(prices(100, 10), [90, 90]);
  assert.deepEqual(prices(250, 10), [240, 225]);
  assert.deepEqual(prices(75, 20), [55, 60]);
  assert.deepEqual(prices(300, 0), [300, 300]);
});
test("only pending writes can be reviewed once", () => {
  const job = {
    id: "fix-1",
    demo: true,
    source: { kind: "demo" },
    status: "running",
    rounds: [{ runId: "run-2" }],
  };
  const run = {
    id: "run-2",
    jobId: "fix-1",
    entries: [{ kind: "intercept", input: { path: "pricing.py" }, callId: "a", toolName: "edit" }],
  };
  assert.equal(report(job, run).pending.callId, "a");
  run.entries.push({ kind: "intercept.answer", callId: "a", decision: { decision: "block" } });
  assert.equal(report(job, run).pending, null);
  assert.equal(report(job, run).calls[0].result, "Blocked");
  assert.throws(() => report(job, { ...run, jobId: "another-job" }));
  assert.throws(() => report({ ...job, demo: false }, run));
});
