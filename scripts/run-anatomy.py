#!/usr/bin/env python3
"""Single-run anatomy: reads existing files only; makes no API calls and changes nothing.

  PYTHONPATH=eval eval/.venv/bin/python scripts/run-anatomy.py <attempt-dir> --out <output-dir>
  e.g.: ... eval/runs/dev-v1-qwen-cap100-aborted/rep-1/astropy__astropy-13579/1 --out /tmp/anatomy

The attempt dir must contain events.jsonl and record.json (and fp-out/raw.jsonl); two levels up is the run dir (proxy.jsonl, run.json).
Output: summary.md (all result numbers), tokens.csv, tokens.svg, steps.csv.
"""
import argparse
import gzip
import json
import math
import re
from collections import Counter
from pathlib import Path

PRICE = {"input": 1.8, "output": 10.8}  # CNY per million, qwen3.6-35b-a3b on Bailian Beijing (implementation notes 0.6)
# Bailian context cache (https://help.aliyun.com/zh/model-studio/context-cache): implicit cache hits are billed at 20% of the input price,
# explicit cache hits 10%, creation 125%. qwen3.6-35b-a3b does not support caching (implementation notes 0.6); the cache prices below are a hypothetical comparison only.
IMPLICIT, EXPLICIT_HIT, EXPLICIT_CREATE = 0.2, 0.1, 1.25
PYTEST_RX = re.compile(r"\b(pytest|tox)\b")
PROBE_RX = re.compile(r"\bpython3?\s+(-c\b|-\s|<<|\S+\.py\b)")
READ_CMD_RX = re.compile(r"\b(cat|sed\s+-n|head|tail|grep|rg|less|nl|awk)\b")


def load_jsonl(p: Path) -> list[dict]:
    return [json.loads(x) for x in p.read_text(encoding="utf-8").splitlines() if x.strip()]


def gold_info(iid: str, ts_path: Path | None) -> dict:
    from datasets import load_dataset  # reads the local cache only; use HF_HUB_OFFLINE=1 offline

    ts = json.loads(ts_path.read_text()) if ts_path else {"dataset": "SWE-bench/SWE-bench_Verified", "revision": None}
    row = next(r for r in load_dataset(ts["dataset"], split="test", revision=ts.get("revision")) if r["instance_id"] == iid)
    files = re.findall(r"^diff --git a/(\S+) b/", row["patch"], re.M)
    added = sum(1 for x in row["patch"].splitlines() if x.startswith("+") and not x.startswith("+++"))
    removed = sum(1 for x in row["patch"].splitlines() if x.startswith("-") and not x.startswith("---"))
    f2p = json.loads(row["FAIL_TO_PASS"]) if isinstance(row["FAIL_TO_PASS"], str) else row["FAIL_TO_PASS"]
    p2p = json.loads(row["PASS_TO_PASS"]) if isinstance(row["PASS_TO_PASS"], str) else row["PASS_TO_PASS"]
    return {"difficulty": row.get("difficulty"), "files": files, "added": added, "removed": removed,
            "fail_to_pass": len(f2p), "pass_to_pass": len(p2p), "problem_chars": len(row["problem_statement"])}


def out_text(ev: dict) -> str:
    o = ev.get("output") or {}
    if isinstance(o, dict):
        return "".join(c.get("text", "") for c in o.get("content", []) if isinstance(c, dict))
    return str(o)


def summarize_input(tool: str, inp: dict) -> str:
    if tool == "bash":
        return (inp.get("command") or "").replace("\n", " ⏎ ")[:120]
    return json.dumps(inp, ensure_ascii=False)[:120]


def code_step(tool: str, inp: dict, gold: list[str]) -> str:
    blob = json.dumps(inp, ensure_ascii=False)
    touches_gold = any(g in blob or Path(g).name in blob for g in gold)
    if tool in ("edit", "write"):
        return "edit"
    if tool == "bash" and PYTEST_RX.search(inp.get("command") or ""):
        return "test"  # actually runs the test suite
    if tool == "bash" and PROBE_RX.search(inp.get("command") or ""):
        return "probe"  # ad-hoc python -c / heredoc / script to probe behavior
    if touches_gold and (tool in ("read", "grep", "find") or (tool == "bash" and READ_CMD_RX.search(inp.get("command") or ""))):
        return "locate"
    return "explore"


def linfit(xs, ys):
    n = len(xs); mx = sum(xs) / n; my = sum(ys) / n
    sxx = sum((x - mx) ** 2 for x in xs); sxy = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    b = sxy / sxx; a = my - b * mx
    ss_res = sum((y - (a + b * x)) ** 2 for x, y in zip(xs, ys)); ss_tot = sum((y - my) ** 2 for y in ys)
    return a, b, 1 - ss_res / ss_tot


def svg(rows: list[dict], path: Path) -> None:
    w, h, pad = 760, 360, 50
    xs = [r["i"] for r in rows]; ys = [r["input"] for r in rows]
    mx, my = max(xs), max(ys) or 1
    pt = lambda x, y: (pad + (w - 2 * pad) * (x - 1) / max(mx - 1, 1), h - pad - (h - 2 * pad) * y / my)
    line = " ".join(f"{a:.1f},{b:.1f}" for a, b in (pt(x, y) for x, y in zip(xs, ys)))
    cum = 0; cl = []
    for x, y in zip(xs, ys):
        cum += y; cl.append((x, cum))
    cmax = cum or 1
    cline = " ".join(f"{a:.1f},{b:.1f}" for a, b in ((pt(x, 0)[0], h - pad - (h - 2 * pad) * c / cmax) for x, c in cl))
    path.write_text(
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" font-family="sans-serif" font-size="12">'
        f'<rect width="100%" height="100%" fill="white"/>'
        f'<line x1="{pad}" y1="{h-pad}" x2="{w-pad}" y2="{h-pad}" stroke="#888"/><line x1="{pad}" y1="{pad}" x2="{pad}" y2="{h-pad}" stroke="#888"/>'
        f'<polyline points="{line}" fill="none" stroke="#2a6fdb" stroke-width="2"/>'
        f'<polyline points="{cline}" fill="none" stroke="#d9822b" stroke-width="2" stroke-dasharray="5,4"/>'
        f'<text x="{pad}" y="{pad-15}">Input tokens per request (blue, left axis max {my:,}); cumulative input (orange dashed, max {cmax:,})</text>'
        f'<text x="{w-pad-60}" y="{h-pad+30}">Request no. 1-{mx}</text></svg>', encoding="utf-8")


SIM = 0.9  # similarity to an earlier step at or above this counts as a "near duplicate"


def tail_section(started: list[dict], steps: list[dict], start: int, out: Path) -> list[str]:
    """Debug tail: list steps from step `start` on, and detect "identical/similar test commands" and "similar edits"."""
    from difflib import SequenceMatcher

    def text(s: dict) -> str:
        inp = s.get("input") or {}
        return inp.get("command") if s["toolName"] == "bash" else json.dumps(inp, sort_keys=True, ensure_ascii=False)

    rows = []
    for k, (s, st) in enumerate(zip(started, steps), 1):
        dup, sim = None, 0.0
        if st["label"] in ("test", "probe", "edit", "loop"):
            for j in range(k - 1, 0, -1):  # find the most similar earlier step of the same kind
                if steps[j - 1]["tool"] != st["tool"]:
                    continue
                r = SequenceMatcher(None, text(started[j - 1]), text(s), autojunk=False).ratio()
                if r > sim:
                    dup, sim = j, r
        rows.append({**st, "dup_of": dup if sim >= SIM else None, "sim": round(sim, 3)})
    tail = [r for r in rows if r["step"] >= start]
    with (out / "tail.csv").open("w", encoding="utf-8") as f:
        f.write("step,tool,label,isError,out_chars,dup_of,sim,summary\n")
        for r in tail:
            f.write(f'{r["step"]},{r["tool"]},{r["label"]},{r["isError"]},{r["out_chars"]},{r["dup_of"] or ""},{r["sim"]},"{r["summary"].replace(chr(34), chr(39))}"\n')
    near = [r for r in tail if r["dup_of"]]
    tests = [r for r in tail if r["label"] in ("test", "probe", "loop") and r["tool"] == "bash"]
    edits = [r for r in tail if r["tool"] in ("edit", "write")]
    return ["", f"## 6. Debug tail (steps {start}-{len(rows)}, per step in tail.csv)", "",
            f"- {len(tail)} steps total: test and probe bash {len(tests)} (pytest {sum(1 for r in tail if r['label'] == 'test')}), edits {len(edits)} (errors {sum(1 for r in edits if r['isError'])}), other {len(tail) - len(tests) - len(edits)}",
            f"- Steps with similarity >= {SIM} to an earlier step of the same kind (near duplicates): {len(near)}",
            *[f"  - step {r['step']} {r['tool']} ({r['label']}) ~= step {r['dup_of']}, similarity {r['sim']}, output {r['out_chars']:,} chars: `{r['summary'][:70]}`" for r in near],
            f"- Output chars of test-type bash: total {sum(r['out_chars'] for r in tests):,}, errors {sum(1 for r in tests if r['isError'])}"]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("attempt_dir")
    ap.add_argument("--out", required=True)
    ap.add_argument("--taskset", default="eval/tasksets/dev-v1.json")
    ap.add_argument("--tail-from", type=int, default=19)
    a = ap.parse_args()
    d = Path(a.attempt_dir); run_dir = d.parent.parent.parent; out = Path(a.out); out.mkdir(parents=True, exist_ok=True)
    rec = json.loads((d / "record.json").read_text())
    ev = load_jsonl(d / "events.jsonl")
    iid = rec["instance_id"]
    done = d.parent / "done.json"
    attempts = len(json.loads(done.read_text())) if done.exists() else None
    reqs = [e for e in ev if e["type"] == "model.request.finished"]
    started = [e for e in ev if e["type"] == "tool.started"]
    finished = {e["callId"]: e for e in ev if e["type"] == "tool.finished"}
    proxy = load_jsonl(run_dir / "proxy.jsonl") if (run_dir / "proxy.jsonl").exists() else []
    other_attempts = [p for p in run_dir.glob("rep-*/*/*/events.jsonl") if p != d / "events.jsonl"]
    other_reqs = sum(1 for p in other_attempts for e in load_jsonl(p) if e["type"] == "model.request.finished")
    # new layout is under fp-out/, old layout in the attempt dir; pinned cases in eval/traces are gzip-compressed
    raw = next((p for p in (d / "fp-out" / "raw.jsonl", d / "fp-out" / "raw.jsonl.gz", d / "raw.jsonl", d / "raw.jsonl.gz") if p.exists()), None)
    raw_types = Counter()
    if raw:
        opener = gzip.open if raw.suffix == ".gz" else open
        for line in opener(raw, "rt", encoding="utf-8"):
            try:
                raw_types[json.loads(line).get("type", "?")] += 1
            except json.JSONDecodeError:
                raw_types["<bad line>"] += 1
    compaction = {k: v for k, v in raw_types.items() if "compact" in k.lower()}

    # per-turn tokens
    rows, prev = [], None
    for i, e in enumerate(reqs, 1):
        u = e.get("usage") or {}
        r = {"i": i, "stopReason": e.get("stopReason"), **{k: u.get(k, 0) for k in ("input", "cacheRead", "cacheWrite", "output", "reasoning")}}
        r["delta_input"] = r["input"] - (prev["input"] + prev["output"]) if prev else r["input"]
        rows.append(r); prev = r
    a0, slope, r2 = linfit([r["i"] for r in rows], [r["input"] for r in rows])
    with (out / "tokens.csv").open("w", encoding="utf-8") as f:
        cols = ["i", "stopReason", "input", "cacheRead", "cacheWrite", "output", "reasoning", "delta_input"]
        f.write(",".join(cols) + "\n")
        for r in rows:
            f.write(",".join(str(r[c]) for c in cols) + "\n")
    svg(rows, out / "tokens.svg")
    tin = sum(r["input"] + r["cacheRead"] + r["cacheWrite"] for r in rows); tout = sum(r["output"] for r in rows)
    list_cost = tin * PRICE["input"] / 1e6 + tout * PRICE["output"] / 1e6
    # hypothetical cache: each request prefix = previous request input + output (only new tool results are new)
    cacheable = sum(min(rows[k - 1]["input"] + rows[k - 1]["output"], rows[k]["input"]) for k in range(1, len(rows)))
    fresh = tin - cacheable
    implicit_cost = (fresh + cacheable * IMPLICIT) * PRICE["input"] / 1e6 + tout * PRICE["output"] / 1e6
    explicit_cost = (fresh * EXPLICIT_CREATE + cacheable * EXPLICIT_HIT) * PRICE["input"] / 1e6 + tout * PRICE["output"] / 1e6

    # open coding of the trajectory
    g = gold_info(iid, Path(a.taskset) if Path(a.taskset).exists() else None)
    seen, steps = set(), []
    for k, s in enumerate(started, 1):
        inp = s.get("input") or {}
        key = (s["toolName"], json.dumps(inp, sort_keys=True))
        label = "loop" if key in seen else code_step(s["toolName"], inp, g["files"])
        seen.add(key)
        fin = finished.get(s["callId"], {})
        steps.append({"step": k, "tool": s["toolName"], "label": label, "isError": fin.get("isError"),
                      "out_chars": len(out_text(fin)), "summary": summarize_input(s["toolName"], inp),
                      "touches_gold": any(x in json.dumps(inp) or Path(x).name in json.dumps(inp) for x in g["files"])})
    with (out / "steps.csv").open("w", encoding="utf-8") as f:
        f.write("step,tool,label,isError,out_chars,touches_gold,summary\n")
        for s in steps:
            f.write(f'{s["step"]},{s["tool"]},{s["label"]},{s["isError"]},{s["out_chars"]},{s["touches_gold"]},"{s["summary"].replace(chr(34), chr(39))}"\n')
    labels = Counter(s["label"] for s in steps)
    first_gold_read = next((s["step"] for s in steps if s["touches_gold"] and s["label"] in ("locate", "explore")), None)
    first_gold_edit = next((s["step"] for s in steps if s["touches_gold"] and s["label"] == "edit"), None)
    edits_gold = sorted({x for s in steps if s["label"] == "edit" for x in g["files"] if x in s["summary"] or Path(x).name in s["summary"]})
    top10 = sorted(steps, key=lambda s: -s["out_chars"])[:10]
    out_chars_total = sum(s["out_chars"] for s in steps)
    errs = [s for s in steps if s["isError"]]

    md = [f"# Run anatomy: {iid}", "",
          f"Source: `{d}`; run dir `{run_dir}`. Generated by `scripts/run-anatomy.py`.", "",
          "## 1. Counts", "",
          f"- Model requests (`model.request.finished`): {len(reqs)}; `tool.started`: {len(started)}; `tool.finished`: {len(finished)}, errors {len(errs)}",
          f"- record.json: `tool_calls` (intercept policy count)={rec['tool_calls']}, `requests`={rec['requests']}, failure_type=`{rec['failure_type']}`, grade `{rec.get('grade_status')}`",
          f"- Proxy log proxy.jsonl: {len(proxy)} lines (whole run); model requests from other attempts in the same run: {other_reqs}",
          f"- D10 attempt count (done.json): {attempts}",
          f"- Difference between `tool.started` and intercept count: {len(started) - rec['tool_calls']} (the intercept count only includes calls that went through the intercept callback)",
          f"- raw.jsonl event types: {dict(raw_types.most_common(12))}; compaction events: {compaction or 'none'}",
          "", "## 2. Per-turn tokens", "",
          f"- Linear fit of per-request input: intercept {a0:,.0f}, slope **{slope:,.0f} tokens/turn**, R^2 {r2:.3f}; first turn {rows[0]['input']:,}, last turn {rows[-1]['input']:,}",
          f"- Input is monotonically non-decreasing (no compaction or history truncation): {all(rows[k]['input'] >= rows[k-1]['input'] for k in range(1, len(rows)))}",
          f"- New input per turn (delta_input, ~= previous turn's tool results): median {sorted(r['delta_input'] for r in rows[1:])[len(rows)//2 - 1]:,}, max {max(r['delta_input'] for r in rows[1:]):,}",
          f"- Cumulative: input {tin:,} (cacheRead {sum(r['cacheRead'] for r in rows):,}), output {tout:,} (reasoning {sum(r['reasoning'] for r in rows):,})",
          "- Curve: `tokens.svg`; per turn: `tokens.csv`",
          "", "## 3. Cost", "",
          f"- List price (input {PRICE['input']}, output {PRICE['output']} CNY/million): **{list_cost:.2f} CNY** (input {tin*PRICE['input']/1e6:.2f}, output {tout*PRICE['output']/1e6:.2f})",
          f"- Hypothetical cacheable prefix {cacheable:,} tokens (each turn's prefix = previous turn input + output), new {fresh:,}",
          f"- At implicit cache pricing (hit {IMPLICIT:.0%}): {implicit_cost:.2f} CNY; at explicit cache pricing (hit {EXPLICIT_HIT:.0%}, create {EXPLICIT_CREATE:.0%}): {explicit_cost:.2f} CNY",
          "- Source: https://help.aliyun.com/zh/model-studio/context-cache ; qwen3.6-35b-a3b does not support caching (implementation notes 0.6, https://help.aliyun.com/zh/model-studio/qwen3-6-35b-a3b); the cache prices above are for comparison only, cacheRead is 0 for this run",
          "", "## 4. Trajectory coding", "",
          f"- Step labels: {dict(labels)} (rules: edit/write=edit; bash running pytest/tox=test; bash running python -c/heredoc/script=probe; reading/writing gold files=locate; tool+args identical to an earlier step=loop; everything else=explore)",
          f"- Total tool-result chars {out_chars_total:,} (~{out_chars_total//4:,} tokens)",
          "- 10 tool calls with the longest output:", "",
          "| Step | Tool | Label | Chars | Summary |", "|---|---|---|---|---|",
          *[f"| {s['step']} | {s['tool']} | {s['label']} | {s['out_chars']:,} | `{s['summary'][:80]}` |" for s in top10],
          "", f"- Failed tool calls: {len(errs)}, steps {[s['step'] for s in errs]}",
          "", "## 5. Task difficulty", "",
          f"- Dataset difficulty: `{g['difficulty']}`; problem statement {g['problem_chars']:,} chars",
          f"- Gold patch: {len(g['files'])} files {g['files']}, +{g['added']}/-{g['removed']} lines; FAIL_TO_PASS {g['fail_to_pass']}, PASS_TO_PASS {g['pass_to_pass']}",
          f"- Agent first read a gold file at step {first_gold_read}; first edited a gold file at step {first_gold_edit}; gold files edited: {edits_gold or 'none'}",
          ]
    md += tail_section(started, steps, a.tail_from, out)
    (out / "summary.md").write_text("\n".join(md) + "\n", encoding="utf-8")
    print("\n".join(md))


if __name__ == "__main__":
    main()
