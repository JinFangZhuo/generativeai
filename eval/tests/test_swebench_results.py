"""Check the offline table and the importer's failure cases without network access."""
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
import swebench_results as study


def test_released_counts_and_paired_outcomes():
    rows = study.read_rows()
    result = study.analyze(rows)
    assert result["baseline"]["outcomes"] == {"resolved": 24, "unresolved": 5, "tool_budget": 1}
    assert result["repeats"]["outcomes"] == {"resolved": 13, "unresolved": 4, "tool_budget": 3, "timeout": 2}
    assert result["baseline"]["cost_cny"] == pytest.approx(8.1865088)
    assert result["repeats"]["cost_cny"] == pytest.approx(7.762343)
    assert result["baseline"]["completed_calls"] == 1487
    assert result["repeats"]["completed_calls"] == 1229
    assert result["baseline"]["malformed"] == 15
    assert result["repeats"]["malformed"] == 18
    assert result["baseline"]["peak_tokens_p50_p95_max"] == [37623, 86955, 126937]
    assert result["repeats"]["peak_tokens_p50_p95_max"] == [44963, 89781, 136732]
    assert result["overlap_baseline_resolved"] == 8
    assert result["disagreements"] == [1, 2, 1]
    assert study.analyze(list(reversed(rows))) == result


def test_leave_one_task_out():
    result = study.analyze(study.read_rows(), omit=study.FLAGGED)
    assert (result["baseline"]["resolved"], result["baseline"]["runs"]) == (23, 29)
    assert (result["repeats"]["resolved"], result["repeats"]["runs"]) == (12, 20)
    assert sum(result["disagreements"]) == 2


def test_cannot_substitute_a_duplicate_or_drop_a_timeout():
    rows = study.read_rows()
    with pytest.raises(ValueError):
        study.analyze(rows[:-1] + [rows[0]])
    with pytest.raises(ValueError):
        study.analyze([row for row in rows if row["outcome"] != "timeout"])


def test_grade_must_agree_with_record():
    record = {"failure_type": "none", "grade_status": "resolved", "grade_arch": "amd64"}
    grade = {"patch_successfully_applied": True, "infra_failure": False, "resolved": True}
    assert study.outcome(record, grade) == "resolved"
    for bad in (None, dict(grade, resolved=False), dict(grade, infra_failure=True)):
        with pytest.raises(ValueError):
            study.outcome(record, bad)


def test_archive_checksum_is_required(tmp_path):
    path = tmp_path / "other.tar.zst"
    path.write_bytes(b"other revision")
    with pytest.raises(ValueError, match="SHA-256"):
        study.from_archive(path)
