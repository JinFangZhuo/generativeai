"""External trajectory premise check script (docs/plans/2026-11-30-T24-G-offline-compaction-data.md Task 2). Uses only small synthetic samples, does not read real data."""

import importlib.util
import json
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
FIX = Path(__file__).parent / "fixtures" / "offline-compaction"


def _load(name):
    spec = importlib.util.spec_from_file_location(name, REPO / "scripts" / "offline-compaction" / f"{name}.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


cp = _load("check_premises")
mt = _load("mercor_traj_check")
lc = _load("length_check")
OA = FIX / "oa_tiny.jsonl"
OAL = FIX / "oa_length.jsonl"


def test_usage_coverage_and_truncation_counts():
    s = cp.arm_stats(OA)
    assert s["assistant_msgs"] == 5
    assert s["assistant_with_usage"] == s["assistant_msgs"]
    assert s["tool_truncated"] == 1
    assert s["traj_with_truncation"] == 1
    assert s["truncated_raw_missing"] == 0
    assert s["untruncated_content_equals_raw"] == "2/2"


def test_multi_attempt_rows_are_counted():
    s = cp.arm_stats(OA)
    assert (s["rows"], s["trajectories"], s["unique_tasks"]) == (2, 3, 2)
    assert s["reward_counts"] == {"1.0": 1, "0.0": 1}


def test_negative_increment_after_format_error():
    s = cp.arm_stats(OA)
    assert s["prompt_increments"] == 2
    assert s["negative_increments"] == 1


def test_verified_ids_are_optional():
    assert cp.arm_stats(OA)["tasks_in_verified"] is None
    assert cp.arm_stats(OA, verified=frozenset({"a__a-1"}))["tasks_in_verified"] == 1


def test_zero_prompt_calls_are_skipped():
    r = mt.check(json.loads((FIX / "mercor_tiny.json").read_text()))
    assert r["calls"] == 4 and r["assistant_msgs"] == 4
    assert r["zero_prompt_calls"] == [1]  # failed call in the middle: neither step 0->1 nor 1->2 counts
    assert r["max_prompt"] == 180
    assert r["residual_n"] == 1 and r["residual_p50"] == 10  # only step 2->3 remains: 180 - 140 - 20 - 10
    assert r["hidden_completion_sum"] == 3 * (20 - 5 - 3)  # 3 normal calls; counting the failed call would give 28


def test_truncation_needs_both_markers():
    assert cp.arm_stats(OAL)["tool_truncated"] == 0


def test_tiny_tool_residual_uses_single_tool_steps_only():
    # same measure as overhead_error.py: exactly one tool message of <=80 characters between two requests; f__f-1's (short tool, malformed user) does not count
    s = cp.arm_stats(OAL)
    assert s["tiny_tool_steps"] == 2
    assert s["tiny_inc_minus_completion_median"] == (20 + 40) / 2  # 20 for c__c-1, 40 for d__d-1


def test_length_skips_multi_attempt_and_uses_user_before_last_assistant():
    r = lc.lengths(OAL)
    assert r["n"] == 3 and r["skipped_multi_attempt"] == 1
    assert sorted(r["final_prompt"]) == [130, 300, 450]
    assert sorted(r["final_prompt_no_reasoning"]) == [130, 250, 450]  # d__d-1 minus asst1's 50
