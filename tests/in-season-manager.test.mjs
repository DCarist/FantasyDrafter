// Test Suite for In-Season Roster Management, Date-Partitioned Snapshots,
// News Aggregation, Waiver Matrix, and Power Rankings
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assert, eq, finishSuite, printSuiteHeader, resetFailures } from './test-helper.mjs';

resetFailures();
printSuiteHeader('In-Season Roster Management & Multi-League Engine');

const tempDir = mkdtempSync(join(tmpdir(), 'fantasy-in-season-manager-'));
const TEST_DB = join(tempDir, 'manager.db');
try {
  // 1. Python In-Season Manager Core Engine & SQLite Verification
  const pyRunner = (script) => {
    const output = execFileSync(process.execPath ? 'python' : 'python3', ['-c', script], {
      encoding: 'utf-8',
      env: { ...process.env, TEST_DB },
    });
    return JSON.parse(output.trim());
  };

  const initAndSeedScript = `
import json, sys, os
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr

mgr.init_db(os.environ["TEST_DB"])
mgr.seed_demo_data(db_path=os.environ["TEST_DB"])
leagues = mgr.get_leagues(db_path=os.environ["TEST_DB"])

print(json.dumps({
    "leagues_count": len(leagues),
    "leagues": leagues
}))
`;

  const res1 = pyRunner(initAndSeedScript);
  eq(res1.leagues_count, 2, 'Seeded exactly 2 leagues (Sleeper + ESPN)');
  assert(
    res1.leagues.some((l) => l.platform === 'sleeper'),
    'Contains Sleeper league',
  );
  assert(
    res1.leagues.some((l) => l.platform === 'espn'),
    'Contains ESPN league',
  );

  // 2. Date-Partitioned Historical Snapshots & Daily Upsert
  const historyScript = `
import json, sys, os
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr

db = os.environ["TEST_DB"]
lid = 'league_demo_sleeper_dynasty'

# Fetch history for Team 1
history = mgr.get_roster_history(lid, '1', db_path=db)

# Fetch latest snapshot
latest_rosters = mgr.get_roster_snapshots(lid, db_path=db)

# Perform same-day upsert test
today = history[-1]["snapshot_date"]
initial_count = len(history)
mgr.save_roster_snapshots(lid, [{"team_id": "12", "points": 999.0, "wins": 5}], snapshot_date=today, db_path=db)
history_after_upsert = mgr.get_roster_history(lid, '12', db_path=db)
updated_team_12 = mgr.get_roster_snapshots(lid, snapshot_date=today, db_path=db)
t12_points = [r["points"] for r in updated_team_12 if r["team_id"] == "12"][0]

print(json.dumps({
    "initial_history_len": initial_count,
    "after_history_len": len(history_after_upsert),
    "updated_points": t12_points,
    "latest_teams_count": len(latest_rosters)
}))
`;

  const res2 = pyRunner(historyScript);
  eq(res2.initial_history_len, 2, 'History tracks multiple dates (Yesterday + Today)');
  eq(res2.after_history_len, 2, 'Same-day refresh upserts in-place without duplicate rows');
  eq(res2.updated_points, 999.0, 'Snapshot data successfully updated on upsert');
  eq(res2.latest_teams_count, 12, 'Latest snapshot retains full 12-team roster');

  // 3. Lineup Optimization & Start/Sit Advice
  const lineupScript = `
import json, sys, os
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr

db = os.environ["TEST_DB"]
lid = 'league_demo_sleeper_dynasty'

team_view = mgr.get_team_view_data(lid, team_id='1', db_path=db)
print(json.dumps({
    "team_id": team_view["team_id"],
    "starters_count": len(team_view["starters"]),
    "bench_count": len(team_view["bench"]),
    "advice": team_view.get("start_sit_advice", []),
    "drop_candidates": team_view.get("drop_candidates", [])
}))
`;

  const res3 = pyRunner(lineupScript);
  eq(res3.team_id, '1', 'Team view resolves requested team');
  assert(res3.starters_count > 0, 'Team view populates starters');
  assert(res3.bench_count > 0, 'Team view populates bench');
  assert(res3.advice.length > 0, 'Start/Sit optimization generates advice for injured starter');
  eq(res3.advice[0].type, 'INJURY_SUB', 'First advice flags INJURY_SUB for injured starter');
  assert(res3.drop_candidates.length > 0, 'Drop candidates identified for bench cuts');

  // 3b. Start/Sit Weekly Projections & Mixed-Scale Regression Test Suite
  const startSitRegressionScript = `
import json, sys, os
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr

db = os.environ["TEST_DB"]

# Seed mock projection context for deterministic test execution
with mgr._PROJECTIONS_CACHE_LOCK:
    mgr._PROJECTIONS_CACHE.clear()
    mgr._PROJECTIONS_CACHE[("2026", 3)] = {
        "timestamp": 9999999999.0,
        "context": {
            "status": "ready",
            "reason": None,
            "season": "2026",
            "week": 3,
            "source": "Sleeper",
            "fetched_at": "2026-09-24T00:00:00Z",
            "projections_by_player_id": {
                "9221": {"player_id": "9221", "season": "2026", "week": 3, "season_type": "regular", "stats": {
                    "rush_yd": 97.65, "rush_td": 0.72, "rec": 4.33, "rec_yd": 30.45, "rec_td": 0.28, "fum_lost": 0.1
                }},
                "11237": {"player_id": "11237", "season": "2026", "week": 3, "season_type": "regular", "stats": {
                    "rush_yd": 4.9, "rush_td": 0.03, "rec": 0.34, "rec_yd": 2.76, "rec_td": 0.02, "fum_lost": 0.01
                }},
                "6797": {"player_id": "6797", "season": "2026", "week": 3, "season_type": "regular", "stats": {
                    "pass_yd": 260.0, "pass_td": 2.0, "pass_int": 1.0, "rush_yd": 20.0, "rush_td": 0.0
                }},
                "13404": {"player_id": "13404", "season": "2026", "week": 3, "season_type": "regular", "stats": {
                    "adp": 1000.0
                }},
                "w_low": {"player_id": "w_low", "season": "2026", "week": 3, "season_type": "regular", "stats": {
                    "rec": 3.0, "rec_yd": 30.0, "rec_td": 0.0
                }},
                "w_high": {"player_id": "w_high", "season": "2026", "week": 3, "season_type": "regular", "stats": {
                    "rec": 8.0, "rec_yd": 110.0, "rec_td": 1.0
                }},
                "4984": {"player_id": "4984", "season": "2026", "week": 3, "season_type": "regular", "stats": {
                    "pass_yd": 280.0, "pass_td": 2.5, "pass_int": 0.5, "rush_yd": 30.0, "rush_td": 0.5
                }},
                "9488": {"player_id": "9488", "season": "2026", "week": 3, "season_type": "regular", "stats": {
                    "rec": 8.0, "rec_yd": 90.0, "rec_td": 1.0
                }},
            }
        }
    }
    mgr._NFL_STATE_CACHE["timestamp"] = 9999999999.0
    mgr._NFL_STATE_CACHE["data"] = {"season": "2026", "week": 3, "season_type": "regular"}

# 1. Mixed-Scale League: We Like Sportz regression scenario
league_mixed = {
    "scoring": "half",
    "scoring_settings": {
        "pass_yd": 0.04, "pass_td": 4.0, "pass_int": -2.0, "rush_yd": 0.1, "rush_td": 6.0,
        "rec": 1.0, "rec_yd": 0.1, "rec_td": 6.0, "fum_lost": -2.0, "bonus_rush_yd_100": 1.0
    }
}
mgr.save_league("test_mixed_league", "sleeper", "We Like Sportz Test", season="2026", settings=league_mixed, my_team_id="4", db_path=db)
starters_mixed = [
    {"id": "6797", "name": "Justin Herbert", "pos": "QB", "slot": "QB", "rank": 12.0, "score": 96.3},
    {"id": "9221", "name": "Jahmyr Gibbs", "pos": "RB", "slot": "RB", "rank": 9.0, "score": 97.3},
    {"id": "w_low", "name": "Starter Low WR", "pos": "WR", "slot": "WR", "rank": 100.0, "score": 60.0},
]
bench_mixed = [
    {"id": "11237", "name": "Jacob Saylors", "pos": "RB", "rank": 347.0, "score": 0.0, "team": "NYG"},
    {"id": "13404", "name": "Garrett Nussmeier", "pos": "QB", "rank": 353.3, "score": 0.0, "team": "KC"},
    {"id": "iosivas", "name": "Andrei Iosivas", "pos": "WR", "rank": 287.0, "score": 4.7, "team": "CIN"},
    {"id": "w_high", "name": "Bench High WR", "pos": "WR", "rank": 40.0, "score": 85.0, "team": "LAR"},
]
mgr.save_roster_snapshots("test_mixed_league", [{
    "team_id": "4", "owner_name": "Test", "team_name": "Team 4",
    "starters": starters_mixed, "bench": bench_mixed, "taxi": [], "ir": [], "points": 100.0, "wins": 1, "losses": 0
}], snapshot_date="2026-09-24", db_path=db)
tv_mixed = mgr.get_team_view_data("test_mixed_league", team_id="4", db_path=db)

# 2. Unsupported Scoring Rule League
league_unsupported = {
    "scoring": "half",
    "scoring_settings": {
        "pass_yd": 0.04, "rush_yd": 0.1, "rec": 0.5, "custom_super_td_bonus": 10.0
    }
}
mgr.save_league("test_unsupported", "sleeper", "Unsupported Scoring League", season="2026", settings=league_unsupported, my_team_id="1", db_path=db)
mgr.save_roster_snapshots("test_unsupported", [{
    "team_id": "1", "owner_name": "Test", "team_name": "Team 1",
    "starters": starters_mixed, "bench": bench_mixed, "taxi": [], "ir": [], "points": 100.0, "wins": 1, "losses": 0
}], snapshot_date="2026-09-24", db_path=db)
tv_unsupported = mgr.get_team_view_data("test_unsupported", team_id="1", db_path=db)

# 3. ESPN Restricted FLEX and Availability Hazards
espn_settings = {
    "scoring": "ppr",
    "rosterSlots": {"qb": 1, "rb": 1, "wr": 1, "te": 1, "flex": 1},
    "scoring_settings": {
        "scoringItems": [
            {"statId": 3, "points": 0.04, "pointsOverrides": {}},
            {"statId": 4, "points": 4.0, "pointsOverrides": {}},
            {"statId": 24, "points": 0.1, "pointsOverrides": {}},
            {"statId": 25, "points": 6.0, "pointsOverrides": {}},
            {"statId": 42, "points": 0.1, "pointsOverrides": {}},
            {"statId": 43, "points": 6.0, "pointsOverrides": {}},
            {"statId": 53, "points": 1.0, "pointsOverrides": {}},
        ]
    }
}
mgr.save_league("test_espn_hazards", "espn", "ESPN Hazards League", season="2026", settings=espn_settings, my_team_id="1", db_path=db)

conn = mgr.get_db_connection(db)
sched_rows = [
    ("DET", 2026, json.dumps([{"week": 3, "game_date": "2026-09-27T17:00Z"}])),
    ("KC", 2026, json.dumps([{"week": 3, "game_date": "2026-09-27T17:00Z"}])),
    ("BUF", 2026, json.dumps([{"week": 3, "game_date": "2026-09-27T17:00Z"}])),
    ("DAL", 2026, json.dumps([{"week": 4, "game_date": "2026-10-04T17:00Z"}])),
]
with conn:
    for team, s_year, s_json in sched_rows:
        conn.execute("INSERT OR REPLACE INTO nfl_team_schedules (team, season, schedule_json, updated_at) VALUES (?, ?, ?, '2026-09-24')", (team, s_year, s_json))

starters_espn = [
    {"name": "Dak Prescott", "pos": "QB", "team": "DAL", "slot": "SUPERFLEX"},
    {"name": "Jahmyr Gibbs", "pos": "RB", "team": "DET", "slot": "FLEX", "lineupSlotId": 3, "injury": {"status": "OUT"}},
    {"name": "Christian McCaffrey", "pos": "RB", "team": "SF", "slot": "RB", "injury": {"status": "QUESTIONABLE"}},
]
bench_espn = [
    {"name": "Josh Allen", "pos": "QB", "team": "BUF", "slot": "BENCH"},
    {"name": "Sam LaPorta", "pos": "TE", "team": "DET", "slot": "BENCH"},
]
mgr.save_roster_snapshots("test_espn_hazards", [{
    "team_id": "1", "owner_name": "Test", "team_name": "Team 1",
    "starters": starters_espn, "bench": bench_espn, "taxi": [], "ir": [], "points": 100.0, "wins": 1, "losses": 0
}], snapshot_date="2026-09-24", db_path=db)
tv_espn = mgr.get_team_view_data("test_espn_hazards", team_id="1", db_path=db)

print(json.dumps({
    "mixed_advice": tv_mixed.get("start_sit_advice", []),
    "mixed_drops": tv_mixed.get("drop_candidates", []),
    "mixed_ctx": tv_mixed.get("recommendation_context", {}),
    "unsupported_ctx": tv_unsupported.get("recommendation_context", {}),
    "espn_advice": tv_espn.get("start_sit_advice", []),
}))
`;

  const res3b = pyRunner(startSitRegressionScript);
  const mixedAdvice = res3b.mixed_advice;
  const mixedDrops = res3b.mixed_drops;
  const mixedCtx = res3b.mixed_ctx;
  const unsupportedCtx = res3b.unsupported_ctx;
  const espnAdvice = res3b.espn_advice;

  eq(mixedCtx.status, 'ready', 'Mixed league with all starters projected has ready status');
  eq(mixedCtx.reason, null, 'No missing projection warning when all starters are projected');
  // 1. Assert neither reported bogus swap is present
  assert(
    !mixedAdvice.some(
      (a) => a.bench_player === 'Jacob Saylors' && a.starter_player === 'Jahmyr Gibbs',
    ),
    'Regression fix: Jacob Saylors is never recommended over Jahmyr Gibbs',
  );
  assert(
    !mixedAdvice.some(
      (a) => a.bench_player === 'Garrett Nussmeier' && a.starter_player === 'Justin Herbert',
    ),
    'Regression fix: Garrett Nussmeier is never recommended over Justin Herbert',
  );

  // 2. Assert zero-score, low-ranked bench player is prioritized in drop candidates over positive-score asset
  assert(mixedDrops.length >= 2, 'Drop candidates populated');
  const saylorsDrop = mixedDrops.find((d) => d.name === 'Jacob Saylors');
  const iosivasDrop = mixedDrops.find((d) => d.name === 'Andrei Iosivas');
  assert(saylorsDrop != null, 'Jacob Saylors (score 0.0) is flagged as a drop candidate');
  assert(
    iosivasDrop == null,
    'Andrei Iosivas (score 4.7) is not in bottom drop candidates ahead of zero-score players',
  );

  // 3. Assert verified legal upgrade with guaranteed edge >= 3.0
  const upgradeAdv = mixedAdvice.find((a) => a.type === 'UPGRADE_START');
  assert(upgradeAdv != null, 'Legal upgrade advice generated for guaranteed gain >= 3.0');
  eq(
    upgradeAdv.bench_player,
    'Bench High WR',
    'Upgrade selects eligible bench player with higher points',
  );
  eq(
    upgradeAdv.starter_player,
    'Starter Low WR',
    'Upgrade replaces starter with lower projected points',
  );
  assert(upgradeAdv.guaranteed_gain >= 3.0, 'Upgrade guarantees at least 3.0 pt safe gain');
  assert(
    upgradeAdv.starter_points.lower != null && upgradeAdv.starter_points.upper != null,
    'Provides starter point bounds',
  );
  assert(
    upgradeAdv.bench_points.lower != null && upgradeAdv.bench_points.upper != null,
    'Provides bench point bounds',
  );

  // 4. Assert unsupported scoring marks status='unavailable' with reason='UNSUPPORTED_SCORING'
  eq(unsupportedCtx.status, 'unavailable', 'Unsupported scoring sets status to unavailable');
  eq(
    unsupportedCtx.reason,
    'UNSUPPORTED_SCORING',
    'Unsupported scoring sets reason code to UNSUPPORTED_SCORING',
  );

  // 5. Assert ESPN restricted flex & hazard handling
  const byeSub = espnAdvice.find((a) => a.type === 'BYE_SUB');
  assert(byeSub != null, 'BYE starter Dak Prescott triggers BYE_SUB');
  eq(byeSub.bench_player, 'Josh Allen', 'Eligible active bench QB substitutes for BYE starter');

  const restrictedHazard = espnAdvice.find((a) => a.starter_player === 'Jahmyr Gibbs');
  assert(restrictedHazard != null, 'OUT starter Jahmyr Gibbs has an alert card');
  eq(
    restrictedHazard.type,
    'LINEUP_HAZARD',
    'Restricted flex prevents ineligible bench TE from substituting',
  );
  eq(
    restrictedHazard.bench_player,
    null,
    'No illegal substitution made into restricted flex slotId 3',
  );

  const cmcAdv = espnAdvice.find((a) => a.starter_player === 'Christian McCaffrey');
  eq(cmcAdv, undefined, 'Questionable starter Christian McCaffrey does not trigger auto-sit');

  // 3c. Live Database League Coverage: Nifty Fifty's & We Like Sportz
  const liveDbRegressionScript = `
import json, sys, os
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr

# Clear projection cache to ensure live execution
mgr.clear_projection_cache()

nifty_tv = mgr.get_team_view_data('league_1789304413980_1ml7l')
sportz_tv = mgr.get_team_view_data('league_1789957409670_oqnz8', snapshot_date='2026-09-24')

print(json.dumps({
    "nifty_ctx": nifty_tv.get("recommendation_context", {}),
    "nifty_advice": nifty_tv.get("start_sit_advice", []),
    "nifty_starters_count": len(nifty_tv.get("starters", [])),
    "sportz_ctx": sportz_tv.get("recommendation_context", {}),
    "sportz_advice": sportz_tv.get("start_sit_advice", []),
}))
`;

  const res3c = pyRunner(liveDbRegressionScript);
  const niftyCtx = res3c.nifty_ctx;
  const niftyAdvice = res3c.nifty_advice;
  const sportzCtx = res3c.sportz_ctx;
  const sportzAdvice = res3c.sportz_advice;

  // Nifty Fifty's standard ESPN league
  eq(niftyCtx.status, 'ready', 'Nifty Fiftys league has ready status');
  eq(niftyCtx.reason, 'NO_SAFE_EDGE', 'Nifty Fiftys optimal lineup reports NO_SAFE_EDGE reason');
  eq(niftyAdvice.length, 0, 'Nifty Fiftys optimal lineup has 0 swap recommendations');
  eq(res3c.nifty_starters_count, 9, 'All 9 starters present in Nifty Fiftys');

  // We Like Sportz dynasty Sleeper league
  eq(sportzCtx.status, 'ready', 'We Like Sportz league has ready status');
  assert(
    sportzAdvice.some(
      (a) =>
        a.type === 'UPGRADE_START' &&
        a.bench_player === 'Travis Kelce' &&
        a.starter_player === 'Pat Freiermuth',
    ),
    'Recommends Travis Kelce over Pat Freiermuth for projected edge',
  );
  assert(
    !sportzAdvice.some((a) => a.bench_player === 'Jacob Saylors'),
    'Never recommends Jacob Saylors',
  );
  assert(
    !sportzAdvice.some((a) => a.bench_player === 'Garrett Nussmeier'),
    'Never recommends Garrett Nussmeier',
  );
  // 4. Player News Aggregator & Filtering
  const newsScript = `
import json, sys, os
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr

db = os.environ["TEST_DB"]
all_news = mgr.get_player_news(db_path=db)
injury_news = mgr.get_player_news(impact='injury', db_path=db)
target_player = all_news[0]["player_name"] if all_news else "Unknown"
target_news = mgr.get_player_news(player_names=[target_player], db_path=db)
waivers = mgr.get_waiver_matrix(limit=25, db_path=db)
pr = mgr.get_league_power_rankings('league_demo_sleeper_dynasty', db_path=db)
top_team = pr["teams"][0]

print(json.dumps({
    "total_news": len(all_news),
    "injury_count": len(injury_news),
    "target_count": len(target_news),
    "first_headline": all_news[0]["headline"] if all_news else "",
    "only_injuries": all(item["impact"] == "injury" for item in injury_news),
    "only_target": all(mgr.normalize_name(item["player_name"]) == mgr.normalize_name(target_player) for item in target_news),
    "waivers": {
        "count": len(waivers),
        "has_priority": any(w.get("is_priority") for w in waivers),
        "top_available_count": waivers[0]["available_count"] if waivers else 0
    },
    "power": {
        "total_teams": pr["total_teams"],
        "top_team_rank": top_team["power_rank"],
        "top_team_tier": top_team["tier"],
        "has_grades": all(pos in top_team["room_grades"] for pos in ("QB", "RB", "WR", "TE"))
    }
}))
`;

  const res4 = pyRunner(newsScript);
  assert(res4.total_news >= 4, 'Aggregated news items saved in database');
  assert(res4.injury_count >= 1, 'Filter by impact="injury" works');
  assert(res4.target_count >= 1, 'Filter by player name matches target player');
  assert(res4.only_injuries, 'Impact filter excludes non-injury news');
  assert(res4.only_target, 'Player filter excludes stories about other players');

  // 5. Multi-League Waiver Wire Recommendation Matrix
  const res5 = res4.waivers;
  assert(res5.count > 0, 'Waiver matrix generates recommendations');
  assert(res5.has_priority, 'Priority recommendations flagged for waiver wire');
  assert(res5.top_available_count > 0, 'Identified league availability count');

  // 6. League Power Rankings & Automated Trade Matchmaker
  const res6 = res4.power;
  eq(res6.total_teams, 12, 'Power rankings evaluates all 12 teams');
  eq(res6.top_team_rank, 1, 'Top team has rank 1');
  eq(res6.top_team_tier, 'Contender', 'Rank 1 is tiered as Contender');
  assert(res6.has_grades, 'Calculates positional room grades for QB, RB, WR, TE');

  // 7. Client-Side Browser State & UI Scripts Compilation Integrity
  const stateCode = execFileSync(
    process.execPath,
    [
      '-e',
      `
  const fs = require('fs');
  const vm = require('vm');
  const sandbox = { window: {}, globalThis: {}, localStorage: { getItem: () => null, setItem: () => {} } };
  vm.createContext(sandbox);
  const codeState = fs.readFileSync('js/roster-manager-state.js', 'utf8');
  vm.runInContext(codeState, sandbox);
  const codeUi = fs.readFileSync('js/roster-manager-ui.js', 'utf8');
  vm.runInContext(codeUi, sandbox);

  const state = sandbox.window.inSeasonState;
  const mgr = sandbox.window.inSeasonManager;
  console.log(JSON.stringify({
    currentView: state.currentView,
    hasSetView: typeof mgr.setView === 'function',
    hasRenderManager: typeof sandbox.window.renderManagerView === 'function'
  }));
`,
    ],
    { encoding: 'utf-8' },
  );

  const res7 = JSON.parse(stateCode.trim());
  eq(res7.currentView, 'draft', 'Default in-season view is draft');
  assert(res7.hasSetView, 'Exports setView on inSeasonManager');
  assert(res7.hasRenderManager, 'Exports renderManagerView on window');

  // 8. Owned Player Portfolio Index, Cross-League Merging & Identity Reconciliation
  const portfolioScript = `
import json, sys, os, datetime
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr

db = os.path.join(os.path.dirname(os.environ["TEST_DB"]), "portfolio_isolated.db")
mgr.init_db(db)
current_season = mgr.get_current_season()

# 1. Season calendar boundaries verification
s_sep = mgr.get_current_season(reference_date=datetime.date(2026, 9, 24))
s_jan = mgr.get_current_season(reference_date=datetime.date(2027, 1, 15))
s_feb = mgr.get_current_season(reference_date=datetime.date(2027, 2, 28))
s_mar = mgr.get_current_season(reference_date=datetime.date(2027, 3, 1))

# 2. League 1: Sleeper Dynasty (verified team "10", date 2026-09-24)
mgr.save_league("test_sleeper_dyn", "sleeper", "Apex Dynasty", current_season, my_team_id="10", my_team_source="user", db_path=db)
mgr.save_roster_snapshots("test_sleeper_dyn", [
    {
        "team_id": "10",
        "team_name": "My Dynasty Team",
        "owner_name": "Me",
        "starters": [
            {"id": "4034", "name": "Christian McCaffrey", "pos": "RB", "team": "SF", "slot": "RB"},
            {"id": "999", "name": "Alpha Player", "pos": "WR", "team": "NYJ", "slot": "WR"},
        ],
        "bench": [{"id": "7564", "name": "Nico Collins", "pos": "WR", "team": "HOU"}],
        "taxi": [{"id": "9991", "name": "Taxi Prospect", "pos": "WR", "team": "KC"}],
        "ir": [{"id": "9992", "name": "IR Stash", "pos": "RB", "team": "BUF"}],
    },
    {
        "team_id": "20",
        "team_name": "Opponent Team",
        "owner_name": "Opponent",
        "starters": [{"id": "5555", "name": "Patrick Mahomes", "pos": "QB", "team": "KC", "slot": "QB"}],
    }
], snapshot_date="2026-09-24", db_path=db)

# 3. League 2: ESPN Redraft (verified team "1", date 2026-09-23 - different date)
mgr.save_league("test_espn_redraft", "espn", "Champions Redraft", current_season, my_team_id="1", my_team_source="user", db_path=db)
mgr.save_roster_snapshots("test_espn_redraft", [
    {
        "team_id": "1",
        "team_name": "My Redraft Team",
        "owner_name": "Me",
        "starters": [
            {"id": "3139477", "name": "Christian McCaffrey", "pos": "RB", "team": "SF", "slot": "FLEX"},
            {"id": "999", "name": "Beta Player", "pos": "QB", "team": "DAL", "slot": "QB"},
        ],
        "bench": [{"id": "8881", "name": "Sam LaPorta", "pos": "TE", "team": "DET"}],
    }
], snapshot_date="2026-09-23", db_path=db)

# 4. League 3: Manual Local Draft Board league (platform='manual')
mgr.save_league("test_manual_lg", "manual", "Local Draft Board", current_season, my_team_id="1", my_team_source="user", db_path=db)
mgr.save_roster_snapshots("test_manual_lg", [
    {
        "team_id": "1",
        "team_name": "My Local Team",
        "owner_name": "Me",
        "starters": [
            {"id": "", "name": "Christian McCaffrey", "pos": "RB", "team": "SF", "slot": "RB"},
            {"id": "loc_123", "name": "Unique Local Guy", "pos": "WR", "team": "MIA", "slot": "WR"},
        ],
        "bench": [],
    }
], snapshot_date="2026-09-24", db_path=db)

# 5. League 4: Unverified ownership league (needs user selection)
mgr.save_league("test_unverified_lg", "sleeper", "Unverified League", current_season, my_team_id="1", my_team_source="unverified", db_path=db)
mgr.save_roster_snapshots("test_unverified_lg", [
    {"team_id": "1", "team_name": "T1 Candidates", "owner_name": "Owner A"},
    {"team_id": "2", "team_name": "T2 Candidates", "owner_name": "Owner B"},
], snapshot_date="2026-09-24", db_path=db)
# 5b. League 4b: Permanently unverified league (remains unverified across tests)
mgr.save_league("test_unverified_static", "sleeper", "Static Unverified", current_season, my_team_id="1", my_team_source="unverified", db_path=db)
mgr.save_roster_snapshots("test_unverified_static", [
    {"team_id": "1", "team_name": "T1 Candidates", "owner_name": "Owner A"},
], snapshot_date="2026-09-24", db_path=db)


# 6. League 5: Past season league (should be excluded)
mgr.save_league("test_past_season_lg", "sleeper", "Old 2024 League", "2024", my_team_id="1", my_team_source="user", db_path=db)
mgr.save_roster_snapshots("test_past_season_lg", [
    {"team_id": "1", "team_name": "Old Team", "owner_name": "Me", "starters": [{"id": "1111", "name": "Old Player", "pos": "WR", "team": "GB"}]},
], snapshot_date="2024-12-01", db_path=db)

# 7. League 6: Ambiguous duplicate players on owned roster
mgr.save_league("test_ambig_lg", "sleeper", "Ambig League", current_season, my_team_id="1", my_team_source="user", db_path=db)
mgr.save_roster_snapshots("test_ambig_lg", [
    {
        "team_id": "1",
        "team_name": "Ambig Team",
        "owner_name": "Me",
        "starters": [
            {"id": "ambig_1", "name": "Ambiguous Twin", "pos": "WR", "team": "FA", "slot": "WR"},
            {"id": "ambig_2", "name": "Ambiguous Twin", "pos": "WR", "team": "FA", "slot": "FLEX"},
        ],
    }
], snapshot_date="2026-09-24", db_path=db)

index_res = mgr.get_owned_player_index(db_path=db)
cmc = index_res["players"].get("sleeper:4034")

# Team update verification
unverified_before = any(l["id"] == "test_unverified_lg" for l in index_res["excluded_leagues"])
team_update = mgr.set_my_team("test_unverified_lg", "1", db_path=db)
index_after_update = mgr.get_owned_player_index(db_path=db)
unverified_after = any(l["id"] == "test_unverified_lg" for l in index_after_update["included_leagues"])

invalid_team_error = False
try:
    mgr.set_my_team("test_unverified_lg", "9999", db_path=db)
except ValueError:
    invalid_team_error = True
# Test Sleeper sync with mocked API responses (Regression for matching_roster_ids NameError & disambiguation)
class MockSleeperApiResponse:
    def __init__(self, data):
        self._data = json.dumps(data).encode("utf-8")
    def read(self, *args):
        return self._data
    def __enter__(self):
        return self
    def __exit__(self, *args):
        pass

def mock_sleeper_unique(req, *args, **kwargs):
    url = req.full_url if hasattr(req, "full_url") else str(req)
    if url.endswith("/users"):
        return MockSleeperApiResponse([
            {"user_id": "u1", "display_name": "TestSleeperUser"},
            {"user_id": "u2", "display_name": "OtherUser"},
        ])
    elif url.endswith("/rosters"):
        return MockSleeperApiResponse([
            {"roster_id": "1", "owner_id": "u1", "starters": ["4034"], "players": ["4034"]},
            {"roster_id": "2", "owner_id": "u2", "starters": ["5555"], "players": ["5555"]},
        ])
    else:
        return MockSleeperApiResponse({
            "name": "Mocked Sleeper League",
            "season": "2026",
            "total_rosters": 2,
            "roster_positions": ["RB", "BN"],
            "scoring_settings": {"rec": 1.0},
        })

orig_urlopen_port = mgr.urllib.request.urlopen
mgr.urllib.request.urlopen = mock_sleeper_unique
try:
    sync_sleeper_res = mgr.sync_sleeper_league("mock_12345", my_username="TestSleeperUser", db_path=db)
finally:
    mgr.urllib.request.urlopen = orig_urlopen_port

def mock_sleeper_duplicate(req, *args, **kwargs):
    url = req.full_url if hasattr(req, "full_url") else str(req)
    if url.endswith("/users"):
        return MockSleeperApiResponse([
            {"user_id": "u1", "display_name": "DuplicateUser"},
            {"user_id": "u2", "display_name": "DuplicateUser"},
        ])
    elif url.endswith("/rosters"):
        return MockSleeperApiResponse([
            {"roster_id": "1", "owner_id": "u1", "starters": ["4034"], "players": ["4034"]},
            {"roster_id": "2", "owner_id": "u2", "starters": ["5555"], "players": ["5555"]},
        ])
    else:
        return MockSleeperApiResponse({
            "name": "Duplicate Sleeper League",
            "season": "2026",
            "total_rosters": 2,
            "roster_positions": ["RB", "BN"],
            "scoring_settings": {"rec": 1.0},
        })

mgr.urllib.request.urlopen = mock_sleeper_duplicate
try:
    dup_sleeper_res = mgr.sync_sleeper_league("mock_dup_12345", my_username="DuplicateUser", db_path=db)
finally:
    mgr.urllib.request.urlopen = orig_urlopen_port


print(json.dumps({
    "s_sep": s_sep,
    "s_jan": s_jan,
    "s_feb": s_feb,
    "s_mar": s_mar,
    "unique_players": index_res["unique_players"],
    "unresolved_identities": index_res["unresolved_identities"],
    "included_count": len(index_res["included_leagues"]),
    "excluded_count": len(index_res["excluded_leagues"]),
    "unverified_reason": next((l["reason"] for l in index_res["excluded_leagues"] if l["id"] == "test_unverified_lg"), None),
    "past_season_reason": next((l["reason"] for l in index_res["excluded_leagues"] if l["id"] == "test_past_season_lg"), None),
    "eligible_teams_count": len(next((l["eligible_teams"] for l in index_res["excluded_leagues"] if l["id"] == "test_unverified_lg"), [])),
    "cmc_present": cmc is not None,
    "cmc_leagues_count": len(cmc["leagues"]) if cmc else 0,
    "local_guy_present": "local:loc_123" in index_res["players"],
    "opponent_mahomes_absent": "Patrick Mahomes" not in [p["name"] for p in index_res["players"].values()],
    "alpha_key_distinct": "sleeper:999" in index_res["players"],
    "beta_key_distinct": "espn:999" in index_res["players"],
    "unverified_before": unverified_before,
    "unverified_after": unverified_after,
    "team_update_source": team_update.get("my_team_source"),
    "invalid_team_rejected": invalid_team_error,
    "sync_sleeper_ok": sync_sleeper_res.get("ok"),
    "sync_sleeper_team": sync_sleeper_res.get("my_team_id"),
    "sync_sleeper_source": sync_sleeper_res.get("my_team_source"),
    "dup_sleeper_team": dup_sleeper_res.get("my_team_id"),
    "dup_sleeper_source": dup_sleeper_res.get("my_team_source"),
}))
`;
  const res8 = pyRunner(portfolioScript);
  eq(res8.s_sep, '2026', 'NFL calendar Sep 2026 maps to 2026 season');
  eq(res8.s_jan, '2026', 'NFL calendar Jan 2027 maps to 2026 season');
  eq(res8.s_feb, '2026', 'NFL calendar Feb 2027 maps to 2026 season');
  eq(res8.s_mar, '2027', 'NFL calendar Mar 2027 maps to 2027 season');
  assert(
    res8.unique_players >= 8,
    'Portfolio index aggregates unique players across verified leagues including manual drafts',
  );
  eq(res8.unresolved_identities, 2, 'Unresolved same-name ambiguity tracked in portfolio index');
  eq(
    res8.included_count,
    4,
    'Only verified current-season leagues included (Sleeper, ESPN, Manual, Ambig)',
  );
  eq(res8.excluded_count, 3, 'Unverified and past-season leagues properly excluded');
  eq(
    res8.unverified_reason,
    'UNVERIFIED_TEAM_SELECTION',
    'Unverified ownership league flags UNVERIFIED_TEAM_SELECTION',
  );
  eq(res8.past_season_reason, 'NOT_CURRENT_SEASON', 'Past-season league flags NOT_CURRENT_SEASON');
  assert(
    res8.eligible_teams_count >= 2,
    'Excluded league supplies eligible teams for user selection',
  );
  assert(res8.cmc_present, 'Christian McCaffrey present in canonical index');
  eq(
    res8.cmc_leagues_count,
    3,
    'Shared player across 3 leagues (Sleeper, ESPN, Manual) retains all league chips',
  );
  assert(
    res8.local_guy_present,
    'Manual local draft board player preserved with stable local: key',
  );
  assert(
    res8.opponent_mahomes_absent,
    'Opponent-only players are strictly excluded from owned portfolio',
  );
  assert(res8.alpha_key_distinct, 'Sleeper ID 999 retains distinct key sleeper:999');
  assert(res8.beta_key_distinct, 'ESPN ID 999 retains distinct key espn:999 without ID collision');
  assert(res8.unverified_before, 'League unverified before manual team selection');
  assert(res8.unverified_after, 'League included after manual set_my_team');
  eq(res8.team_update_source, 'user', 'set_my_team records user-verified ownership source');
  assert(res8.invalid_team_rejected, 'set_my_team rejects nonexistent team ID with ValueError');
  assert(res8.sync_sleeper_ok, 'Sleeper sync executes successfully without NameError');
  eq(res8.sync_sleeper_team, '1', 'Unique Sleeper username match resolves correct roster ID');
  eq(res8.sync_sleeper_source, 'platform', 'Unique Sleeper match marks my_team_source=platform');
  eq(
    res8.dup_sleeper_team,
    null,
    'Duplicate Sleeper display names avoid platform verification (team=null)',
  );
  eq(
    res8.dup_sleeper_source,
    'unverified',
    'Duplicate Sleeper display names set my_team_source=unverified',
  );

  // 9. RSS Robustness, Feed Ingestion, Idempotence & SQL-Level Feed Filtering
  const newsFeedScript = `
import datetime, email.utils, json, sys, os, urllib.error
from scripts import in_season_manager as mgr

db = os.path.join(os.path.dirname(os.environ["TEST_DB"]), "portfolio_isolated.db")
pub_date = email.utils.format_datetime(datetime.datetime.now(datetime.timezone.utc), usegmt=True)

# 1. RSS Robustness checks:
doctype_err = False
try:
    mgr.parse_rss_feed_xml(b"<!DOCTYPE rss [<!ENTITY xxe 'test'>]><rss version='2.0'><channel><item><title>&xxe;</title></item></channel></rss>")
except ValueError:
    doctype_err = True

malformed_err = False
try:
    mgr.parse_rss_feed_xml(b"<rss><unclosed>")
except ValueError:
    malformed_err = True

oversize_err = False
try:
    mgr.parse_rss_feed_xml(b"A" * (2 * 1024 * 1024 + 10))
except ValueError:
    oversize_err = True

insecure_res = mgr.parse_rss_feed_xml("""<rss version="2.0"><channel><item><title>T</title><description>D</description><link>http://insecure.test/1</link></item></channel></rss>""")
http_not_rewritten = insecure_res[0]["link"] == ""

# 2. Ingest feeds
cbs_xml = f"""<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>CBS Sports NFL</title>
    <item>
      <title>Christian McCaffrey placed on injured reserve with calf strain</title>
      <description>San Francisco 49ers star running back Christian McCaffrey has been placed on IR and will miss at least four games.</description>
      <link>https://www.cbssports.com/nfl/news/cmc-ir-update/</link>
      <guid>cbs-guid-1</guid>
      <pubDate>{pub_date}</pubDate>
    </item>
    <item>
      <title>McCaffrey expects full workload next month</title>
      <description>Surname only mention without first name.</description>
      <link>https://www.cbssports.com/nfl/news/surname-only/</link>
      <guid>cbs-guid-2</guid>
      <pubDate>{pub_date}</pubDate>
    </item>
    <item>
      <title>Patrick Mahomes throws 4 touchdown passes</title>
      <description>Opponent only player not on user teams.</description>
      <link>https://www.cbssports.com/nfl/news/mahomes-4td/</link>
      <guid>cbs-guid-3</guid>
      <pubDate>{pub_date}</pubDate>
    </item>
  </channel>
</rss>"""

espn_xml = f"""<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>ESPN NFL News</title>
    <item>
      <title>Christian McCaffrey and Nico Collins lead weekly targets</title>
      <description>Both Christian McCaffrey and Nico Collins dominated in Week 3 touches.</description>
      <link>https://www.espn.com/nfl/story/cmc-collins/</link>
      <guid>espn-guid-1</guid>
      <pubDate>{pub_date}</pubDate>
    </item>
  </channel>
</rss>"""

# Initial refresh
ref1 = mgr.refresh_player_news(force=True, feed_fixtures={"cbs": cbs_xml, "espn": espn_xml}, db_path=db)

# Repeat refresh: assert idempotency (0 new items ingested)
ref2 = mgr.refresh_player_news(force=True, feed_fixtures={"cbs": cbs_xml, "espn": espn_xml}, db_path=db)

# Simulated provider failure (CBS 500, ESPN 304) with zero live network calls
def mock_urlopen_feed(req, *args, **kwargs):
    url = req.full_url if hasattr(req, "full_url") else str(req)
    if "cbssports.com" in url:
        raise urllib.error.HTTPError(url, 500, "Internal Server Error", {}, None)
    elif "espn.com" in url:
        raise urllib.error.HTTPError(url, 304, "Not Modified", {}, None)
    raise urllib.error.URLError("Unexpected network call in test")

orig_urlopen = mgr.urllib.request.urlopen
mgr.urllib.request.urlopen = mock_urlopen_feed
try:
    ref_err = mgr.refresh_player_news(force=True, db_path=db)
finally:
    mgr.urllib.request.urlopen = orig_urlopen

# News feed queries via SQL-level filtering
all_feed = mgr.get_news_feed(db_path=db)
inj_feed = mgr.get_news_feed(impact="injury", db_path=db)
sleeper_feed = mgr.get_news_feed(league_id="test_sleeper_dyn", db_path=db)
paged_p1 = mgr.get_news_feed(limit=1, offset=0, db_path=db)
paged_p2 = mgr.get_news_feed(limit=1, offset=1, db_path=db)

cmc_items = [it for it in all_feed["news"] if it["player_name"] == "Christian McCaffrey"]
first_cmc = cmc_items[0] if cmc_items else {}
# A revised GUID must stop naming the prior player without deleting older
# stories that disappeared from the publisher's rolling feed.
revision_db = os.path.join(os.path.dirname(db), "guid_revision.db")
mgr.save_league("revision", "manual", "Revision", mgr.get_current_season(), my_team_id="1", my_team_source="user", db_path=revision_db)
mgr.save_roster_snapshots("revision", [{
    "team_id": "1",
    "starters": [
        {"id": "rev-cmc", "name": "Christian McCaffrey", "pos": "RB", "team": "SF"},
        {"id": "rev-nico", "name": "Nico Collins", "pos": "WR", "team": "HOU"},
    ],
}], db_path=revision_db)
empty_feed = "<rss><channel/></rss>"
mgr.refresh_player_news(force=True, feed_fixtures={"cbs": cbs_xml, "espn": empty_feed}, db_path=revision_db)
revision_before = [(n["player_name"], n["headline"]) for n in mgr.get_news_feed(db_path=revision_db)["news"]]
revised_cbs = cbs_xml.replace("Christian McCaffrey", "Nico Collins")
mgr.refresh_player_news(force=True, feed_fixtures={"cbs": revised_cbs, "espn": empty_feed}, db_path=revision_db)
revision_after = [(n["player_name"], n["headline"]) for n in mgr.get_news_feed(db_path=revision_db)["news"]]

# Verify refresh_player_news(sync_rosters=True) queries leagues with full settings and verification source
sync_db = os.path.join(os.path.dirname(db), "sync_rosters_news.db")
mgr.save_league(
    "sleeper_sync_test",
    "sleeper",
    "Sleeper Sync League",
    mgr.get_current_season(db_path=sync_db),
    settings={"username": "commish_dan", "platformLeagueId": "111222"},
    my_team_id="1",
    my_team_source="platform",
    db_path=sync_db,
)
sync_calls = []
def mock_sync_single(lg, draft_state=None, db_path=None):
    sync_calls.append(lg)
    return {"ok": True, "league_id": lg.get("id"), "status": "synced"}
orig_sync_single = mgr.sync_single_league
mgr.sync_single_league = mock_sync_single
try:
    ref_sync = mgr.refresh_player_news(sync_rosters=True, feed_fixtures={"cbs": empty_feed, "espn": empty_feed}, db_path=sync_db)
finally:
    mgr.sync_single_league = orig_sync_single

print(json.dumps({
    "doctype_err": doctype_err,
    "malformed_err": malformed_err,
    "oversize_err": oversize_err,
    "http_not_rewritten": http_not_rewritten,
    "ref1_ingested": ref1["items_ingested"],
    "ref2_ingested": ref2["items_ingested"],
    "revised_guid_reassigned": len(revision_before) == 1 and len(revision_after) == 1 and revision_before[0][0] == "Christian McCaffrey" and revision_after[0][0] == "Nico Collins",
    "ref_err_status": ref_err["status"],
    "cbs_provider_err": ref_err["provider_status"]["cbs"]["status"],
    "total_news_items": all_feed["meta"]["total_items"],
    "cmc_has_leagues": len(first_cmc.get("leagues", [])) >= 2,
    "injury_count": len(inj_feed["news"]),
    "injury_impact_correct": all(it["impact"] == "injury" for it in inj_feed["news"]),
    "sleeper_feed_count": len(sleeper_feed["news"]),
    "paged_different": paged_p1["news"][0]["id"] != paged_p2["news"][0]["id"] if paged_p1["news"] and paged_p2["news"] else False,
    "sync_rosters_called": len(sync_calls) == 1 and sync_calls[0].get("settings", {}).get("username") == "commish_dan" and sync_calls[0].get("my_team_source") == "platform",
    "sync_rosters_status": ref_sync.get("league_statuses", {}).get("sleeper_sync_test", {}).get("ok") is True,
}))
`;
  const res9 = pyRunner(newsFeedScript);
  assert(res9.doctype_err, 'parse_rss_feed_xml strictly rejects DOCTYPE and ENTITY declarations');
  assert(
    res9.malformed_err,
    'parse_rss_feed_xml raises error on malformed XML rather than empty list',
  );
  assert(res9.oversize_err, 'parse_rss_feed_xml raises error when payload exceeds 2MB limit');
  assert(
    res9.http_not_rewritten,
    'RSS links preserve original HTTPS and do not rewrite insecure HTTP links',
  );
  eq(res9.ref1_ingested, 3, 'Initial RSS refresh ingests matching owned player stories');
  eq(
    res9.ref2_ingested,
    0,
    'Repeat RSS refresh is strictly idempotent (0 duplicate items ingested)',
  );
  assert(
    res9.revised_guid_reassigned,
    'Revised publisher GUID drops stale player association while retaining the new match',
  );
  assert(
    res9.sync_rosters_called,
    'refresh_player_news(sync_rosters=True) forwards saved settings and preserves verified platform team source',
  );
  assert(
    res9.sync_rosters_status,
    'refresh_player_news returns per-league sync statuses when sync_rosters=True',
  );
  eq(
    res9.ref_err_status,
    'partial',
    'Partial provider failure retains last-good news with partial status',
  );
  eq(res9.cbs_provider_err, 'error', 'Failed provider marked with error status');
  eq(
    res9.total_news_items,
    3,
    'Total news items in database equals ingested stories without duplicates',
  );
  assert(
    res9.cmc_has_leagues,
    'Feed item computes read-time league badges for all leagues where player is owned',
  );
  eq(res9.injury_count, 1, 'Impact filter returns only supported injury stories');
  assert(res9.injury_impact_correct, 'Injury feed items have impact="injury"');
  eq(res9.sleeper_feed_count, 3, 'League filter matches stories relevant to league roster');
  assert(res9.paged_different, 'Pagination offsets yield stable distinct pages');

  // 10. Dossier News Matching & Localhost AI Summary Safeguards
  const aiSummaryScript = `
import json, sys, os, urllib.error
from scripts import in_season_manager as mgr

db = os.path.join(os.path.dirname(os.environ["TEST_DB"]), "portfolio_isolated.db")
mgr.sync_nfl_schedules = lambda **kwargs: 0
mgr.sync_nfl_weekly_stats = lambda **kwargs: {"ok": True}

# 1. Dossier news query: exact match vs unowned player
cmc_dossier = mgr.get_player_details("Christian McCaffrey", db_path=db)
mahomes_dossier = mgr.get_player_details("Patrick Mahomes", db_path=db)

# 2. Ambiguous same-name player returns status="ambiguous" (fail closed)
ambig_summary = mgr.get_player_news_summary("Ambiguous Twin", db_path=db)

# 3. Mock Ollama responses
class MockOllamaResponse:
    def __init__(self, data_dict):
        self._data = json.dumps({"response": json.dumps(data_dict)}).encode("utf-8")
    def read(self, *args):
        return self._data
    def __enter__(self):
        return self
    def __exit__(self, *args):
        pass

orig_urlopen = mgr.urllib.request.urlopen

# a) Success with cited article IDs
def mock_ollama_success(req, *args, **kwargs):
    return MockOllamaResponse({
        "pros": [{"text": "High volume red zone workload", "article_ids": [1]}],
        "cons": [{"text": "Calf strain recovery timeline", "article_ids": [1]}],
    })

mgr.clear_player_news_summaries(db_path=db)
mgr.urllib.request.urlopen = mock_ollama_success
try:
    opt_summary = mgr.get_player_news_summary("Christian McCaffrey", db_path=db)
finally:
    mgr.urllib.request.urlopen = orig_urlopen

# b) Uncited points discarded -> insufficient
def mock_ollama_uncited(req, *args, **kwargs):
    return MockOllamaResponse({
        "pros": [{"text": "Uncited claim without ID", "article_ids": []}],
        "cons": [{"text": "Wrong ID point", "article_ids": [99999]}],
    })

mgr.clear_player_news_summaries(db_path=db)
mgr.urllib.request.urlopen = mock_ollama_uncited
try:
    insufficient_summary = mgr.get_player_news_summary("Christian McCaffrey", db_path=db)
finally:
    mgr.urllib.request.urlopen = orig_urlopen

# c) Offline fallback
def mock_ollama_offline(req, *args, **kwargs):
    raise urllib.error.URLError("Connection refused [Errno 111]")

mgr.clear_player_news_summaries(db_path=db)
mgr.urllib.request.urlopen = mock_ollama_offline
try:
    offline_summary = mgr.get_player_news_summary("Christian McCaffrey", db_path=db)
finally:
    mgr.urllib.request.urlopen = orig_urlopen
# Malformed JSON (returns array instead of object)
class MockOllamaArrayResponse:
    def __init__(self):
        self._data = json.dumps({"response": json.dumps([{"pros": [], "cons": []}])}).encode("utf-8")
    def read(self, *args):
        return self._data
    def __enter__(self):
        return self
    def __exit__(self, *args):
        pass

mgr.clear_player_news_summaries(db_path=db)
mgr.urllib.request.urlopen = lambda req, *args, **kwargs: MockOllamaArrayResponse()
try:
    arr_summary = mgr.get_player_news_summary("Christian McCaffrey", db_path=db)
finally:
    mgr.urllib.request.urlopen = orig_urlopen

# Non-list integer article_ids: 1
class MockOllamaIntAidResponse:
    def __init__(self):
        self._data = json.dumps({"response": json.dumps({"pros": [{"text": "Good player", "article_ids": 1}], "cons": []})}).encode("utf-8")
    def read(self, *args):
        return self._data
    def __enter__(self):
        return self
    def __exit__(self, *args):
        pass

mgr.clear_player_news_summaries(db_path=db)
mgr.urllib.request.urlopen = lambda req, *args, **kwargs: MockOllamaIntAidResponse()
try:
    int_aid_summary = mgr.get_player_news_summary("Christian McCaffrey", db_path=db)
finally:
    mgr.urllib.request.urlopen = orig_urlopen


# d) Player with no news
no_news_summary = mgr.get_player_news_summary("Unheard Of Player", db_path=db)

# e) Clear summaries
cleared_count = mgr.clear_player_news_summaries(db_path=db)

print(json.dumps({
    "cmc_dossier_news_count": len(cmc_dossier.get("news", [])),
    "cmc_dossier_leagues_count": len(cmc_dossier["news"][0]["leagues"]) if cmc_dossier.get("news") else 0,
    "cmc_dossier_origin": cmc_dossier["news"][0]["origin"] if cmc_dossier.get("news") else "",
    "mahomes_news_leagues_empty": len(mahomes_dossier.get("news", [])) == 0 or all(len(item.get("leagues", [])) == 0 for item in mahomes_dossier.get("news", [])),
    "cmc_unverified_not_rostered": not any(l["league_id"] == "test_unverified_static" for l in cmc_dossier.get("portfolio", {}).get("rostered", [])),
    "cmc_unverified_not_waived": not any(l["league_id"] == "test_unverified_static" for l in cmc_dossier.get("portfolio", {}).get("waivers", [])),
    "ambig_summary_status": ambig_summary.get("status"),
    "opt_summary_status": opt_summary.get("status"),
    "offline_status": offline_summary.get("status"),
    "no_news_status": no_news_summary.get("status"),
    "arr_summary_status": arr_summary.get("status"),
    "int_aid_status": int_aid_summary.get("status"),
    "int_aid_pros_cited": int_aid_summary["pros"][0]["article_ids"] if int_aid_summary.get("pros") else [],
    "cleared_count_positive": cleared_count > 0,
    "opt_pros_cited": opt_summary["pros"][0]["article_ids"] if opt_summary.get("pros") else [],
    "insufficient_status": insufficient_summary.get("status"),
    "insufficient_pros_count": len(insufficient_summary.get("pros", [])),
}))
`;
  const res10 = pyRunner(aiSummaryScript);
  assert(
    res10.cmc_dossier_news_count >= 2,
    'Player details dossier finds matched news by canonical key',
  );
  assert(
    res10.cmc_dossier_leagues_count >= 2,
    'Player details news items attach owned league badges',
  );
  eq(
    res10.cmc_dossier_origin,
    'feed',
    'Player details news items expose origin=feed for UI labeling',
  );
  assert(
    res10.mahomes_news_leagues_empty,
    'Unowned player dossier news attaches empty league badges',
  );
  assert(
    res10.cmc_unverified_not_rostered,
    'Unverified league is strictly excluded from dossier rostered leagues',
  );
  assert(
    res10.cmc_unverified_not_waived,
    'Unverified league players are not falsely labeled as waived in dossier',
  );
  eq(
    res10.ambig_summary_status,
    'ambiguous',
    'AI summary fails closed on ambiguous same-name player identity',
  );
  eq(
    res10.opt_summary_status,
    'ok',
    'Opt-in RSS summary processes feed excerpts and returns ok with valid cited IDs',
  );
  assert(res10.opt_pros_cited.length > 0, 'Opt-in summary pros cite valid article IDs');
  eq(
    res10.insufficient_status,
    'insufficient',
    'Opt-in summary discards uncited points and returns insufficient when none remain',
  );
  eq(res10.insufficient_pros_count, 0, 'Uncited pros are discarded');
  eq(
    res10.offline_status,
    'unavailable',
    'Offline Ollama gracefully falls back to unavailable status without crashing',
  );
  eq(
    res10.arr_summary_status,
    'unavailable',
    'Malformed JSON array from model gracefully falls back to unavailable',
  );
  eq(res10.int_aid_status, 'ok', 'Non-list integer article_ids normalized to list');
  eq(res10.int_aid_pros_cited[0], 1, 'Integer article_id citation successfully extracted');
  eq(res10.no_news_status, 'no_news', 'Player with no news returns status=no_news');
  assert(
    res10.cleared_count_positive,
    'clear_player_news_summaries successfully purges cached summaries',
  );
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}

const success = finishSuite('In-Season Roster Management & Multi-League Engine');
if (!success) {
  process.exit(1);
}
