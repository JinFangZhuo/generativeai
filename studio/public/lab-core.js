"use strict";
(function () {
  // Deliberately limited to integer totals and percentages as in the simulator.
  function prices(amount, percent) {
    return [amount - percent, (amount * (100 - percent)) / 100];
  }
  function report(job, run) {
    const round = job.rounds.at(-1);
    if (!job.demo || job.source.kind !== "demo" || (run && (run.jobId !== job.id || run.id !== round?.runId)))
      throw Error("Unexpected run or source");
    const events = run?.entries || [];
    // Index the log once per poll, even when a run contains many tool calls.
    const decisions = new Map(),
      results = new Map();
    for (const entry of events) {
      if (entry.kind === "intercept.answer") decisions.set(entry.callId, entry);
      if (entry.event?.type === "tool.finished") results.set(entry.event.callId, entry);
    }
    const calls = events
      .filter((e) => e.kind === "intercept")
      .map((e) => {
        const answer = decisions.get(e.callId);
        const finished = results.get(e.callId);
        const result =
          answer?.decision.decision === "block"
            ? "Blocked"
            : finished?.event.isError
              ? "Error"
              : e.auto
                ? "Policy"
                : answer
                  ? "Approved"
                  : "Pending";
        return {
          callId: e.callId,
          tool: e.toolName,
          path: e.input.path,
          result,
          ...(e.toolName === "write" ? { content: e.input.content } : {}),
          ...(e.toolName === "edit"
            ? { edits: e.input.edits ?? [{ oldText: e.input.oldText, newText: e.input.newText }] }
            : {}),
        };
      });
    const pending =
      job.status === "running"
        ? calls.find((c) => c.result === "Pending" && ["write", "edit"].includes(c.tool))
        : null;
    return {
      id: job.id,
      started: job.createdAt,
      source: "buggy-shop",
      mode: "Scripted agent",
      runId: round?.runId,
      status: job.status,
      approval: job.approval,
      calls,
      pending: pending || null,
      baseline: job.baseline?.tests || {},
      repro: round?.repro?.tests || {},
      after: round?.after?.tests || {},
      checks: round?.verdict?.checks || [],
      diff: job.diff || "",
      message: job.message || "",
    };
  }
  if (typeof module === "object") module.exports = { prices, report };
  else window.Lab = { prices, report };
})();
