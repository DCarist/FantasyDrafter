// Test suite for Data Pipeline & Ingestion
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import {
  assert,
  eq,
  finishSuite,
  printSuiteHeader,
  resetFailures,
  runPythonJson,
} from './test-helper.mjs';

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

// --- Test 8: Contract A Python Injury Normalizer & Duration Adjustment Boundaries ---
const test8Result = runPythonJson(`
import json
from datetime import date
from scripts import injury_util as iu

as_of_fixed = date(2026, 10, 11)

norm_cases = {
    "out_upper": iu.normalize_injury_status("OUT"),
    "out_lower": iu.normalize_injury_status("out"),
    "out_code": iu.normalize_injury_status("o"),
    "ir_full": iu.normalize_injury_status("Injured Reserve"),
    "ir_underscore": iu.normalize_injury_status("INJURED_RESERVE"),
    "q_abbr": iu.normalize_injury_status("q"),
    "q_full": iu.normalize_injury_status("Questionable"),
    "d_abbr": iu.normalize_injury_status("D"),
    "d_full": iu.normalize_injury_status("Doubtful"),
    "pup_full": iu.normalize_injury_status("Physically Unable to Perform"),
    "pup_abbr": iu.normalize_injury_status("PUP"),
    "susp_abbr": iu.normalize_injury_status("SUSP"),
    "susp_full": iu.normalize_injury_status("Suspension"),
    "p_abbr": iu.normalize_injury_status("P"),
    "p_full": iu.normalize_injury_status("Probable"),
    "active": iu.normalize_injury_status("Active"),
    "healthy": iu.normalize_injury_status("Healthy"),
    "normal": iu.normalize_injury_status("Normal"),
    "clear": iu.normalize_injury_status("CLEAR"),
    "unknown_illness": iu.normalize_injury_status("Illness"),
    "unknown_day_to_day": iu.normalize_injury_status("Day-To-Day"),
    "dict_status_wins": iu.normalize_injury_status({"status": "Out", "code": "Q"}),
    "dict_healthy_wins": iu.normalize_injury_status({"status": "Active", "code": "O"}),
    "dict_code_fallback": iu.normalize_injury_status({"status": "Hamstring", "code": "O"}),
    "dict_provider_status": iu.normalize_injury_status({"name": "Active", "type": "day-to-day"}),
}

adj_cases = {
    "healthy": iu.injury_adjustment(None, as_of=as_of_fixed),
    "unknown": iu.injury_adjustment("Illness", as_of=as_of_fixed),
    "probable": iu.injury_adjustment("PROBABLE", as_of=as_of_fixed),
    "questionable": iu.injury_adjustment("QUESTIONABLE", as_of=as_of_fixed),
    "doubtful": iu.injury_adjustment("DOUBTFUL", as_of=as_of_fixed),
    "out_7days": iu.injury_adjustment({"status": "Out", "returnDate": "2026-10-18"}, as_of=as_of_fixed),
    "ir_28days": iu.injury_adjustment({"status": "IR", "returnDate": "2026-11-08"}, as_of=as_of_fixed),
    "out_missing_date": iu.injury_adjustment("OUT", as_of=as_of_fixed),
    "ir_missing_date": iu.injury_adjustment("IR", as_of=as_of_fixed),
    "out_past_date": iu.injury_adjustment({"status": "Out", "returnDate": "2026-10-01"}, as_of=as_of_fixed),
    "ir_invalid_calendar_date": iu.injury_adjustment({"status": "IR", "returnDate": "2026-02-30"}, as_of=date(2026, 2, 1)),
    "out_junk_suffix": iu.injury_adjustment({"status": "Out", "returnDate": "2026-10-18junk"}, as_of=as_of_fixed),
    "distant_date": iu.injury_adjustment({"status": "IR", "returnDate": "2027-01-03"}, as_of=as_of_fixed),
    "w16_ir_past_w18": iu.injury_adjustment({"status": "IR", "returnDate": "2027-01-16"}, as_of=date(2026, 12, 27)),
    "w16_ir_sentinel": iu.injury_adjustment({"status": "IR", "returnDate": "2027-02-15"}, as_of=date(2026, 12, 27)),
    "w16_ir_missing": iu.injury_adjustment("IR", as_of=date(2026, 12, 27)),
    "w16_ir_1wk": iu.injury_adjustment({"status": "IR", "returnDate": "2027-01-03"}, as_of=date(2026, 12, 27)),
    "w16_out_2wk": iu.injury_adjustment({"status": "OUT", "returnDate": "2027-01-10"}, as_of=date(2026, 12, 27)),
    "preseason_ir_sentinel": iu.injury_adjustment({"status": "IR", "returnDate": "2027-02-15"}, as_of=date(2026, 8, 20)),
}

helpers = {
    "is_healthy_active": iu.is_healthy_status("Active"),
    "is_healthy_out": iu.is_healthy_status("Out"),
    "is_healthy_none": iu.is_healthy_status(None),
    "is_unavail_ir": iu.is_unavailable_status("IR"),
    "is_unavail_q": iu.is_unavailable_status("QUESTIONABLE"),
}

print(json.dumps({"norm": norm_cases, "adj": adj_cases, "helpers": helpers}))
`);

eq(test8Result.norm.out_upper, 'OUT', 'normalize_injury_status recognizes uppercase OUT');
eq(test8Result.norm.out_lower, 'OUT', 'normalize_injury_status recognizes lowercase out');
eq(test8Result.norm.out_code, 'OUT', 'normalize_injury_status recognizes code O');
eq(test8Result.norm.ir_full, 'IR', 'normalize_injury_status recognizes Injured Reserve');
eq(test8Result.norm.ir_underscore, 'IR', 'normalize_injury_status recognizes INJURED_RESERVE');
eq(test8Result.norm.q_abbr, 'QUESTIONABLE', 'normalize_injury_status recognizes Q');
eq(test8Result.norm.q_full, 'QUESTIONABLE', 'normalize_injury_status recognizes Questionable');
eq(test8Result.norm.d_abbr, 'DOUBTFUL', 'normalize_injury_status recognizes D');
eq(test8Result.norm.d_full, 'DOUBTFUL', 'normalize_injury_status recognizes Doubtful');
eq(
  test8Result.norm.pup_full,
  'PUP',
  'normalize_injury_status recognizes Physically Unable to Perform',
);
eq(test8Result.norm.pup_abbr, 'PUP', 'normalize_injury_status recognizes PUP');
eq(test8Result.norm.susp_abbr, 'SUSPENDED', 'normalize_injury_status recognizes SUSP');
eq(test8Result.norm.susp_full, 'SUSPENDED', 'normalize_injury_status recognizes Suspension');
eq(test8Result.norm.p_abbr, 'PROBABLE', 'normalize_injury_status recognizes P');
eq(test8Result.norm.p_full, 'PROBABLE', 'normalize_injury_status recognizes Probable');
eq(test8Result.norm.active, null, 'normalize_injury_status maps Active to null');
eq(test8Result.norm.healthy, null, 'normalize_injury_status maps Healthy to null');
eq(test8Result.norm.normal, null, 'normalize_injury_status maps Normal to null');
eq(test8Result.norm.clear, null, 'normalize_injury_status maps CLEAR to null');
eq(test8Result.norm.unknown_illness, null, 'normalize_injury_status maps unknown Illness to null');
eq(test8Result.norm.unknown_day_to_day, null, 'normalize_injury_status maps Day-To-Day to null');
eq(test8Result.norm.dict_status_wins, 'OUT', 'Dict explicit status wins over contradictory code');
eq(
  test8Result.norm.dict_healthy_wins,
  null,
  'Dict explicit healthy status wins over contradictory code',
);
eq(
  test8Result.norm.dict_code_fallback,
  'OUT',
  'Dict unmapped status falls back to recognized code',
);
eq(
  test8Result.norm.dict_provider_status,
  null,
  'Dict provider status object with Active yields null',
);

eq(
  test8Result.adj.healthy,
  { status: null, estimatedWeeks: 0, outForSeason: false, redraftPenalty: 0, dynastyPenalty: 0 },
  'Healthy adjustment yields 0 penalties',
);
eq(
  test8Result.adj.unknown,
  { status: null, estimatedWeeks: 0, outForSeason: false, redraftPenalty: 0, dynastyPenalty: 0 },
  'Unknown adjustment yields 0 penalties',
);
eq(
  test8Result.adj.probable,
  {
    status: 'PROBABLE',
    estimatedWeeks: 0,
    outForSeason: false,
    redraftPenalty: 0,
    dynastyPenalty: 0,
  },
  'Probable yields 0 penalties',
);
eq(
  test8Result.adj.questionable,
  {
    status: 'QUESTIONABLE',
    estimatedWeeks: 0,
    outForSeason: false,
    redraftPenalty: 0.02,
    dynastyPenalty: 0.005,
  },
  'Questionable yields 0.02 redraft / 0.005 dynasty penalty',
);
eq(
  test8Result.adj.doubtful,
  {
    status: 'DOUBTFUL',
    estimatedWeeks: 0,
    outForSeason: false,
    redraftPenalty: 0.04,
    dynastyPenalty: 0.01,
  },
  'Doubtful yields 0.04 redraft / 0.01 dynasty penalty',
);
eq(
  test8Result.adj.out_7days,
  {
    status: 'OUT',
    estimatedWeeks: 1,
    outForSeason: false,
    redraftPenalty: 0.05,
    dynastyPenalty: 0.0125,
  },
  'OUT return 7 days after as_of yields 1 week / 0.05 redraft / 0.0125 dynasty',
);
eq(
  test8Result.adj.ir_28days,
  {
    status: 'IR',
    estimatedWeeks: 4,
    outForSeason: false,
    redraftPenalty: 0.2,
    dynastyPenalty: 0.05,
  },
  'IR return 28 days after as_of yields 4 weeks / 0.20 redraft / 0.05 dynasty',
);
eq(
  test8Result.adj.out_missing_date,
  {
    status: 'OUT',
    estimatedWeeks: 1,
    outForSeason: false,
    redraftPenalty: 0.05,
    dynastyPenalty: 0.0125,
  },
  'OUT missing date assumption is 1 week',
);
eq(
  test8Result.adj.ir_missing_date,
  {
    status: 'IR',
    estimatedWeeks: 4,
    outForSeason: false,
    redraftPenalty: 0.2,
    dynastyPenalty: 0.05,
  },
  'IR missing date assumption is 4 weeks',
);
eq(
  test8Result.adj.out_past_date,
  {
    status: 'OUT',
    estimatedWeeks: 1,
    outForSeason: false,
    redraftPenalty: 0.05,
    dynastyPenalty: 0.0125,
  },
  'OUT past date falls back to 1 week assumption',
);
eq(
  test8Result.adj.ir_invalid_calendar_date,
  {
    status: 'IR',
    estimatedWeeks: 4,
    outForSeason: false,
    redraftPenalty: 0.2,
    dynastyPenalty: 0.05,
  },
  'IR invalid calendar date (Feb 30) falls back to 4 weeks assumption',
);
eq(
  test8Result.adj.out_junk_suffix,
  {
    status: 'OUT',
    estimatedWeeks: 1,
    outForSeason: false,
    redraftPenalty: 0.05,
    dynastyPenalty: 0.0125,
  },
  'OUT junk date suffix falls back to 1 week assumption',
);
eq(
  test8Result.adj.distant_date,
  {
    status: 'IR',
    estimatedWeeks: 12,
    outForSeason: false,
    redraftPenalty: 0.6,
    dynastyPenalty: 0.15,
  },
  'Distant date absence (12 of 14 weeks) yields 0.60 redraft and 0.15 dynasty',
);
eq(
  test8Result.adj.w16_ir_past_w18,
  {
    status: 'IR',
    estimatedWeeks: 3,
    outForSeason: true,
    redraftPenalty: 0.9,
    dynastyPenalty: 0.15,
  },
  'Week 16 IR returnDate past Week 18 triggers outForSeason 0.90/0.15 penalties',
);
eq(
  test8Result.adj.w16_ir_sentinel,
  {
    status: 'IR',
    estimatedWeeks: 8,
    outForSeason: true,
    redraftPenalty: 0.9,
    dynastyPenalty: 0.15,
  },
  'Week 16 IR season-ending sentinel triggers outForSeason 0.90/0.15 penalties',
);
eq(
  test8Result.adj.w16_ir_missing,
  {
    status: 'IR',
    estimatedWeeks: 4,
    outForSeason: true,
    redraftPenalty: 0.9,
    dynastyPenalty: 0.15,
  },
  'Week 16 IR missing returnDate (4 >= 3 remaining) triggers outForSeason 0.90/0.15 penalties',
);
eq(
  test8Result.adj.w16_ir_1wk,
  {
    status: 'IR',
    estimatedWeeks: 1,
    outForSeason: false,
    redraftPenalty: 0.2167,
    dynastyPenalty: 0.0542,
  },
  'Week 16 IR 1-week return (1 of 3 remaining) yields 0.2167/0.0542 penalties',
);
eq(
  test8Result.adj.w16_out_2wk,
  {
    status: 'OUT',
    estimatedWeeks: 2,
    outForSeason: false,
    redraftPenalty: 0.4333,
    dynastyPenalty: 0.1083,
  },
  'Week 16 OUT 2-week return (2 of 3 remaining) yields 0.4333/0.1083 penalties',
);
eq(
  test8Result.adj.preseason_ir_sentinel,
  {
    status: 'IR',
    estimatedWeeks: 26,
    outForSeason: true,
    redraftPenalty: 0.9,
    dynastyPenalty: 0.15,
  },
  'Preseason IR season-ending sentinel triggers outForSeason 0.90/0.15 penalties',
);

eq(test8Result.helpers.is_healthy_active, true, 'is_healthy_status identifies Active as true');
eq(test8Result.helpers.is_healthy_out, false, 'is_healthy_status identifies Out as false');
eq(test8Result.helpers.is_healthy_none, false, 'is_healthy_status identifies None as false');
eq(test8Result.helpers.is_unavail_ir, true, 'is_unavailable_status identifies IR as true');
eq(
  test8Result.helpers.is_unavail_q,
  false,
  'is_unavailable_status identifies Questionable as false',
);

// --- Test 9: Ingestion Precedence, Achane Roster Fallback & Generic Day-To-Day Handling (R2) ---
const test9Result = runPythonJson(`
import json
from scripts import fetch_injuries as fi

data = {
    "injuriesUpdated": "2026-10-01",
    "players": [
        {"name": "Hollywood Brown", "team": "KC", "pos": "WR", "injury": None},
        {"name": "De'Von Achane", "team": "MIA", "pos": "RB", "injury": None},
        {"name": "Nico Collins", "team": "HOU", "pos": "WR", "injury": {
            "status": "IR", "code": "IR", "date": "2026-09-20", "source": "espn_injuries", "asOf": "2026-10-01T10:00:00Z"
        }},
    ],
    "depthCharts": {
        "KC": {
            "wr": {"wr1": [{"name": "Hollywood Brown", "playerId": 0, "espnId": "4241389", "injury": None}]}
        },
        "MIA": {
            "rb": [{"name": "De'Von Achane", "playerId": 1, "espnId": "4429160", "injury": None}]
        },
        "HOU": {
            "wr": {"wr1": [{"name": "Nico Collins", "playerId": 2, "espnId": "4361529", "injury": None}]}
        }
    }
}

mock_aggregate = {
    "injuries": [
        {
            "team": {"abbreviation": "KC"},
            "injuries": [
                {
                    "athlete": {"id": "4241389", "displayName": "Hollywood Brown", "team": {"abbreviation": "KC"}},
                    "status": "Out",
                    "details": {"type": "Shoulder", "detail": "Dislocated shoulder", "returnDate": "2026-10-18"},
                    "date": "2026-10-10T12:00Z"
                }
            ]
        },
        {
            "team": {"abbreviation": "HOU"},
            "injuries": [
                {
                    "athlete": {"id": "4361529", "displayName": "Nico Collins", "team": {"abbreviation": "HOU"}},
                    "status": "Active",
                    "date": "2026-10-11T09:00Z"
                }
            ]
        }
    ]
}

mock_rosters = {
    "MIA": {
        "athletes": [
            {
                "items": [
                    {
                        "id": "4429160",
                        "displayName": "De'Von Achane",
                        "status": {"name": "Day-To-Day", "type": "day-to-day"},
                        "injuries": [
                            {
                                "status": "Injured Reserve",
                                "date": "2026-09-28T20:10Z"
                            }
                        ]
                    }
                ]
            }
        ]
    }
}

mock_roster_by_code = {
    "mia": mock_rosters["MIA"],
    "kc": {"athletes": []},
    "hou": {"athletes": []},
}

fi.fetch_espn_injuries = lambda: mock_aggregate
fi.fetch_espn_roster = lambda code: mock_roster_by_code.get(code.lower(), {"athletes": []})

fi.sync_injuries_into_data(data, verbose=False)
print(json.dumps({
    "players": data["players"],
    "depthCharts": data["depthCharts"],
    "injuriesUpdated": data["injuriesUpdated"]
}))
`);

// Hollywood Brown (playerId 0): aggregate Out applied to player and KC depth chart
eq(test9Result.players[0].injury.status, 'OUT', 'Hollywood Brown receives OUT from aggregate feed');
eq(
  test9Result.players[0].injury.source,
  'espn_injuries',
  'Hollywood Brown injury source is espn_injuries',
);
eq(
  test9Result.depthCharts.KC.wr.wr1[0].injury.status,
  'OUT',
  'KC depth chart preserves playerId 0 and receives OUT',
);

// Nico Collins: aggregate Active clears prior IR
eq(test9Result.players[2].injury, null, 'Nico Collins prior IR cleared by aggregate Active status');
eq(
  test9Result.depthCharts.HOU.wr.wr1[0].injury,
  null,
  'HOU depth chart Nico Collins injury cleared to null',
);

// De'Von Achane: omitted from aggregate, roster injuries[] IR applied and overrides generic Day-To-Day
assert(Boolean(test9Result.players[1].injury), 'Achane receives injury from roster fallback');
eq(
  test9Result.players[1].injury.status,
  'IR',
  'Achane roster injuries[] IR applied as canonical IR',
);
eq(test9Result.players[1].injury.code, 'IR', 'Achane injury code is IR');
eq(test9Result.players[1].injury.source, 'espn_roster', 'Achane injury source is espn_roster');
eq(
  test9Result.depthCharts.MIA.rb[0].injury.status,
  'IR',
  'MIA depth chart Achane receives reconciled IR',
);

// --- Test 10: Sparse Same-Status Fallback Retains Details vs Status Change Discards Stale Details ---
const test10Result = runPythonJson(`
import json
from scripts import fetch_injuries as fi

data = {
    "injuriesUpdated": "2026-10-01",
    "players": [
        {
            "name": "Player Same",
            "team": "MIA",
            "pos": "RB",
            "injury": {
                "status": "IR",
                "code": "IR",
                "type": "Knee",
                "detail": "Torn MCL",
                "returnDate": "2026-11-15",
                "shortComment": "Placed on IR",
                "longComment": "Out 4-6 weeks",
                "date": "2026-09-28T20:10Z",
                "source": "espn_injuries",
                "asOf": "2026-10-01T12:00:00Z"
            }
        },
        # Player 1: Status changed Questionable -> IR (sparse roster fallback)
        {
            "name": "Player Changed",
            "team": "MIA",
            "pos": "WR",
            "injury": {
                "status": "QUESTIONABLE",
                "code": "Q",
                "type": "Hamstring",
                "detail": "Mild strain",
                "returnDate": "2026-10-18",
                "shortComment": "Questionable for Sunday",
                "longComment": "Limited in practice",
                "date": "2026-10-09T10:00Z",
                "source": "espn_injuries",
                "asOf": "2026-10-01T12:00:00Z"
            }
        },
        # Player 2: Prior IR, roster latest dated entry is Active -> cleared
        {
            "name": "Player Healed",
            "team": "MIA",
            "pos": "TE",
            "injury": {
                "status": "IR",
                "code": "IR",
                "date": "2026-09-20T10:00Z"
            }
        },
        # Player 3: Prior IR, roster has unknown injuries[] entry + generic Active -> preserved!
        {
            "name": "Player Unknown Inj",
            "team": "MIA",
            "pos": "QB",
            "injury": {
                "status": "IR",
                "code": "IR",
                "date": "2026-09-20T10:00Z"
            }
        },
        # Player 4: Aggregate has unknown status, roster has known IR -> roster IR applied!
        {
            "name": "Player Aggregate Unknown",
            "team": "MIA",
            "pos": "PK",
            "injury": None
        }
    ],
    "depthCharts": {}
}

# Aggregate has Player 4 with unknown status "Illness" (must not block roster fallback!)
mock_aggregate = {
    "injuries": [
        {
            "team": {"abbreviation": "MIA"},
            "injuries": [
                {
                    "athlete": {"displayName": "Player Aggregate Unknown", "team": {"abbreviation": "MIA"}},
                    "status": "Illness"
                }
            ]
        }
    ]
}

mock_roster_mia = {
    "athletes": [
        {
            "items": [
                {
                    "displayName": "Player Same",
                    "injuries": [{"status": "Injured Reserve", "date": "2026-10-11T12:00Z"}]
                },
                {
                    "displayName": "Player Changed",
                    "injuries": [{"status": "Injured Reserve", "date": "2026-10-11T12:00Z"}]
                },
                {
                    "displayName": "Player Healed",
                    "injuries": [
                        {"status": "Injured Reserve", "date": "2026-09-20T10:00Z"},
                        {"status": "Active", "date": "2026-10-11T12:00Z"}
                    ]
                },
                {
                    "displayName": "Player Unknown Inj",
                    "status": {"name": "Active"},
                    "injuries": [{"status": "Illness", "date": "2026-10-11T12:00Z"}]
                },
                {
                    "displayName": "Player Aggregate Unknown",
                    "injuries": [{"status": "Injured Reserve", "date": "2026-10-11T12:00Z"}]
                }
            ]
        }
    ]
}

fi.fetch_espn_injuries = lambda: mock_aggregate
fi.fetch_espn_roster = lambda code: mock_roster_mia if code.lower() == "mia" else {"athletes": []}

fi.sync_injuries_into_data(data, verbose=False)
print(json.dumps(data["players"]))
`);

const playerSame = test10Result[0];
eq(playerSame.injury.status, 'IR', 'Player Same confirmed as IR');
eq(playerSame.injury.type, 'Knee', 'Sparse roster same-status retains existing type diagnosis');
eq(playerSame.injury.detail, 'Torn MCL', 'Sparse roster same-status retains existing detail');
eq(
  playerSame.injury.returnDate,
  '2026-11-15',
  'Sparse roster same-status retains existing returnDate',
);
eq(
  playerSame.injury.shortComment,
  'Placed on IR',
  'Sparse roster same-status retains existing comment',
);
eq(playerSame.injury.source, 'espn_roster', 'Player Same source updated to espn_roster');
assert(
  playerSame.injury.asOf !== '2026-10-01T12:00:00Z',
  'Player Same asOf updated to fresh observation timestamp',
);

const playerChanged = test10Result[1];
eq(playerChanged.injury.status, 'IR', 'Player Changed status updated to IR');
eq(playerChanged.injury.type, '', 'Status change does not reuse stale diagnosis');
eq(playerChanged.injury.detail, '', 'Status change does not reuse stale detail');
eq(playerChanged.injury.returnDate, '', 'Status change does not reuse stale returnDate');
eq(playerChanged.injury.shortComment, '', 'Status change does not reuse stale comment');
eq(playerChanged.injury.source, 'espn_roster', 'Player Changed source updated to espn_roster');

const playerHealed = test10Result[2];
eq(playerHealed.injury, null, 'Latest Active entry in injuries[] clears prior IR');

const playerUnknownInj = test10Result[3];
assert(Boolean(playerUnknownInj.injury), 'Prior IR preserved when injuries[] has unknown entries');
eq(
  playerUnknownInj.injury.status,
  'IR',
  'Generic Active does not clear prior IR when injuries[] contains unknown entry',
);

const playerAggUnknown = test10Result[4];
assert(
  Boolean(playerAggUnknown.injury),
  'Player with unknown aggregate status receives roster fallback',
);
eq(
  playerAggUnknown.injury.status,
  'IR',
  'Roster IR resolved for player with unknown aggregate status',
);

// Unknown detailed statuses cannot hide an explicit unavailable roster status.
const genericInjuryFallback = runPythonJson(`
import json
from unittest.mock import patch
from scripts import fetch_injuries as fi

cases = [
    ("Generic Out", "Out", None),
    ("Generic IR", {"name": "Injured Reserve"}, None),
    ("Generic Active", "Active", {"status": "IR", "code": "IR"}),
    ("Dated Healthy", "Out", {"status": "IR", "code": "IR"}),
]
data = {
    "players": [
        {"name": name, "team": "MIA", "pos": "WR", "injury": old}
        for name, _, old in cases
    ],
    "depthCharts": {},
}
athletes = [
    {
        "displayName": name,
        "status": status,
        "injuries": [{"status": "Active", "date": "2026-10-11T12:00Z"}]
        if name == "Dated Healthy" else [{"status": "Illness"}],
    }
    for name, status, _ in cases
]
with patch.object(fi, "fetch_espn_injuries", return_value={"injuries": []}), patch.object(
    fi, "fetch_all_rosters", return_value={"MIA": {"athletes": athletes}}
):
    fi.sync_injuries_into_data(data, verbose=False)
print(json.dumps([p["injury"]["status"] if p["injury"] else None for p in data["players"]]))
`);
eq(
  genericInjuryFallback,
  ['OUT', 'IR', 'IR', null],
  'Generic Out/IR survive unknown details, unknown Active preserves injury, dated healthy wins',
);

// --- Test 11: Provider / Roster Failure Handling & Legacy asOf Retention (Parent IRC Directive) ---
const test11Result = runPythonJson(`
import json
from scripts import fetch_injuries as fi

data = {
    "injuriesUpdated": "2026-10-01",
    "players": [
        # Player 0: MIA legacy player with date -> materializes old injuriesUpdated
        {"name": "Legacy Player A", "team": "MIA", "pos": "RB", "injury": {
            "status": "IR", "code": "IR", "date": "2026-09-25T10:00Z"
        }},
        # Player 1: KC active player -> aggregate confirms Out
        {"name": "Active Player B", "team": "KC", "pos": "WR", "injury": None},
        # Player 2: MIA WR Tyreek Hill (index 0 in depth chart WR1)
        {"name": "Tyreek Hill", "team": "MIA", "pos": "WR", "injury": None},
        # Player 3: MIA WR Jaylen Waddle (index 1 in depth chart WR2, but depth chart playerId was stale 2 pointing to Hill!)
        {"name": "Jaylen Waddle", "team": "MIA", "pos": "WR", "injury": None},
    ],
    "depthCharts": {
        "MIA": {
            "wr": {
                "wr1": [{"name": "Tyreek Hill", "playerId": 2, "espnId": "3116406", "injury": None}],
                # Stale playerId: points to 2 (Tyreek Hill) instead of 3 (Jaylen Waddle)!
                "wr2": [{"name": "Jaylen Waddle", "playerId": 2, "espnId": "4372016", "injury": None}],
            }
        }
    }
}

mock_aggregate = {
    "injuries": [
        {
            "team": {"abbreviation": "KC"},
            "injuries": [
                {
                    "athlete": {"displayName": "Active Player B", "team": {"abbreviation": "KC"}},
                    "status": "Out",
                    "details": {"returnDate": "2026-10-18"}
                }
            ]
        }
    ]
}

# MIA roster fails; KC roster succeeds
fi.fetch_espn_injuries = lambda: mock_aggregate
fi.fetch_espn_roster = lambda code: None if code.lower() == "mia" else {"athletes": []}

fi.sync_injuries_into_data(data, verbose=False)

# Scenario B: Undated legacy record lacking asOf and no old injuriesUpdated (Parent IRC directive 2)
undated_data = {
    # note: NO injuriesUpdated in payload!
    "players": [
        {"name": "Undated Player", "team": "BUF", "injury": {"status": "IR", "code": "IR"}}
    ],
    "depthCharts": {}
}

fi.fetch_espn_injuries = lambda: {
    "injuries": [
        {
            "team": {"abbreviation": "KC"},
            "injuries": [{"athlete": {"displayName": "Other", "team": {"abbreviation": "KC"}}, "status": "Active"}]
        }
    ]
}
fi.fetch_espn_roster = lambda code: {"athletes": []}
fi.sync_injuries_into_data(undated_data, verbose=False)

# Scenario C: Stale depth chart playerId test after reorder
stale_reorder_data = {
    "players": [
        {"name": "Tyreek Hill", "team": "MIA", "pos": "WR", "injury": None},
        {"name": "Jaylen Waddle", "team": "MIA", "pos": "WR", "injury": None},
    ],
    "depthCharts": {
        "MIA": {
            "wr": {
                "wr1": [{"name": "Tyreek Hill", "playerId": 0, "espnId": "3116406", "injury": None}],
                # Stale playerId: 0 points to Tyreek Hill!
                "wr2": [{"name": "Jaylen Waddle", "playerId": 0, "espnId": "4372016", "injury": None}],
            }
        }
    }
}

fi.fetch_espn_injuries = lambda: {"injuries": []}
fi.fetch_espn_roster = lambda code: {
    "athletes": [
        {"items": [
            {"id": "4372016", "displayName": "Jaylen Waddle", "injuries": [{"status": "Out", "returnDate": "2026-10-18"}]}
        ]}
    ]
} if code.lower() == "mia" else {"athletes": []}

fi.sync_injuries_into_data(stale_reorder_data, verbose=False)

# Scenario D: All providers fail -> existing state and injuriesUpdated preserved
all_fail_data = {
    "injuriesUpdated": "2026-10-01",
    "players": [
        {"name": "Preserved Player", "team": "DET", "injury": {"status": "IR", "code": "IR", "asOf": "2026-10-01T12:00:00Z"}}
    ],
    "depthCharts": {}
}
fi.fetch_espn_injuries = lambda: None
fi.fetch_espn_roster = lambda code: None
res_fail = fi.sync_injuries_into_data(all_fail_data, verbose=False)

print(json.dumps({
    "partial": {
        "injuriesUpdated": data["injuriesUpdated"],
        "playerA_injury": data["players"][0]["injury"],
        "playerB_injury": data["players"][1]["injury"]
    },
    "undated": undated_data["players"][0]["injury"],
    "stale_reorder": {
        "hill_injury": stale_reorder_data["players"][0]["injury"],
        "waddle_injury": stale_reorder_data["players"][1]["injury"],
        "depth_wr1_injury": stale_reorder_data["depthCharts"]["MIA"]["wr"]["wr1"][0]["injury"],
        "depth_wr2_injury": stale_reorder_data["depthCharts"]["MIA"]["wr"]["wr2"][0]["injury"],
    },
    "all_fail": {
        "matched": res_fail,
        "injuriesUpdated": all_fail_data["injuriesUpdated"],
        "player_injury": all_fail_data["players"][0]["injury"]
    }
}))
`);

const partial = test11Result.partial;
eq(partial.playerA_injury.status, 'IR', 'Failed MIA roster preserves Player A prior IR status');
eq(
  partial.playerA_injury.asOf,
  '2026-10-01',
  'Retained legacy record lacking asOf materializes asOf from old injuriesUpdated, not today',
);
assert(
  partial.playerB_injury.asOf !== '2026-10-01',
  'Freshly confirmed Player B receives today timestamp',
);

const undatedInj = test11Result.undated;
eq(
  undatedInj.asOf,
  null,
  'Undated retained legacy injury lacking asOf and old injuriesUpdated materializes asOf: None',
);

const staleReorder = test11Result.stale_reorder;
eq(
  staleReorder.hill_injury,
  null,
  'Stale depth chart playerId 0 does NOT assign Waddle injury to Hill',
);
assert(
  Boolean(staleReorder.waddle_injury),
  'Waddle receives injury despite stale depth playerId 0',
);
eq(staleReorder.waddle_injury.status, 'OUT', 'Waddle receives OUT');
eq(staleReorder.depth_wr1_injury, null, 'Depth WR1 Hill injury remains null');
assert(Boolean(staleReorder.depth_wr2_injury), 'Depth WR2 Waddle carries reconciled OUT injury');
eq(staleReorder.depth_wr2_injury.status, 'OUT', 'Depth WR2 Waddle injury status is OUT');

const allFail = test11Result.all_fail;
eq(allFail.matched, 0, 'All-failed sync returns 0 matched');
eq(allFail.injuriesUpdated, '2026-10-01', 'All-failed sync does not advance injuriesUpdated');
eq(
  allFail.player_injury.status,
  'IR',
  'All-failed sync completely preserves existing player injury',
);

// --- Test 12: Identity Collisions, Ambiguity Refusal & Cross-Team Isolation ---
const test12Result = runPythonJson(`
import json
from scripts import fetch_injuries as fi

data = {
    "injuriesUpdated": "2026-10-01",
    "players": [
        {"name": "Josh Allen", "team": "BUF", "pos": "QB", "injury": None},
        {"name": "Josh Allen", "team": "JAX", "pos": "DE", "injury": None},
        {"name": "David Johnson", "team": "NYG", "pos": "RB", "injury": None},
        {"name": "David Johnson", "team": "NYG", "pos": "CB", "injury": None},
    ],
    "depthCharts": {}
}

mock_aggregate = {
    "injuries": [
        {
            "team": {"abbreviation": "BUF"},
            "injuries": [
                {
                    "athlete": {"displayName": "Josh Allen", "team": {"abbreviation": "BUF"}},
                    "status": "Questionable"
                }
            ]
        },
        {
            "team": {"abbreviation": "NYG"},
            "injuries": [
                {
                    "athlete": {"displayName": "David Johnson", "team": {"abbreviation": "NYG"}},
                    "status": "Out"
                }
            ]
        }
    ]
}

fi.fetch_espn_injuries = lambda: mock_aggregate
fi.fetch_espn_roster = lambda code: {"athletes": []}
fi.sync_injuries_into_data(data, verbose=False)

print(json.dumps(data["players"]))
`);

const bufAllen = test12Result[0];
const jaxAllen = test12Result[1];
eq(bufAllen.injury.status, 'QUESTIONABLE', 'BUF Josh Allen receives Questionable injury');
eq(jaxAllen.injury, null, 'JAX Josh Allen untouched (no cross-team matching)');

const nygJohnson1 = test12Result[2];
const nygJohnson2 = test12Result[3];
eq(
  nygJohnson1.injury,
  null,
  'Ambiguous NYG David Johnson (RB) refused without unique position match',
);
eq(
  nygJohnson2.injury,
  null,
  'Ambiguous NYG David Johnson (CB) refused without unique position match',
);

// --- Test 13: Actual Offline Ranking Updater Last-Good Retention (Contract B & R2) ---
const offlineUpdaterFixtureDir = mkdtempSync(join(tmpdir(), 'fantasy-drafter-updater-offline-'));
try {
  const mockEcrCsv = `player,pos,team,bye,page_type,ecr
Alpha RB,RB,DET,6,redraft-overall,1.0
Beta WR,WR,DET,6,redraft-overall,2.0
`;
  const mockValuesCsv = `player,age,draft_year,ecr_1qb,ecr_2qb
Alpha RB,24.0,2023,1.0,1.0
Beta WR,25.0,2022,2.0,2.0
`;
  const mockSheetCsv = `Col0,Col1,Col2,Col3,Col4,Col5,Col6,Col7,Col8,Col9,Col10,Col11,Col12,Col13,Col14,Col15,Col16,Col17,Col18
header,,,,,,,,,,,,,,,,,,
Alpha RB,RB,DET,,,,,,,,,100,50,,,,,,,
Beta WR,WR,DET,,,,,,,,,90,45,,,,,,,
`;

  const existingDataset = {
    generated: '2026-10-01',
    injuriesUpdated: '2026-10-05',
    players: [
      {
        name: 'Alpha RB',
        pos: 'RB',
        team: 'DET',
        bye: 6,
        dynSF: 1.0,
        dyn1QB: 1.0,
        redraft: 1.0,
        injury: {
          status: 'IR',
          code: 'IR',
          type: 'Knee',
          detail: 'Meniscus',
          returnDate: '2026-11-01',
          source: 'espn_injuries',
          asOf: '2026-10-05T14:30:00Z',
        },
      },
      {
        name: 'Beta WR',
        pos: 'WR',
        team: 'DET',
        bye: 6,
        dynSF: 2.0,
        dyn1QB: 2.0,
        redraft: 2.0,
        injury: null,
      },
    ],
    schedules: {},
    byes: { DET: 6 },
    depthCharts: {
      DET: {
        rb: [{ name: 'Alpha RB', rank: 1, playerId: 0, espnId: '99901', injury: null }],
        wr: { wr1: [{ name: 'Beta WR', rank: 1, playerId: 1, espnId: '99902', injury: null }] },
      },
    },
  };

  const ecrPath = join(offlineUpdaterFixtureDir, 'ecr.csv');
  const valPath = join(offlineUpdaterFixtureDir, 'val.csv');
  const sheetPath = join(offlineUpdaterFixtureDir, 'sheet.csv');
  const outJsPath = join(offlineUpdaterFixtureDir, 'players-data.js');
  const outJsonPath = join(offlineUpdaterFixtureDir, 'players-data.json');

  writeFileSync(ecrPath, mockEcrCsv, 'utf-8');
  writeFileSync(valPath, mockValuesCsv, 'utf-8');
  writeFileSync(sheetPath, mockSheetCsv, 'utf-8');
  writeFileSync(
    outJsPath,
    `window.DRAFT_DATA = ${JSON.stringify(existingDataset, null, 1)};`,
    'utf-8',
  );

  const updateScript = join('scripts', 'update_rankings.py');
  const offlineBootstrap = `
import os, runpy, sys, urllib.request
attempts = []
def forbid_transport(url, *args, **kwargs):
    attempts.append(str(url))
    raise RuntimeError("Offline updater must not call external transport")
script = sys.argv[1]
sys.argv = sys.argv[1:]
sys.path.insert(0, os.path.dirname(os.path.abspath(script)))
import espn_client
espn_client.fetch_espn_json = forbid_transport
urllib.request.urlopen = forbid_transport
runpy.run_path(script, run_name="__main__")
assert not attempts, f"Offline updater attempted external requests: {attempts}"
`;
  const updateProc = spawnSync(
    'python',
    [
      '-c',
      offlineBootstrap,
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

  eq(updateProc.status, 0, `update_rankings.py --offline succeeds (${updateProc.stderr || ''})`);

  const updatedJson = JSON.parse(readFileSync(outJsonPath, 'utf-8'));
  eq(updatedJson.injuriesUpdated, '2026-10-05', 'Offline updater preserves prior injuriesUpdated');

  const rebuiltAlpha = updatedJson.players.find((p) => p.name === 'Alpha RB');
  assert(Boolean(rebuiltAlpha), 'Rebuilt Alpha RB present in output');
  assert(Boolean(rebuiltAlpha.injury), 'Rebuilt Alpha RB retains injury record');
  eq(rebuiltAlpha.injury.status, 'IR', 'Alpha RB retained status is IR');
  eq(rebuiltAlpha.injury.asOf, '2026-10-05T14:30:00Z', 'Alpha RB retained asOf is preserved');
  eq(rebuiltAlpha.injury.source, 'espn_injuries', 'Alpha RB retained source is preserved');
  eq(rebuiltAlpha.injury.returnDate, '2026-11-01', 'Alpha RB retained returnDate is preserved');

  const rebuiltBeta = updatedJson.players.find((p) => p.name === 'Beta WR');
  assert(Boolean(rebuiltBeta), 'Rebuilt Beta WR present in output');
  eq(rebuiltBeta.injury, null, 'Beta WR injury remains null');

  const detRbAth = updatedJson.depthCharts?.DET?.rb?.[0];
  assert(Boolean(detRbAth), 'Depth chart DET rb exists');
  assert(Boolean(detRbAth.injury), 'Depth chart DET rb carries over reconciled injury');
  eq(detRbAth.injury.status, 'IR', 'Depth chart DET rb injury status is IR');
} finally {
  rmSync(offlineUpdaterFixtureDir, { recursive: true, force: true });
}

const success = finishSuite('Data Pipeline & Ingestion');
process.exit(success ? 0 : 1);
