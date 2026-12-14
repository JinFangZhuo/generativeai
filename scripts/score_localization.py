"""Scoring for the hard-task localization probe: the JSON (files / functions) in the agent's last reply compared with the files and functions changed by the gold patch.
docs/plans/2026-11-29-T2-baseline-and-hard-probe.md Task 2.
Usage: PYTHONPATH=eval eval/.venv/bin/python scripts/score_localization.py --run eval/runs/hard-v1-localize \
        --taskset eval/tasksets/hard-v1.json [--config eval/configs/qwen3.6-localize.yaml]
"""

import argparse
import json
import re
from pathlib import Path

NO_ANSWER = {"answered": False, "file_any": False, "file_all": False, "func_any": False}


def gold_files(patch: str) -> list[str]:
    return re.findall(r"^diff --git a/(\S+) b/", patch, flags=re.M)


def gold_functions(patch: str) -> set[str]:
    # shortcut: only looks at the column-0 def/class given by hunk headers (when a method is changed this usually yields only the class name), so changes at module level are missed; for precision, compare changed lines via the AST instead
    return set(re.findall(r"^@@ [^@]* @@.*?\b(?:def|class)\s+(\w+)", patch, flags=re.M))


def parse_answer(text: str) -> dict | None:
    """Search backwards for the last JSON object containing a files list (tolerates multiple lines, code-block wrapping, and leading explanatory text)."""
    dec = json.JSONDecoder()
    for i in range(len(text) - 1, -1, -1):
        if text[i] != "{":
            continue
        try:
            obj, _ = dec.raw_decode(text, i)
        except ValueError:
            continue
        if isinstance(obj, dict) and isinstance(obj.get("files"), list):
            return obj
    return None


def normalize(path: str) -> str:
    return path.removeprefix("/testbed/").removeprefix("./")


def score(answer: dict | None, patch: str) -> dict:
    if answer is None:
        return dict(NO_ANSWER)
    files = {normalize(str(p)) for p in answer.get("files", [])}
    funcs = answer.get("functions") or []
    funcs = [funcs] if isinstance(funcs, str) else funcs
    names = {seg for f in funcs for seg in str(f).split(".")}  # Class.method also matches a gold that gives only the class name
    gold = set(gold_files(patch))
    return {"answered": True, "file_any": bool(files & gold), "file_all": gold <= files,
            "func_any": bool(names & gold_functions(patch))}


def last_attempt(run: Path, iid: str) -> Path | None:
    dirs = [p.parent for p in run.glob(f"**/{iid}/*/record.json")]
    return max(dirs, key=lambda p: int(p.name)) if dirs else None


def score_run(run: Path, instance_ids: list[str], patches: dict[str, str]) -> list[dict]:
    """One row per task; a missing record is no_record. Answers are parsed only for empty_patch (normal finish with read-only tools); truncation, timeout, etc. all count as unanswered."""
    rows = []
    for iid in instance_ids:
        row = {"instance_id": iid, "failure_type": "no_record", "tool_calls": 0, "tool_starts": 0, "usage": None, **NO_ANSWER}
        d = last_attempt(run, iid)
        try:
            rec = json.loads((d / "record.json").read_text(encoding="utf-8"))
            events = [json.loads(l) for l in (d / "events.jsonl").read_text(encoding="utf-8").splitlines() if l.strip()]
        except (TypeError, OSError, ValueError):  # d is None, or the file is missing or corrupt
            rows.append(row)
            continue
        texts = [e["text"] for e in events if e.get("type") == "message.completed"]
        row.update(failure_type=rec.get("failure_type", "unknown"), tool_calls=rec.get("tool_calls", 0), usage=rec.get("usage"),
                   tool_starts=sum(e.get("type") == "tool.started" for e in events))  # includes calls with unknown tool names that don't count toward the limit
        if row["failure_type"] == "empty_patch" and texts:
            row.update(score(parse_answer(texts[-1]), patches[iid]))
        rows.append(row)
    return rows


def main() -> None:
    a = argparse.ArgumentParser()
    a.add_argument("--run", required=True, type=Path)
    a.add_argument("--taskset", required=True, type=Path)
    a.add_argument("--config", default="eval/configs/qwen3.6-localize.yaml", type=Path)
    args = a.parse_args()
    from datasets import load_dataset
    from forgepilot_eval.config import load_config
    cfg = load_config(args.config)
    ts = json.loads(args.taskset.read_text(encoding="utf-8"))
    patches = {r["instance_id"]: r["patch"] for r in load_dataset(ts["dataset"], split="test", revision=ts["revision"])}
    rows = score_run(args.run, ts["instance_ids"], patches)
    p = cfg.price
    for r in rows:
        print(f"{r['instance_id']:<36} answered={r['answered']!s:<5} file_any={r['file_any']!s:<5} file_all={r['file_all']!s:<5} "
              f"func={r['func_any']!s:<5} calls={r['tool_calls']} (tool.started {r['tool_starts']}) end={r['failure_type']}")
    ran = [r for r in rows if r["usage"]]
    cost = sum((u["input"] + u["cacheRead"] + u["cacheWrite"]) * p["input_per_m"] + u["output"] * p["output_per_m"]
               for u in (r["usage"] for r in ran)) / 1e6  # same as forgepilot_eval.report.actual_cost, but only the last attempt
    n = len(rows)
    print(f"\n{n} tasks in total (no record {sum(r['failure_type'] == 'no_record' for r in rows)}): answered {sum(r['answered'] for r in rows)}, "
          f"file hit any {sum(r['file_any'] for r in rows)}, all {sum(r['file_all'] for r in rows)}, function hit {sum(r['func_any'] for r in rows)}; "
          f"mean calls {sum(r['tool_calls'] for r in ran) / max(len(ran), 1):.1f}; cost {cost:.4f} CNY (last attempt; total cost including retries is in summary.json)")


if __name__ == "__main__":
    main()
