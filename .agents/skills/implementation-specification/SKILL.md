---
name: implementation-specification
description: >-
  Use when turning an approved FantasyDrafter feature plan or code-review phase into
  an executable implementation specification, before production edits or delegation.
---

# Implementation Specification

## Purpose and boundaries

Turn a source plan into the exact contract to implement. The plan identifies what and why; the specification settles behavior, ownership, interfaces, and observable acceptance. Do not rewrite the original review record or substitute a narrower task.

Use this skill for phased remediation and substantial multi-file implementation work. Do not require a separate planning document for a trivial local change. An already executable specification can be reused after checking it against the current tree.

Repository instructions remain authoritative. This skill defines specification content, not new testing commands, agent models, or permission to implement/commit. Respect explicit planning-only and review-before-implementation requests; otherwise proceed within the requested scope without adding approval pauses.

## Inputs

- User's requested feature/phase and any implementation or commit hold.
- Exact source plan/review path and stable requirement IDs, if present.
- Current source, closest behavior suites, relevant documentation, and existing conventions.
- `feature-testing`; `code-quality` for verification planning. Their detailed rules remain in those skills.

## Procedure

1. **Bound scope.** List every requested requirement, prerequisites, intentionally unchanged behavior, and explicit non-goals. Preserve the current branch and user's unrelated working changes. Do not include adjacent roadmap phases merely because they share files. For a phased plan, classify each requested ID as work remaining, already implemented with current evidence, or blocked by a named prerequisite. An already-resolved finding still needs acceptance evidence, not a redundant rewrite. Reconcile stale anchors, counts, and assumptions with the implementation tree.
2. **Ground contracts in source.** Inspect relevant sections and callers before prescribing edits. For changed exported symbols, use available LSP references and inspect dynamic classic-script/HTTP consumers separately. Record observed behavior separately from assumptions and decisions. Record concrete request/response field names and supported import/CLI modes from actual producers and consumers. Distinguish a static work count from an observed runtime count; use the same measurement method before and after when claiming a measured change.
3. **Specify behavior, not just edits.** State payloads, ordering/ties, identity/ambiguity rules, ownership and fallback precedence, cache/session invalidation, failure behavior, and direct-call boundaries relevant to this task. Preserve existing edge behavior unless the user requested a change. For helper extraction, indexing, and API cutovers, enumerate the relevant old-behavior boundaries before dispatch: empty or missing values, first-match ordering, normalized collisions, fallback-name scope, and direct-call edge behavior. Include a concrete example for a boundary that a plausible simplification could change; do not require irrelevant edge cases or silently redesign incidental behavior.
4. **Design verification first.** Map each requirement to a real consumer scenario, exact expected result, closest suite, and actual-surface smoke. Bugs need a before-change reproduction; refactors/optimizations need fixed-fixture output parity. Capture performance baselines only when relevant; record workload, measurement method, preparation/per-item split, and limitations. Do not promise an unmeasured improvement.
5. **Set ownership.** Name exclusive files/suites per slice, shared contracts, prerequisites, and one integration owner. Apply the delegation gate from repository/session instructions. Serialize all shared-file writes; independent workers may prepare a complete temporary block under `plans/` for integration instead. Do not split production architecture merely to make delegation easier.
6. **Write the executable specification** under `plans/<feature-or-phase>-spec.md`. Reuse an existing source plan; do not create a duplicate roadmap. New planning/research/review artifacts stay under `plans/` and are never committed.
7. **Check dispatch readiness.** Every requested item must have a contract, owner, and observable acceptance. Resolve repository-answerable questions directly. Ask only about materially different product tradeoffs the user must decide. Record any unreachable prerequisite explicitly.

### Async/cache contracts, when applicable

- **Freshness versus fallback:** distinguish invalidating freshness from deleting last-good payloads. Specify which hidden snapshots remain available offline, how online entry obtains fresh data, and when persisted snapshots are replaced. Do not add a dirty flag unless something consumes it.
- **Visible read set:** account for shared selectors/status metadata as well as the displayed view's main payload. Specify one owner for post-sync reads and renders, whether view/league selection occurs at initiation or completion, and the behavior of hidden views.
- **Capture boundaries:** identify what each request/view/modal token or cache generation protects, when it is captured, and where it is rechecked before publication. An action's modal session may begin before stylesheet loading, while its data generation belongs immediately before the subsequent data fetch; unrelated awaited preparation must not make fresh data look stale.
- **Failure and transitions:** specify pending/optimistic ownership, last-good fallback, timestamp meaning, and error visibility. Failed synchronization or entry reads must not silently erase fallback data or relabel an earlier successful snapshot as fresh.

## Required specification sections

- **Scope/source:** requested IDs, branch, prerequisites, non-goals, user approval holds.
- **Current evidence:** reproductions or fixed-fixture baseline where relevant; facts versus assumptions.
- **Contracts:** consumer behavior and the edge/precedence rules that must survive implementation.
- **Ownership:** exclusive files/suites, shared-file integration strategy, interfaces and dependencies.
- **Acceptance:** requirement → exact observable outcome → permanent coverage/smoke evidence.
- **Verification/delivery:** actual-surface plan, applicable fixed quality commands, documentation updates, temporary-artifact cleanup, and commit authorization.

Use as much detail as the task requires; do not pad the document with irrelevant categories. Acceptance entries identify behavior, not source-text assertions or invocation counts.

## Handoff and exit

Supply the exact specification path to implementation workers. The parent retains scope/design/integration responsibility. Reuse `delegated-implementation` for authorized delegated work, or implement inline when delegation is not justified.

Ready means every requested item is actionable and verifiable, not that the document exists. Specification-only requests stop with the specification for review; they do not authorize production edits or a commit.
