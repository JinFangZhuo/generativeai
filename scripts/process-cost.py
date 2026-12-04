#!/usr/bin/env python3
"""T2 process-cost measurement; writes CSV to stdout. Read-only: changes neither the repo nor run artifacts.

  python3 scripts/process-cost.py tasks [--ledger <progress.md>] [--since 15b3f77]
  python3 scripts/process-cost.py phases eval/runs/<run-name> [...]

tasks: from git log --numstat, compute per-subtask commit count, wall clock, and code/test/doc lines; from the execution ledger, compute fix rounds and issues caught in review.
  Attribution: a commit whose subject contains "T2-N" goes to N; others go to the N of the next "plan tick T2-N" commit; commits after the last tick go to the last task.
  span_h = time from the task's first to last commit; elapsed_h = time from the previous task's tick commit to this task's tick commit (including time waiting on the author).
  rounds = max R of "fix round R/5" in the ledger; review_fixed = sum of "X addressed" across rounds (issues found by review and ponytail and resolved through fixes).
phases: compute per-phase durations (seconds) of a run from file times and event times in the run directory.
"""
import argparse
import csv
import json
import re
import subprocess
import sys
from collections import defaultdict
from datetime import datetime
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
LEDGER = REPO / ".superpowers/sdd/2026-11-25-T2-eval-framework/progress.md"
TAG = re.compile(r"T2-(\d+b?)")
# Existing commit subjects and the ledger are written in Chinese; the "plan tick" phrase and the
# full-width colon/parenthesis are matched via \u escapes so behavior is unchanged.
TICK = re.compile(r"\u8ba1\u5212\u52fe\u9009 T2-(\d+b?)")
ROUND = re.compile(r"^- (?:Task |T2-)(\d+b?(?:~\d+)?)[\uff1a:\s]*fix round (\d+)/5\s*[\uff08(](\d+) addressed", re.M)
# T2-14 has no separate plan-tick commit, so its last commit is the boundary. shortcut: hand-written boundary; remove once every task has a tick commit
EXTRA_TICKS = {"fcf03d3": "14"}


def kind(path: str) -> str:
    if re.search(r"(^|/)tests?/|(^|/)test_[^/]*\.py$|\.test\.ts$", path):
        return "test"
    if path.endswith(".md") or path.startswith("docs/"):
        return "doc"
    if re.search(r"\.(py|ts|mjs|js|sh)$", path):
        return "code"
    return "other"  # config, task sets, workflows, etc.


def commits(since: str) -> list[dict]:
    out = subprocess.run(["git", "-C", str(REPO), "log", "--reverse", "--numstat", "--format=%x00%h%x09%at%x09%s",
                          f"{since}..HEAD"], capture_output=True, text=True, check=True).stdout
    res = []
    for block in out.split("\0")[1:]:
        head, *rest = block.strip("\n").split("\n")
        sha, at, subject = head.split("\t", 2)
        lines = defaultdict(int)
        for r in rest:
            if not r.strip():
                continue
            add, dele, path = r.split("\t", 2)
            if add == "-":  # binary file
                continue
            k = kind(path)
            lines[f"{k}_add"] += int(add)
            lines[f"{k}_del"] += int(dele)
        res.append({"sha": sha, "at": int(at), "subject": subject, "lines": lines})
    return res


def assign(cs: list[dict]) -> tuple[dict, dict]:
    """Return {task: [commits]} and {task: tick commit time}."""
    by_task, ticks, pending, last = defaultdict(list), {}, [], None
    for c in cs:
        tick = TICK.search(c["subject"])
        n = tick.group(1) if tick else EXTRA_TICKS.get(c["sha"])
        tag = TAG.search(c["subject"])
        if n:
            by_task[n] += pending + [c]
            pending, last = [], n
            ticks.setdefault(n, c["at"])  # if a task is ticked more than once, use the first
        elif tag:
            by_task[tag.group(1)].append(c)
        else:
            pending.append(c)
    if pending and last:
        by_task[last] += pending
    return by_task, ticks


def rounds(ledger: Path) -> dict:
    res = defaultdict(lambda: [0, 0])
    for t, r, x in ROUND.findall(ledger.read_text(encoding="utf-8")):
        res[t][0] = max(res[t][0], int(r))
        res[t][1] += int(x)
    return res


def order(t: str) -> tuple:
    m = re.match(r"(\d+)(b?)(?:~(\d+))?", t)
    return int(m.group(1)), m.group(2), m.group(3) or ""


def tasks(a) -> None:
    by_task, ticks = assign(commits(a.since))
    rr = rounds(Path(a.ledger))
    cols = ["task", "commits", "span_h", "elapsed_h", "code_add", "code_del", "test_add", "test_del",
            "doc_add", "doc_del", "other_add", "other_del", "rounds", "review_fixed", "note"]
    w = csv.DictWriter(sys.stdout, cols)
    w.writeheader()
    tick_order = sorted(ticks, key=lambda t: ticks[t])
    for t in sorted(set(by_task) | set(rr), key=order):
        cs = by_task.get(t, [])
        row = {c: "" for c in cols}
        row["task"] = f"T2-{t}"
        if cs:
            lines = defaultdict(int)
            for c in cs:
                for k, v in c["lines"].items():
                    lines[k] += v
            row.update({k: lines.get(k, 0) for k in cols if k.endswith(("_add", "_del"))})
            row["commits"] = len(cs)
            row["span_h"] = round((max(c["at"] for c in cs) - min(c["at"] for c in cs)) / 3600, 2)
        if t in ticks:
            i = tick_order.index(t)
            prev = ticks[tick_order[i - 1]] if i else min(c["at"] for c in cs)
            row["elapsed_h"] = round((ticks[t] - prev) / 3600, 2)
        if "~" in t:
            row["note"] = "combined fix rounds; ledger columns only"
        elif t in ("6", "7", "8", "9"):
            row["note"] = "fix rounds counted in the T2-6~9 row"
        if t in rr:
            row["rounds"], row["review_fixed"] = rr[t]
        elif cs and t not in ("6", "7", "8", "9"):
            row["rounds"], row["review_fixed"] = 0, 0
        w.writerow(row)


def ts(iso: str) -> float:
    return datetime.fromisoformat(iso.replace("Z", "+00:00")).timestamp()


def phases(a) -> None:
    cols = ["run", "attempt_dir", "setup_s", "prep_s", "agent_s", "extract_s", "grade_s", "total_s",
            "agent_pct", "prep_pct", "grade_pct"]
    w = csv.DictWriter(sys.stdout, cols)
    w.writeheader()
    for run in map(Path, a.runs):
        for rec_path in sorted(run.glob("**/record.json")):
            d = rec_path.parent
            ev = [json.loads(x) for x in (d / "events.jsonl").read_text(encoding="utf-8").splitlines() if x.strip()]
            started = next(e["at"] for e in ev if e["type"] == "run.started")
            reports = sorted(d.glob("grade/*/report.json"))
            t_models = (d / "fp-out" / "models.json").stat().st_mtime  # the container starts only after models.json is written
            t_patch = (d / "patch.diff").stat().st_mtime  # written after extracting the patch and removing the container
            t_graded = reports[-1].stat().st_mtime if reports else t_patch
            agent = json.loads(rec_path.read_text(encoding="utf-8"))["wall_s"]
            p = {
                # proxy startup etc. (dataset download happens before the dir is created, so not included); Linux has no creation time, so 0
                "setup_s": t_models - getattr(run.stat(), "st_birthtime", t_models),
                "prep_s": ts(started) - t_models,  # container start + valid baseline + truncation and self-check + runner startup
                "agent_s": agent,
                "extract_s": t_patch - ts(ev[-1]["at"]),  # extract patch + remove container
                "grade_s": t_graded - t_patch,  # grading in a fresh container (including regrades)
            }
            total = sum(p.values())
            w.writerow({"run": run.name, "attempt_dir": str(d.relative_to(run)),
                        **{k: round(v, 1) for k, v in p.items()}, "total_s": round(total, 1),
                        "agent_pct": round(100 * agent / total), "prep_pct": round(100 * p["prep_s"] / total),
                        "grade_pct": round(100 * p["grade_s"] / total)})


def main() -> None:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    t = sub.add_parser("tasks")
    t.add_argument("--ledger", default=str(LEDGER))
    t.add_argument("--since", default="15b3f77")  # T1 wrap-up commit, the last one before T2
    ph = sub.add_parser("phases")
    ph.add_argument("runs", nargs="+")
    a = ap.parse_args()
    tasks(a) if a.cmd == "tasks" else phases(a)


if __name__ == "__main__":
    main()
