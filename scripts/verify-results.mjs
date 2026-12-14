/** Cross-check saved workbench evidence only. No server or model is started. */
import assert from "node:assert/strict";
import { globSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { ready, filesFor, line, stale } = require("../studio/public/ticket-tools.js");
process.chdir(resolve(import.meta.dirname, ".."));
const read = (file) => readFileSync(file, "utf8").replace(/\r\n/g, "\n");
const load = (file) => JSON.parse(read(file));
function assignment(file) {
  const text = read("studio/public/" + file);
  return JSON.parse(
    text
      .slice(text.indexOf("=") + 1)
      .trim()
      .replace(/;$/, ""),
  );
}

const dev = load("eval/tasksets/dev-v1.json");
const repeat = load("eval/tasksets/dev-noise11-v1.json");
assert.equal(dev.revision, repeat.revision);
assert.equal(new Set(dev.instance_ids).size, 30);
assert.equal(new Set(repeat.instance_ids).size, 11);
assert.ok(repeat.instance_ids.every((id) => dev.instance_ids.includes(id)));
const records = globSync("eval/traces/**/record.json");
assert.equal(records.length, 4);
for (const file of records) {
  const row = load(file);
  const grade = load(join(dirname(file), "grade/1/report.json"))[row.instance_id];
  assert.equal(row.grade_status, "resolved");
  assert.ok(grade.resolved && grade.patch_successfully_applied && !grade.infra_failure);
  console.log(row.instance_id, row.grade_arch, row.grade_status);
}
const sympy = assignment("results.js");
assert.equal(sympy.id, "sympy__sympy-13877");
assert.deepEqual(sympy.failToPass, ["test_determinant"]);
assert.equal(sympy.passToPass.length, 110);
for (const stage of ["before", "after"]) {
  const names = [...sympy.failToPass, ...sympy.passToPass];
  const log = read("studio/public/" + stage + ".txt");
  const tests = Object.fromEntries(
    [...log.matchAll(/test_matrices\.py::(\w+) +(PASSED|FAILED)/g)].map((m) => [m[1], m[2]]),
  );
  assert.deepEqual(tests, sympy[stage].tests);
  assert.equal(Object.keys(tests).length, names.length);
  for (const name of names) {
    assert.equal(tests[name], stage === "before" && name === "test_determinant" ? "FAILED" : "PASSED");
  }
}
assert.equal(sympy.diff, read("studio/public/sympy-13877.patch"));
assert.ok(Object.values(sympy.after.values).every((v) => v === "0"));
const ticket = load("results/checkout/captured.json");
const [blocked, fixed] = assignment("lab-runs.js");
const shop = assignment("shop.js");
// The captured ticket precedes the on-screen refresh. The exported draft follows it.
const files = filesFor(shop, ticket.run);
assert.equal(ready(ticket, shop), false);
assert.equal(ticket.pins.filter((p) => stale(p, files)).length, 1);
for (const pin of ticket.pins) {
  pin.text = line(pin, files);
  assert.ok(read("results/checkout/FP-104.md").includes(pin.text.trim()));
}
assert.ok(ready(ticket, shop));
assert.equal(ready({ ...ticket, run: blocked }, shop), false);
assert.equal(ticket.run.diff, read("results/checkout/FP-104.patch"));
assert.equal(fixed.diff, ticket.run.diff);
assert.equal(Object.values(ticket.run.after).filter((s) => s === "pass").length, 8);
const { cues, duration } = load("demo/cues.json");
const subtitles = read("demo/ForgePilot_Slow_EN.srt").trim().split(/\n\n+/);
assert.equal(cues.length, 38);
assert.equal(cues.length, subtitles.length);
for (const [i, cue] of cues.entries()) {
  assert.equal(subtitles[i].split("\n").slice(2).join("\n"), cue.caption);
  assert.ok(cue.start < cue.end && cue.end <= (cues[i + 1]?.start ?? duration));
}
assert.ok(statSync("demo/ForgePilot_MyVoice_EN.mp4").size > 1_000_000);
console.log("Task sets, saved grades, checkout patch, SymPy test logs and 38 English captions agree.");
