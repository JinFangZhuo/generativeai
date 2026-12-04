# T2 Evaluation framework v1 and baseline: one command drives pi on SWE-bench tasks in an offline Docker container, grades in a fresh container, and aggregates; the framework and smoke test pass, the dev-v1 baseline is not finished

> Scope: `docs/plans/2026-11-25-T2-eval-framework.md`. Small tasks completed: T2-0 through T2-15, and T2-14b (T2-12 and T2-13 were done only as slimmed-down versions per the "MVP milestone"; Steps 1-3 of T2-15 are checked off, but the smoke-v1 x86 gold-standard preflight required by Step 2 was not run separately, and has been corrected in the plan as an omission). The parts of the T2-17 closing gate already done: the overall review, the acceptance 1-10 checklist, and the closing consistency check have all been written into the implementation notes "T2 closing (appended 2026-11-28)". This document is the project-log item of the closing gate.
> Not finished: none of Steps 1-5 of T2-16 are done. Both launches of the Qwen group were aborted, and neither reconciliation nor the baseline report was done; the Kimi group was postponed by the author's decision on 2026-11-27, and T2 does not run it. T2-17 still needs the walkthrough self-test and, after the author agrees, `[x]`. The GitHub Actions x86 preflight in T2-11 Step 4b was cancelled by plan B. Two TS issues left by the overall review are deferred until after T2. Acceptance criteria 2 and 5 are only partly met, and criterion 6 is not met; see the implementation notes "Acceptance 1-10 check".
> Commits: `15b3f77..90e410c`, 112 commits in total (as of before this document is committed) (`git log 15b3f77..HEAD --oneline`). By type (counted as of dbf55d6): docs 62, fix 25, feat 13, test 5, chore 3, ci 2, build 1. `git diff --stat` shows 119 files, +32053/-202, of which `eval/traces/` accounts for 47 files and +24080 lines, being the fixed test cases of collected traces. The documentation changes written today for closing (plan, implementation notes, proposal) were committed in `90e410c`, and this document has been read.
> Re-run on the spot (HEAD `dbf55d6`, macOS arm64, Docker 29.3.1):
> - `pnpm test` → 26 files, 551/551 passed (89.06 s);
> - `pnpm typecheck` → exit 0;
> - `eval/.venv/bin/pytest eval/tests -q -m "not docker"` → 193 passed, 51 deselected (168 s);
> - `pnpm vitest run tests/integration/pi-request-capture.test.ts` → 9/9;
> - `eval/.venv/bin/pytest eval/tests/test_report.py -k end_to_end -q` → 1 passed (59.5 s), and afterwards there were 0 containers and networks carrying the `fp-run` label;
> - the offline analysis scripts in Section 3 were all run too, and the results match the implementation notes and the execution ledger.
>
> Not re-run:
> - The full Docker `pytest eval/tests` → cited from the execution ledger line "401/403 abort fix 9907ab6" (244 passed, no warnings). After 9907ab6, nothing changed in `eval/forgepilot_eval`, `eval/tests`, `eval/configs`, or `packages` (`git diff --stat 9907ab6..HEAD -- ...` is empty).
> - All real-model runs → cited from the implementation notes sections "T2-14", "T2-14 re-run", "T2-14b Step 5", "T2-15", "dev-v1 finalization", "baseline first launch 403", "baseline second launch and plan C".
> - The run of the main command against a real model needs a key and costs money, and was not re-run.

Sources of evidence for this document:
- the full plan;
- acceptance criteria 1-10 of T2 in `tasks.md`;
- ADRs 005, 011, 016, 017;
- design 3.11;
- the implementation notes `docs/reviews/step02-eval-framework.md`: section 0, each deviation table, the sections from T2-14 to "T2 closing"; appendices A/B were not read closely;
- the full execution ledger `.superpowers/sdd/2026-11-25-T2-eval-framework/progress.md`, plus `request-capture-report.md`, `final-review.md`, and `prebaseline-rereview.md` in the same directory. `external-comparison.md` was only read at the start, as background, and this document cites none of the scores in it;
- the main entry code: `eval/forgepilot_eval/{__main__,run_task,sandbox,repo_prep,grade,report,policy,engine_client}.py`, `eval/runtime/*`, `eval/configs/qwen3.6.yaml`.

---

## 1. How this stage was completed

**Division of labor.**
- **Author**: the spec, the plan, all trade-off decisions, and the code review after each small task. Items in the plan marked "author addition", "author addition 2", and entries in the deviation tables' "confirmed by" column that name the author are the author's decisions.
- **AI (Claude)**: the control session dispatches sub-agents to write code according to the plan. Every small task goes through the same flow: implementer → spec + quality review → ponytail anti-over-engineering review → rework and re-review → check off → stop and wait for the author. The control session's rulings are recorded as "Ruling", in the implementation notes appendix "Execution ledger transcript".
- **Collaborator**: T2-6 through T2-9 were pushed directly by a collaborator after finishing on Windows + WSL2 x86, with commits under the author's own git identity and without implementer reports (execution ledger 2026-11-25, the line "11 extra commits on the remote"). The author therefore required a supplementary review: 4 task reviewers and 1 ponytail reviewer were dispatched in parallel, and the control session re-ran the full test suite on the Mac.

**Process.**

1. **Spec → plan.**
   - The plan first went through one sub-agent review, with the reviewer looking from the perspective of a senior agent engineer, and all of the "must change" and "suggested change" items they raised were adopted.
   - The author added 8 more items (author additions 1-8), and in the second round added opinions on budget, resume consistency, reasoning tokens, and so on (author addition 2).
   - Before starting, ten kickoff decisions D1-D10 were set:
     - D1 the task container is offline, and the key lives only in the side-channel proxy;
     - D2 connect to the runner over a stdio bridge;
     - D3 add a "model request finished" event;
     - D4 grade with swebench 5.x in a fresh container;
     - D5 scale and number of repetitions;
     - D6 held-out set postponed;
     - D7 prompt, tools, sampling parameters, and limits;
     - D8 temporary dangerous-command list;
     - D9 Python version;
     - D10 scoring convention.
2. **T2-0 gate: verify the external conditions first, then write code.** The conclusions fall into two kinds.
   - Findings that change direction:
     - `qwen3-coder-next` returns 404 on Bailian;
     - Moonshot has marked `kimi-k2.6` as deprecated;
     - the SWE-bench image's `/testbed` retains commits and tags from after the benchmark (implementation notes 0.3, 0.8a).
     - The author therefore wrote ADR 017: no primary-model selection; use Qwen3.6-35B-A3B directly, and call Kimi through Bailian.
   - Facts that later tasks must take from measurement:
     - the actual import path of swebench 5.0.2 differs from the guess in the plan (0.2);
     - when there are cache hits, `totalTokens = input + cacheRead + output` (0.6).
3. **T2-1 through T2-11: build the parts first.** The order is:
   - the M3 and M5 left over from T1;
   - the new event;
   - the stdio bridge;
   - the Python client and interception policy;
   - the run bundle;
   - the model proxy;
   - containers and networks;
   - history truncation;
   - grading;
   - the task set and gold-standard preflight.
4. **MVP milestone (author, 2026-11-26).** The author felt the design was heavy, and decided that T2-12 and T2-13 would first be done as slimmed-down versions, followed by the T2-14 Mac cold smoke test, with the rest moved later. After it ran through, the author cut items one by one according to "what is the minimum needed to produce a baseline" (plan B, 2026-11-27):
   - the dev set became 30 tasks, 2 repetitions each;
   - no concurrency, no mid-run budget cancel, no proxy reconciliation;
   - added T2-14b: repetition, statistics, minimal resume, Kimi smoke test.
5. **Moving to a server.** The author decided to run only Qwen, and rented an Alibaba Cloud Hong Kong x86 server. On the server, the following were done in order:
   - the x86 smoke test;
   - dev-v1 finalization;
   - fixes after the overall review;
   - two baseline launches, both aborted;
   - offline cost diagnosis.
6. **Closing plan C (author, 2026-11-28).** Do the closing items that do not depend on the baseline first; acceptance criteria 2, 5, 6, and others will be filled in after the baseline finishes.

**Verification methods.**
- **RED first, then implement.** Every small task records its RED symptom. Step 3 of T2-1 even states "if the symptom differs from what is written here, stop".
- **Mutation checks.** Three examples:
  - T2-9 ran 11 mutations, all caught by the tests;
  - T2-7 ran 4;
  - in T2-8, the first mutation "put the key in the command-line arguments" was **not caught**, because `docker inspect` cannot see CLI arguments. It was caught only after the test was changed to watch the argv of every docker call (plan Task 8 check-off record).
- **Small-batch validation first.** The scale was enlarged step by step:
  - a 1-instance smoke test on the Mac;
  - a re-run specifically to check `docker top` and curl inside a running container;
  - the x86 smoke test;
  - the 30 images of dev-v1 each run once for a truncation check (overall review I3);
  - only then was the baseline launched, with a brake rule set in advance: after the first 5 tasks finish, project the full cost from actual spend, and stop first if it exceeds 2 times the quote (proposed by the control session, accepted by the author together with the quote).
- **Verification on real images.** The effective base and truncation were each tested once on the swebench images and the Epoch images, which uncovered two kinds of problems not present in the synthetic repositories: old commits with a badTimezone, and an all-zero bad reference `origin/HEAD` (plan Task 9 check-off record).

**Detours, rework, and decisions (who decided).**
- **Errors in the evaluation protocol layer quietly contaminate the denominator.** There were four in total; the first three were reported by the overall review (AI sub-agent, `final-review.md`), and the fourth was hit at launch:
  - after the proxy container died, all later runs were recorded as `run_failed` and left in the denominator (I1);
  - the rate-limit regex `429|rate.?limit` matches numbers like `264292`, recording real failures as rate limiting and excluding them, which inflates the success rate (M2);
  - the attempt directory was mounted into the container as a whole and writable, so the agent could plant symlinks and make the host (root on the server) write to arbitrary paths (I2);
  - at the first baseline launch, Bailian returned 403 for every request (the account had "free quota only" on), so every task would be recorded as `run_failed`, quietly producing a 0% baseline.
  - Handling: for the first three, the author decided the fixes (a model-service error counts as `infra_error`, with design 3.11 changed first; the mount changed to a subdirectory; the proxy checked before each attempt). For the 403 case, the author decided "401/403 immediately aborts the whole evaluation" (`9907ab6`).
- **A real bug in T2-6 only surfaced at T2-13.** When `fp-env.sh` sources conda activate it passes no arguments, so the runner's arguments were taken as arguments of activate, and every real run would end in `infra_error`. T2-6's test only covered the no-argument call, and T2-12 used an image without conda, so neither caught it. Following workflow 3.3, a reproducing test was written first and then the fix (`86eb4d1`).
- **The smoke set shrank from 2 tasks to 1 (author's decision).**
  - Of the 3 candidates, django-11099 has a FAIL_TO_PASS that still passes with an empty patch; requests-2317's tests depend on the external network. Neither meets the inclusion criteria.
  - The remaining astropy-12907 has a dirty working tree in the Epoch arm64 image. The author then decided: the Mac uses the official arm64 image, and the rule is set that "a dirty working tree is an error".
- **The first finalization of dev-v1 failed.** Docker Hub anonymous pulls were rate-limited, and 17 candidates could not be measured. After the author ran `docker login` on the server by hand, the same seed was re-run, taking 2989 seconds.
- **Second launch: over budget on the first task.** The first task `astropy__astropy-13579` used 93 requests and 13.50 CNY. The control session stopped according to the brake rule set in advance. The author first chose plan C (tool cap 100 → 40), then withdrew it after the offline analysis and restored 100. The reasons: 13579 is the only "1-4 hours" task in dev-v1; the 100-call cap already limits the cost of a single task to about 11-16 CNY; and a cap of 40 would truncate hard tasks (implementation notes "T2 closing", deviation table).
- **After the supplementary review of T2-6~9, the author added a new hard rule**: deviations from the plan must leave a record stating the proposer, reason, evidence, and confirmer; without the author's confirmation it may not be checked off; "author's decision" may be written only where the author's own words exist (workflow 3.3, commit `a04fc7e`).

**A transferable lesson.** The most dangerous thing in an evaluation framework is not a crash, but **a status that shows complete while the denominator is quietly wrong**. Of the four problems above, none raises an error; they only push the numbers too high or too low. So "whose fault this failure counts as" must be written as rules, and written into the spec first:
- the agent's failures stay in the denominator;
- infrastructure failures are retried and then excluded, and listed one by one;
- account-level errors abort the whole evaluation directly.

Then every rule needs a test and a counterexample (for example, `264292` must not be taken as 429).

---

## 2. Overall goal and core logic

### 2.1 Goal and deliverables

**Goal** (tasks.md T2): build the "ruler" for every later change. One command runs a versioned SWE-bench task set and outputs:
- success rate: mean, variation, and interval;
- tokens, turns, time, failure types, cost;
- full traces.

And produce the dev-set baseline report for the Qwen primary model.

**Deliverables** (✓ delivered, ✗ not delivered):

| Item | Status | Evidence / scope |
|---|---|---|
| Python evaluation framework `eval/forgepilot_eval/` | ✓ | 11 files, +1503 lines this stage; tests `eval/tests/` 10 files +2564 lines (`git diff --numstat`) |
| TS side: stdio bridge `packages/engine-client/src/stdio-bridge.ts`, contract event `model.request.finished`, diagnostics file open deadline (M3) | ✓ | Contracts `engine.md` and `agent-events.md` have not changed since T2-4 (implementation notes "closing consistency check") |
| Model proxy `eval/runtime/model-proxy.mjs`, bundle script `scripts/build-eval-bundle.sh`, launch scripts `fp-entry.sh` / `fp-env.sh` | ✓ | The sha256 of node and rg match the official checksum files; fd has no official checksum file, so the GitHub API digest was used (author confirmed) |
| Evaluation configs `eval/configs/qwen3.6.yaml`, `kimi-k2.6.yaml` | ✓ | Sampling parameters are taken from the values used for SWE evaluation in the model card, with the source in the config comments |
| Task set `smoke-v1` | ✓ | 1 task (astropy-12907), sha256 `7462bbd3…6ecd` |
| Task set `dev-v1` | ✓ | 30 tasks covering 11 repositories; 44 of 45 candidates passed the preflight, `psf__requests-1921` excluded; seed 20261125; sha256 `e9c3137d…e002` (implementation notes "dev-v1 finalization") |
| 4 real smoke runs | ✓ | All resolved 1/1. Mac Qwen twice, 0.4198 CNY and 0.7642 CNY; Mac Kimi 1.0566 CNY; x86 Qwen 0.7732 CNY |
| Offline diagnostics: `scripts/run-anatomy.py`, `scripts/context-replay.py`, `tests/integration/pi-request-capture.test.ts`, `eval/traces/` (4 runs, 4.5 MB) | ✓ | Read existing files only, no API calls |
| Qwen baseline on dev-v1 (30 tasks × 2 runs) | ✗ | Both launches aborted: one all 403 with cost 0; one finished only the first task, at 13.50 CNY |
| Baseline report `docs/evals/<date>-T2-baseline.md`, bill reconciliation | ✗ | Not written, not reconciled |
| Kimi group | ✗ (postponed) | tasks.md acceptance criterion 6, author 2026-11-27 |

Real-model cost this stage: the 4 smoke runs above plus 13579, estimated at unit price at about 16.5 CNY (the `actual_cost` of the 4 smoke runs plus 13579 added up), **not reconciled against the bill**. The implementation notes also state that the Mac smoke-run cost may have been offset by the free quota. The probe requests of T2-0 did not have their cost recorded separately.

### 2.2 Main entry

```bash
PYTHONPATH=eval eval/.venv/bin/python -m forgepilot_eval run \
  --config eval/configs/qwen3.6.yaml \
  --taskset eval/tasksets/dev-v1.json \
  --repeats 2 \
  --out eval/runs/<name> \
  [--env-file <.env path>] [--resume] [--yes]
```

- The entry is `main()` → `run_eval()` in `eval/forgepilot_eval/__main__.py`.
- Exit codes:
  - 0: the evaluation is complete, and the check-secrets scan is clean;
  - 1: the evaluation is invalid, the scan found problems, the user cancelled, or the model service returned 401/403 and aborted;
  - 2: the pre-launch checks did not pass.
- `--env-file` defaults to `.env` at the repository root. The key is read only from this file, and handed only to the proxy container.

### 2.3 Flow diagram

```
Task set JSON (instance_ids, per-platform name@digest, probe_blobs) + config YAML + one key in .env
  │
  ▼  pre-launch checks ──[validation gate] Does the bundle have bin/fp-entry and VERSION? Is there an image for this platform? Does .env have a key?
  │               --out already exists without --resume → refuse; with --resume → check the four items in run.json
  ▼  print the estimated cost (tasks × repeats × assumed_tokens_per_run) ──[human gate] wait for confirmation (--yes skips)
  ▼  start_proxy: proxy container fp-proxy-<run>, attached to the internal network and an egress network dedicated to this run, the key passed in by -e variable name
  │
  ├─ for each repeat k, for each task (skip if rep-k/<id>/done.json already exists):
  │    for each attempt (D10: infra_error / rate_limited retried at most 2 times):
  │      ──[validation gate] Is the proxy still running? If not, abort and do not write done.json
  │      Sandbox: new container, attached only to the --internal network, /fp read-only, /fp-out = fp-out/ under the attempt directory
  │        ├ resolve_effective_base ──[validation gate] Is the working tree clean? Is base_commit HEAD or its ancestor?
  │        ├ truncate_history + verify_truncated ──[validation gate] Only fp-base left? Gold-standard blobs not findable?
  │        ├ docker exec -i … /fp/bin/fp-entry → stdio bridge → runner → pi (model request → proxy → Bailian)
  │        │    each tool call → intercept_request → Policy.decide (tool allow-list / dangerous commands / 100-call cap)
  │        ├ _classify: timeout / tool_budget / run_failed / rate_limited / infra_error / none
  │        │    ──[validation gate] 401/403 → ProviderAccessError, abort the whole evaluation
  │        └ extract_patch (git add -A && git diff --cached --binary <effective base>) → delete container
  │      failure_type == none → grade: new container from the same image, default network, swebench's fallback chain and eval_script
  │           an infra_error in the grading phase only re-grades (at most 2 times), and does not re-run the agent
  │    ──[validation gate] check the proxy once more → write done.json
  ▼  aggregate: D10 exclusion → success rate, per-repeat mean and sample standard deviation, per-task bootstrap 95% interval, tokens/turns/time, failure counts, cost
  ▼  summary.json / summary.md
  ▼  finally (including exceptions and SIGTERM): save proxy.jsonl → check-secrets scan ──[validation gate] → cleanup_run deletes containers and networks by label
```

### 2.4 What happens internally, step by step

1. **Pre-launch checks** (`run_eval` in `__main__.py`).
   - **What it does**: confirms that the bundle, the image for this platform, and the key are all present; with `--resume`, checks the four items `config_hash`, `taskset_sha256`, bundle `VERSION`, and `repeats` in `run.json`.
   - **Why**: a wrongly written path should fail before any container is started; resuming after a config change would mix two scoring conventions into the same denominator.
   - The estimated cost is computed from `assumed_tokens_per_run`, and the source of the assumption is printed too. Qwen's current value is 400000 input + 13000 output, sourced from the measured smoke-2026-11-26 ×2.
2. **Proxy** (`start_proxy` in `sandbox.py`, `eval/runtime/model-proxy.mjs`).
   - **What it does**:
     - allows only `POST /<route>/chat/completions`;
     - rewrites `model` to a fixed ID;
     - removes web-search-type parameters;
     - writes the sampling parameters `temperature` and `top_p`;
     - substitutes the real key;
     - writes one log line per request, recording only field names, sampling parameters, and status codes.
   - **Why**: the task container must not have the key and must not be able to reach the internet. Also, pi 1.5.1 does not send `top_p`, and sends `temperature` only when the call arguments carry it (T2-12 deviation table), so the proxy writes the sampling parameters in, without changing the contract.
   - The proxy is not attached to Docker's default network, because the grading container runs code written by the agent in the default network (found in the T2-7 review, decided by the author).
3. **Task container** (`Sandbox` in `sandbox.py`).
   - **What it does**: started with `docker run -d --network fp-eval-<run>`, which is an `--internal` network; `-v bundle:/fp:ro`; `-v <attempt directory>/fp-out:/fp-out`; the container carries the label `fp-run=<run>`.
   - **Why**: access to github, `host.docker.internal`, and 1.1.1.1 from inside the container must all fail (T2-14 re-run: curl exit codes 6/6/7). Mounting only the `fp-out` subdirectory means files written by the host itself cannot be hijacked by symlinks from inside the container (I2 fix).
   - The node, rg, fd, and runner in the bundle are packaged by `scripts/build-eval-bundle.sh`; `fp-env.sh` first activates the testbed conda environment, so the `python` the agent runs is the one in `envs/testbed`.
4. **Effective base and history truncation** (`repo_prep.py`).
   - **What it does**:
     - the effective base is taken as the HEAD at container start (the author pointed out on 2026-11-25: the swebench image's HEAD is an environment commit named `SWE-bench` on top of `base_commit`, and it must not be deleted as a leak);
     - keep only the `fp-base` branch, and delete other refs, bad refs under `.git/refs` that for-each-ref cannot see, extra entries in `packed-refs`, and pseudo-refs;
     - after `reflog expire`, run `gc --prune=now`;
     - finally four self-checks: `rev-list --all --not <base>` is empty; only one ref `fp-base` remains; `fsck --connectivity-only --unreachable` is empty; the gold-standard blobs in the task set cannot be found with `cat-file -e`.
   - **Why**: the image carries post-fix commits and tags (0.3), and an agent running `git log --all` could see the answer (acceptance criterion 8). If the self-check fails, `HistoryLeak` is raised, and such deterministic image problems are not retried.
5. **Running the agent** (`run_task` in `engine_client.py`, `packages/engine-client/src/stdio-bridge.ts`).
   - **What it does**:
     - Python starts the stdio bridge with `docker exec -i <container> /fp/bin/fp-entry <runner arguments>`, one protocol message per line;
     - a reader thread puts stdout lines into a queue, and the main loop takes them out with a timeout;
     - on reaching the wall-clock limit (1800 s) or exceeding the tool-call cap, it writes `cancel`; if there is still no terminal event after 15 seconds, it deletes the container and kills the bridge process.
   - **Why**: the protocol itself is unchanged (T1's WebSocket frames, replaced one for one by JSON lines), and the runner still listens only on 127.0.0.1 inside the container. The evaluation framework imports no TS code, so connecting Claude Code in T12 needs no change to it (acceptance criterion 7).
   - The agent loop, tools, and retry are all **provided by pi 1.5.1**; this project is only responsible for driving and interception.
6. **Interception policy** (`policy.py`).
   - **What it does**:
     - rejects tools that are not activated;
     - rejects a bash command that hits the dangerous list at a "command position": the command position means the start, or after `;`, `&`, `|`, a newline, `$(`, or a backtick, and separators inside single quotes do not count;
     - rejects the 101st call and sets `exhausted`, and `should_cancel` cancels the task.
   - **Why**: it must block genuinely dangerous commands but must not mistakenly block commands like `grep -rn "curl" .`, since false blocks quietly lower the success rate. The known unblocked cases (`sudo curl`, `bash -c '...'`, absolute paths, etc.) are written into D8 and accepted, because the container is offline anyway and the policy service replaces this from T3.
7. **Classification and patch extraction** (`_classify` and `extract_patch` in `run_task.py`).
   - **What it does**: uses the `errorMessage` of the last request to distinguish:
     - a standalone `429` → `rate_limited`;
     - `5xx` or `Connection error.` → `infra_error`;
     - `401/403` → abort the whole evaluation;
     - everything else → `run_failed`.

     The patch is taken with `git add -A && git diff --cached --binary <effective base>` and transferred out via base64.
   - **Why**: `add -A` includes newly created files and binary files; build artifacts ignored by `.gitignore` do not enter the patch, which is intentional. Except for `infra_error`, every run has its patch extracted, kept for diagnosis.
8. **Grading** (`grade.py`).
   - **What it does**: creates a new container from the same image, without mounting the bundle; applies the patch using swebench's `GIT_APPLY_CMDS` fallback chain, restoring the working tree before each retry; runs `make_test_spec(inst).eval_script` with `exec_run_with_timeout`, then decides with `get_eval_report`.
   - **Why**: nothing from the agent container is trusted. The logic for applying patches, running tests, and deciding is all **provided by swebench 5.0.2**. This project's intentional differences are written in the T2-10 deviation table:
     - no `SYS_ADMIN` added;
     - an error is raised directly when `image_assets` is non-empty;
     - when swebench reports `infra_failure`, it is recorded as `infra_error` and excluded, whereas officially it stays in the denominator.
9. **Aggregation** (`aggregate` in `report.py`).
   - **What it does**:
     - D10 exclusion: `infra_error` and `rate_limited` that still fail after retry are recorded as "unmeasurable" and listed one by one; more than 5% makes the evaluation invalid;
     - a non-amd64 grading result in a non-smoke set also makes it invalid;
     - one success rate is computed per repeat, giving the mean and the sample standard deviation (ddof=1);
     - bootstrap per task, resampling 10000 times with seed 0;
     - cost counts `input + cacheRead + cacheWrite` at the input price and `output` at the output price; `reasoning` is already included in `output` and is not counted twice.
   - **Why**: see 4.5 and 4.6.
10. **Closing** (the `finally` in `__main__.py`).
    - **What it does**: in order, saves the proxy log, runs the check-secrets scan, and runs `cleanup_run` to clean up by label; SIGTERM is also mapped to `sys.exit(143)` and goes through the same finally.
    - **Why**: results are written to disk first and cleaned up afterwards; an error during cleanup must not mask the original exception.

---

## 3. Hands-on practice

None of the 5 steps below needs an API key or costs money. I ran each of them in this working tree (HEAD `dbf55d6`), and each one records the actual result. Only Step 4 needs Docker Desktop running.

### Step 1: see pi send the previous turn's thinking back verbatim (fake model, about 1 second)

```bash
cd <workspace root>
pnpm vitest run tests/integration/pi-request-capture.test.ts
```

- **Actual result**: `Tests 9 passed (9)`.
- **Where to look next**: open this test file and find the case that asserts the assistant message in the 2nd request body carries `reasoning_content: "SECRET-THOUGHT-1"`.
- **What to understand**: pi 1.5.1 sends the previous turn's thinking back as `reasoning_content` (`request-capture-report.md`). Among the off-switches tested, the compat flag, the model field, and the thinking level cannot turn it off; only deleting it with the extension's `context` event works.
- **Note**: these tests only prove that "this thinking is in the request body"; they **do not prove that Bailian bills for it** (see the boundaries in Section 5).

### Step 2: call the interception policy directly and see which commands are blocked (no Docker needed)

```bash
PYTHONPATH=eval eval/.venv/bin/python -c "
from forgepilot_eval.config import load_config
from forgepilot_eval.policy import Policy, PolicyConfig
cfg = load_config('eval/configs/qwen3.6.yaml')
p = Policy(PolicyConfig(cfg.tools, cfg.danger_patterns, cfg.max_tool_calls))
for c in ['grep -rn \"curl\" .', 'echo git pushd', 'ls; curl x', 'rm -rf \"/\"', 'sudo curl x', 'grep -E \"wget|curl\" .']:
    print(repr(c), '->', p.decide({'toolName':'bash','input':{'command':c}}))
print('powershell ->', p.decide({'toolName':'powershell','input':{}}))
"
```

Actual output (the reason on the `rm -rf "/"` line is long and omitted here):

```
'grep -rn "curl" .' -> {'decision': 'allow'}
'echo git pushd' -> {'decision': 'allow'}
'ls; curl x' -> {'decision': 'block', 'reason': "dangerous command (matches 'curl')"}
'rm -rf "/"' -> {'decision': 'block', ...}
'sudo curl x' -> {'decision': 'allow'}
'grep -E "wget|curl" .' -> {'decision': 'allow'}
powershell -> {'decision': 'block', 'reason': 'tool not enabled: powershell'}
```

- **What to understand**:
  - a `|` inside quotes is not a command position, so `grep -E "wget|curl"` is allowed;
  - the content inside the quotes of `rm -rf "/"` still takes part in matching, so it is blocked;
  - `sudo curl x` is allowed, which is a known gap that D8 explicitly accepts.

### Step 3: counterfactual replay using the 13579 trace (pure Python standard library, about 0.1 seconds)

```bash
T=eval/traces
python3 scripts/context-replay.py $T/2026-11-28-astropy-13579-qwen3.6-cap100/rep-1/astropy__astropy-13579/1 \
  --out /tmp/fp-replay \
  --fit $T/2026-11-26-smoke-astropy-12907-qwen3.6-mac-a/astropy__astropy-12907/1 \
        $T/2026-11-26-smoke-astropy-12907-qwen3.6-mac-b/astropy__astropy-12907/1 \
        $T/2026-11-27-smoke-astropy-12907-qwen3.6-x86/rep-1/astropy__astropy-12907/1
```

Outputs are in `/tmp/fp-replay/`: `replay.md` (conclusion table), `replay.csv` (per-turn input), `replay.svg` (curve). What stdout prints is `replay.md`. Key lines from the actual result:

- `α = 0.314 token/char` (R² 0.977, 154 points); reconstruction check: total input 7,034,357, equal to the actual value;
- baseline 13.50 CNY (3.45 CNY if priced at an implicit cache of 20%); keeping only the latest 5 tool outputs 9.04 CNY; truncating each output to 4k characters 10.90 CNY; pi compaction 7.12 CNY at contextWindow 65536 and 6.51 CNY at 49152;
- source breakdown: for 13579 the system prompt and task statement are 5%, tool results 39%, text and call arguments 36%, thinking content 19%;

**Change one thing and watch the difference**: remove `--fit` and the three directories after it, and fit using the 13579 trace alone. The result I got: α becomes 0.297 (R² 0.975, 92 points), and "keep only the latest 5" becomes 9.29 CNY. This shows α depends on the samples used for fitting, so the replayed numbers are only estimates.

### Step 4: dissect a run (needs network to read the HF dataset for task difficulty, no key needed)

```bash
PYTHONPATH=eval eval/.venv/bin/python scripts/run-anatomy.py \
  eval/traces/2026-11-28-astropy-13579-qwen3.6-cap100/rep-1/astropy__astropy-13579/1 --out /tmp/fp-anatomy
```

- Outputs are in `/tmp/fp-anatomy/`: `summary.md`, `tokens.csv`, `tokens.svg`, `steps.csv`, `tail.csv`. At runtime it prints an HF unauthenticated warning, which does not affect the result.
- First look at four places in `summary.md`:
  - Section 1: 93 model requests, `tool.started` is also 93, the interception count is 90, and the 3 missing are edit parameter validation failures, calls of which do not pass through the interception callback;
  - Section 2: the input of each request grows linearly at **1,252 tokens/turn** (R² 0.992), 3,837 on the first turn and 129,509 on the last, and is monotonically non-decreasing, meaning no compaction ever happened;
  - Section 4: in the step labels, "exploration" takes 59 steps;
  - Section 5: task difficulty `1-4 hours`; the gold patch changes only 1 file (+3/-1); the agent read this file at step 3 and first edited it at step 19.

### Step 5: fake-model end to end, walking through the main command (needs Docker Desktop, about 1 minute)

```bash
eval/.venv/bin/pytest eval/tests/test_report.py -k end_to_end -q
docker ps -a --filter label=fp-run -q | wc -l      # should be 0
docker network ls --filter label=fp-run -q | wc -l # should be 0
```

- **Actual result**: `1 passed, 33 deselected in 59.50s`, and both counts are 0.
- **What the test does** (`test_end_to_end_smoke_with_fake_model` in `test_report.py`):
  - starts a fake model container in the egress network, scripted for two turns: first `bash: echo fix > new_file.py`, then answer `done`;
  - replaces the Bailian address in the config with the fake model address;
  - calls `cli.main(["run", ..., "--yes"])` directly, running the real smoke-v1 image, real truncation, and real swebench grading.
- **Note on the first run**: the conftest `bundle` fixture first rebuilds `eval/.cache/bundle-linux-arm64`; this machine must also already have the arm64 image of astropy-12907, otherwise it is pulled first, which takes much longer.
- Outputs are under pytest's `tmp_path`, i.e. `pytest-of-<user>/pytest-N/test_end_to_end_smoke_with_fak0/`:

```
.env  c.yaml  fake/{fake.mjs,turns.json}
t13-<8 chars>/
├── run.json  proxy.jsonl  summary.json  summary.md
└── rep-1/astropy__astropy-12907/
    ├── done.json
    └── 1/
        ├── events.jsonl  patch.diff  record.json
        ├── fp-out/{models.json,raw.jsonl}     ← only this subdirectory is mounted into the container
        └── grade/1/{grade.log,report.json}
```

- **Look first at** `summary.md`. What I saw this time: status complete; success rate 0.0% (resolved 0 / denominator 1); `unresolved: 1`; estimated cost 0.86 CNY; actual cost 0.0000 CNY. A success rate of 0 is correct: the fake patch only creates `new_file.py` and does not fix the bug. This shows that grading is genuinely judging right and wrong, rather than passing anything that has a patch.
- **Then look at** `fp-out/models.json`: `apiKey` is the literal string `unused`, and the real key exists only in the proxy container.

### Not verified: the main command against a real model

`PYTHONPATH=eval eval/.venv/bin/python -m forgepilot_eval run --config eval/configs/qwen3.6.yaml --taskset eval/tasksets/smoke-v1.json --out eval/runs/smoke-<date> --env-file <.env path>`

This command needs `DASHSCOPE_API_KEY` and costs about 0.86 CNY each time at the calibrated value. It was **not run** this time, and the result is cited from the implementation notes "T2-14".

---

## 4. Key learning points

### 4.1 An offline task container + a side-channel model proxy: the key never enters the container, and the agent cannot get online

- **What problem it solves**:
  - if the agent can get online, it can fetch the fix commit directly from GitHub;
  - if the key is placed in the task container, the agent's `env` or `cat` can read it.
- **How**:
  - the task container attaches only to a network created with `docker network create --internal`;
  - the proxy container attaches to both the internal network (alias `fp-model-proxy`) and an egress network dedicated to this run, and does not attach to the default network;
  - the key is passed to the proxy with `docker create -e DASHSCOPE_API_KEY`, writing only the variable name, with the value inherited from the child process environment, so it never appears in command-line arguments;
  - in the `models.json` read by the runner, `apiKey` is the literal string `unused`.
- **Why not the alternatives**:
  - "The container can get online, but block curl in the tool policy" is unreliable: the D8 list of known gaps already shows that `sudo curl` and `bash -c` both get around it. Network-layer isolation does not depend on command parsing.
  - "Drive remotely with `DOCKER_HOST=ssh://`" was rejected by design 3.11: bind mounts resolve to remote paths, and a laptop going to sleep would also interrupt a long run.
- **Example in the repository** (`start_proxy` in `sandbox.py`):

```python
passthrough = [a for k in ["FP_PROXY_ROUTES", *env] for a in ("-e", k)]
_docker("create", "--name", name, "--label", f"{LABEL}={run}",
        "--network", net, "--network-alias", PROXY_ALIAS,
        *passthrough, PROXY_IMAGE, "node", "/model-proxy.mjs", env=child_env, timeout=600)
```

- **How the test proves the key does not enter argv**: T2-8 initially checked with `docker inspect`, and the mutation "change the key to `-e K=V`" was not caught; it was caught only after changing to watch the argv of every docker call. The mutation check revealed a blind spot of **the test itself**.

### 4.2 Effective base + history truncation + gold-standard blob probe: the answer cannot be found with git inside the sandbox

- **What problem it solves**: SWE-bench images are not shallow clones. Taking requests as an example, `git rev-list --all` gives 6299 entries while HEAD's ancestors number only 3690 (0.8a), and post-fix commits are still reachable through tags and other refs.
- **How**: see 2.4 step 4. The key is "which commit is the base":
  - the swebench image's HEAD has one more environment commit than `base_commit`;
  - the Epoch image's HEAD is exactly `base_commit`.

  Grading also applies the patch on the HEAD at container start, so truncation, self-checks, and patch extraction all use this HEAD (pointed out by the author, Review Focus 3).
- **Why not the alternatives**:
  - Deleting tags without gc: the objects are still there, and `git cat-file` can still read them. The mutation "no gc" made 5 tests fail.
  - Rebuilding the repository as a shallow clone: this changes the repository state in the image, and the patch might not match at grading.
  - Trusting only `for-each-ref`: the requests x86 image has an all-zero `refs/remotes/origin/HEAD` that for-each-ref cannot see, so the truncation script must delete files under `.git/refs` directly.
  - The gold-standard blob probe is the last safeguard: with the refs cleaned out, the content of the post-fix files must also be unfindable.
- **Example in the repository**: each of the 30 dev-v1 images was run once through `resolve_effective_base` + `truncate_history`, all passed, 1-7 seconds per task (implementation notes "dev-v1 finalization", overall review I3).

### 4.3 The stdio bridge: change the transport, not the protocol

- **What problem it solves**: T1's runner speaks WebSocket and listens only on 127.0.0.1. Python is outside the container, and may not import TS (acceptance criterion 7).
- **How**:
  - the bridge starts the runner inside the container, gets the port from `spawnRunner`'s `listening`, then connects directly with `ws`;
  - each stdin line is sent as one text frame, and each received frame is written as one stdout line;
  - when a frame contains a newline it exits with 2; when the runner is force-killed the exit code is 137.

  The Python side uses only `subprocess` + a reader thread + a queue.
- **Why not the alternatives**:
  - "Map the runner port to the host": this requires opening a port, but the task container attaches only to the internal network, and the host cannot connect in.
  - "Python calls the pi SDK directly": violates acceptance criterion 7, and the evaluation framework would have to be changed when T12 swaps in Claude Code.

  The bridge is only 57 lines (`stdio-bridge.ts`), and protocol messages pass through unchanged.
- **An easily missed point** (the author's requirement for T2-5): when the bridge outputs nothing, the main loop must not get stuck on `readline()` either. The test uses a fake bridge that "ignores stdin and never outputs", and asserts that `run_task` returns within `timeout_s + grace_s + 2` seconds and that `kill` was called (plan Task 5).

### 4.4 Grade in a fresh container, and state explicitly the differences from official swebench

- **What problem it solves**: test results inside the agent container cannot be trusted, since the agent may have changed test files or the environment.
- **How**:
  - create a new container from the same image, on the default network, without mounting the bundle;
  - applying the patch, running `eval_script`, and judging with `get_eval_report` all **use swebench 5.0.2 directly**;
  - this project adds only a few things: restoring the working tree before each retry; distinguishing "the container is broken" from "the patch does not apply"; and recording the image name, digest, and architecture used for grading.
- **Why not write our own judgment**: using the official judgment keeps results aligned with SWE-bench's definition. Every deviation from the official behavior is written into the T2-10 deviation table and confirmed by the author with conditions:
  - the condition for not adding `SYS_ADMIN` is: for every instance of the finalized task set, the gold patch must pass all FAIL_TO_PASS tests without `SYS_ADMIN`;
  - the `infra_failure` exclusion must be noted in the report as differing from the official algorithm.
- **A key inclusion criterion**: with an empty patch, **every** FAIL_TO_PASS test must fail. django-11099 was excluded precisely because one test still passed with an empty patch. This criterion proves that the grader really distinguishes right from wrong.

### 4.5 The scoring convention (D10): "failure", "unmeasurable", and "abort" are three separate outcomes

- **What problem it solves**: a Docker hiccup or one Docker Hub rate limit should not be counted as weak model capability; conversely, a depleted account quota must not be counted as the "model scoring 0".
- **How**:

| Outcome | How it is handled | Source |
|---|---|---|
| `patch_apply_failed`, `empty_patch`, `run_failed`, `timeout`, `tool_budget` | Counted as failure, stays in the denominator | D10 |
| `infra_error` (including upstream 5xx, proxy 502, cannot connect), `rate_limited` (standalone 429) | Retried 2 times; if still failing, recorded as "unmeasurable", excluded and listed one by one; more than 5% makes the whole run invalid | D10, design 3.11 (author 2026-11-27) |
| 401/403 | Immediately abort the whole evaluation, do not write this task's `done.json`, and it can be resumed after the fix | design 3.11 (author 2026-11-28) |
| BaseMismatch, HistoryLeak, dirty working tree | Deterministic image problems, not retried | author 2026-11-26 |

- **Why not leave them in the denominator like official swebench**: the baseline is the reference for later paired comparisons, and a single Docker failure must not be read as "the new version got worse". Design 3.11 also specifies that in a paired comparison, as soon as one cell is unmeasurable, the conclusion is "uncertain", and the remaining cells must not be averaged.
- **Example in the repository** (`run_task.py`):

```python
RATE_LIMIT = re.compile(r"\b429\b|rate.?limit", re.I)  # a standalone 429; does not match numbers like 264292
MODEL_SERVICE_ERROR = re.compile(r"(?:5\d\d\b|Connection error\.)")
ACCESS_DENIED = re.compile(r"40[13]\b")
```

### 4.6 Statistics: per-repeat mean and standard deviation, plus a per-task bootstrap interval

- **What problem it solves**: with 30 tasks and 2 runs each, a single success rate fluctuates a lot, and we need to say clearly "how uncertain this number is".
- **How**:
  - one success rate is computed per repeat, giving the mean and the sample standard deviation (ddof=1; with N=1 the standard deviation is empty);
  - separately, first compute each task's average success across its measurable repeats, then resample the tasks 10000 times with seed 0 and take the 2.5% and 97.5% percentiles.
- **Why a per-task bootstrap instead of only the standard deviation between repeats**: the reasoning of plan B is that with 40 tasks and a success rate of about 40%, the error from sampling tasks is about +/-8 percentage points. Going from 2 runs to 3 cannot reduce that error. The main source of the error is "which tasks were drawn", not "how many times the same task was run", so the interval must resample tasks.
- **A known small issue** (deferred minor): the percentile indices are asymmetric (250 and 9749), and what the report says does not fully match the implementation.
- **Example**: `bootstrap_ci95` in `report.py`. T2-14b's test case: when the success rates of 2 repeats are [0.5, 0.25], the mean is 0.375 and the sample standard deviation is about 0.1768; when all are correct, the interval is [1, 1].

### 4.7 Cost diagnosis: without caching, every turn resends the whole history, and input grows roughly quadratically with the number of turns

- **What problem it solves**: the smoke tasks have only 18-29 turns, and the quote calibrated on them is 51.62 CNY. The first dev-v1 task, however, ran 93 turns, and that single task cost 13.50 CNY.
- **Facts** (implementation notes "baseline second launch", `run-anatomy` output):
  - qwen3.6-35b-a3b on Bailian does not support caching (0.6);
  - pi resends the whole history every turn, with the input growing by about 1,252 tokens per turn, so cumulative input grows roughly quadratically with the number of turns: 580 thousand by the 20th request, and 2.44 million by the 50th;
  - pi's automatic compaction threshold is contextWindow - reserveTokens = 262144 - 16384 = 245760, while the maximum single-turn input this time was 129509, which did not reach the threshold, so compaction was not triggered (execution ledger offline items 1-2).
- **How the diagnosis was done**: read only the existing traces, without changing product code or calling the API (author's instruction of 2026-11-28):
  - `run-anatomy.py` does counting and decomposition;
  - `context-replay.py` fits "each character of tool output = alpha tokens" and, **with the trace unchanged**, recomputes how many tokens various context strategies would send;
  - the request-capture test verifies that pi sends thinking back as `reasoning_content`.
- **Why offline analysis first, rather than pushing the cap straight down to 40**: a cap of 40 would truncate hard tasks and lower the baseline success rate, and it was extrapolated only from the one "1-4 hours" task in dev-v1. The offline prediction by difficulty distribution for 30 x 1 was about 11-141 CNY, and the 100-call cap already limits a single task to about 11-16 CNY, so the author withdrew plan C.
- **The limitation of this method** is written at the top of `context-replay.py`: a strategy that drops context may make the agent take several extra turns in a real run, and may even change success or failure, so the replayed numbers are **neither an upper bound on cost nor a predictor of success rate**.

### 4.8 Reviewing AI-written code and code pushed by others until it is trustworthy

- **What problem it solves**:
  - the code is written by AI and the tests are written by AI, so "tests pass" alone is not enough;
  - the 4 small tasks pushed by the collaborator have no process records at all.
- **How**:
  - every small task has a RED record and mutation checks; the control session re-runs the full test suite itself, and does not rely only on the implementer's report;
  - the spec + quality review and the ponytail review are dispatched separately; rework on the same task is at most 3 rounds (T2-14b used up exactly 3 rounds);
  - the collaborator's commits were reviewed after the fact in parallel as the author required (4 task reviewers + 1 ponytail reviewer). The supplementary review found on the Mac that `tar --wildcards` is not supported by macOS bsdtar, so none of the 24 docker cases had ever run on the Mac (execution ledger line "control session full local run").
- **Why not rely only on the overall review**: the overall review happens only once at the end, and the later a bug is found, the higher its fix cost. The fp-env bug dragged on from T2-6 to T2-13 before being found, because the images used in the first two rounds of tests had no conda.
- **Example**: T2-9's mutation list, all 11 caught: no reflog expire (3 tests fail), no gc (5), self-check missing fsck (1), `extract_patch` without `add -A` (3), and so on. Among them, "let the tag through at only the update-ref step" did not make a test fail, and the reason was identified: the later file deletion and packed-refs rewrite would still delete the tag, so it is defense in depth, not a missing test.

---

## 5. Interview questions and reference answers

### Question: How did you build this evaluation framework? What happens internally when it runs one task?

I first set one constraint: the evaluation framework is written in Python and drives the agent only through a cross-process protocol, importing no engine code. That way, when pi is swapped for Claude Code later, the framework needs no changes.

Running one SWE-bench task goes like this:
- start a new Docker container attached only to the internal network;
- first truncate the repository history to the task's base version, then run self-checks to confirm that the post-fix file content cannot be found with git;
- then use `docker exec` to start a stdio bridge, which starts the runner inside the container, and pi runs inside the runner;
- model requests are forwarded through a side-channel proxy container, and the key is only in the proxy container;
- every tool call calls back into Python, which decides to allow or reject according to the dangerous-command list;
- after the agent finishes, take out the patch, delete the container, and in a new container from the same image use the official swebench scripts to apply the patch, run the tests, and judge;
- finally aggregate the success rate, the per-repeat standard deviation, the per-task bootstrap interval, tokens, cost, and failure types.

The agent loop and tools are provided by pi, and the grading judgment is provided by swebench; what I did was chain them together and design the isolation and scoring rules. For all of this I set the approach, wrote the plan, and reviewed each piece, and AI implemented it following my plan. At present this framework has run the smoke task end to end with a real model on both the Mac and the x86 server, and the 30-task dev set is finalized, but the baseline on the dev set has not finished.

### Question: How do you prevent the agent from "cheating", for example searching for the answer online or digging through git history?

I handled this in three layers:
- **Network**: the task container attaches only to Docker's internal network, so it cannot reach the external network and cannot reach the host. During the smoke test we verified in the running container that curl to github, host.docker.internal, and 1.1.1.1 all fail. Model requests can only go through the proxy, which allows only one endpoint and also removes web-search-type parameters.
- **git history**: when verifying at kickoff we found that SWE-bench images are not shallow clones, and post-fix commits are still hanging off tags. So the history is truncated before every run: keep only one branch, delete the other refs, run gc, and finally use the blobs of the files in the gold patch as probes to confirm they cannot be found. One detail here was something I pointed out: the HEAD of the official swebench image has one more environment-setup commit than the task's base_commit, and truncating at base_commit would delete this environment commit as a leak. So I set "the HEAD at container start is the effective base". The 30 dev-set images each ran a truncation check on their own before launch, which was proposed by the overall review and which I agreed to add.
- **Grading**: grading trusts nothing from the agent container, and re-applies the patch and re-runs the tests in a new container.

### Question: What problems did you run into along the way? Why is the baseline not out yet?

The most interesting was the second baseline launch. The first task, astropy-13579, took 93 turns and 7.03 million input tokens, 13.5 CNY for a single task, while the smoke tasks have only 18 to 29 turns. A brake rule was set before launch: after the first 5 tasks, project the full run, and stop first if it exceeds twice the quote. This rule was proposed by the AI and I agreed to it; after the first task finished, the projection was already far beyond twice, so it stopped according to the rule.

After it stopped, I required that no product code be changed and no API be called, and that the cause be investigated first. Three points were found:
- this model does not support caching on Bailian;
- pi resends the whole history every turn, with input growing by about 1250 tokens per turn, so the cumulative amount grows roughly quadratically with the number of turns;
- pi's automatic compaction threshold is 246 thousand, while the largest single turn in this task was only 130 thousand, so compaction never triggered.

I had the AI write a counterfactual replay script to compute how many tokens the same trace would send under different context strategies; I also required adding a test that captures the request body, to confirm that pi sends the previous turn's thinking text back as reasoning_content.

At first I wanted to lower the tool-call cap from 100 to 40. After the analysis I withdrew that: this is the only task among the 30 labeled 1 to 4 hours, and lowering to 40 would truncate hard tasks and artificially depress the success rate; the cap of 100 already limits a single task to a dozen or so CNY.

Before that there was another launch where the account had "free quota only" on, and every request returned 403. The original logic would count this as agent failure and quietly produce a 0% baseline. I decided that from now on a 401/403 aborts the whole evaluation directly, and to write that into the design document first, then change the code.

So the current state is: the framework and smoke test work, the Qwen baseline on dev-v1 does not yet have a success rate number, and the next step is to re-run.

### Question: How do you make sure the numbers the evaluation produces are correct?

I think what an evaluation framework fears most is not an error message, but the status showing "complete" while the denominator is quietly wrong. We have hit this kind of problem several times:
- once was the 403 hit when launching the baseline;
- a few were reported by the overall review: after the proxy container died, every later task would fail fast and be counted as a model failure; the regex that detects rate limiting was written as `429|rate.?limit`, which matches numbers like 264292, treating real failures as rate limiting and excluding them, which instead inflates the success rate;
- and once, a Docker failure was recorded as a model failure.

So I wrote the scoring convention as rules:
- the agent's own failures stay in the denominator;
- infrastructure failures and rate limits are retried twice, and those still failing are recorded as "unmeasurable", excluded and listed one by one; if exclusions exceed 5%, the whole run is judged invalid;
- account-level errors abort directly.

Each rule comes with a test and a counterexample, for instance 264292 must not be taken as 429. In addition, besides the per-repeat mean and sample standard deviation, the success rate is also given with a per-task bootstrap 95% interval. Because with 30 tasks the error mainly comes from which tasks were drawn, and running more times cannot reduce it.

### Question: The code is mostly written by AI. How do you confirm it is reliable?

My approach is not to trust any single link in the process:
- every small task requires writing the test first and seeing it fail, then implementing;
- after implementation, first a spec and quality review, then a separate anti-over-engineering review, and finally stop and wait for me to read the code myself before continuing;
- key modules get mutation checks, that is, deliberately breaking the implementation to see whether the tests catch it. Once, the mutation "write the key into the command-line arguments" was not caught, because the test checked with docker inspect, which cannot see command-line arguments at all. Only after the test was changed to watch the arguments of every docker call could it really catch it.

There was also a stretch of 4 small tasks pushed directly by a collaborator, with no process records. I required a supplementary parallel review, and on the Mac it found that the bundle script used a tar argument macOS does not support, so a whole batch of Docker tests had never run on the Mac. Afterwards I added a hard rule: any deviation from the plan must state who proposed it, the reason, the evidence, and who confirmed it, and without my confirmation it may not be checked off.

### Boundaries to hold when presenting

- **x86 preflight**: do not say "the smoke set had a gold-standard preflight on x86"; say "the x86 smoke test proves the same command works on x86; the 45 candidates of dev-v1 had a full preflight on x86; the x86 gold-standard preflight of the smoke set was missed and has been recorded as an omission".
- **Collaborator**: say only "a collaborator took part in 4 of the small tasks, and I did a supplementary review of those commits"; do not go into identity, and do not present the findings of the supplementary review as the collaborator's fault.
- **The baseline has no number**: do not say "Qwen3.6's success rate on SWE-bench is X%" or "our agent solved X%"; say "the framework can already output success rates, intervals, and cost, and all four smoke runs were resolved, but both launches of the 30-task dev-v1 baseline were aborted, so there is no success rate yet". The smoke set has only 1 task, and 4 resolved runs cannot be called a 100% success rate.
- **No held-out set number**: do not say "tested on tasks it had never seen"; say "the held-out set was postponed: at kickoff verification there were no Python tasks later than the model release date; the conditions for re-enabling it are written into the acceptance criteria". Design 3.11 specifies that numbers on a resume may come only from the held-out set; T2 acceptance criterion 1 also states that no end-to-end success rate is written until the held-out set is re-enabled. The dev-set score itself may also be biased high.
- **Do not compare with leaderboards or model cards**: do not say "we are lower than / close to the model card's score"; say "the project prohibits citing third-party leaderboard scores; the scaffold, step limit, and number of repeats all differ, so they are not comparable".
- **13579 is just one task**: do not say "every task costs 13.5 CNY" or "the baseline will cost 300-700 CNY"; say "the hardest one (the only 1-4 hour task in dev-v1) cost 13.5 CNY; 300-700 CNY was extrapolated from this one task, and later a prediction by difficulty distribution put one pass over 30 tasks at about 11-141 CNY, also only a prediction, not actually run".
- **The replay numbers have premises**: do not say "keeping only the latest 5 tool outputs lowers it to 9 CNY"; say "under the assumption that the trace is unchanged, the tokens the same trace would send drop to this amount; a real run might take extra turns or change success or failure, so this number is neither an upper bound nor a predictor of success rate".
- **Whether thinking content is billed is not confirmed**: do not say "pi resending thinking made us spend more"; say "request capture confirmed that pi sends the previous turn's thinking back as reasoning_content; but the Bailian docs say it is not billed when preserve_thinking is off by default, and our offline residual analysis supports 'it is billed'; this is only an inference, and a real controlled request is still needed to settle it, which was not done this time".
- **Cost has not been reconciled**: do not say "the actual cost is X CNY"; say "computed from tokens and the price list it is X CNY, and not yet checked against the Bailian bill; the smoke cost may have been offset by the free quota".
- **The Kimi comparison was not done**: do not say "compared against Kimi K2.6"; say "the Kimi config and one smoke run on the Mac were done, and the comparison group on dev-v1 was postponed".
- **The primary model was not chosen by evaluation**: do not say "we evaluated and then chose Qwen3.6"; say "it was decided directly based on the inclination in ADR 015 (ADR 017), and T2 only measures its baseline".
- **Attribution of capabilities**: the agent loop, tools, retry, and context compaction are provided by pi 1.5.1; patch application, test scripts, and judgment are provided by swebench 5.0.2; the dataset and images come from official SWE-bench, with Epoch AI's images used early on the Mac; network isolation uses Docker's internal network. Do not present these as your own work.
- **Who did what**: say "I designed the approach, set the rules, and reviewed the code, and AI implemented it following my plan"; do not say "I hand-wrote it". I1, I2, and M2 found by the overall review were reported by the AI reviewer; say "the review reported them and I decided how to fix them", and do not present them as "found by me". T2-6 through T2-9 were done by the collaborator.
