import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect, isDeepStrictEqual } from 'node:util';

// Reusable testing utilities and assertion helpers for FantasyDrafter.

export let failureCount = 0;

export function resetFailures() {
  failureCount = 0;
}
// VM-backed browser tests produce cross-realm objects with different prototypes.
// Normalize cloneable values without losing undefined, NaN, Map, or Set semantics.
function comparable(value) {
  try {
    return structuredClone(value);
  } catch {
    return value;
  }
}

export function eq(actual, expected, label) {
  if (!isDeepStrictEqual(comparable(actual), comparable(expected))) {
    failureCount++;
    console.error(
      `  FAIL: ${label}\n     Expected: ${inspect(expected, { depth: 4 })}\n     Received: ${inspect(actual, { depth: 4 })}`,
    );
  } else if (process.env.TEST_VERBOSE === '1') {
    console.log(`  ok: ${label}`);
  }
}

export function assert(condition, label) {
  if (!condition) {
    failureCount++;
    console.error(`  FAIL: ${label}`);
  } else if (process.env.TEST_VERBOSE === '1') {
    console.log(`  ok: ${label}`);
  }
}

export function assertThrows(fn, label) {
  let threw = false;
  try {
    fn();
  } catch {
    threw = true;
  }
  assert(threw, `${label} (expected function to throw)`);
}

export function printSuiteHeader(suiteName) {
  console.log(`\n--- Test Suite: ${suiteName} ---`);
}

export function finishSuite(suiteName) {
  if (failureCount > 0) {
    console.error(`\n${suiteName}: ${failureCount} test(s) failed`);
    return false;
  }
  console.log(`${suiteName}: All tests passed`);
  return true;
}

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));

export function createTempFixture(prefix = 'fantasy-test-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  const cleanup = () => rmSync(dir, { recursive: true, force: true });
  return { dir, cleanup };
}

export function runPythonJson(script, { executable, env, cwd } = {}) {
  const pythonExe =
    typeof executable === 'string' && executable.length > 0
      ? executable
      : process.env.TEST_PYTHON_EXECUTABLE || 'python';
  const effectiveCwd = cwd || REPO_ROOT;
  const effectiveEnv = env ? { ...process.env, ...env } : { ...process.env };

  const result = spawnSync(pythonExe, ['-'], {
    input: script,
    encoding: 'utf-8',
    env: effectiveEnv,
    cwd: effectiveCwd,
    maxBuffer: 32 * 1024 * 1024,
    shell: false,
  });

  if (result.error || result.status !== 0) {
    const statusDesc = result.status !== null ? String(result.status) : 'null';
    const signalDesc = result.signal ? String(result.signal) : 'none';
    const spawnErrDesc = result.error ? result.error.message : 'none';
    const stdoutDesc = result.stdout ?? '';
    const stderrDesc = result.stderr ?? '';
    const message = [
      `Python execution failed (status: ${statusDesc}, signal: ${signalDesc}):`,
      `  executable: ${pythonExe}`,
      `  cwd: ${effectiveCwd}`,
      `  exit status: ${statusDesc}`,
      `  signal: ${signalDesc}`,
      `  spawn error: ${spawnErrDesc}`,
      stdoutDesc ? `  stdout:\n${stdoutDesc}` : '  stdout: <empty>',
      stderrDesc ? `  stderr:\n${stderrDesc}` : '  stderr: <empty>',
    ].join('\n');

    const err = new Error(message);
    err.executable = pythonExe;
    err.cwd = effectiveCwd;
    err.status = result.status;
    err.signal = result.signal;
    err.stdout = stdoutDesc;
    err.stderr = stderrDesc;
    err.spawnError = result.error;
    throw err;
  }

  const rawStdout = result.stdout ?? '';
  try {
    return JSON.parse(rawStdout.trim());
  } catch (parseErr) {
    const stdoutDesc = rawStdout;
    const stderrDesc = result.stderr ?? '';
    const message = [
      `Failed to parse Python JSON output: ${parseErr.message}`,
      `  executable: ${pythonExe}`,
      `  cwd: ${effectiveCwd}`,
      stdoutDesc ? `  stdout:\n${stdoutDesc}` : '  stdout: <empty>',
      stderrDesc ? `  stderr:\n${stderrDesc}` : '  stderr: <empty>',
    ].join('\n');

    const err = new Error(message);
    err.executable = pythonExe;
    err.cwd = effectiveCwd;
    err.status = result.status;
    err.signal = result.signal;
    err.stdout = stdoutDesc;
    err.stderr = stderrDesc;
    err.cause = parseErr;
    throw err;
  }
}
