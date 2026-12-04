# Trace fixtures

Real runs used by offline analysis (`scripts/run-anatomy.py`, `scripts/context-replay.py`), included verbatim and append-only (never modified), so the analysis can be re-run from git alone. Each directory's `MANIFEST.md` records the source, role, result, cost and the sha256 of every file; `raw.jsonl` is gzip-compressed.

This differs from the plan's Global Constraints ("run artifacts go to `eval/runs/` and are not committed to git"): on 2026-11-28 the author agreed to check in these analyzed runs as fixtures (other runs still stay out of git); before check-in, check-secrets scanned them clean (including the gzip contents).

| Directory | Role |
|---|---|
| `2026-11-28-astropy-13579-qwen3.6-cap100` | Heavy-tail cost regression case (not counted in the baseline) |
| `2026-11-26-smoke-astropy-12907-qwen3.6-mac-a` | Mac smoke run, used for replay fitting |
| `2026-11-26-smoke-astropy-12907-qwen3.6-mac-b` | Mac smoke re-run, used for replay fitting |
| `2026-11-27-smoke-astropy-12907-qwen3.6-x86` | x86 smoke run (acceptance 9), used for replay fitting |
