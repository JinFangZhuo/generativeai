(() => {
  const $ = (q) => document.querySelector(q);
  const offline = location.protocol === "file:";
  if (location.pathname === "/console") {
    document.body.classList.add("live");
    document.querySelectorAll("[data-nav]").forEach((a) => (a.href = a.hash));
    const script = document.createElement("script");
    script.type = "module";
    script.src = "/app.js";
    document.body.append(script);
    return;
  }
  const r = window.report,
    all = [...r.failToPass, ...r.passToPass];
  const passed = (stage, n) => r[stage].tests[n] === "PASSED";
  const total = all.filter((n) => passed("after", n)).length;
  const kept = r.passToPass.filter((n) => passed("before", n) && passed("after", n)).length;
  const fixed = r.failToPass.filter((n) => !passed("before", n) && passed("after", n)).length;
  const valid = total === all.length && fixed === r.failToPass.length && kept === r.passToPass.length;
  const esc = (s) => String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  let n = 5,
    stage = "before",
    tab = "matrix",
    filter = "all",
    query = "",
    relation = false;
  $("#home").classList.add("active");
  if (offline)
    document
      .querySelectorAll("[data-nav]")
      .forEach((a) => (a.href = "http://127.0.0.1:5198/console" + a.hash));
  $("#repo-info").innerHTML =
    '<span class="pulse"></span>' +
    (offline ? "Offline case study" : "Local workspace") +
    '<div class="meta">SymPy &nbsp; / &nbsp; ' +
    r.base.slice(0, 8) +
    "</div>";
  $("#view").innerHTML =
    '<div class="top"><div>Case study <em>/</em> <b>SymPy</b> <em>/</em> #13877</div><button id="play"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="m10 8 6 4-6 4z"/></svg>Watch demo</button></div>' +
    '<section class="wrap"><div class="lead"><div><div class="kicker"><i></i>SWE-BENCH VERIFIED</div><h1>Why does SymPy return NaN instead of zero?</h1><div class="meta">' +
    r.id +
    " &nbsp; / &nbsp; base " +
    r.base.slice(0, 8) +
    "</div></div>" +
    '<a class="download" href="sympy-13877.patch" download><svg viewBox="0 0 24 24"><path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"/></svg>Download patch</a></div>' +
    '<div class="switches">' +
    [
      ["matrix", "Matrix explorer"],
      ["patch", "Code changes"],
      ["tests", "Test results"],
    ]
      .map(([k, t]) => '<button data-tab="' + k + '">' + t + "</button>")
      .join("") +
    '</div><div id="panel"></div>' +
    '<footer>Patch by Codex · Scripted replay in ForgePilot · Local pytest run <a href="engine.json" target="_blank">Engine log ↗</a></footer></section>' +
    '<dialog><button id="close" aria-label="Close">×</button><video controls playsinline></video></dialog>';
  const modal = $("dialog"),
    video = $("video");
  $("#play").onclick = () => {
    modal.showModal();
    if (!video.src) video.src = offline ? "../../demo/ForgePilot_MyVoice_EN.mp4" : "/film.mp4";
    video.play().catch(() => {});
  };
  modal.onclose = () => video.pause();
  $("#close").onclick = () => modal.close();
  const buttons = (arr, key, cur) =>
    arr
      .map(
        ([v, t]) =>
          "<button data-" + key + '="' + v + '" aria-pressed="' + (v === cur) + '">' + t + "</button>",
      )
      .join("");
  function value(i, j) {
    const symbol = j === 0 ? "" : (j === 1 ? "" : j) + "a";
    return symbol ? (i ? symbol + " + " + i : symbol) : i;
  }
  function matrix() {
    const old = r.before.values[n],
      current = r[stage].values[n];
    const fail = old !== "0" && stage === "before";
    return (
      '<div class="cols"><article class="paper"><header><h2>Input matrix</h2><div class="seg">' +
      buttons(
        [3, 4, 5, 6, 7, 8].map((x) => [x, x]),
        "n",
        n,
      ) +
      "</div></header>" +
      '<div id="field" class="' +
      (relation ? "relation" : "") +
      '"><div class="formula">M<sub>j,i</sub> = i + a · j</div>' +
      '<div id="matrix" style="--n:' +
      n +
      '">' +
      Array.from(
        { length: n * n },
        (_, idx) =>
          '<i data-row="' + Math.floor(idx / n) + '">' + value(idx % n, Math.floor(idx / n)) + "</i>",
      ).join("") +
      "</div></div>" +
      '<button id="proof" aria-pressed="' +
      relation +
      '"><span>' +
      (relation ? "Hide row highlights" : "Highlight related rows") +
      "</span> R₃ = 2R₂ − R₁</button></article>" +
      '<article class="result"><header><h2>Determinant</h2><div class="seg">' +
      buttons(
        [
          ["before", "Before"],
          ["after", "After"],
        ],
        "mode",
        stage,
      ) +
      "</div></header>" +
      '<div class="terminal ' +
      (fail ? "bad" : "good") +
      '"><div class="mono">M(' +
      n +
      ').det()</div><strong id="current">' +
      current.split(":")[0] +
      "</strong><div>" +
      (current.includes(":")
        ? current.split(": ")[1]
        : fail
          ? "Invalid result · Expected 0"
          : "Correct · Dependent rows") +
      "</div></div>" +
      '<div class="comparison"><div>Before <b id="old" class="' +
      (old === "0" ? "green" : "red") +
      '">' +
      old.split(":")[0] +
      "</b></div>" +
      '<div>After <b class="green">' +
      r.after.values[n] +
      "</b></div></div>" +
      "<p>Each row adds the same vector (a, …, a) to the previous row. For three or more rows, the determinant must be zero.</p></article></div>"
    );
  }
  function patch() {
    const lines = r.diff.split("\n").filter((s) => /^[+-][^+-]/.test(s));
    return (
      '<div class="cols"><article class="code"><header><h2>matrices.py</h2><span class="mono">+1 &nbsp; −1</span></header>' +
      '<div class="listing"><div class="mono file">sympy / matrices / matrices.py</div><div class="method">_eval_det_bareiss → entry</div>' +
      "<pre><span>208</span> <u>def</u> entry(i, j):\n<span>209</span>     ret = <small>…</small> / cumm\n<span>210</span>     <u>if not</u> ret.is_Atom:\n" +
      lines
        .map(
          (l, i) =>
            '<div class="' +
            (i ? "added" : "removed") +
            '"><span>211</span> ' +
            l[0] +
            "       " +
            esc(l.slice(1).trim()) +
            "</div>",
        )
        .join("") +
      '<span>212</span>     <u>return</u> ret</pre></div><a href="sympy-13877.patch" download>Download full diff ↓</a></article>' +
      '<article class="explain"><h2>The discarded return value</h2><p>During elimination, <code>cancel(ret)</code> returns a new expression. Reusing the original can make a zero expression look like a valid pivot.</p>' +
      '<div class="math"><span>Example · Simplifying an expression</span><strong>a(a + 1) − a² − a</strong><b>↓ &nbsp; cancel</b><strong>0</strong></div><p>Returning the simplified result lets the next step recognize zero.</p></article></div>'
    );
  }
  function tests() {
    return (
      '<div class="stats-row"><article><b class="green">' +
      total +
      " <small>/ " +
      all.length +
      "</small></b><span>Passing after the fix</span></article>" +
      "<article><b>" +
      fixed +
      "</b><span>Fixed</span></article><article><b>" +
      kept +
      "</b><span>Still passing</span></article></div>" +
      '<article class="testbox"><header><div class="seg">' +
      buttons(
        [
          ["all", "All"],
          ["fix", "Fixed"],
          ["keep", "Still passing"],
        ],
        "filter",
        filter,
      ) +
      "</div>" +
      '<input id="search" type="search" placeholder="Search tests" aria-label="Search tests"></header>' +
      '<div id="tests"><table><thead><tr><th>Test name</th><th>Before</th><th>After</th></tr></thead><tbody></tbody></table></div>' +
      '<div class="logs">pytest 7.4.4 · Python 3.8.19 <a href="before.txt" target="_blank">Baseline log ↗</a><a href="after.txt" target="_blank">Patched log ↗</a></div></article>'
    );
  }
  function rows() {
    const items = all.filter(
      (t) =>
        (filter === "all" || (filter === "fix" ? r.failToPass : r.passToPass).includes(t)) &&
        t.toLowerCase().includes(query.toLowerCase()),
    );
    const flag = (k, t) =>
      '<td><b class="' +
      (passed(k, t) ? "green" : "red") +
      '">' +
      (passed(k, t) ? "✓ Pass" : "× Fail") +
      "</b></td>";
    $("#tests tbody").innerHTML =
      items
        .map((t) => "<tr><td>" + esc(t) + "</td>" + flag("before", t) + flag("after", t) + "</tr>")
        .join("") || '<tr><td colspan="3">No matching tests</td></tr>';
    $("#tests").scrollTop = 0;
  }
  function show() {
    document
      .querySelectorAll("[data-tab]")
      .forEach((el) => el.setAttribute("aria-pressed", String(el.dataset.tab === tab)));
    $("#panel").innerHTML = { matrix, patch, tests }[tab]();
    if (tab === "tests") {
      $("#search").value = query;
      $("#search").oninput = (e) => {
        query = e.target.value;
        rows();
      };
      rows();
    }
  }
  $("#view").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const d = b.dataset;
    if (d.tab) tab = d.tab;
    else if (d.n) n = Number(d.n);
    else if (d.mode) stage = d.mode;
    else if (d.filter) filter = d.filter;
    else if (b.id === "proof") relation = !relation;
    else return;
    show();
    if (!d.tab)
      $(
        '#panel button[aria-pressed="true"]' +
          (d.n ? "[data-n]" : d.mode ? "[data-mode]" : d.filter ? "[data-filter]" : "#proof"),
      )?.focus({ preventScroll: true });
  });
  show();
})();
