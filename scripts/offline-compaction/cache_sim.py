#!/usr/bin/env python3
"""Cost and context length of several compaction approaches with prefix caching (offline simulation, read-only, outputs JSON).

  python3 -I scripts/offline-compaction/cache_sim.py [--hit 0.1 --miss 0.8 --out 2.7 --summary 150 --min-run 3] [<arm.jsonl>]

Each trajectory is split into blocks by the prompt sequence of growth.step_series: the first block = the first request; the block for step j = next prompt - this prompt (model output
+ tool output + wrapping; negative increments count as 0). Each approach only changes which blocks stay in context, **assuming the agent's behavior is unchanged** (same turns and outputs).
Cache rules (measured 2026-12-02 on qwen3.8-flash, plus the Bailian docs): hit = common prefix with the previous request, rounded down to 256 tokens; below 1024 there is no hit.
Approaches:
- none: append only.
- dedup: a tool output identical to an earlier one in context is replaced on entry by a 20-token reference (earlier content unchanged).
- fold_close: as soon as a phase (token_breakdown.phase; segments shorter than min_run steps are merged into the previous one) ends, it is replaced by a short result of summary tokens;
  the short result is written by the agent on closing, counted as summary output tokens.
- fold_late: only once the context exceeds late_at tokens are all ended phases folded at once ("compress once it gets long").
"""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent


def _load(name):
    spec = importlib.util.spec_from_file_location(name, HERE / f"{name}.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


gr, tb = _load("growth"), _load("token_breakdown")
REF = 20


def cached(prev, cur):
    """prev/cur: [(block id, token)]. Number of common-prefix tokens, rounded per the cache rules."""
    n = 0
    for a, b in zip(prev, cur):
        if a != b:
            break
        n += a[1]
    n -= n % 256
    return n if n >= 1024 else 0


def segments(phases, min_run):
    """Segment number for each step: consecutive steps in the same phase form one segment; segments shorter than min_run merge into the previous one; a None phase follows the previous step."""
    runs = []  # [phase, steps]
    for p in phases:
        if runs and (p is None or p == runs[-1][0]):
            runs[-1][1] += 1
        else:
            runs.append([p, 1])
    merged = []
    for p, n in runs:
        if merged and (n < min_run or p == merged[-1][0]):  # also join a segment whose phase matches the previous one after merging
            merged[-1][1] += n
        else:
            merged.append([p, n])
    return [i for i, (_, n) in enumerate(merged) for _ in range(n)]


def dups(hashes, blocks):
    """Verbatim duplicate tool outputs: same hash as an earlier step's tool output (also when that earlier one was folded; the original can still be looked up)."""
    seen, out = set(), set()
    for j, h in enumerate(hashes):
        if h is not None and h in seen and blocks[j] > REF:
            out.add(j)
        seen.add(h)
    return out


def simulate(base, blocks, completions, seg, dup, strategy, a):
    """Stream contiguous phase IDs. Each closed phase becomes one summary at most once."""
    dedup = strategy in ("dedup", "fold_dedup")
    eager = strategy in ("fold_close", "fold_dedup")
    folded = active_start = active_size = previous = 0
    late_size = base
    cost, sizes = 0.0, []
    for i in range(len(completions)):
        shared = previous
        total = base
        if i:
            k = i - 1
            if k and seg[k] != seg[k - 1]:
                active_start, active_size = k, 0
            block = REF if dedup and k in dup else blocks[k]
            active_size += block
            total = previous + block
            # The published late trigger charges a placeholder per folded block.
            # Billing below uses one summary per phase, as in the original model.
            late_size += block
            if seg[k] > folded and (eager or (strategy == "fold_late" and late_size > a.late_at)):
                # Only the base and earlier summaries precede the first replaced block.
                shared = base + folded * a.summary
                folded = seg[k]
                late_size = base + active_start * a.summary + active_size
                total = base + folded * a.summary + active_size
        hit = shared - shared % 256 if shared >= 1024 else 0
        cost += hit * a.hit + (total - hit) * a.miss
        sizes.append(total)
        previous = total
    cost += (sum(completions) + folded * a.summary) * a.out
    return cost / 1e6, sizes


def trajectory(msgs):
    """(base, blocks, completions, phases, tool_hashes)."""
    s = gr.step_series(msgs)
    prompts = [x["prompt"] for x in s]
    blocks = [max(0, b - a) for a, b in zip(prompts, prompts[1:])]
    cmds = ["\n".join(c) for c in tb.oa_commands(msgs)]
    phases = [tb.phase(i, cmds) for i in range(len(cmds))]
    ai = [i for i, m in enumerate(msgs) if m.get("role") == "assistant"]
    hashes = []
    for k, i in enumerate(ai[:-1]):
        tools = [m.get("content") or "" for m in msgs[i + 1:ai[k + 1]] if m.get("role") == "tool"]
        hashes.append(hashlib.sha256("\0".join(tools).encode()).hexdigest() if tools else None)
    return prompts[0], blocks, [x["completion"] for x in s], phases, hashes


STRATEGIES = ("none", "dedup", "fold_close", "fold_dedup", "fold_late")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("arm", nargs="?", default=str(gr.DEFAULTS[0]))
    for k, v in (("hit", .1), ("miss", .8), ("out", 2.7)):
        ap.add_argument(f"--{k}", type=float, default=v)  # CNY / million tokens, defaults to qwen3.8-flash Beijing list price
    ap.add_argument("--summary", type=int, default=150)
    ap.add_argument("--min-run", type=int, default=3)
    ap.add_argument("--late-at", type=int, default=65536)
    a = ap.parse_args()
    trajs, _ = gr.load_oa(a.arm, fn=trajectory)
    json.dump(evaluate(trajs, a), __import__("sys").stdout, ensure_ascii=False, indent=1)


def evaluate(trajs, a):
    """Compare all policies on the same sequences of request sizes."""
    res = {}
    for st in STRATEGIES:
        costs, peaks, all_sizes = [], [], []
        for base, blocks, comps, phases, hashes in trajs:
            seg = segments(phases, a.min_run)[:len(comps)]
            c, sizes = simulate(base, blocks, comps, seg, dups(hashes, blocks), st, a)
            costs.append(c); peaks.append(max(sizes)); all_sizes += sizes
        q = lambda xs, p: sorted(xs)[int(p * (len(xs) - 1))]
        res[st] = {"total_yuan": round(sum(costs), 2), "per_traj_p50": round(q(costs, .5), 3),
                   "peak_p50": q(peaks, .5), "peak_p95": q(peaks, .95), "peak_max": max(peaks),
                   "mean_ctx": round(sum(all_sizes) / len(all_sizes)),
                   "share_req_over_32k": round(sum(x > 32768 for x in all_sizes) / len(all_sizes), 3),
                   "share_req_over_64k": round(sum(x > 65536 for x in all_sizes) / len(all_sizes), 3)}
    res["_params"] = vars(a) | {"trajectories": len(trajs)}
    return res


if __name__ == "__main__":
    main()
