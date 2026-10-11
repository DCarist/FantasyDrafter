---
name: feature-testing
description: >-
  Standards and patterns for deterministic, behavior-focused automated tests when implementing
  features, draft calculations, UI state changes, or data pipelines in FantasyDrafter.
---

# Feature Testing Skill for FantasyDrafter

Use this runbook when adding or updating tests for features, scoring models, UI transitions, or data pipelines. Keep related coverage together and verify behavior through the same entry points consumers use.

Use `implementation-review` under `.agents/skills/` for fixture-validity checks and actual-surface smoke evidence. During delegated waves, workers write coverage but do not run builds, tests, linters, or formatters mid-flight; the integration owner verifies after integration.

---

## 1. Core Principles & Golden Rules

1. **Extend the Closest Suite:**
   * Modify or extend an existing `tests/<feature>.test.mjs` when it already covers the behavior. Move related regressions into that suite rather than creating a one-case module.
   * Create a new `tests/<feature>.test.mjs` only for a distinct feature area with a cohesive set of contracts. Remove obsolete suites after migrating their meaningful assertions; keep `test-draft-logic.mjs` as the baseline.
   * Test files matching `tests/*.test.mjs` are automatically discovered by `test-runner.mjs`.

2. **Test Observable Behavior:**
   * Assert results, rendered UI, state transitions, persisted values, requests, errors, and boundaries through real production APIs. Do not assert source text, internal names, incidental wording, arbitrary nonempty results, or copied test-side implementations.
   * Each assertion must fail for a plausible regression. Keep distinct contract coverage when refactoring; delete tautological or implementation-pinning checks rather than rewording them.
   * Check the assertion against one plausible incorrect implementation: would the intended regression still pass? Scope DOM assertions to the affected control rather than unrelated page text; allocate concurrent isolation fixtures with the same prefix; and prove executable selection through actual execution, not a self-reported label. Use this as a reasoning check, not a mandate for mutation-testing infrastructure or more test cases.

3. **Make Tests Deterministic and Isolated:**
   * Use fixed fixtures and mocked external transports instead of live APIs, current data, or timing assumptions. Preserve success and failure paths that consumers observe.
   * Use unique temporary files/databases for mutable fixtures and clean up with `finally`. Suites must pass when run concurrently or repeatedly.
   * Tests run directly in Node.js ESM without an external test framework; use the shared `tests/test-helper.mjs` assertions.
   * Synchronize deferred scenarios with explicit promises resolved at the actual request dispatch, stylesheet readiness, or DOM publication boundary. Hold/release the response only after observing the intended boundary; do not rely on fixed sleeps or a presumed number of microtasks. Assert meaningful pending/optimistic state while held, then the final consumer outcome after completion.
   * Preserve the prerequisites that select the intended path: feed freshness/cadence, cache-hit status, selected league, and dataset readiness. Control relevant clocks and timestamps. When production adds an `await`, check whether fixture setup now triggers an unrelated automatic refresh or bypasses the deferred operation.
   * Prefer the real loader, persistence API, and invalidation entry point for ordinary fixture setup. Do not build test-side copies of the derived indexes or cache state whose lifecycle the test claims to exercise. Direct SQL or internal-state setup is appropriate when the scenario specifically requires a legacy schema, external writer, collision, or invalid state; keep the required schema fields and explain why the production setup path would bypass that boundary.
   * Mock JSON transport with detached decoded payloads, using serialization/parsing where appropriate. Keep simulated server state separate from each client response so optimistic client mutations cannot alter the server's acknowledgement. Match the production response envelope and success/failure semantics.
   * UI fixtures must supply the fields and DOM capabilities used by the real renderer, such as player position, element datasets, and load/error listeners. Exercise modal/view ownership through real open, replace, and close entry points; assigning fake globals cannot change private lexical state.


4. **Feature Plans Live in `plans/`:**
   * When preparing or referencing a feature design, architecture proposal, or implementation roadmap, always place it inside the `plans/` directory (e.g. `plans/<feature-name>.md`).
   * Never create plan documents in the workspace root or commit them to the repository (`plans/` is gitignored).
---

## 2. Test Helper Utilities

Use shared assertions and fixture helpers from [`tests/test-helper.mjs`](file:///d:/Programming/FantasyDrafter/tests/test-helper.mjs). This example persists and reads an isolated manual league without calling providers:

```javascript
import { join } from 'node:path';
import { createTempFixture, eq, runPythonJson } from './test-helper.mjs';

const fixture = createTempFixture('fantasy-feature-');
try {
  const result = runPythonJson(
    `
import json
import os
from scripts import in_season_manager as mgr

db = os.environ["TEST_DB"]
mgr.init_db(db)
mgr.save_league("fixture", "manual", "Fixture League", "2026", {}, db_path=db)
print(json.dumps([league["id"] for league in mgr.get_leagues(db_path=db)]))
`,
    { env: { TEST_DB: join(fixture.dir, 'manager.db') } },
  );
  eq(result, ['fixture'], 'Persisted manual league is returned from the isolated database');
} finally {
  fixture.cleanup();
}
```

### Available Helper Functions:
* `eq(actual, expected, label)`: Deep equality, including cross-realm cloneable values, with descriptive failure logging.
* `assert(condition, label)`: Truthy boolean check.
* `assertThrows(fn, label)`: Asserts that executing `fn()` throws an error.
* `printSuiteHeader(suiteName)`: Prints a formatted banner for test output.
* `finishSuite(suiteName)`: Evaluates failures, prints completion status, and returns a boolean (`true` if passed, `false` if failed).
* `runPythonJson(script, { executable, env, cwd } = {})`: Run a JSON-producing Python fixture through stdin without a shell. Defaults to `TEST_PYTHON_EXECUTABLE` or `python`, with an explicit executable taking precedence; defaults to the repository root and merges fixture environment variables. Nonzero exit, launch failure, or invalid JSON raises diagnostics containing captured output. Keep non-JSON/status-specific subprocess contracts separate.
* `createTempFixture(prefix)`: Return `{ dir, cleanup }` for a unique OS temporary directory. The owning suite calls cleanup in `finally`; repeated cleanup is safe, but genuine filesystem errors must remain visible.

---

## 3. Step-by-Step TDD Workflow for New Features

When implementing a new feature in this repository:

### Step 1: Extend a Related Suite or Create a New One
Add the contract to the existing feature suite when possible. Otherwise create `tests/<feature>.test.mjs` using this template:
```javascript
// Test suite for <Feature Name>
import { createRequire } from 'module';
import { eq, assert, printSuiteHeader, finishSuite, resetFailures } from './test-helper.mjs';

const require = createRequire(import.meta.url);
const L = require('../draft-logic.js');

resetFailures();
printSuiteHeader('<Feature Name>');

// --- Test Cases ---
// 1. Happy path
eq(L.myNewFunction('input'), 'expected', 'myNewFunction handles standard input');

// 2. Edge cases (null, boundaries, empty arrays)
eq(L.myNewFunction(null), null, 'myNewFunction handles null gracefully');

const success = finishSuite('<Feature Name>');
if (!success) {
  process.exit(1);
}
```

### Step 2: Implement the Feature Logic
* Implement in the existing module that owns the behavior. Use `draft-logic.js` for draft calculations, not unrelated manager/server/pipeline work.
* Integrate through the actual consumer entry points and preserve the existing module/API conventions.

### Step 3: Run the Test Runner
For standalone development, `npm test` or `node test-runner.mjs` runs the full suite. During delegated work, the integration owner runs verification after integration. The final consolidated `npm run check` also runs the full suite; do not repeat an identical full run solely for commit ceremony.

```powershell
npm test
# or: node test-runner.mjs
```

### Step 4: Verify All Suites Pass
Ensure the baseline suite (`test-draft-logic.mjs`) and every affected feature suite pass before committing.

### Step 5: Verify Code Quality Checks Pass 100%
Follow the `code-quality` skill for the fixed domain checks, formatting commands, and final consolidated gate. All required checks and the complete suite must pass on the final tree before committing; a subsequent source/test correction requires affected checks and the full gate again.

---

## 4. Testing Specific Feature Areas

### A. Draft Math & Pick Reversals
* Always test both `3rr` (3rd-Round Reversal) and `snake` modes across varying league sizes (8, 10, 12, 14, 16).
* Verify bi-directional consistency: `L.slotForOverall(L.overallPick(r, s, teams, mode), teams, mode)` must return `{ round: r, slot: s }`.
* Verify pick uniqueness: simulate all picks for all slots and assert zero duplicate pick numbers and zero missing picks.

### B. Scoring Models & Ranking Blends
* Test power curve bounds: Rank 1 should score 100, Rank $N$ should score $> 0$, missing ranks should return `null`.
* Test blend slider weights: `blend = 0.0` (pure redraft), `blend = 1.0` (pure dynasty), `blend = 0.5` (equal weighting).
* Test TE Premium multiplier (1.08x boost for TE position).

### C. Data Integrity & Schema Validation
* For ranking-updater or merge changes, extend the closest existing pipeline/integrity suite (such as `tests/data-pipeline.test.mjs` or `tests/data-integrity.test.mjs`) with relevant behavioral and schema assertions, including:
  - Required player fields: `name`, `pos`, `team`, `bye`, `rookie`.
  - Ranking bounds and validity.
  - Team bye map coverage (32 NFL teams).

