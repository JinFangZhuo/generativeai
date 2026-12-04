# Implementation Notes: T2 Evaluation Framework v1 and Baseline

- **Task**: tasks.md T2
- **Plan**: plans/2026-11-25-T2-eval-framework.md
- **Code version**: branch step-02-eval, based on commit 67e9d8d (T2-0 only writes this document, no code changes)
- **Specification version relied on**: commit 67e9d8d

> Records "what actually happened". The body is not modified after completion; later changes are only appended as notes at the top. This document currently has only "0. Start-of-work verification"; the remaining sections will be filled in as later tasks wrap up.

> Correction (appended): 0.8 and later rely on specification c815ffc (ADR 017).

## 0. Start-of-work verification (2026-11-25, T2-0)

`<S>` = `/private/tmp/claude-501/-Users-chenjieming-Desktop-coding-agent/6d9b209b-b45a-4fac-b58e-ee4f74986389/scratchpad/t2-0`. Experiments were done only in scratch; no controlled file was changed. The key was injected into the probe process only through `node --env-file=<absolute path>/.env`, and was not printed or written; at the end of each probe the output directory was scanned, and every scan was `clean`.

### 0.1 Held-out set (Step 1)

| Source | Result |
|---|---|
| Controller's query via the HF datasets-server on 2026-11-25 | SWE-bench-Live `full` has 1888 rows in total, 3 rows with `created_at ≥ 2025-09-01`, and 0 rows with `≥ 2025-10-01`; the `nebius/SWE-rebench-leaderboard` monthly splits end at `2026_03` (2026_01: 48, 2026_02: 57, 2026_03: 110) |
| This machine's `huggingface.co` main site | `curl -m 15 https://huggingface.co` returns 000 (cannot connect); the controller's python urllib also gets UNEXPECTED_EOF. The main site is unreachable, but the `datasets` library can load data (see below), so main-site pages could not be used for cross-checking, and only the `datasets` path was used |
| `datasets` 5.2.0 loading SWE-bench-Live `full` directly | `rows 1888`, maximum `created_at` is `2025-09-02 09:55:04`, `≥2025-09-01: 3`, `≥2025-10-01: 0`. Consistent with the datasets-server |
| `datasets.get_dataset_split_names("nebius/SWE-rebench-leaderboard")` | 16 splits in total, ending with `2025_10 … 2026_03`; `2026_01: 48`, `2026_02: 57`, `2026_03: 110`, consistent with the datasets-server |

Conclusion: no change. There are no splits after 2026-06, so there are no newer Python held-out problems numbering >= 30; this is consistent with the planned decision to defer the held-out set, and no stop condition was triggered.

### 0.2 Python and swebench (Step 2)

- `/usr/local/bin/python3.13 -m venv <S>/venv`, `pip install swebench datasets`: **swebench 5.0.2**, datasets 5.2.0, docker 7.2.0.
- Actual import paths (later tasks should follow these; they differ from the guesses in the plan):

| Name | Measured import path |
|---|---|
| `make_test_spec` | `swebench.harness.utils` (there is **no** `swebench.harness.test_spec` module) |
| `get_eval_report` | `swebench.harness.grading`, signature `(test_spec, prediction, test_log_path, include_tests_status) -> dict` |
| `GIT_APPLY_CMDS` | `swebench.harness.run_evaluation` (**not** in `constants`), value `['git apply --verbose', 'git apply --verbose --3way', 'git apply --verbose --reject', 'patch --batch --forward --fuzz=5 -p1 -i']` |
| `exec_run_with_timeout` | `swebench.harness.docker_utils` (there is **no** `docker_build` module), signature `(container, cmd, timeout=60)` |
| `TestSpec` | `swebench.types`; fields include `instance_id, repo, version, image, eval_script, eval_script_list, log_parser, eval_type, FAIL_TO_PASS, PASS_TO_PASS, image_assets` |

- `SWE-bench/SWE-bench_Verified` (`test` split): **500 rows**; revision sha `78f471bf655a3137b2e8a75af1501690ec009ec3` (`HfApi().dataset_info(...).sha`). Columns: `base_commit, created_at, difficulty, environment_setup_commit, eval_type, image, instance_id, log_parser, repo, version, patch, test_patch, eval_script, problem_statement, hints_text, FAIL_TO_PASS, PASS_TO_PASS`. Confirmed that it carries `image`, `eval_script`, `log_parser`, and `eval_type`.
- Repository distribution: django 231, sympy 75, sphinx 44, matplotlib 34, scikit-learn 32, astropy 22, xarray 22, pytest 19, pylint 10, requests 8, seaborn 2, flask 1.
- The `image` field in the dataset is an x86_64 name, such as `swebench/sweb.eval.x86_64.astropy_1776_astropy-12907:latest`, with `eval_type=pass_and_fail` and `log_parser=parse_log_astropy`.

### 0.3 Images (Step 3)

Three instances were selected: `psf__requests-2317`, `astropy__astropy-12907`, `django__django-11099` (verified on the same day).

| Item | Result |
|---|---|
| Naming rule | `<namespace>/sweb.eval.<arch>.<org>_1776_<repo>-<num>:latest`; `__` in the instance id is replaced by `_1776_`. x86 is `swebench/sweb.eval.x86_64.…` |
| Whether x86 resolves | `docker manifest inspect swebench/sweb.eval.x86_64.django_1776_django-11099:latest` succeeds, an OCI index containing amd64 plus one unknown/unknown entry |
| arm64 (`swebench` namespace) | `swebench/sweb.eval.arm64.psf_1776_requests-2317` and `…astropy_1776_astropy-12907` resolve and can be pulled; **`…arm64.django_1776_django-11099` returns denied (does not exist)**. So not every instance has an arm64 image in the `swebench` namespace |
| arm64 (Epoch AI) | `ghcr.io/epoch-research/swe-bench.eval.arm64.django__django-11099:latest` can be pulled. Epoch naming uses `swe-bench.eval.<arch>.<instance_id>` (keeping `__`, not using `_1776_`) |
| Pulled images (kept, to be reused by later tasks) | `swebench/sweb.eval.arm64.psf_1776_requests-2317:latest` 2.9GB; `swebench/sweb.eval.arm64.astropy_1776_astropy-12907:latest` 3.44GB; `ghcr.io/epoch-research/swe-bench.eval.arm64.django__django-11099:latest` 3.05GB. Also `node:24-slim` 352MB and `curlimages/curl:latest` 38.1MB (auxiliary). Free space was 41GiB before pulling and 26GiB after (above the 20GB lower limit) |
| `Env` | In all three images `PATH=/opt/miniconda3/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin`, `TZ=Etc/UTC` (Epoch additionally has `PIP_NO_CACHE_DIR=0`). `WorkingDir=/testbed`, `Cmd=["/bin/bash"]`, `Entrypoint=null`, user root (uid 0) |
| How to activate testbed | Only the base environment is on `PATH`; without activation `which python` is `/opt/miniconda3/bin/python`. The end of `/root/.bashrc` has `source /opt/miniconda3/etc/profile.d/conda.sh && conda activate testbed`, which takes effect only for interactive bash; a non-interactive `bash -c` must itself run `source /opt/miniconda3/bin/activate && conda activate testbed`. Under `/opt/miniconda3/envs` there is only `testbed` (requests' is Python 3.9.21) |
| `/testbed` git: swebench images | HEAD is an extra commit `SWE-bench` (2025-04-19, `213dc320` for requests, `b07e92416e` for astropy); reflog: `commit: SWE-bench` ← `reset: moving to <base_commit>` ← `clone`; the only branch is `main`; stash is empty; working tree is clean. **Tags: requests 154, astropy 168**. |
| `/testbed` git: Epoch django | HEAD is exactly the base commit `d26b242443` (2019-03-20, no extra commit); reflog: `reset: moving to d26b…` ← `clone`; the only branch is `main`; stash is empty; 422 tags |
| Future commit leakage risk | The repository is not a shallow clone and contains history and tags after the base commit: requests `git rev-list --all` 6299 entries while `HEAD` ancestors are only 3690; newer tags such as `v2.9.0 … v2.9.2` are in the repository (`git tag --contains HEAD` is 0; the tags are not on descendant chains of HEAD but can still be seen with `git log --all`); astropy 45556 vs. 32967; django 48985 vs. 26747. If the agent runs `git log --all` or `git show <tag>` it may read the fix commit. **Later tasks need to decide whether to clean up before running (for example delete tags and `gc`) or to disable it in the tool policy**; this is a problem the plan has to handle, and only the facts are recorded here |

### 0.4 Feasibility of the runtime bundle (Step 4)

- In a scratch copy (`git archive HEAD`, followed by `git init` to reproduce an environment where `.gitignore` takes effect), `pnpm install --frozen-lockfile && pnpm -r build` was run, then `pnpm --filter @forgepilot/engine-runner deploy --legacy --prod <S>/out2-engine-runner` and the same command for engine-client.
- **Both packages' `dist/` are present**: the runner has 24 files (including `main.js`), the client has 8 files; `node_modules/@forgepilot/engine-protocol` is a symlink, and its `dist/` has 6 files. Even though the root `.gitignore` has `dist/` (confirmed hit by `git check-ignore`), `pnpm deploy` still carried along `dist/`, so **there is no need to add a `files` field to the packages**. The precondition is that it has been built first (`pnpm -r build`); deploy itself does not build. The runner directory is 159MB and the client is 5.3MB.
- Official release packages: node v24.15.0 `node-v24.15.0-linux-arm64.tar.xz` (sha256 `f3d5a797…dda0`, consistent with `SHASUMS256.txt`), ripgrep 16.0.0 `aarch64-unknown-linux-gnu` (sha256 `0b0bddcf…4740`), fd v10.5.2 `aarch64-unknown-linux-gnu` (sha256 `4b144f38…dba6`). The checksums for ripgrep and fd were computed after download and were not compared against the checksum files on the release page.
- In `swebench/sweb.eval.arm64.psf_1776_requests-2317:latest`, with `<S>/bundle:/fp:ro` mounted read-only, PATH `/fp/node/bin:/fp/bin:/opt/miniconda3/bin:…`, and `bash -c 'source /opt/miniconda3/bin/activate && conda activate testbed; …'`:

```
python=/opt/miniconda3/envs/testbed/bin/python
v24.15.0
ripgrep 16.0.0 (rev 669cb4c755)
fd 10.5.2
runner: --models is required
exit=2
```

Passed. Note: after activating conda, the conda environment directory is added to the front of `PATH`; node/rg/fd are still provided by `/fp`, because the conda environment does not contain these three.

### 0.5 Network (Step 5)

`docker network create --internal fp-probe` (`Internal=true`). A `curlimages/curl` container attached only to `fp-probe`:

| Access | Result |
|---|---|
| `https://github.com` | curl exit 6 (cannot resolve the hostname) → fails, as required |
| `http://host.docker.internal:80` | curl exit 6 (cannot resolve) → fails, as required (author supplement 2). For comparison: it resolves in the default bridge network (exit is not 6, just no service on the port) |
| `http://1.1.1.1` | curl exit 7 (cannot connect), showing that even bare IPs cannot be reached |
| `https://dashscope.aliyuncs.com` | curl exit 6 → fails |
| Dual-network container (`fp-b`, `node:24-slim`, attached to both `fp-probe` and another ordinary bridge network) → `https://dashscope.aliyuncs.com` | fetch gets HTTP 404 (no content at the root path, showing it is connected) |
| Container in the internal network → `http://fp-b:8080` | returns `hello-from-fp-b`, curl exit 0 (access by container name succeeds) |

The probe containers, `fp-b`, and both networks have been removed (`docker ps -a` is empty).

### 0.6 Models (Step 6)

Keys: `DASHSCOPE_API_KEY` present; `MOONSHOT_API_KEY` **absent**.

Bailian model list (Beijing endpoint, free GET): status 200, 191 models. Includes `qwen3.6-35b-a3b`, `qwen3.6-27b`, `qwen3.6-flash`, `qwen3.6-plus`, `kimi-k2.6`, `kimi/kimi-k2.6`, `kimi-k2.5`, `kimi-k2.7-code`, `kimi-k3`, `kimi-k3.1-pro`, `qwen3-coder-flash`; **there is no `qwen3-coder-next`**.

Probe: one short request per model (pi 1.5.1, a `read` tool call that reads one file, plus a final answer), through a logging proxy; see Appendix A for the script.

| Model | Result |
|---|---|
| `qwen3.6-35b-a3b`, `thinkingLevel: low` | Both requests 200, final answer `Pelican`. pi sends `enable_thinking: true`, `thinking_budget: 2048`, `max_completion_tokens: 8192`, and does not send sampling parameters such as temperature (server defaults; the Bailian page does not list default sampling values for this model, not verified) |
| Same as above, plus `enable_search: true` (injected by the proxy) | Both requests 200, answer `pelican`, no error: **the parameter is accepted** (this only proves it does not raise an error; it was not verified whether it actually triggers web search) |
| `qwen3-coder-next`, `off` | 404 `{"message":"Model not exist.","code":"model_not_found"}`. **Unavailable on the Bailian Beijing endpoint with this key**, consistent with the T1 0C conclusion, still unavailable |
| `kimi-k2.6` (via Bailian, not the official Moonshot endpoint), `low` | Both requests 200, answer `pelican`. **Supplementary information; it does not replace verification against the official Moonshot endpoint** |
| `kimi-k2.6` on the official Moonshot endpoint | **Not executed (no key)** |

Usage accounting (values reported by pi):

| Model | Request | input | output | reasoning | cacheRead | totalTokens | Raw platform `prompt_tokens`/`total_tokens` |
|---|---|---|---|---|---|---|---|
| qwen3.6-35b-a3b | 1 | 1233 | 57 | 28 | 0 | 1290 | 1233 / 1290 |
| qwen3.6-35b-a3b | 2 | 1319 | 33 | 27 | 0 | 1352 | 1319 / 1352 |
| kimi-k2.6 (Bailian) | 1 | 896 | 100 | 83 | 0 | 996 | 896 / 996 |
| kimi-k2.6 (Bailian) | 2 | 259 | 37 | 35 | 768 | 1064 | 1027 (of which cached 768) / 1064 |

Conclusion: `reasoning ≤ output` holds in all 4 requests; with no cache hit, `totalTokens == input + output`. **With a cache hit, pi's `input` is `prompt_tokens − cached_tokens`, and `totalTokens = input + cacheRead + output`** (kimi request 2: 259 + 768 + 37 = 1064). So the plan's "whether `totalTokens` equals `input + output`" holds only when there is no cache hit. When counting tokens, use `input + cacheRead + output` (or use `totalTokens` directly); do not add only `input + output`. This difference arises because the Qwen3.6 requests did not hit the cache (the Bailian page marks qwen3.6-35b-a3b as not supporting context caching), while Kimi did; the platforms' raw accounting is consistent between the two (`total = prompt + completion`, with `reasoning` included in `completion`), so this is not a conflict between Kimi's and Bailian's accounting. The accounting of the official Moonshot endpoint was not tested and remains unknown.

Model information and prices (CNY per million tokens):

| Item | Qwen3.6-35B-A3B | Qwen3-Coder-Next | Kimi K2.6 |
|---|---|---|---|
| Model ID | Bailian `qwen3.6-35b-a3b` | Bailian `qwen3-coder-next`: the ID is in the documentation, but this key gets 404 | Moonshot official `kimi-k2.6`; Bailian `kimi-k2.6`, `kimi/kimi-k2.6` |
| Price (Beijing, input / output / cache hit) | 1.8 / 10.8 / cache not supported (<https://help.aliyun.com/zh/model-studio/qwen3-6-35b-a3b>, consistent with the `model-pricing` page) | Not verified (the `model-pricing` page only has qwen3-coder-flash; third-party quotes are inconsistent and not adopted) | Bailian 6.5 / 27 / cache price not listed (<https://help.aliyun.com/zh/model-studio/model-pricing>); the Moonshot official price table page is empty, not verified |
| Availability | Available | Unavailable (see above) | Available via Bailian; official endpoint not tested |
| Thinking level | pi's `off/low/…` goes through `enable_thinking` plus `thinking_budget` (`low` is 2048); `low` tested, and `off` tested in T1 | The official model card says non-thinking mode only (recorded in T1) | Bailian: `enable_thinking`, default `false`; `low` tested (thinking on) |
| Default sampling parameters | Not verified (not listed on the page) | Not verified | Bailian page: `top_p` 0.95, `temperature` 1.0 for thinking and 0.6 for non-thinking, `presence_penalty` 0.0 |
| Release date | T1 recorded the model card's cited year-month as 2026-04 | Not verified | Not verified |
| `enable_search` | Accepted (see above) | Not tested (model unavailable) | Not tested |

Information from the official Moonshot documentation (<https://platform.kimi.com/docs/guide/kimi-k2-6-quickstart>, <https://platform.kimi.com/docs/pricing/chat-k26>): `kimi-k2.6` is marked as retired, **from 2026-10-31 the K2 series is no longer open to new registrations and is expected to be fully offline at the end of December 2026**; the pages give no base URL, price, or release date (all "not verified"). Migration to `kimi-k3.1-pro` or `kimi-k3` is recommended. This is a risk for using Kimi as a baseline model (see 0.7).

### 0.7 Gate (Step 7)

| # | Check | Result | Evidence |
|---|---|---|---|
| 1 | Held-out set: re-confirm SWE-bench-Live with `datasets` | Passed | 1888 rows, 0 with ≥2025-10-01 (0.1) |
| 2 | Held-out set: rebench splits go up to 2026_03 | Passed | 16 splits, ending with 2026_03 (0.1) |
| 3 | HF main site cross-check | Not executed | Main site curl 000; only the `datasets` path was used, not counted as a gate failure |
| 4 | venv + swebench 5.x | Passed | swebench 5.0.2 |
| 5 | Import paths of the four symbols | Passed | 0.2 table (different from the plan's guesses; later tasks follow what was measured) |
| 6 | Verified dataset and fields | Passed | 500 rows, sha `78f471bf…`, with the four fields |
| 7 | x86 image name resolves | Passed | `docker manifest inspect` succeeds |
| 8 | arm64 images can be pulled | Passed (with a gap) | All 3 instances were pulled, but `django` has no arm64 in the `swebench` namespace and can only use Epoch |
| 9 | `/testbed` git state, Env, activation method | Passed | 0.3; found that future commits and tags are still in the repository |
| 10 | `pnpm deploy` has `dist/` for both packages | Passed | No `files` field needed (0.4) |
| 11 | Mount the runtime bundle; after conda activation `--models is required` exits non-zero and `which python` points to `envs/testbed` | Passed | exit=2 (0.4) |
| 12 | internal network: github and host.docker.internal fail | Passed | curl exit 6 |
| 13 | Dual-network container reaches dashscope; internal container reaches it by container name | Passed | HTTP 404 reachable; returns `hello-from-fp-b` |
| 14 | Qwen key exists | Passed | present |
| 15 | Qwen3.6-35B-A3B tool-call probe and usage accounting | Passed | 0.6 |
| 16 | Whether `enable_search` is accepted | Passed | 200, no error |
| 17 | **Qwen3-Coder-Next available** | **Failed** | Not in the model list, request 404 `model_not_found` |
| 18 | Kimi K2.6 (official Moonshot endpoint) probe and usage accounting | Not executed (no key) | `MOONSHOT_API_KEY` absent |
| 19 | Kimi K2.6 via Bailian probe and usage accounting | Passed (supplementary) | Correct answer, `reasoning ≤ output`, accounting see 0.6 |
| 20 | Price and release date | Partially not verified | Qwen3.6 and Kimi (Bailian) prices have sources; Qwen3-Coder-Next, official Kimi prices, and all release dates are not verified |

**Summary: 15 passed, 1 failed, 2 not executed; for items not verified see row 20.** Since there is a failed item, per Step 7 it is not committed, and is reported to the author.

Decisions needed from the author:
1. Qwen3-Coder-Next cannot be called on Bailian with this key. Options: (a) switch to a coding model that works on Bailian (`qwen3-coder-flash`, `qwen3.6-plus`, etc.), (b) use another channel (third-party gateway or self-deployment), (c) drop this model for now and test only Qwen3.6 and Kimi. Recommend (c) or (a), because the plan's D7 setting for Qwen3-Coder-Next (non-thinking, `off`) depends on its being available.
2. Kimi K2.6 has been marked as retired by Moonshot (K2 series offline at the end of December 2026). Options: (a) call `kimi-k2.6` via Bailian (available with this key, price 6.5/27), (b) switch to `kimi-k3.1-pro`/`kimi-k3`, (c) supply a `MOONSHOT_API_KEY` and test the official endpoint (but new registrations are closed). Recommend (a) or (b).
3. The images retain future commits and tags (0.3); how to handle this needs to be decided in later tasks.

### 0.8 Author decisions (2026-11-25, appended)

Based on `docs/specs/decisions/017-main-model-without-selection.md` (specification commit c815ffc), the author made decisions on the two blockers in 0.7:

1. T2 does no primary-model selection: the primary model is Qwen3.6-35B-A3B directly, and Qwen3-Coder-Next is dropped. tasks.md T2 acceptance 10 has been rewritten.
2. Kimi K2.6 is called via Bailian (`kimi-k2.6`, using `DASHSCOPE_API_KEY`); T2 does not use the official Moonshot endpoint and does not need `MOONSHOT_API_KEY`.

Supplementary notes on the 0.7 gate table (the original rows are not changed):

- Item 17 (Qwen3-Coder-Next available): not applicable (ADR 017, the author decided not to do selection).
- Item 18 (Kimi probe on the official Moonshot endpoint): not applicable (ADR 017, called via Bailian; the item 19 Bailian `kimi-k2.6` probe has passed).
- Item 3 (HF main site cross-check): not executed (main site unreachable), not blocking (the plan already accepted the datasets-server result and noted that the index may lag).
- In item 20, the Qwen3-Coder-Next and official Moonshot prices: not applicable following the two items above; the Kimi price uses Bailian's 6.5 / 27 CNY.

**Updated gate conclusion: the gate passes (including 2 not-applicable items and 1 not-executed but non-blocking item).**

### 0.8a Correction and re-determination (appended, T2-0 review rework)

1. **The conclusion follows 0.8**: the "gate passes" of 0.8 supersedes the 0.7 summary row (15 passed / 1 failed / 2 not executed). The 0.7 table actually has 20 rows, and the accurate counts are: passed 16 (items 1, 2, 4 to 16, 19; the "15" in the summary row did not count supplementary item 19), failed 1 (item 17), not executed 2 (items 3, 18), partially not verified 1 (item 20). Per ADR 017, items 17 and 18 are not applicable, and item 3 is not blocking.
2. **Item 20 re-determined**: price and release date. Prices: Qwen3.6 and Bailian Kimi both have sources; Qwen3-Coder-Next and the official Moonshot prices are not applicable per ADR 017. Release dates are accepted as "not verified" and do not block (the held-out set is deferred, and release dates are currently used only for the condition of re-enabling the held-out set later).
3. **Correction to the 0.3 "Future commit leakage risk" row**: the sentence about `git tag --contains HEAD` in that row is self-contradictory and is not to be used as evidence. The accurate evidence is that `git rev-list --all | wc -l` is greater than `git rev-list HEAD | wc -l`, that is, some commits are unreachable from HEAD but still reachable from other references (branches, tags, remote refs): requests 6299 vs. 3690, astropy 45556 vs. 32967, django (Epoch) 48985 vs. 26747. Other details per instance should be viewed separately: for requests and astropy (swebench images) HEAD is the extra commit `SWE-bench` with 154 / 168 tags; for django (Epoch) HEAD is exactly the base commit with 422 tags.

### 0.9 Facts handed over to later tasks

- arm64 image naming and fallback: first try `swebench/sweb.eval.arm64.<instance_id with __ replaced by _1776_>:latest`, and if it does not exist (denied) fall back to `ghcr.io/epoch-research/swe-bench.eval.arm64.<instance_id>:latest` (keeping `__`); `django__django-11099` exists only on Epoch.
- The dataset's `image` field gives only x86 names (`swebench/sweb.eval.x86_64.…`); arm64 names must be derived by oneself.
- The 3 instances pulled on this machine (requests-2317, astropy-12907, django-11099) are smoke-v1 candidates.
- Usage accounting: with a cache hit `totalTokens = input + cacheRead + output` (`input` already excludes the cache), without a hit it equals `input + output`; `reasoning` is included in `output` (0.6).
- Import paths for swebench 5.0.2 follow the 0.2 table; do not follow the guesses in the plan.
- Kimi via Bailian: `kimi-k2.6`, price 6.5 / 27 CNY (input / output).
- Superseded: the Qwen3-Coder-Next column in 0.6, the official Moonshot rows, and "Decisions needed from the author 1, 2" in 0.7 have been superseded by ADR 017; downstream looks only at Qwen3.6 and Bailian Kimi; T2 does not use `MOONSHOT_API_KEY`.

## Appendix A: Full text of the Step 6 probe scripts (all run under `<S>/probe/`; `node_modules` points to the runner's dependencies, pi 1.5.1)

`list-models.mjs` (the matching expression in the final version was changed twice, and the IDs listed in the body come from two different filters):

```js
// T2-0 Step 6: list models visible to DASHSCOPE_API_KEY (free GET). Prints status and matching ids only.
const key = process.env.DASHSCOPE_API_KEY;
if (!key) { console.log("DASHSCOPE_API_KEY missing"); process.exit(2); }
const r = await fetch("https://dashscope.aliyuncs.com/compatible-mode/v1/models", { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20000) });
const j = await r.json();
const ids = (j.data ?? []).map((m) => m.id);
console.log("status", r.status, "count", ids.length);
console.log("match:", ids.filter((i) => /next|coder|qwen3-/i.test(i)).join(", "));
```

`probe-model.mjs`:

```js
// T2-0 Step 6: one short pi request (one read tool call) against a Bailian-compatible model, via a logging proxy.
// usage: node --env-file=<abs .env> probe-model.mjs <modelId> <reasoning:true|false> <thinkingLevel> <outDir> [extraJson]
// extraJson (optional) = extra top-level request fields to inject at the proxy (e.g. {"enable_search":true}).
// Never prints header values or key; leak check at the end.
import http from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager, VERSION } from "@earendil-works/pi-coding-agent";

const [modelId, reasoningArg, level, outDir, extraJson] = process.argv.slice(2);
const reasoning = reasoningArg === "true";
const extra = extraJson ? JSON.parse(extraJson) : {};
mkdirSync(outDir, { recursive: true });
const UP = { origin: "https://dashscope.aliyuncs.com", basePath: "/compatible-mode/v1" };
const work = mkdtempSync(join(tmpdir(), "t20-"));
const repo = join(work, "repo"); mkdirSync(repo);
writeFileSync(join(repo, "hello.txt"), "ForgePilot probe sample file. The magic word is: pelican.\n");
const agentDir = join(work, "agent"); mkdirSync(agentDir);

const wire = [];
const DROP = new Set(["host", "connection", "content-length", "accept-encoding"]);
const proxy = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (d) => chunks.push(d));
  req.on("end", async () => {
    let bodyText = Buffer.concat(chunks).toString("utf8");
    const entry = { i: wire.length, path: req.url };
    try { const b = JSON.parse(bodyText); Object.assign(b, extra); bodyText = JSON.stringify(b); entry.requestBody = { ...b, messages: `[${b.messages?.length} msgs]`, tools: `[${b.tools?.length} tools]` }; } catch {}
    wire.push(entry);
    const headers = {};
    for (const [k, v] of Object.entries(req.headers)) if (!DROP.has(k)) headers[k] = v;
    try {
      const up = await fetch(UP.origin + req.url, { method: req.method, headers, body: bodyText });
      entry.status = up.status;
      res.writeHead(up.status, { "content-type": up.headers.get("content-type") ?? "application/octet-stream" });
      let raw = ""; const dec = new TextDecoder();
      for await (const part of up.body) { raw += dec.decode(part, { stream: true }); res.write(part); }
      entry.responseRaw = raw.slice(-1500) + (raw.length > 1500 ? "" : "");
      entry.errorBody = up.status >= 400 ? raw.slice(0, 600) : undefined;
      res.end();
    } catch (e) { entry.proxyError = e.message; res.writeHead(502); res.end("{}"); }
  });
});
await new Promise((r) => proxy.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${proxy.address().port}${UP.basePath}`;

const models = { providers: { "qwen-api": { baseUrl: base, api: "openai-completions", apiKey: "$DASHSCOPE_API_KEY",
  compat: { thinkingFormat: "qwen", supportsDeveloperRole: false, supportsStore: false, supportsReasoningEffort: false, thinkingTokenBudgetField: "thinking_budget" },
  models: [{ id: modelId, reasoning, input: ["text"], contextWindow: 262144, maxTokens: 8192 }] } } };
const modelsPath = join(agentDir, "models.json");
writeFileSync(modelsPath, JSON.stringify(models));
const modelRuntime = await ModelRuntime.create({ authPath: join(agentDir, "auth.json"), modelsPath });
const model = modelRuntime.getModel("qwen-api", modelId);
if (!model) throw new Error("model not resolved");
const settingsManager = SettingsManager.inMemory({ cacheWarming: "off", retry: { enabled: false } }, { projectTrusted: false });
const loader = new DefaultResourceLoader({ cwd: repo, agentDir, settingsManager, noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true, agentsFilesOverride: () => ({ agentsFiles: [] }), appendSystemPrompt: [], extensionFactories: [] });
await loader.reload({ resolveProjectTrust: async () => false });
const { session } = await createAgentSession({ cwd: repo, agentDir, model, thinkingLevel: level, modelRuntime, resourceLoader: loader, settingsManager, sessionManager: SessionManager.inMemory(repo), tools: ["read"] });
await session.bindExtensions({});
const msgs = [];
session.subscribe((ev) => { if (ev.type === "message_end" && ev.message.role === "assistant") { const m = ev.message; msgs.push({ stopReason: m.stopReason, errorMessage: m.errorMessage, usage: m.usage, parts: (m.content ?? []).map((c) => c.type === "toolCall" ? { type: "toolCall", name: c.name } : c.type === "thinking" ? { type: "thinking", chars: (c.thinking ?? "").length } : { type: c.type }) }); } });
let outcome = "resolved";
try { await session.prompt("Use the read tool to read the file hello.txt in the current directory. Then reply with only the magic word it contains."); } catch (e) { outcome = `rejected: ${e.message}`; }
await new Promise((r) => setTimeout(r, 1000));
const result = { version: VERSION, modelId, reasoning, level, extra, outcome, finalText: session.getLastAssistantText(), msgs, wire };
session.dispose(); proxy.close();
const tag = `${modelId.replace(/[^\w.-]/g, "_")}-${level}${Object.keys(extra).length ? "-extra" : ""}`;
writeFileSync(join(outDir, `result-${tag}.json`), JSON.stringify(result, null, 2));
const key = process.env.DASHSCOPE_API_KEY ?? "";
let leak = false;
for (const f of readdirSync(outDir)) { const s = readFileSync(join(outDir, f), "utf8"); if ((key && s.includes(key)) || /Bearer\s+\S/.test(s)) leak = true; }
const u = msgs.map((m) => m.usage);
console.log(JSON.stringify({ modelId, level, outcome, statuses: wire.map((w) => w.status), finalText: result.finalText, stop: msgs.map((m) => m.stopReason), err: msgs.map((m) => m.errorMessage).filter(Boolean), errBody: wire.map((w) => w.errorBody).filter(Boolean), usage: u, reqKeys: Object.keys(wire[0]?.requestBody ?? {}), leakCheck: leak ? "LEAK" : "clean" }, null, 1));
process.exit(leak ? 3 : 0);
```

Run commands:

```
node --env-file=<abs>/.env probe-model.mjs qwen3.6-35b-a3b true low out
node --env-file=<abs>/.env probe-model.mjs qwen3.6-35b-a3b true off out '{"enable_search":true}'
node --env-file=<abs>/.env probe-model.mjs qwen3-coder-next false off out
node --env-file=<abs>/.env probe-model.mjs kimi-k2.6 true low out
```

## Appendix B: Step 1 to 5 probe commands and scripts

`probe_holdout.py` (`venv/bin/python -I`):

```python
import datasets, sys
try:
    ds = datasets.load_dataset("SWE-bench-Live/SWE-bench-Live", split="full")
    ca = sorted(str(x) for x in ds["created_at"])
    print("rows", len(ds), "max created_at", ca[-1])
    print(">=2025-09-01:", sum(c>="2025-09-01" for c in ca), ">=2025-10-01:", sum(c>="2025-10-01" for c in ca))
except Exception as e:
    print("LOAD FAIL", type(e).__name__, str(e)[:300])
```

`probe_rebench.py`:

```python
import datasets
b = datasets.get_dataset_split_names("nebius/SWE-rebench-leaderboard")
print("splits tail:", b[-6:], "n", len(b))
for s in b[-3:]:
    d = datasets.load_dataset("nebius/SWE-rebench-leaderboard", split=s)
    print(s, len(d), "cols", [c for c in d.column_names if "date" in c or "created" in c])
```

`probe_swebench.py`:

```python
import importlib, collections, json
import swebench
print("swebench", getattr(swebench,"__version__",None))
for n in ["make_test_spec","get_eval_report","GIT_APPLY_CMDS","exec_run_with_timeout"]:
    found=[]
    for m in ["swebench.harness.test_spec.test_spec","swebench.harness.grading","swebench.harness.constants","swebench.harness.docker_build","swebench.harness.docker_utils","swebench.harness.run_evaluation","swebench.harness.utils","swebench.harness.test_spec"]:
        try:
            mod=importlib.import_module(m)
            if hasattr(mod,n): found.append(m)
        except Exception as e: found.append(f"{m}!{type(e).__name__}")
    print(n, found)
import datasets
ds = datasets.load_dataset("SWE-bench/SWE-bench_Verified", split="test")
print("rows", len(ds), "cols", ds.column_names)
print("revision", ds.info.download_checksums and "" or "", getattr(ds._info,"version",None))
c=collections.Counter(r.split("/")[0]+"/"+r.split("/")[1] if "/" in r else r for r in ds["repo"])
print(dict(c.most_common()))
r=ds[0]
print({k:(type(r[k]).__name__, (str(r[k])[:60])) for k in ["image","eval_script","log_parser","eval_type","instance_id"] if k in r})
```

Images, runtime bundle, and network (command summary):

```bash
docker manifest inspect swebench/sweb.eval.x86_64.django_1776_django-11099:latest
docker manifest inspect swebench/sweb.eval.arm64.django_1776_django-11099:latest      # denied
docker pull swebench/sweb.eval.arm64.psf_1776_requests-2317:latest
docker pull swebench/sweb.eval.arm64.astropy_1776_astropy-12907:latest
docker pull ghcr.io/epoch-research/swe-bench.eval.arm64.django__django-11099:latest
docker run --rm $I bash -c 'cd /testbed && git log -1 && git tag | wc -l && git reflog | head -5 && git branch -a && git stash list && git rev-list --all | wc -l && git rev-list HEAD | wc -l'

# repo copy in scratch: git archive HEAD | tar -x; git init; pnpm install --frozen-lockfile; pnpm -r build
pnpm --filter @forgepilot/engine-runner deploy --legacy --prod <S>/out2-engine-runner
pnpm --filter @forgepilot/engine-client deploy --legacy --prod <S>/out2-engine-client
docker run --rm -v <S>/bundle:/fp:ro -e PATH=/fp/node/bin:/fp/bin:/opt/miniconda3/bin:/usr/local/bin:/usr/bin:/bin $I \
  bash -c 'source /opt/miniconda3/bin/activate && conda activate testbed; which python; node --version; rg --version|head -1; fd --version; node /fp/runner/dist/main.js; echo exit=$?'

docker network create --internal fp-probe; docker network create fp-probe-out
docker run --rm --network fp-probe curlimages/curl -sS -m 8 -o /dev/null -w '%{http_code}' <url>      # github / host.docker.internal / 1.1.1.1 / dashscope
docker run -d --name fp-b --network fp-probe-out node:24-slim node -e "require('http').createServer((q,r)=>r.end('hello-from-fp-b')).listen(8080)"
docker network connect fp-probe fp-b
docker exec fp-b node -e "fetch('https://dashscope.aliyuncs.com').then(r=>console.log('status',r.status))"
docker run --rm --network fp-probe curlimages/curl -sS -m 8 http://fp-b:8080
docker rm -f fp-b; docker network rm fp-probe fp-probe-out
```

## Appendix notes (appended)

- In Appendix A `probe-model.mjs`, the ternary in `entry.responseRaw = raw.slice(-1500) + (raw.length > 1500 ? "" : "");` is a no-op, and no conclusion reads anything beyond `responseRaw`; the script's original text is not changed, because it is evidence of what was actually run.
- The assembly commands for the runtime bundle (extracting node, rg, fd into `/fp`) were not kept; Task 6 will write them into `build-eval-bundle.sh`.

## 4. Deviations from the plan (appended, filled in task by task)

| Deviation | Reason | Who decided | Impact |
|---|---|---|---|
| T2-1: for pi-engine "cleanup also fails after a startup failure", instead of the EPIPE injection written in the plan, use `vi.spyOn(coordinator, "cancelAll")` in the test to throw `CANCEL_BOOM` (`tests/integration/pi-engine.test.ts`, "cleanup also fails after startup failure: reason keeps both the cleanup reason and the original failure reason", commit 4c0ba73); the replacement is only in the test, with no product switch added | On a startup failure no recording is written at all, so neither EPIPE nor a full disk can create a cleanup failure | Author (2026-11-25), with conditions: both failure reasons are asserted, scratchDir is still deleted, a mutation check is done, and it is written into this section | What is tested is still the same cleanup path (the cleanup steps in `pi-engine.ts` are each executed on a best-effort basis, and the reason concatenates the original failure reason). Condition check (2026-11-25, new session): the assertion is `^cleanup failed: CANCEL_BOOM; run failed: model not found: fake/nope$`, and it asserts that `scratchLeft()` is empty; all three mutation checks turned red and turned green after restoration: removing the cancelAll throw (promise resolved instead of rejecting), the reason not concatenating the original failure reason (actually `cleanup failed: CANCEL_BOOM`), and cleanup stopping at the first failure (leftover `fp-run-*` directory) |

- Similar closing-race patterns were checked (2026-11-25, after T2-1 fixed raw-event-recorder close()), and 2 places were found, both deferred to Task 17: `packages/engine-client/src/engine-client.ts:50-51` discards the cause of the ws `error` event and only reports the subsequent `runner connection closed (code 1006)` - reproduced (the real ws receives an invalid frame: first `Invalid WebSocket frame: RSV2 and RSV3 must be clear`, then close 1006), and Task 17 should write a test from this reproduction first and then fix it; `packages/engine-client/src/runner-launcher.ts:56-57` reads stderr immediately after the `exit` event (the Node documentation says stdio may not yet be closed at this point) - not reproduced (macOS, Node 24.15, ≤64 KB, 300 complete runs each), and Task 17 merges it with T2-4's deferred "on exit wait only for stdout, not for stderr" and tries again on Linux. runner-server, stdio-bridge, and the t1 script have no similar pattern.

### Occasional integration test timeouts under WSL (2026-11-25, appended)

**Symptom**: running `tests/integration/runner-process.test.ts` and `t1-real-run.test.ts` on WSL2 Ubuntu fails occasionally. The failing test cases are not fixed, and all report vitest's `Test timed out in 20000ms` (60000ms for t1-real-run); after one failure, the following test cases often fail in succession, reporting `model not found: fake/fake-model`.

**Diagnosis and key evidence**
- The root cause is that the WSL2 virtual machine as a whole stalls, not a product race. dmesg has `watchdog: BUG: soft lockup - CPU#0 stuck for 29s! [khugepaged:122]`, and systemd-resolved's `Clock change detected` in the journal coincides with the stall time (the host syncs the clock after the virtual machine recovers).
- All original failures are test timeouts; assertions such as `forced:true`, exit codes, and event sequences have never failed on their own.
- Mechanism of the cascading failures: after vitest declares a timeout, the timed-out test function keeps running in the background and continues to use file-level shared variables (`root`, `groups`, `exits`, `p()`, etc.). By then the next test's beforeEach has already replaced these variables with a new directory, so the leftover code's `launch()` writes its own models.json into the new test's root and records its own runner in the new test's process list, causing the next test's `model not found`. A single stall thus strings together a series of failures.

**Author decision**: adopt A (raise the test timeouts) and B (test state isolation); C (increase `stopTimeoutMs=3000` for the "startup rejected" test) and D (change `.wslconfig`) were not chosen.

**What was changed** (tests only; no product code, contracts, or time values in assertions were changed)
- `tests/integration/runner-process.test.ts`
  - Timeouts: ordinary test cases changed to `T = 60_000`, previously 20s; the two for `--thinking low` and missing rg were previously 30s and are also changed to 60s like ordinary cases. The three FIFO cases (FIFO with no reader, cancel while waiting to open, cleanup timeout with the runner stuck on exit) changed to `T_FIFO = 90_000`, previously 30s. Assertions such as `stopTimeoutMs`, `DISCONNECT_EXIT_MS`, and `exit.at - …` and the product time limits are unchanged.
  - Isolation: removed the file-level `root/servers/clients/groups/exits/p` and `beforeEach/afterEach`, replaced by a `setup()` factory called once at the start of each test case (`const { p, launch, ... } = setup();`). The factory creates this test case's temporary directory and process list; `launch/connect/scratchLeft/neverRan/toolRunning/toolGone` use this test case's copy through closures; cleanup is registered with `onTestFinished` and, like the original afterEach, first kills the process group and waits for the runner to exit, then closes the client and service and deletes the directory. A guard is also added: after the test case ends, if leftover code calls `launch()` again, it closes the fake service just started and throws an error, no longer starting a runner. The number of test cases (28 definitions, 42 after expansion), names, and assertion lines are unchanged: the only `expect` lines removed in `git diff` are helper functions moved into `setup()`, which appear unchanged after re-indentation.
- `tests/integration/t1-real-run.test.ts`: the five 60s test cases changed to 120s, the rest unchanged.

**Isolation effectiveness check** (done under `.tmp/iso/`, not committed to the repository): take file copies from before the refactor (`git show HEAD:`) and after, and append two test cases to each. The ghost's timeout is set to 300ms, the function continues to run after the timeout, and calls `launch()` after 1 second; the immediately following victim waits 2.5 seconds and then asserts that there is no `model/models.json` under its own root and `groups` is empty. Before the refactor: ghost times out, victim fails (`expected true to be false`, models.json appears in the victim's directory), reproducing the cascading failure. After the refactor: ghost times out, victim passes, and no leftover runner process.

**Verification results** (2026-11-25 22:21-22:51, WSL2 Ubuntu)
- `pnpm vitest run tests/integration/runner-process.test.ts` run 5 times in a row: runs 1, 2, 4 passed 42/42; runs 3 and 5 each failed 1 case, with no cascading failures (41/42).
  - Run 3: `--tools "-bash"` timed out (63.4s, normally about 1.4s). The journal has `Clock change detected` at 22:28:29 and 22:28:39, coinciding with the time of this test case, judged to be another virtual machine stall.
  - Run 5: "startup rejected… stop() does not force-kill" got `forced: true, code: null`, taking 25.0s, while the other 13 runs all took 5.7-6.1s. This is exactly the residual risk below; the journal and dmesg have no record for this period, so it cannot be directly proven to be a stall.
- Full `pnpm test` run 3 times in a row: runs 2 and 3 passed 540/540; run 1 failed 1 case (539/540): in "cleanup timeout with the runner stuck on exit", `expect(stopped.at - t0).toBeLessThan(10_000 + 1000)` measured 13667ms, while this test case's total time when run alone is 11.6-11.8s. This is a time assertion exceeding its limit under full parallel load or a stall, not a test timeout, and with no cascade; there is likewise no journal or dmesg record for this period.
- "Load + concurrency" 2 rounds (full `pnpm test` in the background, while running runner-process twice serially): all 4 runner-process runs were 42/42, and both full runs were 540/540.
- `pnpm typecheck`: passed (rc=0).
- This round's dmesg has no new soft lockup; the most recent is at 21:56:58.

**Residual risk**
- The `stopTimeoutMs=3000` of the "startup rejected" test was not adjusted (the author did not choose C), so a stall longer than about 3 seconds may still produce `forced:true`; it was reproduced once in this round.
- The time bounds in assertions (such as `stopped.at - t0 < 11000` above) may still be exceeded under a long stall or heavy load. Raising test timeouts is ineffective for such failures; by convention the assertions are not loosened.
- When a stall exceeds 60s (90s for FIFO cases, 120s for t1), it still times out, but after isolation it affects only that one test case.

### Deviations from the plan (continued, in the new workflow 3.3 format, appended 2026-11-25)

T2-6 through T2-9 were completed by a collaborator on Windows + WSL2 x86 and pushed directly; the following deviations were compiled during the supplementary review on 2026-11-25.

| Deviation | Proposer | Reason | Evidence | Confirmer |
|---|---|---|---|---|
| T2-6: fd has no official checksum file, so use the `digest` field of the GitHub release API attachment instead | Collaborator | The plan requires an official checksum file, which the fd project does not publish | Reviewer on 2026-11-25 checked that the script value is identical bit by bit with the API digest; the plan's original statement "the aarch64 value is consistent with the value T2-0 computed itself" does not hold (T2-0's abbreviation `4b144f38…dba6` does not match the tail of the script's `…efba6dd`), and has been corrected in the plan | Author confirmed 2026-11-25 (this session; condition: the record states that the collaborator proposed, the reviewer checked, and the author confirmed) |
| T2-9: add `--connectivity-only` to `git fsck` | Collaborator | Speed up the self-check | Reviewer's measurement on 2026-11-25 shows it still lists unreachable blobs and does not weaken leak detection | Author confirmed 2026-11-25 (this session) |
| T2-9: `truncate_history` gains a `probe_blobs` parameter, with a self-check right after truncation | Collaborator | The caller no longer needs to call `verify_truncated` separately | The plan's interface has no such parameter; when empty by default, omitting it raises no error, so Task 12 may forget to pass it | Author confirmed 2026-11-25 (this session), condition: make it required or add a test; the plan's Task 9 interface and Task 12 flow have been synchronized to make it required |
| T2-8: the proxy image is pinned as `node:24-slim@sha256:873f586f…b6b34530` | Collaborator | The plan says "the digest recorded in Task 0", but Task 0 did not record one | See the T2-0 addendum below | **Pending author confirmation** |
| P1: from Task 6 on, develop on WSL2 x86 and obtain Python 3.13 with uv | Collaborator | The collaborator uses Windows; WSL has no sudo | The plan's "Platform change P1"; literally inconsistent with D9 "do not install uv" and tasks.md acceptance 9 "a small number of smoke tasks can run on the Mac" | **Pending author confirmation** (the author asked for a separate discussion) |

### T2-0 addendum: proxy image digest (appended 2026-11-25)

T2-0's network probe (0.5) used `node:24-slim` without a digest, and no digest was recorded at that time. On 2026-11-25 the `sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530` pinned in T2-8 was checked with `docker buildx imagetools inspect`: it is the multi-architecture index (OCI image index) of the official Docker Hub `docker.io/library/node:24-slim`, containing `linux/amd64` and `linux/arm64/v8`; at the time of checking, the `node:24-slim` tag also pointed to this digest.

- Correction (appended): confirmation results for the P1 row and the proxy image digest row in the table above - P1 was confirmed by the author on 2026-11-25 after revision: D9 is changed to a unified Python 3.13.18 on both sides (upgrade `/usr/local/bin/python3.13` on the Mac; on WSL without sudo, obtain the interpreter with uv, and the report records the actual version); acceptance 9 is unchanged, with the Mac still a required environment and WSL2 x86 a second development environment; on the collaborator's machine a key created separately by the author, with a quota cap and revocable, is used. The proxy image digest has been checked (see the T2-0 addendum) and still awaits author confirmation.
- Correction (appended): the proxy image `node:24-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530` was confirmed by the author on 2026-11-25 (this session).
- Correction (appended): D9 is changed from "unified 3.13.18 on both sides" to "Python 3.13, patch version unrestricted, and the evaluation report records the actual version" - confirmed by the author on 2026-11-25 (this session). Reason: from 3.13.18 python.org provides only source packages and no macOS installer; the evaluation framework uses only the standard library and a version-pinned pytest, and the agent runs inside the SWE-bench image, so patch version differences do not affect evaluation results. Current state: Mac 3.13.1, WSL 3.13.18.

### Deviations from the plan (continued, appended 2026-11-26: T2-6 to T2-9 rework round 1)

| Deviation | Proposer | Reason | Evidence | Confirmer |
|---|---|---|---|---|
| T2-8: the default time limit for ordinary docker commands 600 seconds → 60 seconds; `cleanup_run` batch deletion uses 300 seconds separately, and network deletion continues even if container deletion fails | Rework implementer (60 seconds); control session (`cleanup_run` relaxed separately) | Detect a stuck docker faster; batch deletion may exceed 60 seconds under high load | Re-review (t2-6to9-rereview-1): affected are ps, network, cp, proxy startup, logs/inspect, `cleanup_run`; `docker exec`, run (1800 seconds), and create (600 seconds) are unaffected | Author confirmed 2026-11-26 (this session) |
| T2-8: add `ensure_egress_network(run)`, `Sandbox.name`, and three timeout constants outside the plan's interface | Rework implementer | Needed to implement the proxy-dedicated egress network (the plan's Task 8 has been changed) | The re-review judged that it affects only wording: the RUN and READY constants are the same as the original values, and RM is the short time limit required by item 5 of the checklist | **Pending author confirmation** |
| Plan Task 13 step 7: clean up in `finally` however it ends, and sweep leftover resources at startup | Re-reviewer found it, author set the requirement | The original text cleans up only on Ctrl-C and exceptions, so a normal exit leaves behind the proxy container and network | Re-review t2-6to9-rereview-1 | Author 2026-11-26 (this session, original words written into the plan) |
- Correction (appended): the row "add `ensure_egress_network(run)`, `Sandbox.name`, and three timeout constants outside the plan's interface" in the table above was confirmed by the author on 2026-11-26 (this session, original word "approved").

### Deviations from the plan (continued, appended 2026-11-26: T2-10)

Benchmark: swebench 5.0.2's `run_instance`.

| Deviation | Proposer | Reason | Evidence | Confirmer |
|---|---|---|---|---|
| The grading container does not add `SYS_ADMIN` (the official one does) | Implementer | The grading container runs code written by the agent, and adding it would loosen isolation; Verified does not need it | Reviewer compared against the 5.0.2 source; condition: for every instance of the finalized task set, the gold-standard run (without `SYS_ADMIN`) must pass all FAIL_TO_PASS, with the result appended to this table after the Task 11/15 pre-check | Author 2026-11-26 (this session, with condition) |
| `image_assets` is not restored | Implementer | Only the Multimodal dataset uses it, and T2 uses only Verified | Condition: when an instance's `image_assets` is non-empty, raise an error directly and do not skip silently (rework implementation) | Author 2026-11-26 (this session, with condition) |
| Switching images by architecture is the caller's responsibility, and `grade` uses the `image` of the passed instance directly | Implementer | The dataset's `image` is an x86 name, and Mac smoke runs need to switch to arm64 | Condition: the `grade` result records the image name, digest, and architecture; formal evaluation rejects non-amd64 results, and arm64 is used only for smoke runs (written into the plan's Task 10/12/13) | Author 2026-11-26 (this session, with condition) |
| `grade` adds a required parameter `run` and returns `GradeResult` | Reviewer (Important: the default label `fp-run=grade` prevents `cleanup_run` from cleaning it up) | Ensure all containers carry this run's name label | task-10-review.md | Author 2026-11-26 (this session) |
| swebench infra_failure and docker/container errors are classified as `infra_error` (the official one keeps them in the denominator) | Proposed by the reviewer, suggested by the control session | A network outage or broken container should not count as a model failure and silently lower the success rate | task-10-review.md; the report must note the difference from the official algorithm | Author 2026-11-26 (this session) |
- Correction (appended): the WSL x86 re-verification after the T2-6 to T2-10 rework is cancelled - confirmed by the author on 2026-11-26 (this session, original words "it's fine as long as it runs through on my machine"). Current state: on Mac arm64 Python is 127 passed in full (after T2-10) and TS is 541/541 (after the T2-6 to T2-9 rework); the GNU tar extraction form of the `linux-x64` runtime bundle and the x86 image test case were not executed after the rework, and the first verification is in Task 15 Step 2.

### Smoke candidate image digests (appended 2026-11-26, before T2-11)

Per design 3.11 "use only one source per platform, pinned by digest" (author, 2026-11-26). Obtained on 2026-11-26 with `docker buildx imagetools inspect`:

| Instance | Mac arm64 (Epoch `ghcr.io/epoch-research/swe-bench.eval.arm64.<id>`) | x86 (official `swebench/sweb.eval.x86_64.<id with __→_1776_>`) |
|---|---|---|
| `psf__requests-2317` | `sha256:dacf1300f00c585d18f5cbcd331777825b5437f682c1a846b2fd90606e1b570b` (about 0.7 GB compressed) | `sha256:c6b5c8846507b5e48e307decca28dbdfa4f5ef17070c1087aacde765e8c4b178` |
| `astropy__astropy-12907` | `sha256:fbbd240e3fee2881c98d74895bd614e5252e714bd6ab741c1c440c048304f750` (about 0.9 GB) | `sha256:e082963099ed7d5a5f75a0be46e338be36faae33b2cba5289a9ddbd505997f1f` |
| `django__django-11099` | `sha256:9312a779b863a5c97cf7c473987bab8293bc702dbe44e637e983604d21f82717` (about 0.96 GB) | `sha256:cca302934edd881cc4f1e4647a389a25cdaa3c02bfa33667a4204934a09c4fb1` |

The official arm64 is missing `django__django-11099` (denied), so the Mac uniformly uses Epoch. The official arm64 images used in T2-0 (requests, astropy) are no longer used for the cold smoke run.

### Deviations from the plan (continued, appended 2026-11-26: T2-11)

| Deviation | Proposer | Reason | Evidence | Confirmer |
|---|---|---|---|---|
| smoke-v1 changed from 2 instances to 1 (astropy-12907) | Author | Of the 3 candidates only astropy passed the selection criteria | Epoch arm64 pre-check (seed 20261126): astropy passed all four items, gold standard 62 seconds; for django-11099 with an empty patch the F2P `test_help_text (…UserAttributeSimilarityValidatorTest)` passes, which fails criterion (2); requests-2317 gold-standard F2P is 7/8, empty patch 6/8, and the tests connect to external services such as httpbin.org (SSL certificate errors, connection drops) - see task-11-report | Author 2026-11-26 (this session) |
| The Mac image source changed from Epoch to the official arm64 | Found by the control session, decided by the author | At startup the Epoch astropy image has uncommitted changes to `pyproject.toml`; the official arm64 commits it in the "SWE-bench" commit at HEAD, leaving the working tree clean | Control session's 2026-11-26 comparison of `git status --porcelain` for the two images; official arm64 astropy digest `sha256:6373496b634a2e95077bfa3407ea8d334fd3520439832f003a0d631ab8a0d348` | Author 2026-11-26 (this session) |
| Raise an error if the working tree is not clean when the container starts (`resolve_effective_base`) | Risk found by the implementer, decided by the author | Uncommitted changes originally in the image would mix into the agent's patch, which might fail to apply at grading time | task-11-report | Author 2026-11-26 (this session) |
| The x86 pre-check instance in Step 4b changed from requests-2317 to the smallest instance in the cold smoke set | Suggested by the implementer, decided by the author | requests depends on the external network and is no longer in the cold smoke set | Same as above | Author 2026-11-26 (this session) |
| Add `image_refs`, `local_platform`, `_ensure_image`, `_node_version` outside the plan's interface; `max_gold_s` of `precheck`; the task set's `images` field and two `selection` fields | Implementer | Implement per-platform image selection, digest pinning, and the 10-minute cap | task-11-report | Author 2026-11-26 (this session, original word "approved") |
| Fix two bugs in T2-9 `gold_probe_blobs`: `repo` collides with the dataset field name, so read `repo_path` instead; take the probe with the working tree before patching as the baseline | Implementer | Specification correct, implementation wrong (workflow 3.3 allows fixing on one's own, reproduction test first) | Reproduction test in e2e965c | No confirmation needed (workflow 3.3) |

### smoke-v1 pre-check results (appended 2026-11-26, T2-11)

Platform Mac arm64 (Docker Desktop), runtime bundle `bundle-linux-arm64` (node 24.15.0), seed 20261126. The generation command was `build_taskset("smoke", 1, [astropy row], 1, 20261126, bundle, eval/tasksets/smoke-v1.json)`, which took 113 seconds, tried only once, and had no infra_error. The task set file sha256 is `7462bbd305be13ca354baaf65ab65bb95c9431ca7f0a6991155413ebc4336ecd`.

| Item | `astropy__astropy-12907` |
|---|---|
| Mac grading image | `swebench/sweb.eval.arm64.astropy_1776_astropy-12907@sha256:6373496b634a2e95077bfa3407ea8d334fd3520439832f003a0d631ab8a0d348` (arm64; the digest read back by `grade` is the same) |
| x86 image (written into the task set, not run on this machine) | `swebench/sweb.eval.x86_64.astropy_1776_astropy-12907@sha256:e082963099ed7d5a5f75a0be46e338be36faae33b2cba5289a9ddbd505997f1f` |
| (1) Gold-standard patch → `resolved` | Passed: F2P 2/2, P2P 13/13 |
| (2) With an empty patch every F2P fails | Passed: F2P 0/2 passed (both fail), P2P 13/13, result `unresolved` |
| (3) `node --version` after mounting the runtime bundle | Passed: `v24.15.0` |
| (4) Gold-standard grading wall clock ≤ 600 seconds | Passed: 49.0 seconds (tests 48.2 seconds); tests for empty-patch grading 51.2 seconds |
| Working tree clean when the container starts | Passed: `git status --porcelain` is empty |
| Gold-standard probe | `45bea360859c6851034d413fa5e6d96057fefe60` (the blob of `astropy/modeling/separable.py` after the fix) |

Compared with swebench 5.0.2: patching keeps the `GIT_APPLY_CMDS` fallback chain, and judgment uses 5.0.2's `get_eval_report` (`include_tests_status=True`). Intentional differences are in the T2-10 deviation table: the grading container does not add `SYS_ADMIN`, and `infra_failure` and docker errors are classified as `infra_error`. Without `SYS_ADMIN`, the gold-standard run passes all FAIL_TO_PASS (2/2), satisfying the condition attached to the "no SYS_ADMIN" row in the T2-10 deviation table. In both gradings' swebench reports `infra_failure` is false. Logs are in `eval/runs/precheck-82872ebe/` (not in git).

### Deviations from the plan (continued, appended 2026-11-26: after the T2-11 review)

| Deviation | Proposer | Reason | Evidence | Confirmer |
|---|---|---|---|---|
| `build_taskset` candidate count changed to `min(ceil(n×1.5), selectable rows)` | Implementer (without asking first) | smoke-v1 has only 1 row, and with n=1 the original form requires 2 candidates and so raises an error | Reviewer verified that dev-v1 (60 from 500 rows) behavior is unchanged | Author 2026-11-26 (this session, "approved") |
| The dev set records only x86 images, while the cold smoke set records both platforms | Gap found by the reviewer, suggested by the control session | The official arm64 lacks some instances, and finalizing dev-v1 would abort on resolving arm64; formal evaluation recognizes only amd64 | task-11-review.md I2 | Author 2026-11-26 (this session) |
| In the pre-check, BaseMismatch is excluded directly without retry; cheap image checks are placed before grading | Reviewer | A deterministic property of the image; retrying only wastes grading time and records the real cause as "unmeasurable" | task-11-review.md M1 | Author 2026-11-26 (this session) |

- Correction (appended): the "`_node_version`" in the table of the previous section has been changed in the implementation to `_image_checks` (workspace, effective base, and node checks combined in one Sandbox), with the same function (review M7).
- Note (appended): the `selection.method` of smoke-v1.json is written as "stratified by repo", but the input rows are the 1 instance specified by the author (astropy-12907), so the candidate range cannot be reproduced from the seed alone; when reproducing, follow the records of this section and the previous one (review M8).
- Cleanup (appended): on 2026-11-26 the author agreed to delete the Epoch arm64 requests-2317 and astropy-12907 images no longer used for the cold smoke run, and the two aborted pre-check directories `eval/runs/precheck-4e89f7ed` and `precheck-1e3bd0ee` (deleted); the Epoch arm64 django-11099 is kept (for T2-9's real image test). The other `eval/runs/precheck-*` are kept as evidence.
- Correction (appended): the `_ensure_image` in the "approved" row of the deviation table was removed in T2-11 rework round 1 (5414a5e) - after the check order was moved forward, the image was already pulled when the image check starts the container, and it became redundant (the implementer removed it incidentally; it is a wording detail).

### Deviations from the plan (continued, appended 2026-11-26: MVP milestone)

| Deviation | Proposer | Reason | Evidence | Confirmer |
|---|---|---|---|---|
| Insert an MVP milestone before Task 12: T2-12 and T2-13 first do a slimmed-down version, then T2-14 cold smoke run; concurrency, resumption, full budget, confidence intervals, proxy reconciliation, Kimi, x86 server, dev-v1, baseline report, etc. are moved to after the MVP to be decided later; tasks.md acceptance criteria unchanged | Author ("heavy at the design level", "first build a minimal MVP"), scope organized by the control session | First run end to end and see real results, then decide which safeguards and statistics are really needed | The plan's "MVP milestone" section | Author 2026-11-26 (this session) |

### Deviations from the plan (continued, appended 2026-11-26: T2-12)

| Deviation | Proposer | Reason | Evidence | Confirmer |
|---|---|---|---|---|
| Sampling parameters are injected by the model proxy: the T2-7 proxy route gains optional `params: {temperature, top_p}`, overriding the request body when forwarding (the only exception to the MVP rule "do not change what is already built") | T2-12 implementer | When pi 1.5.1 sends OpenAI-format requests it does not send `top_p`, and sends `temperature` only when the call parameters carry it; the runner command line and the contract have no sampling parameters; D7 requires not relying on server defaults | task-12-report (read pi 1.5.1's OpenAI request code); implementation notes 0.6 also recorded that pi does not send sampling parameters | Author 2026-11-26 (this session) |
| Qwen3.6 sampling parameters taken as temperature=1.0, top_p=0.95 | T2-12 implementer | D7: values used for SWE-type evaluations in the model card take priority | Hugging Face model card https://huggingface.co/Qwen/Qwen3.6-35B-A3B "Benchmark Results > Language" footnote: the SWE-bench series uses temp=1.0, top_p=0.95; this happens to be the same as Bailian's thinking-mode defaults, and the source is the model card | Within the D7 rules, no separate confirmation needed |
| `run_instance` drops the `budget` parameter and does no grading (the grading fields are filled in by T2-13) | T2-12 implementer | The MVP postpones Budget; the plan's 6-step flow does not include grading in the first place | task-12-report | Author 2026-11-26 (this session, "approved") |
| T2-12: `usage_complete` is false only when a call returns successfully without usage; an errored request does not count as unknown usage | Reviewer (M4) | Per the contract an errored request has null usage and is not billed, and the original accounting would mark every run that hit rate limiting as having incomplete usage | task-12-review.md | Author 2026-11-26 (this session) |
| T2-12: take the patch in all cases except `infra_error` (the implementation had taken it only on normal completion, and was changed back as planned) | Reviewer (I1) | Keep the half-finished patch of a failed run for diagnosis; no effect on D10 scoring | task-12-review.md | Author 2026-11-26 (this session, as planned) |
| T2-12: configuration `model.compat` and `model.pi` become required | Reviewer (M1), ruled by the control session | When missing they are silently empty, and `thinking` may silently fail; the same principle as D7's "write it out explicitly" | task-12-review.md | Ruled by the control session (specification correct, implementation adds validation, workflow 3.3) |
| T2-13 (MVP): `rate_limited` is also retried per D10 and first backs off for 60 seconds; deterministic infrastructure errors are not retried; before starting, check that the runtime bundle has `bin/fp-entry` | Reviewer (warning, M6), suggested by the control session | Align with D10; retrying a deterministic error is just wasted running; fail as early as possible when the path is wrong | task-12-review.md | Author 2026-11-26 (this session) |
- Note (appended): the row "take the patch in all cases except `infra_error`" in the table above - when taking the patch fails for a run awaiting grading (`none`), record `infra_error`: with no patch there is nothing to grade, and keeping `none` would contaminate D10 scoring (re-review t2-12 rereview-1).
- Correction (appended): addition to the `usage_complete` row of the table above - a request that was aborted (aborted) with no usage counts as unknown usage (upstream may have partially billed it), and only an errored return (such as 429) does not; confirmed by the author on 2026-11-26 (this session). pi session files are not written to disk, and the trace is taken from `events.jsonl` and `raw.jsonl`; the author confirmed on 2026-11-26 that they are not saved separately.

### Deviations from the plan (continued, appended 2026-11-26: T2-13)

| Deviation | Proposer | Reason | Evidence | Confirmer |
|---|---|---|---|---|
| Fix a leftover T2-6 bug: `fp-env.sh` sources conda activate without arguments, so the runner arguments are treated as activate arguments and the bridge exits with 3 (every real run would be an infra_error); change to pass `base` explicitly | T2-13 implementer | Specification correct, implementation wrong (workflow 3.3, reproduction test first) | 86eb4d1; the reproduction case is on an official image with conda, and the old code fails; the reviewer verified by simulating bash `source` semantics. T2-12 used a synthetic image without conda and T2-6 only tested the no-argument call, so it was not caught. The runtime bundle must be rebuilt before T2-14 | No confirmation needed (workflow 3.3) |
| The command line gains `--env-file` (default: the repository root `.env`) | T2-13 implementer | There is no `.env` in the workspace; consistent with "the key is read only from .env" | task-13-review.md | Author 2026-11-26 (this session) |
| The command must carry `PYTHONPATH=eval` | Verified by the reviewer | The plan's original command cannot find the module at the repository root; only the command text is changed, with no packaging configuration added | task-13-review.md | Ruled by the control session (wording) |
| Save the proxy log to `<out>/proxy.jsonl` before cleanup | Reviewer (gap in the plan) | After cleanup deletes the proxy container, the sampling parameters can no longer be checked | task-13-review.md | Author 2026-11-26 (this session) |
| When `infra_error` occurs in the grading stage, only re-grade and do not re-run the agent | Reviewer (Minor) | Save model spend, since the patch is unchanged | task-13-review.md | Author 2026-11-26 (this session) |
| Run the check-secrets scan on abnormal exit too | Reviewer (Minor), ruled by the control session | Global Constraints: scan the output directory after every real run | task-13-review.md | Ruled by the control session (security) |

### T2-14: Mac smoke run (appended 2026-11-26, the last MVP step)

Command (workspace root; the author agreed after seeing the quote of 3.02 CNY): `PYTHONPATH=eval eval/.venv/bin/python -m forgepilot_eval run --config eval/configs/qwen3.6.yaml --taskset eval/tasksets/smoke-v1.json --out eval/runs/smoke-2026-11-26 --env-file <main repository>/.env`, exit 0.

| Check item | Result | Evidence |
|---|---|---|
| Result | complete; astropy-12907 resolved, success rate 100% (1/1), unmeasurable 0 | `summary.md`; one line of the patch: `= 1` changed to `= right` in `_cstack` |
| token / turns / time | input 194578, output 6439 (including reasoning 2384), cache 0; 18 requests, 18 tool calls; agent 65.6 seconds | `record.json` |
| Actual spend | 0.4198 CNY (quote 3.02 CNY), consistent with the manual calculation 0.3502 + 0.0695; `usage_unknown_runs` 0 | `summary.json` |
| Four files | `events.jsonl`, `raw.jsonl`, `patch.diff`, `record.json` all present (plus `models.json`, `grade/`) | Run directory |
| snapshot | engine pi 1.5.1; model qwen-api / qwen3.6-35b-a3b | `record.json` |
| `verify_truncated` (including the gold-standard blob probe, acceptance 8) | Passed: `truncate_history` self-checks after truncating inside the run container; if it fails it raises HistoryLeak and is recorded as unmeasurable; this time it entered the agent stage normally | `repo_prep.truncate_history`; `failure_type: none` |
| The agent's python points to testbed | Yes: the header of the agent's pytest run is `/opt/miniconda3/envs/testbed/bin/python` | `events.jsonl` |
| Sampling parameters | All 18 requests in the proxy log are 200, all with temperature=1, top_p=0.95 (plus enable_thinking=true, thinking_budget=2048, max_completion_tokens=8192) | `<out>/proxy.jsonl` |
| check-secrets | ok (no key, no local machine path) | Run output |
| Leftovers | 0 containers and 0 networks with the `fp-run` label | `docker ps -a` / `docker network ls` |
| `curl` to the external network and `host.docker.internal` inside the container fail | Not checked during this run (the container has been cleaned up); the real docker test case `test_no_internet_no_host` covers the same network configuration | See pending item below |
| `docker top` can see the agent's commands (acceptance 3) | Not checked this time | See pending item below |

- Pending (appended): the last two items in the table above need to be checked in a running container and cannot be made up after the run; the handover note listed fewer check items than plan Step 2, which was not noticed before starting. Whether and how to make up the check is left to the author's decision.

| Deviation | Proposer | Reason | Evidence | Confirmer |
|---|---|---|---|---|
| The Step 3 calibration does not take p90 but takes the single measured value ×2: `assumed_tokens_per_run` is written as 400000 input + 13000 output (single-run quote about 0.86 CNY) | Control session | There is only 1 sample, so p90 is itself; this smoke problem is a one-line fix with 18 rounds, and the formal task set will be longer, so quoting from a single sample would be too low | The table above in this section | Author 2026-11-26 (this session, "follow your suggestion, write it in ×2") |
| Change only `qwen3.6.yaml` (the plan says "two configuration files") | Control session | `kimi-k2.6.yaml` has not been created, and the Kimi group is on the post-MVP deferred list | `eval/configs/` has only one file | Author 2026-11-26 (this session, "only change qwen3.6.yaml") |

#### T2-14 re-run (appended 2026-11-26: making up the two pending checks in the table above)

The author agreed to one more run (quote 0.86 CNY, using the calibrated value). The command is the same as above, with `--out eval/runs/smoke-2026-11-26b`, exit 0. During the run a monitoring script was started separately: once `fp-entry` appears in the task container, run curl inside the container, and sample `docker top` and the host `ps` once per second until the container ends. The monitoring script is placed in the session's temporary directory and is not in the repository.

| Check item | Result | Evidence |
|---|---|---|
| Result | complete; resolved 1/1; the patch is the same as the first time (`= 1` changed to `= right`) | `summary.md`, `patch.diff` |
| token / turns / time | input 378239, output 7721 (including reasoning 3309), cache 0; 18 requests, 18 tool calls; agent 82.8 seconds | `record.json` |
| Actual spend | 0.7642 CNY (quote 0.86 CNY); `usage_unknown_runs` 0 | `summary.json` |
| curl inside the container (network part of acceptance 3) | `https://github.com` exit 6 (cannot resolve); `http://host.docker.internal` exit 6; `http://1.1.1.1` exit 7 (cannot connect) | Monitoring output, container `fp-task-smoke-2026-11-26b-e7d5d9e6` |
| `docker top` can see the agent's commands (acceptance 3) | All 76 samples show the runner (`/fp/node/bin/node /fp/app/runner/dist/main.js …`) and the bridge (`stdio-bridge.js`); the agent's tool commands were also captured, such as `/bin/bash -c cd /testbed && python -m pytest astropy/modeling/tests/test_separable.py -v …`, `python -c from astropy.modeling …` | Monitoring output |
| No corresponding process on the host | In the 76 samples, host `ps` processes matching `testbed\|pytest\|separable\|fp-entry\|runner` number 0 (the docker CLI client `docker exec -i … /fp/bin/fp-entry` on the host is excluded, which is only a client forwarding stdio) | Monitoring output |
| Sampling parameters | All 18 requests are 200, all with temperature=1, top_p=0.95 | `<out>/proxy.jsonl` |
| Four files, snapshot | All present; pi 1.5.1, qwen-api / qwen3.6-35b-a3b | Run directory, `record.json` |
| check-secrets / leftovers | ok; 0 containers and 0 networks with the `fp-run` label | Run output, docker |

- Observation (appended): both runs had the same number of rounds (18), yet input tokens differ by nearly a factor of two (194578 and 378239); the second already takes up 95% of the calibrated value 400000. Two samples are not yet enough to recalibrate, and it is left to the post-MVP slimming discussion.

### Deviations from the plan (continued, appended 2026-11-27: slimming after the MVP)

| Deviation | Proposer | Reason | Evidence | Confirmer |
|---|---|---|---|---|
| Option B: dev set of 30 (45 candidates), with Qwen and Kimi each run 2 times per problem, 120 runs in total (originally 40, Qwen 3 times and Kimi 2 times, 200 runs in total); D5 changed | Control session | With 40 problems the per-problem sampling error is about ±8 percentage points, which going from 2 to 3 runs cannot reduce; spend falls from about 250 CNY to about 150 CNY (extrapolated from a single smoke problem; formal problems will cost more), and serial running takes about 5-9 hours; tasks.md acceptance 1 and 2 are still satisfied | The plan's "Slimming after the MVP" section | Author 2026-11-27 (this session, "follow your suggestion, option B") |
| Not doing: `--workers` concurrency; budget accumulation and cancellation during runs (`budget_cancelled`, "not run", "not completed", D10 changed); `reconcile_proxy` and `proxy-fields.json`; sweeping leftover resources at startup; GitHub Actions x86 pre-check; deleting `probe_blobs` | Control session | Serial running is enough to finish; spend is controlled by quotes, per-group runs, and manual reconciliation; sampling-parameter checking already has `proxy.jsonl`; `finally` already cleans up; the pre-check is changed to run directly on the server | Same as above | Author 2026-11-27 (this session, "no problem, change the plan accordingly") |
| Add Task 14b: `--repeats`, mean and sample standard deviation, per-problem bootstrap, minimal resumption (`run.json` check + `done.json` skip), `kimi-k2.6.yaml` and a Kimi smoke run on the Mac | Control session | Acceptance 2 needs repetition and variance; manually re-running to merge two output directories is more error-prone, and minimal resumption is about a dozen lines; Kimi has a retirement risk, so confirm availability early | Same as above | Author 2026-11-27 (this session) |
| Task 15 server specification reduced to 8 vCPU / 32 GB / 300 GB (originally 16 / 64 / 500) | Control session | No concurrency; 45 images of 3-4 GB each | Same as above | Author 2026-11-27 (this session) |

### Deviations from the plan (continued, appended 2026-11-27: T2-14b)

| Deviation | Proposer | Reason | Evidence | Confirmer |
|---|---|---|---|---|
| With `--resume` and a non-existent `--out`, treat it as a new run; with an existing `--out` but no `run.json`, refuse to resume | T2-14b implementer | The former has nothing to resume; the latter cannot check configuration consistency | task-14b-report.md; parameterized test cases | Author 2026-11-27 (this session, "confirm all the deviations") |
| Kimi K2.6 sampling uses temperature=1.0, top_p=1.0 (not the top_p 0.95 recommended by "Model Usage", and also different from Bailian's defaults) | T2-14b implementer | D7: values used for SWE-type evaluations in the model card take priority | https://huggingface.co/moonshotai/Kimi-K2.6 "Evaluation Results" footnote 1: "Unless otherwise specified, all Kimi K2.6 experiments were conducted with temperature = 1.0, top-p = 1.0"; footnote 4 gives nothing separate for the SWE-Bench part; the reviewer fetched it and confirmed it is accurate | Within the D7 rules; author informed and confirmed 2026-11-27 |
| Wording details: the first parameter of `aggregate` changed to group by repetition (the only caller has been synchronized); also check before starting that the runtime bundle has `VERSION`; summary.md "X runs in total (problems × repetitions)"; the Kimi configuration provider keeps the `qwen-api` used during probing, and the route is named `kimi` | T2-14b implementer | Needed to implement `run.json` and repetitions; labels do not affect behavior | task-14b-report.md | Author 2026-11-27 (this session, "confirm all the deviations") |
| Fix leftover from b60f0cf: after calibrating the spend, `test_estimate_cost` and `test_estimate_printed_and_declined` fail (the control session only ran `-k config` at the time), changed to the current calibrated values | T2-14b implementer | Specification correct, test not updated (workflow 3.3) | task-14b-report.md | No confirmation needed (workflow 3.3) |

### T2-14b Step 5: Kimi smoke run (appended 2026-11-27)

After the author agreed to the quote of 2.95 CNY, on the Mac run `PYTHONPATH=eval eval/.venv/bin/python -m forgepilot_eval run --config eval/configs/kimi-k2.6.yaml --taskset eval/tasksets/smoke-v1.json --out eval/runs/kimi-smoke-2026-11-27 --env-file <main repository>/.env`, exit 0.

| Check item | Result | Evidence |
|---|---|---|
| Bailian `kimi-k2.6` available | All 14 requests 200, route `kimi` | `proxy.jsonl` |
| Result | complete; resolved 1/1; the patch likewise changes `= right`, and additionally adds a regression test | `summary.md`, `patch.diff` |
| token / turns / time | input 15465 + cacheRead 126208, output 5026 (including reasoning 3428); 14 requests, 13 tool calls; agent 107.4 seconds | `record.json` |
| Actual spend | 1.0566 CNY (quote 2.95 CNY); manual calculation (15465+126208)×6.5 + 5026×27, divided by 1 million, consistent; `usage_unknown_runs` 0 | `summary.json` |
| Sampling parameters | All 14 are temperature=1, top_p=1, consistent with the configuration | `proxy.jsonl` |
| snapshot | pi 1.5.1; qwen-api / kimi-k2.6 | `record.json` |
| New directory structure | `run.json` and `rep-1/<instance>/done.json` are both present | Run directory |
| check-secrets / leftovers | ok; 0 `fp-run` containers, 0 networks | Run output, docker |

- Calibration (appended): per Step 5 "measured ×2", `assumed_tokens_per_run` is written as 290000 input (including cacheRead) + 11000 output, with a single-run quote of about 2.18 CNY.
- Observation (appended): 89% of Kimi's input is cache hits. The current accounting charges at the input price; if Bailian discounts the cache, the actual bill will be lower than `actual_cost`. To be checked together at Task 16 Step 2 reconciliation.

### Deviations from the plan (continued, appended 2026-11-27: Qwen only, Hong Kong server)

| Deviation | Proposer | Reason | Evidence | Confirmer |
|---|---|---|---|---|
| The T2 baseline runs only Qwen, and the Kimi K2.6 group is postponed (tasks.md T2 acceptance 6 changed accordingly) | Control session proposed postponing, author decided | Kimi accounts for about 60% of the remaining run time and 70% of the spend; the interview conclusion needs only the primary model baseline | `scripts/process-cost.py` measurements and this session's estimates | Author 2026-11-27 (this session, "then run only Qwen") |
| The server changed to Alibaba Cloud Hong Kong pay-as-you-go, 8 vCPU / 16 GB / 300 GB (originally 32 GB); code is transferred with a git bundle | Control session | Access to Docker Hub and Hugging Face from the mainland is unstable; the peak memory of serial running is estimated not to exceed 6 GB (not measured, to be recorded at pre-check); no push | The Mac's measured Docker disk has only 16 GiB left, which cannot hold about 52-78 GB of images, so the Mac is not used | Author 2026-11-27 (this session, "rent a Hong Kong server") |

### T2-15: Hong Kong x86 server preparation and smoke run (appended 2026-11-27)

Server: Alibaba Cloud Hong Kong pay-as-you-go `ecs.e-c1m2.2xlarge` (8 vCPU / 16 GiB / 300 GB ESSD), Ubuntu 24.04.5, 1.92 CNY/hour; the security group allows port 22 only from the author's egress IP; root + key login, with password login disabled. Environment: docker 29.10.1 (amd64), node 24.15.0 (sha256 consistent with the runtime bundle script), pnpm 10.34.9, Python 3.12.3 venv (swebench 5.0.2). Code was transferred with `git bundle` at `46a383c`, not pushed; x64 runtime bundle VERSION `46a383c`. `.env` carries only one line, `DASHSCOPE_API_KEY` (600).

| Check item | Result |
|---|---|
| Machine acceptance | `pytest eval/tests` 209 passed (including the x86 fake-model end to end); `pnpm test` 538/542, 3 failures because the host lacks rg (passed on re-run after installing ripgrep), and 1 check-secrets "unreadable file" case because root is not restricted by `chmod 0` (caused by the environment, passes on the Mac) |
| x86 smoke run `smoke-x86-2026-11-27` (acceptance 9) | complete; resolved; grading `grade_arch` amd64, image `swebench/sweb.eval.x86_64.astropy_1776_astropy-12907@sha256:e0829630…` (consistent with the smoke-v1 record); patch same as on the Mac |
| token / spend | input 392538, output 6169; 29 requests, 28 tool calls; actual 0.7732 CNY (quote 0.86) |
| Elapsed time (`process-cost.py phases`) | preparation 3.7 seconds, agent 79.4 seconds, grading 58.9 seconds, total 142 seconds |
| Sampling / security / leftovers | All 29 are temperature=1, top_p=0.95; check-secrets ok; 0 `fp-run` containers, 0 networks |

### Deviations from the plan (continued, appended 2026-11-27: fixes after the overall review and before the baseline)

| Deviation | Proposer | Reason | Evidence | Confirmer |
|---|---|---|---|---|
| Run directory layout: only the subdirectory `fp-out/` under the attempt directory is mounted as the container's `/fp-out`, and files written by the host such as `patch.diff`, `record.json`, and `grade/` stay outside the mount | Overall review I2 | Previously the whole attempt directory was mounted writable into the container, so the agent could place symlinks that make the host (root on the server) write to arbitrary paths; the control session verified that `sandbox.py:133` confirms this | final-review.md | Author 2026-11-27 (this session, "agree to all three") |
| Model service errors (upstream 5xx, proxy 502, cannot connect) count as `infra_error` and are excluded after retrying per D10; design 3.11 is changed first | Raised by overall review I1, suggested by the control session | design 3.11 defines "a failure not caused by the agent or the patch", and the specification does not mention this case | final-review.md | Author 2026-11-27 (this session) |
| Before each problem starts, check that the proxy container is still running, and abort if not (can be fixed and resumed) | Overall review I1 | If the proxy dies midway, subsequent runs fail quickly, stay in the denominator, and are skipped on resumption after writing done.json | final-review.md | Author 2026-11-27 (this session) |
| The rate-limit detection regex changed to match only a standalone 429 (the original `429\|rate.?limit` would match numbers such as 264292, reclassifying real failures as rate_limited and excluding them, which inflates the success rate) | Overall review M2 | Specification correct, implementation wrong (workflow 3.3); the control session measured the false match | final-review.md | No confirmation needed (workflow 3.3), author agreed to fix before the baseline |
| Process for this batch of fixes: one implementer fixes everything at once → all machine acceptance → one scoped re-review, with no separate ponytail-review | Control session | Trial of a slimmed-down process | This session | Author 2026-11-27 (this session) |

### dev-v1 finalization (appended 2026-11-27, T2-15 Step 3, acceptance 1)

On the Hong Kong x86 server run `build_taskset("dev", 1, <Verified 500 rows>, 30, 20261125, bundle-linux-x64, eval/tasksets/dev-v1.json)` (code `46a383c`). The first attempt was aborted because Docker Hub anonymous pulls were rate-limited (429), so 17 candidates could not be measured and only 27 passed; after the author ran `docker login` on the server (a personal read-only token, typed in by the author personally), the same seed was re-run, taking 2989 seconds.

| Item | Result |
|---|---|
| Dev set size | **30 problems** (within the 30-50 of acceptance 1), 45 candidates |
| Pre-check | 44 passed; `psf__requests-1921` was excluded (the gold-standard patch still left it unresolved after applying) |
| Repository distribution | django 8; astropy, xarray, pytest, sympy 3 each; matplotlib, seaborn, scikit-learn, sphinx 2 each; flask, pylint 1 each (11 repositories in total) |
| Images | All 30 problems record the x86 `name@digest` |
| File sha256 | `e9c3137d9918687ebc6553b9efbf576ed19198f9ea2393443c959b040c63e002` |
| Truncation check (overall review I3) | For each of the 30 images, `resolve_effective_base` + `truncate_history` (with self-check and gold-standard probe) was run once, all passed, 1-7 seconds per problem |

### Baseline first start 403 (appended 2026-11-28)

After starting the dev-v1 baseline on the server at 02:12 (code `c1bf105`), Bailian returned `403 AllocationQuota.FreeTierOnly` for every request (the account has "use free quota only" turned on and the free quota is used up). The first request of each problem failed and was recorded as `run_failed`, staying in the denominator; after the control session noticed, it stopped the run with SIGTERM (exit 143, cleanup and check-secrets normal, no leftovers), with 9 problems completed and model spend 0. The output directory was renamed `dev-v1-qwen-aborted-403` and kept as evidence. The spend of the three Qwen smoke runs on the Mac and the x86 smoke run may have been offset by the free quota, to be verified at reconciliation.

| Deviation | Proposer | Reason | Evidence | Confirmer |
|---|---|---|---|---|
| On model service 401/403, abort the whole evaluation immediately, exit non-zero, and do not write that problem's done.json, so it can be fixed and resumed (one sentence added to design 3.11) | Control session | An account-level error fails every problem, and the original logic would record it as an agent failure and silently produce a 0% baseline | This section | Author 2026-11-28 (this session, "change it, fix the 403 before starting") |

### Baseline second start and option C (appended 2026-11-28)

At 02:33 it was started again on the server (code `9907ab6`, tool cap 100). The first problem `astropy__astropy-13579` used 93 requests, 90 tool calls, and 714 seconds, with input 7034357 + output 78061 tokens, 13.50 CNY, resolved. Extrapolating from the first problem, 60 runs would cost about 300-700 CNY and take 10-20 hours, far exceeding twice the quote of 51.62 CNY and the server time limit; after the first problem wrote `done.json` the control session stopped it with SIGTERM (exit 143, cleanup and check-secrets normal). Cause: qwen3.6-35b-a3b does not support caching on Bailian, and pi resends the whole history every round, so input grows roughly quadratically with the number of rounds; the smoke problems have only 18-29 rounds, and the quote calibrated from them was severely too low. Cumulative input of the first problem: 580 thousand at the 20th request, 1.09 million at the 30th, 1.7 million at the 40th, 2.44 million at the 50th.

| Deviation | Proposer | Reason | Evidence | Confirmer |
|---|---|---|---|---|
| Option C: tool call cap 100 → 40 (D7; `qwen3.6.yaml`, `kimi-k2.6.yaml`); `assumed_tokens_per_run` changed to the cumulative first 40 requests of the first problem (1.7 million input + 34 thousand output, about 3.44 CNY per run, as a single-problem upper bound), re-estimated from measurements after the first 5 problems | Control session | Cap the single-problem cost at about a quarter; the 30 × 2 structure and acceptance 2 are unchanged | This section | Author 2026-11-28 (this session, "then choose C") |
| The first problem's result obtained under cap 100 is not merged into the baseline: the configuration has changed, the `config_hash` in `run.json` differs, and resumption would be refused; the directory is renamed `dev-v1-qwen-cap100-aborted` and kept as evidence, and the baseline uses a new directory | Control session | The accounting basis must be consistent | This section | Along with option C (author 2026-11-28) |
| Two tests (`test_estimate_cost`, `test_estimate_printed_and_declined`) hard-code the estimate of the formal configuration and fail whenever the configuration changes (the second occurrence); this time the expected values are synchronized | Control session | Specification correct, test written fragilely; proposed to change afterward to use the test's own configuration | This section | Pending author (proposal) |


## T2 wrap-up (appended 2026-11-28, wrap-up option C: do the items that do not depend on the baseline first)

The author decided on 2026-11-28: do the wrap-up items that do not depend on the baseline first; withdraw the "tool cap 40"; defer the remaining two items of the overall review. After the baseline finishes, add the evidence for acceptance 2, 5, 6 and the walkthrough self-test, and ask the author to agree to mark `[x]`.

### Deviations (continued)

| Deviation | Proposer | Reason | Evidence | Confirmer |
|---|---|---|---|---|
| Withdraw option C (tool cap 40) and restore 100; `assumed_tokens_per_run` goes back to 400000 + 13000 | Control session | Option C was extrapolated from dev-v1's only "1-4 hours" problem, and the other 29 problems are shorter (predicted by difficulty distribution, 30 × 1 is about 11-141 CNY); the cap of 100 already limits a single problem to about 11-16 CNY; 40 would truncate hard problems | `scripts/context-replay.py --predict`; this section's consistency check | Author 2026-11-28 (this session, "agree to withdraw") |
| The traces of 13579 and the three smoke runs are checked in as fixed test cases under `eval/traces/` (deviating from "run artifacts do not go into git") | Control session | Let cost diagnosis and replay be re-run from git alone; neither the workspace nor the server is persistent storage | `eval/traces/README.md`, each `MANIFEST.md` (sha256); check-secrets clean | Author 2026-11-28 (this session, "agree, include the smoke runs too") |
| The two items left by the overall review (`engine-client.ts:50-51` discarding the ws error cause, `runner-launcher.ts:56-57` reading stderr after exit) are deferred until after T2 | The overall review requires fixing before merge or deferral by the author | They do not affect evaluation results | `final-review.md` | Author 2026-11-28 (this session, "defer step 5") |
| proposal S8 notes that T2's Kimi comparison is postponed (consistent with tasks.md acceptance 6) | Control session (consistency check) | Upstream requirements and tasks were inconsistent | This section's consistency check | Along with the author's 2026-11-27 "run only Qwen" |

### Acceptance 1-10 check (2026-11-28)

| # | Status | Evidence |
|---|---|---|
| 1 | Satisfied | `eval/tasksets/dev-v1.json` (30 problems, 11 repositories, version 1, sha256 e9c3137d…); size and pre-check see "dev-v1 finalization" in this document; the held-out set is postponed as prescribed |
| 2 | **Partially satisfied** | One command `python -m forgepilot_eval run …` outputs a summary (success rate mean, sample standard deviation, bootstrap interval, tokens, turns, elapsed time, failure types) and the full trace of each problem; records include the run snapshot, config_hash, task set sha, and runtime bundle VERSION. **Missing**: results actually run on dev-v1 |
| 3 | Satisfied | "T2-14 re-run": docker top sees the agent's commands, and host sampling 76 times shows no corresponding process; curl to the external network and the host fails inside the container; each problem has its own container and repository copy |
| 4 | Satisfied | Configuration `danger_patterns` (D8); `policy.py` and tests; the evaluation framework makes interception decisions through the callback |
| 5 | **Partially satisfied** | Every run first prints the estimated spend; the summary records `cost.actual_yuan`; smoke runs and the first problem match the manual calculation. **Missing**: reconciliation of the baseline's actual spend against the Bailian bill |
| 6 | **Not satisfied** | The baseline report has not been written: both starts of the Qwen baseline on dev-v1 were aborted (see "Baseline first start 403" and "Baseline second start and option C") |
| 7 | Satisfied | `engine_client.py` goes only through the stdio bridge protocol; the runtime bundle is mounted read-only into the task container at `/fp` |
| 8 | Satisfied | Each run does `truncate_history` + `verify_truncated` (including the gold-standard blob probe); the truncation checks of all 30 dev-v1 images pass |
| 9 | Satisfied | `smoke-x86-2026-11-27` (Hong Kong x86, amd64 grading, the same command); 3 Mac smoke runs |
| 10 | Satisfied | `eval/configs/qwen3.6.yaml`; ADR 017 |

### Wrap-up consistency check (workflow 4.6, 2026-11-28)

| Layer | Check item | Result |
|---|---|---|
| Requirement → task | proposal S8 "T2 does the Kimi comparison" vs. tasks.md acceptance 6 (Kimi postponed) | Inconsistent; the postponement has been noted in S8 |
| Design → implementation | design 3.11 adds two sentences (model service errors count as infra_error; 401/403 abort the whole evaluation) | Consistent: `run_task.py` classification and `ProviderAccessError`, with tests (9907ab6) |
| Design → implementation | Images are pinned per platform source with locked digests | Consistent: dev-v1 records only x86 `name@digest` |
| Design → actual | Remote running (`.env` 600, tmux, rsync pull-back) | Consistent; code used git bundle instead of clone (not pushed, recorded in the deviation table) |
| Plan → implementation | "Run artifacts do not go into git" | Exception: `eval/traces/` fixed test cases, deviation recorded |
| Plan → implementation | D7 tool cap, `assumed_tokens_per_run` | Consistent: configuration and tests restored to 100 and 400000 + 13000 |
| Task → verification | Acceptance 2, 5, 6 | Pending baseline; whether to run 1 time or 2 times (D5 says 2 times) awaits the author's decision |
| Contracts | `engine.md` and `agent-events.md` unchanged since T2-4 | Consistent (the fixes before the baseline touched only the evaluation framework's Python code) |

### Appendix: execution ledger archive (2026-11-28)

The execution ledger (`.superpowers/`, not in git) will be deleted after wrap-up, so per workflow 3.4 the rulings, rework rounds, and deferred minors are archived verbatim. The overall review's triage of these minors is in the conclusion of `final-review.md`: except for the two deferred TS issues, the rest may be kept; among them three were fixed afterward (proxy following redirects, missing duplicate sequence number for excluded, proxy container name collision on resumption).

**Rulings**

- Ruling: T2-12 actually depends on T2-11 (task set probe_blobs) - executing in table order already comes after 11, so the plan text is not changed - if wrong, the dependency table merely omits one item, with no execution impact.
- Ruling: do not delete the run3 assertions `input+cacheRead+output===totalTokens, reasoning≤output` - the author's second-round comment (3) explicitly required proving with T1's third recording that reasoning tokens are already included in output; what it tests is pi/Bailian's counting basis rather than the converter's logic, which is exactly its purpose; add one line of comment explaining - if wrong, the cost is only one extra assertion that does not cover the converter.
- Ruling: Minor 1 (the "exit before listening" case passes even when the bridge does not exist) is promoted to Important and goes into rework per the review criterion "the test asserts nothing" - the criterion is explicit - if wrong, only two more assertion lines.
- Ruling: Minor 2 (stdin EOF while running → cancel, tool not executed) goes into rework - the brief requires a test that "exits with the runner's exit code after stdin EOF"; existing coverage only touches it incidentally when idle, and this is the semantics that the Python side's deadline stop relies on - if wrong, only one more test.
- Ruling: Minor 3 (finish called twice on the newline path, exit code depending on callback order) goes into rework - an implicit race affects exit code correctness - if wrong, only adding a flag to execute once.
- Ruling: `rm -rf "/"` must be blocked - D8 (b9983f8) body already lists it as an example where quoted content still takes part in matching, so the implementation falls short of the specification - if wrong, only the rule in the test allows one more pair of quotes. The implementer was resumed to change the rm rule.
- Ruling: Nice 1 (delete the meta-test every_d8_rule_has_a_hit_and_a_miss) and Nice 4 (delete the duplicate returncode assertion) are not done - both directly serve the author's hard requirements (two-direction tests, checking returncode on every path) - if wrong, only a few more lines of tests. Nice 2/3/5 are not done - small benefit, and Nice 5 shortening the grace period may introduce timing jitter - if wrong, tests are only about 4 seconds slower. Nice 6 (shortcut comment) goes into rework.
- Ruling: Minor-1 (missing callId/confirmId throws KeyError), Minor-2 (no test on the exception path), and Minor-3 (calls==2 timing dependence) go into rework along with Important-1 - 1 is consistent with the brief's protocol error handling, 2 is the author's "any path" requirement, and 3 removes implicit jitter - if wrong, only a few more lines.
- Ruling: among ponytail suggestions, T7's 32 MiB cap is kept (an input limit at a trust boundary), T8's image_digest is not changed to {{.Id}} (resumption checks must be comparable across machines), T9's update-ref layer is kept and fixed per --no-deref, and the ORIG_HEAD/FETCH_HEAD deletion lines are kept with tests added - all are security/correctness matters - if wrong, only a few more lines of code. Adopted: delete T6's duplicate ro test, and T8's unused stop()/ready_timeout_s/duplicate tests/copy-style assertions.
- Ruling: ponytail Nice 2 (delete git apply --check --reverse) is not done - the reviewer confirmed it is consistent with official swebench 5.0.2 - if wrong, only 4 more lines. Nice 1 and 3 adopted. Minor: SDK client closing, utf-8, and exception path cleanup tests adopted; CLI/SDK daemon inconsistency and swebench marker skip logic deferred.
- Ruling: urllib3.exceptions.HTTPError is classified as infra_error (not widened to OSError) - the plan already says "docker/container's own errors are classified as infra_error", and when exec_run_with_timeout reads the raw stream, a daemon reset throws an unwrapped urllib3 exception, which is an implementation omission (workflow 3.3 allows fixing on one's own) - if wrong, only one more exception type. Rework round 2 (resume).
- Ruling: Task 13's non-amd64 check is placed after the D10 exclusion, and an infra_error with empty arch does not take part - a clarification consistent with the author's rule - if wrong, only one test case in Task 13. Appended to the plan.
- Ruling: I1, M2, M3, M5, M6 go into rework - specification correct, implementation wrong or security hardening (workflow 3.3) - if wrong, only a few more lines. M4 is handled together with ponytail Should 1 (delete dead code and Epoch-dependent tests). M7 and M8 are appended by the control session to the implementation notes. ponytail Should 2, Nice 3, 5 adopted, Nice 4 not done.
- Ruling: M1 goes into rework (compat/pi become required) - the same principle as D7's "write it explicitly, do not rely on defaults", preventing the thinking level from silently failing - if wrong, only two more required configuration keys. ponytail Should 1, 2, Nice 3 (measure first), 4 adopted; Nice 5 not done.
- Ruling: the round 2 re-review is replaced by the control session checking the diff directly instead of dispatching a reviewer - the change is only one line of condition and a comment, verbatim consistent with the author's decision, and the test cases cover both aborted and error - if wrong, only one independent re-review is missed, and the T2 overall review (Task 17) will still cover it.
- Ruling: ponytail Should 1 (delete special handling of cleanup failure) is not done - it conflicts with the author's Task 13 step 7 "on an original exception the cleanup error is only appended and does not overwrite" - if wrong, only 10 more lines. Nice 4 (remove the median) is not done - the plan text requires mean and median. Nice 6 (pre-check with no local-platform image) is kept - otherwise the error only appears at grading after the agent has run, wasting model spend. Should 3 (3 duplicate tests) and Nice 5 (RUN_NAME regex) adopted.
- Ruling: also scan the output directory (check-secrets) on abnormal exit goes into rework - security, Global Constraints "scan after every real run" - if wrong, only one more scan. Resource warnings are located with -rw and eliminated (test output should be clean). PYTHONPATH=eval only changes the plan and the T2-14 command text.
- Ruling: ponytail #1 (delete the path guard before rmtree) is not adopted - safety guards on deletion operations are not cut - if wrong, only 2 more lines.
- Ruling: ponytail #11 withdrawn - restore the three summary.md assertions, and keep the full run.json comparison - both are behaviors required by the brief, and saving 2 lines is not worth losing coverage - if wrong, only 2 more lines of tests.
- Ruling: extend the proxy liveness check to before each retry and before writing done.json (abort and do not write done.json if the proxy is gone) - the purpose of I1 is to prevent an unrecoverable resumption after a midway crash, and the brief only saying "before starting" was my omission - if wrong, only a few more docker inspect calls.
- Ruling: a stream disconnected midway or a request timeout is still recorded as run_failed - design 3.11 lists only 5xx/502/cannot connect - if wrong, a small number of runs stay in the denominator and the success rate is slightly low, and the report notes it.

**Rework rounds**

- T2-0: fix round 1/5 (5 addressed, 0 open; commits 16cd8d6..5299cb2). The re-review ruled that the 0.7 table has 20 items and 16 passed (the implementer was right, the earlier reviewer miscounted).
- Task 2: fix round 1/5 (2 addressed, 1 open - Unicode whitespace is still a literal character, and the report wrongly claimed it was escaped; commits 403b595..78e6af3). The control session verified it with python ascii() and confirmed it.
- Task 2: fix round 2/5 (1 addressed, 0 open - Unicode escapes; commits 78e6af3..eafcea9). The re-review (haiku) got True when running the regex as is because the character range was widened when it copied it; checked by code point it is empty; the control session running it as is got False.
- Task 3: fix round 1/5 (4 addressed, 0 open - mapping table, single source of StopReasonSchema, test deduplication; commits 9a0c26e..aefecb1). The control session re-verified that pnpm build + unit pass.
- Task 4: fix round 1/5 (6 addressed, 0 open - 137 range, exact assertion for exit before listening, EOF while running, finish once, delete ineffective assertions, merge tests; commits eebbc26..4511531).
- Task 5: fix round 1/5 (5 addressed, 0 open - not exiting after EOF recorded as failure, missing callId/confirmId treated as a protocol error, decide exception test, calls>=2, shortcut comment; commits c24da09..efd5f33). The control session re-ran 81 passed, no leftover processes, pip freeze consistent with requirements.
- T2-6~9 fix round 1/5 (11 addressed, 0 open; commits 2e13ea3..10f7012). Re-review (opus): no new Critical/Important; the new interfaces affect only wording; the default time limit 600→60 seconds is a behavior change and needs author confirmation (cleanup_run batch deletion under high load may throw DockerError and skip network deletion); Task 13 step 7 calls cleanup_run only on Ctrl-C/exceptions, so a normal exit leaves the proxy container and network behind - a gap in the plan, needing author confirmation; the correction has been appended to the plan's Task 8 checkmark record.
- T2-6~9 fix round 2/5 (1 addressed, 0 open - cleanup_run 300 seconds and still deleting the network when container deletion fails; commits 6ed4bdc..68ffd89). Re-review (sonnet): no new Critical/Important.
- T2-10 fix round 1/5 (6 addressed, 0 open; commits febcecb..8e64bd6). Re-review (sonnet): no new Critical/Important.
- T2-10 fix round 2/5 (1 addressed, 0 open - urllib3 HTTPError classified as infra_error; commits 8e64bd6..f71ff3b). Re-review (sonnet): no new problems.
- T2-11 fix round 1/5 (10 addressed, 0 open; commits ea0717b..5414a5e). Re-review (opus): no new Critical/Important; the workflow SHA was checked with git ls-remote and matches the tag; deleting _ensure_image does not affect behavior (docker run pulls automatically, and failures are retried as infra).
- T2-12 fix round 1/5 (6 addressed, 0 open; commits e98d2c1..a404d76). Re-review (sonnet): no new Critical/Important; suggested that aborted counts as unknown usage (possibly partially billed) - awaiting the author; recording infra_error when taking the patch fails in the none state is reasonable, and half a sentence is to be added to the deviation table.
- T2-12 fix round 2/5 (1 addressed, 0 open; commits f58f06d..45b985a).
- T2-13 fix round 1/5 (6 addressed, 0 open; commits 3a3570a..2ef360f). Re-review (sonnet): no new problems. The runtime bundle has been rebuilt (2ef360f, with the fp-env fix). The control session is running the full suite with -rw as evidence; T2-14 quote: 3.02 CNY per run (uncalibrated assumption of 1.5 million input + 30 thousand output), worst case with retries about 9.07 CNY.
- Task 14b: fix round 1/5 (4 addressed, 1 open - after ponytail #11 removed the summary.md assertions, "add these three items to summary.md" has no test case; commits 2f7ac67..c712a3c)
- Task 14b: fix round 2/5 (1 addressed, 0 open; commits c712a3c..2561fef), re-review clean. The control session's full run was 209 passed (6m38s) with no warnings, and no `fp-run` leftovers.
- Task 14b: fix round 3/5 (2 addressed, 0 open - cleanup_run before resumption, excluded carries repeat; commits 08c6412..b5d8c89), re-review clean.

**Deferred minors**

- Task 0: minor (deferred): the other model filter expression in Appendix A is not attached, and the cache wording in 0.6 is somewhat inferential.
- Task 0: minor (deferred): the wording of the appendix note is awkward ("no conclusion reads anything beyond responseRaw"); the statement in 0.9 that "reasoning is included in output" is slightly stronger than the evidence in 0.6 (T1's recording totalTokens=input+output also supports it).
- Task 1: minor (deferred): the comment at pi-engine.ts:133-134, "not opened successfully", is inaccurate (when cancelled right after a successful open, the fd stays until the process exits, with no incorrect behavior).
- Task 1: minor (deferred): tests/helpers/fifo.ts:31-43 and t1-real-run.test.ts:681-684 leak an fd on the failure path (affecting only tests that have already failed).
- Task 1: minor (deferred): writerOpened has a default 8 s timeout, and a cold start under heavy load may occasionally time out; it can be relaxed to about 20 s.
- Task 1: minor (deferred): the contract wording correction is merged with fix commit 4c0ba73 (wording only change), noted in the implementation notes.
- Task 1: minor (deferred): there is no dedicated test for "a cancellation received after a successful open and before session creation" (it goes through the existing §2.3 logic).
- Task 2: minor (deferred): each test case repeats realpathSync + dynamic import, which could be lifted outside describe.
- Task 2: minor (deferred): the packages/engine-runner/node_modules path is hard-coded (it goes red on failure, just a maintenance note).
- Task 2: minor (deferred): the Unicode whitespace test case is written as literal characters; suggest changing to escapes such as   to prevent editors/formatters from silently replacing them and invalidating the test case.
- Task 2: minor (deferred): add a sentence to the test comment on why it is compared against resolveToCwd rather than resolveReadPath; the @, Unicode whitespace, and file:// branches have no mutation evidence of their own.
- Task 2: minor (deferred): ordinary whitespace "a b.py" is covered by "my file.py"; the three Unicode test cases are merged into a multi-string case, so on failure it is impossible to tell which kind of whitespace failed.
- Task 3: minor (deferred): agent-events.md:60 "any stopReason" should be one of five values, with unknown values discarded.
- Task 3: minor (deferred): in engine.md:77, besides force-kill, the case where this event is absent also includes a late aborted arriving after the cleanup timeout.
- Task 3: minor (deferred): "discard other progress events during the cleanup phase" has no test locking it in (suggest the slow-stream cancel test assert exactly 1 text.delta).
- Task 3: minor (deferred): the assertion order at pi-engine.test.ts:244-245 is reversed (the error message is not intuitive).
- Task 4: minor (deferred): exit code 2 is ambiguous (runner argument error, bridge usage error, and a frame containing a newline all give 2).
- Task 4: minor (deferred): on exit only stdout is waited for and not stderr, so stderr could theoretically be truncated on macOS.
- Task 4: minor (deferred): readline treats a bare \r as a line end, so a non-JSON line containing a bare CR is split into frames (valid JSON is unaffected).
- Task 4: minor (deferred): the contract's "terminate the runner and exit with 2" is actually disconnection; could add "the bridge does not forward signals, and bridge exit is equivalent to disconnection".
- Task 4: minor (deferred): the readyState guard before ws.send can be deleted (from memory, ws behavior not verified).
- Task 4: minor (deferred): the indexOf("--runner") in argument parsing is redundant.
- Task 4: minor (deferred): the exit-before-listening branch uses a never-resolving Promise and `as never` to get around the types; quit could return never.
- Task 4: minor (deferred): the err returned by launch is used by nobody.
- Task 4: minor (deferred): the contract section contains implementation details (spawnRunner, no Origin, non-real-time stream), and the change log repeats the exit code convention.
- Task 4: minor (deferred): the 137 test depends on pgrep (it fails on node:24-slim without procps), which can be stated in a test comment.
- Task 5: minor (deferred): after the bridge is SIGKILLed, the runner grandchild process may linger for at most about 10 seconds (test_engine_client.py:534-543, relying on idle-timeout exit).
- Task 5: minor (deferred): the baseUrl printed by fake-openai-cli --host 0.0.0.0 is unusable from containers (handled in Task 8).
- Task 6: minor (deferred): the tamper test changes only node; the conda failure exit 3 has no test; pnpm build is silent; the interface list lacks bin/fp-env; "not executed" appears only in the checkmark record.
- Task 7: minor (deferred): upstream cross-origin redirects are followed (suggest fetch use redirect: "manual").
- Task 8: minor (deferred): the "default network cannot reach the proxy" test lacks an in-test positive control; the last call of the readiness wait may just have different error text.
- Task 8: minor (deferred): network rm is still check=False, so when the network cannot be deleted because a container was not deleted, no separate error is reported (the plan did not require it).
- Task 10: minor (deferred): the CLI and SDK may connect to different Docker daemons; the swebench marker has no skip logic.
- Task 10: minor (deferred): after a timeout, client.close() makes the reader thread raise an error (swallowed within the thread, no side effect); passing out_dir as str raises AttributeError (Task 12 passes Path).
- Task 11: minor (deferred): test_taskset.py has an extra blank line; when git itself errors, raising RuntimeError aborts build_taskset (pre-existing before the fix).
- Task 14b: minor (deferred): the bootstrap percentile indices are asymmetric (250/9749), inconsistent with what the report says
- Task 14b: minor (deferred): excluded entries have no repeat number, so with multiple repetitions the rep directory cannot be located
- Task 14b: minor (deferred): done.json is not written atomically
- Task 14b: minor (deferred): on resumption, estimate counts only the remainder while actual counts everything, and showing them side by side is easily misread
- Task 14b: minor (deferred): after a force kill, resumption cannot start because the fp-proxy-<run> name collides (it needs cleanup by label first)
- Task 14b: minor (deferred): run.json does not cover changes to the evaluation framework's Python code
- Task 14b: minor (deferred): test_report.py:365-367 with key=None (missing run.json) asserts stderr contains "config_hash", which is semantically unclear
- Task 14b: minor (deferred): on resumption cleanup_run is outside the try, so docker errors are thrown directly

- Correction (appended): during the wrap-up check (when drafting the stage learning summary), two record omissions were found - plan Task 14 Step 4 had been committed (b60f0cf, fcf03d3) but not checked off, and has now been checked off; the smoke-v1 x86 gold-standard pre-check required by Task 15 Step 2 was not run separately (the x86 smoke run only proves the command works), and has been corrected in the plan, recorded as an omission and not made up.
- Verification record (appended): at wrap-up machine acceptance `pnpm test` 551 passed, typecheck/build exit 0, check:pi passed; on the first run of the full `pytest eval/tests -q -rw` 1 failed (`docker run` starting the fake-model container at `test_run_task.py:202` failed), when another group of Docker-based tests was running at the same time (a `t12-…` container under the `fp-run` label was "Up 2 seconds"); re-running alone gave 244 passed with no leftovers. Conclusion: caused by contention between two groups of Docker tests running concurrently, not a code problem.

| Deviation | Proposer | Reason | Evidence | Confirmer |
|---|---|---|---|---|
| Step 7 "walkthrough self-test" of the T2 wrap-up gate is waived this time (workflow 3.4) | Author | Author's decision | This session | Author 2026-11-28 (this session, "waive it this time") |
| T2 is not yet marked `[x]`: acceptance 6 is not satisfied, 2 and 5 are partially satisfied; push the branch first | Author | The author chose to push directly, without making an exception or splitting for acceptance 6 | This session | Author 2026-11-28 (this session, "push directly") |
