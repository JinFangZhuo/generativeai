"use strict";
const $ = (q) => document.querySelector(q);
const el = $("#panel"),
  saved = window.labRuns;
const offline = location.protocol === "file:";
const esc = (v) =>
  String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const money = (n) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const count = (tests, state = "pass") => Object.values(tests).filter((v) => v === state).length;
const badge = (s, ok) => '<span class="pill ' + (ok ? "good" : "bad") + '">' + esc(s) + "</span>";
const label = (r) =>
  r.status === "fixed"
    ? "Verified"
    : r.status === "not_fixed"
      ? "Needs review"
      : r.pending
        ? "Awaiting approval"
        : r.status;
const hint = (a, b) => '<div class="row"><span>' + a + "</span><b>" + b + "</b></div>";
let view = "sim",
  selected = saved.at(-1),
  active = null,
  runs = [...saved],
  busy = false,
  filter = "new",
  amount = 100,
  percent = 10;
let timer,
  signature = "",
  lastAction = "";
function error(e) {
  $("#alerts").textContent = e?.message || "";
}
async function api(path, body) {
  const res = await fetch(
    "/api/" + path,
    body
      ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
      : {},
  );
  if (!res.ok)
    throw Error((await res.json().catch(() => ({}))).error || "Console unavailable. Check the local server.");
  return res.json();
}
function simulator() {
  return (
    '<div class="grid"><section><h2>Try a different cart</h2><p>Compare the checkout formula with the advertised discount, before tax.</p>' +
    [
      ["amount", "Order subtotal", 50, 500, 25, amount],
      ["percent", "Coupon", 0, 50, 5, percent],
    ]
      .map(
        ([id, title, min, max, step, val]) =>
          '<label for="' +
          id +
          '">' +
          title +
          '<output id="' +
          id +
          'Out"></output></label><input type="range" min="' +
          min +
          '" max="' +
          max +
          '" step="' +
          step +
          '" id="' +
          id +
          '" value="' +
          val +
          '">',
      )
      .join("") +
    '<div class="choices">' +
    [100, 250, 400].map((x) => '<button data-amount="' + x + '">$' + x + " cart</button>").join("") +
    '</div><div class="note">The live repair uses the original $250 order with a 10% coupon. These sliders only change the preview.</div></section>' +
    '<section class="dark"><div class="eyebrow">PRICE SIMULATOR</div><div id="cost" aria-live="polite"></div>' +
    "<button data-control>Inspect blocked run →</button></section></div>"
  );
}
function calculate() {
  const [actual, expected] = Lab.prices(amount, percent),
    delta = actual - expected;
  $("#amountOut").textContent = money(amount);
  $("#percentOut").textContent = percent + "%";
  document
    .querySelectorAll("[data-amount]")
    .forEach((b) => b.classList.toggle("on", +b.dataset.amount === amount));
  $("#cost").innerHTML =
    '<strong class="' +
    (delta ? "peach" : "") +
    '">' +
    money(Math.abs(delta)) +
    '</strong><div class="desc">' +
    (delta > 0 ? "Overcharge" : delta < 0 ? "Undercharge" : "No difference at this price") +
    "</div>" +
    hint("Checkout · subtract " + money(percent), money(actual)) +
    hint("Expected · take " + percent + "% off", money(expected));
}
function review(r) {
  const c = r.pending;
  const calls = r.calls
    .map(
      (e) =>
        '<div class="call"><code>' +
        esc(e.tool) +
        "</code><span>" +
        esc(e.path) +
        '</span><small class="' +
        (["Blocked", "Pending", "Error"].includes(e.result) ? "red" : "") +
        '">' +
        esc(e.result) +
        "</small></div>",
    )
    .join("");
  const old = count(r.baseline);
  const timeline =
    "<section><h2>Tool activity</h2>" +
    hint("Original suite", old ? old + " / " + Object.keys(r.baseline).length + " passed" : "Running…") +
    (calls || '<p class="loading">Preparing the isolated workspace…</p>') +
    '<div class="note">Read-only calls run automatically. File changes require approval.</div></section>';
  let detail = "";
  if (c) {
    const text =
      c.tool === "write"
        ? '<pre class="testcode">' + esc(c.content) + "</pre>"
        : c.edits
            .map(
              (e) =>
                '<pre class="changes"><span>− ' +
                esc(e.oldText.trim()) +
                "</span><span>+ " +
                esc(e.newText.trim()) +
                "</span></pre>",
            )
            .join("");
    detail =
      '<div class="eyebrow amber">APPROVAL REQUIRED &nbsp; / &nbsp; ' +
      esc(c.tool.toUpperCase()) +
      "</div><h2>" +
      esc(c.path) +
      "</h2>" +
      text +
      '<div class="actions"><button data-decision="block">Block</button><button data-decision="allow" class="primary">Approve ' +
      esc(c.tool) +
      "</button></div>";
  } else if (r.status === "running") {
    detail =
      '<div class="eyebrow">SCRIPTED AGENT</div><h2 class="loading">' +
      (r.calls.length >= 6
        ? "Checking the patch"
        : old
          ? "Inspecting the repository"
          : "Establishing a baseline") +
      "</h2><p>ForgePilot runs the checkout tests in a separate copy of the repository.</p>";
  } else {
    detail =
      "<h2>" + esc(label(r)) + "</h2>" + checks(r) + '<button data-view="tests">See verification →</button>';
  }
  return (
    '<div class="grid review">' +
    timeline +
    '<section class="dark">' +
    detail +
    "</section></div>" +
    (r.status === "running" ? '<button class="link" id="cancel">Cancel this run</button>' : "")
  );
}
function checks(r) {
  return (
    r.checks
      .map(
        (c) =>
          '<div class="check"><i class="' +
          (c.ok ? "" : "red") +
          '">' +
          (c.ok ? "✓" : "×") +
          "</i>" +
          esc(c.label) +
          "</div>",
      )
      .join("") || "<p>" + esc(r.message || "No checks yet.") + "</p>"
  );
}
function evidence(r) {
  const names = [
    ...new Set([...Object.keys(r.after), ...Object.keys(r.repro), ...Object.keys(r.baseline)]),
  ].sort((a, b) => Number(a in r.baseline) - Number(b in r.baseline));
  const rows = names
    .filter((n) => filter === "all" || !(n in r.baseline))
    .map(
      (n) =>
        "<tr><td>" +
        esc(n.split(".").at(-1)) +
        "</td>" +
        [r.repro, r.after].map((t) => "<td>" + badge(t[n] || "Missing", t[n] === "pass") + "</td>").join("") +
        "</tr>",
    )
    .join("");
  return (
    '<div class="grid evidence"><section><div class="between"><h2>Test comparison</h2><div class="choices"><button data-filter="new">New tests</button><button data-filter="all">All ' +
    names.length +
    "</button></div></div>" +
    '<p>Same tests against the original and final code.</p><div class="scroll"><table><thead><tr><th>Test function</th><th>Original</th><th>Final</th></tr></thead><tbody>' +
    rows +
    "</tbody></table></div></section>" +
    '<section class="dark"><div class="eyebrow">' +
    esc(label(r).toUpperCase()) +
    "</div><h2>" +
    count(r.after) +
    " / " +
    Object.keys(r.after).length +
    " tests passed</h2>" +
    checks(r) +
    "</section></div><details><summary>Inspect full patch</summary><pre>" +
    esc(r.diff || "No changes") +
    "</pre></details>"
  );
}
function compare() {
  const blocked = runs.findLast((r) => r.calls.some((c) => c.tool === "edit" && c.result === "Blocked"));
  const approved = runs.findLast(
    (r) => r.calls.some((c) => c.tool === "edit" && c.result === "Approved") && r.checks.length,
  );
  function column(r, title) {
    if (!r) return "<section><h2>" + title + "</h2><p>No matching run yet.</p></section>";
    return (
      '<section><div class="between"><h2>' +
      title +
      "</h2>" +
      badge(label(r), r.status === "fixed") +
      "</div><p>" +
      esc(r.id) +
      " · " +
      esc(r.mode) +
      "</p>" +
      hint("New tests failing on original", count(r.repro, "fail")) +
      hint("Final tests passing", count(r.after) + " / " + Object.keys(r.after).length) +
      hint("Verification checks", r.checks.filter((c) => c.ok).length + " / " + r.checks.length) +
      '<button data-inspect="' +
      runs.indexOf(r) +
      '">View evidence →</button></section>'
    );
  }
  return (
    '<div class="grid">' +
    column(blocked, "Pricing edit blocked") +
    column(approved, "Pricing edit approved") +
    "</div>" +
    '<div class="between bottom"><span id="downloadStatus">Export includes both runs when available, with decisions, diffs and tests.</span><button id="download" class="primary">↓ &nbsp; Export report</button></div>'
  );
}
function draw() {
  const r = selected,
    running = active !== null;
  $("#mode").textContent = offline ? "Offline replay" : running ? "Live · " + label(r) : "Scripted agent";
  $("#start").disabled = busy;
  $("#start").textContent = offline ? "Review saved run" : running ? "Resume review" : "▶  Start repair";
  $("#history").innerHTML = runs
    .map(
      (item, i) =>
        '<option value="' +
        i +
        '" ' +
        (r === item ? "selected" : "") +
        ">" +
        esc(item.id + " · " + label(item)) +
        "</option>",
    )
    .join("");
  $("#history").disabled = running;
  for (const b of document.querySelectorAll("nav button")) {
    b.classList.toggle("current", b.dataset.view === view);
    b.disabled = b.dataset.view === "tests" && !r.checks.length;
  }
  el.innerHTML =
    view === "sim"
      ? simulator()
      : view === "review"
        ? review(r)
        : view === "compare"
          ? compare()
          : evidence(r);
  if (view === "sim") calculate();
  for (const b of el.querySelectorAll("[data-filter]")) b.classList.toggle("on", b.dataset.filter === filter);
}
function show(key) {
  view = key;
  draw();
}
async function sync() {
  clearTimeout(timer);
  if (!active) return;
  try {
    const job = await api("fix/" + active);
    const id = job.rounds.at(-1)?.runId;
    const r = Lab.report(job, id ? await api("runs/" + id) : null);
    const next = JSON.stringify(r);
    if (next !== signature) {
      signature = next;
      selected = r;
      runs[runs.length - 1] = r;
      if (job.status !== "running") {
        active = null;
        sessionStorage.removeItem("fp.lab.active");
        if (r.checks.length) {
          view = "tests";
          filter = "new";
        }
      }
      draw();
    }
    error(null);
  } catch (e) {
    error(e);
    if (/not found|Unexpected/.test(e.message)) {
      active = null;
      sessionStorage.removeItem("fp.lab.active");
      draw();
    }
  } finally {
    if (active) timer = setTimeout(sync, 650);
  }
}
async function start() {
  if (offline || active) return show("review");
  const { demo } = await api("fix");
  const job = await api("fix", {
    demo: true,
    source: { kind: "demo" },
    bug: demo.bug,
    testCmd: demo.testCmd,
    approval: "readonly",
    maxRounds: 1,
  });
  active = job.id;
  sessionStorage.setItem("fp.lab.active", active);
  selected = Lab.report(job, null);
  runs.push(selected);
  view = "review";
  signature = "";
  draw();
  await sync();
}
$("#history").onchange = (e) => {
  selected = runs[+e.target.value];
  filter = "new";
  show(selected.checks.length ? "tests" : "review");
};
el.oninput = (e) => {
  if (e.target.id === "amount") amount = +e.target.value;
  else if (e.target.id === "percent") percent = +e.target.value;
  else return;
  calculate();
};
document.addEventListener("click", async (e) => {
  const b = e.target.closest("button");
  if (!b || busy) return;
  const d = b.dataset;
  error(null);
  if (d.view) return show(d.view);
  if (d.amount) {
    amount = +d.amount;
    $("#amount").value = amount;
    return calculate();
  }
  if (d.filter) {
    filter = d.filter;
    return draw();
  }
  if ("control" in d || d.inspect !== undefined) {
    if (active) return error(Error("Finish or cancel the active review first."));
    selected = d.inspect === undefined ? saved[0] : runs[+d.inspect];
    filter = "new";
    return show("tests");
  }
  if (b.id === "download") {
    const exportData = runs.filter((r) => r.checks.length);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify(exportData, null, 2)], { type: "application/json" }),
    );
    a.download = "ForgePilot-checkout-report.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    $("#downloadStatus").textContent = "Report exported · " + exportData.length + " completed runs";
    return;
  }
  busy = true;
  b.disabled = true;
  try {
    if (b.id === "start") await start();
    else if (d.decision && active && selected.pending) {
      const { runId, pending } = selected;
      await api("runs/" + runId + "/decision", {
        decision: d.decision,
        callId: pending.callId,
        reason: d.decision === "block" ? "Operator declined the change." : "",
      });
      await sync();
    } else if (b.id === "cancel" && active) {
      await api("fix/" + active + "/cancel", {});
      await sync();
    }
  } catch (ex) {
    error(ex);
  } finally {
    busy = false;
    b.disabled = false;
    $("#start").disabled = false;
  }
});
if (!offline && /^fix-\d+$/.test(sessionStorage.getItem("fp.lab.active"))) {
  active = sessionStorage.getItem("fp.lab.active");
  view = "review";
  runs.push(selected);
  sync();
}
draw();
