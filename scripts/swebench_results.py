"""Audit the T24-S SWE-bench results offline, optionally rebuilding from the pinned release."""
import argparse
import csv
import hashlib
import json
import math
import tarfile
from collections import Counter
from pathlib import Path
from statistics import mean

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "results" / "swebench"
CSV = OUT / "runs.csv"
SUMMARY = OUT / "summary.json"
RELEASE = "https://github.com/Jieming-web/pipewright/releases/tag/t24s-data-2026-12-03"
DIGEST = "d84567cea7614dbda06a602e7dedbbf27fa603873d50bac72844af2912ff57b9"
CONFIG = "f783106f6535a98f8d7fdd3cb4b357082006d0c3f67fa6585438e8d71e37873d"
VERSION = "405a37d2cc028787b82981a611ae416fa69941d2 pi@1.5.1 node@24.15.0"
MODEL = "qwen3.8-flash"
FLAGGED = "pydata__xarray-6461"
SETS = {"dev-v1": ("dev-v1-core-base", 1), "dev-noise11-v1": ("dev-noise11-core", 2)}
TOKENS = ("input", "cacheRead", "cacheWrite", "output")
NUMERIC = ("repeat", "requests", "completed_calls", "malformed", "peak_tokens", *TOKENS, "usage_complete")
FIELDS = ("taskset", "repeat", "instance_id", "outcome", "wall_s", *NUMERIC[1:])


def check(condition, message):
    if not condition:
        raise ValueError(message)


def taskset(name):
    data = (ROOT / "eval/tasksets" / (name + ".json")).read_bytes().replace(b"\r\n", b"\n")
    return json.loads(data), hashlib.sha256(data).hexdigest()


def read_rows():
    with CSV.open(encoding="utf8", newline="") as f:
        reader = csv.DictReader(f)
        check(reader.fieldnames == list(FIELDS), "unexpected CSV header")
        rows = list(reader)
    for row in rows:
        for key in NUMERIC:
            row[key] = int(row[key])
        row["wall_s"] = float(row["wall_s"])
    return rows


def outcome(record, grade):
    failure = record["failure_type"]
    if failure in ("timeout", "tool_budget"):
        check(grade is None and record["grade_status"] is None, "unexpected grade for stopped run")
        return failure
    check(failure == "none" and grade is not None, "missing grading evidence")
    check(record["grade_arch"] == "amd64" and grade["patch_successfully_applied"]
          and not grade["infra_failure"], "invalid grading environment")
    result = "resolved" if grade["resolved"] else "unresolved"
    check(record["grade_status"] == result, "grade disagrees with done.json")
    return result


def event_metrics(lines):
    """Count completed tool calls and record only numeric measurements from the log."""
    calls = malformed = peak = 0
    for line in lines:
        event = json.loads(line)
        if event["type"] == "model.request.finished" and event.get("usage"):
            usage = event["usage"]
            peak = max(peak, usage["input"] + usage["cacheRead"] + usage["cacheWrite"])
        elif event["type"] == "tool.finished":
            calls += 1
            if event["isError"]:
                content = event["output"]["content"]
                message = content[0]["text"] if isinstance(content, list) else content
                if message.startswith("Validation failed") or message == f"Tool {event['toolName']} not found":
                    malformed += 1
    return dict(completed_calls=calls, malformed=malformed, peak_tokens=peak)


def select_members(path):
    """Stream logs and metadata without extracting paths or executing archived code."""
    import zstandard

    files = {}
    groups = {folder for folder, _ in SETS.values()}
    allowed = {"done.json", "run.json", "summary.json", "report.json"}
    with path.open("rb") as source, zstandard.ZstdDecompressor().stream_reader(source) as stream:
        with tarfile.open(fileobj=stream, mode="r|", bufsize=1024 * 1024) as archive:
            for entry in archive:
                parts = entry.name.split("/")
                if not entry.isfile() or len(parts) < 3 or parts[0] != "runs" or parts[1] not in groups:
                    continue
                if parts[-1] == "events.jsonl":
                    check(entry.name not in files, "duplicate log")
                    files[entry.name] = event_metrics(archive.extractfile(entry))
                    continue
                if parts[-1] not in allowed:
                    continue
                check(entry.size < 10_000_000 and entry.name not in files, "invalid member " + entry.name)
                files[entry.name] = json.load(archive.extractfile(entry))
    return files


def from_archive(path):
    check(hashlib.sha256(path.read_bytes()).hexdigest() == DIGEST, "archive SHA-256 mismatch")
    files = select_members(path)
    rows = []
    for name, (folder, repeats) in SETS.items():
        tasks, digest = taskset(name)
        base = "runs/" + folder
        meta = files.pop(base + "/run.json")
        summary = files.pop(base + "/summary.json")
        check(meta["VERSION"] == VERSION and meta["repeats"] == repeats, "unexpected runner version or repeats")
        check(meta["config_hash"] == summary["config_hash"] == CONFIG and summary["model"] == MODEL,
              "configuration mismatch")
        check(meta["taskset_sha256"] == summary["taskset"]["sha256"] == digest, "task set mismatch")
        group = []
        for rep in range(1, repeats + 1):
            for task in tasks["instance_ids"]:
                prefix = f"{base}/rep-{rep}/{task}/"
                attempts = files.pop(prefix + "done.json")
                check(len(attempts) == 1, "unexpected retries in " + prefix)
                record = attempts[0]
                check(record["instance_id"] == task and record["config_hash"] == CONFIG
                      and record["taskset_sha256"] == digest and record["snapshot"]["model"]["id"] == MODEL,
                      "run metadata mismatch in " + prefix)
                report = files.pop(prefix + "1/grade/1/report.json", None)
                grade = report[task] if report is not None else None
                if grade is not None:
                    check(record["grade_image"] == tasks["images"][task]["linux-x64"], "image mismatch " + task)
                group.append(dict(taskset=name, repeat=rep, instance_id=task, outcome=outcome(record, grade),
                                  requests=record["requests"], **files.pop(prefix + "1/events.jsonl"),
                                  wall_s=float(record["wall_s"]), usage_complete=int(record["usage_complete"]),
                                  **{field: record["usage"][field] for field in TOKENS}))
        stats = summarize(group)
        check(stats["outcomes"] == summary["failure_types"] and stats["runs"] == summary["measured"]
              and stats["resolved"] == summary["resolved"] and summary["status"] == "complete",
              "outcomes disagree with " + folder)
        check(math.isclose(stats["cost_cny"], summary["cost"]["actual_yuan"], abs_tol=1e-7)
              and stats["incomplete_usage"] == summary["cost"]["usage_unknown_runs"], "cost mismatch " + folder)
        rows.extend(group)
    check(not files, "unexpected extra run records")
    return rows


def summarize(rows):
    outcomes = Counter(row["outcome"] for row in rows)
    n = len(rows)
    p = outcomes["resolved"] / n
    z = 1.96
    center = (p + z*z/(2*n)) / (1 + z*z/n)
    radius = z * math.sqrt(p*(1-p)/n + z*z/(4*n*n)) / (1 + z*z/n)
    # Tenths of CNY per million tokens. Reasoning is included in output.
    cost = sum(8*(r["input"] + r["cacheWrite"]) + r["cacheRead"] + 27*r["output"] for r in rows)
    calls = sum(r["completed_calls"] for r in rows)
    malformed = sum(r["malformed"] for r in rows)
    peaks = sorted(r["peak_tokens"] for r in rows)
    return dict(runs=n, resolved=outcomes["resolved"], outcomes=dict(sorted(outcomes.items())),
                percent=round(100*p, 1), wilson95_percent=[round(100*x, 1) for x in (center-radius, center+radius)],
                cost_cny=cost/10_000_000, cost_usd=round(cost/10_000_000/6.66, 2),
                incomplete_usage=sum(1-r["usage_complete"] for r in rows),
                completed_calls=calls, mean_tool_calls=round(calls/n, 1), malformed=malformed,
                malformed_percent=round(100*malformed/calls, 1),
                peak_tokens_p50_p95_max=[peaks[int(p*(n-1))] for p in (0.5, 0.95, 1)],
                mean_wall_seconds=round(mean(r["wall_s"] for r in rows), 1))


def analyze(rows, omit=None):
    expected = {(name, rep, task) for name, (_, repeats) in SETS.items()
                for rep in range(1, repeats+1) for task in taskset(name)[0]["instance_ids"]}
    actual = {(r["taskset"], r["repeat"], r["instance_id"]) for r in rows}
    check(actual == expected and len(rows) == len(expected), "missing, duplicated or unexpected observation")
    for row in rows:
        check(row["outcome"] in {"resolved", "unresolved", "tool_budget", "timeout"}, "unknown outcome")
        check(row["malformed"] <= row["completed_calls"] and row["peak_tokens"] > 0, "invalid log counters")
        check(row["usage_complete"] in (0, 1) and all(row[k] >= 0 for k in NUMERIC)
              and math.isfinite(row["wall_s"]) and row["wall_s"] >= 0, "invalid measurement")
    by_set = [[r for r in rows if r["taskset"] == name and r["instance_id"] != omit] for name in SETS]
    baseline, repeats = by_set
    base = {r["instance_id"]: r["outcome"] == "resolved" for r in baseline}
    repeated = {(r["repeat"], r["instance_id"]): r["outcome"] == "resolved" for r in repeats}
    triples = [(base[i], repeated[1, i], repeated[2, i]) for i in sorted({i for _, i in repeated})]
    pairs = [(1, 2), (0, 1), (0, 2)]
    flips = [sum(t[a] != t[b] for t in triples) for a, b in pairs]
    return dict(baseline=summarize(baseline), repeats=summarize(repeats),
                overlap_baseline_resolved=sum(t[0] for t in triples),
                disagreements=flips, comparisons=len(pairs)*len(triples),
                disagreement_percent=round(100*sum(flips)/(len(pairs)*len(triples)), 1))


def report(rows):
    return dict(source=RELEASE, sha256=DIGEST, runner=VERSION, model=MODEL, config_hash=CONFIG,
                comparison_order=["repeat1-repeat2", "baseline-repeat1", "baseline-repeat2"],
                published=analyze(rows), sensitivity_omitted=FLAGGED, sensitivity=analyze(rows, omit=FLAGGED))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, help="t24s-server-2026-12-03.tar.zst")
    parser.add_argument("--write", action="store_true", help="regenerate measurements from the checked archive")
    args = parser.parse_args()
    if args.write and not args.archive:
        parser.error("--write requires --archive")
    rows = from_archive(args.archive) if args.archive else read_rows()
    result = report(rows)
    if args.write:
        OUT.mkdir(exist_ok=True, parents=True)
        with CSV.open("w", encoding="utf8", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=FIELDS, lineterminator="\n")
            writer.writeheader()
            writer.writerows(rows)
        SUMMARY.write_text(json.dumps(result, indent=2) + "\n", encoding="utf8")
    check(rows == read_rows(), "per-run measurements differ from the CSV")
    check(result == json.loads(SUMMARY.read_text(encoding="utf8")), "summary mismatch")
    for label in ("published", "sensitivity"):
        block = result[label]
        print(label if label == "published" else "excluding " + FLAGGED)
        for key in ("baseline", "repeats"):
            r = block[key]
            print(f"  {key}: {r['resolved']}/{r['runs']} ({r['percent']}%), Wilson 95% {r['wilson95_percent']}")
        print(f"  disagreements: {sum(block['disagreements'])}/{block['comparisons']}")
    print("Release and offline files agree." if args.archive else "Offline checks passed.")


if __name__ == "__main__":
    main()
