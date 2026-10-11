// Test suite for Data Pipeline & Ingestion
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { assert, eq, finishSuite, printSuiteHeader, resetFailures } from './test-helper.mjs';

resetFailures();
printSuiteHeader('Data Pipeline & Ingestion');

// --- Test 1: CLI Help & Argument Parsing ---
const updateScript = join('scripts', 'update_rankings.py');
const helpResult = spawnSync('python', [updateScript, '--help'], { encoding: 'utf-8' });
eq(helpResult.status, 0, 'scripts/update_rankings.py --help exits with code 0');
assert(helpResult.stdout.includes('--ecr-source'), 'CLI supports --ecr-source');
assert(helpResult.stdout.includes('--values-source'), 'CLI supports --values-source');
assert(helpResult.stdout.includes('--sheet-source'), 'CLI supports --sheet-source');
assert(helpResult.stdout.includes('--dry-run'), 'CLI supports --dry-run');
assert(helpResult.stdout.includes('--out-js'), 'CLI supports --out-js');
assert(helpResult.stdout.includes('--offline'), 'CLI supports --offline');

// --- Test 2: Local Fixture Ingestion (Offline Testing) ---
const testFixtureDir = mkdtempSync(join(tmpdir(), 'fantasy-drafter-pipeline-'));
const mockEcrCsv = `player,pos,team,bye,page_type,ecr
"Justin Jefferson","WR","MIN",6,"dynasty-overall",1.0
"Justin Jefferson","WR","MIN",6,"dynasty-op",4.0
"Justin Jefferson","WR","MIN",6,"redraft-overall",3.0
"Josh Allen","QB","BUF",12,"dynasty-op",1.0
"Josh Allen","QB","BUF",12,"dynasty-overall",14.0
"Bijan Robinson","RB","ATL",12,"dynasty-op",3.0
`;

const mockValuesCsv = `player,age,draft_year,ecr_1qb,ecr_2qb
"Justin Jefferson",27.1,2020,1.0,4.0
"Josh Allen",29.3,2018,14.0,1.0
"Bijan Robinson",24.6,2023,2.0,3.0
`;

const mockSheetCsv = `Col0,Col1,Col2,Col3,Col4,Col5,Col6,Col7,Col8,Col9,Col10,Col11,Col12,Col13,Col14,Col15,Col16,Col17,Col18
Header1,Header2,Header3,Header4,Header5,Header6,Header7,Header8,Header9,Header10,Header11,Header12,Header13,Header14,Header15,Header16,Header17,Header18,Header19
Justin Jefferson,Justin Jefferson,,Justin Jefferson,WR,MIN,,1.0,1.0,2.0,1.0,1.5,1.0,VET,2.0,4.0,3.0,3.0,3.5
Josh Allen,Josh Allen,,Josh Allen,QB,BUF,,12.0,10.0,14.0,12.0,13.0,14.0,VET,10.0,1.0,1.0,1.0,1.0
Bijan Robinson,Bijan Robinson,,Bijan Robinson,RB,ATL,,4.0,3.0,3.0,3.0,3.0,2.0,VET,3.0,3.0,4.0,4.0,4.0
`;

const ecrPath = join(testFixtureDir, 'mock_ecr.csv');
const valPath = join(testFixtureDir, 'mock_values.csv');
const sheetPath = join(testFixtureDir, 'mock_sheet.csv');
const outJsPath = join(testFixtureDir, 'mock_players.js');
const outJsonPath = join(testFixtureDir, 'mock_players.json');

try {
  writeFileSync(ecrPath, mockEcrCsv, 'utf-8');
  writeFileSync(valPath, mockValuesCsv, 'utf-8');
  writeFileSync(sheetPath, mockSheetCsv, 'utf-8');

  const runResult = spawnSync(
    'python',
    [
      updateScript,
      '--offline',
      '--ecr-source',
      ecrPath,
      '--values-source',
      valPath,
      '--sheet-source',
      sheetPath,
      '--out-js',
      outJsPath,
      '--out-json',
      outJsonPath,
    ],
    { encoding: 'utf-8' },
  );

  eq(
    runResult.status,
    0,
    `Local fixture update completes successfully (${runResult.stderr || runResult.error || 'no Python errors'})`,
  );
  if (runResult.status === 0) {
    const generatedJson = JSON.parse(readFileSync(outJsonPath, 'utf-8'));
    const browser = { window: {} };
    runInNewContext(readFileSync(outJsPath, 'utf-8'), browser);
    eq(
      JSON.stringify(browser.window.DRAFT_DATA),
      JSON.stringify(generatedJson),
      'Browser script exposes the same dataset as the JSON output',
    );
    eq(generatedJson.players.length, 3, 'Payload contains exactly 3 players');

    const jjeff = generatedJson.players.find((p) => p.name === 'Justin Jefferson');
    assert(jjeff !== undefined, 'Justin Jefferson is present in output');
    eq(jjeff.pos, 'WR', 'Justin Jefferson pos is WR');
    eq(jjeff.team, 'MIN', 'Justin Jefferson team is MIN');
    eq(jjeff.bye, 6, 'Justin Jefferson bye is 6');
    eq(jjeff.dyn1QB, 1.0, 'Justin Jefferson dyn1QB is 1.0');
    eq(jjeff.dynSF, 4.0, 'Justin Jefferson dynSF is 4.0');
    eq(jjeff.age, 27.1, 'Justin Jefferson age is 27.1');
    eq(generatedJson.byes.MIN, 6, 'Fixture bye overrides the default for Minnesota');
    eq(
      generatedJson.players.find((p) => p.name === 'Josh Allen').dynSF,
      1,
      'Quarterback Superflex rank uses its own ECR',
    );
  }
} finally {
  rmSync(testFixtureDir, { recursive: true, force: true });
}

// --- Test 3: Controlled Transports Prove Three-Source Overlap & Worker Bound (R16c) ---
const concurrencyProbeScript = `
import contextlib
import io
import json
import threading
from unittest.mock import patch

from scripts import update_rankings as updater

barrier = threading.Barrier(3, timeout=5.0)
active_workers = 0
max_observed_workers = 0
worker_lock = threading.Lock()
sources_hit = []

def controlled_fetch(url_or_path):
    global active_workers, max_observed_workers
    with worker_lock:
        active_workers += 1
        sources_hit.append(str(url_or_path))
        if active_workers > max_observed_workers:
            max_observed_workers = active_workers
    # Block until all 3 required sources are concurrently in flight
    barrier.wait()
    with worker_lock:
        active_workers -= 1
    if "values-players" in str(url_or_path):
        return "player,pos,team,bye,page_type,ecr\\n\\"Justin Jefferson\\",\\"WR\\",\\"MIN\\",6,\\"dynasty-overall\\",1.0\\n"
    elif "values.csv" in str(url_or_path):
        return "player,age,draft_year,ecr_1qb,ecr_2qb\\n\\"Justin Jefferson\\",27.1,2020,1.0,4.0\\n"
    else:
        return "Col0,Col1,Col2,Col3,Col4,Col5,Col6,Col7,Col8,Col9,Col10,Col11,Col12,Col13\\n\\nJustin Jefferson,,,,WR,MIN,,1.0,4.0,,,,,vet\\n"

with patch.object(updater, "fetch_source", side_effect=controlled_fetch):
    captured_stdout = io.StringIO()
    with contextlib.redirect_stdout(captured_stdout):
        payload = updater.update_rankings(dry_run=True, offline=True)

print(json.dumps({
    "max_workers": max_observed_workers,
    "sources_count": len(sources_hit),
    "players": payload.get("players", []),
}))
`;

const probeResult = spawnSync('python', ['-c', concurrencyProbeScript], { encoding: 'utf-8' });
eq(
  probeResult.status,
  0,
  `Three-source concurrency probe succeeds (${probeResult.stderr || probeResult.error || 'no error'})`,
);
if (probeResult.status === 0) {
  const probeData = JSON.parse(probeResult.stdout);
  eq(probeData.sources_count, 3, 'All three required sources were fetched');
  assert(probeData.max_workers <= 4, 'Max concurrent workers respects the bounded pool (<= 4)');
  eq(probeData.max_workers, 3, 'Observed exactly 3 concurrent workers in flight at barrier');
  eq(probeData.players.length, 1, 'Exactly one player merged from concurrent sources');
  eq(probeData.players[0].name, 'Justin Jefferson', 'Player name is Justin Jefferson');
  eq(probeData.players[0].pos, 'WR', 'Player position is WR');
  eq(probeData.players[0].team, 'MIN', 'Player team is MIN');
  eq(probeData.players[0].bye, 6, 'Player bye week matches ECR');
  eq(probeData.players[0].dynSF, 4.0, 'Player dynSF rank is 4.0');
  eq(probeData.players[0].dyn1QB, 1.0, 'Player dyn1QB rank is 1.0');
  eq(probeData.players[0].age, 27.1, 'Player age matches values source');
}

// --- Test 4: Required Source Failure Leaves Existing Outputs Untouched (R16c) ---
const failFixtureDir = mkdtempSync(join(tmpdir(), 'fantasy-drafter-fail-'));
const canaryJs = '// CANARY_JS_UNTOUCHED';
const canaryJson = '{"canary": "untouched"}';
const failJsPath = join(failFixtureDir, 'players.js');
const failJsonPath = join(failFixtureDir, 'players.json');
const validEcrPath = join(failFixtureDir, 'ecr.csv');
const validValPath = join(failFixtureDir, 'val.csv');

try {
  writeFileSync(failJsPath, canaryJs, 'utf-8');
  writeFileSync(failJsonPath, canaryJson, 'utf-8');
  writeFileSync(validEcrPath, mockEcrCsv, 'utf-8');
  writeFileSync(validValPath, mockValuesCsv, 'utf-8');

  // Provide valid ECR and values, but a non-existent sheet source
  const failRun = spawnSync(
    'python',
    [
      updateScript,
      '--offline',
      '--ecr-source',
      validEcrPath,
      '--values-source',
      validValPath,
      '--sheet-source',
      join(failFixtureDir, 'non_existent_sheet.csv'),
      '--out-js',
      failJsPath,
      '--out-json',
      failJsonPath,
    ],
    { encoding: 'utf-8' },
  );

  assert(failRun.status !== 0, 'Updater exits with error when required source is missing');
  eq(
    readFileSync(failJsPath, 'utf-8'),
    canaryJs,
    'players.js is untouched when required source fails',
  );
  eq(
    readFileSync(failJsonPath, 'utf-8'),
    canaryJson,
    'players.json is untouched when required source fails',
  );
} finally {
  rmSync(failFixtureDir, { recursive: true, force: true });
}

// --- Test 5: Dry-Run Mode Skips Output File Writes (R16c) ---
const dryFixtureDir = mkdtempSync(join(tmpdir(), 'fantasy-drafter-dry-'));
const dryJsPath = join(dryFixtureDir, 'dry_players.js');
const dryJsonPath = join(dryFixtureDir, 'dry_players.json');
const dryEcrPath = join(dryFixtureDir, 'ecr.csv');
const dryValPath = join(dryFixtureDir, 'val.csv');
const drySheetPath = join(dryFixtureDir, 'sheet.csv');

try {
  writeFileSync(dryEcrPath, mockEcrCsv, 'utf-8');
  writeFileSync(dryValPath, mockValuesCsv, 'utf-8');
  writeFileSync(drySheetPath, mockSheetCsv, 'utf-8');

  const dryRun = spawnSync(
    'python',
    [
      updateScript,
      '--offline',
      '--dry-run',
      '--ecr-source',
      dryEcrPath,
      '--values-source',
      dryValPath,
      '--sheet-source',
      drySheetPath,
      '--out-js',
      dryJsPath,
      '--out-json',
      dryJsonPath,
    ],
    { encoding: 'utf-8' },
  );

  eq(dryRun.status, 0, 'Dry run execution exits with 0');
  let jsExists = false;
  let jsonExists = false;
  try {
    readFileSync(dryJsPath);
    jsExists = true;
  } catch {
    jsExists = false;
  }
  try {
    readFileSync(dryJsonPath);
    jsonExists = true;
  } catch {
    jsonExists = false;
  }
  eq(jsExists, false, 'Dry run does not create output JS file');
  eq(jsonExists, false, 'Dry run does not create output JSON file');
} finally {
  rmSync(dryFixtureDir, { recursive: true, force: true });
}

const success = finishSuite('Data Pipeline & Ingestion');
process.exit(success ? 0 : 1);
