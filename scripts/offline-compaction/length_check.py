#!/usr/bin/env python3
"""Distribution of final context length (with / without passed-back reasoning) and step count. Read-only.

  python3 -I scripts/offline-compaction/length_check.py [<arm.jsonl>]   # defaults to the 131k no-summary arm
"""
import json
import sys
from pathlib import Path

DEFAULT = Path(__file__).resolve().parents[2] / "eval/.cache/external/open-athena__swebench-context-compaction-ablation-2026-10-22/traces/qwen36/131k-16k-no-summary.jsonl"


def _q(xs, p):
    return sorted(xs)[int(p * (len(xs) - 1))]


def _usage(m):
    return m["extra"]["response"]["usage"]


def lengths(path) -> dict:
    """For each single-attempt trajectory, the prompt of the last request, and its value minus the reasoning tokens still retained; multi-attempt rows are dropped.
    Retained reasoning = reasoning_tokens of each assistant after the last user message before the last assistant, and before the last assistant
    (the chat template only retains reasoning after the last user, see external-trajectories-premises.md item 7)."""
    fin, fin_nr, steps, skipped = [], [], [], 0
    for line in open(path):
        r = json.loads(line)
        if len(r["attempts"]) != 1:
            skipped += 1
            continue
        msgs = r["attempts"][0]["trajectory"]["messages"]
        ai = [i for i, m in enumerate(msgs) if m.get("role") == "assistant"]
        if not ai:
            continue
        last = ai[-1]
        last_user = max(i for i in range(last) if msgs[i].get("role") == "user")
        kept = sum((_usage(msgs[i]).get("completion_tokens_details") or {}).get("reasoning_tokens") or 0 for i in ai[:-1] if i > last_user)
        p = _usage(msgs[last])["prompt_tokens"]
        fin.append(p); fin_nr.append(p - kept); steps.append(len(ai))
    return {"n": len(fin), "skipped_multi_attempt": skipped, "final_prompt": fin, "final_prompt_no_reasoning": fin_nr, "steps": steps}


def main():
    r = lengths(sys.argv[1] if len(sys.argv) > 1 else DEFAULT)
    n = r["n"]
    print(f"n={n} trajectories (skipped multi-attempt rows: {r['skipped_multi_attempt']})")
    for name, xs in [("final prompt tokens (as sent)", r["final_prompt"]),
                     ("final prompt tokens minus retained reasoning", r["final_prompt_no_reasoning"]),
                     ("steps (model requests)", r["steps"])]:
        print(f"{name}: p50={_q(xs, .5)} p90={_q(xs, .9)} p95={_q(xs, .95)} max={max(xs)}")
    for t in (65536, 131072):
        print(f"share with final (no-reasoning) > {t}: {sum(x > t for x in r['final_prompt_no_reasoning'])}/{n}")


if __name__ == "__main__":
    main()
