"use strict";
function runView(t, r) {
  const p = r?.pending,
    active = r?.status === "running";
  $("#body").innerHTML =
    `<div class="grid run"><article><div class="between"><h2>Tool activity</h2><small>${t.archive ? "Saved run" : "Scripted agent"} · ${r?.id || "Idle"}</small></div>
 <div id="base" class="between"><b>Baseline tests</b><b>${Object.keys(r?.baseline || {}).length ? count(r.baseline) + " / " + Object.keys(r.baseline).length + " passed" : active ? "Testing…" : "—"}</b></div>
 ${(r?.calls || []).map((c) => `<div class="call"><code>${c.tool}</code><span>${esc(c.path)}</span><small class="${["Pending", "Blocked"].includes(c.result) ? "red" : ""}">${c.result === "Policy" ? "Auto" : c.result}</small></div>`).join("")}
 <div class="between bottom"><small>Writes require approval</small>${active ? link("cancel", "Cancel run") : r?.checks.length ? link("tests", "View tests →") : ""}</div></article>
 <article class="ink"><div class="between"><label>${p ? "Approval required" : active ? "In progress" : "Agent"}</label>${p ? "<small>" + p.tool + "</small>" : ""}</div>
 <h2>${p ? esc(p.path) : esc(r?.message) || (active ? "Running checks…" : "Ready to start")}</h2>
 ${
   p
     ? (p.tool === "edit"
         ? p.edits
             .map(
               (e) =>
                 `<pre class="remove">− ${esc(e.oldText.trim())}</pre><pre class="add">+ ${esc(e.newText.trim())}</pre>`,
             )
             .join("")
         : `<pre class="proposal">${esc(p.content)}</pre>`) +
       `<div class="between"><button data-decision="block">Block</button><button class="primary" data-decision="allow">Approve ${p.tool} →</button></div>`
     : "<p>Changes apply to an isolated copy of buggy-shop.</p>"
 }</article></div>`;
}
function testsView(t, r) {
  const names = [...new Set([...Object.keys(r.after), ...Object.keys(r.repro)])].sort(
    (a, b) => Number(a in r.baseline) - Number(b in r.baseline),
  );
  const mark = (s) =>
    s ? `<b class="${s === "pass" ? "pass" : "red"}">${s === "pass" ? "✓ Pass" : "× Fail"}</b>` : "—";
  $("#body").innerHTML =
    `<div class="grid"><article><div class="between"><h2>${count(r.after)} / ${Object.keys(r.after).length} passed</h2><div class="row">${["New", "All"].map((s) => link(s, s + " tests", filter === s ? "primary" : "")).join("")}</div></div>
 <div class="results"><div class="test header"><span>Test</span><span>Original</span><span>Patched</span></div>${
   names
     .filter((n) => filter === "All" || !(n in r.baseline))
     .map(
       (n) =>
         `<div class="test"><code title="${esc(n)}">${esc(n.split(".").at(-1))}</code>${mark(r.repro[n])}${mark(r.after[n])}</div>`,
     )
     .join("") || "<p>No new tests were run.</p>"
 }</div></article>
 <article><h2>Verification</h2>${r.checks.map((c) => `<div class="check" title="${esc(c.detail)}"><b class="${c.ok ? "pass" : "red"}">${c.ok ? "✓" : "×"}</b> ${esc(c.label)}</div>`).join("")}<div class="bottom">${link("changes", "Inspect patch →")}</div></article></div>`;
}
function changesView(t, r) {
  const parts = r.diff
      .split(/(?=^diff --git )/m)
      .filter(Boolean)
      .reverse(),
    names = parts.map((s) => s.match(/^\+\+\+ b\/(.+)$/m)?.[1]);
  if (!names.includes(diffFile)) diffFile = names[0];
  const diff = parts[names.indexOf(diffFile)] || "";
  $("#body").innerHTML =
    `<div class="grid codegrid"><article class="files"><h2>Changed files · ${parts.length}</h2>${names.map((n) => `<button data-diff="${esc(n)}" class="${n === diffFile ? "chosen" : ""}">${esc(n)}</button>`).join("")}<div class="bottom">${r.diff ? link("patch", "Download patch") : ""}</div></article>
 <article class="ink"><h2>${esc(diffFile) || "No changes"}</h2><pre class="patch">${diff
   .slice(diff.indexOf("@@"))
   .split("\n")
   .map(
     (l) => `<span class="${l.startsWith("+") ? "add" : l.startsWith("-") ? "remove" : ""}">${esc(l)}</span>`,
   )
   .join("\n")}</pre></article></div>`;
}
function draftView(t, r) {
  if (!ready(t, shop)) return go(t.id + "/notes");
  $("#body").innerHTML =
    `<div class="grid"><article><label>Pull request · local draft</label><h2>${esc(t.title)}</h2>
 <label>Summary<textarea id="summary" rows="3" maxlength="2500" placeholder="What changed and why?">${esc(t.summary || "")}</textarea></label>
 <label>Reviewer notes</label><p>${esc(t.notes || "No notes yet.")}</p>
 <div class="between"><small>${t.draft ? "Saved in this browser" : "No remote changes"}</small>${link("saveDraft", "Save draft", "primary")}</div></article>
 <article><h2>Review package</h2>${r.calls
   .filter((c) => ["edit", "write"].includes(c.tool))
   .map((c) => "<p><code>" + esc(c.path) + "</code></p>")
   .join("")}
 <div class="check pass">✓ &nbsp; ${count(r.after)} tests passed</div><div class="check pass">✓ &nbsp; ${t.pins.length} current references</div>
 <div class="row bottom">${t.draft ? link("markdown", "Download draft") + link("patch", "Download patch") : "Save your draft to export both files."}</div></article></div>`;
  $("#summary").oninput = (e) => {
    t.summary = e.target.value;
    save();
  };
}
async function api(path, body) {
  const options = body
    ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
    : {};
  const res = await fetch("/api/" + path, { ...options, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw Error("Local engine returned " + res.status);
  return res.json();
}
const syncing = new Set();
async function refresh(t) {
  const prev = t.run;
  if (syncing.has(t) || prev?.status !== "running" || offline || lock) return;
  syncing.add(t);
  try {
    const job = await api("fix/" + prev.id);
    if (prev.started !== job.createdAt) throw Error("Run expired");
    const id = job.rounds.at(-1)?.runId;
    const next = Lab.report(job, id ? await api("runs/" + id) : null);
    if (t.run !== prev || lock || JSON.stringify(prev) === JSON.stringify(next)) return;
    t.run = next;
    save();
    if (ticket === t && tab === "run" && next.status !== "running" && next.checks.length) {
      filter = "New";
      diffFile = "";
      go(t.id + "/tests");
    } else if (ticket === t && tab === "run") draw();
    else if (!ticket) {
      sidebar();
      rows();
    } else if (ticket === t && next.status !== "running") draw();
    else sidebar();
  } catch (e) {
    if (e.message === "Run expired" || e.message.endsWith("404")) {
      t.run = { ...prev, status: "expired", pending: null, message: "Run expired. Start a new repair." };
      save();
      draw();
    } else toast("Connection interrupted. Retrying…");
  } finally {
    syncing.delete(t);
  }
}
async function engineAction(t, d) {
  if (lock) return;
  lock = true;
  try {
    if (d.do === "start") {
      if (t.run?.status === "running") return;
      if (offline) {
        t.run = labRuns[1];
        t.archive = true;
      } else {
        const { demo } = await api("fix");
        const job = await api("fix", {
          demo: true,
          source: { kind: "demo" },
          bug: demo.bug,
          testCmd: demo.testCmd,
          approval: "readonly",
          maxRounds: 1,
        });
        t.run = Lab.report(job, null);
        t.archive = false;
      }
      save();
      go(t.id + "/run");
    } else {
      const r = t.run,
        job = await api("fix/" + r.id);
      if (job.createdAt !== r.started || job.status !== "running") throw Error("This run has ended.");
      if (d.decision && r.pending)
        await api("runs/" + r.runId + "/decision", {
          decision: d.decision,
          callId: r.pending.callId,
          reason: d.decision === "block" ? "Reviewer declined this change." : "",
        });
      else if (d.do === "cancel") await api("fix/" + r.id + "/cancel", {});
    }
  } catch (e) {
    toast(e.message);
  } finally {
    lock = false;
    refresh(t);
  }
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  const d = b.dataset,
    t = ticket,
    k = d.do;
  if (k === "new") return newTicket();
  if (k === "close") return dialog.close();
  if (b.id === "play") {
    dialog.className = "movie";
    dialog.innerHTML =
      link("close", "Close ×") +
      '<video controls autoplay src="' +
      (offline ? "../../demo/ForgePilot_MyVoice_EN.mp4" : "/film.mp4") +
      '"></video>';
    return dialog.showModal();
  }
  if (!t) return;
  if (["code", "notes", "run", "changes", "tests", "draft"].includes(k)) return go(t.id + "/" + k);
  if (d.decision || k === "start" || k === "cancel") return engineAction(t, d);
  if (d.path) {
    path = d.path;
    lineNo = +d.line || 0;
    return source();
  }
  if (d.pin) {
    const n = +d.pin;
    if (t.pins.some((p) => p.n === n && p.path === path)) return toast("Already in notebook");
    t.pins.push({ path, n, text: line({ path, n }, files(t)), fold: false });
    save();
    const scroll = $("#lines").scrollTop;
    draw();
    $("#lines").scrollTop = scroll;
    return toast("Pinned " + path + ":" + n);
  }
  if (k === "delete" && t.sources) {
    if (
      confirm(
        "Delete this ticket, notes and saved source copies from this browser? Your original files will stay on disk.",
      )
    ) {
      tickets = tickets.filter((item) => item !== t);
      save();
      go("queue");
    }
    return;
  }
  if (k === "exportNotes")
    return download(
      t.id + "-notes.md",
      ["# " + t.title, t.notes, ...t.pins.map((p) => p.path + ":" + p.n + "  " + p.text)].join("\n\n"),
    );
  if (k === "patch") return download(t.id + ".patch", t.run.diff);
  if (k === "markdown" && ready(t, shop)) return download(t.id + ".md", markdown(t));
  if (d.toggle) t.pins[d.toggle].fold = !t.pins[d.toggle].fold;
  else if (d.remove) t.pins.splice(+d.remove, 1);
  else if (d.refresh) {
    const p = t.pins[d.refresh];
    p.text = line(p, files(t));
    p.fold = false;
    toast("Reference updated");
  } else if (k === "fold") {
    const fold = !t.pins.every((p) => p.fold);
    t.pins.forEach((p) => (p.fold = fold));
  } else if (k === "complete") t.complete = !t.complete;
  else if (k === "saveDraft" && ready(t, shop)) {
    t.draft = true;
    toast("Saved to Drafts");
  } else if (k === "All" || k === "New") filter = k;
  else if (d.diff) diffFile = d.diff;
  else return;
  save();
  draw();
});
dialog.onclose = () => dialog.replaceChildren();
route();
if (!offline) setInterval(() => tickets.filter((t) => t.run?.status === "running").forEach(refresh), 650);
