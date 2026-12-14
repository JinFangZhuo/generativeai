#!/usr/bin/env python3
"""Estimate the error of splitting tool output tokens out of "increment - completion_tokens": look at the residual distribution on steps with tiny tool output (<=80 characters), and compare against tool tokens estimated from characters. Read-only."""
from pathlib import Path
import json, sys, statistics as st

PATH = sys.argv[1] if len(sys.argv) > 1 else Path(__file__).resolve().parents[2] / "eval/.cache/external/open-athena__swebench-context-compaction-ablation-2026-10-22/traces/qwen36/131k-16k-no-summary.jsonl"  # defaults to the cache downloaded by fetch_data.py
res, ratio = [], []
for line in open(PATH):
    r = json.loads(line)
    for a in r["attempts"]:
        msgs = (a.get("trajectory") or {}).get("messages") or []
        prev = None
        for i, m in enumerate(msgs):
            if m.get("role") != "assistant": continue
            u = m["extra"]["response"]["usage"]
            if prev:
                between = msgs[prev[2] + 1:i]
                if [x.get("role") for x in between] == ["tool"]:
                    c = between[0].get("content") or ""
                    tool_tok = u["prompt_tokens"] - prev[0] - prev[1]
                    if len(c) <= 80: res.append(tool_tok)
                    elif 2000 <= len(c) < 10000: ratio.append(len(c) / max(1, tool_tok - 33))
            prev = (u["prompt_tokens"], u["completion_tokens"], i)
q = lambda xs, p: sorted(xs)[int(p * (len(xs) - 1))]
print(f"tiny tool steps n={len(res)}: residual (inc - completion) p10/p50/p90 = {q(res,.1)}/{q(res,.5)}/{q(res,.9)}")
print(f"tool outputs 2k-10k chars n={len(ratio)}: chars per token p10/p50/p90 = {q(ratio,.1):.2f}/{q(ratio,.5):.2f}/{q(ratio,.9):.2f}")
