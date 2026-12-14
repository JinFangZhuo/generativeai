"""Compaction simulation with caching (scripts/offline-compaction/cache_sim.py). Uses only small hand-computed examples."""
import importlib.util
from argparse import Namespace
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("cache_sim", REPO / "scripts/offline-compaction/cache_sim.py")
cs = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cs)
A = Namespace(hit=0.1, miss=0.8, out=0.0, summary=100, late_at=10**9)


def test_cached_prefix_rounds_to_256_and_needs_1024():
    assert cs.cached([("a", 1000)], [("a", 1000)]) == 0
    assert cs.cached([("a", 2000), ("b", 500)], [("a", 2000), ("c", 500)]) == 1792


def test_segments_merge_short_runs():
    ph = ["localize"] * 3 + ["modify"] + ["localize"] * 3 + [None] + ["verify"] * 3
    assert cs.segments(ph, 3) == [0] * 7 + [0] + [1] * 3


def test_append_only_cost():
    # request 0: all 2048 miss; request 1: first 2048 hit, the appended 1024 miss
    c, sizes = cs.simulate(2048, [1024], [0, 0], [0, 0], set(), "none", A)
    assert sizes == [2048, 3072]
    assert abs(c * 1e6 - (2048 * .8 + 2048 * .1 + 1024 * .8)) < 1e-6


def test_fold_close_replaces_ended_segment_and_breaks_cache_from_there():
    # segment 0 = steps 0 and 1; segment 1 starts at step 2. At request 3 segment 0 has ended -> both blocks replaced by a 100-token short result
    c, sizes = cs.simulate(2048, [3000, 3000, 500], [0] * 4, [0, 0, 1, 1], set(), "fold_close", A)
    assert sizes == [2048, 5048, 8048, 2048 + 100 + 500]


def test_dup_only_later_identical_output():
    assert cs.dups(["h1", None, "h1", "h2", "h1"], [50, 50, 50, 50, 10]) == {2}
