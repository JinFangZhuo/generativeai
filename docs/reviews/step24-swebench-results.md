# Step 24 · SWE-bench evidence

[Plan](../plans/course-submission.md) · [Reproduction guide](../REPRODUCING.md#online-study) · [Measurements](../../results/swebench/)

## Implementation

The release supplies the previously missing outcomes. The [importer](../../scripts/swebench_results.py) pins the archive, reads the two study groups in a single pass and checks each outcome against its grading evidence. It publishes a small CSV with one observation per task and repeat. Only the optional source check requires a decompressor. The notebook and local command share the aggregation code.

## Verification record

- Checked the archive digest, 52 task records, 46 grading reports, six stopped runs, both task-set hashes and both source summaries. Verified the CSV against a second independent read of the archive.
- Ran the offline command with site packages disabled and executed all five notebook code cells. The recorded outcomes, paired comparisons, token costs and context percentiles matched the report.
- Ran 88 Python tests including the [five study tests](../../eval/tests/test_swebench_results.py). Checked the new files for local paths.

## Deviations from the plan

None. The original source revision and exact YAML configuration remain external to this checkout. The study reproduces recorded measurements and does not invoke the model.

## Review questions

- Why do six runs enter the denominator without a grade?
- Why do paired comparisons use the same 11 task IDs across three runs?
- What changes when the flagged task is removed from all three runs?
