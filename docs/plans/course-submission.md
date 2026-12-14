# Course submission plan

Scope follows T2 (evaluation), the existing T24 runner and the Console. See [product scope](../specs/proposal.md), [tasks](../specs/tasks.md), [design](../specs/design.md) and the [tool contract](../specs/contracts/tools.md). Keep the runtime and its authorization rules intact.

1. Check the current Console against the runner with a scripted checkout test. Align tool names and edit inputs with the five-tool contract. Exercise both approval and rejection.
2. Integrate the English ticket workbench and saved cases into this repository. Keep offline review available without a model or dependency installation. Test playback, local review, draft export and live verification.
3. Reproduce the offline cache experiment with pinned data. Add an independent local SymPy test command and checks for recorded runs. Distinguish report-only aggregates and local runs from Docker grades.
4. Provide a reviewer-facing README, setup, results, provenance and troubleshooting. Run clean installation, build, tests, link and artifact checks. Package only versioned content. Preserve the original history and do not alter the roadmap status.

## Published SWE-bench records

Extend step 3 with the T24-S release. Verify the archive digest, pinned task lists and final outcomes, and export only the measurements needed to audit the 30 development and 22 repeat runs. Test missing and duplicated observations, grade mismatches, non-graded failures and paired comparisons. Regenerate the notebook from the individual results and verify the offline commands in CI. Keep the historical source and local SymPy checks distinct.
