# T1 Plan Review Comments (2026-11-09)

> Reviewed document: `docs/plans/2026-11-09-T1-pi-integration.md` (version at commit db560a2)
> Reviewer: Codex (read-only review, no files changed)
> Author's decision: **Approve all 11 "plan changes needed" items**; the two "spec issues" have been fixed (commit d685d92). Additional notes: the API key is already in `DASHSCOPE_API_KEY` in the `.env` at the project root; Ollama is installed, so a phased-start approach is not needed, and Task 0 runs as "stop if anything does not hold".

## 1. Plan Changes Needed (by severity)

1. **High: The full chain by which the caller reads `AGENTS.md` from a local git base ref is missing.** (Plan Task 7; T1 acceptance 7, 10; ADR 008)
   Task 7 only verifies that manually supplied contextFiles are injected. Even if the caller wrongly reads the task branch's working tree, these tests could still pass, so they do not cover acceptance 10's requirement that "the caller reads from a local git ref".
   Suggestion: add a sub-task for caller-side reading, specifying the inputs (repository, base ref, file path) and the handling of missing files; the test should first fetch the rules from the specified base ref, then modify the file in the task branch, proving that the runner still receives the base version. The runner continues to receive content only and is not responsible for reading git.

2. **High: The plan itself allows bypassing the start-of-work environment gate.** (Plan environment table; workflow 3.7.4)
   The plan reports that Ollama and the API key are missing, yet states that Tasks 1-8 can be done first; the workflow requires reporting when the environment is unavailable and letting the author decide. Task 0 also says "stop if any item does not hold", which is inconsistent with that.
   Suggestion: distinguish "a small model doing a task wrongly does not block" from "the local inference environment is not ready"; the latter cannot be exempted from actual runs. (The author has decided: the environment is now complete, no phasing.)

3. **High: The dependency order and interface of the confirmation flow do not line up.** (Plan Task 6, Task 8 client interface; T1 acceptance 1)
   Task 6 specifies that confirmation is handled by the runner, yet requires the confirmation round-trip test to pass before the runner is created in Task 8; its input is only EngineHooks that return allow/block, with no standalone confirmation coordination interface. The protocol requires `confirm_response.by`, but the client interface has no source for the identity; the client's interception callback also cannot return the rejection reasons the protocol supports.
   Suggestion: first split out an independently testable interception-and-confirmation coordination module, then wire in the extension, and finally the WebSocket; or move the confirmation round-trip test to Task 8. Fill in the conventions for the confirmer, rejection reason, confirmation timeout, and late replies.

4. **High: Termination, cancellation, and error semantics are not enough to form a single behavioral contract.** (Plan Task 2, 5, 8; T1 acceptance 1, 5)
   The converter produces `run.settled`, and the engine separately produces failure and cancellation events, but it is not specified who guarantees the three are mutually exclusive and emitted only once, nor how sequence numbers are assigned uniformly. The cancellation test only has a slow text stream and does not cover waiting for an interception decision, waiting for confirmation, or tool execution in progress. `waitForEnd()` does not specify how to end on receiving `not_implemented` or on a dropped connection; the test requires "the runner reports disposed", but the protocol has no corresponding field.
   Suggestion: add state and termination rules, the sole assigner of event sequence numbers, how pending requests are cleaned up on cancellation, and how client errors propagate; clarify whether a next start is accepted after a task ends, when the process exits after a disconnect, and give cleanup an explicit observable test method.

5. **High: The verification scope for resource isolation is smaller than the spec requires.** (Plan Task 0 Step 1, Task 7; design 3.15.3; ADR 008)
   The tests verify extensions and `APPEND_SYSTEM.md`, but `.pi/settings.json` has only a file and no behavioral assertion; skills have only an `.agents/skills` sample with no corresponding assertion, and no `.pi/skills` sample. The discovery scope includes parent directories, and "the temp directory is empty" alone is not enough to prove automatic discovery is off.
   Suggestion: at the start of work, verify that parent directories, the user directory, and resource paths referenced by configuration are explicitly included; add observable negative checks for configuration and skills. Treat "load only platform-injected resources" as the behavior that must be proven, with the concrete SDK approach determined by the verification results.

6. **Medium: Model verification has gaps, and the local model has no step that actually produces a model name.** (Plan Task 0 Step 4, Task 9 Step 4; T1 acceptance 3; ADR 015)
   Task 0 does not schedule a real probe of "tool calls work normally when invoked through pi"; Task 9 references "the small model determined in Task 0", but Task 0 only lists two primary-model candidates. Looking up public information, pricing, and licenses does not need to wait for the key.
   Suggestion: separate public-information verification from credential probing; explicitly produce this round's API candidate, platform, and pinned version, as well as the local small model's name, quantization, version or digest; use a minimal pi SDK probe to prove the tool-call round trip works and record the evidence. The full wiring comparison of the other candidate is still left to T2.

7. **Medium: The execution environment checklist is incomplete, and the scaffolding step cannot run in the expected order.** (Plan environment table, Task 1, Task 10; workflow 2.5, 3.7.4)
   Without a workspace scaffold, Task 1 still requires running vitest first and expecting a failure because the function does not exist. The protocol package uses zod, but the dependency is scheduled only for the runner. The plan creates a build script, but closing does not run a build or type check.
   Suggestion: first establish a minimal test environment, then do red-green testing; specify inter-package dependencies, each package's dependencies, and the build entry point. Add to the environment checks: Git, bash, dependency download and documentation access, local ports and subprocess capability needed by tests, and whether the referenced execution skills are available; for Ollama, check the service and the actual model; for the API, check credential injection and callability.

8. **Medium: The evidence chain for real recording and the five-question judgment is incomplete.** (Plan Task 2 Step 1, Task 9; T1 acceptance 2, 4; design principle 5)
   Hand-written samples cannot serve as evidence of "recorded events"; EngineClient receives only converted events, yet the script promises to save raw pi events, with no collection channel. The five questions do not specify the answer format or how missed or extra reports are scored; checking that there is a call on the line holding the reference answer only proves the listed answer exists, not that it is complete or that same-named distractors are excluded. The script claims to be read-only but allows all tools without exception.
   Suggestion: first drive real pi with a fake model to record base samples, with real-model recordings added afterward; raw events are collected by the runner's diagnostic facility. Specify per-question scoring rules, an answer completeness check, whether the five questions use independent sessions, and enforce the read-only tool scope on the caller side.

9. **Medium: Some sub-tasks are clearly too large.** (Plan Task 0, 8, 9; workflow 2.5)
   Suggestion: split by independently verifiable outputs: start-of-work capability verification / model verification; runner / client / cross-process exception verification; question bank and scoring / API run / local run and recording. Give each item an estimated duration and explicit dependencies, and record install and download waits separately.

10. **Medium: The closing order is inconsistent with the workflow.** (Plan Task 10; workflow 3.4)
    Suggestion: arrange per the workflow: overall review and handle issues → final acceptance check → implementation note and ledger transfer → consistency check → author answers the self-test questions without looking at code → explicit author approval. Closing materials may be prepared in advance, but their validity must be confirmed after the review.

11. **Low: Some writing is too detailed, yet key behavior is still left blank.** (Plan Task 1 test code, Task 4 fake service, Task 0 document line-number references; workflow 2.4-2.5)
    Suggestion: keep interfaces, behavior, inputs/outputs, and verification commands, and delete coding details that do not affect behavior (complete test function bodies, temp-file techniques, a specified HTTP implementation, etc.). When the fake service script is exhausted it should report an explicit error rather than repeat the last text turn. External document references should use a pinned version and section/symbol, not "line 116"; add design 8.1 and the workflow entry point to Spec.

## 2. Issues in the Specs Themselves (fixed in commit d685d92)

- design 8.1's "the service layer converts engine events" was outdated wording and has been changed to conversion by the engine adapter (runner).
- T1's five-question run is used only for acceptance and does not count as a formal evaluation; workflow 3.4 item 3 applies from T2 onward.

## 3. Acceptance Coverage Check (at review time)

| T1 acceptance | Corresponding sub-tasks | Review result |
|---|---|---|
| 1 Unified interface, interception, confirmation, end-of-run determination | 0, 3, 5, 6, 8 | Covered, but confirmation dependencies, termination, and error semantics are incomplete |
| 2 Event conversion and recording tests | 2, 9 | Covered; early hand-written samples do not count as recordings |
| 3 API / local model and start-of-work verification | 0, 5, 9 | Missing tool-call probe and local model name output |
| 4 Five-question verification | 9 | Covered; scoring and answer completeness need to be specified |
| 5 Cancellation and cleanup | 8 | Covered; scenarios such as waiting for confirmation and cleanup evidence are insufficient |
| 6 Unmodified and pinned pi dependency | 1 | Covered; closing must still check dependencies and code |
| 7 Base-branch rules, automatic discovery off | 7 | Missing the chain of the caller reading the base ref |
| 8 Disable repository `.pi/` resources | 0, 7 | Configuration and skill verification insufficient |
| 9 MCP configuration verification | 0 | Scheduled |
| 10 Caller reads and passes multi-repository rules | 3, 7 | Passing is scheduled; local git reading is not |
