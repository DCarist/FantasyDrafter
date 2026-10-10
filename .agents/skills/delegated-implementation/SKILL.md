---
name: delegated-implementation
description: >-
  Use when implementing an executable FantasyDrafter specification with delegated
  implementation agents, including exclusive ownership, shared-file integration,
  and concrete review/revision handoffs.
---

# Delegated Implementation

## Purpose and authority

Execute the supplied specification without losing scope, ownership, or acceptance coverage. The parent is the integration owner. Use the project implementation agent and model configuration defined by repository instructions and `.omp/agents/gemini-implementer.md`; do not duplicate or override that configuration here.

Read the executable specification, `feature-testing`, and relevant `code-quality` guidance. Repository/session delegation rules remain authoritative. Do not delegate trivial edits, top-level planning, or one slice merely to use an agent. If the delegation gate is not met, implement inline while retaining the same specification/review boundaries. A user request to parallelize uses actual task subagents, subject to the stated ownership constraints.

## Dispatch readiness

Before spawning workers, the parent must settle:

- Every requested requirement and its observable acceptance.
- Exclusive file/suite ownership and the shared-file writer sequence.
- Cross-slice interfaces, including arguments, response shape, identity/order, and invalidation semantics where relevant.
- True prerequisites, parent integration work, and each worker's non-goals.

Inspect the relevant source before deciding the decomposition. Do not outsource the decomposition itself. Do not pad the batch with mechanical cleanup jobs.

## Dispatch contract

Dispatch genuine independent slices together in one task batch using `gemini-implementer`. Each task includes:

1. Exact source-plan/specification path, assigned requirement IDs, and exclusive target files/suites.
2. Complete slice behavior and acceptance, not a reference to conversation history the worker cannot see.
3. Interfaces/prerequisites and files the worker must not edit.
4. Required handoff evidence and the prohibition on builds, tests, lint, formatting, staging, or commits mid-flight. The parent owns verification after integration.

Workers must make complete production changes and meaningful deterministic regressions, reuse existing conventions, and re-anchor source before editing. Workers must not broaden scope, silently change identity/order/fallback rules, add unused API flexibility, or invent compatibility wrappers. A genuine contract change must be surfaced to the parent before dependent work proceeds.

## Shared files

One writer at a time, including the parent. Shared suites/helpers also need exclusive ownership; project-wide formatters are writers.

Preferred strategies, in order:

1. Give the related shared-file work to one implementation owner while other slices own disjoint files.
2. Serialize actual dependent/shared-file writes with explicit ownership release.
3. When substantial independent work remains but the production file is shared, one worker can prepare a **complete executable replacement block** under `plans/` while editing its exclusively owned suite. The parent installs that block only after the production writer releases the file.

Staged blocks are temporary integration artifacts, not a new production abstraction, unimplemented scaffold, or reason to report completion. The final production path and callers must be fully integrated and exercised. Remove staging artifacts after smoke proof.

## Integration and revision loop

While workers run, the parent advances independent research, baseline preparation, or integration work outside worker-owned files. Do not poll or edit a file another worker owns.

On handoff:

- Require changed-file/API summary, requirement-to-coverage mapping, explicit ownership release, checks actually performed, and unresolved risks. Unrun checks must be reported as unrun; worker claims are not proof.
- Review the actual implementation diff, not just the handoff text. Trace every affected caller and named acceptance item.
- Give concrete revisions: file/symbol, violated contract, consumer consequence, and expected correction. Return file ownership to that worker; the parent must not edit it concurrently.
- Re-review revisions. Small, strictly mechanical integration corrections remain inline; do not delegate a new cleanup job.
- If an interface changes, revise the executable specification and migrate every caller in the same cutover. No ignored parameters, aliases, or compatibility shims unless explicitly required.

## Handoff to acceptance review

Use `implementation-review` once all slices are integrated. Workers do not commit. No phase is complete while a requested item, production integration, review finding, or required verification remains actionable.

The parent owns final smoke, quality gates, documentation, temporary-artifact cleanup, and any authorized commit. Respect a user-requested review/commit hold even when implementation and checks are complete.
