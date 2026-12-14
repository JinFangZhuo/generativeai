"""Validate the streaming simulator against the original context reconstruction."""
import argparse
import gzip
import json
from statistics import median
from time import perf_counter

from cache_sim import REF, STRATEGIES, cached, dups, segments, simulate
from replay import INPUT


def reference(base, blocks, completions, seg, dup, strategy, a):
    """blocks[j]: tokens appended after step j; the context of request i = base + the retained part of blocks[:i]."""
    if strategy not in ("dedup", "fold_dedup"):
        dup = set()
    size = lambda k: REF if k in dup else blocks[k]
    folded, prev, sizes = set(), [], []
    cost = out_extra = 0.0
    for i in range(len(completions)):
        new = set()
        if i:
            ended = {seg[k] for k in range(i - 1)} - {seg[i - 1]}  # the segment of the latest step i-1 has not ended yet
            if strategy in ("fold_close", "fold_dedup"):
                new = ended - folded
            elif strategy == "fold_late":
                cur = base + sum(a.summary if seg[k] in folded else size(k) for k in range(i))
                new = ended - folded if cur > a.late_at else set()
        out_extra += len(new) * a.summary
        folded |= new
        ctx, done = [("base", base)], set()
        for k in range(i):
            if seg[k] in folded:
                if seg[k] not in done:
                    ctx.append((("sum", seg[k]), a.summary)); done.add(seg[k])
            else:
                ctx.append(((k, k in dup), size(k)))
        total = sum(t for _, t in ctx)
        c = cached(prev, ctx)
        cost += c * a.hit + (total - c) * a.miss
        sizes.append(total)
        prev = ctx
    cost += (sum(completions) + out_extra) * a.out
    return cost / 1e6, sizes


def measure(fn, cases, repeats):
    times = []
    for _ in range(repeats):
        start = perf_counter()
        results = [fn(*case) for case in cases]
        times.append(perf_counter() - start)
    return median(times), results


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repeats", type=int, default=3)
    args = parser.parse_args()
    if args.repeats < 1:
        parser.error("repeats must be positive")
    a = argparse.Namespace(summary=150, late_at=65536, hit=.1, miss=.8, out=2.7)
    rows = json.loads(gzip.decompress(INPUT.read_bytes()))
    cases = []
    for base, blocks, comps, phases, hashes in rows:
        seg = segments(phases, 3)[:len(comps)]
        dup = dups(hashes, blocks)
        cases.extend((base, blocks, comps, seg, dup, policy, a) for policy in STRATEGIES)
    before, expected = measure(reference, cases, args.repeats)
    after, actual = measure(simulate, cases, args.repeats)
    if expected != actual:
        raise SystemExit("Cost or request sizes differ from reference")
    print(f"{len(cases)} identical cases. Median of {args.repeats} runs")
    print(f"Rebuild {before:.4f} s, streaming {after:.4f} s, speedup {before/after:.2f}x")


if __name__ == "__main__":
    main()
