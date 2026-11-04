# Agent Guidelines & Quality Rules for FantasyDrafter

This repository enforces strict code quality and testing standards. All agents working on FantasyDrafter must follow these guidelines.

---

## 1. Zero-Defect Code Quality Standards

Prior to committing any code, **100% of relevant code quality checks and automated tests must pass**.
Never commit code with failing tests, lint errors, syntax issues, or unresolved type diagnostics.

---

## 2. Standard Tool Commands (Use Fixed Commands Only)

To prevent command-line variation and permission prompt fatigue, **always use the established npm scripts or standard runner script**. Do not invoke ad-hoc CLI variants.

### Unified Quality Runner
Runs all quality tools across all languages and executes the test suite:
- **Run all checks**: `npm run check` (or `node scripts/check-quality.mjs`)
- **Auto-fix formatting & safe lints**: `npm run check -- --fix` (or `node scripts/check-quality.mjs --fix`)
- **PowerShell equivalent**: `.\scripts\check-quality.ps1` (or `.\scripts\check-quality.ps1 -Fix`)

### Language-Specific Checks
During development, invoke the relevant tool incrementally:

#### JavaScript, HTML, & CSS (Biome)
- Check format & lint: `npm run check:biome`
- Check lint rules only: `npm run lint:biome`
- Auto-format: `npm run format:biome`

#### Python (Ruff & Ty via uv)
- Run all Python checks (Ruff + Ty): `npm run check:py`
- Ruff lint check: `npm run check:ruff`
- Ruff format check: `npm run format:ruff`
- Ruff auto-format: `npm run format:ruff:fix`
- Ty type check: `npm run check:ty`

#### Automated Tests
- Full test suite: `npm test` (or `node test-runner.mjs`)
- Extend an existing feature suite when it covers the behavior; create a new suite only for a distinct feature area. Preserve meaningful coverage when consolidating suites.

---

## 3. Mandatory Development Workflow

When implementing any feature, bug fix, or refactor:

1. **Develop incrementally**: Add deterministic, behavior-focused assertions to the relevant existing suite (or `tests/<feature>.test.mjs` for a distinct feature), following the `feature-testing` skill.
2. **Run Domain Quality Checks**:
   - If editing JS/HTML/CSS: run `npm run check:biome`.
   - If editing Python: run `npm run check:py`.
3. **Auto-Fix Formatting**: If styling or layout issues arise, run `npm run format:biome` or `npm run format:ruff:fix`.
4. **Pre-Commit Verification**: Run the consolidated check before declaring completion or committing:
   ```bash
   npm run check
   ```
   Ensure all checks report `[PASS]` with exit code `0`.

---

## 4. Feature Planning & Design Documents

All agents and workflows must place any feature plans, design proposals, research documents, or task roadmaps strictly inside the `plans/` directory (e.g., `plans/<feature-name>-plan.md`).
- **Always use `plans/` for planning**: Never create plan documents in the workspace root or other source directories.
- **Never commit plan documents**: The `plans/` directory is gitignored to keep the repository history clean. Ensure no plan or review markdown files are staged or committed.


## 5. GPT-6.1-Sol → Gemini Implementation Workflow

For delegated feature or bug-fix work, keep the GPT-6.1-Sol parent session as the integration owner. For phased remediation or substantial specification-driven implementation, read:

- [implementation-specification](.agents/skills/implementation-specification/SKILL.md) before finalizing the executable specification.
- [delegated-implementation](.agents/skills/delegated-implementation/SKILL.md) before worker dispatch.
- [implementation-review](.agents/skills/implementation-review/SKILL.md) before accepting the integrated result.

Reuse `feature-testing`, `code-quality`, and `git-commit-workflow` for their existing domains. All project skills live under `.agents/skills/`; agent configuration remains under `.omp/agents/`. Respect explicit user planning-only, review-before-implementation, or review-before-commit gates; otherwise proceed within the requested scope. Specification and review artifacts remain under gitignored `plans/`.

1. The integration owner investigates the selected source plan and writes or reuses an executable specification under `plans/<feature-or-phase>-spec.md`. Specify exact file/suite ownership, shared interfaces, observable acceptance criteria, and verification. Preserve the original source plan/review as the scope reference; never commit planning artifacts.
2. When delegation is justified by the repository/session rules, dispatch independent implementation slices to the project `gemini-implementer` agent in one task batch, passing the exact specification path and each slice's ownership. It is pinned to `google-antigravity/gemini-3.8-flash` in `.omp/agents/gemini-implementer.md`. Serialize shared-file writes and ownership release; workers do not run builds, tests, lint, formatters, stage files, or commit mid-flight.
3. The integration owner integrates results, reviews the actual diff and fixture validity, and gives concrete revision requests to the responsible agents. Repeat review after revisions; do not accept unresolved findings, unverified worker claims, or missing acceptance criteria. Exercise the actual changed surface using isolated fixtures and controlled transports.
4. Once implementation is stable, the integration owner runs applicable domain checks and `npm run check`, which includes the complete test suite. After every subsequent source/test change, rerun affected checks and the full gate. Update relevant existing documentation and remove temporary artifacts after smoke proof; commit only when the final checks pass and review is complete.
5. Confirm commit authorization, inspect status, stage intended files explicitly (never `plans/` or unrelated user changes), and create a concise conventional commit on the current branch unless a branch change was requested. Report findings/disposition, exercised verification, limitations, and the commit if created.

<!-- trail:start -->
## Trail — repo context graph

This repo is indexed in `.trail/cache/`: small linked markdown nodes that explain each
system and carry exact file:line spans, kept in sync with the code through git.

For ANY task here — understanding how something works, finding where code lives,
or scoping a change — get context from the graph before grepping or opening
source files. Re-ask freely (it's cheap) and reuse literal identifiers you
already have (symbol, error string, file name) as the query. New to this repo?
Run `trail map` first — a token-budgeted orientation (dir clusters, hubs,
hotspots), no LLM, no key.

- Run `trail ask "<your question>" --source` → ranked nodes with the relevant
  code spans inlined (each hit's ≤8-line crux by default; `--full` for whole
  definitions when the crux isn't enough). Match the tool to the task shape:
  for understanding or editing, the top node IS the answer — cite its
  `covers:` file:line spans and edit straight from `--source`. For
  exhaustive tasks ("every occurrence / every caller of this pattern"), ranked
  results are top-N, not complete — run `trail grep "<literal>"` instead
  (exhaustive over indexed files, grouped by enclosing symbol), falling back
  to raw `grep -rn` only for unindexed files.
- `trail skeleton <file>` → every definition's signature + span, ~10× cheaper
  than reading the file; use it to skim an API surface.
- `trail callers <symbol>` gives precomputed, exact edges — who calls this.
  Add `--direction out` for what it calls, or `--depth N` to walk
  transitively for the full blast radius. For structural questions, skip
  ranking and use this directly.
- Or browse: `.trail/cache/INDEX.md` lists every node; follow the links.
- Monorepos and folders of multiple repos rank fairly across sub-projects —
  hits carry `[scope/]` labels naming which one they're from. Narrow with
  `trail ask "<task>" --in <scope>/` once you know where you're working.

If a returned span is truncated ("+N more lines"), open the file at that exact
range before finalizing. Only open source files when a node genuinely lacks a
needed detail, and then at the exact file:line the node points to — never
re-read whole files.

After big code changes, refresh the graph with `trail build` (deterministic,
no API key, $0).
<!-- trail:end -->
