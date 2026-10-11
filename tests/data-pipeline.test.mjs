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

// --- Test 6: Pipeline Name Normalization & Caller Imports (R23) ---
const normCases = [
  ['Patrick Mahomes II', 'patrick mahomes'],
  ['Kenneth Walker III', 'kenneth walker'],
  ['Marvin Harrison Jr.', 'marvin harrison'],
  ['Steve Smith Sr.', 'steve smith'],
  ['John Smith IV', 'john smith'],
  ['Robert Griffin V', 'robert griffin'],
  ["Ja'Marr Chase", 'jamarr chase'],
  ['A.J. Brown', 'aj brown'],
  ['De’Von Achane', 'devon achane'],
  ['Amon-Ra St. Brown', 'amonra st brown'],
  ['  C.J.   Stroud,  Jr.  ', 'cj stroud'],
  ['Kaimi Fairbairn', 'kaimi fairbairn'],
];

const normScript = `
import importlib
import json
import os
import sys
from scripts.names_util import norm_name as pkg_norm
sys.path.insert(0, os.path.abspath("scripts"))
import names_util as direct_names_util

# Verify all callers import norm_name successfully in package and direct modes
from scripts.fetch_injuries import norm_name as pkg_inj_norm
from scripts.fetch_depth_charts import norm_name as pkg_depth_norm
from scripts.merge_data import norm_name as pkg_merge_norm
from scripts.patch_extras import norm_name as pkg_extras_norm

direct_norm = direct_names_util.norm_name
direct_callers = [importlib.import_module(name).norm_name for name in ["fetch_injuries", "fetch_depth_charts", "merge_data", "patch_extras"]]

cases = json.loads(sys.argv[1])
results = []
for raw, expected in cases:
    pkg_val = pkg_norm(raw)
    direct_val = direct_norm(raw)
    inj_val = pkg_inj_norm(raw)
    depth_val = pkg_depth_norm(raw)
    merge_val = pkg_merge_norm(raw)
    extras_val = pkg_extras_norm(raw)
    results.append({
        "raw": raw,
        "expected": expected,
        "pkg_val": pkg_val,
        "direct_val": direct_val,
        "all_match": pkg_val == direct_val == inj_val == depth_val == merge_val == extras_val == expected and all(fn(raw) == expected for fn in direct_callers)
    })

print(json.dumps(results))
`;

const normProc = spawnSync('python', ['-c', normScript, JSON.stringify(normCases)], {
  encoding: 'utf-8',
  cwd: process.cwd(),
});
eq(normProc.status, 0, `norm_name test script exits with 0 (${normProc.stderr || ''})`);
if (normProc.status === 0) {
  const parsedNorm = JSON.parse(normProc.stdout);
  for (const item of parsedNorm) {
    eq(
      item.pkg_val,
      item.expected,
      `norm_name correctly normalizes "${item.raw}" -> "${item.expected}"`,
    );
    eq(item.all_match, true, `All callers and import modes match expected for "${item.raw}"`);
  }
}

// --- Test 7: Merge Data Duplication, Precedence, Tied Ranks & Byes (R26) ---
const mergeFixtureDir = mkdtempSync(join(tmpdir(), 'fantasy-drafter-merge-'));
const mergeInputPath = join(mergeFixtureDir, 'workflow_input.json');

const mockWorkflowPayload = {
  result: {
    dynastySF: {
      players: [
        // Tied best rank (rank 1), testing stable input order preservation
        { name: 'Alpha Player Jr.', rank: 1, team: 'KC', pos: 'WR', age: 24 },
        { name: 'Beta Player II', rank: 1, team: 'BUF', pos: 'RB', age: 25 },
        // Normalized duplicate with differing casing/punctuation and conflicting positions/teams
        { name: 'A.J. Multi-Source', rank: 10, team: 'TEN', pos: 'WR', age: 26 },
        { name: "AJ Multi'Source", rank: 99 },
        // Non-QB missing dynSF should borrow dyn1QB, but QB should never borrow
        { name: 'Charlie QB', rank: null, team: 'BAL', pos: 'QB' },
        { name: 'Delta TE', rank: null, team: 'SF', pos: 'TE' },
      ],
      sourceUrls: ['https://example.com/dyn-sf'],
    },
    dynasty1QB: {
      players: [
        { name: 'A.J. Multi-Source', rank: 12, team: 'PHI', pos: 'TE' },
        { name: 'Charlie QB', rank: 5, team: 'BAL', pos: 'QB' },
        { name: 'Delta TE', rank: 8, team: 'SF', pos: 'TE' },
      ],
      sourceUrls: ['https://example.com/dyn-1qb'],
    },
    redraft: {
      players: [
        // Duplicate entry for AJ Multi-Source in redraft; redraft pos priority breaks ties
        { name: "AJ Multi'Source", rank: 8, team: 'PHI', pos: 'TE' },
      ],
      sourceUrls: ['https://example.com/redraft'],
    },
    adp: {
      players: [
        { name: 'Alpha Player', adp: 5 },
        { name: 'AJ MultiSource', adp: 20, pos: 'WR' },
      ],
      sourceUrls: ['https://example.com/adp'],
    },
    rookies: {
      players: [{ name: 'Beta Player', age: 25 }],
      sourceUrls: ['https://example.com/rookies'],
    },
    byes: {
      teams: [
        { abbr: 'KC', week: 6 },
        { abbr: 'BUF', week: 12 },
        { abbr: 'PHI', week: 5 },
        { abbr: 'SF', week: 9 },
      ],
      sourceUrls: ['https://example.com/byes'],
    },
  },
};

writeFileSync(mergeInputPath, JSON.stringify(mockWorkflowPayload, null, 2), 'utf-8');

const mergeScript = join(process.cwd(), 'scripts', 'merge_data.py');
try {
  const mergeRun = spawnSync('python', [mergeScript, mergeInputPath], {
    encoding: 'utf-8',
    cwd: mergeFixtureDir,
  });
  eq(mergeRun.status, 0, `merge_data.py execution exits with 0 (${mergeRun.stderr || ''})`);

  const mergedJsContent = readFileSync(join(mergeFixtureDir, 'players-data.js'), 'utf-8');

  const sandbox = { window: {} };
  runInNewContext(mergedJsContent, sandbox);
  const mergedData = sandbox.window.DRAFT_DATA;

  eq(mergedData.byes.KC, 6, 'byes map contains KC: 6');
  eq(mergedData.byes.BUF, 12, 'byes map contains BUF: 12');
  eq(mergedData.byes.PHI, 5, 'byes map contains PHI: 5');
  eq(mergedData.sources.dynastySF[0], 'https://example.com/dyn-sf', 'dynastySF source preserved');

  const players = mergedData.players;
  eq(
    players.map((player) => player.name),
    ['Alpha Player Jr.', 'Beta Player II', 'A.J. Multi-Source', 'Delta TE'],
    'Normalized duplicates merge once and tied ranks retain source order',
  );

  // Check stable sort on tied ranks (both rank 1; Alpha Player Jr. appeared before Beta Player II)
  eq(
    players[0].name,
    'Alpha Player Jr.',
    'Tied rank 1 preserves source input order for Alpha Player',
  );
  eq(players[0].pos, 'WR', 'Alpha Player pos is WR');
  eq(players[0].team, 'KC', 'Alpha Player team is KC');
  eq(players[0].bye, 6, 'Alpha Player bye is 6');
  eq(players[0].dynSF, 1, 'Alpha Player dynSF is 1');
  eq(players[0].adp, 5, 'Alpha Player adp is 5');
  eq(players[0].rookie, false, 'Alpha Player is not rookie');

  eq(players[1].name, 'Beta Player II', 'Tied rank 1 preserves source input order for Beta Player');
  eq(players[1].pos, 'RB', 'Beta Player pos is RB');
  eq(players[1].team, 'BUF', 'Beta Player team is BUF');
  eq(players[1].bye, 12, 'Beta Player bye is 12');
  eq(players[1].dynSF, 1, 'Beta Player dynSF is 1');
  eq(players[1].rookie, true, 'Beta Player flagged as rookie via matching norm_name in rookies');

  // Check normalized duplicate merge
  const aj = players.find((p) => p.name === 'A.J. Multi-Source');
  assert(Boolean(aj), 'Normalized duplicates folded into single record for A.J. Multi-Source');
  eq(aj.dynSF, 10, 'A.J. Multi-Source dynSF from dynastySF source');
  eq(aj.dyn1QB, 12, 'A.J. Multi-Source dyn1QB from dynasty1QB source');
  eq(aj.redraft, 8, 'A.J. Multi-Source redraft from redraft source');
  eq(aj.pos, 'TE', 'Redraft position priority resolves the WR/TE vote tie');
  // Majority team: PHI (2 votes from dynasty1QB and redraft) vs TEN (1 vote from dynastySF) -> PHI
  eq(aj.team, 'PHI', 'Team voting selects majority PHI over TEN');
  eq(aj.bye, 5, 'A.J. Multi-Source receives PHI bye 5');

  // Check superflex fallback borrowing:
  // Delta TE (non-QB) has dynSF=null and dyn1QB=8 -> dynSF borrowed as 8
  const delta = players.find((p) => p.name === 'Delta TE');
  assert(Boolean(delta), 'Delta TE present in output');
  eq(delta.dynSF, 8, 'Non-QB missing dynSF borrows dyn1QB');
  eq(delta.dyn1QB, 8, 'Delta TE dyn1QB is 8');
  eq(delta.team, 'SF', 'Delta TE team is SF');
  eq(delta.bye, 9, 'Delta TE bye is 9');

  // Charlie QB has dynSF=null, redraft=null, adp=null -> filtered out of out (not superflex ranked and QB never borrows)
  const charlie = players.find((p) => p.name === 'Charlie QB');
  eq(
    charlie,
    undefined,
    'QB missing dynSF never borrows dyn1QB and is filtered out if unranked otherwise',
  );
} finally {
  rmSync(mergeFixtureDir, { recursive: true, force: true });
}

const success = finishSuite('Data Pipeline & Ingestion');
process.exit(success ? 0 : 1);
