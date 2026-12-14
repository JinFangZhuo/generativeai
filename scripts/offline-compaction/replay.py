"""Recompute the course cost table from numeric inputs or the locked source archive."""
import argparse
import gzip
import hashlib
import io
import json
from pathlib import Path

import cache_sim as sim

RESULTS = sim.HERE.parents[1] / "results"
INPUT = RESULTS / "compaction-input.json.gz"


def extract(source):
    import zstandard

    lock = json.loads((sim.HERE / "data.lock.json").read_text(encoding="utf8"))
    spec = lock["datasets"][0]["files"][0]
    if hashlib.sha256(source.read_bytes()).hexdigest() != spec["sha256"]:
        raise SystemExit("Wrong source. Expected the locked " + spec["path"])
    with source.open("rb") as f, zstandard.ZstdDecompressor().stream_reader(f) as stream:
        for line in io.TextIOWrapper(stream, encoding="utf8"):
            if not line.strip():
                continue
            attempts = json.loads(line)["attempts"]
            if len(attempts) != 1:
                continue
            base, blocks, completions, phases, hashes = sim.trajectory(attempts[0]["trajectory"]["messages"])
            # Only equality matters. Reset the ID space for each trajectory.
            ids = {}
            outputs = [None if h is None else ids.setdefault(h, len(ids)) for h in hashes]
            yield [base, blocks, completions, phases, outputs]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, help="locked 131k-16k-no-summary.jsonl.zst")
    parser.add_argument("--write-input", action="store_true", help="regenerate the numeric fixture")
    args = parser.parse_args()
    if args.write_input and not args.source:
        parser.error("--write-input requires --source")
    if args.source:
        rows = list(extract(args.source))
    else:
        rows = json.loads(gzip.decompress(INPUT.read_bytes()))
    params = argparse.Namespace(hit=.1, miss=.8, out=2.7, summary=150, min_run=3, late_at=65536)
    actual = sim.evaluate(rows, params)
    expected = json.loads((RESULTS / "compaction.json").read_text(encoding="utf8"))
    print(f"{len(rows)} trajectories\nPolicy          Total CNY    Peak P95   Mean context")
    for name in sim.STRATEGIES:
        r = actual[name]
        print(f"{name:14} {r['total_yuan']:10.2f} {r['peak_p95']:11,} {r['mean_ctx']:14,}")
    if actual != expected:
        raise SystemExit("Results differ from results/compaction.json")
    if args.write_input:
        data = json.dumps(rows, separators=(",", ":")).encode()
        INPUT.write_bytes(gzip.compress(data, mtime=0))
    elif args.source and rows != json.loads(gzip.decompress(INPUT.read_bytes())):
        raise SystemExit("Source trajectory features differ from the stored inputs")
    print("All metrics match.")


if __name__ == "__main__":
    main()
