"use strict";
const $ = (s) => document.querySelector(s);
const { filesFor, search, stale, line, ready, markdown } = TicketTools;
const offline = location.protocol === "file:";
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
const dbKey = "forgepilot.tickets.v1";
const example =
  "Checkout charges $240 before tax on a $250 order with a 10% coupon. The customer should pay $225.";
const seed = [
  {
    id: "FP-103",
    kind: "review",
    repo: "buggy-shop",
    priority: "Medium",
    title: "Check how tax is applied at checkout",
    description:
      "Trace the path from the cart subtotal to the final charge. Document when the tax rate is applied.",
  },
  {
    id: "FP-102",
    kind: "coupon",
    repo: "buggy-shop",
    priority: "High",
    title: "Review an incomplete coupon repair",
    description: example,
    run: labRuns[0],
    archive: true,
  },
  {
    id: "FP-101",
    kind: "sympy",
    repo: "SymPy",
    priority: "Medium",
    title: "Investigate a determinant error in symbolic matrices",
  },
  {
    id: "FP-100",
    kind: "coupon",
    repo: "buggy-shop",
    priority: "High",
    title: "Inspect the verified checkout patch",
    description: example,
    run: labRuns[1],
    archive: true,
  },
].map((t) => ({ pins: [], notes: "", ...t }));
let tickets = seed,
  storageEnabled = true;
try {
  const stored = JSON.parse(localStorage.getItem(dbKey) || "null");
  if (stored !== null) {
    if (
      !Array.isArray(stored) ||
      !stored.every((t) => t && typeof t.id === "string" && Array.isArray(t.pins))
    )
      throw Error("Invalid ticket data");
    tickets = stored;
  }
} catch {
  storageEnabled = false;
  queueMicrotask(() => toast("Saved tickets unavailable. Using a temporary session."));
}
let ticket,
  tab,
  query = "",
  path = "cart.py",
  lineNo = 0,
  filter = "New",
  diffFile = "",
  scope = "queue",
  term = "",
  lock = false;
const dialog = $("#dialog"),
  view = $("#view");
function save() {
  if (!storageEnabled) return;
  try {
    localStorage.setItem(dbKey, JSON.stringify(tickets));
  } catch {
    storageEnabled = false;
    toast("Storage full. Changes will last only for this session.");
  }
}
function toast(msg) {
  const e = $("#toast");
  e.textContent = msg;
  e.hidden = false;
  clearTimeout(toast.timeout);
  toast.timeout = setTimeout(() => (e.hidden = true), 2400);
}
function link(key, text, style = "") {
  return `<button type="button" class="${style}" data-do="${key}">${text}</button>`;
}
function download(name, data) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([data], { type: "text/plain;charset=utf-8" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  toast("Downloaded " + name);
}
const files = (t) => t.sources || filesFor(shop, t.run);
const outdated = (t) => t.pins.filter((p) => stale(p, files(t))).length;
const verified = (t) => t.run?.status === "fixed";
const status = (t) =>
  t.kind === "sympy"
    ? "Saved case"
    : t.run?.status === "running"
      ? t.run.pending
        ? "Approval needed"
        : "Running"
      : t.draft
        ? "Ready for review"
        : t.complete
          ? "Reviewed"
          : verified(t)
            ? "Verified"
            : t.run
              ? "Needs attention"
              : t.pins.length || t.notes
                ? "In progress"
                : "Open";
const pill = (t) =>
  `<span class="pill ${["Verified", "Ready for review", "Reviewed"].includes(status(t)) ? "green" : t.run?.pending || status(t) === "Needs attention" ? "amber" : ""}">${status(t)}</span>`;
const count = (tests) => Object.values(tests).filter((v) => v === "pass").length;
const nav = (id, icon, title, n = "") =>
  `<a class="${scope === id ? "active" : ""}" href="#${id}"><svg viewBox="0 0 24 24"><path d="${icon}"/></svg>${title}<small>${n}</small></a>`;
function sidebar() {
  $("#nav").innerHTML =
    "<label>Workspace</label>" +
    nav("queue", "M3 5h18v14H3zM3 13h5l2 3h4l2-3h5", "Tickets", tickets.length) +
    nav(
      "running",
      "M3 13h4l3-9 4 16 3-7h4",
      "Active runs",
      tickets.filter((t) => t.run?.status === "running").length,
    ) +
    nav(
      "drafts",
      "M7 4v13M17 20V9q0-4-5-4M9 8 12 5l-3-3M4 18a3 3 0 1 0 6 0a3 3 0 1 0-6 0",
      "Drafts",
      tickets.filter((t) => t.draft).length,
    ) +
    '<label>Tools</label><a href="lab.html">Checkout lab ↗</a><a href="index.html">SymPy explorer ↗</a>' +
    (offline
      ? ""
      : '<a href="console#/new">New agent run ↗</a><a href="console#/traces">Eval traces ↗</a>');
  $("#connection").textContent = offline ? "Offline workspace" : "Local workspace";
}
function route() {
  const [id, section] = location.hash.slice(1).split("/");
  if (ticket?.id !== id) {
    query = "";
    path = "cart.py";
    lineNo = 0;
    filter = "New";
    diffFile = "";
  }
  ticket = tickets.find((t) => t.id === id);
  if (ticket?.kind === "sympy") {
    location.replace("index.html");
    return;
  }
  scope = ["running", "drafts"].includes(id) ? id : "queue";
  tab = section || "issue";
  term = "";
  if (ticket && tab === "draft" && !ready(ticket, shop)) tab = "notes";
  draw();
}
function go(key) {
  if (location.hash === "#" + key) route();
  else location.hash = key;
}
window.addEventListener("hashchange", route);
function queue() {
  const title = { queue: "Tickets", running: "Active runs", drafts: "Pull request drafts" }[scope];
  $("#crumb").textContent = "Workspace  /  " + title;
  view.innerHTML = `<div class="between"><h1>${title}</h1>${link("new", "＋ New ticket", "primary")}</div>
 <div class="toolbar"><input id="search" placeholder="Search by ticket, repository or title" aria-label="Search tickets">
 <select id="state" aria-label="Status"><option>All statuses</option>${[...new Set(tickets.map(status))].map((s) => "<option>" + s + "</option>").join("")}</select></div>
 <article id="inbox"></article><p class="fine">Tickets, notes and drafts are saved in this browser.</p>`;
  $("#search").oninput = (e) => {
    term = e.target.value.toLowerCase();
    rows();
  };
  $("#state").onchange = rows;
  rows();
}
function rows() {
  const list = tickets.filter(
    (t) =>
      (scope === "queue" || (scope === "drafts" ? t.draft : t.run?.status === "running")) &&
      (t.title + " " + t.repo + " " + t.id).toLowerCase().includes(term) &&
      ($("#state").selectedIndex === 0 || status(t) === $("#state").value),
  );
  $("#inbox").innerHTML =
    `<div class="ticket head"><span>Ticket</span><span>Title</span><span>Repository</span><span>Priority</span><span>Status</span></div>` +
    (list
      .map(
        (t) =>
          `<a class="ticket" href="${t.kind === "sympy" ? "index.html" : "#" + t.id + (scope === "drafts" ? "/draft" : scope === "running" ? "/run" : "")}"><code>${t.id}</code><b>${esc(t.title)}</b><span class="repo">${t.repo}</span><span class="priority ${t.priority}">${t.priority}</span>${pill(t)}</a>`,
      )
      .join("") || '<p class="empty">No tickets in this view.</p>');
}
function newTicket() {
  dialog.className = "";
  dialog.innerHTML = `<form id="newForm"><div class="between"><h2>New ticket</h2>${link("close", "×", "plain")}</div>
 <label>Work type<select id="kind"><option value="review">Code review · buggy-shop</option><option value="coupon">Coupon repair · scripted agent</option><option value="local">Code review · my files</option></select></label>
 <label id="pick" hidden>Source files<input type="file" id="sourceFiles" multiple><small>Up to 220 KB of text. Copies stay in this browser until you delete the ticket.</small></label>
 <label>Title<input id="title" required maxlength="104" placeholder="What needs attention?"></label>
 <label>Description<textarea id="desc" required rows="3" maxlength="2400" placeholder="Describe the issue or review task"></textarea></label>
 <label>Priority<select id="priority"><option>Medium</option><option>High</option><option>Low</option></select></label>
 <div class="between"><span class="fine" id="repoLabel">Local workspace · buggy-shop</span><button class="primary" type="submit">Create ticket</button></div></form>`;
  $("#kind").onchange = () => {
    const preset = $("#kind").value === "coupon",
      local = $("#kind").value === "local";
    $("#pick").hidden = !local;
    $("#sourceFiles").required = local;
    $("#repoLabel").textContent = local ? "Local workspace · my files" : "Local workspace · buggy-shop";
    $("#title").value = preset ? "Fix the percentage coupon overcharge" : "";
    $("#desc").value = preset ? example : "";
    $("#desc").readOnly = preset;
  };
  $("#newForm").onsubmit = async (e) => {
    e.preventDefault();
    const title = $("#title").value.trim(),
      description = $("#desc").value.trim();
    if (!title || !description) {
      $("#title").value = title;
      $("#desc").value = description;
      return $("#newForm").reportValidity();
    }
    const kind = $("#kind").value,
      priority = $("#priority").value;
    const form = e.currentTarget,
      submit = form.querySelector("[type=submit]");
    submit.disabled = true;
    try {
      const sources = kind === "local" ? await readSources($("#sourceFiles").files) : null;
      if (!dialog.open || form !== $("#newForm")) return;
      const id = "FP-" + (1 + Math.max(...tickets.map((t) => +t.id.slice(3))));
      tickets.unshift({
        id,
        title,
        description,
        kind: sources ? "review" : kind,
        repo: sources ? "My files" : "buggy-shop",
        sources,
        priority,
        pins: [],
        notes: "",
      });
      try {
        save();
      } catch (e) {
        tickets.shift();
        throw e;
      }
      dialog.close();
      query = "";
      path = "cart.py";
      lineNo = 0;
      go(id);
    } catch (err) {
      let warning = form.querySelector("[role=alert]");
      if (!warning) {
        warning = document.createElement("p");
        warning.role = "alert";
        warning.className = "red";
        form.append(warning);
      }
      warning.textContent = err.message;
    } finally {
      submit.disabled = false;
    }
  };
  dialog.showModal();
}
function draw() {
  sidebar();
  if (!ticket) return queue();
  const t = ticket,
    r = t.run,
    active = r?.status === "running",
    changed = outdated(t);
  $("#crumb").innerHTML = `<a href="#queue">Tickets</a> <i>/</i> ${t.id} <i>/</i> ${t.repo}`;
  const sections = [
    ["issue", "Overview"],
    ["code", "Code"],
    ["notes", "Notebook", changed ? "! " + changed : t.pins.length],
  ];
  if (t.kind === "coupon") {
    sections.push(["run", "Agent", r?.pending ? "1" : ""]);
    if (r?.checks?.length) sections.push(["tests", "Tests"], ["changes", "Changes"]);
    if (verified(t)) sections.push(["draft", "PR draft"]);
  }
  if (!sections.some(([k]) => k === tab)) tab = "issue";
  const action = active
    ? link("run", "Review run →", "primary")
    : t.kind === "review"
      ? changed
        ? link("notes", "Check stale references", "warn")
        : link("complete", t.complete ? "Reopen review" : "Mark reviewed")
      : verified(t)
        ? changed
          ? link("notes", changed + " stale reference →", "warn")
          : link("draft", t.draft ? "Open draft" : "Prepare PR", "primary")
        : link(
            "start",
            offline ? "Load saved repair" : r ? "Retry repair" : "▶ &nbsp; Start repair",
            "primary",
          );
  view.innerHTML = `<div class="between"><div><div class="row">${pill(t)} <span class="priority ${t.priority}">${t.priority} priority</span></div><h1>${esc(t.title)}</h1></div>${action}</div>
 <div class="tabs">${sections.map(([k, title, n]) => `<a class="${tab === k ? "selected" : ""}" href="#${t.id}/${k}">${title}${n ? "<small>" + n + "</small>" : ""}</a>`).join("")}</div><div id="body"></div>`;
  const fns = {
    issue: issueView,
    code: codeView,
    notes: notesView,
    run: runView,
    tests: testsView,
    changes: changesView,
    draft: draftView,
  };
  fns[tab](t, r);
  if (t.sources && tab === "issue") localSources(t);
}
function issueView(t, r) {
  $("#body").innerHTML = `<div class="grid"><article><h2>Ticket details</h2><p>${esc(t.description)}</p>
 ${t.kind === "coupon" ? '<div class="costs"><div>Expected<b>$225.00</b></div><div>Checkout<b>$240.00</b></div><div>Overcharge<b class="red">$15.00</b></div></div>' : ""}
 ${link("code", "Search repository →")}</article>
 <article class="ink"><label>${t.kind === "coupon" ? "Repair" : "Review"} workspace</label><h2>${t.repo}</h2>
 <p>${t.kind === "coupon" ? "Scripted agent · isolated checkout copy<br>Reads allowed · writes require approval" : "Browse the repository, pin lines and export your review notes."}</p>
 ${t.kind === "coupon" ? '<a href="lab.html">Try the coupon simulator ↗</a>' : link("notes", "Review notes →")}
 ${t.sources ? '<p><label>Update files<input type="file" id="replace" multiple></label>Matching filenames replace the saved copies.</p>' + link("delete", "Delete local ticket") : ""}
 ${r ? "<p>Run " + esc(r.id) + " · " + esc(status(t)) + "</p>" : ""}</article></div>`;
}
function codeView(t) {
  $("#body").innerHTML =
    `<div class="grid codegrid"><article class="files"><input id="lookup" placeholder="Search file contents" aria-label="Search code" value="${esc(query)}"><div id="hits"></div></article><article class="ink codebox" id="source"></article></div>`;
  $("#lookup").oninput = (e) => {
    query = e.target.value;
    hits();
  };
  hits();
  source();
}
function hits() {
  const data = files(ticket),
    results = search(data, query);
  $("#hits").innerHTML = query.trim()
    ? `<p>${results.length} matches · ${new Set(results.map((r) => r.path)).size} files</p>` +
      results
        .slice(0, 25)
        .map(
          (r) =>
            `<button data-path="${r.path}" data-line="${r.n}"><b>${r.path}:${r.n}</b><code>${esc(r.text.trim())}</code></button>`,
        )
        .join("")
    : "<p>Repository files</p>" +
      Object.keys(data)
        .map((file) => `<button data-path="${file}">${file}</button>`)
        .join("");
}
function source() {
  const t = ticket,
    data = files(t);
  if (!Object.hasOwn(data, path)) {
    path = Object.keys(data)[0];
    lineNo = 0;
  }
  $("#source").innerHTML =
    `<div class="between"><h2>${path}</h2><small>${verified(t) ? "Working copy" : "Base snapshot"}</small></div><div id="lines">` +
    data[path]
      .split("\n")
      .map((txt, i) => {
        const pinned = t.pins.some((p) => p.path === path && p.n === i + 1);
        return `<div class="line ${i + 1 === lineNo ? "focus" : ""}"><button title="Pin line ${i + 1}" data-pin="${i + 1}">${pinned ? "✓" : "+"}</button><i>${i + 1}</i><code>${esc(txt)}</code></div>`;
      })
      .join("") +
    "</div><small>＋ Pin a line to this ticket’s notebook</small>";
  const target = $("#lines .focus");
  if (target) $("#lines").scrollTop = target.offsetTop - 110;
}
function notesView(t) {
  const data = files(t);
  $("#body").innerHTML =
    `<div class="grid"><article><div class="between"><h2>Pinned code</h2>${t.pins.length ? link("fold", t.pins.every((p) => p.fold) ? "Expand all" : "Collapse all") : ""}</div>` +
    (t.pins
      .map(
        (
          p,
          i,
        ) => `<div class="pin"><div class="between"><b>${p.path}:${p.n}</b><div class="row">${stale(p, data) ? '<small class="red">Out of date</small>' : ""}<button data-toggle="${i}">${p.fold ? "Restore" : "Fold"}</button><button aria-label="Remove reference" data-remove="${i}">×</button></div></div>
 ${p.fold && !stale(p, data) ? "" : "<pre>" + esc(p.text.trim()) + "</pre>"}
 ${line(p, data) === undefined ? "<p>This line has been removed. Remove the reference or pin a replacement.</p>" : stale(p, data) ? `<pre class="add">${esc(line(p, data)?.trim())}</pre><button data-refresh="${i}">Refresh reference</button>` : ""}</div>`,
      )
      .join("") || "<p>Pin a line from Code to keep it here.</p>") +
    `</article><article><h2>Review notes</h2><textarea id="note" rows="5" maxlength="3000" placeholder="Record an observation for the reviewer">${esc(t.notes)}</textarea><div class="between">${link("exportNotes", "Export notes")}<small id="saved">Saved locally</small></div></article></div>`;
  $("#note").oninput = (e) => {
    t.notes = e.target.value;
    save();
    $("#saved").textContent = "✓ Saved locally";
  };
}
async function readSources(selection) {
  const items = Array.from(selection);
  if (!items.length || items.reduce((sum, f) => sum + f.size, 0) > 220 * 1024)
    throw Error("Select up to 220 KB of plain text source files.");
  const src = Object.create(null);
  for (const f of items) {
    if (!/^[\w .-]+\.[a-z0-9]+$/i.test(f.name) || Object.hasOwn(src, f.name))
      throw Error("Use distinct filenames with letters, numbers, spaces, dots, underscores or hyphens.");
    const text = await f.text();
    if (text.includes("\0") || text.split("\n").length > 4000)
      throw Error("Choose text files with up to 4,000 lines each.");
    src[f.name] = text.replace(/\r\n?/g, "\n");
  }
  return src;
}
function localSources(t) {
  const pick = $("#replace");
  if (!pick) return;
  pick.onchange = async () => {
    const old = t.sources,
      wasComplete = t.complete;
    try {
      const updates = await readSources(pick.files);
      const merged = { ...old, ...updates };
      if (new Blob(Object.values(merged)).size > 220 * 1024)
        throw Error("The ticket exceeds 220 KB of source text.");
      t.sources = merged;
      t.complete = false;
      save();
      draw();
      toast("Updated the local copy. " + outdated(t) + " out of date.");
    } catch (e) {
      t.sources = old;
      t.complete = wasComplete;
      toast(e.message);
    }
  };
}
