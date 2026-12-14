import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { resolve } from "node:path";

test("Console runs checkout and honors review decisions", { timeout: 180000 }, async (t) => {
  const port = process.env.FP_TEST_PORT || "15379";
  const url = "http://127.0.0.1:" + port + "/api/";
  const child = spawn(process.execPath, ["--import", "tsx", "console/server.ts", "--port", port], {
    cwd: resolve(import.meta.dirname, ".."),
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => child.kill());
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (b) => (output += b));
  for (let i = 0; i < 100 && !output.includes("http://127.0.0.1:" + port); i++) {
    assert.equal(child.exitCode, null, output);
    await delay(100);
  }
  assert.ok(output.includes("http://127.0.0.1:" + port), output);
  async function api(path, body) {
    const r = await fetch(
      url + path,
      body
        ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
        : {},
    );
    const data = await r.json();
    assert.equal(r.status, 200, JSON.stringify(data).slice(0, 300));
    return data;
  }
  for (const [payload, status] of [
    ["{", 400],
    ["null", 400],
    ["{}", 400],
    [" ".repeat(1000001), 413],
  ]) {
    const response = await fetch(url + "fix", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: payload,
    });
    assert.equal(response.status, status);
    assert.ok((await response.json()).error);
  }
  const info = await api("info");
  assert.deepEqual([...info.tools].sort(), ["bash", "edit", "read", "search", "write"]);
  const { demo } = await api("fix");
  const { report } = await import("./public/lab-core.js").then((m) => m.default);
  for (const decision of ["block", "allow"]) {
    let job = await api("fix", {
      demo: true,
      bug: demo.bug,
      testCmd: demo.testCmd,
      source: { kind: "demo" },
      approval: "readonly",
      maxRounds: 1,
    });
    const requests = [];
    while (job.status === "running") {
      await delay(200);
      job = await api("fix/" + job.id);
      const id = job.rounds.at(-1)?.runId;
      if (!id) continue;
      const run = await api("runs/" + id);
      const { pending } = report(job, run);
      if (!pending) continue;
      assert.equal(pending.tool, requests.length === 0 ? "write" : "edit");
      if (pending.tool === "edit") assert.match(pending.edits[0].newText, /100 - percent/);
      requests.push(pending.tool);
      await api("runs/" + id + "/decision", {
        callId: pending.callId,
        decision: pending.tool === "write" ? "allow" : decision,
        reason: "Checkout test",
      });
    }
    assert.deepEqual(requests, ["write", "edit"], job.message);
    assert.equal(job.status, decision === "allow" ? "fixed" : "not_fixed", job.message);
    const round = job.rounds.at(-1);
    assert.equal(Object.keys(job.baseline.tests).length, 6);
    assert.equal(Object.values(round.repro.tests).filter((s) => s === "fail").length, 2);
    assert.equal(
      Object.values(round.after.tests).filter((s) => s === "pass").length,
      decision === "allow" ? 8 : 6,
    );
    assert.equal(
      round.verdict.checks.every((c) => c.ok),
      decision === "allow",
    );
  }
});
