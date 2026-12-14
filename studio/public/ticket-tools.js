"use strict";
(() => {
  function search(files, query) {
    const q = query.toLowerCase().trim(),
      found = [];
    if (!q) return found;
    for (const [path, src] of Object.entries(files))
      src.split("\n").forEach((text, i) => {
        if (text.toLowerCase().includes(q)) found.push({ path, n: i + 1, text });
      });
    return found;
  }
  function filesFor(base, run) {
    const files = { ...base };
    // Only the checkout fixture's single-text edits and new files are supported.
    for (const call of run?.calls || []) {
      if (!run.diff?.includes("+++ b/" + call.path + "\n") || call.result !== "Approved") continue;
      if (call.tool === "write") files[call.path] = call.content;
      if (call.tool === "edit")
        for (const { oldText, newText } of call.edits) {
          const src = files[call.path];
          if (!oldText || !src || src.split(oldText).length !== 2)
            throw Error("Patch no longer matches " + call.path);
          files[call.path] = src.replace(oldText, () => newText);
        }
    }
    return files;
  }
  const line = (pin, files) => files[pin.path]?.split("\n")[pin.n - 1];
  const stale = (pin, files) => line(pin, files) !== pin.text;
  function ready(ticket, base) {
    const r = ticket.run;
    if (r?.status !== "fixed" || !r.diff || !r.checks.length || !r.checks.every((c) => c.ok)) return false;
    const files = filesFor(base, r);
    return !ticket.pins.some((p) => stale(p, files));
  }
  function markdown(ticket) {
    const r = ticket.run,
      tests = Object.values(r.after);
    return [
      "# " + ticket.title,
      "",
      "Local pull request draft · " + ticket.id,
      "",
      "## Summary",
      ticket.summary || ticket.description,
      "",
      "## Files",
      ...Object.keys(
        Object.fromEntries(
          r.calls
            .filter((c) => ["edit", "write"].includes(c.tool) && c.result === "Approved")
            .map((c) => [c.path, true]),
        ),
      ).map((p) => "- " + p),
      "",
      "## Verification",
      tests.filter((s) => s === "pass").length + " of " + tests.length + " tests passed on the working copy.",
      ...Object.entries(r.repro)
        .filter(([, s]) => s === "fail")
        .map(
          ([n]) =>
            "- " +
            n +
            " failed on the original and " +
            (r.after[n] === "pass" ? "passed" : "failed") +
            " on the final copy.",
        ),
      "",
      "## Review notes",
      ticket.notes || "—",
      ...ticket.pins.map((p) => "- " + p.path + ":" + p.n + "  " + p.text.trim()),
      "",
      "## Tool decisions",
      ...r.calls.map((c) => "- " + c.tool + " " + c.path + " · " + c.result),
      "",
      "Source: " + r.mode + " · " + r.id,
    ].join("\n");
  }
  const api = { search, filesFor, stale, line, ready, markdown };
  if (typeof module === "object") module.exports = api;
  else window.TicketTools = api;
})();
