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
import json, sys, os, tempfile, shutil, datetime
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr

db = os.environ["TEST_DB"]
lid = 'league_demo_sleeper_dynasty'

fixed_now = datetime.datetime(2026, 10, 10, 12, 0, 0, tzinfo=datetime.timezone.utc)
orig_datetime = mgr.datetime
orig_players_json = mgr.PLAYERS_JSON
orig_project_root = mgr.PROJECT_ROOT
temp_lineup_dir = tempfile.mkdtemp(prefix="mgr_lineup_test_")

class FixedDateTime(datetime.datetime):
    @classmethod
    def now(cls, tz=None):
        if tz is not None:
            return fixed_now.astimezone(tz)
        return fixed_now

class PatchedDateTimeModule:
    def __init__(self, orig):
        self._orig = orig
        self.datetime = FixedDateTime
        self.timezone = orig.timezone
        self.timedelta = orig.timedelta
        self.date = orig.date
        self.time = orig.time

    def __getattr__(self, name):
        return getattr(self._orig, name)

def reset_mgr_globals():
    mgr._PLAYERS_CACHE = None
    mgr._PLAYER_BY_NAME = None
    mgr._DEPTH_CHARTS_CACHE = None
    mgr._SCHEDULES_CACHE = None
    mgr._BYES_CACHE = None
    mgr._INJURIES_UPDATED_DATE = None

try:
    mgr.datetime = PatchedDateTimeModule(orig_datetime)
    mgr.PROJECT_ROOT = temp_lineup_dir

    # Create isolated players dataset with current dated OUT injury for starter 0 (Ja'Marr Chase)
    lineup_players_file = os.path.join(temp_lineup_dir, "players-data.json")
    with open(lineup_players_file, "w", encoding="utf-8") as f:
        json.dump({
            "injuriesUpdated": "2026-10-10T12:00:00Z",
            "players": [
                {
                    "name": "Ja'Marr Chase",
                    "pos": "WR",
                    "team": "CIN",
                    "dynSF": 5.0,
                    "score": 98.0,
                    "injury": {"status": "OUT", "detail": "Hamstring strain - Ruled OUT"}
                },
                {
                    "name": "Christian McCaffrey",
                    "pos": "RB",
                    "team": "SF",
                    "dynSF": 3.0,
                    "score": 96.0
                },
                {
                    "name": "Justin Jefferson",
                    "pos": "WR",
                    "team": "MIN",
                    "dynSF": 2.0,
                    "score": 97.0
                },
                {
                    "name": "CeeDee Lamb",
                    "pos": "WR",
                    "team": "DAL",
                    "dynSF": 4.0,
                    "score": 95.0
                },
                {
                    "name": "Patrick Mahomes",
                    "pos": "QB",
                    "team": "KC",
                    "dynSF": 15.0,
                    "score": 88.0
                },
                {
                    "name": "Breece Hall",
                    "pos": "RB",
                    "team": "NYJ",
                    "dynSF": 5.0,
                    "score": 94.0
                },
                {
                    "name": "Amon-Ra St. Brown",
                    "pos": "WR",
                    "team": "DET",
                    "dynSF": 8.0,
                    "score": 92.0
                },
                {
                    "name": "Garrett Wilson",
                    "pos": "WR",
                    "team": "NYJ",
                    "dynSF": 10.0,
                    "score": 90.0
                },
                {
                    "name": "Travis Kelce",
                    "pos": "TE",
                    "team": "KC",
                    "dynSF": 32.0,
                    "score": 82.0
                },
                {
                    "name": "Sam LaPorta",
                    "pos": "TE",
                    "team": "DET",
                    "dynSF": 25.0,
                    "score": 85.0
                },
            ]
        }, f)
    mgr.PLAYERS_JSON = lineup_players_file
    reset_mgr_globals()

    with mgr._PROJECTIONS_CACHE_LOCK:
        mgr._PROJECTIONS_CACHE.clear()
        mgr._PROJECTIONS_CACHE[("2026", 1)] = {
            "timestamp": 9999999999.0,
            "context": {
                "status": "unavailable",
                "reason": "SOURCE_UNAVAILABLE",
                "season": "2026",
                "week": 1,
                "source": "Sleeper",
                "fetched_at": "2026-10-10T12:00:00Z",
                "projections_by_player_id": {}
            }
        }
        mgr._NFL_STATE_CACHE["timestamp"] = 9999999999.0
        mgr._NFL_STATE_CACHE["data"] = {"season": "2026", "week": 1, "season_type": "regular"}

    team_view = mgr.get_team_view_data(lid, team_id='1', db_path=db)
    out_data = {
        "team_id": team_view["team_id"],
        "starters_count": len(team_view["starters"]),
        "bench_count": len(team_view["bench"]),
        "advice": team_view.get("start_sit_advice", []),
        "drop_candidates": team_view.get("drop_candidates", [])
    }
finally:
    mgr.datetime = orig_datetime
    mgr.PLAYERS_JSON = orig_players_json
    mgr.PROJECT_ROOT = orig_project_root
    reset_mgr_globals()
    with mgr._PROJECTIONS_CACHE_LOCK:
        mgr._PROJECTIONS_CACHE.clear()
        mgr._NFL_STATE_CACHE.clear()
    shutil.rmtree(temp_lineup_dir, ignore_errors=True)

print(json.dumps(out_data))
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
import json, sys, os, datetime, types
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr

class FixedDateTime(datetime.datetime):
    @classmethod
    def now(cls, tz=None):
        value = cls(2026, 9, 24, 12, tzinfo=datetime.timezone.utc)
        return value.astimezone(tz) if tz else value.replace(tzinfo=None)

mgr.datetime = types.SimpleNamespace(
    datetime=FixedDateTime, date=datetime.date,
    timezone=datetime.timezone, timedelta=datetime.timedelta
)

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

  // 6b. R01 Injury Metadata & Clock-Isolated Dataset Resolution
  const r01InjuryScript = `
import json, sys, os, tempfile, shutil, datetime
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr

fixed_now = datetime.datetime(2026, 10, 10, 12, 0, 0, tzinfo=datetime.timezone.utc)
orig_datetime = mgr.datetime

class FixedDateTime(datetime.datetime):
    @classmethod
    def now(cls, tz=None):
        if tz is not None:
            return fixed_now.astimezone(tz)
        return fixed_now

class PatchedDateTimeModule:
    def __init__(self, orig):
        self._orig = orig
        self.datetime = FixedDateTime
        self.timezone = orig.timezone
        self.timedelta = orig.timedelta
        self.date = orig.date
        self.time = orig.time

    def __getattr__(self, name):
        return getattr(self._orig, name)

def reset_mgr_globals():
    mgr._PLAYERS_CACHE = None
    mgr._PLAYER_BY_NAME = None
    mgr._DEPTH_CHARTS_CACHE = None
    mgr._SCHEDULES_CACHE = None
    mgr._BYES_CACHE = None
    mgr._INJURIES_UPDATED_DATE = None

results = {}
orig_players_json = mgr.PLAYERS_JSON
orig_project_root = mgr.PROJECT_ROOT
temp_test_dir = tempfile.mkdtemp(prefix="mgr_r01_test_")

try:
    mgr.datetime = PatchedDateTimeModule(orig_datetime)
    mgr.PROJECT_ROOT = temp_test_dir

    # Case 1: Current OUT via injuriesUpdated (today)
    reset_mgr_globals()
    file_c1 = os.path.join(temp_test_dir, "c1.json")
    with open(file_c1, "w", encoding="utf-8") as f:
        json.dump({
            "injuriesUpdated": "2026-10-10T12:00:00Z",
            "players": [{"name": "Injured Player", "injury": {"status": "OUT"}}]
        }, f)
    mgr.PLAYERS_JSON = file_c1
    status, conf = mgr.resolve_player_injury_status({"name": "Injured Player"})
    results["c1_current_out_injuriesUpdated"] = {
        "status": status,
        "conf": conf,
        "date_global": mgr._INJURIES_UPDATED_DATE
    }

    # Case 2: Current OUT via generated fallback (today)
    reset_mgr_globals()
    file_c2 = os.path.join(temp_test_dir, "c2.json")
    with open(file_c2, "w", encoding="utf-8") as f:
        json.dump({
            "generated": "2026-10-10T08:30:00Z",
            "players": [{"name": "Injured Player", "injury": {"status": "OUT"}}]
        }, f)
    mgr.PLAYERS_JSON = file_c2
    status, conf = mgr.resolve_player_injury_status({"name": "Injured Player"})
    results["c2_current_out_generated"] = {
        "status": status,
        "conf": conf,
        "date_global": mgr._INJURIES_UPDATED_DATE
    }

    # Case 3: Stale OUT (yesterday's date)
    reset_mgr_globals()
    file_c3 = os.path.join(temp_test_dir, "c3.json")
    with open(file_c3, "w", encoding="utf-8") as f:
        json.dump({
            "injuriesUpdated": "2026-10-09T12:00:00Z",
            "players": [{"name": "Injured Player", "injury": {"status": "OUT"}}]
        }, f)
    mgr.PLAYERS_JSON = file_c3
    status, conf = mgr.resolve_player_injury_status({"name": "Injured Player"})
    results["c3_stale_out"] = {
        "status": status,
        "conf": conf,
        "date_global": mgr._INJURIES_UPDATED_DATE
    }

    # Case 4: Absent date in valid file
    reset_mgr_globals()
    file_c4 = os.path.join(temp_test_dir, "c4.json")
    with open(file_c4, "w", encoding="utf-8") as f:
        json.dump({
            "players": [{"name": "Injured Player", "injury": {"status": "OUT"}}]
        }, f)
    mgr.PLAYERS_JSON = file_c4
    status, conf = mgr.resolve_player_injury_status({"name": "Injured Player"})
    results["c4_absent_date"] = {
        "status": status,
        "conf": conf,
        "date_global": mgr._INJURIES_UPDATED_DATE
    }

    # Case 5: Absent file
    reset_mgr_globals()
    mgr.PLAYERS_JSON = os.path.join(temp_test_dir, "non_existent_file.json")
    status, conf = mgr.resolve_player_injury_status({"name": "Injured Player"})
    results["c5_absent_file"] = {
        "status": status,
        "conf": conf,
        "date_global": mgr._INJURIES_UPDATED_DATE
    }

    # Case 6: Malformed dataset clearing prior date
    mgr._INJURIES_UPDATED_DATE = "2026-10-10T12:00:00Z"
    mgr._PLAYERS_CACHE = None
    file_c6 = os.path.join(temp_test_dir, "c6_malformed.json")
    with open(file_c6, "w", encoding="utf-8") as f:
        f.write("{invalid json content")
    mgr.PLAYERS_JSON = file_c6
    status, conf = mgr.resolve_player_injury_status({"name": "Injured Player"})
    results["c6_malformed_clearing_date"] = {
        "status": status,
        "conf": conf,
        "date_global": mgr._INJURIES_UPDATED_DATE
    }

    # Case 7: Explicit healthy feed overriding dated OUT
    reset_mgr_globals()
    file_c7 = os.path.join(temp_test_dir, "c7.json")
    with open(file_c7, "w", encoding="utf-8") as f:
        json.dump({
            "injuriesUpdated": "2026-10-10T12:00:00Z",
            "players": [{"name": "Injured Player", "injury": {"status": "OUT"}}]
        }, f)
    mgr.PLAYERS_JSON = file_c7
    status, conf = mgr.resolve_player_injury_status(
        {"name": "Injured Player"},
        proj_row={"status": "ACTIVE"}
    )
    results["c7_healthy_feed_override"] = {
        "status": status,
        "conf": conf
    }

    # Case 8: Feed injury overriding dated dataset
    reset_mgr_globals()
    mgr.PLAYERS_JSON = file_c7
    status, conf = mgr.resolve_player_injury_status(
        {"name": "Injured Player"},
        proj_row={"player": {"injury_status": "QUESTIONABLE"}}
    )
    results["c8_feed_injury_override"] = {
        "status": status,
        "conf": conf
    }

    # Case 9: Unconfirmed roster fallback when dataset is stale/absent
    reset_mgr_globals()
    mgr.PLAYERS_JSON = file_c3  # stale file from yesterday
    status, conf = mgr.resolve_player_injury_status({
        "name": "Roster Injured Player",
        "injury": {"status": "QUESTIONABLE"}
    })
    results["c9_roster_fallback"] = {
        "status": status,
        "conf": conf
    }

    # Case 10: Neither feed nor dataset nor roster has injury
    reset_mgr_globals()
    mgr.PLAYERS_JSON = file_c3
    status, conf = mgr.resolve_player_injury_status({"name": "Completely Healthy Player"})
    results["c10_none"] = {
        "status": status,
        "conf": conf
    }

finally:
    mgr.datetime = orig_datetime
    mgr.PLAYERS_JSON = orig_players_json
    mgr.PROJECT_ROOT = orig_project_root
    reset_mgr_globals()
    shutil.rmtree(temp_test_dir, ignore_errors=True)

print(json.dumps(results))
`;

  const resR01 = pyRunner(r01InjuryScript);
  // Assertions for R01 injury metadata
  eq(
    resR01.c1_current_out_injuriesUpdated.status,
    'OUT',
    'R01: Current OUT returns status OUT via injuriesUpdated',
  );
  eq(
    resR01.c1_current_out_injuriesUpdated.conf,
    'dated',
    'R01: Current OUT returns confidence dated via injuriesUpdated',
  );
  eq(
    resR01.c1_current_out_injuriesUpdated.date_global,
    '2026-10-10T12:00:00Z',
    'R01: Global date published from injuriesUpdated',
  );

  eq(
    resR01.c2_current_out_generated.status,
    'OUT',
    'R01: Current OUT returns status OUT via generated fallback',
  );
  eq(
    resR01.c2_current_out_generated.conf,
    'dated',
    'R01: Current OUT returns confidence dated via generated fallback',
  );
  eq(
    resR01.c2_current_out_generated.date_global,
    '2026-10-10T08:30:00Z',
    'R01: Global date published from generated fallback',
  );

  eq(
    resR01.c3_stale_out.status,
    null,
    'R01: Stale OUT does not acquire dated confidence (status is null)',
  );
  eq(
    resR01.c3_stale_out.conf,
    'none',
    'R01: Stale OUT returns confidence none when no roster/feed present',
  );
  eq(
    resR01.c3_stale_out.date_global,
    '2026-10-09T12:00:00Z',
    'R01: Stale dataset publishes its date to module state',
  );

  eq(resR01.c4_absent_date.status, null, 'R01: Absent date field returns status null');
  eq(resR01.c4_absent_date.conf, 'none', 'R01: Absent date field returns confidence none');
  eq(resR01.c4_absent_date.date_global, null, 'R01: Absent date field sets global date to None');

  eq(resR01.c5_absent_file.status, null, 'R01: Absent file returns status null');
  eq(resR01.c5_absent_file.conf, 'none', 'R01: Absent file returns confidence none');
  eq(resR01.c5_absent_file.date_global, null, 'R01: Absent file sets global date to None');

  eq(
    resR01.c6_malformed_clearing_date.date_global,
    null,
    'R01: Malformed dataset clears old date to None',
  );
  eq(
    resR01.c6_malformed_clearing_date.conf,
    'none',
    'R01: Malformed dataset returns confidence none',
  );

  eq(
    resR01.c7_healthy_feed_override.status,
    null,
    'R01: Explicit healthy feed overrides dated OUT',
  );
  eq(
    resR01.c7_healthy_feed_override.conf,
    'feed',
    'R01: Explicit healthy feed provides feed confidence',
  );

  eq(
    resR01.c8_feed_injury_override.status,
    'QUESTIONABLE',
    'R01: Feed injury overrides dated dataset',
  );
  eq(resR01.c8_feed_injury_override.conf, 'feed', 'R01: Feed injury provides feed confidence');

  eq(
    resR01.c9_roster_fallback.status,
    'QUESTIONABLE',
    'R01: Roster fallback triggers when dataset stale',
  );
  eq(
    resR01.c9_roster_fallback.conf,
    'roster_unconfirmed',
    'R01: Roster fallback returns roster_unconfirmed confidence',
  );

  eq(resR01.c10_none.status, null, 'R01: Healthy player with no injury returns null');
  eq(resR01.c10_none.conf, 'none', 'R01: Healthy player returns confidence none');

  // 6c. R02 Room Populations & Trade Matching Deterministic Suite
  const r02PowerRankingsScript = `
import json, sys, os, tempfile, shutil
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr

db = os.environ["TEST_DB"]
orig_players_json = mgr.PLAYERS_JSON
orig_project_root = mgr.PROJECT_ROOT
temp_r02_dir = tempfile.mkdtemp(prefix="mgr_r02_test_")

def reset_mgr_globals():
    mgr._PLAYERS_CACHE = None
    mgr._PLAYER_BY_NAME = None
    mgr._DEPTH_CHARTS_CACHE = None
    mgr._SCHEDULES_CACHE = None
    mgr._BYES_CACHE = None
    mgr._INJURIES_UPDATED_DATE = None

try:
    mgr.PROJECT_ROOT = temp_r02_dir
    # Create master consensus dataset with explicit ranks:
    # rank 1   -> score 100.0
    # rank 31  -> score 90.0
    # rank 61  -> score 80.0
    # rank 91  -> score 70.0
    # rank 121 -> score 60.0
    # rank 151 -> score 50.0
    # rank 181 -> score 40.0
    # rank 211 -> score 30.0
    # rank 241 -> score 20.0
    # rank 271 -> score 10.0
    master_players = [
        {"name": "QB Alpha", "pos": "QB", "dynSF": 1},      # 100.0
        {"name": "QB Beta", "pos": "QB", "dynSF": 151},     # 50.0
        {"name": "QB Gamma", "pos": "QB", "dynSF": 271},    # 10.0
        {"name": "RB Alpha", "pos": "RB", "dynSF": 1},      # 100.0
        {"name": "RB Beta", "pos": "RB", "dynSF": 91},      # 70.0
        {"name": "RB Gamma", "pos": "RB", "dynSF": 271},    # 10.0
        {"name": "WR Alpha", "pos": "WR", "dynSF": 1},      # 100.0
        {"name": "WR Beta", "pos": "WR", "dynSF": 151},     # 50.0
        {"name": "WR Gamma", "pos": "WR", "dynSF": 271},    # 10.0
        {"name": "TE Alpha", "pos": "TE", "dynSF": 1},      # 100.0
        {"name": "TE Beta", "pos": "TE", "dynSF": 151},     # 50.0
        {"name": "TE Gamma", "pos": "TE", "dynSF": 271},    # 10.0
        {"name": "Solo QB", "pos": "QB", "dynSF": 31},      # 90.0
        {"name": "Solo RB", "pos": "RB", "dynSF": 61},      # 80.0
        {"name": "Solo WR Bench", "pos": "WR", "dynSF": 121}, # 60.0
        {"name": "P_WR_30", "pos": "WR", "dynSF": 211},     # 30.0
        {"name": "P_TE_30", "pos": "TE", "dynSF": 211},     # 30.0
        {"name": "P_RB_80", "pos": "RB", "dynSF": 61},      # 80.0
        {"name": "P_RB_90", "pos": "RB", "dynSF": 31},      # 90.0
        {"name": "P_RB_100", "pos": "RB", "dynSF": 1},     # 100.0
    ]
    # RB 10, 20, 30, 40, 50, 60, 70:
    for score, rank in [(10.0, 271), (20.0, 241), (30.0, 211), (40.0, 181), (50.0, 151), (60.0, 121), (70.0, 91)]:
        master_players.append({"name": f"P_RB_{int(score)}", "pos": "RB", "dynSF": rank})

    r02_players_file = os.path.join(temp_r02_dir, "players-data.json")
    with open(r02_players_file, "w", encoding="utf-8") as f:
        json.dump({"players": master_players}, f)
    mgr.PLAYERS_JSON = r02_players_file
    reset_mgr_globals()

    # 1. Seed 3-team league with unambiguous strongest and weakest rooms
    # t1 (my_team): QB=100.0 (less=2 -> 100th, A), RB=10.0 (less=0 -> 0th, D), WR=50.0 (less=1 -> 50th, C), TE=50.0 (less=1 -> 50th, C)
    # Surplus: QB (100th), Deficit: RB (0th). WR & TE are strictly > 0th (less=1 with t3 at 10.0).
    # t2 (partner): QB=10.0 (less=0 -> 0th, D), RB=100.0 (less=2 -> 100th, A), WR=50.0 (less=1 -> 50th, C), TE=50.0 (less=1 -> 50th, C)
    # t3 (baseline): QB=50.0 (less=1 -> 50th, C), RB=70.0 (less=1 -> 50th, C), WR=10.0 (less=0 -> 0th, D), TE=10.0 (less=0 -> 0th, D)
    mgr.save_league(
        league_id="league_r02_trade",
        platform="sleeper",
        name="R02 Trade Match League",
        my_team_id="t1",
        settings={"leagueType": "dynasty", "roster_positions": ["SUPER_FLEX"]},
        db_path=db
    )
    t1_roster = {
        "team_id": "t1",
        "team_name": "Team One",
        "starters": [
            {"name": "QB Alpha", "pos": "QB"},
            {"name": "RB Gamma", "pos": "RB"},
            {"name": "WR Beta", "pos": "WR"},
            {"name": "TE Beta", "pos": "TE"},
        ],
        "bench": []
    }
    t2_roster = {
        "team_id": "t2",
        "team_name": "Team Two",
        "starters": [
            {"name": "QB Gamma", "pos": "QB"},
            {"name": "RB Alpha", "pos": "RB"},
            {"name": "WR Beta", "pos": "WR"},
            {"name": "TE Beta", "pos": "TE"},
        ],
        "bench": []
    }
    t3_roster = {
        "team_id": "t3",
        "team_name": "Team Three",
        "starters": [
            {"name": "QB Beta", "pos": "QB"},
            {"name": "RB Beta", "pos": "RB"},
            {"name": "WR Gamma", "pos": "WR"},
            {"name": "TE Gamma", "pos": "TE"},
        ],
        "bench": []
    }
    mgr.save_roster_snapshots("league_r02_trade", [t1_roster, t2_roster, t3_roster], db_path=db)
    pr_trade = mgr.get_league_power_rankings("league_r02_trade", db_path=db)

    # 2. Seed single-team league
    mgr.save_league(
        league_id="league_r02_single",
        platform="sleeper",
        name="R02 Single Team League",
        my_team_id="single_1",
        settings={"leagueType": "dynasty", "roster_positions": ["SUPER_FLEX"]},
        db_path=db
    )
    single_roster = {
        "team_id": "single_1",
        "team_name": "Solo Team",
        "starters": [
            {"name": "Solo QB", "pos": "QB"},
            {"name": "Solo RB", "pos": "RB"},
        ],
        "bench": [
            {"name": "Solo WR Bench", "pos": "WR"}
        ]
    }
    mgr.save_roster_snapshots("league_r02_single", [single_roster], db_path=db)
    pr_single = mgr.get_league_power_rankings("league_r02_single", db_path=db)

    # 3. Seed 11-team league:
    # n=11 (divisor 10). my_team has QB=100 (less=9 with opp_nq tie -> 90th percentile), RB=0 (less=0 -> 0th), WR/TE=30 (less=4 -> 40th).
    # 5 qualifying opponents (opp_1..opp_5) have QB=10 (less=0 -> 0th) and RB 70..100 (less=6..9 -> 60..90th >= 60).
    # opp_nq has QB=100 (90th > 40), and low_10..40 have RB 10..40 (percentiles 10..40 < 60), excluding them from recommendations.
    mgr.save_league(
        league_id="league_r02_multi",
        platform="sleeper",
        name="R02 Multi Team League",
        my_team_id="my_team",
        settings={"leagueType": "dynasty", "roster_positions": ["SUPER_FLEX"]},
        db_path=db
    )
    multi_rosters = [
        {
            "team_id": "my_team",
            "team_name": "My Team",
            "starters": [
                {"name": "QB Alpha", "pos": "QB"},
                {"name": "P_WR_30", "pos": "WR"},
                {"name": "P_TE_30", "pos": "TE"},
            ],
            "bench": []
        },
        {
            "team_id": "opp_nq",
            "team_name": "Nonqualifying Opponent",
            "starters": [
                {"name": "QB Alpha", "pos": "QB"},
                {"name": "P_RB_50", "pos": "RB"},
                {"name": "P_WR_30", "pos": "WR"},
                {"name": "P_TE_30", "pos": "TE"},
            ],
            "bench": []
        },
    ]
    for score in (10, 20, 30, 40):
        multi_rosters.append({
            "team_id": f"low_{score}",
            "team_name": f"Low {score}",
            "starters": [
                {"name": "QB Gamma", "pos": "QB"},
                {"name": f"P_RB_{score}", "pos": "RB"},
            ],
            "bench": []
        })
    # 5 qualifying opponents with increasing/tied RB scores
    for idx, score in enumerate([70, 80, 90, 100, 100], 1):
        multi_rosters.append({
            "team_id": f"opp_{idx}",
            "team_name": f"Opponent {idx}",
            "starters": [
                {"name": "QB Gamma", "pos": "QB"},
                {"name": f"P_RB_{score}", "pos": "RB"},
                {"name": "P_WR_30", "pos": "WR"},
                {"name": "P_TE_30", "pos": "TE"},
            ],
            "bench": []
        })
    mgr.save_roster_snapshots("league_r02_multi", multi_rosters, db_path=db)
    pr_multi = mgr.get_league_power_rankings("league_r02_multi", db_path=db)

    print(json.dumps({
        "pr_trade": pr_trade,
        "pr_single": pr_single,
        "pr_multi": pr_multi,
    }))
finally:
    mgr.PLAYERS_JSON = orig_players_json
    mgr.PROJECT_ROOT = orig_project_root
    reset_mgr_globals()
    shutil.rmtree(temp_r02_dir, ignore_errors=True)
`;

  const resR02 = pyRunner(r02PowerRankingsScript);

  // Assertions for Complementary Trade Fixture (3-team league)
  const tradeMatches = resR02.pr_trade.trade_matches;
  eq(tradeMatches.length, 1, 'R02: Exactly 1 trade recommendation between complementary teams');
  eq(tradeMatches[0].target_team_id, 't2', 'R02: Trade target is complementary opponent t2');
  eq(tradeMatches[0].my_give_pos, 'QB', 'R02: My give position is surplus QB');
  eq(tradeMatches[0].my_receive_pos, 'RB', 'R02: My receive position is deficit RB');

  const t1Grades = resR02.pr_trade.teams.find((t) => t.team_id === 't1').room_grades;
  const t2Grades = resR02.pr_trade.teams.find((t) => t.team_id === 't2').room_grades;
  eq(t1Grades.QB.percentile, 100, 'R02: Team 1 QB percentile is 100');
  eq(t1Grades.QB.grade, 'A', 'R02: Team 1 QB grade is A');
  eq(t1Grades.RB.percentile, 0, 'R02: Team 1 RB percentile is 0');
  eq(t1Grades.RB.grade, 'D', 'R02: Team 1 RB grade is D');
  eq(t1Grades.WR.percentile, 50, 'R02: Team 1 WR percentile is 50');
  eq(t1Grades.WR.grade, 'C', 'R02: Team 1 WR grade is C');
  eq(t1Grades.TE.percentile, 50, 'R02: Team 1 TE percentile is 50');
  eq(t1Grades.TE.grade, 'C', 'R02: Team 1 TE grade is C');

  eq(t2Grades.QB.percentile, 0, 'R02: Team 2 QB percentile is 0');
  eq(t2Grades.QB.grade, 'D', 'R02: Team 2 QB grade is D');
  eq(t2Grades.RB.percentile, 100, 'R02: Team 2 RB percentile is 100');
  eq(t2Grades.RB.grade, 'A', 'R02: Team 2 RB grade is A');
  eq(t2Grades.WR.percentile, 50, 'R02: Team 2 WR percentile is 50');
  eq(t2Grades.WR.grade, 'C', 'R02: Team 2 WR grade is C');
  eq(t2Grades.TE.percentile, 50, 'R02: Team 2 TE percentile is 50');
  eq(t2Grades.TE.grade, 'C', 'R02: Team 2 TE grade is C');
  // Assertions for Single-Team League Fallback
  const singleTeam = resR02.pr_single.teams[0];
  eq(singleTeam.room_grades.QB.percentile, 50, 'R02: Single team QB percentile defaults to 50');
  eq(singleTeam.room_grades.QB.grade, 'C', 'R02: Single team QB grade defaults to C');
  eq(singleTeam.room_grades.RB.percentile, 50, 'R02: Single team RB percentile defaults to 50');
  eq(singleTeam.room_grades.RB.grade, 'C', 'R02: Single team RB grade defaults to C');
  eq(singleTeam.room_grades.WR.percentile, 50, 'R02: Single team WR percentile defaults to 50');
  eq(singleTeam.room_grades.WR.grade, 'C', 'R02: Single team WR grade defaults to C');
  eq(singleTeam.room_grades.TE.percentile, 50, 'R02: Single team TE percentile defaults to 50');
  eq(singleTeam.room_grades.TE.grade, 'C', 'R02: Single team TE grade defaults to C');
  // Check full bench weighting: starter_score = 90 + 80 = 170.0, depth_score = 60.0 (full bench score), room WR total = 30.0 (50% bench weight), composite = 170*0.7 + 60*0.3 = 137.0
  eq(singleTeam.starter_score, 170.0, 'R02: Single team starter score 90 + 80 = 170.0');
  eq(singleTeam.depth_score, 60.0, 'R02: Single team depth score remains full bench score 60.0');
  eq(singleTeam.pos_totals.WR, 30.0, 'R02: Single team room WR total weights bench at 50% = 30.0');
  eq(
    singleTeam.composite_score,
    137.0,
    'R02: Single team composite 70/30 weighting = 137.0 (170*0.7 + 60*0.3)',
  );
  eq(resR02.pr_single.trade_matches.length, 0, 'R02: Single team has 0 trade matches');

  // Assertions for Multi-Team League: Cap, Ordering, Nonqualifying Opponent, Tied/Zero Rooms
  const multiMatches = resR02.pr_multi.trade_matches;
  eq(multiMatches.length, 4, 'R02: Trade recommendations capped at 4 results');
  assert(
    !multiMatches.some((m) => m.target_team_id === 'opp_nq'),
    'R02: Nonqualifying opponent opp_nq is excluded from trade matches',
  );
  assert(
    !multiMatches.some((m) => m.target_team_id.startsWith('low_')),
    'R02: Low RB opponents are excluded from trade matches',
  );
  // Verify order of matches corresponds to team order in evaluations (descending composite score: opp_4, opp_5, opp_3, opp_2)
  eq(multiMatches[0].target_team_id, 'opp_4', 'R02: First trade match is opp_4 (composite 112.0)');
  eq(multiMatches[1].target_team_id, 'opp_5', 'R02: Second trade match is opp_5 (composite 112.0)');
  eq(multiMatches[2].target_team_id, 'opp_3', 'R02: Third trade match is opp_3 (composite 105.0)');
  eq(multiMatches[3].target_team_id, 'opp_2', 'R02: Fourth trade match is opp_2 (composite 98.0)');
  // Verify my_team room percentiles: QB ties opp_nq at 100.0 (less=9/10 -> 90th percentile), WR/TE have less=4/10 -> 40th percentile
  const myTeamGrades = resR02.pr_multi.teams.find((t) => t.team_id === 'my_team').room_grades;
  eq(
    myTeamGrades.QB.percentile,
    90,
    'R02: my_team QB percentile is 90 (ties opp_nq at 100.0, less=9/10)',
  );
  eq(myTeamGrades.QB.grade, 'A', 'R02: my_team QB grade is A');
  eq(
    myTeamGrades.WR.percentile,
    40,
    'R02: my_team WR percentile is 40 (less=4 from zero-WR low teams, strictly > 0)',
  );
  eq(myTeamGrades.WR.grade, 'C', 'R02: my_team WR grade is C');
  eq(
    myTeamGrades.TE.percentile,
    40,
    'R02: my_team TE percentile is 40 (less=4 from zero-TE low teams, strictly > 0)',
  );
  eq(myTeamGrades.TE.grade, 'C', 'R02: my_team TE grade is C');
  eq(myTeamGrades.RB.score, 0.0, 'R02: Zero room score is exactly 0.0');
  eq(myTeamGrades.RB.percentile, 0, 'R02: Zero room percentile is 0');
  eq(myTeamGrades.RB.grade, 'D', 'R02: Zero room grade is D');

  // Verify qualifying opponents distribution and grades
  const opp4Grades = resR02.pr_multi.teams.find((t) => t.team_id === 'opp_4').room_grades;
  const opp1Grades = resR02.pr_multi.teams.find((t) => t.team_id === 'opp_1').room_grades;
  eq(opp4Grades.RB.percentile, 90, 'R02: opp_4 RB percentile is 90 (less=9/10)');
  eq(opp4Grades.RB.grade, 'A', 'R02: opp_4 RB grade is A');
  eq(opp1Grades.RB.percentile, 60, 'R02: opp_1 RB percentile is 60 (less=6/10)');
  eq(opp1Grades.RB.grade, 'B', 'R02: opp_1 RB grade is B');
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

  // 9.B Prepared News Matcher Direct Identity & Impact Contract Tests
  const preparedNewsMatcherScript = `
import json, sys, os
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr

p_mahomes = {"id": "p1", "name": "Patrick Mahomes", "pos": "QB", "canonical_key": "k:p1"}
p_kelce = {"id": "p2", "name": "Travis Kelce", "pos": "TE", "canonical_key": "k:p2"}
p_harrison = {"id": "p3", "name": "Marvin Harrison Jr.", "pos": "WR", "canonical_key": "k:p3"}
p_walker = {"id": "p4", "name": "Kenneth Walker III", "pos": "RB", "canonical_key": "k:p4"}
p_aj = {"id": "p5", "name": "A.J. Brown", "pos": "WR", "canonical_key": "k:p5"}
p_green = {"id": "p6", "name": "A.J. Green.", "pos": "WR", "canonical_key": "k:p6"}
p_cowboys = {"id": "p7", "name": "Dallas Cowboys", "pos": "DST", "canonical_key": "k:p7"}
p_bills = {"id": "p8", "name": "Buffalo Bills D/ST", "pos": "DST", "canonical_key": "k:p8"}
p_lamar = {"id": "p9", "name": "Lamar", "pos": "QB", "canonical_key": "k:p9"}
p_empty_name = {"id": "p10", "name": "", "pos": "RB", "canonical_key": "k:p10"}
p_josh1 = {"id": "p11", "name": "Josh Allen", "pos": "QB", "canonical_key": "k:p11"}
p_josh2 = {"id": "p12", "name": "Josh Allen", "pos": "LB", "canonical_key": "k:p12"}
p_dj1 = {"id": "p13", "name": "D.J. Moore", "pos": "WR", "canonical_key": "k:p13"}
p_dj2 = {"id": "p14", "name": "DJ Moore", "pos": "WR", "canonical_key": "k:p14"}
p_broncos = {"id": "p_single_dst", "name": "Broncos", "pos": "DST", "canonical_key": "k:broncos"}

owned = {
    p["canonical_key"]: p
    for p in [
        p_mahomes, p_kelce, p_harrison, p_walker, p_aj, p_green,
        p_cowboys, p_bills, p_lamar, p_empty_name,
        p_josh1, p_josh2, p_dj1, p_dj2, p_broncos
    ]
}

prep = mgr.prepare_news_matcher(owned)
prep_rev = mgr.prepare_news_matcher({p["canonical_key"]: p for p in [p_kelce, p_mahomes]})

def run_match(item, matcher=prep):
    return [{"name": p["name"], "impact": imp} for p, imp in mgr.match_feed_item_to_players(item, matcher)]

results = {
    "full_name_title": run_match({"title": "Patrick Mahomes throws 5 touchdowns in dominant win", "description": ""}),
    "full_name_body": run_match({"title": "Game Highlights", "description": "Chiefs tight end Travis Kelce recorded 10 receptions for 120 yards."}),
    "case_insensitivity": run_match({"title": "patrick mahomes and TRAVIS KELCE celebrate after victory", "description": ""}),
    "token_boundary": run_match({"title": "Patrick Mahomesian passes and Kelceesque catches amaze fans", "description": ""}),
    "suffix_full": run_match({"title": "Marvin Harrison Jr. made an incredible toe-tap catch", "description": ""}),
    "suffix_stripped": run_match({"title": "Marvin Harrison made an incredible catch, while Kenneth Walker rushed for 100 yards", "description": ""}),
    "literal_punctuation": run_match({"title": "A.J. Brown catches game-winner", "description": ""}),
    "punctuation_mismatch": run_match({"title": "AJ Brown catches game-winner", "description": ""}),
    "trailing_period_stripped": run_match({"title": "Veteran A.J. Green announces retirement", "description": "Ten-time Pro Bowler steps away."}),
    "empty_text": run_match({"title": "", "description": ""}),
    "whitespace_only": run_match({"title": "   ", "description": "  " + chr(9) + chr(10) + "  "}),
    "missing_keys": run_match({}),
    "unnamed_and_single_token_excluded": run_match({"title": "Lamar ran for 80 yards", "description": ""}),
    "normalized_collisions_excluded": run_match({"title": "Josh Allen passed for 300 yards and D.J. Moore had 8 catches", "description": ""}),
    "surname_only_rejected": run_match({"title": "Mahomes led the drive, but Kelce was stopped short", "description": ""}),
    "multiple_names_stable_owned_order": run_match({"title": "Travis Kelce and Patrick Mahomes connect on game-winner", "description": ""}),
    "reverse_owned_order": run_match({"title": "Patrick Mahomes and Travis Kelce connect on game-winner", "description": ""}, matcher=prep_rev),
    "dst_bare_name_rejected": run_match({"title": "Dallas Cowboys trade backup quarterback to rivals", "description": "Front office news."}),
    "dst_accepted_defense_context": run_match({"title": "Dallas Cowboys defense held opponents to under 200 yards", "description": ""}),
    "dst_accepted_dst_context": run_match({"title": "Dallas Cowboys D/ST scored two defensive touchdowns", "description": ""}),
    "dst_accepted_special_teams_context": run_match({"title": "Dallas Cowboys special teams forced a crucial fumble", "description": ""}),
    "dst_name_contains_dst_accepted": run_match({"title": "Buffalo Bills D/ST ranks first in fantasy points", "description": ""}),
    "dst_first_occurrence_no_context_later_has_context": run_match({"title": "Dallas Cowboys traded a draft pick, but later Dallas Cowboys defense held strong.", "description": ""}),
    "dst_distant_context_rejected": run_match({"title": "Dallas Cowboys were excellent in yesterday's big divisional game and their defense was dominant.", "description": ""}),
    "dst_single_token_accepted": run_match({"title": "Broncos defense forced five turnovers in blowout victory", "description": ""}),
    "impact_injury_only": run_match({"title": "Patrick Mahomes suffered an ankle sprain", "description": "Ruled out for week."}),
    "impact_breaking_only": run_match({"title": "Breaking: Patrick Mahomes signed a record contract extension", "description": "Major transaction."}),
    "impact_precedence_injury_over_breaking": run_match({"title": "Breaking: Patrick Mahomes placed on IR after surgery", "description": "Traded player is out."}),
    "impact_info_only": run_match({"title": "Patrick Mahomes attends charity press conference", "description": "Speaking to media."}),
}

print(json.dumps(results))
`;
  const resMatcher = pyRunner(preparedNewsMatcherScript);
  eq(
    resMatcher.full_name_title,
    [{ name: 'Patrick Mahomes', impact: 'info' }],
    'Prepared news matcher matches full name in title',
  );
  eq(
    resMatcher.full_name_body,
    [{ name: 'Travis Kelce', impact: 'info' }],
    'Prepared news matcher matches full name in description/body',
  );
  eq(
    resMatcher.case_insensitivity,
    [
      { name: 'Patrick Mahomes', impact: 'info' },
      { name: 'Travis Kelce', impact: 'info' },
    ],
    'Prepared news matcher matches case-insensitively in owned order',
  );
  eq(resMatcher.token_boundary, [], 'Prepared news matcher rejects sub-token / boundary mismatch');
  eq(
    resMatcher.suffix_full,
    [{ name: 'Marvin Harrison Jr.', impact: 'info' }],
    'Prepared news matcher matches full suffix',
  );
  eq(
    resMatcher.suffix_stripped,
    [
      { name: 'Marvin Harrison Jr.', impact: 'info' },
      { name: 'Kenneth Walker III', impact: 'info' },
    ],
    'Prepared news matcher matches stripped suffix variants',
  );
  eq(
    resMatcher.literal_punctuation,
    [{ name: 'A.J. Brown', impact: 'info' }],
    'Prepared news matcher matches literal punctuation',
  );
  eq(resMatcher.punctuation_mismatch, [], 'Prepared news matcher rejects punctuation mismatch');
  eq(
    resMatcher.trailing_period_stripped,
    [{ name: 'A.J. Green.', impact: 'info' }],
    'Prepared news matcher matches trailing-period stripped name',
  );
  eq(
    resMatcher.empty_text,
    [],
    'Prepared news matcher returns empty list for empty title and description',
  );
  eq(
    resMatcher.whitespace_only,
    [],
    'Prepared news matcher returns empty list for whitespace-only text',
  );
  eq(
    resMatcher.missing_keys,
    [],
    'Prepared news matcher handles feed item with missing keys gracefully',
  );
  eq(
    resMatcher.unnamed_and_single_token_excluded,
    [],
    'Prepared news matcher excludes unnamed and single-token non-DST players',
  );
  eq(
    resMatcher.normalized_collisions_excluded,
    [],
    'Prepared news matcher excludes players with normalized-name collisions',
  );
  eq(resMatcher.surname_only_rejected, [], 'Prepared news matcher rejects surname-only mentions');
  eq(
    resMatcher.multiple_names_stable_owned_order,
    [
      { name: 'Patrick Mahomes', impact: 'info' },
      { name: 'Travis Kelce', impact: 'info' },
    ],
    'Prepared news matcher preserves stable owned order for multiple matches',
  );
  eq(
    resMatcher.reverse_owned_order,
    [
      { name: 'Travis Kelce', impact: 'info' },
      { name: 'Patrick Mahomes', impact: 'info' },
    ],
    'Prepared news matcher reflects reverse owned insertion order',
  );
  eq(
    resMatcher.dst_bare_name_rejected,
    [],
    'Prepared news matcher rejects bare DST team name without defense context',
  );
  eq(
    resMatcher.dst_accepted_defense_context,
    [{ name: 'Dallas Cowboys', impact: 'info' }],
    'Prepared news matcher accepts DST with following "defense" context',
  );
  eq(
    resMatcher.dst_accepted_dst_context,
    [{ name: 'Dallas Cowboys', impact: 'info' }],
    'Prepared news matcher accepts DST with following "D/ST" context',
  );
  eq(
    resMatcher.dst_accepted_special_teams_context,
    [{ name: 'Dallas Cowboys', impact: 'info' }],
    'Prepared news matcher accepts DST with following "special teams" context',
  );
  eq(
    resMatcher.dst_name_contains_dst_accepted,
    [{ name: 'Buffalo Bills D/ST', impact: 'info' }],
    'Prepared news matcher accepts DST with D/ST in player name without following context',
  );
  eq(
    resMatcher.dst_first_occurrence_no_context_later_has_context,
    [],
    'Prepared news matcher rejects DST when first occurrence lacks context even if later occurrence has context',
  );
  eq(
    resMatcher.dst_distant_context_rejected,
    [],
    'Prepared news matcher rejects DST context further than 32 characters away',
  );
  eq(
    resMatcher.dst_single_token_accepted,
    [{ name: 'Broncos', impact: 'info' }],
    'Prepared news matcher accepts single-token DST with valid following context',
  );
  eq(
    resMatcher.impact_injury_only,
    [{ name: 'Patrick Mahomes', impact: 'injury' }],
    'Prepared news matcher assigns impact="injury"',
  );
  eq(
    resMatcher.impact_breaking_only,
    [{ name: 'Patrick Mahomes', impact: 'breaking' }],
    'Prepared news matcher assigns impact="breaking"',
  );
  eq(
    resMatcher.impact_precedence_injury_over_breaking,
    [{ name: 'Patrick Mahomes', impact: 'injury' }],
    'Prepared news matcher prioritizes injury impact over breaking news',
  );
  eq(
    resMatcher.impact_info_only,
    [{ name: 'Patrick Mahomes', impact: 'info' }],
    'Prepared news matcher assigns impact="info" when neither injury nor breaking keywords match',
  );

  // 9.C Isolated Fixed-Clock Provider Refresh & GUID Reassociation/Removal Tests
  const isolatedFixedClockNewsScript = `
import datetime, json, os, types
from scripts import in_season_manager as mgr

fixed_db = os.path.join(os.path.dirname(os.environ["TEST_DB"]), "fixed_clock_news.db")
fixed_season = "2099"
fixed_pub_date = "2099-10-10T12:00:00+00:00"
mgr._PLAYERS_CACHE = []
mgr._PLAYER_BY_NAME = {}
mgr._SLEEPER_PLAYERS_CACHE = {}
mgr._SLEEPER_IDS_BY_NAME_POS_TEAM = {}

mgr.save_league(
    "lg_fixed",
    "manual",
    "Fixed League 2099",
    fixed_season,
    my_team_id="team_1",
    my_team_source="user",
    db_path=fixed_db,
)
mgr.save_roster_snapshots(
    "lg_fixed",
    [{
        "team_id": "team_1",
        "starters": [
            {"id": "cmc", "name": "Christian McCaffrey", "pos": "RB", "team": "SF"},
            {"id": "nico", "name": "Nico Collins", "pos": "WR", "team": "HOU"},
        ],
    }],
    snapshot_date="2099-10-10",
    db_path=fixed_db,
)

cbs_xml_2099 = f"""<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>CBS Sports NFL</title>
    <item>
      <title>Christian McCaffrey placed on injured reserve with calf strain</title>
      <description>San Francisco 49ers star running back Christian McCaffrey has been placed on IR and will miss at least four games.</description>
      <link>https://www.cbssports.com/nfl/news/cmc-ir-update/</link>
      <guid>cbs-guid-2099-1</guid>
      <pubDate>{fixed_pub_date}</pubDate>
    </item>
  </channel>
</rss>"""

espn_xml_2099 = f"""<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>ESPN NFL News</title>
    <item>
      <title>Christian McCaffrey and Nico Collins lead weekly targets</title>
      <description>Both Christian McCaffrey and Nico Collins dominated in touches.</description>
      <link>https://www.espn.com/nfl/story/cmc-collins/</link>
      <guid>espn-guid-2099-1</guid>
      <pubDate>{fixed_pub_date}</pubDate>
    </item>
  </channel>
</rss>"""

orig_datetime = mgr.datetime
class Fixed2099DateTime(datetime.datetime):
    @classmethod
    def now(cls, tz=None):
        return datetime.datetime(2099, 10, 10, 12, 0, 0, tzinfo=tz or datetime.timezone.utc)

mgr.datetime = types.SimpleNamespace(
    datetime=Fixed2099DateTime,
    date=datetime.date,
    timezone=datetime.timezone,
    timedelta=datetime.timedelta,
)

try:
    ref1 = mgr.refresh_player_news(
        force=True,
        feed_fixtures={"cbs": cbs_xml_2099, "espn": espn_xml_2099},
        db_path=fixed_db,
    )
    feed1 = mgr.get_news_feed(db_path=fixed_db)

    # Repeat refresh: assert idempotency (0 new items ingested)
    ref2 = mgr.refresh_player_news(
        force=True,
        feed_fixtures={"cbs": cbs_xml_2099, "espn": espn_xml_2099},
        db_path=fixed_db,
    )

    # Revision:
    revised_cbs_2099 = cbs_xml_2099.replace("Christian McCaffrey", "Nico Collins")
    revised_espn_2099 = espn_xml_2099.replace("Nico Collins", "Unowned Opponent")

    ref3 = mgr.refresh_player_news(
        force=True,
        feed_fixtures={"cbs": revised_cbs_2099, "espn": revised_espn_2099},
        db_path=fixed_db,
    )
    feed3 = mgr.get_news_feed(db_path=fixed_db)

    cbs_items_3 = [n for n in feed3["news"] if n["source"] == "CBS Sports"]
    espn_items_3 = [n for n in feed3["news"] if n["source"] == "ESPN"]

    out = {
        "ref1_ingested": ref1["items_ingested"],
        "ref1_status": ref1["status"],
        "ref1_cbs_status": ref1["provider_status"]["cbs"]["status"],
        "ref1_espn_status": ref1["provider_status"]["espn"]["status"],
        "ref2_ingested": ref2["items_ingested"],
        "feed1_count": feed1["meta"]["total_items"],
        "feed3_count": feed3["meta"]["total_items"],
        "cbs_reassociated": len(cbs_items_3) == 1 and cbs_items_3[0]["player_name"] == "Nico Collins",
        "espn_multi_removed": len(espn_items_3) == 1 and espn_items_3[0]["player_name"] == "Christian McCaffrey",
    }
    print(json.dumps(out))
finally:
    mgr.datetime = orig_datetime
`;
  const resFixed = pyRunner(isolatedFixedClockNewsScript);
  eq(resFixed.ref1_ingested, 3, 'Isolated fixed-clock refresh ingests stories from both providers');
  eq(resFixed.ref1_status, 'ok', 'Isolated fixed-clock refresh returns overall status=ok');
  eq(resFixed.ref1_cbs_status, 'ok', 'Isolated fixed-clock CBS provider status is ok');
  eq(resFixed.ref1_espn_status, 'ok', 'Isolated fixed-clock ESPN provider status is ok');
  eq(
    resFixed.ref2_ingested,
    0,
    'Isolated fixed-clock repeat refresh is strictly idempotent (0 ingested)',
  );
  eq(
    resFixed.feed1_count,
    3,
    'Isolated fixed-clock initial feed contains exactly 3 stories across providers',
  );
  eq(
    resFixed.feed3_count,
    2,
    'Isolated fixed-clock revised feed retains exactly 2 stories after reassociation/removal',
  );
  assert(
    resFixed.cbs_reassociated,
    'Revised CBS GUID drops stale player and reassociates new player',
  );
  assert(
    resFixed.espn_multi_removed,
    'Revised ESPN GUID drops unmentioned player while retaining remaining match',
  );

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
