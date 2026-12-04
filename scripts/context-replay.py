#!/usr/bin/env python3
"""Counterfactual replay: reuse one real trajectory and recompute per-turn input tokens and cost under different context strategies. Read-only, no API calls.

  python3 scripts/context-replay.py <attempt-dir> --out <output-dir> [--fit <other-attempt-dir> ...]

Assumption (conclusions hold only under it): the trajectory is unchanged - each turn the agent makes the same tool calls and gets the same results.
In a real run, strategies that drop context may make the agent re-read files or take more turns, and may change success or failure, so these numbers
are neither an upper bound on cost nor a predictor of success rate; they only answer "how many tokens this same trajectory sends under the strategy".

Method: the amount appended to the context after request j and before request j+1, inc_j = input_{j+1} - input_j,
is split into "tool results" and "the rest (assistant messages and formatting overhead)": tool result tokens ~= alpha * output chars,
with alpha from a least-squares fit of inc_j = alpha*chars_j + beta*output_j + gamma. Each strategy changes only the tool-result part, or compacts by pi's rules.
"""
import argparse
import json
from pathlib import Path

PRICE_IN, PRICE_OUT = 1.8, 10.8  # CNY per million, qwen3.6-35b-a3b Beijing
IMPLICIT = 0.2  # Bailian implicit cache hits are billed at 20% of the input price (https://help.aliyun.com/zh/model-studio/context-cache)
PLACEHOLDER = 15  # a replaced old tool output leaves a one-line placeholder, about 15 tokens
TRUNC_MARK = 12  # truncation notice is about 12 tokens
# pi 1.5.1 defaults (dist/core/settings-defaults.js): compaction enabled, reserveTokens 16384, keepRecentTokens 20000;
# trigger: context tokens > contextWindow - reserveTokens (dist/core/compaction/compaction.js shouldCompact)
RESERVE, KEEP_RECENT = 16384, 20000
SUMMARY_OUT = 2000  # assumed summary length (pi uses the model output limit; this config has maxTokens 8192)
SUMMARY_PROMPT = 600  # system prompt and instructions of the summary request, estimated


def load(d: Path):
    ev = [json.loads(x) for x in (d / "events.jsonl").read_text(encoding="utf-8").splitlines() if x.strip()]
    reqs = [e["usage"] for e in ev if e["type"] == "model.request.finished"]
    fin = {e["callId"]: e for e in ev if e["type"] == "tool.finished"}
    chars = [0] * len(reqs)  # total output chars of the tool calls returned by request j (possibly several in parallel, possibly none)
    j = -1
    for e in ev:
        if e["type"] == "model.request.finished":
            j += 1
        elif e["type"] == "tool.started" and j >= 0:
            o = (fin.get(e["callId"]) or {}).get("output") or {}
            chars[j] += sum(len(c.get("text", "")) for c in o.get("content", []) if isinstance(c, dict))
    return reqs, chars


def solve3(rows):
    """Least squares y = a*x1 + b*x2 + c (normal equations, 3x3 Gaussian elimination)."""
    m = [[0.0] * 4 for _ in range(3)]
    for x1, x2, y in rows:
        v = (x1, x2, 1.0)
        for i in range(3):
            for j in range(3):
                m[i][j] += v[i] * v[j]
            m[i][3] += v[i] * y
    for i in range(3):
        p = max(range(i, 3), key=lambda r: abs(m[r][i])); m[i], m[p] = m[p], m[i]
        for r in range(3):
            if r != i:
                f = m[r][i] / m[i][i]
                m[r] = [a - f * b for a, b in zip(m[r], m[i])]
    return [m[i][3] / m[i][i] for i in range(3)]


def fit_alpha(dirs: list[Path]):
    rows = []
    for d in dirs:
        reqs, chars = load(d)
        for j in range(len(reqs) - 1):
            rows.append((chars[j], reqs[j]["output"], reqs[j + 1]["input"] - reqs[j]["input"]))
    a, b, c = solve3(rows)
    my = sum(r[2] for r in rows) / len(rows)
    ss = sum((r[2] - (a * r[0] + b * r[1] + c)) ** 2 for r in rows); st = sum((r[2] - my) ** 2 for r in rows)
    return a, b, c, 1 - ss / st, len(rows)


def replay(reqs, chars, alpha, strategy: str, param=None):
    """Return (per-turn input list, extra request list [(input, output)])."""
    n = len(reqs); base = reqs[0]["input"]
    tool = [alpha * c for c in chars]
    other = [reqs[j + 1]["input"] - reqs[j]["input"] - tool[j] for j in range(n - 1)]  # non-tool part keeps its real value
    if strategy == "truncate":
        tool = [alpha * min(c, param) + (TRUNC_MARK if c > param else 0) for c in chars]
    inputs, extra = [], []
    summary, start = 0, 0  # after compaction: context = base + summary + entries start..i-1
    for i in range(n):
        if strategy == "keep_last":
            ctx = base + sum(other[j] + (tool[j] if j >= i - param else PLACEHOLDER) for j in range(i))
        elif strategy == "compact":
            ctx = base + summary + sum(other[j] + tool[j] for j in range(start, i))
        else:
            ctx = base + sum(other[j] + tool[j] for j in range(i))
        inputs.append(round(ctx))
        if strategy == "compact" and i < n - 1 and ctx + reqs[i]["output"] > param - RESERVE:
            extra.append((round(ctx + reqs[i]["output"] + SUMMARY_PROMPT), SUMMARY_OUT))
            kept, s = 0, i + 1  # pi keeps the most recent ~keepRecentTokens worth of entries
            while s - 1 > start and kept + other[s - 2] + tool[s - 2] <= KEEP_RECENT:
                s -= 1; kept += other[s - 1] + tool[s - 1]
            start, summary = s - 1 if s - 1 > start else i, SUMMARY_OUT
    return inputs, extra


def cost(inputs, outputs, extra, cached=False):
    if cached:  # append-only: the previous turn\'s input + output within this turn\'s input counts as a hit
        hit = sum(min(inputs[k - 1] + outputs[k - 1], inputs[k]) for k in range(1, len(inputs)))
        tin = sum(inputs) - hit + hit * IMPLICIT
    else:
        tin = sum(inputs)
    tin += sum(e[0] for e in extra)
    return (tin * PRICE_IN + (sum(outputs) + sum(e[1] for e in extra)) * PRICE_OUT) / 1e6


def decompose(d: Path, alpha: float) -> dict:
    """Break down cumulative input by source: content appended in turn j is resent (n-1-j) times afterwards. Whether reasoning content is really resent is determined by the request-body capture test."""
    reqs, ch = load(d); n = len(reqs)
    w = [n - 1 - j for j in range(n)]
    parts = {"system prompt+problem": reqs[0]["input"] * n,
             "tool results": sum(alpha * ch[j] * w[j] for j in range(n - 1)),
             "text+tool call args": sum((reqs[j]["output"] - reqs[j]["reasoning"]) * w[j] for j in range(n - 1)),
             "reasoning": sum(reqs[j]["reasoning"] * w[j] for j in range(n - 1))}
    tot = sum(r["input"] for r in reqs)
    return {"run": d.parts[2], "turns": n, "total": tot, "cost": cost([r["input"] for r in reqs], [r["output"] for r in reqs], []),
            **{k: v / tot for k, v in parts.items()}, "unexplained": 1 - sum(parts.values()) / tot}


def run_cost(n: int, base: float, g: float, out_per_turn: float) -> float:
    """List-price cost of n turns when per-turn input ~= base + g*(i-1): total input = n*base + g*n(n-1)/2."""
    return ((n * base + g * n * (n - 1) / 2) * PRICE_IN + n * out_per_turn * PRICE_OUT) / 1e6


# Turn-count range per difficulty: the "15 min - 1 hour" lower bound comes from measured smoke runs (astropy-12907 in that bucket: 18, 18, 29 turns);
# the rest are assumptions, not measured; update here once measured. shortcut: ranges are hand-filled; fit them from run dirs once trial data exists
TURNS = {"<15 min fix": (10, 25), "15 min - 1 hour": (18, 60), "1-4 hours": (60, 100), ">4 hours": (80, 100)}


def predict(taskset: Path, fit_dirs: list[Path]) -> list[str]:
    import collections
    from datasets import load_dataset

    curves = []
    for d in fit_dirs:
        reqs, _ = load(d)
        n = len(reqs)
        curves.append((d.parts[2], n, reqs[0]["input"], (reqs[-1]["input"] - reqs[0]["input"]) / (n - 1),
                       sum(r["output"] for r in reqs) / n, cost([r["input"] for r in reqs], [r["output"] for r in reqs], [])))
    base = max(c[2] for c in curves); gs = [c[3] for c in curves]; outs = [c[4] for c in curves]
    ts = json.loads(taskset.read_text())
    want = set(ts["instance_ids"])
    diff = collections.Counter(r["difficulty"] for r in load_dataset(ts["dataset"], split="test", revision=ts["revision"]) if r["instance_id"] in want)
    lo = sum(k * run_cost(TURNS[d][0], base, min(gs), min(outs)) for d, k in diff.items())
    hi = sum(k * run_cost(TURNS[d][1], base, max(gs), max(outs)) for d, k in diff.items())
    mid = sum(k * run_cost(round(sum(TURNS[d]) / 2), base, sum(gs) / len(gs), sum(outs) / len(outs)) for d, k in diff.items())
    return ["", "## Full-set cost prediction (dev-v1 x 1 run, list price, no context management)", "",
            "Runs used for fitting (per-turn input ~= first turn + g x (turn - 1)):", "",
            "| Run | Turns | First-turn input | g (tokens/turn) | Avg output/turn | Actual cost |", "|---|---|---|---|---|---|",
            *[f"| {c[0]} | {c[1]} | {c[2]:,} | {c[3]:,.0f} | {c[4]:,.0f} | {c[5]:.2f} CNY |" for c in curves],
            "", f"Difficulty distribution: {dict(diff)}; turn range per bucket {TURNS} (only the \"15 min - 1 hour\" lower bound and the 93 turns for \"1-4 hours\" are measured; the rest are assumptions)", "",
            f"- Low (lower bound of each turn range, minimum g and output): **{lo:.0f} CNY**",
            f"- Mid (midpoints and averages): **{mid:.0f} CNY**",
            f"- High (upper bounds and maximums): **{hi:.0f} CNY**",
            f"- Per-task cost grows roughly quadratically with turns: with the same g = {sum(gs)/len(gs):,.0f}, 20 turns ~ {run_cost(20, base, sum(gs)/len(gs), sum(outs)/len(outs)):.2f} CNY, "
            f"50 turns ~ {run_cost(50, base, sum(gs)/len(gs), sum(outs)/len(outs)):.2f} CNY, 100 turns ~ {run_cost(100, base, sum(gs)/len(gs), sum(outs)/len(outs)):.2f} CNY"]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("attempt_dir")
    ap.add_argument("--out", required=True)
    ap.add_argument("--fit", nargs="*", default=[], help="additional attempt dirs used to fit alpha")
    ap.add_argument("--predict", help="task set file; if given, predict full-set cost from the difficulty distribution (needs datasets; run with the eval venv)")
    a = ap.parse_args()
    d = Path(a.attempt_dir); out = Path(a.out); out.mkdir(parents=True, exist_ok=True)
    reqs, chars = load(d)
    outputs = [r["output"] for r in reqs]
    alpha, beta, gamma, r2, nrows = fit_alpha([d] + [Path(x) for x in a.fit])
    strategies = [("baseline (actual)", "base", None), ("keep last 5 tool outputs", "keep_last", 5),
                  ("keep last 10", "keep_last", 10), ("keep last 20", "keep_last", 20),
                  ("truncate each tool output to 4k chars", "truncate", 4000),
                  ("pi compaction, default contextWindow 262144", "compact", 262144),
                  ("pi compaction, contextWindow 65536", "compact", 65536),
                  ("pi compaction, contextWindow 49152", "compact", 49152)]
    res, curves = [], {}
    for name, s, p in strategies:
        ins, extra = replay(reqs, chars, alpha, s, p)
        curves[name] = ins
        append_only = s in ("base", "truncate")  # only append-only contexts benefit from prefix caching
        res.append((name, sum(ins) + sum(e[0] for e in extra), max(ins), len(extra), cost(ins, outputs, extra),
                    cost(ins, outputs, extra, cached=True) if append_only else None))
    real = sum(r["input"] for r in reqs)
    with (out / "replay.csv").open("w", encoding="utf-8") as f:
        f.write("turn," + ",".join(curves) + ",actual\n")
        for i in range(len(reqs)):
            f.write(f"{i+1}," + ",".join(str(curves[k][i]) for k in curves) + f",{reqs[i]['input']}\n")
    colors = ["#222", "#2a6fdb", "#5a9be8", "#9cc3f0", "#d9822b", "#888", "#2a9d5c", "#7cc79b"]
    w, h, pad = 820, 380, 55; my = max(max(v) for v in curves.values())
    poly = lambda v: " ".join(f"{pad + (w - 2*pad) * i / (len(v) - 1):.1f},{h - pad - (h - 2*pad) * y / my:.1f}" for i, y in enumerate(v))
    (out / "replay.svg").write_text(
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h + 20*len(curves)}" font-family="sans-serif" font-size="12">'
        f'<rect width="100%" height="100%" fill="white"/><text x="{pad}" y="25">Per-turn input tokens (replay, max {my:,})</text>'
        + "".join(f'<polyline points="{poly(v)}" fill="none" stroke="{c}" stroke-width="2"/>'
                  f'<text x="{pad}" y="{h + 18*(k+1)}" fill="{c}">— {name}</text>' for k, ((name, v), c) in enumerate(zip(curves.items(), colors)))
        + "</svg>", encoding="utf-8")
    md = [f"# Counterfactual replay of context strategies: {d}", "", "Generated by `scripts/context-replay.py`. **Assumption: the trajectory is unchanged.** In a real run, strategies that drop context may make the agent take more turns or change success or failure, "
          "so the table below is neither an upper bound on cost nor a predictor of success rate; it only shows how many tokens the same trajectory sends under each strategy.", "",
          f"- Tool-result token coefficient alpha = {alpha:.3f} tokens/char (fit inc = alpha*chars + {beta:.2f}*output + {gamma:.0f}, R^2 {r2:.3f}, {nrows} points)",
          f"- Reconstruction check: baseline replay total input {res[0][1]:,}, actual {real:,}",
          f"- pi compaction uses 1.5.1 defaults reserveTokens {RESERVE}, keepRecentTokens {KEEP_RECENT}; summary output assumed {SUMMARY_OUT} tokens, summary request adds {SUMMARY_PROMPT} tokens", "",
          "| Strategy | Total input tokens | Max single-turn input | Extra summary requests | Cost (list price) | Cost (assuming 20% implicit cache, append-only strategies only) |", "|---|---|---|---|---|---|",
          *[f"| {n} | {t:,} | {m:,} | {e} | {c:.2f} CNY | {'' if cc is None else f'{cc:.2f} CNY'} |" for n, t, m, e, c, cc in res],
          "", "- \"Keep last k\" and compaction both rewrite the history prefix, which conflicts with prefix caching: the prefix changes every turn and the hit rate is near 0, so cache pricing is not computed for them.",
          "- Curves: `replay.svg`; per turn: `replay.csv`"]
    dec = [decompose(x, alpha) for x in [d] + [Path(p) for p in a.fit]]
    keys = ["system prompt+problem", "tool results", "text+tool call args", "reasoning", "unexplained"]
    md += ["", "## Cumulative input by source (alpha fitted over all runs combined)", "",
           "| Run | Turns | Cumulative input | Cost | " + " | ".join(keys) + " |", "|---|---|---|---|" + "---|" * len(keys),
           *[f"| {r['run']} | {r['turns']} | {r['total']:,} | {r['cost']:.2f} CNY | " + " | ".join(f"{r[k]:.0%}" for k in keys) + " |" for r in dec]]
    if a.predict:
        md += predict(Path(a.predict), [d] + [Path(x) for x in a.fit])
    (out / "replay.md").write_text("\n".join(md) + "\n", encoding="utf-8")
    print("\n".join(md))


if __name__ == "__main__":
    main()
