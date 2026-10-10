---
name: git-commit-workflow
description: >-
  Standard procedure and style guidelines for creating clean, verified git commits
  upon completion or acceptance of a feature, bug fix, or documentation update in FantasyDrafter.
---

# Git Commit Workflow & Style Guidelines

This skill defines the standard procedure for committing code changes in **FantasyDrafter** following feature acceptance, bug fixes, or refactoring.

Before staging or committing, ensure the requested scope is accepted, review findings are resolved, and final smoke/quality evidence covers the changed surface. Use `implementation-review` under `.agents/skills/` for acceptance and `code-quality` for the fixed verification commands. If the user requested review before committing, do not stage or commit until authorized.

---

## 1. Pre-Commit Quality Checklist

Before running any git commit commands:

1. **Verify Final Quality and Tests:**
   * Run `npm run check` on the final tree; it includes all quality tools and the complete test suite.
   * A passing consolidated gate is complete-suite evidence. Do not rerun an identical `npm test` or `node test-runner.mjs` solely for commit ceremony.
   * Never commit with failing tests, lint/format errors, type diagnostics, or unresolved review findings. After a subsequent source/test correction, rerun affected checks and the full gate.

2. **Inspect Working Tree & Git Status:**
   * Run `git status` to inspect all staged, unstaged, and untracked files.
   * Verify that temporary downloads, local CSV snapshots in `data/`, scratch scripts, and editor files are properly ignored.
   * Retain the current branch unless a branch change was requested.
   * Keep unrelated user changes unstaged; include user-authored updates only when they are part of the authorized commit scope.

3. **Stage Intentional Files Explicitly:**
   * Prefer staging explicit files over blind `git add .`:
     ```powershell
     git add draft-board.html draft-logic.js tests/my-feature.test.mjs
     ```

4. **Never Commit Plan Documents:**
   * Plan documents, design proposals, research notes, and roadmaps must live strictly in the `plans/` directory (which is gitignored).
   * Verify that no files in `plans/` or root plan documents (e.g. `plans/*.md`, `*PLAN*.md`, `*_REVIEW*.md`) are staged or committed.

---

## 2. Commit Message Guidelines & Style

FantasyDrafter uses concise, descriptive commit messages matching standard conventional types:

### A. Format & Types:
* `feat: <description>` — New features, UI panels, draft calculations, or ranking tools.
  * *Example:* `feat: add permanent left roster panel and live on-clock team inspector`
  * *Example:* `feat: enhance unlisted picks with position selector, custom name, and team roster tracking`
  * *Example:* `feat: add automated rankings updater script and live consensus sync`
* `fix: <description>` — Bug fixes, layout corrections, calculation repairs.
  * *Example:* `fix: restore opening script tag in draft-board.html`
  * *Example:* `fix: correct 3RR pick calculation for round 3 reversal boundary`
* `docs: <description>` — Documentation updates, review files, walk-throughs.
  * *Example:* `docs: update PROJECT_REVIEW.md with full feature set, test metrics, and architecture`
* `chore: <description>` — Test runner setup, dependency sync, workspace configuration.
  * *Example:* `chore: sync test suite and workspace files`
  * *Example:* `chore: clean working tree and sync test configurations`
* `perf: <description>` — Behavior-preserving performance improvements.
  * *Example:* `perf: prepare manager waiver context and news matchers`

### B. Message Rules:
* **Concise & Specific:** State clearly what changed and why (e.g. mention specific components, models, or views).
* **Multi-item Commits:** Separate multiple related updates with commas or short sentences.
* **Imperative / Active Mood:** e.g., `feat: add ...`, `fix: correct ...`, `docs: update ...`.

---

## 3. Step-by-Step Execution Workflow

When committing after user acceptance:

```powershell
# Step 1: Run the final consolidated gate (includes the full test suite)
npm run check

# Step 2: Check status and untracked files
git status

# Step 3: Stage intended files
git add <files>

# Step 4: Create commit
git commit -m "<type>: <concise description of changes>"

# Step 5: Verify commit recorded cleanly
git log -1 --oneline
```

