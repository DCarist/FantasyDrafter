---
name: implementation-review
description: >-
  Use when reviewing and accepting a nontrivial FantasyDrafter implementation
  against its specification, before declaring completion or handing off for commit.
  Covers correctness, fixture validity, actual-surface proof, and findings closure.
---

# Implementation Review

## Purpose and boundaries

Prove that the integrated implementation satisfies the requested contract. A worker handoff, plausible diff, or passing test suite alone is not acceptance.

Repository instructions remain authoritative. Reuse `feature-testing` for permanent test standards, `code-quality` for fixed commands and pass criteria, and `git-commit-workflow` for authorized staging/commit mechanics. Do not create a second command matrix or test harness here.

## 1. Review implementation against the specification

Review the actual integrated changes as a consumer and maintainer. Account for every named requirement and caller; distinguish intentionally unchanged behavior from an omission.

Check the rules relevant to the task:

- **Precedence and order:** ownership/fallback source selection, stable ties, emission order, first qualifying match, and direct-call edge limits.
- **Identity:** canonical keys, normalized collisions, duplicate-name ambiguity, punctuation/suffix handling, and cross-platform boundaries.
- **Async/cache lifecycle:** request/view/modal ownership, separate cache generations, stale success/failure, pending transitions, and invalidation during inflight work.
- **API cutover:** all static/dynamic/HTTP/CLI consumers migrated; no ignored arguments, redundant wrappers, unused flexibility, or obsolete aliases. For dead-state/alias removal, check remaining definitions, assignments, dynamic consumers, and affected tests across the entire relevant path, not only the plan's old line window. Remove obsolete internal-state assertions; retain or replace their meaningful consumer outcome coverage without restoring dead state solely to keep tests passing.
- **Work and maintainability:** bounded selection really retains bounded candidates, expensive preparation is outside repeated loops, no redundant copying or broadened architecture solely for delegation.
- **Stylesheet dependencies and cascade:** classify selectors by actual consumers, not contiguous file ranges. Navigation, shared badges/tokens, and direct draft modals may depend on apparently manager-only rules. Check specificity, source order, inheritance, and duplicated generic rules when a lazy stylesheet is appended; shared styles must remain correct both before and after loading.
- **Scope:** no unrelated roadmap work, production-data writes, suppressed failures, or lost meaningful coverage.

Do not require a separate reviewer agent for every task or blindly re-audit each applied edit. The integration owner reviews the changes and re-reviews concrete revisions; additional reviewers are optional under the existing delegation rules.

## 2. Review the fixtures, not just their assertions

A deterministic assertion must actually reach the boundary it claims to protect. Check:

- Database fixtures satisfy required columns and schema rules.
- Claimed owned/available players, selected teams, empty slots, format inputs, and first-match candidates are still present at the moment exercised.
- Setup actually creates the intended tie/rank/injury/bye condition; fallback chains can ignore zero-valued inputs.
- Deferred cases reach the real continuation rather than a cache hit or copied test-side algorithm.
- All relevant clocks are controlled: Python/JS time and SQL retention/cadence, not just a feed timestamp. If a fixture intentionally uses a fixed future date outside retention, document that bounded technique rather than claiming SQLite time was frozen.
- Embedded JS/Python strings contain the intended whitespace/regex escapes.
- Consumer outcomes are exact; source strings, wording, incidental defaults, and internal work counters are not permanent behavioral tests.
- Each claimed regression has a fixture witness: identify the setup values that reach the boundary and a plausible incorrect implementation the assertion would reject. Verify target-control selection, same-prefix resource isolation, real transport/executable behavior, exact payload keys, and actual loader/persistence/invalidation paths where relevant. A copied index, diagnostic label, source-existence check, or unrelated disabled element is not proof of the consumer boundary.

If a scenario is invalid, repair the fixture or its documented consumer expectation. Never change production behavior simply to satisfy a mistaken fixture. A reported failure is evidence; fix the cause before rerunning, rather than rerunning to confirm it. Distinguish a source-proven expected assertion mismatch from an executed test failure. Label checks not run, and include the concrete file/symbol, violated contract, consumer consequence, and correction when returning a finding.

## 3. Obtain runtime evidence

Exercise the actual changed path with isolated data and controlled transports:

- **Backend:** invoke real production functions/HTTP handlers and inspect returned state plus persistence. A fixture-backed script is acceptable when no changed UI is involved.
- **Web UI:** use a real browser and actual surface; preserve visual and interaction evidence. VM/unit tests are not visual proof.
- **CLI/TUI:** launch the real program and observe output/interactions.
- **Bug:** demonstrate the original defect and the corrected behavior; keep a meaningful regression where practical.
- **Refactor/optimization:** compare complete outputs on fixed fixtures, with explicit edge/boundary scenarios. Differential digests supplement, not replace, exact consumer assertions.
- **Performance:** preserve the workload and measurement method before/after, separate preparation from per-item work, and state environmental limitations. Operation counters and timing probes stay temporary. Do not turn local medians into production guarantees or wall-clock test thresholds.

For stylesheet extraction or lazy loading, compare screenshots and relevant computed styles before and after first load on both shared and manager surfaces. Use controlled stylesheet transport to exercise pending hidden surfaces, abandoned view/modal entries, load failure with visible feedback, retry, and repeated entry without duplicate links. Verify relative asset paths over HTTP and local-file loading when supported; otherwise state the unexercised surface explicitly. Follow `feature-testing` for event-driven barriers and renderable fixtures; stylesheet source text or exact rule counts are not behavioral proof.

Do not hit live providers or mutate production data merely to demonstrate correctness/concurrency. State any unavailable surface and the exact fixture-backed evidence that was exercised; do not fabricate coverage.

## 4. Close findings and run quality gates

Record findings and their disposition in the existing specification or a review record under `plans/`. A separate report is optional; do not duplicate the same evidence across multiple planning documents.

Integrate corrections while respecting file ownership. After any later source/test change, rerun affected domain checks and the consolidated gate from `code-quality`. Final passing verification must cover the final tree. `npm run check` already includes the full test runner; do not routinely run a second identical full suite just for ceremony.

After smoke proof, update relevant existing behavior/API documentation and remove temporary probes, replacement blocks, and fixtures. Do not add an unrelated changelog. All required checks must pass with exit zero; unresolved findings or unreachable prerequisites must be reported rather than labeled complete.

## 5. Acceptance and commit handoff

Completion requires:

- Every requested requirement mapped to implemented behavior and exercised evidence.
- Findings resolved, affected callers/tests/docs updated, temporary artifacts removed.
- Required final gates passing; only exercised checks and measured results reported.
- Current branch and intended file set identified; planning documents remain uncommitted.

If the user requested review before committing, present the changes/evidence and stop **without staging or committing** until authorized. Otherwise follow the applicable authorization and `git-commit-workflow`. A commit is not a replacement for acceptance evidence.

Final handoff states scope, specification path, material findings/disposition, actual smoke, passing commands/suite result, measurement limitations, and commit hash if a commit was actually created.
