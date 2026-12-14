"""Context growth and per-call output length (docs/plans/2026-11-30-T24-G-offline-compaction-analysis.md Task 3). Uses only small synthetic samples, does not read real data."""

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


gr = _load("growth")
lc = _load("length_check")
OAL = FIX / "oa_length.jsonl"


def _asst(prompt, completion, reasoning):
    usage = {"prompt_tokens": prompt, "completion_tokens": completion, "completion_tokens_details": {"reasoning_tokens": reasoning}}
    return {"role": "assistant", "content": None, "extra": {"response": {"usage": usage}}}


def _tool(output, raw=None):
    return {"role": "tool", "content": json.dumps({"returncode": 0, "output": output}), "extra": {"raw_output": output if raw is None else raw}}


TRUNC = {"role": "tool",
         "content": json.dumps({"returncode": 0, "warning": "Output too long.", "output_head": "a" * 5000, "output_tail": "b" * 5000, "elided_chars": 2345}),
         "extra": {"raw_output": "x" * 12345}}

# a1 -> short tool -> a2 -> tool + malformed user (retained reasoning cleared, negative increment) -> a3 -> truncated tool -> a4
OA_MSGS = [
    {"role": "system", "content": "s"}, {"role": "user", "content": "task"},
    _asst(100, 30, 20), _tool("ok"),
    _asst(163, 40, 10), _tool("yy"), {"role": "user", "content": "Tool call error:\n\n<error>bad</error>"},
    _asst(150, 25, 15), TRUNC,
    _asst(3175, 5, 0),
]


def test_final_no_reasoning_agrees_with_length_check():
    series, skipped = gr.load_oa(OAL)
    r = lc.lengths(OAL)
    assert skipped == r["skipped_multi_attempt"] == 1
    assert sorted(s[-1]["prompt_no_reasoning"] for s in series) == sorted(r["final_prompt_no_reasoning"])
    assert sorted(s[-1]["prompt"] for s in series) == sorted(r["final_prompt"])


def test_retained_reasoning_resets_after_user_message():
    s = gr.step_series(OA_MSGS)
    assert [x["prompt"] for x in s] == [100, 163, 150, 3175]
    assert [x["prompt_no_reasoning"] for x in s] == [100, 163 - 20, 150, 3175 - 15]
    assert [x["reasoning"] for x in s] == [20, 10, 15, 0]


def test_tool_tokens_skip_format_error_and_negative_step():
    s = gr.step_series(OA_MSGS)
    # 163-100-30; after a2 there is a malformed user and the increment is negative -> not counted; 3175-150-25; no request after a4 -> not counted
    assert [x["tool_tokens"] for x in s] == [33, None, 3000, None]


def test_truncated_output_shown_vs_raw():
    s = gr.step_series(OA_MSGS)
    assert (s[2]["tool_chars_shown"], s[2]["tool_chars_raw"]) == (10000, 12345)
    assert (s[0]["tool_chars_shown"], s[0]["tool_chars_raw"]) == (2, 2)
    assert s[3]["tool_chars_shown"] is None  # a step without tool output does not count as an output


def test_empty_raw_output_is_zero_not_content():
    s = gr.step_series([{"role": "user", "content": "task"}, _asst(10, 1, 0), _tool(""), _asst(50, 1, 0)])
    assert (s[0]["tool_chars_shown"], s[0]["tool_chars_raw"]) == (0, 0)


def test_empty_output_with_exception_counts_exception_text():
    exc = "An error occurred while executing the command: Command 'sleep 99' timed out after 30 seconds"
    timeout = {"role": "tool", "content": json.dumps({"returncode": -1, "output": "", "exception_info": exc}), "extra": {"raw_output": ""}}
    s = gr.step_series([{"role": "user", "content": "task"}, _asst(10, 1, 0), timeout, _asst(50, 1, 0)])
    assert s[0]["tool_chars_shown"] == len(exc)  # what the model sees is the timeout error


def test_truncation_counted_by_marker_not_raw_length():
    # raw longer than shown but without a truncation marker (e.g. 3,343 vs 3,335) does not count as truncated
    msgs = [{"role": "user", "content": "task"}, _asst(10, 1, 0), _tool("z" * 3335, raw="z" * 3343), _asst(50, 1, 0)]
    assert gr.summarize([gr.step_series(msgs)])["truncated_outputs"] == 0


def test_mercor_failed_calls_excluded():
    s = gr.mercor_series(json.loads((FIX / "mercor_tiny.json").read_text()))
    assert [x["prompt"] for x in s] == [100, None, 140, 180]
    assert [x["tool_tokens"] for x in s] == [10, None, 10, None]  # failed calls not counted; no tool after the last step
    assert s[0]["reasoning"] == 20 - 5 - 3
    assert all(x["prompt_no_reasoning"] is None for x in s)  # whether mercor's reasoning is in the prompt cannot be deducted step by step
    assert [x["tool_chars_shown"] for x in s] == [2, None, 2, None]  # after a failed call comes the framework's parse error, not tool output
    assert all(x["tool_chars_raw"] is None for x in s)


def test_mercor_parse_error_after_ok_call_is_not_tool_output():
    # after a successful call, when the reply fails to parse the framework returns only a parse error (the command did not run) -> not tool output; one with warnings still contains real terminal output -> counted
    log = [{"prompt_tokens": p, "completion_tokens": 20, "tool_call_output_tokens": 7} for p in (100, 130, 160)]
    tm = [{"role": "assistant", "content": "a1"},
          {"role": "tool", "content": "Previous response had parsing errors:\nERROR: No valid JSON found in response"},
          {"role": "assistant", "content": "a2"},
          {"role": "tool", "content": "Previous response had warnings:\nWARNINGS: - x\n\nNew Terminal Output:\nok"},
          {"role": "assistant", "content": "a3"}]
    s = gr.mercor_series({"trajectory": {"trajectory_messages": tm, "trajectory_output": {"usage_metrics": {"call_log": log}}}})
    assert [x["tool_tokens"] for x in s] == [None, 7, None]
    assert s[0]["tool_chars_shown"] is None and s[1]["tool_chars_shown"] == len(tm[3]["content"])


def test_summarize():
    a = gr.step_series(OA_MSGS)
    b = gr.mercor_series(json.loads((FIX / "mercor_tiny.json").read_text()))
    r = gr.summarize([a, b, []])
    assert r["trajectories"] == 2 and r["failed_calls"] == 1
    assert r["steps"]["max"] == 4 and r["steps"]["n"] == 2
    assert r["final_prompt"]["max"] == 3175 and r["final_prompt"]["n"] == 2
    assert r["final_prompt_no_reasoning"]["n"] == 1 and r["final_prompt_no_reasoning"]["max"] == 3160
    assert r["peak_prompt"]["p50"] == 180
    assert r["peak_prompt_no_reasoning"] == {"n": 1, "p50": 3160, "p90": 3160, "p95": 3160, "p99": 3160, "max": 3160}
    assert r["peak_prompt_over"] == {65536: 0, 131072: 0, 262144: 0}
    assert r["tool_tokens"]["n"] == 4 and r["tool_tokens"]["max"] == 3000
    assert r["tool_steps_without_tokens"] == 1  # OA's a2 (malformed)
    assert r["tool_chars_shown"]["n"] == 5 and r["tool_chars_shown"]["max"] == 10000
    assert r["tool_chars_raw"]["n"] == 3 and r["tool_chars_raw"]["max"] == 12345
    assert r["truncated_outputs"] == 1


def test_peak_over_is_none_without_no_reasoning_series():
    r = gr.summarize([gr.mercor_series(json.loads((FIX / "mercor_tiny.json").read_text()))])
    assert r["peak_prompt_no_reasoning"] == {"n": 0}
    assert r["peak_prompt_no_reasoning_over"] is None  # mercor has no such measure; not 0 entries


def test_mercor_residuals():
    r = gr.mercor_residuals([gr.mercor_series(json.loads((FIX / "mercor_tiny.json").read_text()))])
    # only 140->180 remains: 180-140-10 = 30; minus completion 20 gives 10, minus visible 5+3 gives 22
    assert r["n"] == 1
    assert r["inc_minus_completion_minus_tool_p10_p50_p90"] == [10, 10, 10]
    assert r["inc_minus_visible_minus_tool_p10_p50_p90"] == [22, 22, 22]
