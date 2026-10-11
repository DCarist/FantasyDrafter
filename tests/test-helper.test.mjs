// Guard the assertion primitives and infrastructure helpers against false positives.
import { strict as nodeAssert } from 'node:assert';
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  assert,
  assertThrows,
  createTempFixture,
  eq,
  failureCount,
  finishSuite,
  resetFailures,
  runPythonJson,
} from './test-helper.mjs';

const errors = [];
const originalError = console.error;
console.error = (message) => errors.push(message);
try {
  resetFailures();
  eq({ a: 1, b: 2 }, { b: 2, a: 1 }, 'object key insertion order is irrelevant');
  eq({ a: undefined }, {}, 'missing and undefined properties differ');
  eq(NaN, null, 'NaN differs from null');
  assert(false, 'false condition fails');
  assertThrows(() => {}, 'non-throwing function fails');
  nodeAssert.equal(failureCount, 4);
  nodeAssert.equal(finishSuite('intentional failures'), false);
  nodeAssert.equal(errors.length, 5);

  resetFailures();
  eq(new Set([1, 2]), new Set([2, 1]), 'sets compare by value');
  assertThrows(() => {
    throw new Error('expected');
  }, 'throwing function passes');
  nodeAssert.equal(failureCount, 0);
  nodeAssert.equal(finishSuite('valid assertions'), true);
} finally {
  console.error = originalError;
  resetFailures();
}

// --- R29a: runPythonJson behavioral contracts ---

// 1. Exact JSON values
const exactJson = runPythonJson(
  'import json; print(json.dumps({"num": 42, "float": 3.14, "str": "hello", "bool_t": True, "bool_f": False, "nil": None, "arr": [1, "two", None]}))',
);
nodeAssert.deepEqual(exactJson, {
  num: 42,
  float: 3.14,
  str: 'hello',
  bool_t: true,
  bool_f: false,
  nil: null,
  arr: [1, 'two', null],
});

// 2. Unicode handling
const unicodeJson = runPythonJson(
  'import json; print(json.dumps({"japanese": "日本語テスト", "accents": "Café & Résumé", "emoji": "🏈🏆"}))',
);
nodeAssert.deepEqual(unicodeJson, {
  japanese: '日本語テスト',
  accents: 'Café & Résumé',
  emoji: '🏈🏆',
});

// 3. Env merge and override
process.env.TEST_EXISTING_ENV_FLAG = 'base_val';
try {
  const envResult = runPythonJson(
    'import json, os; print(json.dumps({"has_path": "PATH" in os.environ or "Path" in os.environ, "custom": os.environ.get("TEST_CUSTOM_INJECT"), "overridden": os.environ.get("TEST_EXISTING_ENV_FLAG")}))',
    {
      env: {
        TEST_CUSTOM_INJECT: 'custom_123',
        TEST_EXISTING_ENV_FLAG: 'overridden_val',
      },
    },
  );
  nodeAssert.equal(envResult.has_path, true, 'inherits process.env');
  nodeAssert.equal(envResult.custom, 'custom_123', 'injects custom env');
  nodeAssert.equal(envResult.overridden, 'overridden_val', 'overrides existing process.env key');
} finally {
  delete process.env.TEST_EXISTING_ENV_FLAG;
}

// 4. Working directory (default vs custom)
const REPO_ROOT = realpathSync(fileURLToPath(new URL('..', import.meta.url)));
const defaultCwdResult = runPythonJson(
  'import json, os; print(json.dumps({"cwd": os.path.realpath(os.getcwd())}))',
);
nodeAssert.equal(
  defaultCwdResult.cwd.toLowerCase(),
  REPO_ROOT.toLowerCase(),
  'default cwd is repository root',
);

const customDirFixture = createTempFixture('test-cwd-');
try {
  const customCwdResult = runPythonJson(
    'import json, os; print(json.dumps({"cwd": os.path.realpath(os.getcwd())}))',
    { cwd: customDirFixture.dir },
  );
  const expectedCustomPath = realpathSync(customDirFixture.dir);
  nodeAssert.equal(
    customCwdResult.cwd.toLowerCase(),
    expectedCustomPath.toLowerCase(),
    'custom cwd is respected',
  );
} finally {
  customDirFixture.cleanup();
}

// 5. Explicit vs environment executable selection
// 5a. Explicit option wins over TEST_PYTHON_EXECUTABLE
const origEnvExe = process.env.TEST_PYTHON_EXECUTABLE;
const workingPython = runPythonJson('import json, sys; print(json.dumps(sys.executable))');
process.env.TEST_PYTHON_EXECUTABLE = 'nonexistent-env-exe-should-not-be-used';
try {
  const explicitResult = runPythonJson('import json; print(json.dumps({"selected": "explicit"}))', {
    executable: workingPython,
  });
  nodeAssert.deepEqual(
    explicitResult,
    { selected: 'explicit' },
    'working explicit executable overrides invalid environment executable',
  );
} finally {
  if (origEnvExe !== undefined) {
    process.env.TEST_PYTHON_EXECUTABLE = origEnvExe;
  } else {
    delete process.env.TEST_PYTHON_EXECUTABLE;
  }
}

// 5b. Default uses TEST_PYTHON_EXECUTABLE when set
process.env.TEST_PYTHON_EXECUTABLE = 'nonexistent-env-fallback-exe';
try {
  let envFallbackCaught = null;
  try {
    runPythonJson('print(1)');
  } catch (err) {
    envFallbackCaught = err;
  }
  nodeAssert(envFallbackCaught != null, 'throws on nonexistent TEST_PYTHON_EXECUTABLE');
  nodeAssert.equal(
    envFallbackCaught.executable,
    'nonexistent-env-fallback-exe',
    'uses TEST_PYTHON_EXECUTABLE when no explicit executable',
  );
} finally {
  if (origEnvExe !== undefined) {
    process.env.TEST_PYTHON_EXECUTABLE = origEnvExe;
  } else {
    delete process.env.TEST_PYTHON_EXECUTABLE;
  }
}

// 6. Nonzero exit diagnostics
let nonzeroCaught = null;
try {
  runPythonJson(
    'import sys; sys.stderr.write("failure diagnostic details"); sys.stdout.write("partial stdout"); sys.exit(7)',
  );
} catch (err) {
  nonzeroCaught = err;
}
nodeAssert(nonzeroCaught != null, 'throws on non-zero exit code');
nodeAssert.equal(nonzeroCaught.status, 7, 'captures non-zero exit status');
nodeAssert(
  nonzeroCaught.stderr.includes('failure diagnostic details'),
  'captures stderr in diagnostics',
);
nodeAssert(nonzeroCaught.stdout.includes('partial stdout'), 'captures stdout in diagnostics');
nodeAssert(nonzeroCaught.executable != null, 'reports executable in error');
nodeAssert(nonzeroCaught.cwd != null, 'reports cwd in error');
nodeAssert(nonzeroCaught.message.includes('7'), 'includes status in message');
nodeAssert(
  nonzeroCaught.message.includes('failure diagnostic details'),
  'includes stderr in message',
);

// 7. Launch failure (spawn error)
let spawnCaught = null;
try {
  runPythonJson('print(1)', { executable: 'definitely_nonexistent_binary_for_launch_failure' });
} catch (err) {
  spawnCaught = err;
}
nodeAssert(spawnCaught != null, 'throws on spawn failure');
nodeAssert(spawnCaught.spawnError != null, 'captures spawnError');
nodeAssert.equal(spawnCaught.executable, 'definitely_nonexistent_binary_for_launch_failure');
nodeAssert(spawnCaught.message.includes('definitely_nonexistent_binary_for_launch_failure'));

// 8. Invalid JSON diagnostics
let invalidJsonCaught = null;
try {
  runPythonJson('print("invalid { json content -- not parseable")');
} catch (err) {
  invalidJsonCaught = err;
}
nodeAssert(invalidJsonCaught != null, 'throws on invalid JSON');
nodeAssert(
  invalidJsonCaught.stdout.includes('invalid { json content -- not parseable'),
  'captures stdout on JSON parse failure',
);
nodeAssert(
  invalidJsonCaught.message.includes('Failed to parse Python JSON output'),
  'reports JSON parse failure in message',
);
nodeAssert(invalidJsonCaught.cause != null, 'includes syntax error cause');

// --- R29a: createTempFixture behavioral contracts ---

// 9. Concurrently existing unique directories
const fixA = createTempFixture('test-unique-');
const fixB = createTempFixture('test-unique-');
try {
  nodeAssert(existsSync(fixA.dir), 'fixture A directory exists');
  nodeAssert(existsSync(fixB.dir), 'fixture B directory exists');
  nodeAssert.notEqual(fixA.dir, fixB.dir, 'concurrent fixtures have distinct paths');
} finally {
  fixA.cleanup();
  fixB.cleanup();
}
nodeAssert(!existsSync(fixA.dir), 'fixture A directory cleaned up');
nodeAssert(!existsSync(fixB.dir), 'fixture B directory cleaned up');

// 10. Cleanup on thrown fixture work
let thrownFixtureDir = null;
try {
  const fixThrow = createTempFixture('test-throw-');
  thrownFixtureDir = fixThrow.dir;
  try {
    nodeAssert(existsSync(thrownFixtureDir), 'directory exists before thrown work');
    throw new Error('simulated failure in test suite');
  } finally {
    fixThrow.cleanup();
  }
} catch (err) {
  nodeAssert.equal(err.message, 'simulated failure in test suite');
}
nodeAssert(thrownFixtureDir != null);
nodeAssert(!existsSync(thrownFixtureDir), 'directory cleaned up after thrown fixture work');

// 11. Repeated cleanup idempotency
const fixRepeat = createTempFixture('test-repeat-');
nodeAssert(existsSync(fixRepeat.dir), 'directory created');
fixRepeat.cleanup();
nodeAssert(!existsSync(fixRepeat.dir), 'first cleanup removed directory');
// Second and third cleanup calls should be safe and idempotent
fixRepeat.cleanup();
fixRepeat.cleanup();
nodeAssert(!existsSync(fixRepeat.dir), 'subsequent cleanup calls succeed without error');
