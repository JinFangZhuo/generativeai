#!/usr/bin/env python3
"""Context growth and per-call tool output length (step two, items 2 and 7). Read-only; outputs JSON to stdout.

  python3 -I scripts/offline-compaction/growth.py [<arm.jsonl or mercor directory> ...]   # default: open-athena 131k and 65k arms + 267 mercor trajectories

One record per model request:
- prompt: the prompt_tokens of that request (mercor failed calls with prompt_tokens=0 are recorded as None).
- prompt_no_reasoning: minus the reasoning tokens still retained in it, same rule as length_check.lengths(): only reasoning of assistants after the last user is retained.
  None for mercor: on the full data the p50 of "increment - completion - tool output" is negative, most reasoning is not passed back, and it cannot be deducted step by step.
- completion, reasoning: this call's output tokens and the reasoning within them (mercor uses completion - user_output - tool_call_input, as in mercor_traj_check).
- tool_tokens: tokens of this action's tool output entering the context. open-athena = next prompt - this prompt - this completion
  (including about 33 tokens of message wrapping each, see external-trajectories-premises.md item 2); counted only when everything between the two requests is tool messages and the increment is non-negative;
  steps after a format error and the last step are not counted. mercor takes call_log's tool_call_output_tokens directly; failed calls are not counted.
- tool_chars_shown / tool_chars_raw: characters of output the model saw (output_head + output_tail when truncated; exception_info when output is empty) and the original length of extra.raw_output;
  mercor has no original text, so raw is None. Both are None when no tool message follows this step, or for a mercor failed call.
- truncated: this step's tool output carries a truncation marker (content contains both "elided_chars" and "Output too long."); mercor has no marker and records False.
"""
import glob
import json
import sys
from pathlib import Path

CACHE = Path(__file__).resolve().parents[2] / "eval/.cache/external"
OA_DIR = CACHE / "open-athena__swebench-context-compaction-ablation-2026-10-22/traces/qwen36"
MERCOR_DIR = CACHE / "mercor__ApexAgentsRecipe-TBench2_1-EvalTraces/Qwen3p6-35B_untrained_traces"
DEFAULTS = [OA_DIR / "131k-16k-no-summary.jsonl", OA_DIR / "65k-16k-no-summary.jsonl", MERCOR_DIR]
PARSE_ERROR = "Previous response had parsing errors"


def _q(xs, p):
    return sorted(xs)[int(p * (len(xs) - 1))]  # same formula as length_check


def _shown(content):
    try:
        d = json.loads(content)
    except ValueError:
        return len(content)
    if not isinstance(d, dict):
        return len(content)
    if "output_head" in d:  # truncated: mini-swe-agent only shows the model the head and tail
        return len(d.get("output_head") or "") + len(d.get("output_tail") or "")
    if not isinstance(d.get("output"), str):
        return len(content)
    return len(d["output"]) or len(d.get("exception_info") or "")  # when output is empty (e.g. 30-second timeout) the model sees exception_info


def _raw(m):
    raw = (m.get("extra") or {}).get("raw_output")
    return _shown(m.get("content") or "") if raw is None else len(raw)  # empty string counts as 0: empty output or timeout (without exception_info)


def step_series(msgs) -> list:
    ai = [i for i, m in enumerate(msgs) if m.get("role") == "assistant"]
    out, kept = [], 0
    for k, i in enumerate(ai):
        if any(m.get("role") == "user" for m in msgs[ai[k - 1] + 1 if k else 0:i]):
            kept = 0  # the chat template only retains reasoning after the last user
        u = msgs[i]["extra"]["response"]["usage"]
        r = (u.get("completion_tokens_details") or {}).get("reasoning_tokens") or 0
        nxt = ai[k + 1] if k + 1 < len(ai) else len(msgs)
        tools = [m for m in msgs[i + 1:nxt] if m.get("role") == "tool"]
        tt = None
        if k + 1 < len(ai) and tools and len(tools) == nxt - i - 1:
            inc = msgs[nxt]["extra"]["response"]["usage"]["prompt_tokens"] - u["prompt_tokens"]
            tt = inc - u["completion_tokens"] if inc >= 0 else None
        out.append({
            "prompt": u["prompt_tokens"], "prompt_no_reasoning": u["prompt_tokens"] - kept,
            "completion": u["completion_tokens"], "reasoning": r, "tool_tokens": tt,
            "tool_chars_shown": sum(_shown(m.get("content") or "") for m in tools) if tools else None,
            "tool_chars_raw": sum(_raw(m) for m in tools) if tools else None,
            "truncated": any("elided_chars" in (m.get("content") or "") and "Output too long." in m["content"] for m in tools),
        })
        kept += r
    return out


def mercor_series(traj) -> list:
    t = traj["trajectory"]
    tm = t.get("trajectory_messages") or []
    log = t["trajectory_output"]["usage_metrics"]["call_log"]
    ai = [i for i, m in enumerate(tm) if m.get("role") == "assistant"]
    if len(ai) != len(log):
        raise ValueError(f"call_log {len(log)} != assistant {len(ai)}")
    out = []
    for k, (i, c) in enumerate(zip(ai, log)):
        ok = c["prompt_tokens"] != 0
        nxt = ai[k + 1] if k + 1 < len(ai) else len(tm)
        # tool messages after a failed call, or when the reply failed to parse, are the framework's parse error; the command did not run, so they are not tool output;
        # after "Previous response had warnings" it is still real terminal output; keep it
        tools = [m for m in tm[i + 1:nxt] if m.get("role") == "tool"
                 and not (m.get("content") or "").startswith(PARSE_ERROR)] if ok else []
        out.append({
            "prompt": c["prompt_tokens"] if ok else None, "prompt_no_reasoning": None,
            "completion": c["completion_tokens"] if ok else None,
            "reasoning": c["completion_tokens"] - c.get("user_output_tokens", 0) - c.get("tool_call_input_tokens", 0) if ok else None,
            "tool_tokens": c.get("tool_call_output_tokens", 0) if tools else None,
            "tool_chars_shown": sum(len(m.get("content") or "") for m in tools) if tools else None,
            "tool_chars_raw": None, "truncated": False,  # Terminus 2 output has no truncation marker
        })
    return out


def _stats(xs):
    if not xs:
        return {"n": 0}
    return {"n": len(xs), **{f"p{int(p * 100)}": _q(xs, p) for p in (.5, .9, .95, .99)}, "max": max(xs)}


def summarize(series_list) -> dict:
    ss = [s for s in series_list if s]
    ok = [[x for x in s if x["prompt"] is not None] for s in ss]
    steps = [x for s in ss for x in s]
    tool = [x for x in steps if x["tool_chars_shown"] is not None]
    col = lambda key, xs: [x[key] for x in xs if x[key] is not None]
    ctx = {}
    for key in ("prompt", "prompt_no_reasoning"):  # mercor's prompt_no_reasoning is all None, n=0
        fin = [s[-1][key] for s in ok if s and s[-1][key] is not None]
        peak = [max(col(key, s)) for s in ok if col(key, s)]
        ctx.update({f"final_{key}": _stats(fin), f"peak_{key}": _stats(peak),
                    f"peak_{key}_over": {t: sum(p > t for p in peak) for t in (65536, 131072, 262144)} if peak else None})
    return {
        "trajectories": len(ss), "requests": len(steps), "failed_calls": len(steps) - sum(map(len, ok)),
        "steps": _stats([len(s) for s in ss]), **ctx,
        "completion": _stats(col("completion", steps)), "reasoning": _stats(col("reasoning", steps)),
        "tool_tokens": _stats(col("tool_tokens", tool)),
        "tool_steps_without_tokens": sum(x["tool_tokens"] is None for x in tool),
        "tool_chars_shown": _stats(col("tool_chars_shown", tool)),
        "tool_chars_raw": _stats(col("tool_chars_raw", tool)),
        "truncated_outputs": sum(x["truncated"] for x in tool),  # counted by truncation marker; raw > shown is not necessarily truncation
    }


def mercor_residuals(series_list) -> dict:
    """Two adjacent successful calls: increment - completion - tool output (should be about a small constant when all reasoning is passed back) and increment - visible output - tool output."""
    a, b = [], []
    for s in series_list:
        for x, y in zip(s, s[1:]):
            if x["tool_tokens"] is not None and y["prompt"] is not None:
                inc = y["prompt"] - x["prompt"] - x["tool_tokens"]
                a.append(inc - x["completion"]); b.append(inc - (x["completion"] - x["reasoning"]))
    return {"n": len(a), "inc_minus_completion_minus_tool_p10_p50_p90": [_q(a, p) for p in (.1, .5, .9)] if a else None,
            "inc_minus_visible_minus_tool_p10_p50_p90": [_q(b, p) for p in (.1, .5, .9)] if b else None}


def load_oa(path, fn=step_series):
    """fn(messages) for each trajectory of single-attempt rows (default step_series); multi-attempt rows are dropped (as in length_check)."""
    series, skipped = [], 0
    for line in open(path):
        if not line.strip():
            continue
        r = json.loads(line)
        if len(r["attempts"]) != 1:
            skipped += 1
            continue
        series.append(fn(r["attempts"][0]["trajectory"]["messages"]))
    return series, skipped


def main():
    res = {}
    for src in [Path(a) for a in sys.argv[1:]] or DEFAULTS:
        if src.is_dir():
            files = sorted(glob.glob(str(src / "tasks/*/traj_*.json")))
            series = [mercor_series(json.load(open(f))) for f in files]
            res[src.name] = {"files": len(files), **summarize(series), "residuals": mercor_residuals(series)}
        else:
            series, skipped = load_oa(src)
            res[src.stem] = {"skipped_multi_attempt": skipped, **summarize(series)}
    json.dump(res, sys.stdout, ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
