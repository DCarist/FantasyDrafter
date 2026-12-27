// Test Suite for In-Season Roster Management, Date-Partitioned Snapshots,
// News Aggregation, Waiver Matrix, and Power Rankings
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import {
  assert,
  createTempFixture,
  eq,
  finishSuite,
  printSuiteHeader,
  resetFailures,
  runPythonJson,
} from './test-helper.mjs';

resetFailures();
printSuiteHeader('In-Season Roster Management & Multi-League Engine');

const { dir: tempDir, cleanup: cleanupTempDir } = createTempFixture('fantasy-in-season-manager-');
const TEST_DB = join(tempDir, 'manager.db');
try {
  // 1. Python In-Season Manager Core Engine & SQLite Verification
  const pyRunner = (script) => {
    return runPythonJson(script, {
      env: { TEST_DB },
    });
  };

  // 1 & 2. Cohesive Initialization, Seed Data, and Date-Partitioned Historical Snapshots Daily Upsert
  const initSeedAndHistoryScript = `
import json, sys, os
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr

db = os.environ["TEST_DB"]
mgr.init_db(db)
mgr.seed_demo_data(db_path=db)
leagues = mgr.get_leagues(db_path=db)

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
    "init_seed": {
        "leagues_count": len(leagues),
        "leagues": leagues
    },
    "history": {
        "initial_history_len": initial_count,
        "after_history_len": len(history_after_upsert),
        "updated_points": t12_points,
        "latest_teams_count": len(latest_rosters)
    }
}))
`;

  const resInitHistory = pyRunner(initSeedAndHistoryScript);
  const res1 = resInitHistory.init_seed;
  eq(res1.leagues_count, 2, 'Seeded exactly 2 leagues (Sleeper + ESPN)');
  assert(
    res1.leagues.some((l) => l.platform === 'sleeper'),
    'Contains Sleeper league',
  );
  assert(
    res1.leagues.some((l) => l.platform === 'espn'),
    'Contains ESPN league',
  );

  const res2 = resInitHistory.history;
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

    def mock_urlopen_sec3(req, timeout=10):
        raise OSError("Unavailable in section 3")
    orig_u_3 = mgr.urllib.request.urlopen
    mgr.urllib.request.urlopen = mock_urlopen_sec3
    mgr.clear_projection_cache()
    try:
        team_view = mgr.get_team_view_data(lid, team_id='1', db_path=db)
    finally:
        mgr.urllib.request.urlopen = orig_u_3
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
    mgr.clear_projection_cache()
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

# Controlled projection transport for deterministic test execution
def mock_urlopen_sec4(req, timeout=10):
    url = req.full_url if hasattr(req, "full_url") else str(req)
    class DummyResp:
        def __init__(self, data):
            self.data = data
        def read(self):
            return self.data.encode("utf-8")
        def __enter__(self):
            return self
        def __exit__(self, *args):
            pass
    if "state/nfl" in url:
        return DummyResp(json.dumps({"season": "2026", "week": 3, "season_type": "regular"}))
    return DummyResp(json.dumps([
        {"player_id": "9221", "season": "2026", "week": 3, "season_type": "regular", "stats": {
            "rush_yd": 97.65, "rush_td": 0.72, "rec": 4.33, "rec_yd": 30.45, "rec_td": 0.28, "fum_lost": 0.1
        }},
        {"player_id": "11237", "season": "2026", "week": 3, "season_type": "regular", "stats": {
            "rush_yd": 4.9, "rush_td": 0.03, "rec": 0.34, "rec_yd": 2.76, "rec_td": 0.02, "fum_lost": 0.01
        }},
        {"player_id": "6797", "season": "2026", "week": 3, "season_type": "regular", "stats": {
            "pass_yd": 260.0, "pass_td": 2.0, "pass_int": 1.0, "rush_yd": 20.0, "rush_td": 0.0
        }},
        {"player_id": "13404", "season": "2026", "week": 3, "season_type": "regular", "stats": {
            "adp": 1000.0
        }},
        {"player_id": "w_low", "season": "2026", "week": 3, "season_type": "regular", "stats": {
            "rec": 3.0, "rec_yd": 30.0, "rec_td": 0.0
        }},
        {"player_id": "w_high", "season": "2026", "week": 3, "season_type": "regular", "stats": {
            "rec": 8.0, "rec_yd": 110.0, "rec_td": 1.0
        }},
        {"player_id": "4984", "season": "2026", "week": 3, "season_type": "regular", "stats": {
            "pass_yd": 280.0, "pass_td": 2.5, "pass_int": 0.5, "rush_yd": 30.0, "rush_td": 0.5
        }},
        {"player_id": "9488", "season": "2026", "week": 3, "season_type": "regular", "stats": {
            "rec": 8.0, "rec_yd": 90.0, "rec_td": 1.0
        }}
    ]))

orig_u_4 = mgr.urllib.request.urlopen
mgr.urllib.request.urlopen = mock_urlopen_sec4
mgr.clear_projection_cache()
mgr.get_weekly_projection_context({"season": "2026"})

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
    ("DAL", 2026, json.dumps([{"week": 3, "opponent": "BYE", "status": "BYE"}, {"week": 4, "opponent": "NYG", "game_date": "2026-10-04T17:00Z"}])),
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
mgr.urllib.request.urlopen = orig_u_4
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
    'OUT',
    'R01: Stale OUT remains a warning rather than implying recovery',
  );
  eq(
    resR01.c3_stale_out.conf,
    'roster_unconfirmed',
    'R01: Stale injury does not acquire current dated confidence',
  );

  eq(resR01.c4_absent_date.status, 'OUT', 'R01: Undated injury remains a warning');
  eq(resR01.c4_absent_date.conf, 'roster_unconfirmed', 'R01: Undated injury remains unconfirmed');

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
  const draftLogic = require('./draft-logic.js');
  const sandbox = {
    ...draftLogic,
    normalizeInjuryStatus: draftLogic.normalizeInjuryStatus,
    getInjuryAdjustment: draftLogic.getInjuryAdjustment,
    STATUS_CODE_MAP: draftLogic.STATUS_CODE_MAP,
    window: {},
    globalThis: {},
    localStorage: { getItem: () => null, setItem: () => {} },
  };
  sandbox.window = sandbox;
  sandbox.global = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const codeDraftLogic = fs.readFileSync('draft-logic.js', 'utf8');
  vm.runInContext(codeDraftLogic, sandbox);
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
    "local_player_leagues": [league["id"] for player in index_res["players"].values() if player["name"] == "Unique Local Guy" for league in player["leagues"]],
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
  eq(
    res8.local_player_leagues,
    ['test_manual_lg'],
    'The local player retains ownership in the verified manual league',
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
def mock_urlopen_section9(req, timeout=10):
    url = req.full_url if hasattr(req, "full_url") else str(req)
    class DummyResp:
        def __init__(self, data):
            self.data = data
        def read(self):
            return self.data.encode("utf-8")
        def __enter__(self):
            return self
        def __exit__(self, *args):
            pass
    if url.endswith("/users"):
        return DummyResp(json.dumps([{"user_id": "u1", "display_name": "commish_dan"}]))
    elif url.endswith("/rosters"):
        return DummyResp(json.dumps([{"roster_id": 1, "owner_id": "u1", "starters": [], "players": [], "settings": {"wins": 2, "losses": 1, "fpts": 100}}]))
    else:
        return DummyResp(json.dumps({"name": "Sleeper Sync League", "season": "2026", "total_rosters": 12, "roster_positions": ["QB"]}))

orig_urlopen_9 = mgr.urllib.request.urlopen
mgr.urllib.request.urlopen = mock_urlopen_section9
try:
    ref_sync = mgr.refresh_player_news(sync_rosters=True, feed_fixtures={"cbs": empty_feed, "espn": empty_feed}, db_path=sync_db)
finally:
    mgr.urllib.request.urlopen = orig_urlopen_9

synced_leagues = mgr.get_leagues(db_path=sync_db)
synced_lg = next((l for l in synced_leagues if l["id"] == "sleeper_sync_test"), None)
sync_rosters_saved = (
    synced_lg is not None
    and synced_lg.get("settings", {}).get("username") == "commish_dan"
    and synced_lg.get("my_team_source") == "platform"
    and synced_lg.get("my_team_id") == "1"
)
sync_rosters_status = (
    ref_sync.get("league_statuses", {}).get("sleeper_sync_test", {}).get("ok") is True
    and ref_sync.get("league_statuses", {}).get("sleeper_sync_test", {}).get("platform") == "sleeper"
)

feed_results = {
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
    "sync_rosters_saved": sync_rosters_saved,
    "sync_rosters_status": sync_rosters_status,
}

# 9.B Prepared News Matcher Direct Identity & Impact Contract Tests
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

matcher_results = {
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

print(json.dumps({
    "feed": feed_results,
    "matcher": matcher_results,
}))
`;
  const resNewsFeedAndMatcher = pyRunner(newsFeedScript);
  const res9 = resNewsFeedAndMatcher.feed;
  const resMatcher = resNewsFeedAndMatcher.matcher;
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
    res9.sync_rosters_saved,
    'refresh_player_news(sync_rosters=True) syncs league, preserves settings and platform team source in SQLite',
  );
  assert(
    res9.sync_rosters_status,
    'refresh_player_news returns per-league sync statuses with platform when sync_rosters=True',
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
mgr.refresh_nfl_data = lambda **kwargs: {
    "ok": True,
    "season": 2026,
    "requested_weeks": [],
    "refreshed_weeks": [],
    "empty_weeks": [],
    "failed_weeks": [],
    "cached": False,
    "logs_synced": 0,
    "error": None,
    "schedules": {"ok": True, "refreshed": True},
}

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

  // 11. Phase 3 Concurrency, Refresh Lifecycle, and Batched Storage
  const { dir: tempDirPhase3, cleanup: cleanupTempDirPhase3 } =
    createTempFixture('fantasy-phase3-clean-');
  try {
    const phase3Runner = (script) => {
      return runPythonJson(script, {
        env: { P3_DIR: tempDirPhase3 },
      });
    };

    const phase3Script = `
import json, sys, os, time, threading, tempfile, sqlite3, urllib.request, urllib.error
import datetime
import types
from unittest.mock import patch
from concurrent.futures import ThreadPoolExecutor

class FixedDateTime(datetime.datetime):
    @classmethod
    def now(cls, tz=None):
        value = cls(2026, 9, 1, 12, tzinfo=datetime.timezone.utc)
        return value.astimezone(tz) if tz else value.replace(tzinfo=None)

sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr
mgr.datetime = types.SimpleNamespace(datetime=FixedDateTime, date=datetime.date, timezone=datetime.timezone, timedelta=datetime.timedelta)

p3_dir = os.environ["P3_DIR"]
p3_db = os.path.join(p3_dir, "phase3_test.db")
p3_dataset = os.path.join(p3_dir, "players_dataset.json")

class MockHttpResponse:
    def __init__(self, data, etag="tag1", last_mod="Thu, 10 Sep 2026 14:00:00 GMT"):
        self.data = data
        self.headers = {"ETag": etag, "Last-Modified": last_mod}
    def read(self, max_bytes=None):
        return self.data.encode("utf-8")
    def __enter__(self):
        return self
    def __exit__(self, *args):
        pass

# 1. R10 Dataset Generation Lifecycle & Invalidation: held loader barrier, duplicate legacy news suppression, dated injury precedence
ds1 = {
    "players": [
        {"name": "Alpha Runner", "pos": "RB", "team": "MIN", "bye": 7, "injury": {"status": "OUT"}},
        {"name": "Alpha Runner", "pos": "RB", "team": "MIN", "bye": 8},
        {"name": "Beta Receiver", "pos": "WR", "team": "DET", "bye": 9},
    ],
    "depthCharts": {"MIN": {"rb": [{"name": "Alpha Runner", "rank": 1}, {"name": "Backup Runner", "rank": 2}]}},
    "injuriesUpdated": "2026-09-01T00:00:00Z"
}
with open(p3_dataset, "w", encoding="utf-8") as f:
    json.dump(ds1, f)

mgr.PLAYERS_JSON = p3_dataset
mgr.invalidate_player_dataset()

# Seed legacy news for Alpha Runner to verify duplicate master name suppresses legacy fallback
mgr.init_db(p3_db)
mgr.save_player_news([{
    "player_name": "Alpha Runner",
    "headline": "Legacy Alpha Story",
    "body": "Legacy story body",
    "impact": "info",
    "timestamp": "2026-09-01T00:00:00Z",
    "origin": "legacy"
}], db_path=p3_db)

# Seed minimal league for dossier check
mgr.save_league("p3_seed_lg", "manual", "Seed League", "2026", {}, my_team_id="1", my_team_source="user", db_path=p3_db)
mgr.save_roster_snapshots("p3_seed_lg", [{"team_id": "1", "starters": []}], snapshot_date="2026-09-01", db_path=p3_db)

# Avoid dossier auto-sync: this fixture supplies its own schedules and game logs.
with mgr.get_db_connection(p3_db) as initial_conn:
    initial_conn.execute("INSERT INTO player_game_logs(season,week,player_id,player_name,pos,team,opp,stats_json,updated_at) VALUES(2026,1,'sentinel','Other Player','QB','MIN','BUF','{}','2026-09-01')")
    initial_conn.execute("INSERT INTO nfl_team_schedules VALUES(2026,'MIN','[]','2026-09-01')")
initial_conn.close()

dossier_pre = mgr.get_player_details("Alpha Runner", db_path=p3_db)
r10_dup_news_suppressed = len(dossier_pre.get("news", [])) == 0

# Test real resolve_player_injury_status dated precedence with fixed UTC now matching injuriesUpdated
inj_status, inj_src = mgr.resolve_player_injury_status({"name": "Alpha Runner", "injury": {"status": "QUESTIONABLE"}})
r10_dated_injury_precedence = (inj_status == "OUT" and inj_src == "dated")
r10_first_match_bye = (mgr.get_player_by_name("Alpha Runner").get("bye") == 7)

# Held loader barrier: json.load wrapper captures old data, blocks until new data written and invalidated
parse_started = threading.Event()
dataset_written = threading.Event()
orig_json_load = json.load

def held_json_load(fp, *args, **kwargs):
    data = orig_json_load(fp, *args, **kwargs)
    if fp.name == p3_dataset:
        parse_started.set()
        assert dataset_written.wait(timeout=5.0), 'dataset replacement did not release loader'
    return data

json.load = held_json_load
mgr.invalidate_player_dataset()
loaded_datasets = []
loader_thread = threading.Thread(target=lambda: loaded_datasets.append(mgr.load_players_data()))
loader_thread.start()

assert parse_started.wait(timeout=5.0), 'cold loader did not reach controlled parse'
ds2 = {
    "players": [
        {"name": "Alpha Runner", "pos": "RB", "team": "MIN", "bye": 7},
        {"name": "Gamma TE", "pos": "TE", "team": "GB", "bye": 10},
    ],
    "depthCharts": {"MIN": {"rb": [{"name": "Alpha Runner", "rank": 1}]}},
    "injuriesUpdated": "2026-09-15T12:00:00Z"
}
with open(p3_dataset, "w", encoding="utf-8") as f:
    json.dump(ds2, f)

mgr._SLEEPER_PLAYERS_CACHE = {"99": {"name": "Sleeper Preserved"}}
mgr._PROJECTIONS_CACHE[("2026", 1)] = {"context": {"status": "ready"}, "timestamp": 12345, "fetched_at": "t", "generation": 0, "status": "ready"}
mgr.invalidate_player_dataset()

dataset_written.set()
loader_thread.join(timeout=5.0)
assert not loader_thread.is_alive(), 'invalidated loader did not finish'
json.load = orig_json_load
assert loaded_datasets == [ds2["players"]], 'invalidated loader returned its stale parse'
assert mgr.load_players_data() == ds2["players"], 'older parse republished over replacement'

dossier_post = mgr.get_player_details("Alpha Runner", db_path=p3_db)
r10_post_news_permitted = (len(dossier_post.get("news", [])) == 1 and dossier_post["news"][0]["headline"] == "Legacy Alpha Story")
r10_sleeper_preserved = ("99" in (mgr._SLEEPER_PLAYERS_CACHE or {}))
r10_projections_preserved = (("2026", 1) in mgr._PROJECTIONS_CACHE)
mgr.delete_league("p3_seed_lg", db_path=p3_db)

# 2. R11 & R25 Multi-League Database:
mgr.init_db(p3_db)

mgr.save_league("lg1", "sleeper", "League 1", "2026", {"scoring_settings": {"rec": 1.0}}, my_team_id="1", my_team_source="user", db_path=p3_db)
mgr.save_roster_snapshots("lg1", [
    {"team_id": "1", "team_name": "Mine 1", "starters": [{"name": "Alpha Runner", "pos": "RB", "team": "MIN", "id": "4984"}], "wins": 5, "losses": 2},
    {"team_id": "2", "team_name": "Opp 1", "taxi": [], "wins": 2, "losses": 5},
], snapshot_date="2026-09-01", db_path=p3_db)

mgr.save_roster_snapshots("lg1", [
    {"team_id": "1", "team_name": "Mine 1", "starters": [{"name": "Alpha Runner", "pos": "RB", "team": "MIN", "id": "4984"}], "wins": 6, "losses": 2},
    {"team_id": "2", "team_name": "Opp 1", "taxi": [], "wins": 2, "losses": 6},
], snapshot_date="2026-09-08", db_path=p3_db)

mgr.save_league("lg2", "espn", "League 2", "2026", {"scoring_settings": {}}, my_team_id="10", my_team_source="user", db_path=p3_db)
mgr.save_roster_snapshots("lg2", [
    {"team_id": "10", "team_name": "Mine 2", "bench": [{"name": "Alpha Runner", "pos": "RB", "team": "MIN", "id": "espn_alpha"}], "wins": 4, "losses": 3},
    {"team_id": "20", "team_name": "Opp 2", "ir": [], "wins": 3, "losses": 4},
], snapshot_date="2026-09-05", db_path=p3_db)

mgr.save_league("lg3_past", "manual", "Past League", "2025", {}, my_team_id="1", my_team_source="user", db_path=p3_db)
mgr.save_roster_snapshots("lg3_past", [{"team_id": "1", "starters": []}], snapshot_date="2025-12-01", db_path=p3_db)

mgr.save_league("lg4_nosnap", "manual", "No Snap League", "2026", {}, my_team_id="1", my_team_source="user", db_path=p3_db)

mgr.save_league("lg5_unverified", "manual", "Unverified League", "2026", {}, my_team_id="1", my_team_source="unverified", db_path=p3_db)
mgr.save_roster_snapshots("lg5_unverified", [{"team_id": "1", "team_name": "T1"}], snapshot_date="2026-09-01", db_path=p3_db)
conn_dt = mgr.get_db_connection(p3_db)
with conn_dt:
    conn_dt.execute("UPDATE roster_snapshots SET refreshed_at = '2026-09-12T00:00:00' WHERE league_id = 'lg5_unverified'")
conn_dt.close()

mgr.save_league("lg6_absent", "manual", "Absent Team League", "2026", {}, my_team_id="1", my_team_source="user", db_path=p3_db)
mgr.save_roster_snapshots("lg6_absent", [{"team_id": "1", "team_name": "Present Older"}], snapshot_date="2026-09-01", db_path=p3_db)
mgr.save_roster_snapshots("lg6_absent", [{"team_id": "2", "team_name": "Other Newest"}], snapshot_date="2026-09-08", db_path=p3_db)

mgr.save_league("lg_opp", "manual", "Opponent League", "2026", {}, my_team_id="1", my_team_source="user", db_path=p3_db)
mgr.save_roster_snapshots("lg_opp", [
    {"team_id": "1", "team_name": "Mine Opp Lg", "starters": []},
    {"team_id": "2", "team_name": "Bob Squad", "owner_name": "Opponent Bob", "taxi": [{"name": "Alpha Runner", "pos": "RB", "team": "MIN", "id": "opp_a"}]},
], snapshot_date="2026-09-08", db_path=p3_db)

mgr.save_league("lg_avail", "manual", "Available League", "2026", {}, my_team_id="1", my_team_source="user", db_path=p3_db)
mgr.save_roster_snapshots("lg_avail", [
    {"team_id": "1", "team_name": "Mine Avail", "starters": []},
    {"team_id": "2", "team_name": "Opp Avail", "starters": []},
], snapshot_date="2026-09-08", db_path=p3_db)

idx_1 = mgr.get_owned_player_index("2026", db_path=p3_db)
r11_included_ids = sorted(lg["id"] for lg in idx_1["included_leagues"])
r11_excluded_reasons = {lg["id"]: lg["reason"] for lg in idx_1["excluded_leagues"]}
r11_absent_excluded = (r11_excluded_reasons.get("lg6_absent") == "TEAM_NOT_IN_SNAPSHOT")
lg5_ex = next(lg for lg in idx_1["excluded_leagues"] if lg["id"] == "lg5_unverified")
r11_hist_freshness = (lg5_ex.get("last_refreshed") == "2026-09-12T00:00:00")

alpha_p = idx_1["players"].get("sleeper:4984")
if alpha_p:
    alpha_p["name"] = "MUTATED_BY_CALLER"
idx_fresh = mgr.get_owned_player_index("2026", db_path=p3_db)
r11_cache_read_only = (idx_fresh["players"].get("sleeper:4984", {}).get("name") == "Alpha Runner")

ext_conn = sqlite3.connect(p3_db)
with ext_conn:
    ext_conn.execute("UPDATE roster_snapshots SET bench_json = '[{\\"name\\": \\"External Bench Player\\", \\"pos\\": \\"WR\\", \\"team\\": \\"DET\\", \\"id\\": \\"eb1\\"}]' WHERE league_id = 'lg1' AND snapshot_date = '2026-09-08' AND team_id = '1'")
ext_conn.close()

idx_2 = mgr.get_owned_player_index("2026", db_path=p3_db)
r11_ext_detected = (any(p.get("name") == "External Bench Player" for p in idx_2["players"].values()))

mgr.load_sleeper_players_cache()
idx_3 = mgr.get_owned_player_index("2026", db_path=p3_db)
r11_sleeper_gen_invalidation = (idx_3 is not None)

# 3. R12 Legacy Schema Migration, Re-init, Multiple Chunks with Matches on Both Sides, Ties & Nonpositive Limit
p3_legacy_db = os.path.join(p3_dir, "legacy_news.db")
leg_conn = sqlite3.connect(p3_legacy_db)
with leg_conn:
    leg_conn.execute("""
        CREATE TABLE player_news (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            player_id TEXT,
            player_name TEXT NOT NULL,
            headline TEXT NOT NULL,
            body TEXT NOT NULL,
            source TEXT NOT NULL DEFAULT 'FantasyDrafter',
            impact TEXT NOT NULL DEFAULT 'info',
            timestamp TEXT NOT NULL,
            created_at TEXT NOT NULL,
            provider TEXT,
            upstream_item_id TEXT,
            canonical_player_key TEXT,
            source_url TEXT,
            origin TEXT NOT NULL DEFAULT 'legacy'
        )
    """)
    leg_conn.execute("""
        INSERT INTO player_news (player_name, headline, body, impact, timestamp, created_at, provider, upstream_item_id, canonical_player_key, origin)
        VALUES
        ('Target Player Chunk1', 'Chunk 1 Headline', 'body', 'info', '2026-09-10T12:00:00Z', '2026-09-10', 'cbs', 'u_chk1', 'can_chk1', 'feed'),
        ('Target Player Chunk2', 'Chunk 2 Headline', 'body', 'injury', '2026-09-10T12:00:00Z', '2026-09-10', 'espn', 'u_chk2', 'can_chk2', 'feed'),
        ('Target Player Chunk3', 'Chunk 3 Older', 'body', 'info', '2026-09-09T10:00:00Z', '2026-09-09', 'cbs', 'u_chk3', 'can_chk3', 'feed'),
        ('A.J. Brown', 'AJ Injury news', 'body', 'injury', '2026-09-08T08:00:00Z', '2026-09-08', NULL, NULL, NULL, 'legacy')
    """)
leg_conn.close()

mgr.init_db(p3_legacy_db)
mgr.init_db(p3_legacy_db)

mgr.save_player_news([{
    "player_name": "Target Player Chunk1 Revised",
    "headline": "Chunk 1 Revised Headline",
    "body": "Revised body",
    "impact": "info",
    "timestamp": "2026-09-10T12:00:00Z",
    "provider": "cbs",
    "upstream_item_id": "u_chk1",
    "canonical_player_key": "can_chk1",
    "origin": "feed"
}], db_path=p3_legacy_db)

cross_chunk_targets = (
    [f"Dud Player A {i}" for i in range(199)] + ["Target Player Chunk1 Revised"] +
    [f"Dud Player B {i}" for i in range(199)] + ["Target Player Chunk2"] +
    [f"Dud Player C {i}" for i in range(99)] + ["Target Player Chunk3"]
)
cross_chunk_res = mgr.get_player_news(player_names=cross_chunk_targets, limit=3, db_path=p3_legacy_db)
r12_cross_chunk_count = len(cross_chunk_res) == 3
r12_cross_chunk_order = (cross_chunk_res[0]["headline"] == "Chunk 2 Headline" and cross_chunk_res[1]["headline"] == "Chunk 1 Revised Headline")
r12_revised_name_matched = (cross_chunk_res[1]["player_name"] == "Target Player Chunk1 Revised")

cross_chunk_lim0 = mgr.get_player_news(player_names=cross_chunk_targets, limit=0, db_path=p3_legacy_db)
r12_lim0_eff1 = (len(cross_chunk_lim0) == 1 and cross_chunk_lim0[0]["headline"] == "Chunk 2 Headline")

unfiltered_none_lim0 = mgr.get_player_news(player_names=None, limit=0, db_path=p3_legacy_db)
unfiltered_list_lim0 = mgr.get_player_news(player_names=[], limit=0, db_path=p3_legacy_db)
unfiltered_none_lim2 = mgr.get_player_news(player_names=None, limit=2, db_path=p3_legacy_db)
r12_legacy_unfiltered_ok = (len(unfiltered_none_lim0) == 0 and len(unfiltered_list_lim0) == 0 and len(unfiltered_none_lim2) == 2)
r12_no_col_leak = ("player_name_normalized" not in cross_chunk_res[0] and "player_name_normalized" not in unfiltered_none_lim2[0])

# 4. R13 Batched Dossier Assembly Exact Values:
conn_dossier = mgr.get_db_connection(p3_db)
with conn_dossier:
    conn_dossier.execute("INSERT INTO player_game_logs(season, week, player_id, player_name, pos, team, opp, off_snp, tm_off_snp, snap_pct, fantasy_pts_ppr, stats_json, updated_at) VALUES(2026, 1, '4984', 'Alpha Runner', 'RB', 'MIN', 'BUF', 20, 50, 40.0, 12.0, '{}', '2026-09-08')")
    conn_dossier.execute("INSERT INTO player_game_logs(season, week, player_id, player_name, pos, team, opp, off_snp, tm_off_snp, snap_pct, fantasy_pts_ppr, stats_json, updated_at) VALUES(2026, 2, '4984', 'Alpha Runner', 'RB', 'MIN', 'CHI', 30, 50, 60.0, 18.0, '{}', '2026-09-15')")
    conn_dossier.execute("UPDATE nfl_team_schedules SET schedule_json=? WHERE season=2026 AND team='MIN'", (json.dumps([{"week": 3, "opponent": "BUF", "is_final": False, "home_away": "home"}]),))
    conn_dossier.execute("INSERT INTO defensive_rankings(season, team, pos, rank, points_allowed_avg, updated_at) VALUES(2026, 'BUF', 'RB', 8, 14.5, '2026-09-08')")
conn_dossier.close()

dossier = mgr.get_player_details("Alpha Runner", db_path=p3_db)
r13_games_played = (dossier.get("season_summary", {}).get("games_played") == 2)
r13_total_snaps = (dossier.get("season_summary", {}).get("total_snaps") == 50.0)
r13_avg_snap_pct = (dossier.get("season_summary", {}).get("avg_snap_pct") == 50.0)
r13_pts_ppr_total = (dossier.get("season_summary", {}).get("pts_ppr_total") == 30.0)
r13_pts_ppr_avg = (dossier.get("season_summary", {}).get("pts_ppr_avg") == 15.0)
r13_next_opp = (dossier.get("next_matchup", {}).get("opponent") == "BUF")
r13_next_tier = (dossier.get("next_matchup", {}).get("defensive_rank", {}).get("tier") == "tough")
r13_rostered_record = next(lg for lg in dossier["portfolio"]["rostered"] if lg["league_id"] == "lg1")["record"] == "6-2"
r13_portfolio_opp = any(opp.get("owner") == "Opponent Bob" and opp.get("league_id") == "lg_opp" for opp in dossier.get("portfolio", {}).get("opponent_owned", []))
r13_portfolio_avail = any(av.get("league_id") == "lg_avail" for av in dossier["portfolio"]["waivers"])
r13_no_dossier_col_leak = all("player_name_normalized" not in item for item in dossier.get("news", []))

# 5. R14 Direct League Count & Batched get_leagues
r14_direct_count = mgr.get_leagues_count(db_path=p3_db)
all_leagues_p3 = mgr.get_leagues(db_path=p3_db)
r14_count_exact = (r14_direct_count == len(all_leagues_p3))
lg1_batched = next(lg for lg in all_leagues_p3 if lg["id"] == "lg1")
r14_lg1_batched_ok = (lg1_batched.get("team_count") == 2 and lg1_batched.get("latest_snapshot_date") == "2026-09-08")

# A real WAL writer commits between league metadata and roster reads.
# The current call must retain its old snapshot; the next call must see the new one.
transaction_db = os.path.join(p3_dir, "read_snapshot.db")
mgr.save_league("tx", "manual", "Transaction League", "2026", {}, my_team_id="1", my_team_source="user", db_path=transaction_db)
mgr.save_roster_snapshots("tx", [
    {"team_id": "1", "starters": [{"name": "Alpha Runner", "pos": "RB", "team": "MIN"}]},
    {"team_id": "2", "starters": [{"name": "Gamma Receiver", "pos": "WR", "team": "DEN"}]},
], snapshot_date="2026-09-01", db_path=transaction_db)
external_writer = sqlite3.connect(transaction_db)
assert external_writer.execute("PRAGMA journal_mode=WAL").fetchone()[0] == "wal"
writer_committed = threading.Event()
def read_boundary(action, table, column, database, trigger):
    if action == sqlite3.SQLITE_READ and table == "roster_snapshots" and column == "starters_json" and not writer_committed.is_set():
        with external_writer:
            external_writer.execute("UPDATE leagues SET my_team_id='2' WHERE id='tx'")
            external_writer.execute("UPDATE roster_snapshots SET starters_json=? WHERE league_id='tx' AND team_id='1'", (json.dumps([{"name": "Changed Player", "pos": "RB", "team": "MIN"}]),))
        writer_committed.set()
    return sqlite3.SQLITE_OK
real_connection = mgr.get_db_connection
def connection_with_boundary(path):
    connection = real_connection(path)
    connection.set_authorizer(read_boundary)
    return connection
with patch.object(mgr, "get_db_connection", side_effect=connection_with_boundary):
    during_commit = mgr.get_owned_player_index("2026", db_path=transaction_db)
assert writer_committed.is_set(), 'external writer did not cross the actual read boundary'
assert {p["name"] for p in during_commit["players"].values()} == {"Alpha Runner"}, during_commit
after_commit = mgr.get_owned_player_index("2026", db_path=transaction_db)
assert {p["name"] for p in after_commit["players"].values()} == {"Gamma Receiver"}, after_commit
external_writer.close()

# 6. R15 Fixed-Clock Projections Lifecycle, Single-Flight Barrier, Overflow Handling & Clear
mgr.clear_projection_cache()

simulated_time = 10000.0
orig_time = mgr.time.time
mgr.time.time = lambda: simulated_time

transport_calls = 0
barrier_entered = threading.Event()
barrier_release = threading.Event()

def mock_urlopen_projections(req, timeout=10):
    global transport_calls
    url = req.full_url if hasattr(req, "full_url") else str(req)
    transport_calls += 1
    if "state/nfl" in url:
        barrier_entered.set()
        assert barrier_release.wait(timeout=5.0), 'state transport did not release'
        return MockHttpResponse(json.dumps({"season": "2026", "season_type": "regular", "week": 1}))
    return MockHttpResponse(json.dumps([{"player_id": "4984", "season": "2026", "season_type": "regular", "week": 1, "stats": {"pts_half": 22.5}}]))

orig_urlopen = mgr.urllib.request.urlopen
mgr.urllib.request.urlopen = mock_urlopen_projections

# Single-flight joined wait barrier:
t1_res = {}
t2_res = {}
def run_t1():
    t1_res["ctx"] = mgr.get_weekly_projection_context({"season": "2026"})
def run_t2():
    assert barrier_entered.wait(timeout=5.0)
    t2_res["ctx"] = mgr.get_weekly_projection_context({"season": "2026"})

th1 = threading.Thread(target=run_t1)
th2 = threading.Thread(target=run_t2)
th1.start()
assert barrier_entered.wait(timeout=5.0), 'state owner did not enter transport'
join_entered = threading.Event()
state_op = mgr._IN_FLIGHT_STATE
state_wait = state_op.event.wait
def observed_join(*args, **kwargs):
    join_entered.set()
    return state_wait(*args, **kwargs)
with patch.object(state_op.event, "wait", side_effect=observed_join):
    th2.start()
    assert join_entered.wait(timeout=5.0), 'same-source reader did not join'
    barrier_release.set()
    th1.join(timeout=5.0)
    th2.join(timeout=5.0)
assert not th1.is_alive() and not th2.is_alive(), 'projection waiters did not finish'

r15_singleflight_joined = (
    transport_calls == 2
    and t1_res.get("ctx", {}).get("status") == "ready"
    and t2_res.get("ctx", {}).get("status") == "ready"
)

# 1800s success TTL reuse:
simulated_time += 500.0
ctx_succ_2 = mgr.get_weekly_projection_context({"season": "2026"})
r15_succ_reuse = (transport_calls == 2)

# Season mismatch returns SEASON_MISMATCH without poisoning 2026 cache:
ctx_mismatch = mgr.get_weekly_projection_context({"season": "2025"})
r15_mismatch_ok = (ctx_mismatch.get("status") == "unavailable" and ctx_mismatch.get("reason") == "SEASON_MISMATCH")
ctx_succ_3 = mgr.get_weekly_projection_context({"season": "2026"})
r15_mismatch_no_poison = (ctx_succ_3.get("status") == "ready")

# Transient failure & Negative TTL 60s:
simulated_time += 2000.0
def mock_urlopen_fail(req, timeout=10):
    global transport_calls
    transport_calls += 1
    raise OSError("Simulated sleeper outage")

mgr.urllib.request.urlopen = mock_urlopen_fail
ctx_fail_1 = mgr.get_weekly_projection_context({"season": "2026"})
r15_fail_status = (ctx_fail_1.get("status") == "unavailable")
fail_fetched_at_1 = ctx_fail_1.get("fetched_at")
fail_calls_1 = transport_calls

simulated_time += 30.0
ctx_fail_2 = mgr.get_weekly_projection_context({"season": "2026"})
r15_neg_reuse_ok = (transport_calls == fail_calls_1 and ctx_fail_2.get("fetched_at") == fail_fetched_at_1)

simulated_time += 35.0
ctx_fail_3 = mgr.get_weekly_projection_context({"season": "2026"})
r15_neg_expired_refetched = (transport_calls > fail_calls_1)

# Overflow test: clear cache so negative cache is bypassed, then malformed week raises OverflowError
mgr.clear_projection_cache()
def mock_urlopen_overflow(req, timeout=10):
    return MockHttpResponse(json.dumps({"season": "2026", "season_type": "regular", "week": 1e999}))
mgr.urllib.request.urlopen = mock_urlopen_overflow
ctx_overflow = mgr.get_weekly_projection_context({"season": "2026"})
r15_overflow_caught = (ctx_overflow.get("status") == "unavailable")

# Next request recovers normally:
mgr.clear_projection_cache()
def mock_urlopen_normal(req, timeout=10):
    url = req.full_url if hasattr(req, "full_url") else str(req)
    if "state/nfl" in url:
        return MockHttpResponse(json.dumps({"season": "2026", "season_type": "regular", "week": 1}))
    return MockHttpResponse(json.dumps([{"player_id": "4984", "season": "2026", "season_type": "regular", "week": 1, "stats": {"pts_half": 22.5}}]))
mgr.urllib.request.urlopen = mock_urlopen_normal
ctx_recovered = mgr.get_weekly_projection_context({"season": "2026"})
r15_recovery_ok = (ctx_recovered.get("status") == "ready")

# Projection-source success and negative TTLs are independent of NFL-state TTL.
mgr.clear_projection_cache()
projection_ttl_calls = []
def ttl_projection(req, timeout=10):
    projection_ttl_calls.append(req.full_url)
    return MockHttpResponse(json.dumps([{"player_id": "4984", "season": "2026", "season_type": "regular", "week": 8, "stats": {"rush_yd": len(projection_ttl_calls) * 100}}]))
with patch.object(mgr.urllib.request, "urlopen", side_effect=ttl_projection):
    initial = mgr._fetch_projections_data("2026", 8, mgr._PROJECTION_GENERATION)
    simulated_time += 1799
    assert mgr._fetch_projections_data("2026", 8, mgr._PROJECTION_GENERATION) == initial
    simulated_time += 2
    refreshed = mgr._fetch_projections_data("2026", 8, mgr._PROJECTION_GENERATION)
assert len(projection_ttl_calls) == 2
assert refreshed["projections_by_player_id"]["4984"]["stats"]["rush_yd"] == 200

mgr.clear_projection_cache()
projection_ttl_calls.clear()
def negative_then_ready(req, timeout=10):
    if not projection_ttl_calls:
        projection_ttl_calls.append(req.full_url)
        raise OSError("Controlled projection outage")
    return ttl_projection(req, timeout)
with patch.object(mgr.urllib.request, "urlopen", side_effect=negative_then_ready):
    negative = mgr._fetch_projections_data("2026", 8, mgr._PROJECTION_GENERATION)
    assert negative["status"] == "unavailable"
    simulated_time += 30
    assert mgr._fetch_projections_data("2026", 8, mgr._PROJECTION_GENERATION) == negative
    simulated_time += 35
    recovered = mgr._fetch_projections_data("2026", 8, mgr._PROJECTION_GENERATION)
assert len(projection_ttl_calls) == 2 and recovered["status"] == "ready"

# Independent projection keys must reach transport concurrently.
from urllib.parse import urlparse
mgr.clear_projection_cache()
projection_gate = threading.Barrier(2)
def distinct_projection(req, timeout=10):
    projection_gate.wait(timeout=5.0)
    week = int(urlparse(req.full_url).path.rsplit("/", 1)[-1])
    return MockHttpResponse(json.dumps([{"player_id": "4984", "season": "2026", "week": week, "season_type": "regular", "stats": {"rush_yd": week * 20}}]))
with patch.object(mgr.urllib.request, "urlopen", side_effect=distinct_projection), ThreadPoolExecutor(max_workers=2) as pool:
    futures = [pool.submit(mgr._fetch_projections_data, "2026", week, mgr._PROJECTION_GENERATION) for week in (3, 4)]
    contexts = [f.result(timeout=10.0) for f in futures]
assert [c["projections_by_player_id"]["4984"]["stats"]["rush_yd"] for c in contexts] == [60, 80]

# Clear must neither block on transport nor allow stale state/projection publication.
for held_source in ("state", "projection"):
    mgr.clear_projection_cache()
    held_entered = threading.Event()
    held_release = threading.Event()
    source_calls = {"state": 0, "projection": 0}
    def generation_transport(req, timeout=10):
        source = "state" if "/state/" in req.full_url else "projection"
        source_calls[source] += 1
        call = source_calls[source]
        if source == held_source and call == 1:
            held_entered.set()
            assert held_release.wait(timeout=5.0), 'clear-overlap transport did not release'
        if source == "state":
            return MockHttpResponse(json.dumps({"season": "2026", "season_type": "regular", "week": 7}))
        return MockHttpResponse(json.dumps([{"player_id": "4984", "season": "2026", "season_type": "regular", "week": 7, "stats": {"rush_yd": call * 10}}]))
    with patch.object(mgr.urllib.request, "urlopen", side_effect=generation_transport), ThreadPoolExecutor(max_workers=2) as pool:
        old_future = pool.submit(mgr.get_weekly_projection_context, {"season": "2026"})
        assert held_entered.wait(timeout=5.0), 'clear fixture did not reach selected source'
        try:
            pool.submit(mgr.clear_projection_cache).result(timeout=2.0)
        finally:
            held_release.set()
        old_future.result(timeout=10.0)
        current_context = mgr.get_weekly_projection_context({"season": "2026"})
        assert current_context["status"] == "ready"
        assert source_calls[held_source] == 2, 'pre-clear source completion repopulated the cache'
        expected_yards = 20 if held_source == "projection" else 10
        assert current_context["projections_by_player_id"]["4984"]["stats"]["rush_yd"] == expected_yards

mgr.time.time = orig_time
mgr.urllib.request.urlopen = orig_urlopen

# 7. R16a Concurrency Barrier 4-of-6 Transports, Serial Persistence, Error Isolation & Ownership Rules
p3_sync_db = os.path.join(p3_dir, "sync_test.db")
mgr.init_db(p3_sync_db)
# The real demo seeder requires at least four sample players.
with open(p3_dataset, "w", encoding="utf-8") as fixture_file:
    json.dump({"players": ds2["players"] + [
        {"name": "Fixture Quarterback", "pos": "QB", "team": "BUF"},
        {"name": "Fixture Tight End", "pos": "TE", "team": "KC"},
    ]}, fixture_file)
mgr.invalidate_player_dataset()

sync_leagues = [
    {"id": "sync_sl_1", "platform": "sleeper", "season": "2026", "settings": {"platformLeagueId": "1001", "username": "unmatched"}},
    {"id": "sync_sl_2", "platform": "sleeper", "season": "2026", "settings": {"platformLeagueId": "1002", "username": "user2"}},
    {"id": "sync_sl_3", "platform": "sleeper", "season": "2026", "settings": {"platformLeagueId": "1003", "username": "user3"}},
    {"id": "sync_sl_4", "platform": "sleeper", "season": "2026", "settings": {"platformLeagueId": "1004", "username": "user4"}},
    {"id": "sync_sl_5", "platform": "sleeper", "season": "2026", "settings": {"platformLeagueId": "1005"}},
    {"id": "sync_sl_6", "platform": "sleeper", "season": "2026", "settings": {"platformLeagueId": "1006"}},
    {"id": "sync_man_5", "platform": "manual", "season": "2026", "settings": {}},
    {"id": "league_demo_dynasty", "platform": "sleeper", "season": "2026", "settings": {}},
]

worker_lock = threading.Lock()
four_leagues_entered = threading.Event()
release_leagues = threading.Event()
leagues_entered = []
persist_threads = []
real_save_snapshots = mgr.save_roster_snapshots
def observed_persist(*args, **kwargs):
    persist_threads.append(threading.get_ident())
    return real_save_snapshots(*args, **kwargs)

def mock_urlopen_portfolio(req, timeout=10):
    url = req.full_url
    if not url.endswith(("/users", "/rosters")):
        with worker_lock:
            leagues_entered.append(url)
            if len(leagues_entered) == 4:
                four_leagues_entered.set()
        assert release_leagues.wait(timeout=5.0), 'league transports did not release'

    if "1003" in url:
        raise urllib.error.HTTPError(url, 500, "Simulated 500 on league 3", {}, None)
    if url.endswith("/users"):
        return MockHttpResponse(json.dumps([{"user_id": "u1", "display_name": "user1"}]))
    elif url.endswith("/rosters"):
        return MockHttpResponse(json.dumps([{"roster_id": 1, "owner_id": "u1", "starters": ["4984"], "players": ["4984"], "settings": {"wins": 1, "losses": 0}}]))
    else:
        return MockHttpResponse(json.dumps({"name": "Sleeper L", "season": "2026", "total_rosters": 12, "roster_positions": ["QB"]}))

def portfolio_call():
    return threading.get_ident(), mgr.sync_portfolio_leagues(
        sync_leagues,
        manual_drafts={"sync_man_5": {"teams": 12, "rosters": {}}},
        db_path=p3_sync_db
    )
with patch.object(mgr.urllib.request, "urlopen", side_effect=mock_urlopen_portfolio), patch.object(mgr, "save_roster_snapshots", side_effect=observed_persist), ThreadPoolExecutor(max_workers=1) as pool:
    portfolio_future = pool.submit(portfolio_call)
    assert four_leagues_entered.wait(timeout=5.0), 'four league reads did not overlap'
    with worker_lock:
        r16a_bounded_workers = len(leagues_entered) == 4
    assert persist_threads == [], 'portfolio persisted while its fetch phase was blocked'
    release_leagues.set()
    caller_thread, portfolio_statuses = portfolio_future.result(timeout=10.0)
assert set(persist_threads) == {caller_thread}, 'portfolio writes escaped serialized persistence'
for lg in sync_leagues[:6]:
    snapshots = mgr.get_roster_snapshots(lg["id"], db_path=p3_sync_db)
    if lg["id"] == "sync_sl_3":
        assert snapshots == [], 'failed league persisted a snapshot'
    else:
        assert snapshots[0]["starters"][0]["id"] == "4984", snapshots
r16a_input_order_preserved = ([s["league_id"] for s in portfolio_statuses] == [lg["id"] for lg in sync_leagues])
r16a_error_isolated = (portfolio_statuses[2]["ok"] is False and portfolio_statuses[0]["ok"] is True and portfolio_statuses[6]["ok"] is True and portfolio_statuses[7]["ok"] is True)

# User-selected team ID preserved across sync:
mgr.set_my_team("sync_sl_1", "1", db_path=p3_sync_db)
mgr.urllib.request.urlopen = mock_urlopen_portfolio
try:
    res_re = mgr.sync_portfolio_leagues([sync_leagues[0]], db_path=p3_sync_db)
finally:
    mgr.urllib.request.urlopen = orig_urlopen
r16a_user_id_preserved = (res_re[0].get("my_team_source") == "user" and str(res_re[0].get("my_team_id")) == "1")

# Unverified saved team ID NOT promoted by sync:
conn_sync = mgr.get_db_connection(p3_sync_db)
with conn_sync:
    conn_sync.execute("UPDATE leagues SET my_team_source = 'unverified', my_team_id = '1' WHERE id = 'sync_sl_2'")
conn_sync.close()

mgr.urllib.request.urlopen = mock_urlopen_portfolio
try:
    res_unv = mgr.sync_portfolio_leagues([sync_leagues[1]], db_path=p3_sync_db)
finally:
    mgr.urllib.request.urlopen = orig_urlopen
r16a_unverified_not_promoted = (res_unv[0].get("my_team_source") == "unverified" and res_unv[0].get("my_team_id") is None)

# 8. R16b Concurrent CBS/ESPN Feed Transports, Deterministic Order, 304, Partial Status, GUID Revision
p3_feed_db = os.path.join(p3_dir, "feed_test.db")
mgr.init_db(p3_feed_db)
mgr.save_league("f_lg", "sleeper", "Feed League", "2026", {}, my_team_id="1", my_team_source="user", db_path=p3_feed_db)
mgr.save_roster_snapshots("f_lg", [{"team_id": "1", "starters": [{"name": "Josh Allen", "pos": "QB", "team": "BUF", "id": "4984"}]}], snapshot_date="2026-09-08", db_path=p3_feed_db)

# Future feed timestamps isolate SQLite's real-clock retention from this frozen fixture clock.
feed_gate = threading.Barrier(2)
both_overlapped = False

def mock_urlopen_feeds(req, timeout=10):
    global both_overlapped
    url = req.full_url if hasattr(req, "full_url") else str(req)

    if "cbssports.com" in url:
        feed_gate.wait(timeout=5.0)
        both_overlapped = True
        return MockHttpResponse("""<?xml version="1.0"?><rss><channel><item><title>Josh Allen CBS News</title><link>https://cbs/1</link><description>CBS body</description><pubDate>Thu, 01 Jan 2099 14:00:00 GMT</pubDate><guid>guid-1</guid></item></channel></rss>""", etag="cbs-etag-1")
    elif "espn.com" in url:
        feed_gate.wait(timeout=5.0)
        both_overlapped = True
        return MockHttpResponse("""<?xml version="1.0"?><rss><channel><item><title>Josh Allen ESPN News</title><link>https://espn/1</link><description>ESPN body</description><pubDate>Thu, 01 Jan 2099 14:05:00 GMT</pubDate><guid>guid-2</guid></item></channel></rss>""", etag="espn-etag-1")
    raise OSError("Unknown url")

mgr.urllib.request.urlopen = mock_urlopen_feeds
try:
    feed_res_1 = mgr.refresh_player_news(force=True, db_path=p3_feed_db)
finally:
    mgr.urllib.request.urlopen = orig_urlopen

r16b_overlapped = both_overlapped
r16b_feed_status_ok = (feed_res_1.get("status") == "ok")
r16b_items_ingested = feed_res_1.get("items_ingested") == 2 and [(n["provider"], n["headline"]) for n in mgr.get_player_news(["Josh Allen"], db_path=p3_feed_db)] == [("espn", "Josh Allen ESPN News"), ("cbs", "Josh Allen CBS News")]

def mock_urlopen_304(req, timeout=10):
    url = req.full_url if hasattr(req, "full_url") else str(req)
    if "cbssports.com" in url:
        raise urllib.error.HTTPError(url, 304, "Not Modified", {}, None)
    return MockHttpResponse("""<?xml version="1.0"?><rss><channel><item><title>Josh Allen ESPN Update 2</title><link>https://espn/2</link><description>ESPN body 2</description><pubDate>Thu, 01 Jan 2099 14:10:00 GMT</pubDate><guid>guid-3</guid></item></channel></rss>""")

mgr.urllib.request.urlopen = mock_urlopen_304
try:
    feed_res_2 = mgr.refresh_player_news(force=True, db_path=p3_feed_db)
finally:
    mgr.urllib.request.urlopen = orig_urlopen

r16b_304_status_ok = (feed_res_2.get("status") == "ok" and feed_res_2.get("provider_status", {}).get("cbs", {}).get("status") == "ok")

def mock_urlopen_partial(req, timeout=10):
    url = req.full_url if hasattr(req, "full_url") else str(req)
    if "cbssports.com" in url:
        raise urllib.error.HTTPError(url, 500, "Internal Server Error", {}, None)
    return MockHttpResponse("""<?xml version="1.0"?><rss><channel><item><title>Josh Allen ESPN Update 3</title><link>https://espn/3</link><description>ESPN body 3</description><pubDate>Thu, 01 Jan 2099 14:15:00 GMT</pubDate><guid>guid-4</guid></item></channel></rss>""")

mgr.urllib.request.urlopen = mock_urlopen_partial
try:
    feed_res_3 = mgr.refresh_player_news(force=True, db_path=p3_feed_db)
finally:
    mgr.urllib.request.urlopen = orig_urlopen

r16b_partial_status = (feed_res_3.get("status") == "partial")

def mock_urlopen_revision(req, timeout=10):
    return MockHttpResponse("""<?xml version="1.0"?><rss><channel><item><title>Josh Allen REVISED Headline</title><link>https://espn/3</link><description>ESPN body revised</description><pubDate>Thu, 01 Jan 2099 14:20:00 GMT</pubDate><guid>guid-4</guid></item></channel></rss>""")

mgr.urllib.request.urlopen = mock_urlopen_revision
try:
    feed_res_4 = mgr.refresh_player_news(force=True, db_path=p3_feed_db)
finally:
    mgr.urllib.request.urlopen = orig_urlopen

revised_news = mgr.get_player_news(player_names=["Josh Allen"], db_path=p3_feed_db)
r16b_guid_revised = any(item.get("headline") == "Josh Allen REVISED Headline" for item in revised_news)

print(json.dumps({
    "r10_dup_news_suppressed": r10_dup_news_suppressed,
    "r10_dated_injury_precedence": r10_dated_injury_precedence,
    "r10_first_match_bye": r10_first_match_bye,
    "r10_post_news_permitted": r10_post_news_permitted,
    "r10_sleeper_preserved": r10_sleeper_preserved,
    "r10_projections_preserved": r10_projections_preserved,
    "r11_included_ids": r11_included_ids,
    "r11_excluded_reasons": r11_excluded_reasons,
    "r11_absent_excluded": r11_absent_excluded,
    "r11_hist_freshness": r11_hist_freshness,
    "r11_cache_read_only": r11_cache_read_only,
    "r11_ext_detected": r11_ext_detected,
    "r11_sleeper_gen_invalidation": r11_sleeper_gen_invalidation,
    "r12_cross_chunk_count": r12_cross_chunk_count,
    "r12_cross_chunk_order": r12_cross_chunk_order,
    "r12_revised_name_matched": r12_revised_name_matched,
    "r12_lim0_eff1": r12_lim0_eff1,
    "r12_legacy_unfiltered_ok": r12_legacy_unfiltered_ok,
    "r12_no_col_leak": r12_no_col_leak,
    "r13_games_played": r13_games_played,
    "r13_total_snaps": r13_total_snaps,
    "r13_avg_snap_pct": r13_avg_snap_pct,
    "r13_pts_ppr_total": r13_pts_ppr_total,
    "r13_pts_ppr_avg": r13_pts_ppr_avg,
    "r13_next_opp": r13_next_opp,
    "r13_next_tier": r13_next_tier,
    "r13_rostered_record": r13_rostered_record,
    "r13_portfolio_opp": r13_portfolio_opp,
    "r13_portfolio_avail": r13_portfolio_avail,
    "r13_no_dossier_col_leak": r13_no_dossier_col_leak,
    "r14_count_exact": r14_count_exact,
    "r14_lg1_batched_ok": r14_lg1_batched_ok,
    "r15_singleflight_joined": r15_singleflight_joined,
    "r15_succ_reuse": r15_succ_reuse,
    "r15_mismatch_ok": r15_mismatch_ok,
    "r15_mismatch_no_poison": r15_mismatch_no_poison,
    "r15_fail_status": r15_fail_status,
    "r15_neg_reuse_ok": r15_neg_reuse_ok,
    "r15_neg_expired_refetched": r15_neg_expired_refetched,
    "r15_overflow_caught": r15_overflow_caught,
    "r15_recovery_ok": r15_recovery_ok,
    "r16a_bounded_workers": r16a_bounded_workers,
    "r16a_input_order_preserved": r16a_input_order_preserved,
    "r16a_error_isolated": r16a_error_isolated,
    "r16a_user_id_preserved": r16a_user_id_preserved,
    "r16a_unverified_not_promoted": r16a_unverified_not_promoted,
    "r16b_overlapped": r16b_overlapped,
    "r16b_feed_status_ok": r16b_feed_status_ok,
    "r16b_items_ingested": r16b_items_ingested,
    "r16b_304_status_ok": r16b_304_status_ok,
    "r16b_partial_status": r16b_partial_status,
    "r16b_guid_revised": r16b_guid_revised,
}))
`;
    const res11 = phase3Runner(phase3Script);
    assert(
      res11.r10_dup_news_suppressed,
      'R10: Duplicate master name suppresses legacy news ambiguity',
    );
    assert(
      res11.r10_dated_injury_precedence,
      'R10: Dated injury takes precedence over unconfirmed roster injury on current date',
    );
    assert(
      res11.r10_first_match_bye,
      'R10: Consensus lookup preserves first-match bye week semantics',
    );
    assert(
      res11.r10_post_news_permitted,
      'R10: Held loader retry restores legacy news on unique post-invalidation dataset',
    );
    assert(res11.r10_sleeper_preserved, 'R10: Sleeper cache preserved across dataset invalidation');
    assert(
      res11.r10_projections_preserved,
      'R10: Projections cache preserved across dataset invalidation',
    );

    eq(
      res11.r11_included_ids,
      ['lg1', 'lg2', 'lg_avail', 'lg_opp'],
      'R11: Exact current season verified leagues included',
    );
    assert(
      res11.r11_absent_excluded,
      'R11: Selected team absent from newest snapshot excluded even if present in older snapshot',
    );
    assert(
      res11.r11_hist_freshness,
      'R11: Excluded league metadata preserves historical max freshness across all dates',
    );
    assert(
      res11.r11_cache_read_only,
      'R11: Caller mutation does not corrupt internal read-only owned index cache',
    );
    assert(
      res11.r11_ext_detected,
      'R11: External connection same-timestamp write invalidates raw-key cache',
    );
    assert(
      res11.r11_sleeper_gen_invalidation,
      'R11: Sleeper identity cache generation change invalidates owned index',
    );

    assert(
      res11.r12_cross_chunk_count,
      'R12: Parameter batching across multiple chunks returns all matching news',
    );
    assert(
      res11.r12_cross_chunk_order,
      'R12: Cross-chunk timestamp ties ordered globally by id DESC',
    );
    assert(
      res11.r12_revised_name_matched,
      'R12: Revised news updates display and normalized name synchronously',
    );
    assert(res11.r12_lim0_eff1, 'R12: Nonpositive limit with player_names has effective limit 1');
    assert(
      res11.r12_legacy_unfiltered_ok,
      'R12: Legacy unfiltered calls preserve limit semantics for null and []',
    );
    assert(
      res11.r12_no_col_leak,
      'R12: Returned news dicts do not leak internal player_name_normalized column',
    );

    assert(res11.r13_games_played, 'R13: Dossier aggregates exact 2 games played');
    assert(res11.r13_total_snaps, 'R13: Dossier aggregates exact 50 total snaps');
    assert(res11.r13_avg_snap_pct, 'R13: Dossier computes exact 50.0 average snap percentage');
    assert(res11.r13_pts_ppr_total, 'R13: Dossier computes exact 30.0 total PPR fantasy points');
    assert(res11.r13_pts_ppr_avg, 'R13: Dossier computes exact 15.0 average PPR points');
    assert(res11.r13_next_opp, 'R13: Next matchup identifies upcoming opponent');
    assert(res11.r13_next_tier, 'R13: Next matchup computes defensive tier');
    assert(res11.r13_rostered_record, 'R13: Multi-league matrix reflects selected league record');
    assert(res11.r13_portfolio_opp, 'R13: Multi-league matrix identifies opponent-owned leagues');
    assert(res11.r13_portfolio_avail, 'R13: Multi-league matrix identifies available leagues');
    assert(
      res11.r13_no_dossier_col_leak,
      'R13: Dossier news items do not leak player_name_normalized column',
    );

    assert(res11.r14_count_exact, 'R14: get_leagues_count matches total leagues in database');
    assert(
      res11.r14_lg1_batched_ok,
      'R14: get_leagues batches team count and latest snapshot date',
    );

    assert(
      res11.r15_singleflight_joined,
      'R15: Concurrent same-key requests join single in-flight transport',
    );
    assert(
      res11.r15_succ_reuse,
      'R15: Subsequent projection call reuses 1800s success cache without transport calls',
    );
    assert(
      res11.r15_mismatch_ok,
      'R15: Season mismatch returns SEASON_MISMATCH unavailable status',
    );
    assert(
      res11.r15_mismatch_no_poison,
      'R15: Season mismatch does not poison shared 2026 NFL state cache',
    );
    assert(res11.r15_fail_status, 'R15: Outage returns transient unavailable status');
    assert(
      res11.r15_neg_reuse_ok,
      'R15: Outage reuses 60s negative cache with preserved fetched_at',
    );
    assert(
      res11.r15_neg_expired_refetched,
      'R15: Outage re-fetches after 60s negative TTL expires',
    );
    assert(
      res11.r15_overflow_caught,
      'R15: Malformed overflow JSON week is caught as unavailable without hanging joiners',
    );
    assert(
      res11.r15_recovery_ok,
      'R15: In-flight state clears properly allowing recovery on subsequent request',
    );

    assert(
      res11.r16a_bounded_workers,
      'R16a: sync_portfolio_leagues bounded to at most 4 concurrent workers',
    );
    assert(
      res11.r16a_input_order_preserved,
      'R16a: sync_portfolio_leagues preserves exact input league order',
    );
    assert(
      res11.r16a_error_isolated,
      'R16a: Transport failure on one league does not fail other portfolio leagues',
    );
    assert(
      res11.r16a_user_id_preserved,
      'R16a: User-selected team ID preserved across portfolio sync',
    );
    assert(
      res11.r16a_unverified_not_promoted,
      'R16a: Unverified saved team ID not promoted by provider sync',
    );

    assert(res11.r16b_overlapped, 'R16b: CBS and ESPN feed transports overlap concurrently');
    assert(
      res11.r16b_feed_status_ok,
      'R16b: refresh_player_news returns ok status on successful feeds',
    );
    assert(res11.r16b_items_ingested, 'R16b: Both provider items ingested into database');
    assert(res11.r16b_304_status_ok, 'R16b: 304 Not Modified preserves provider status ok');
    assert(
      res11.r16b_partial_status,
      'R16b: Failure on one feed produces partial status while retaining success',
    );
    assert(
      res11.r16b_guid_revised,
      'R16b: Revised publisher GUID updates headline and reconciles player association',
    );

    // 17. Spec C: Valuation Invariance, Stale AsOf Confidence, Roster Merging, Power Rankings, and Hazard Coverage
    const { dir: tempDirSpecC, cleanup: cleanupTempDirSpecC } =
      createTempFixture('fantasy-spec-c-mgr-');
    try {
      const specCScript = `
import json, sys, os, datetime
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr

# Fixed clock to prevent current-day derived drift
class FixedDateTime(datetime.datetime):
    @classmethod
    def now(cls, tz=None):
        dt = datetime.datetime(2026, 10, 11, 12, 0, 0, tzinfo=datetime.timezone.utc)
        if tz is not None:
            return dt.astimezone(tz)
        return dt

datetime.datetime = FixedDateTime

db = os.environ["TEST_DB_SPEC_C"]
mgr.init_db(db)

# Controlled transports: mock projection context and seed sentinel log row to prevent live fetches
mgr.get_weekly_projection_context = lambda league, week=None, db_path=db: {
    'status': 'unavailable',
    'reason': 'TEST_MOCK',
    'projections_by_player_id': {},
    'season': '2026',
    'week': 1,
}
conn = mgr.get_db_connection(db)
conn.execute("""
    INSERT INTO player_game_logs (season, week, player_id, player_name, pos, team, opp, updated_at)
    VALUES (2026, 1, 'sentinel_pid', 'Sentinel Player', 'RB', 'BUF', 'MIA', '2026-10-11T12:00:00Z')
""")
conn.commit()
conn.close()

fixed_as_of = datetime.date(2026, 10, 11)

# 1. Valuation Duration, Dynasty Quarter Rule, and Source Rank Invariance
p_healthy = {'name': 'Elite Healthy', 'pos': 'WR', 'dynSF': 1, 'dyn1QB': 1, 'red_1qb_ppr': 1, 'redraft': 1}
p_out_1wk = {'name': 'Elite Out 1Wk', 'pos': 'WR', 'dynSF': 1, 'red_1qb_ppr': 1, 'injury': {'status': 'OUT', 'returnDate': '2026-10-18'}}
p_ir_4wk = {'name': 'Elite IR 4Wk', 'pos': 'WR', 'dynSF': 1, 'red_1qb_ppr': 1, 'red_1qb_std': 1, 'injury': {'status': 'IR', 'returnDate': '2026-11-08'}}
p_absurd = {'name': 'Elite Absurd', 'pos': 'WR', 'dynSF': 1, 'red_1qb_ppr': 1, 'injury': {'status': 'IR', 'returnDate': '2028-10-11'}}
p_malformed = {'name': 'Elite Malformed', 'pos': 'WR', 'dynSF': 1, 'red_1qb_ppr': 1, 'injury': {'status': 'OUT', 'returnDate': 'invalid-date'}}
p_past = {'name': 'Elite Past', 'pos': 'WR', 'dynSF': 1, 'red_1qb_ppr': 1, 'injury': {'status': 'IR', 'returnDate': '2025-01-01'}}

h_red_rank, h_red_score = mgr.calculate_player_rank_and_score(p_healthy, 'red_ppr', as_of=fixed_as_of)
h_dyn_rank, h_dyn_score = mgr.calculate_player_rank_and_score(p_healthy, 'dyn_sf', as_of=fixed_as_of)

out_red_rank, out_red_score = mgr.calculate_player_rank_and_score(p_out_1wk, 'red_ppr', as_of=fixed_as_of)
out_dyn_rank, out_dyn_score = mgr.calculate_player_rank_and_score(p_out_1wk, 'dyn_sf', as_of=fixed_as_of)

ir_red_rank, ir_red_score = mgr.calculate_player_rank_and_score(p_ir_4wk, 'red_ppr', as_of=fixed_as_of)
ir_dyn_rank, ir_dyn_score = mgr.calculate_player_rank_and_score(p_ir_4wk, 'dyn_sf', as_of=fixed_as_of)

absurd_red_rank, absurd_red_score = mgr.calculate_player_rank_and_score(p_absurd, 'red_ppr', as_of=fixed_as_of)
absurd_dyn_rank, absurd_dyn_score = mgr.calculate_player_rank_and_score(p_absurd, 'dyn_sf', as_of=fixed_as_of)

mal_red_rank, mal_red_score = mgr.calculate_player_rank_and_score(p_malformed, 'red_ppr', as_of=fixed_as_of)
past_red_rank, past_red_score = mgr.calculate_player_rank_and_score(p_past, 'red_ppr', as_of=fixed_as_of)

# Format alias checks
alias_dyn_1qb_r, alias_dyn_1qb_s = mgr.calculate_player_rank_and_score(p_ir_4wk, 'dyn_1qb', as_of=fixed_as_of)
alias_sf_r, alias_sf_s = mgr.calculate_player_rank_and_score(p_ir_4wk, 'sf', as_of=fixed_as_of)
alias_red_half_r, alias_red_half_s = mgr.calculate_player_rank_and_score(p_ir_4wk, 'red_half', as_of=fixed_as_of)
alias_red_std_r, alias_red_std_s = mgr.calculate_player_rank_and_score(p_ir_4wk, 'red_std', as_of=fixed_as_of)

# 2. Resolver: Feed Clearing, Per-Record asOf Dated Confidence, and Stale Warning Retention
players_json_file = os.path.join(os.environ["TEMP_DIR_SPEC_C"], "spec_c_players.json")
def load_isolated_players(player_list, injuries_updated_val="2026-10-11T12:00:00Z"):
    payload = {
        "players": player_list,
        "injuriesUpdated": injuries_updated_val,
    }
    with open(players_json_file, "w") as f:
        json.dump(payload, f)
    mgr.PLAYERS_JSON = players_json_file
    mgr.invalidate_player_dataset()
    mgr.load_players_data()
master_resolver_mock = [
    {'name': 'Stale IR Player', 'pos': 'RB', 'injury': {'status': 'IR', 'asOf': '2026-10-10T10:00:00Z'}},
    {'name': 'Fresh IR Player', 'pos': 'RB', 'injury': {'status': 'IR', 'asOf': '2026-10-11T10:00:00Z'}},
    {'name': 'Legacy Player', 'pos': 'RB', 'injury': {'status': 'OUT'}}, # no asOf
    {'name': 'Undated IR Player', 'pos': 'RB', 'injury': {'status': 'IR', 'asOf': None}},
]
load_isolated_players(master_resolver_mock)

# Resolver cases
# A) Feed healthy clears master injury
feed_cleared_st, feed_cleared_conf = mgr.resolve_player_injury_status(
    {'name': 'Fresh IR Player'}, proj_row={'player': {'injury_status': 'Active'}}
)
# B) Feed injury is authoritative
feed_inj_st, feed_inj_conf = mgr.resolve_player_injury_status(
    {'name': 'Elite Healthy'}, proj_row={'player': {'injury_status': 'Questionable'}}
)
# C) Same-day asOf has 'dated' confidence
fresh_st, fresh_conf = mgr.resolve_player_injury_status({'name': 'Fresh IR Player'})
# D) Stale asOf (yesterday) with top-level today is 'roster_unconfirmed' (warning preserved, NOT dated, NOT cleared)
stale_st, stale_conf = mgr.resolve_player_injury_status({'name': 'Stale IR Player'})
# E) Legacy record without asOf inherits top-level today as 'dated'
legacy_st, legacy_conf = mgr.resolve_player_injury_status({'name': 'Legacy Player'})
undated_st, undated_conf = mgr.resolve_player_injury_status({'name': 'Undated IR Player'})

# 3. Power Rankings Zero-score Preservation
mgr.save_league(
    'lg_power_test', 'manual', 'Power Test League',
    settings={'leagueType': 'dynasty', 'roster_positions': ['WR', 'WR']},
    my_team_id='tm_power', db_path=db
)
mgr.save_roster_snapshots(
    'lg_power_test',
    [{
        'team_id': 'tm_power',
        'starters': [
            {'name': 'Zero Score WR', 'pos': 'WR', 'dynSF': 301}, # rank 301 -> score 0.0
            {'name': 'Custom WR', 'pos': 'WR', 'score': 45.0}, # unranked with explicit score 45.0
        ],
        'bench': [
            {'name': 'Bench WR Weak', 'pos': 'WR', 'dynSF': 250},
        ]
    }],
    snapshot_date='2026-10-11', db_path=db
)
power_data = mgr.get_league_power_rankings('lg_power_test', db_path=db)
tm_eval = power_data['teams'][0] if power_data.get('teams') else {}

# 4. Team View Roster Merging without Incidental Null Erasing Known Injury & Fantasy IR Non-Inference
mgr.save_league(
    'lg_team_view_test', 'manual', 'Team View Test League',
    settings={'leagueType': 'dynasty', 'roster_positions': ['RB', 'RB']},
    my_team_id='tm_view', db_path=db
)
# Master has known injury for 'Roster Null Player' with rich diagnosis details
master_team_view = [
    {
        'name': 'Roster Null Player',
        'pos': 'RB',
        'team': 'SF',
        'dynSF': 50,
        'injury': {
            'status': 'OUT',
            'type': 'Hamstring',
            'detail': 'Grade 2 strain',
            'shortComment': 'Expected out 1 week',
            'returnDate': '2026-10-18',
            'asOf': '2026-10-11T10:00:00Z',
        }
    },
    {
        'name': 'Active Roster Player',
        'pos': 'RB',
        'team': 'SF',
        'dynSF': 45,
        'injury': {
            'status': 'IR',
            'returnDate': '2026-10-18',
            'asOf': '2026-10-10T10:00:00Z', # yesterday stale master IR
        }
    },
    {'name': 'Healthy Slot IR', 'pos': 'RB', 'team': 'SF', 'dynSF': 60},
    {'name': 'Bench PUP Player', 'pos': 'RB', 'team': 'SF', 'dynSF': 70, 'injury': {'status': 'PUP'}},
    {'name': 'Healthy Bench RB', 'pos': 'RB', 'team': 'SF', 'dynSF': 55},
]
load_isolated_players(master_team_view)

mgr.save_roster_snapshots(
    'lg_team_view_test',
    [{
        'team_id': 'tm_view',
        'starters': [
            {'name': 'Roster Null Player', 'pos': 'RB', 'team': 'SF', 'injury': None}, # incidental null on roster
            {'name': 'Active Roster Player', 'pos': 'RB', 'team': 'SF', 'dynSF': 999, 'injury': {'status': 'Active'}}, # explicit Active + stale roster rank 999
        ],
        'bench': [
            {'name': 'Bench PUP Player', 'pos': 'RB', 'team': 'SF'}, # Bench PUP has real team SF
            {'name': 'Healthy Bench RB', 'pos': 'RB', 'team': 'SF'},
        ],
        'ir': [
            {'name': 'Healthy Slot IR', 'pos': 'RB', 'team': 'SF', 'slot': 'IR', 'lineupSlot': 'IR'}, # fantasy IR slot but no medical injury
        ]
    }],
    snapshot_date='2026-10-11', db_path=db
)
tv_data = mgr.get_team_view_data('lg_team_view_test', db_path=db)
tv_starter_null = next((s for s in tv_data.get('starters', []) if s.get('name') == 'Roster Null Player'), {})
tv_starter_active = next((s for s in tv_data.get('starters', []) if s.get('name') == 'Active Roster Player'), {})
tv_ir = tv_data['ir'][0] if tv_data.get('ir') else {}

# 5. Dossier get_player_details structured metadata
dossier_data = mgr.get_player_details('Roster Null Player', db_path=db)
dossier_player = dossier_data.get('player', {})

print(json.dumps({
    'val': {
        'h_red_rank': h_red_rank, 'h_red_score': h_red_score,
        'h_dyn_rank': h_dyn_rank, 'h_dyn_score': h_dyn_score,
        'out_red_rank': out_red_rank, 'out_red_score': out_red_score,
        'out_dyn_rank': out_dyn_rank, 'out_dyn_score': out_dyn_score,
        'ir_red_rank': ir_red_rank, 'ir_red_score': ir_red_score,
        'ir_dyn_rank': ir_dyn_rank, 'ir_dyn_score': ir_dyn_score,
        'absurd_red_score': absurd_red_score,
        'absurd_dyn_score': absurd_dyn_score,
        'mal_red_score': mal_red_score,
        'past_red_score': past_red_score,
        'alias_dyn_1qb_s': alias_dyn_1qb_s,
        'alias_sf_s': alias_sf_s,
        'alias_red_half_s': alias_red_half_s,
        'alias_red_std_s': alias_red_std_s,
    },
    'res': {
        'feed_cleared_st': feed_cleared_st, 'feed_cleared_conf': feed_cleared_conf,
        'feed_inj_st': feed_inj_st, 'feed_inj_conf': feed_inj_conf,
        'fresh_st': fresh_st, 'fresh_conf': fresh_conf,
        'stale_st': stale_st, 'stale_conf': stale_conf,
        'legacy_st': legacy_st, 'legacy_conf': legacy_conf,
        'undated_st': undated_st, 'undated_conf': undated_conf,
    },
    'power': {
        'starter_score': tm_eval.get('starter_score'),
        'pos_totals_wr': tm_eval.get('pos_totals', {}).get('WR'),
    },
    'tv': {
        'starter_has_injury': tv_starter_null.get('injury') is not None,
        'starter_injury_status': tv_starter_null.get('injury', {}).get('status') if isinstance(tv_starter_null.get('injury'), dict) else None,
        'starter_adjustment': tv_starter_null.get('injury_adjustment'),
        'active_starter_rank': tv_starter_active.get('rank'),
        'active_starter_has_hazard': any(h.get('starter_player') == 'Active Roster Player' for h in tv_data.get('start_sit_advice', [])),
        'ir_has_injury': tv_ir.get('injury') is not None,
        'hazard_count': len(tv_data.get('start_sit_advice', [])),
        'hazard_starters': [h.get('starter_player') for h in tv_data.get('start_sit_advice', [])],
        'hazard_bench': tv_data.get('start_sit_advice', [])[0].get('bench_player') if tv_data.get('start_sit_advice') else None,
    },
    'dossier': {
        'injury_status': dossier_player.get('injury', {}).get('status') if isinstance(dossier_player.get('injury'), dict) else None,
        'injury_code': dossier_player.get('injury', {}).get('code') if isinstance(dossier_player.get('injury'), dict) else None,
        'injury_type': dossier_player.get('injury', {}).get('type') if isinstance(dossier_player.get('injury'), dict) else None,
        'injury_detail': dossier_player.get('injury', {}).get('detail') if isinstance(dossier_player.get('injury'), dict) else None,
    }
}))
`;

      const specCRes = runPythonJson(specCScript, {
        env: {
          TEST_DB_SPEC_C: join(tempDirSpecC, 'spec_c.db'),
          TEMP_DIR_SPEC_C: tempDirSpecC,
        },
      });

      const v = specCRes.val;
      // Valuation Duration, Dynasty Quarter Rule, and Source Rank Invariance
      eq(v.h_red_rank, 1.0, 'Healthy redraft rank is 1.0');
      eq(v.h_red_score, 100.0, 'Healthy redraft score is 100.0');
      eq(v.h_dyn_rank, 1.0, 'Healthy dynasty rank is 1.0');
      eq(v.h_dyn_score, 100.0, 'Healthy dynasty score is 100.0');

      eq(v.out_red_rank, 1.0, '1-week OUT redraft source rank is invariant at 1.0');
      eq(v.out_red_score, 95.0, '1-week OUT redraft score is 95.0 (5% penalty)');
      eq(v.out_dyn_rank, 1.0, '1-week OUT dynasty source rank is invariant at 1.0');
      eq(v.out_dyn_score, 98.8, '1-week OUT dynasty score is 98.8 (1.25% penalty)');

      eq(v.ir_red_rank, 1.0, '4-week IR redraft source rank is invariant at 1.0');
      eq(v.ir_red_score, 80.0, '4-week IR redraft score is 80.0 (20% penalty)');
      eq(v.ir_dyn_rank, 1.0, '4-week IR dynasty source rank is invariant at 1.0');
      eq(v.ir_dyn_score, 95.0, '4-week IR dynasty score is 95.0 (5% penalty)');
      eq(
        100.0 - v.ir_dyn_score,
        (100.0 - v.ir_red_score) * 0.25,
        '4-week IR dynasty reduction is exactly 25% of redraft reduction',
      );

      eq(
        v.absurd_red_score,
        10.0,
        'Future absurd date applies out-for-season 90% redraft penalty (score 10.0)',
      );
      eq(
        v.absurd_dyn_score,
        85.0,
        'Future absurd date caps out-for-season dynasty penalty at 15% (score 85.0)',
      );
      eq(
        v.mal_red_score,
        95.0,
        'Malformed date defaults to OUT status assumption (1 week, score 95.0)',
      );
      eq(
        v.past_red_score,
        80.0,
        'Past date defaults to IR status assumption (4 weeks, score 80.0)',
      );

      eq(v.alias_dyn_1qb_s, 95.0, 'dyn_1qb alias receives dynasty penalty');
      eq(v.alias_sf_s, 95.0, 'sf alias receives dynasty penalty');
      eq(v.alias_red_half_s, 80.0, 'red_half alias receives redraft penalty');
      eq(v.alias_red_std_s, 80.0, 'red_std alias receives redraft penalty');

      // Resolver: Clearing, Stale asOf, and Legacy
      const r = specCRes.res;
      eq(r.feed_cleared_st, null, 'Explicit Active in feed clears injury to None');
      eq(r.feed_cleared_conf, 'feed', 'Feed clearing has feed confidence');
      eq(r.feed_inj_st, 'QUESTIONABLE', 'Feed injury recognized as canonical QUESTIONABLE');
      eq(r.feed_inj_conf, 'feed', 'Feed injury has feed confidence');
      eq(r.fresh_st, 'IR', 'Same-day asOf recognized as IR');
      eq(r.fresh_conf, 'dated', 'Same-day asOf has dated confidence');
      eq(r.stale_st, 'IR', 'Stale asOf (yesterday) preserves injury warning as IR');
      eq(
        r.stale_conf,
        'roster_unconfirmed',
        'Stale asOf demoted to roster_unconfirmed warning despite top-level today',
      );
      eq(r.legacy_st, 'OUT', 'Legacy record without asOf preserves OUT');
      eq(r.legacy_conf, 'dated', 'Legacy record uses top-level date as dated');
      eq(r.undated_st, 'IR', 'Unknown observation age preserves the IR warning');
      eq(
        r.undated_conf,
        'roster_unconfirmed',
        'Null asOf cannot borrow a newer overall observation date',
      );

      // Power Rankings Zero-score Preservation
      const p = specCRes.power;
      eq(
        p.starter_score,
        45.0,
        'Zero-score WR (rank 301, sc=0.0) contributes 0.0 without resurrection, + 45.0 custom = 45.0',
      );
      eq(
        p.pos_totals_wr,
        53.5,
        'Position total includes 45.0 starters + 8.5 bench (17.0 * 0.5) = 53.5',
      );

      // Team View Roster Merging & Non-Inference
      const tv = specCRes.tv;
      eq(
        tv.starter_has_injury,
        true,
        'Master injury preserved when roster injury is incidentally null',
      );
      eq(tv.starter_injury_status, 'OUT', 'Master OUT status retained on enriched roster player');
      eq(
        tv.starter_adjustment.status,
        'OUT',
        'injury_adjustment attached to enriched roster player',
      );
      eq(tv.ir_has_injury, false, 'Fantasy IR slot alone does not fabricate medical injury');
      eq(
        tv.hazard_count,
        1,
        'Only genuine unavailable starter triggers lineup hazard; active starter does not',
      );
      eq(
        tv.hazard_starters,
        ['Roster Null Player'],
        'Hazard card identifies injured starter, active starter omitted',
      );
      eq(
        tv.active_starter_has_hazard,
        false,
        'Explicit roster Active overrides stale master IR; no hazard produced',
      );
      eq(
        tv.active_starter_rank,
        45.0,
        'Master source rank 45.0 takes precedence over stale roster rank 999',
      );
      eq(
        tv.hazard_bench,
        'Healthy Bench RB',
        'Healthy bench replaces injured starter; PUP bench excluded',
      );

      // Dossier get_player_details diagnosis preservation
      const d = specCRes.dossier;
      eq(d.injury_status, 'OUT', 'Dossier returns canonical OUT status');
      eq(d.injury_code, 'O', 'Dossier attaches canonical O code');
      eq(d.injury_type, 'Hamstring', 'Dossier preserves injury type detail');
      eq(d.injury_detail, 'Grade 2 strain', 'Dossier preserves detailed diagnosis');
    } finally {
      cleanupTempDirSpecC();
    }
  } finally {
    cleanupTempDirPhase3();
  }
} finally {
  cleanupTempDir();
}

// Server Data Refresh API Integration: Full Success, Partial Failure, Updater Failure, Late Exception, and Single-Flight Joining
const serverRefreshScript = `
import io
import json
import os
import sys
import threading
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, os.path.abspath('.'))
import server
from scripts import in_season_manager as mgr

server.safe_print = lambda *args, **kwargs: None
server.log_event = lambda *args, **kwargs: None

def invoke_refresh(method="POST"):
    handler = server.SyncRelayHandler.__new__(server.SyncRelayHandler)
    handler.client_address = ("127.0.0.1", 54321)
    handler.server = SimpleNamespace(server_port=8000, server_address=("127.0.0.1", 8000))
    from email.message import EmailMessage
    req_headers = EmailMessage()
    req_headers["Host"] = "127.0.0.1:8000"
    req_headers["Origin"] = "http://127.0.0.1:8000"
    handler.headers = req_headers
    handler.path = "/api/data/refresh"
    handler.command = method
    handler.wfile = io.BytesIO()
    statuses = []
    headers = {}
    handler.send_response = lambda code: statuses.append(code)
    def capture_header(k, v):
        headers[k.lower()] = v
    handler.send_header = capture_header
    handler.end_headers = lambda: None
    handler.handle_data_refresh()
    body = json.loads(handler.wfile.getvalue().decode("utf-8"))
    return statuses[0], headers, body

updater_success = SimpleNamespace(returncode=0, stdout="", stderr="")

# 1. Full success with current week empty awaiting publication (HTTP 200)
nfl_awaiting = {
    "ok": True,
    "season": 2026,
    "requested_weeks": [1, 2, 3, 4, 5, 6],
    "refreshed_weeks": [1, 2, 3, 4, 5],
    "empty_weeks": [6],
    "failed_weeks": [],
    "cached": False,
    "logs_synced": 5,
    "error": None,
    "schedules": {"refreshed": True},
}
inval_calls = [0]
def mock_inval():
    inval_calls[0] += 1

with (
    patch.object(server.subprocess, "run", return_value=updater_success),
    patch.object(mgr, "invalidate_player_dataset", side_effect=mock_inval),
    patch.object(mgr, "refresh_nfl_data", return_value=nfl_awaiting),
):
    st1, hd1, bd1 = invoke_refresh()

# 2. Full success with all games completed (HTTP 200)
nfl_full = {
    "ok": True,
    "season": 2026,
    "requested_weeks": [1, 2],
    "refreshed_weeks": [1, 2],
    "empty_weeks": [],
    "failed_weeks": [],
    "cached": False,
    "logs_synced": 2,
    "error": None,
    "schedules": {"refreshed": True},
}
with (
    patch.object(server.subprocess, "run", return_value=updater_success),
    patch.object(mgr, "invalidate_player_dataset"),
    patch.object(mgr, "refresh_nfl_data", return_value=nfl_full),
):
    st2, hd2, bd2 = invoke_refresh()

# 3. Partial NFL failure with incomplete / cached logs (HTTP 502)
nfl_partial = {
    "ok": False,
    "season": 2026,
    "requested_weeks": [1, 2, 3, 4, 5],
    "refreshed_weeks": [1, 2, 3, 4],
    "empty_weeks": [],
    "failed_weeks": [5],
    "cached": True,
    "logs_synced": 4,
    "error": "Provider 504 Gateway Timeout",
    "schedules": {"refreshed": True},
}
with (
    patch.object(server.subprocess, "run", return_value=updater_success),
    patch.object(mgr, "invalidate_player_dataset"),
    patch.object(mgr, "refresh_nfl_data", return_value=nfl_partial),
):
    st3, hd3, bd3 = invoke_refresh()

# 4. Updater failure (HTTP 500) skips NFL coordinator call
updater_fail = SimpleNamespace(returncode=1, stdout="", stderr="consensus source failed")
nfl_calls = [0]
def count_nfl(*args, **kwargs):
    nfl_calls[0] += 1
    return nfl_full

with (
    patch.object(server.subprocess, "run", return_value=updater_fail),
    patch.object(mgr, "refresh_nfl_data", side_effect=count_nfl),
):
    st4, hd4, bd4 = invoke_refresh()

# 5. Late exception after updater success retains rankings.ok: true (HTTP 502)
with (
    patch.object(server.subprocess, "run", return_value=updater_success),
    patch.object(mgr, "invalidate_player_dataset"),
    patch.object(mgr, "refresh_nfl_data", side_effect=RuntimeError("SQLite disk I/O error")),
):
    st5, hd5, bd5 = invoke_refresh()

# 6. Single-flight concurrent joining shares identical status and body on success
updater_calls = [0]
nfl_run_calls = [0]
child_enter = threading.Event()
child_release = threading.Event()

def slow_updater(*args, **kwargs):
    updater_calls[0] += 1
    child_enter.set()
    child_release.wait(timeout=10)
    return SimpleNamespace(returncode=0, stdout="", stderr="")

def instrumented_nfl(*args, **kwargs):
    nfl_run_calls[0] += 1
    return nfl_full

post_out = {}
get_out = {}

def run_post():
    st, hd, bd = invoke_refresh("POST")
    post_out["status"] = st
    post_out["body"] = bd

def run_get():
    st, hd, bd = invoke_refresh("POST")
    get_out["status"] = st
    get_out["body"] = bd

with (
    patch.object(server.subprocess, "run", side_effect=slow_updater),
    patch.object(mgr, "invalidate_player_dataset"),
    patch.object(mgr, "refresh_nfl_data", side_effect=instrumented_nfl),
):
    t_post = threading.Thread(target=run_post)
    t_get = threading.Thread(target=run_get)

    t_post.start()
    assert child_enter.wait(timeout=5)

    op = server.current_data_refresh_op
    assert op is not None
    join_enter = threading.Event()
    orig_wait = op.event.wait
    def hook_wait(*w_args, **w_kwargs):
        join_enter.set()
        return orig_wait(*w_args, **w_kwargs)
    op.event.wait = hook_wait

    t_get.start()
    assert join_enter.wait(timeout=5)

    child_release.set()
    t_post.join(timeout=5)
    t_get.join(timeout=5)

# 7. Single-flight concurrent joining shares identical status and body on partial outcome
part_updater_calls = [0]
part_nfl_calls = [0]
part_child_enter = threading.Event()
part_child_release = threading.Event()

def part_slow_updater(*args, **kwargs):
    part_updater_calls[0] += 1
    part_child_enter.set()
    part_child_release.wait(timeout=10)
    return SimpleNamespace(returncode=0, stdout="", stderr="")

def part_instrumented_nfl(*args, **kwargs):
    part_nfl_calls[0] += 1
    return nfl_partial

part_post_out = {}
part_get_out = {}

def part_run_post():
    st, hd, bd = invoke_refresh("POST")
    part_post_out["status"] = st
    part_post_out["body"] = bd

def part_run_get():
    st, hd, bd = invoke_refresh("POST")
    part_get_out["status"] = st
    part_get_out["body"] = bd

with (
    patch.object(server.subprocess, "run", side_effect=part_slow_updater),
    patch.object(mgr, "invalidate_player_dataset"),
    patch.object(mgr, "refresh_nfl_data", side_effect=part_instrumented_nfl),
):
    t_part_post = threading.Thread(target=part_run_post)
    t_part_get = threading.Thread(target=part_run_get)

    t_part_post.start()
    assert part_child_enter.wait(timeout=5)

    part_op = server.current_data_refresh_op
    assert part_op is not None
    part_join_enter = threading.Event()
    part_orig_wait = part_op.event.wait
    def hook_part_wait(*w_args, **w_kwargs):
        part_join_enter.set()
        return part_orig_wait(*w_args, **w_kwargs)
    part_op.event.wait = hook_part_wait

    t_part_get.start()
    assert part_join_enter.wait(timeout=5)

    part_child_release.set()
    t_part_post.join(timeout=5)
    t_part_get.join(timeout=5)

print(json.dumps({
    "case1": {"status": st1, "body": bd1, "inval_calls": inval_calls[0]},
    "case2": {"status": st2, "body": bd2},
    "case3": {"status": st3, "body": bd3},
    "case4": {"status": st4, "body": bd4, "nfl_calls": nfl_calls[0]},
    "case5": {"status": st5, "body": bd5},
    "case6": {
        "updater_calls": updater_calls[0],
        "nfl_calls": nfl_run_calls[0],
        "post_status": post_out.get("status"),
        "get_status": get_out.get("status"),
        "post_body": post_out.get("body"),
        "get_body": get_out.get("body"),
    },
    "case7": {
        "updater_calls": part_updater_calls[0],
        "nfl_calls": part_nfl_calls[0],
        "post_status": part_post_out.get("status"),
        "get_status": part_get_out.get("status"),
        "post_body": part_post_out.get("body"),
        "get_body": part_get_out.get("body"),
    }
}))
`;
const resRefresh = runPythonJson(serverRefreshScript);

// Assertions for Case 1: Full success with empty current week awaiting publication
eq(resRefresh.case1.status, 200, 'Full success with awaiting publication returns HTTP 200');
eq(resRefresh.case1.body.ok, true, 'Full success payload reports ok: true');
eq(resRefresh.case1.body.rankings.ok, true, 'Full success payload reports rankings.ok: true');
eq(resRefresh.case1.body.nfl.ok, true, 'Full success payload reports nfl.ok: true');
eq(resRefresh.case1.body.nfl.empty_weeks, [6], 'NFL coordinator result carries empty_weeks [6]');
assert(
  resRefresh.case1.body.message.includes('Week 6 stats awaiting publication'),
  'Server message explicitly preserves awaiting publication notice',
);
eq(
  resRefresh.case1.inval_calls,
  1,
  'Player dataset invalidated exactly once after updater success',
);

// Assertions for Case 2: Full success without empty weeks
eq(resRefresh.case2.status, 200, 'Full success without empty weeks returns HTTP 200');
eq(resRefresh.case2.body.ok, true, 'Full success payload reports ok: true');
eq(resRefresh.case2.body.rankings.ok, true, 'Full success payload reports rankings.ok: true');
eq(resRefresh.case2.body.nfl.ok, true, 'Full success payload reports nfl.ok: true');

// Assertions for Case 3: Partial NFL failure (HTTP 502)
eq(resRefresh.case3.status, 502, 'Partial NFL failure returns HTTP 502');
eq(resRefresh.case3.body.ok, false, 'Partial NFL failure payload reports ok: false');
eq(resRefresh.case3.body.rankings.ok, true, 'Partial NFL failure retains rankings.ok: true');
eq(resRefresh.case3.body.nfl.ok, false, 'Partial NFL failure reports nfl.ok: false');
eq(resRefresh.case3.body.nfl.failed_weeks, [5], 'Partial NFL failure carries failed_weeks [5]');
assert(
  resRefresh.case3.body.message.includes('failed weeks: [5]'),
  'Partial failure message explains failed weeks',
);
assert(
  resRefresh.case3.body.message.includes('Please retry.'),
  'Partial failure message includes actionable retry instruction',
);

// Assertions for Case 4: Updater failure (HTTP 500)
eq(resRefresh.case4.status, 500, 'Updater failure returns HTTP 500');
eq(resRefresh.case4.body.ok, false, 'Updater failure payload reports ok: false');
eq(resRefresh.case4.body.rankings.ok, false, 'Updater failure reports rankings.ok: false');
eq(resRefresh.case4.body.nfl, null, 'Updater failure leaves nfl null');
eq(resRefresh.case4.nfl_calls, 0, 'NFL coordinator is not invoked when updater fails');
assert(
  resRefresh.case4.body.message.includes('Updater failed'),
  'Updater failure surfaces error message',
);

// Assertions for Case 5: Late exception after updater success (HTTP 502)
eq(resRefresh.case5.status, 502, 'Late NFL exception returns HTTP 502');
eq(resRefresh.case5.body.ok, false, 'Late NFL exception payload reports ok: false');
eq(resRefresh.case5.body.rankings.ok, true, 'Late NFL exception retains rankings.ok: true');
eq(resRefresh.case5.body.nfl, null, 'Late NFL exception sets nfl: null');
assert(
  resRefresh.case5.body.message.includes('SQLite disk I/O error'),
  'Late exception message includes underlying exception details',
);
assert(
  resRefresh.case5.body.message.includes('Please retry.'),
  'Late exception message includes actionable retry instruction',
);

// Assertions for Case 6: Concurrent single-flight joining on success
eq(
  resRefresh.case6.updater_calls,
  1,
  'Single child updater execution for concurrent owner and joiner on success',
);
eq(
  resRefresh.case6.nfl_calls,
  1,
  'Single NFL coordinator execution for concurrent owner and joiner on success',
);
eq(resRefresh.case6.post_status, 200, 'Concurrent owner receives HTTP 200 on shared success');
eq(resRefresh.case6.get_status, 200, 'Concurrent joiner receives HTTP 200 on shared success');
eq(
  resRefresh.case6.post_body,
  resRefresh.case6.get_body,
  'Concurrent owner and joiner receive identical full response body on shared success',
);

// Assertions for Case 7: Concurrent single-flight joining on partial outcome
eq(
  resRefresh.case7.updater_calls,
  1,
  'Single child updater execution for concurrent owner and joiner on partial outcome',
);
eq(
  resRefresh.case7.nfl_calls,
  1,
  'Single NFL coordinator execution for concurrent owner and joiner on partial outcome',
);
eq(
  resRefresh.case7.post_status,
  502,
  'Concurrent owner receives HTTP 502 on shared partial outcome',
);
eq(
  resRefresh.case7.get_status,
  502,
  'Concurrent joiner receives HTTP 502 on shared partial outcome',
);
eq(
  resRefresh.case7.post_body,
  resRefresh.case7.get_body,
  'Concurrent owner and joiner receive identical full response body on shared partial outcome',
);
eq(resRefresh.case7.post_body.ok, false, 'Shared partial response reports ok: false');
eq(
  resRefresh.case7.post_body.rankings.ok,
  true,
  'Shared partial response preserves rankings.ok: true',
);

// 17. B7/O3: Cold Identity Bootstrap, Thread-Safe Single Flight, and Unavailable Source Failure
// 18. B8: Authoritative Scoreboards vs Partial Unavailable Schedule Preservation
// 19. O1: NFL Refresh Cadence and Persistent Freshness State
const { dir: remTempDir, cleanup: cleanupRemTempDir } = createTempFixture(
  'fantasy-manager-remediation-',
);
try {
  const remediationScript = `
import json, sys, os, tempfile, threading, time
from unittest.mock import patch
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr
from scripts import espn_client as ec

base_temp = os.environ.get("TEST_REM_DIR") or tempfile.mkdtemp(prefix="mgr_rem_fallback_")
isolated_data = os.path.join(base_temp, "isolated_data")
os.makedirs(isolated_data, exist_ok=True)

orig_cache = mgr._SLEEPER_PLAYERS_CACHE
orig_cache_id = mgr._SLEEPER_CACHE_ID
orig_data_dir = mgr.DATA_DIR
mgr.DATA_DIR = isolated_data
out = {}

try:
    # Single-flight cold identity download via active load_sleeper_players
    cold_dir = os.path.join(base_temp, "cold_cache")
    mgr._SLEEPER_PLAYERS_CACHE = None
    mgr._SLEEPER_CACHE_ID = 0

    download_counts = [0]
    mock_players_payload = {
        "4984": {"full_name": "Josh Allen", "position": "QB", "team": "BUF"},
        "BAL": {"first_name": "Baltimore", "last_name": "Ravens", "position": "DEF", "team": "BAL"},
        "10222": {"full_name": "Jaxon Smith-Njigba", "position": "WR", "team": "SEA"},
    }

    class MockHttpRes:
        def __init__(self, data):
            self._data = data
        def read(self):
            return self._data
        def __enter__(self):
            return self
        def __exit__(self, *args):
            pass

    download_started = threading.Event()
    download_release = threading.Event()
    callers_ready = threading.Barrier(4)
    def mock_cold_urlopen(req, timeout=15):
        download_counts[0] += 1
        download_started.set()
        assert download_release.wait(5), "Dictionary fixture was never released"
        return MockHttpRes(json.dumps(mock_players_payload).encode("utf-8"))

    results_threads = [None] * 4
    def thread_worker(idx):
        callers_ready.wait(timeout=5)
        res = mgr.load_sleeper_players(cache_dir=cold_dir)
        results_threads[idx] = res

    with patch.object(mgr.urllib.request, "urlopen", side_effect=mock_cold_urlopen):
        threads = [threading.Thread(target=thread_worker, args=(i,)) for i in range(4)]
        for t in threads:
            t.start()
        try:
            assert download_started.wait(5), "Dictionary request was never dispatched"
        finally:
            download_release.set()
        for t in threads:
            t.join(timeout=5)
            assert not t.is_alive(), "Dictionary fixture thread did not complete"

    out["single_download"] = download_counts[0]
    out["all_threads_matched"] = all(r == results_threads[0] and len(r) == 3 for r in results_threads)
    out["disk_file_exists"] = os.path.exists(os.path.join(cold_dir, "sleeper_players_cache.json"))
    out["bal_mapped_dst"] = mgr._SLEEPER_IDS_BY_NAME_POS_TEAM.get(("baltimore ravens", "DST", "BAL")) == ["BAL"]

    # Unavailable/unusable metadata source yields structured failure without erasing logs
    mgr._SLEEPER_PLAYERS_CACHE = None
    mgr._SLEEPER_CACHE_ID = 0
    db_b7 = os.path.join(base_temp, "b7.db")
    mgr.init_db(db_b7)
    with mgr.get_db_connection(db_b7) as conn:
        conn.execute(
            """INSERT INTO player_game_logs (season, week, player_id, player_name, pos, team, opp, home_away, game_result, stats_json, fantasy_pts_ppr, off_snp, tm_off_snp, snap_pct, updated_at)
               VALUES (2026, 1, '4984', 'Josh Allen', 'QB', 'BUF', 'MIA', 'home', 'W 24-20', '{}', 22.0, 60.0, 60.0, 100.0, '2026-09-01T00:00:00Z')"""
        )

    def mock_offline_urlopen(req, timeout=15):
        raise OSError("Sleeper API offline")

    with patch.object(mgr.urllib.request, "urlopen", side_effect=mock_offline_urlopen):
        sync_fail_res = mgr.sync_nfl_weekly_stats(season=2026, weeks=[1], db_path=db_b7)

    with mgr.get_db_connection(db_b7) as conn:
        retained_log_cnt = conn.execute("SELECT count(*) as cnt FROM player_game_logs WHERE season=2026 AND week=1").fetchone()["cnt"]

    out["sync_fail_ok"] = sync_fail_res.get("ok")
    out["sync_fail_weeks"] = sync_fail_res.get("failed_weeks")
    out["retained_logs"] = retained_log_cnt

    # Unrelated or unnamed identity maps cannot erase data or grant historical freshness.
    bad_maps = [
        {"other": {"full_name": "Unrelated Player", "position": "QB", "team": "MIN"}},
        {"4984": {"full_name": None, "first_name": None, "last_name": None, "position": "QB", "team": "BUF"}},
    ]
    identity_failures = []
    for metadata in bad_maps:
        with (
            patch.object(mgr, "load_sleeper_players", return_value=metadata),
            patch.object(mgr, "_fetch_nfl_state", return_value={"status": "ready", "season": 2026, "week": 2}),
            patch.object(mgr, "sync_nfl_schedules", return_value={"ok": True}),
            patch.object(mgr.urllib.request, "urlopen", side_effect=lambda *args, **kwargs: MockHttpRes(json.dumps({"4984": {"gp": 1, "pts_ppr": 30.0}}).encode())),
        ):
            failed = mgr.refresh_nfl_data(season=2026, db_path=db_b7)
        with mgr.get_db_connection(db_b7) as conn:
            rows = [list(row) for row in conn.execute(
                "SELECT player_name, fantasy_pts_ppr FROM player_game_logs ORDER BY week"
            )]
            history = conn.execute(
                "SELECT source FROM nfl_refresh_state WHERE source LIKE 'historical_week:%'"
            ).fetchall()
        identity_failures.append({
            "ok": failed["ok"], "failed_weeks": failed["failed_weeks"],
            "refreshed_weeks": failed["refreshed_weeks"], "rows": rows,
            "historical_sources": [row["source"] for row in history],
        })
    out["identity_failures"] = identity_failures

    # Partial scoreboard retrieval preserves cached schedule weeks without inventing BYEs
    db_b8 = os.path.join(base_temp, "b8.db")
    mgr.init_db(db_b8)
    with mgr.get_db_connection(db_b8) as conn:
        min_sched = [
            {"week": 1, "opponent": "GB", "home_away": "away", "status": "Final", "is_final": True, "result": "W 23-7"},
            {"week": 2, "opponent": "SF", "home_away": "home", "status": "Upcoming", "is_final": False, "result": None},
        ] + [{"week": w, "opponent": "TBD", "home_away": None, "status": "Upcoming", "is_final": False, "result": None} for w in range(3, 19)]
        conn.execute(
            "INSERT INTO nfl_team_schedules (season, team, schedule_json, updated_at) VALUES (2026, 'MIN', ?, '2026-09-01T00:00:00Z')",
            (json.dumps(min_sched),)
        )

    # Week 1 has 1 game (MIN vs GB), weeks 2-18 return None
    single_game_w1 = [{
        "status": {"type": {"completed": True, "detail": "Final"}},
        "competitions": [{
            "competitors": [
                {"homeAway": "home", "team": {"abbreviation": "MIN"}, "score": "24", "winner": True},
                {"homeAway": "away", "team": {"abbreviation": "GB"}, "score": "17", "winner": False},
            ],
            "venue": {"fullName": "Stadium", "surface": "Grass"},
            "broadcasts": [{"names": ["FOX"]}],
            "odds": [{"details": "MIN -3.5", "overUnder": 44.5}],
        }],
        "date": "2026-09-10T20:00:00Z",
    }]

    def mock_partial_scoreboard(url):
        if "week=1&" in url:
            return {"events": single_game_w1}
        return None

    with patch.object(ec, "fetch_espn_json", side_effect=mock_partial_scoreboard):
        sched_res = mgr.sync_nfl_schedules(season=2026, db_path=db_b8)

    with mgr.get_db_connection(db_b8) as conn:
        min_row = conn.execute("SELECT schedule_json FROM nfl_team_schedules WHERE season=2026 AND team='MIN'").fetchone()
        min_parsed = json.loads(min_row["schedule_json"])
        min_w1 = next(g for g in min_parsed if g["week"] == 1)
        min_w2 = next(g for g in min_parsed if g["week"] == 2)
        kc_row = conn.execute("SELECT schedule_json FROM nfl_team_schedules WHERE season=2026 AND team='KC'").fetchone()
        kc_parsed = json.loads(kc_row["schedule_json"])
        kc_w1 = next(g for g in kc_parsed if g["week"] == 1)

    out["sched_ok"] = sched_res.get("ok")
    out["sched_cached"] = sched_res.get("cached")
    out["authoritative_weeks"] = sched_res.get("authoritative_weeks")
    out["unavailable_count"] = len(sched_res.get("unavailable_weeks", []))
    out["min_w1_updated"] = min_w1.get("result") == "W 24-17"
    out["min_w2_preserved_sf"] = min_w2.get("opponent") == "SF"
    out["kc_w1_no_invented_bye"] = kc_w1.get("opponent") == "TBD" and kc_w1.get("status") == "Unavailable"

    # Cadence and persistent freshness state
    db_o1 = os.path.join(base_temp, "o1.db")
    mgr.init_db(db_o1)
    # Reset in-memory cache to force isolated cold bootstrap from mock endpoint
    mgr._SLEEPER_PLAYERS_CACHE = None
    mgr._SLEEPER_CACHE_ID = 0

    call_log = []
    current_season_week = [6]
    def tracked_fetch_state(*args, **kwargs):
        call_log.append("state")
        return {"status": "ready", "season": 2026, "week": current_season_week[0]}

    def tracked_espn(url):
        call_log.append("scoreboard")
        return {"events": single_game_w1}

    def tracked_stats_urlopen(req, timeout=10):
        url = req.full_url if hasattr(req, "full_url") else str(req)
        if "/players/nfl" in url:
            return MockHttpRes(json.dumps(mock_players_payload).encode("utf-8"))
        if "/stats/nfl" in url:
            call_log.append("stats")
            return MockHttpRes(json.dumps({"4984": {"gp": 1, "pts_ppr": 20.0, "off_snp": 50.0, "tm_off_snp": 50.0}}).encode("utf-8"))
        raise OSError(f"Unexpected transport URL: {url}")

    with (
        patch.object(mgr, "_fetch_nfl_state", side_effect=tracked_fetch_state),
        patch.object(ec, "fetch_espn_json", side_effect=tracked_espn),
        patch.object(mgr.urllib.request, "urlopen", side_effect=tracked_stats_urlopen),
    ):
        res_cold = mgr.refresh_nfl_data(season=2026, db_path=db_o1, startup=True)

    out["cold_ok"] = res_cold.get("ok")
    out["cold_state_calls"] = call_log.count("state")
    out["cold_sb_calls"] = call_log.count("scoreboard")
    out["cold_stats_calls"] = call_log.count("stats")

    # Check SQLite refresh state: historical_week 1-5 recorded, current week 6 NEVER has historical timestamp
    with mgr.get_db_connection(db_o1) as conn:
        hw_rows = {r["source"] for r in conn.execute("SELECT source FROM nfl_refresh_state WHERE season=2026").fetchall()}
    out["w5_historical_persisted"] = "historical_week:5" in hw_rows
    out["w6_current_not_historical"] = "historical_week:6" not in hw_rows

    call_log.clear()

    # Immediate second startup at Week 6 against same DB
    with (
        patch.object(mgr, "_fetch_nfl_state", side_effect=tracked_fetch_state),
        patch.object(ec, "fetch_espn_json", side_effect=tracked_espn),
        patch.object(mgr.urllib.request, "urlopen", side_effect=tracked_stats_urlopen),
    ):
        res_second = mgr.refresh_nfl_data(season=2026, db_path=db_o1, startup=True)

    out["second_ok"] = res_second.get("ok")
    out["second_state_calls"] = call_log.count("state")
    out["second_sb_calls"] = call_log.count("scoreboard")
    out["second_stats_calls"] = call_log.count("stats")

    call_log.clear()

    # Rollover to Week 7: Week 6 is now historical (w < 7) and must be fetched completedly
    current_season_week[0] = 7
    with (
        patch.object(mgr, "_fetch_nfl_state", side_effect=tracked_fetch_state),
        patch.object(ec, "fetch_espn_json", side_effect=tracked_espn),
        patch.object(mgr.urllib.request, "urlopen", side_effect=tracked_stats_urlopen),
    ):
        res_rollover = mgr.refresh_nfl_data(season=2026, db_path=db_o1, startup=True)

    out["rollover_stats_calls"] = call_log.count("stats")
    with mgr.get_db_connection(db_o1) as conn:
        hw_after_rollover = {r["source"] for r in conn.execute("SELECT source FROM nfl_refresh_state WHERE season=2026").fetchall()}
    out["w6_historical_persisted_after_rollover"] = "historical_week:6" in hw_after_rollover

    call_log.clear()

    # Manual call forces full refresh
    with (
        patch.object(mgr, "_fetch_nfl_state", side_effect=tracked_fetch_state),
        patch.object(ec, "fetch_espn_json", side_effect=tracked_espn),
        patch.object(mgr.urllib.request, "urlopen", side_effect=tracked_stats_urlopen),
    ):
        res_manual = mgr.refresh_nfl_data(season=2026, db_path=db_o1, startup=False)

    out["manual_state_calls"] = call_log.count("state")
    out["manual_sb_calls"] = call_log.count("scoreboard")
    out["manual_stats_calls"] = call_log.count("stats")

    call_log.clear()

    # Future timestamp does not suppress refresh
    with mgr.get_db_connection(db_o1) as conn:
        conn.execute("UPDATE nfl_refresh_state SET updated_at='2035-01-01T00:00:00Z' WHERE source='schedule'")

    with (
        patch.object(mgr, "_fetch_nfl_state", side_effect=tracked_fetch_state),
        patch.object(ec, "fetch_espn_json", side_effect=tracked_espn),
        patch.object(mgr.urllib.request, "urlopen", side_effect=tracked_stats_urlopen),
    ):
        res_future = mgr.refresh_nfl_data(season=2026, db_path=db_o1, startup=True)

    out["future_sb_calls"] = call_log.count("scoreboard")
finally:
    mgr._SLEEPER_PLAYERS_CACHE = orig_cache
    mgr._SLEEPER_CACHE_ID = orig_cache_id
    mgr.DATA_DIR = orig_data_dir

print(json.dumps(out))
`;

  const resRemediation = runPythonJson(remediationScript, {
    env: { TEST_REM_DIR: remTempDir },
  });

  // Assertions for active bootstrap & structured failure
  eq(
    resRemediation.single_download,
    1,
    '4 concurrent cold callers download identity cache exactly once',
  );
  eq(
    resRemediation.all_threads_matched,
    true,
    'All concurrent callers receive identical published dictionary',
  );
  eq(
    resRemediation.disk_file_exists,
    true,
    'Cold download writes sleeper_players_cache.json to disk',
  );
  eq(resRemediation.bal_mapped_dst, true, 'Native DEF first/last name maps correctly to DST');
  eq(
    resRemediation.sync_fail_ok,
    false,
    'Unavailable identity metadata fails structured weekly stats sync',
  );
  eq(
    resRemediation.sync_fail_weeks,
    [1],
    'Requested weeks marked as failed weeks on missing metadata',
  );
  eq(resRemediation.retained_logs, 1, 'Structured failure retains existing logs without erasing');
  for (const failure of resRemediation.identity_failures) {
    eq(
      failure,
      {
        ok: false,
        failed_weeks: [1, 2],
        refreshed_weeks: [],
        rows: [['Josh Allen', 22]],
        historical_sources: [],
      },
      'Unmapped or unnamed identities preserve last-good appearances without historical freshness',
    );
  }

  // Assertions for schedule preservation & no fictional BYEs
  eq(resRemediation.sched_ok, false, 'Incomplete schedule retrieval returns ok: false');
  eq(resRemediation.sched_cached, true, 'Retains cached status on incomplete scoreboard');
  eq(resRemediation.authoritative_weeks, [1], 'Structurally valid week 1 is marked as retrieved');
  eq(resRemediation.unavailable_count, 17, 'Unavailable weeks 2-18 surfaced in result');
  eq(
    resRemediation.min_w1_updated,
    true,
    'MIN Week 1 participant game updated from received event',
  );
  eq(
    resRemediation.min_w2_preserved_sf,
    true,
    'Seeded MIN Week 2 preserved as vs SF without becoming TBD',
  );
  eq(
    resRemediation.kc_w1_no_invented_bye,
    true,
    'Non-participant team KC has honest unavailable entry, not invented BYE',
  );

  // Assertions for O1 cadence
  eq(resRemediation.cold_ok, true, 'Cold startup refresh succeeds');
  eq(resRemediation.cold_state_calls, 1, 'Cold startup resolves state once');
  eq(resRemediation.cold_sb_calls, 18, 'Cold startup fetches all 18 scoreboards');
  eq(resRemediation.cold_stats_calls, 6, 'Cold startup fetches all 6 weekly stats');
  eq(
    resRemediation.w5_historical_persisted,
    true,
    'Prior week 5 earns historical freshness timestamp',
  );
  eq(
    resRemediation.w6_current_not_historical,
    true,
    'In-progress current week 6 does not earn historical freshness timestamp',
  );
  eq(resRemediation.second_ok, true, 'Second startup refresh succeeds');
  eq(resRemediation.second_state_calls, 1, 'Second startup resolves state once');
  eq(resRemediation.second_sb_calls, 0, 'Second startup skips fresh schedule (<24h)');
  eq(
    resRemediation.second_stats_calls,
    1,
    'Second startup only fetches current week 6 stats (<7d prior skipped)',
  );
  eq(
    resRemediation.rollover_stats_calls,
    2,
    'Rollover to week 7 attempts un-timestamped week 6 and current week 7',
  );
  eq(
    resRemediation.w6_historical_persisted_after_rollover,
    true,
    'Week 6 earns historical freshness timestamp after completed rollover fetch',
  );
  eq(resRemediation.manual_state_calls, 1, 'Manual refresh resolves state');
  eq(resRemediation.manual_sb_calls, 18, 'Manual refresh forces all 18 scoreboards');
  eq(
    resRemediation.manual_stats_calls,
    7,
    'Manual refresh forces all 7 weekly stats after rollover',
  );
  eq(
    resRemediation.future_sb_calls,
    18,
    'Inconsistent future timestamp does not suppress scoreboard refresh',
  );
} finally {
  cleanupRemTempDir();
}

// ==============================================================================
// P2 REMEDIATION REGRESSION SUITE: C1, C4, C5, C6, C7, C8
// ==============================================================================
const { dir: p2Dir, cleanup: cleanupP2Dir } = createTempFixture('fantasy-p2-remediation-');
const P2_DB = join(p2Dir, 'p2.db');

try {
  const p2Script = `
import json, os, sys, datetime
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr

db = os.environ["P2_DB"]
mgr.init_db(db)

# ------------------------------------------------------------------------------
# C1: Format detection with dict slot counts and native arrays
# ------------------------------------------------------------------------------
lg_c1_std = {"settings": {"scoring": "standard", "rosterSlots": {"QB": 1, "SUPERFLEX": 0}}}
key_c1_std = mgr.get_league_format_key(lg_c1_std)

lg_c1_sf = {"settings": {"scoring": "standard", "rosterSlots": {"QB": 1, "SUPERFLEX": 1}}}
key_c1_sf = mgr.get_league_format_key(lg_c1_sf)

lg_c1_op = {"settings": {"scoring": "standard", "rosterSlots": {"QB": 1, "OP": 1}}}
key_c1_op = mgr.get_league_format_key(lg_c1_op)

lg_c1_dyn_1qb = {"settings": {"type": 2, "scoring": "standard", "rosterSlots": {"QB": 1, "SUPERFLEX": 0}}}
key_c1_dyn_1qb = mgr.get_league_format_key(lg_c1_dyn_1qb)

lg_c1_dyn_sf = {"settings": {"type": 2, "scoring": "standard", "rosterSlots": {"QB": 1, "SUPERFLEX": 1}}}
key_c1_dyn_sf = mgr.get_league_format_key(lg_c1_dyn_sf)

lg_c1_arr_sf = {"settings": {"scoring": "standard", "roster_positions": ["QB", "RB", "SUPERFLEX"]}}
key_c1_arr_sf = mgr.get_league_format_key(lg_c1_arr_sf)

lg_c1_arr_std = {"settings": {"scoring": "standard", "roster_positions": ["QB", "RB"]}}
key_c1_arr_std = mgr.get_league_format_key(lg_c1_arr_std)

dyn_taxi_dict_pos = mgr.is_dynasty_league({"settings": {"rosterSlots": {"TAXI": 1}}})
dyn_taxi_dict_zero = mgr.is_dynasty_league({"settings": {"rosterSlots": {"TAXI": 0}}})
dyn_taxi_arr = mgr.is_dynasty_league({"settings": {"roster_positions": ["QB", "TAXI"]}})

# ------------------------------------------------------------------------------
# C4: Custom DST scoring abstention and component scoring (Sleeper & ESPN)
# ------------------------------------------------------------------------------
sl_lg_custom_dst = {"platform": "sleeper", "settings": {"scoring_settings": {"sack": 10.0}}}
sl_stats_dst = {"sack": 2.0, "pts_std": 6.0}
sl_score_custom = mgr.score_weekly_projection(sl_stats_dst, sl_lg_custom_dst, "DST")

sl_lg_unsupported_dst = {"platform": "sleeper", "settings": {"scoring_settings": {"pts_allow_0": 15.0}}}
sl_score_unsupported = mgr.score_weekly_projection(sl_stats_dst, sl_lg_unsupported_dst, "DST")

sl_lg_std_dst = {"platform": "sleeper", "settings": {"scoring": "half"}}
sl_score_std = mgr.score_weekly_projection(sl_stats_dst, sl_lg_std_dst, "DST")

sl_stats_missing_comp = {"pts_std": 6.0}
sl_score_missing_comp = mgr.score_weekly_projection(sl_stats_missing_comp, sl_lg_custom_dst, "DST")

espn_lg_custom_dst = {
    "platform": "espn",
    "settings": {
        "scoring_settings": {
            "scoringItems": [
                {"statId": 99, "points": 10.0, "pointsOverrides": {}},
            ]
        }
    }
}
espn_stats_dst = {"sack": 2.0, "pts_std": 6.0}
espn_score_custom = mgr.score_weekly_projection(espn_stats_dst, espn_lg_custom_dst, "DST")

espn_lg_unsupported_dst = {
    "platform": "espn",
    "settings": {
        "scoring_settings": {
            "scoringItems": [
                {"statId": 120, "points": 15.0, "pointsOverrides": {}},
            ]
        }
    }
}
espn_score_unsupported = mgr.score_weekly_projection(espn_stats_dst, espn_lg_unsupported_dst, "DST")

espn_lg_std_dst = {"platform": "espn", "settings": {"scoring": "ppr"}}
espn_score_std = mgr.score_weekly_projection(espn_stats_dst, espn_lg_std_dst, "DST")

espn_score_missing_comp = mgr.score_weekly_projection(sl_stats_missing_comp, espn_lg_custom_dst, "DST")

# Specific regressions requested by review:
# 1) sack10+int3 with missing int -> None
sl_lg_sack10_int3 = {"platform": "sleeper", "settings": {"scoring_settings": {"sack": 10.0, "int": 3.0}}}
sl_stats_missing_int = {"sack": 2.0}
sl_score_missing_int = mgr.score_weekly_projection(sl_stats_missing_int, sl_lg_sack10_int3, "DST")

# 2) sack10 with unconfigured def_td present in stats -> 20 not default TD bonus
sl_lg_sack10_only = {"platform": "sleeper", "settings": {"scoring_settings": {"sack": 10.0}}}
sl_stats_with_td = {"sack": 2.0, "def_td": 1.0}
sl_score_no_default_td = mgr.score_weekly_projection(sl_stats_with_td, sl_lg_sack10_only, "DST")

# 3) partial standard-looking dict sack1 + pts_std6 + sack2 -> 2.0 not 6.0
sl_lg_partial_std = {"platform": "sleeper", "settings": {"scoring_settings": {"sack": 1.0}}}
sl_stats_sack2_std6 = {"sack": 2.0, "pts_std": 6.0}
sl_score_partial_std = mgr.score_weekly_projection(sl_stats_sack2_std6, sl_lg_partial_std, "DST")

# 4) unsupported DST weight -> None
sl_lg_unsupported_weight = {"platform": "sleeper", "settings": {"scoring_settings": {"pts_allow_0": 10.0}}}
sl_score_unsupported_weight = mgr.score_weekly_projection(sl_stats_dst, sl_lg_unsupported_weight, "DST")

# 5) explicit zero DST rules score 0.0, never 6.0
sl_lg_zero_dst = {"platform": "sleeper", "settings": {"scoring_settings": {"sack": 0.0}}}
sl_score_zero_dst = mgr.score_weekly_projection(sl_stats_sack2_std6, sl_lg_zero_dst, "DST")

# 6) custom dictionary with no representable DST rules abstains (returns None, never 6.0)
sl_lg_empty_dst = {"platform": "sleeper", "settings": {"scoring_settings": {"rec": 0.5}}}
sl_score_empty_dst = mgr.score_weekly_projection(sl_stats_sack2_std6, sl_lg_empty_dst, "DST")

# 7) ESPN position 16 override takes precedence
espn_lg_pos_override = {
    "platform": "espn",
    "settings": {
        "scoring_settings": {
            "scoringItems": [
                {"statId": 99, "points": 1.0, "pointsOverrides": {"16": 10.0}},
            ]
        }
    }
}
espn_score_pos_override = mgr.score_weekly_projection(espn_stats_dst, espn_lg_pos_override, "DST")

# 8) ESPN explicit zero DST rules score 0.0, never 6.0
espn_lg_zero_dst = {
    "platform": "espn",
    "settings": {
        "scoring_settings": {
            "scoringItems": [
                {"statId": 99, "points": 0.0, "pointsOverrides": {}},
            ]
        }
    }
}
espn_score_zero_dst = mgr.score_weekly_projection(espn_stats_dst, espn_lg_zero_dst, "DST")

# 9) ESPN custom scoringItems with no representable DST rules abstains (returns None, never 6.0)
espn_lg_empty_dst = {
    "platform": "espn",
    "settings": {
        "scoring_settings": {
            "scoringItems": [
                {"statId": 53, "points": 1.0, "pointsOverrides": {}},
            ]
        }
    }
}
espn_score_empty_dst = mgr.score_weekly_projection(espn_stats_dst, espn_lg_empty_dst, "DST")
# R8: ESPN statId 104 fumble-return-TD abstains when positive weight, zero weight ignored
espn_lg_td104_pos = {
    "platform": "espn",
    "settings": {
        "scoring_settings": {
            "scoringItems": [
                {"statId": 104, "points": 6.0, "pointsOverrides": {}},
            ]
        }
    }
}
espn_stats_pick_six = {"def_td": 1.0, "int": 1.0, "fum_rec": 0.0, "pts_std": 0.0}
espn_score_td104_pos = mgr.score_weekly_projection(espn_stats_pick_six, espn_lg_td104_pos, "DST")

espn_lg_td104_zero = {
    "platform": "espn",
    "settings": {
        "scoring_settings": {
            "scoringItems": [
                {"statId": 104, "points": 0.0, "pointsOverrides": {}},
                {"statId": 99, "points": 10.0, "pointsOverrides": {}},
            ]
        }
    }
}
espn_stats_sack2 = {"sack": 2.0}
espn_score_td104_zero_sack2 = mgr.score_weekly_projection(espn_stats_sack2, espn_lg_td104_zero, "DST")
sl_lg_sack10_custom = {"platform": "sleeper", "settings": {"scoring_settings": {"sack": 10.0}}}
sl_score_sack10_sack2 = mgr.score_weekly_projection(espn_stats_sack2, sl_lg_sack10_custom, "DST")

# R11: Missing standard DST totals -> None for ESPN & Sleeper, explicit zero valid
sl_std_lg = {"platform": "sleeper", "settings": {"scoring": "std"}}
sl_score_four_sack_no_total = mgr.score_weekly_projection({"sack": 4.0}, sl_std_lg, "DST")
sl_score_explicit_zero_total = mgr.score_weekly_projection({"pts_std": 0.0}, sl_std_lg, "DST")
sl_score_explicit_zero_no_fallthrough = mgr.score_weekly_projection({"pts_std": 0.0, "pts_half_ppr": 8.0}, sl_std_lg, "DST")
sl_score_half_fallback = mgr.score_weekly_projection({"pts_half_ppr": 7.5}, sl_std_lg, "DST")
sl_score_invalid_total = mgr.score_weekly_projection({"pts_std": "nan_val"}, sl_std_lg, "DST")

espn_std_lg = {"platform": "espn", "settings": {"scoring": "std"}}
espn_score_four_sack_no_total = mgr.score_weekly_projection({"sack": 4.0}, espn_std_lg, "DST")
espn_score_explicit_zero_total = mgr.score_weekly_projection({"pts_std": 0.0}, espn_std_lg, "DST")
espn_score_explicit_zero_no_fallthrough = mgr.score_weekly_projection({"pts_std": 0.0, "pts_half_ppr": 8.0}, espn_std_lg, "DST")
espn_score_half_fallback = mgr.score_weekly_projection({"pts_half_ppr": 7.5}, espn_std_lg, "DST")
espn_score_invalid_total = mgr.score_weekly_projection({"pts_std": "nan_val"}, espn_std_lg, "DST")

# ------------------------------------------------------------------------------
# C5: Zero kicker weights
# ------------------------------------------------------------------------------
sl_lg_zero_k = {
    "platform": "sleeper",
    "settings": {
        "scoring_settings": {
            "xpm": 0.0,
            "fgm_20_29": 0.0,
            "fgm_30_39": 0.0,
            "fgm_40_49": 0.0,
            "fgm_50p": 0.0,
        }
    }
}
k_stats = {"xpm": 3.0, "fgm_20_29": 2.0, "fgm_30_39": 1.0, "fgm_40_49": 1.0, "fgm_50p": 1.0}
sl_k_score_zero = mgr.score_weekly_projection(k_stats, sl_lg_zero_k, "K")

sl_lg_k_60_zero = {
    "platform": "sleeper",
    "settings": {
        "scoring_settings": {
            "xpm": 1.0,
            "fgm_20_29": 3.0,
            "fgm_30_39": 3.0,
            "fgm_40_49": 4.0,
            "fgm_50p": 5.0,
            "fgm_60p": 0.0,
        }
    }
}
sl_k_score_60_zero = mgr.score_weekly_projection(k_stats, sl_lg_k_60_zero, "K")

sl_lg_k_default = {"platform": "sleeper", "settings": {"scoring": "half"}}
sl_k_score_default = mgr.score_weekly_projection(k_stats, sl_lg_k_default, "K")

espn_lg_zero_k50 = {
    "platform": "espn",
    "settings": {
        "scoring_settings": {
            "scoringItems": [
                {"statId": 86, "points": 1.0, "pointsOverrides": {}},
                {"statId": 75, "points": 3.0, "pointsOverrides": {}},
                {"statId": 76, "points": 3.0, "pointsOverrides": {}},
                {"statId": 77, "points": 4.0, "pointsOverrides": {}},
                {"statId": 80, "points": 0.0, "pointsOverrides": {}},
            ]
        }
    }
}
espn_k_score_zero50 = mgr.score_weekly_projection(k_stats, espn_lg_zero_k50, "K")

# ------------------------------------------------------------------------------
# C6: Explicit BYE vs TBD/Unavailable in schedules
# ------------------------------------------------------------------------------
conn = mgr.get_db_connection(db)
with conn:
    conn.execute(
        "INSERT OR REPLACE INTO nfl_team_schedules (season, team, schedule_json, updated_at) VALUES (2026, 'BYE_TM', ?, '2026-09-24')",
        (json.dumps([{"week": 3, "opponent": "BYE", "status": "BYE"}]),),
    )
    conn.execute(
        "INSERT OR REPLACE INTO nfl_team_schedules (season, team, schedule_json, updated_at) VALUES (2026, 'TBD_TM', ?, '2026-09-24')",
        (json.dumps([{"week": 3, "opponent": "TBD", "status": "Unavailable"}]),),
    )
    conn.execute(
        "INSERT OR REPLACE INTO nfl_team_schedules (season, team, schedule_json, updated_at) VALUES (2026, 'LEG_TM', ?, '2026-09-24')",
        (json.dumps([{"week": 4, "opponent": "KC", "game_date": "2026-10-04T17:00Z"}]),),
    )
    conn.execute(
        "INSERT OR REPLACE INTO nfl_team_schedules (season, team, schedule_json, updated_at) VALUES (2026, 'COLD_TM', '[]', '2026-09-24')",
    )

bye_teams_w3, locked_teams_w3 = mgr.get_nfl_schedule_context(2026, 3, db_path=db)

# ------------------------------------------------------------------------------
# C7: Cold offline schedule and player dossier honesty
# ------------------------------------------------------------------------------
c7_db = os.path.join(os.path.dirname(db), "c7_cold.db")
mgr.init_db(c7_db)

# Load isolated metadata through the production loaders, not workstation caches.
mgr.DATA_DIR = os.path.dirname(db)
mgr.PLAYERS_JSON = os.path.join(mgr.DATA_DIR, "players-data.json")
with open(mgr.PLAYERS_JSON, "w", encoding="utf-8") as f:
    json.dump({"players": [{"name": "Patrick Mahomes", "pos": "QB", "team": "KC"}]}, f)
with open(os.path.join(mgr.DATA_DIR, "sleeper_players_cache.json"), "w", encoding="utf-8") as f:
    json.dump({"4046": {"full_name": "Patrick Mahomes", "position": "QB", "team": "KC"}}, f)
mgr.invalidate_player_dataset()
mgr.load_players_data()
mgr.load_sleeper_players_cache()

class MockColdEspnClient:
    @staticmethod
    def fetch_espn_json(url):
        return None

try:
    from scripts import espn_client as ec
except ImportError:
    import espn_client as ec

orig_fetch_espn = ec.fetch_espn_json
ec.fetch_espn_json = MockColdEspnClient.fetch_espn_json
try:
    c7_sync_res = mgr.sync_nfl_schedules(season=2026, db_path=c7_db)
finally:
    ec.fetch_espn_json = orig_fetch_espn

conn_c7 = mgr.get_db_connection(c7_db)
with conn_c7:
    conn_c7.execute(
        "INSERT OR REPLACE INTO player_game_logs (season, week, player_id, player_name, pos, team, opp, updated_at) VALUES (2026, 1, '4046', 'Patrick Mahomes', 'QB', 'KC', 'TBD', '2026-09-24')"
    )

kc_sched_row = conn_c7.execute(
    "SELECT schedule_json FROM nfl_team_schedules WHERE season=2026 AND team='KC'"
).fetchone()
kc_games = json.loads(kc_sched_row["schedule_json"]) if kc_sched_row else []
c7_all_tbd = len(kc_games) == 18 and all(
    g.get("opponent") == "TBD" and g.get("status") == "Unavailable" for g in kc_games
)

c7_dossier = mgr.get_player_details("Patrick Mahomes", db_path=c7_db)
c7_dossier_next_matchup = c7_dossier.get("next_matchup")
c7_dossier_schedule = c7_dossier.get("schedule", [])
c7_dossier_all_tbd = len(c7_dossier_schedule) == 18 and all(
    g.get("opponent") == "TBD" and g.get("status") == "Unavailable" for g in c7_dossier_schedule
)
# ------------------------------------------------------------------------------
# C8: Locked hazardous starter warning without impossible swap
# ------------------------------------------------------------------------------
# Fixed held dates: past for locked, future for unlocked
past_iso = "2020-09-20T17:00:00+00:00"
future_iso = "2035-10-04T17:00:00+00:00"
conn = mgr.get_db_connection(db)
with conn:
    conn.execute(
        "INSERT OR REPLACE INTO nfl_team_schedules (season, team, schedule_json, updated_at) VALUES (2026, 'KC', ?, '2026-09-24')",
        (json.dumps([{"week": 3, "opponent": "LAC", "game_date": past_iso}]),),
    )
    conn.execute(
        "INSERT OR REPLACE INTO nfl_team_schedules (season, team, schedule_json, updated_at) VALUES (2026, 'DAL', ?, '2026-09-24')",
        (json.dumps([{"week": 3, "opponent": "NYG", "game_date": future_iso}]),),
    )
    conn.execute(
        "INSERT OR REPLACE INTO nfl_team_schedules (season, team, schedule_json, updated_at) VALUES (2026, 'SF', ?, '2026-09-24')",
        (json.dumps([{"week": 3, "opponent": "LAR", "game_date": future_iso}]),),
    )

c8_league_settings = {
    "scoring": "ppr",
    "rosterSlots": {"RB": 2, "BENCH": 1},
}
mgr.save_league("c8_league", "sleeper", "C8 Test League", season="2026", settings=c8_league_settings, my_team_id="my_t", db_path=db)

c8_starters = [
    {"id": "s_locked", "name": "Locked Injured RB", "pos": "RB", "team": "KC", "slot": "RB", "injury": "OUT", "score": 80.0},
    {"id": "s_unlocked", "name": "Unlocked Injured RB", "pos": "RB", "team": "DAL", "slot": "RB", "injury": "OUT", "score": 80.0},
]
c8_bench = [
    {"id": "b_hero", "name": "Bench Hero RB", "pos": "RB", "team": "SF", "injury": None, "score": 75.0},
]
mgr.save_roster_snapshots("c8_league", [{
    "team_id": "my_t", "owner_name": "Me", "team_name": "My Team",
    "starters": c8_starters, "bench": c8_bench, "taxi": [], "ir": [], "points": 0.0, "wins": 0, "losses": 0
}], snapshot_date="2026-09-24", db_path=db)

orig_proj_ctx = mgr.get_weekly_projection_context
mgr.get_weekly_projection_context = lambda lg=None: {
    "status": "unavailable",
    "season": "2026",
    "week": 3,
    "source": "Sleeper",
    "fetched_at": "2026-09-24T12:00:00+00:00",
    "projections_by_player_id": {},
}
try:
    c8_view = mgr.get_team_view_data("c8_league", team_id="my_t", db_path=db)
finally:
    mgr.get_weekly_projection_context = orig_proj_ctx
c8_advices = c8_view.get("start_sit_advice", [])
locked_card = next((a for a in c8_advices if a.get("starter_player") == "Locked Injured RB"), None)
unlocked_card = next((a for a in c8_advices if a.get("starter_player") == "Unlocked Injured RB"), None)

print(json.dumps({
    "key_c1_std": key_c1_std,
    "key_c1_sf": key_c1_sf,
    "key_c1_op": key_c1_op,
    "key_c1_dyn_1qb": key_c1_dyn_1qb,
    "key_c1_dyn_sf": key_c1_dyn_sf,
    "key_c1_arr_sf": key_c1_arr_sf,
    "key_c1_arr_std": key_c1_arr_std,
    "dyn_taxi_dict_pos": dyn_taxi_dict_pos,
    "dyn_taxi_dict_zero": dyn_taxi_dict_zero,
    "dyn_taxi_arr": dyn_taxi_arr,
    "sl_score_custom": sl_score_custom,
    "sl_score_unsupported": sl_score_unsupported,
    "sl_score_std": sl_score_std,
    "sl_score_missing_comp": sl_score_missing_comp,
    "espn_score_custom": espn_score_custom,
    "espn_score_unsupported": espn_score_unsupported,
    "espn_score_std": espn_score_std,
    "espn_score_missing_comp": espn_score_missing_comp,
    "sl_score_missing_int": sl_score_missing_int,
    "sl_score_no_default_td": sl_score_no_default_td,
    "sl_score_partial_std": sl_score_partial_std,
    "sl_score_unsupported_weight": sl_score_unsupported_weight,
    "sl_score_zero_dst": sl_score_zero_dst,
    "sl_score_empty_dst": sl_score_empty_dst,
    "espn_score_pos_override": espn_score_pos_override,
    "espn_score_zero_dst": espn_score_zero_dst,
    "espn_score_empty_dst": espn_score_empty_dst,
    "sl_k_score_zero": sl_k_score_zero,
    "sl_k_score_60_zero": sl_k_score_60_zero,
    "sl_k_score_default": sl_k_score_default,
    "espn_k_score_zero50": espn_k_score_zero50,
    "bye_has_bye_tm": "BYE_TM" in bye_teams_w3,
    "bye_has_tbd_tm": "TBD_TM" in bye_teams_w3,
    "bye_has_leg_tm": "LEG_TM" in bye_teams_w3,
    "bye_has_cold_tm": "COLD_TM" in bye_teams_w3,
    "c7_sync_ok": c7_sync_res.get("ok"),
    "c7_sync_cached": c7_sync_res.get("cached"),
    "c7_all_tbd": c7_all_tbd,
    "c7_dossier_next_matchup": c7_dossier_next_matchup,
    "c7_dossier_all_tbd": c7_dossier_all_tbd,
    "locked_card_type": locked_card.get("type") if locked_card else None,
    "locked_card_bench_player": locked_card.get("bench_player") if locked_card else "MISSING",
    "locked_card_is_locked": locked_card.get("is_locked") if locked_card else False,
    "unlocked_card_type": unlocked_card.get("type") if unlocked_card else None,
    "unlocked_card_bench_player": unlocked_card.get("bench_player") if unlocked_card else None,
    "espn_score_td104_pos": espn_score_td104_pos,
    "espn_score_td104_zero_sack2": espn_score_td104_zero_sack2,
    "sl_score_sack10_sack2": sl_score_sack10_sack2,
    "sl_score_four_sack_no_total": sl_score_four_sack_no_total,
    "sl_score_explicit_zero_total": sl_score_explicit_zero_total,
    "sl_score_explicit_zero_no_fallthrough": sl_score_explicit_zero_no_fallthrough,
    "sl_score_half_fallback": sl_score_half_fallback,
    "sl_score_invalid_total": sl_score_invalid_total,
    "espn_score_four_sack_no_total": espn_score_four_sack_no_total,
    "espn_score_explicit_zero_total": espn_score_explicit_zero_total,
    "espn_score_explicit_zero_no_fallthrough": espn_score_explicit_zero_no_fallthrough,
    "espn_score_half_fallback": espn_score_half_fallback,
    "espn_score_invalid_total": espn_score_invalid_total,
}))
`;

  const p2Res = runPythonJson(p2Script, {
    env: { P2_DB },
  });

  // C1 Assertions
  eq(p2Res.key_c1_std, 'red_std', 'C1: Redraft with explicit superflex=0 resolves to red_std');
  eq(p2Res.key_c1_sf, 'red_sf', 'C1: Redraft with superflex=1 resolves to red_sf');
  eq(p2Res.key_c1_op, 'red_sf', 'C1: Redraft with OP=1 resolves to red_sf');
  eq(p2Res.key_c1_dyn_1qb, 'dyn_1qb', 'C1: Dynasty with superflex=0 resolves to dyn_1qb');
  eq(p2Res.key_c1_dyn_sf, 'dyn_sf', 'C1: Dynasty with superflex=1 resolves to dyn_sf');
  eq(
    p2Res.key_c1_arr_sf,
    'red_sf',
    'C1: Native roster_positions array with SUPERFLEX resolves to red_sf',
  );
  eq(
    p2Res.key_c1_arr_std,
    'red_std',
    'C1: Native roster_positions array without superflex resolves to red_std',
  );
  eq(p2Res.dyn_taxi_dict_pos, true, 'C1: Taxi count > 0 in rosterSlots detects dynasty');
  eq(
    p2Res.dyn_taxi_dict_zero,
    false,
    'C1: Taxi count = 0 in rosterSlots does not falsely detect dynasty',
  );
  eq(p2Res.dyn_taxi_arr, true, 'C1: TAXI in native roster_positions detects dynasty');

  // C4 Assertions
  eq(
    p2Res.sl_score_custom,
    [20.0, 20.0, 20.0],
    'C4: Sleeper custom sack=10 with 2 sacks scores 20.0 (not provider standard 6.0)',
  );
  eq(
    p2Res.sl_score_unsupported,
    null,
    'C4: Sleeper unsupported custom DST rule abstains (returns null)',
  );
  eq(p2Res.sl_score_std, [6.0, 6.0, 6.0], 'C4: Sleeper standard DST uses provider standard total');
  eq(
    p2Res.sl_score_missing_comp,
    null,
    'C4: Sleeper custom DST with missing component stats abstains (returns null)',
  );
  eq(
    p2Res.espn_score_custom,
    [20.0, 20.0, 20.0],
    'C4: ESPN custom sack=10 with 2 sacks scores 20.0 (not provider standard 6.0)',
  );
  eq(
    p2Res.espn_score_unsupported,
    null,
    'C4: ESPN unsupported custom DST rule abstains (returns null)',
  );
  eq(p2Res.espn_score_std, [6.0, 6.0, 6.0], 'C4: ESPN standard DST uses provider standard total');
  eq(
    p2Res.espn_score_missing_comp,
    null,
    'C4: ESPN custom DST with missing component stats abstains (returns null)',
  );
  eq(
    p2Res.sl_score_missing_int,
    null,
    'C4 Regression: sack10+int3 with missing int returns null (abstains)',
  );
  eq(
    p2Res.sl_score_no_default_td,
    [20.0, 20.0, 20.0],
    'C4 Regression: sack10 with unconfigured def_td present scores 20.0 (no default TD bonus added)',
  );
  eq(
    p2Res.sl_score_partial_std,
    [2.0, 2.0, 2.0],
    'C4 Regression: partial standard-looking dict sack1 with sack2 scores 2.0, not pts_std 6.0',
  );
  eq(
    p2Res.sl_score_unsupported_weight,
    null,
    'C4 Regression: unsupported DST weight (pts_allow_0) returns null (abstains)',
  );
  eq(
    p2Res.sl_score_zero_dst,
    [0.0, 0.0, 0.0],
    'C4 Boundary: Sleeper explicit zero sack weight scores 0.0 (never provider standard 6.0)',
  );
  eq(
    p2Res.sl_score_empty_dst,
    null,
    'C4 Boundary: Sleeper custom dictionary with no representable DST rules abstains (never substitutes 6.0)',
  );
  eq(
    p2Res.espn_score_pos_override,
    [20.0, 20.0, 20.0],
    'C4 Regression: ESPN position 16 override takes precedence and scores 20.0',
  );
  eq(
    p2Res.espn_score_zero_dst,
    [0.0, 0.0, 0.0],
    'C4 Boundary: ESPN explicit zero sack stat scores 0.0 (never provider standard 6.0)',
  );
  eq(
    p2Res.espn_score_empty_dst,
    null,
    'C4 Boundary: ESPN custom scoringItems with no representable DST rules abstains (never substitutes 6.0)',
  );

  // R8 Assertions
  eq(
    p2Res.espn_score_td104_pos,
    null,
    'R8: ESPN statId 104 with positive weight abstains (returns null) for pick-six fixture',
  );
  eq(
    p2Res.espn_score_td104_zero_sack2,
    [20.0, 20.0, 20.0],
    'R8: ESPN statId 104 with zero weight ignored and custom sack 10 scores 20.0',
  );
  eq(
    p2Res.sl_score_sack10_sack2,
    [20.0, 20.0, 20.0],
    'R8: Sleeper custom sack 10 scores 20.0 for 2 sacks',
  );

  // R11 Assertions
  eq(
    p2Res.sl_score_four_sack_no_total,
    null,
    'R11: Sleeper standard DST with 4 sacks and no provider total returns null',
  );
  eq(
    p2Res.sl_score_explicit_zero_total,
    [0.0, 0.0, 0.0],
    'R11: Sleeper explicit pts_std 0.0 scores [0.0, 0.0, 0.0]',
  );
  eq(
    p2Res.sl_score_explicit_zero_no_fallthrough,
    [0.0, 0.0, 0.0],
    'R11: Sleeper explicit pts_std 0.0 does not fall through to pts_half_ppr',
  );
  eq(
    p2Res.sl_score_half_fallback,
    [7.5, 7.5, 7.5],
    'R11: Sleeper standard DST falls back to pts_half_ppr when pts_std absent',
  );
  eq(
    p2Res.sl_score_invalid_total,
    null,
    'R11: Sleeper standard DST with non-numeric total abstains',
  );
  eq(
    p2Res.espn_score_four_sack_no_total,
    null,
    'R11: ESPN standard DST with 4 sacks and no provider total returns null',
  );
  eq(
    p2Res.espn_score_explicit_zero_total,
    [0.0, 0.0, 0.0],
    'R11: ESPN explicit pts_std 0.0 scores [0.0, 0.0, 0.0]',
  );
  eq(
    p2Res.espn_score_explicit_zero_no_fallthrough,
    [0.0, 0.0, 0.0],
    'R11: ESPN explicit pts_std 0.0 does not fall through to pts_half_ppr',
  );
  eq(
    p2Res.espn_score_half_fallback,
    [7.5, 7.5, 7.5],
    'R11: ESPN standard DST falls back to pts_half_ppr when pts_std absent',
  );
  eq(
    p2Res.espn_score_invalid_total,
    null,
    'R11: ESPN standard DST with non-numeric total abstains',
  );

  // C5 Assertions
  eq(
    p2Res.sl_k_score_zero,
    [0.0, 0.0, 0.0],
    'C5: Sleeper explicit numeric zero kicking weights remain 0.0',
  );
  eq(
    p2Res.sl_k_score_60_zero,
    [16.0, 21.0, 21.0],
    'C5: Sleeper explicit fgm_60p=0 with fgm_50p=5 bounds range 16 to 21',
  );
  eq(
    p2Res.sl_k_score_default,
    [21.0, 21.0, 21.0],
    'C5: Sleeper absent kicking weights use standard defaults totaling 21',
  );
  eq(
    p2Res.espn_k_score_zero50,
    [16.0, 16.0, 16.0],
    'C5: ESPN explicit stat 80 weight 0.0 remains 0.0 totaling 16',
  );

  // C6 Assertions
  eq(p2Res.bye_has_bye_tm, true, 'C6: Actual stored opponent BYE row marks team as bye');
  eq(p2Res.bye_has_tbd_tm, false, 'C6: Stored opponent TBD/Unavailable row does not imply bye');
  eq(p2Res.bye_has_leg_tm, true, 'C6: Genuine schedule missing week marks team as bye');
  eq(p2Res.bye_has_cold_tm, false, 'C6: Cold empty schedule does not infer bye');

  // C7 Assertions
  eq(p2Res.c7_sync_ok, false, 'C7: Cold offline sync_nfl_schedules returns ok false');
  eq(p2Res.c7_sync_cached, false, 'C7: Cold offline sync_nfl_schedules returns cached false');
  eq(
    p2Res.c7_all_tbd,
    true,
    'C7: Cold offline sync writes 18 TBD/Unavailable weeks without invented data',
  );
  eq(
    p2Res.c7_dossier_next_matchup,
    null,
    'C7: Cold offline player dossier returns next_matchup null',
  );
  eq(
    p2Res.c7_dossier_all_tbd,
    true,
    'C7: Cold offline player dossier schedule is 18 TBD/Unavailable games',
  );
  // C8 Assertions
  eq(
    p2Res.locked_card_type,
    'LINEUP_HAZARD',
    'C8: Locked hazardous starter emits LINEUP_HAZARD warning',
  );
  eq(
    p2Res.locked_card_bench_player,
    null,
    'C8: Locked hazardous starter has no bench replacement player (no impossible swap)',
  );
  eq(p2Res.locked_card_is_locked, true, 'C8: Locked hazardous starter card records is_locked flag');
  eq(p2Res.unlocked_card_type, 'INJURY_SUB', 'C8: Unlocked hazardous starter offers INJURY_SUB');
  eq(
    p2Res.unlocked_card_bench_player,
    'Bench Hero RB',
    'C8: Unlocked starter consumes available bench hero not consumed by locked starter',
  );
} finally {
  cleanupP2Dir();
}
// ==============================================================================
// R2: Incomplete Historical Participation (Startup Retry & Last-Good Preservation)
// ==============================================================================
const { dir: r2Dir, cleanup: cleanupR2Dir } = createTempFixture('fantasy-r2-');
const R2_DB = join(r2Dir, 'r2.db');
try {
  const r2Script = `
import json
import os
import sys
from unittest.mock import patch

sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr

db = os.environ["R2_DB"]
mgr.init_db(db)

# 1. Controlled metadata loader setup
mgr._SLEEPER_PLAYERS_CACHE = {
    "101": {"full_name": "Travis Kelce", "position": "TE", "team": "KC"},
    "102": {"full_name": "Bench Active", "position": "WR", "team": "KC"},
    "103": {"full_name": "Linebacker Only", "position": "LB", "team": "BUF"},
}
mgr._SLEEPER_CACHE_ID = None
mgr.load_sleeper_players_cache()

# Seed complete historical Week 1 row with gp=1, 20.0 pts via real sync_nfl_weekly_stats
w1_seed_feed = {
    "101": {"gp": 1, "pts_ppr": 20.0}
}
class MockResp:
    def __init__(self, data):
        self.data = data
    def read(self):
        return json.dumps(self.data).encode("utf-8")
    def __enter__(self):
        return self
    def __exit__(self, *a):
        pass

with patch.object(mgr.urllib.request, "urlopen", return_value=MockResp(w1_seed_feed)):
    seed_res = mgr.sync_nfl_weekly_stats(season=2026, weeks=[1], db_path=db, current_week=2)

# 2. At current Week 2, historical Week 1 feed is partial (missing gp)
# Week 2 feed is complete
w1_partial_feed = {
    "101": {"pts_ppr": 20.0}
}
w2_complete_feed = {
    "101": {"gp": 1, "pts_ppr": 18.0}
}
schedules_success = {
    "ok": True, "cached": False, "fallback": False, "season": 2026,
    "authoritative_weeks": [1, 2], "unavailable_weeks": []
}

import urllib.parse
def mock_urlopen_partial(req, *args, **kwargs):
    url = req.full_url if hasattr(req, "full_url") else str(req)
    if "/stats/nfl/regular/2026/1" in url:
        return MockResp(w1_partial_feed)
    if "/stats/nfl/regular/2026/2" in url:
        return MockResp(w2_complete_feed)
    raise OSError(f"Unhandled url: {url}")

nfl_state_w2 = {"status": "ready", "season": "2026", "week": 2}

with (
    patch.object(mgr, "_fetch_nfl_state", return_value=nfl_state_w2),
    patch.object(mgr, "sync_nfl_schedules", return_value=schedules_success),
    patch.object(mgr.urllib.request, "urlopen", side_effect=mock_urlopen_partial),
):
    res_partial = mgr.refresh_nfl_data(season=2026, db_path=db, startup=True)

conn = mgr.get_db_connection(db)
w1_row = conn.execute("SELECT fantasy_pts_ppr FROM player_game_logs WHERE season=2026 AND week=1 AND player_id='101'").fetchone()
w1_fresh = conn.execute("SELECT updated_at FROM nfl_refresh_state WHERE season=2026 AND source='historical_week:1'").fetchone()
conn.close()

# 3. Corrected transport: Week 1 has repaired gp=1 and updated pts=25.0
w1_repaired_feed = {
    "101": {"gp": 1, "pts_ppr": 25.0}
}
def mock_urlopen_repaired(req, *args, **kwargs):
    url = req.full_url if hasattr(req, "full_url") else str(req)
    if "/stats/nfl/regular/2026/1" in url:
        return MockResp(w1_repaired_feed)
    if "/stats/nfl/regular/2026/2" in url:
        return MockResp(w2_complete_feed)
    raise OSError(f"Unhandled url: {url}")

with (
    patch.object(mgr, "_fetch_nfl_state", return_value=nfl_state_w2),
    patch.object(mgr, "sync_nfl_schedules", return_value=schedules_success),
    patch.object(mgr.urllib.request, "urlopen", side_effect=mock_urlopen_repaired),
):
    res_repaired = mgr.refresh_nfl_data(season=2026, db_path=db, startup=True)

conn = mgr.get_db_connection(db)
w1_repaired_row = conn.execute("SELECT fantasy_pts_ppr FROM player_game_logs WHERE season=2026 AND week=1 AND player_id='101'").fetchone()
w1_fresh_repaired = conn.execute("SELECT updated_at FROM nfl_refresh_state WHERE season=2026 AND source='historical_week:1'").fetchone()
conn.close()

# 4. Mixed resolved and unresolved positive participants:
w1_mixed_unresolved_pos = {
    "101": {"gp": 1, "pts_ppr": 25.0},
    "99999": {"gp": 1, "pts_ppr": 10.0}
}
def mock_urlopen_mixed(req, *args, **kwargs):
    return MockResp(w1_mixed_unresolved_pos)

with patch.object(mgr.urllib.request, "urlopen", side_effect=mock_urlopen_mixed):
    res_mixed = mgr.sync_nfl_weekly_stats(season=2026, weeks=[1], db_path=db, current_week=2)

# Unknown explicit nonparticipant (gp=0) is safely ignored:
w1_mixed_unknown_zero = {
    "101": {"gp": 1, "pts_ppr": 25.0},
    "99999": {"gp": 0}
}
def mock_urlopen_zero_unknown(req, *args, **kwargs):
    return MockResp(w1_mixed_unknown_zero)

with patch.object(mgr.urllib.request, "urlopen", side_effect=mock_urlopen_zero_unknown):
    res_unknown_zero = mgr.sync_nfl_weekly_stats(season=2026, weeks=[1], db_path=db, current_week=2)

# 5. Realistic Sleeper historical week containing dressed non-playing players (gms_active without gp),
# IDP-only stats without gp, and TEAM_<ABBR> aggregate rows must succeed cleanly:
w1_realistic_feed = {
    "101": {"gp": 1.0, "pts_ppr": 22.5, "pts_half_ppr": 19.0, "pts_std": 15.5},
    "102": {"gms_active": 1.0, "pos_rank_ppr": 999, "pos_rank_half_ppr": 999, "pos_rank_std": 999},
    "103": {"idp_tkl": 4.0, "pts_idp": 4.0, "tm_off_snp": 62.0},
    "TEAM_BUF": {"gp": 1.0, "pts_ppr": 126.74},
}
with patch.object(mgr.urllib.request, "urlopen", return_value=MockResp(w1_realistic_feed)):
    res_realistic = mgr.sync_nfl_weekly_stats(season=2026, weeks=[1], db_path=db, current_week=15)

conn = mgr.get_db_connection(db)
realistic_rows = conn.execute(
    "SELECT player_id, fantasy_pts_ppr FROM player_game_logs WHERE season=2026 AND week=1 ORDER BY player_id"
).fetchall()
conn.close()

print(json.dumps({
    "seed_ok": seed_res.get("ok"),
    "partial_ok": res_partial.get("ok"),
    "partial_failed_weeks": res_partial.get("failed_weeks"),
    "partial_refreshed_weeks": res_partial.get("refreshed_weeks"),
    "w1_row_pts_after_partial": w1_row["fantasy_pts_ppr"] if w1_row else None,
    "w1_has_fresh_marker_after_partial": w1_fresh is not None,
    "repaired_ok": res_repaired.get("ok"),
    "repaired_refreshed_weeks": res_repaired.get("refreshed_weeks"),
    "w1_row_pts_after_repair": w1_repaired_row["fantasy_pts_ppr"] if w1_repaired_row else None,
    "w1_has_fresh_marker_after_repair": w1_fresh_repaired is not None,
    "mixed_unresolved_ok": res_mixed.get("ok"),
    "mixed_unresolved_failed": res_mixed.get("failed_weeks"),
    "unknown_zero_ok": res_unknown_zero.get("ok"),
    "unknown_zero_refreshed": res_unknown_zero.get("refreshed_weeks"),
    "realistic_ok": res_realistic.get("ok"),
    "realistic_refreshed": res_realistic.get("refreshed_weeks"),
    "realistic_failed": res_realistic.get("failed_weeks"),
    "realistic_rows": [(r["player_id"], r["fantasy_pts_ppr"]) for r in realistic_rows],
}))
`;
  const r2Res = runPythonJson(r2Script, { env: { R2_DB } });
  eq(r2Res.seed_ok, true, 'R2: Seed historical week 1 completes via sync_nfl_weekly_stats');
  eq(
    r2Res.partial_ok,
    false,
    'R2: Partial historical week 1 with missing gp reports overall ok false',
  );
  eq(r2Res.partial_failed_weeks, [1], 'R2: Partial historical week 1 is listed in failed_weeks');
  eq(r2Res.partial_refreshed_weeks, [2], 'R2: Only valid week 2 is listed in refreshed_weeks');
  eq(
    r2Res.w1_row_pts_after_partial,
    20.0,
    'R2: Last-good week 1 row preserved despite partial feed',
  );
  eq(
    r2Res.w1_has_fresh_marker_after_partial,
    false,
    'R2: Partial historical week does not earn 7-day freshness marker in nfl_refresh_state',
  );
  eq(r2Res.repaired_ok, true, 'R2: Next startup with repaired feed completes successfully');
  eq(r2Res.repaired_refreshed_weeks, [1, 2], 'R2: Repaired fetch includes and refreshes week 1');
  eq(r2Res.w1_row_pts_after_repair, 25.0, 'R2: Repaired week 1 persists updated values');
  eq(
    r2Res.w1_has_fresh_marker_after_repair,
    true,
    'R2: Fully repaired historical week earns 7-day freshness marker in nfl_refresh_state',
  );
  eq(
    r2Res.mixed_unresolved_ok,
    false,
    'R2: Historical week with unresolved positive participant rejected as incomplete',
  );
  eq(
    r2Res.mixed_unresolved_failed,
    [1],
    'R2: Incomplete week with unresolved positive participant is failed',
  );
  eq(r2Res.unknown_zero_ok, true, 'R2: Unknown explicit nonparticipant (gp=0) is safely ignored');
  eq(
    r2Res.unknown_zero_refreshed,
    [1],
    'R2: Historical week with only unknown nonparticipants completes successfully',
  );
  eq(
    r2Res.realistic_ok,
    true,
    'Realistic Sleeper historical week with gms_active/IDP-only missing-gp rows and TEAM_* aggregates succeeds',
  );
  eq(r2Res.realistic_refreshed, [1], 'Realistic historical week is marked refreshed');
  eq(r2Res.realistic_failed, [], 'Realistic historical week has no failed weeks');
  eq(
    r2Res.realistic_rows,
    [['101', 22.5]],
    'Only confirmed gp>0 player row is persisted from realistic historical week',
  );
} finally {
  cleanupR2Dir();
}

// ==============================================================================
// R7: Schedule Dependency Recovery & Matchup Rejoin
// ==============================================================================
const { dir: r7Dir, cleanup: cleanupR7Dir } = createTempFixture('fantasy-r7-');
const R7_DB = join(r7Dir, 'r7.db');
try {
  const r7Script = `
import json
import os
import sys
import urllib.parse
from unittest.mock import patch

sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr
from scripts import espn_client as ec

db = os.environ["R7_DB"]
mgr.init_db(db)

# Controlled metadata setup
mgr._SLEEPER_PLAYERS_CACHE = {
    "101": {"full_name": "Patrick Mahomes", "position": "QB", "team": "KC"}
}
mgr._SLEEPER_CACHE_ID = None
mgr.load_sleeper_players_cache()

weekly_stats_w1 = {"101": {"gp": 1, "pts_ppr": 28.0, "off_snp": 65.0, "tm_off_snp": 65.0}}
weekly_stats_w2 = {"101": {"gp": 1, "pts_ppr": 22.0, "off_snp": 60.0, "tm_off_snp": 60.0}}

class MockResp:
    def __init__(self, data):
        self.data = data
    def read(self):
        return json.dumps(self.data).encode("utf-8")
    def __enter__(self):
        return self
    def __exit__(self, *a):
        pass

def mock_urlopen_cold(req, *args, **kwargs):
    url = req.full_url if hasattr(req, "full_url") else str(req)
    if "/stats/nfl/regular/2026/1" in url:
        return MockResp(weekly_stats_w1)
    if "/stats/nfl/regular/2026/2" in url:
        return MockResp(weekly_stats_w2)
    raise OSError(f"Unhandled url: {url}")

def offline_scoreboard(*args, **kwargs):
    raise OSError("ESPN scoreboard service unavailable")

nfl_state_w2 = {"status": "ready", "season": "2026", "week": 2}

# 1. Cold startup: scoreboards unavailable, weekly stats valid
with (
    patch.object(mgr, "_fetch_nfl_state", return_value=nfl_state_w2),
    patch.object(ec, "fetch_espn_json", side_effect=offline_scoreboard),
    patch.object(mgr.urllib.request, "urlopen", side_effect=mock_urlopen_cold),
):
    first_res = mgr.refresh_nfl_data(season=2026, db_path=db, startup=True)

conn = mgr.get_db_connection(db)
row_w1_initial = conn.execute("SELECT opp, home_away, game_result, updated_at FROM player_game_logs WHERE season=2026 AND week=1 AND player_id='101'").fetchone()
initial_w1_opp = row_w1_initial["opp"]
initial_w1_updated_at = row_w1_initial["updated_at"]

bal_def_initial = conn.execute("SELECT rank, points_allowed_avg FROM defensive_rankings WHERE season=2026 AND team='BAL' AND pos='QB'").fetchone()
conn.close()

def make_event(h_team, a_team, h_score, a_score, is_final=True):
    return {
        "date": "2026-09-10T20:20Z",
        "competitions": [{
            "competitors": [
                {"homeAway": "home", "winner": h_score > a_score, "score": str(h_score), "team": {"abbreviation": h_team}},
                {"homeAway": "away", "winner": a_score > h_score, "score": str(a_score), "team": {"abbreviation": a_team}},
            ],
            "venue": {"fullName": "Arrowhead Stadium", "surface": "Grass"},
            "broadcasts": [{"names": ["NBC"]}],
            "odds": [{"details": "KC -3.0", "overUnder": 46.5}],
            "status": {"type": {"completed": is_final, "detail": "Final"}}
        }],
        "status": {"type": {"completed": is_final, "detail": "Final"}}
    }

w1_events = [make_event("KC", "BAL", 27, 20)]
w2_events = [make_event("KC", "CIN", 26, 25)]

def recovered_scoreboard(url, *args, **kwargs):
    qs = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
    w_num = int(qs.get("week", ["0"])[0])
    if w_num == 1:
        return {"events": w1_events}
    if w_num == 2:
        return {"events": w2_events}
    return {"events": []}

# 2. Second startup: scoreboards recovered.
# W1 is fresh in nfl_refresh_state, so startup only requests weekly [2].
# sync_nfl_schedules locally rejoins W1 and W2 in player_game_logs.
with (
    patch.object(mgr, "_fetch_nfl_state", return_value=nfl_state_w2),
    patch.object(ec, "fetch_espn_json", side_effect=recovered_scoreboard),
    patch.object(mgr.urllib.request, "urlopen", side_effect=mock_urlopen_cold),
):
    second_res = mgr.refresh_nfl_data(season=2026, db_path=db, startup=True)

conn = mgr.get_db_connection(db)
row_w1_rejoined = conn.execute("SELECT opp, home_away, game_result, updated_at, fantasy_pts_ppr FROM player_game_logs WHERE season=2026 AND week=1 AND player_id='101'").fetchone()
row_w2_rejoined = conn.execute("SELECT opp, home_away, game_result FROM player_game_logs WHERE season=2026 AND week=2 AND player_id='101'").fetchone()
bal_def_rejoined = conn.execute("SELECT rank, points_allowed_avg FROM defensive_rankings WHERE season=2026 AND team='BAL' AND pos='QB'").fetchone()

# Dossier inspection using real player_name and real signature (no season arg)
dossier_res = mgr.get_player_details("Patrick Mahomes", db_path=db)
conn.close()

# 3. Partial scoreboard omission test:
# Week 1 returns events, but Week 2 is unavailable / omitted.
# Authoritative rejoin of Week 1 MUST NOT erase previously joined Week 2 (KC vs CIN).
def partial_omitted_scoreboard(url, *args, **kwargs):
    qs = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
    w_num = int(qs.get("week", ["0"])[0])
    if w_num == 1:
        return {"events": w1_events}
    return {"events": []}

with patch.object(ec, "fetch_espn_json", side_effect=partial_omitted_scoreboard):
    omitted_res = mgr.sync_nfl_schedules(season=2026, db_path=db)

conn = mgr.get_db_connection(db)
row_w2_after_omission = conn.execute("SELECT opp, home_away, game_result FROM player_game_logs WHERE season=2026 AND week=2 AND player_id='101'").fetchone()
conn.close()

print(json.dumps({
    "initial_w1_opp": initial_w1_opp,
    "initial_bal_def_avg": bal_def_initial["points_allowed_avg"] if bal_def_initial else None,
    "second_requested_weeks": second_res.get("requested_weeks"),
    "rejoined_w1_opp": row_w1_rejoined["opp"] if row_w1_rejoined else None,
    "rejoined_w1_home_away": row_w1_rejoined["home_away"] if row_w1_rejoined else None,
    "rejoined_w1_result": row_w1_rejoined["game_result"] if row_w1_rejoined else None,
    "rejoined_w1_pts": row_w1_rejoined["fantasy_pts_ppr"] if row_w1_rejoined else None,
    "freshness_timestamp_preserved": row_w1_rejoined["updated_at"] == initial_w1_updated_at if row_w1_rejoined else False,
    "bal_def_recalculated": bal_def_rejoined["points_allowed_avg"] if bal_def_rejoined else None,
    "dossier_w1_opp": next((g["opp"] for g in dossier_res.get("game_logs", []) if g["week"] == 1), None),
    "dossier_w1_result": next((g["game_result"] for g in dossier_res.get("game_logs", []) if g["week"] == 1), None),
    "rejoined_w2_opp_before_omission": row_w2_rejoined["opp"] if row_w2_rejoined else None,
    "w2_opp_after_omission": row_w2_after_omission["opp"] if row_w2_after_omission else None,
    "w2_result_after_omission": row_w2_after_omission["game_result"] if row_w2_after_omission else None,
}))
`;
  const r7Res = runPythonJson(r7Script, { env: { R7_DB } });
  eq(
    r7Res.initial_w1_opp,
    'TBD',
    'R7: Initial cold run with unavailable scoreboard stores TBD opponent',
  );
  eq(
    r7Res.initial_bal_def_avg,
    20.0,
    'R7: Initial defensive rankings have default 20.0 avg when games are TBD',
  );
  eq(
    r7Res.second_requested_weeks,
    [2],
    'R7: Warm second startup requests only week 2 (retains bounded weekly cadence)',
  );
  eq(
    r7Res.rejoined_w1_opp,
    'BAL',
    'R7: Authoritative scoreboard sync rejoins week 1 opponent BAL in player_game_logs',
  );
  eq(r7Res.rejoined_w1_home_away, 'home', 'R7: Rejoined week 1 records home venue');
  eq(r7Res.rejoined_w1_result, 'W 27-20', 'R7: Rejoined week 1 records game result W 27-20');
  eq(r7Res.rejoined_w1_pts, 28.0, 'R7: Local rejoin preserves fantasy points intact');
  eq(
    r7Res.freshness_timestamp_preserved,
    true,
    'R7: Local rejoin preserves stats freshness timestamp updated_at without refetching W1',
  );
  eq(
    r7Res.bal_def_recalculated,
    28.0,
    'R7: Defensive rankings recalculated using rejoined opponent stats (28.0 avg against BAL)',
  );
  eq(
    r7Res.dossier_w1_opp,
    'BAL',
    'R7: Player details dossier returns repaired opponent BAL for week 1',
  );
  eq(
    r7Res.dossier_w1_result,
    'W 27-20',
    'R7: Player details dossier returns repaired result W 27-20',
  );
  eq(r7Res.rejoined_w2_opp_before_omission, 'CIN', 'R7: Week 2 joined opponent is CIN');
  eq(
    r7Res.w2_opp_after_omission,
    'CIN',
    'R7: Partial scoreboard omission preserves previously joined week 2 opponent CIN',
  );
  eq(
    r7Res.w2_result_after_omission,
    'W 26-25',
    'R7: Partial scoreboard omission preserves previously joined week 2 result',
  );
} finally {
  cleanupR7Dir();
}

// ------------------------------------------------------------------------------
// D1-D3: Defense Projection Scoring Equivalence, Components, and Team View Diagnostics
// ------------------------------------------------------------------------------
const defFixture = createTempFixture('in-season-defense-d1-d3-');
try {
  const defScript = `
import json, os, sys, math, datetime, types, urllib.request
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr

class FixedDateTime(datetime.datetime):
    @classmethod
    def now(cls, tz=None):
        value = cls(2026, 9, 24, 12, tzinfo=datetime.timezone.utc)
        return value.astimezone(tz) if tz else value.replace(tzinfo=None)

mgr.datetime = types.SimpleNamespace(
    datetime=FixedDateTime,
    date=datetime.date,
    timezone=datetime.timezone,
    timedelta=datetime.timedelta,
)

db = os.environ["DEF_DB"]
mgr.init_db(db)
mgr.PLAYERS_JSON = os.path.join(os.path.dirname(db), "players-data.json")
with open(mgr.PLAYERS_JSON, "w", encoding="utf-8") as handle:
    json.dump({"players": [], "depthCharts": {}}, handle)
mgr.invalidate_player_dataset()
mgr.DATA_DIR = os.path.dirname(db)
with open(os.path.join(mgr.DATA_DIR, "sleeper_players_cache.json"), "w", encoding="utf-8") as handle:
    json.dump({
        "mahomes": {"full_name": "Patrick Mahomes", "position": "QB", "team": "KC"},
        "minshew": {"full_name": "Gardner Minshew", "position": "QB", "team": "LV"},
    }, handle)
mgr.load_sleeper_players_cache()

# 1. Full explicit Sleeper standard dict with offense and extra zero rules
std_full_settings = {
    "sack": 1.0, "int": 2.0, "fum_rec": 2.0, "def_td": 6.0, "def_st_td": 6.0,
    "safe": 2.0, "blk_kick": 2.0,
    "pts_allow_0": 10.0, "pts_allow_1_6": 7.0, "pts_allow_7_13": 4.0,
    "pts_allow_14_20": 1.0, "pts_allow_28_34": -1.0, "pts_allow_35p": -4.0,
    "pts_allow_21_27": 0.0,
    "pass_yd": 0.04, "rush_yd": 0.1, "rec": 1.0,
    "ff": 0.0,
}
sl_lg_std_full = {"platform": "sleeper", "settings": {"scoring_settings": std_full_settings}}

# 36: Full explicit standard dict + only pts_std 7.5 yields (7.5, 7.5, 7.5)
d1_std_full_score = mgr.score_weekly_projection({"pts_std": 7.5}, sl_lg_std_full, "DST")
d1_std_full_zero = mgr.score_weekly_projection({"pts_std": 0.0}, sl_lg_std_full, "DST")

# Numeric string weights in settings
std_str_settings = dict(std_full_settings)
std_str_settings["sack"] = "1"
std_str_settings["pts_allow_0"] = "10.0"
sl_lg_str = {"platform": "sleeper", "settings": {"scoring_settings": std_str_settings}}
d1_std_str_score = mgr.score_weekly_projection({"pts_std": 7.5}, sl_lg_str, "DST")

# Nonfinite / bool total abstains
d1_std_nan_total = mgr.score_weekly_projection({"pts_std": "nan_val"}, sl_lg_std_full, "DST")
d1_std_bool_total = mgr.score_weekly_projection({"pts_std": True}, sl_lg_std_full, "DST")

# 37: Changing / removing required standard weight, adding nonzero yardage or subtype cannot borrow pts_std
sl_lg_changed_sack = {"platform": "sleeper", "settings": {"scoring_settings": {**std_full_settings, "sack": 2.0}}}
d1_changed_sack = mgr.score_weekly_projection({"pts_std": 7.5}, sl_lg_changed_sack, "DST")

sl_lg_removed_st_td = {"platform": "sleeper", "settings": {"scoring_settings": {k: v for k, v in std_full_settings.items() if k != "def_st_td"}}}
d1_removed_st_td = mgr.score_weekly_projection({"pts_std": 7.5}, sl_lg_removed_st_td, "DST")

sl_lg_zero_safe = {"platform": "sleeper", "settings": {"scoring_settings": {**std_full_settings, "safe": 0.0}}}
d1_zero_safe = mgr.score_weekly_projection({"pts_std": 7.5}, sl_lg_zero_safe, "DST")

sl_lg_added_yds = {"platform": "sleeper", "settings": {"scoring_settings": {**std_full_settings, "yds_allow_0_100": 5.0}}}
d1_added_yds = mgr.score_weekly_projection({"pts_std": 7.5}, sl_lg_added_yds, "DST")

sl_lg_added_subtype = {"platform": "sleeper", "settings": {"scoring_settings": {**std_full_settings, "def_st_ff": 1.0}}}
d1_added_subtype = mgr.score_weekly_projection({"pts_std": 7.5}, sl_lg_added_subtype, "DST")

sl_lg_nonzero_21_27 = {"platform": "sleeper", "settings": {"scoring_settings": {**std_full_settings, "pts_allow_21_27": 1.0}}}
d1_nonzero_21_27 = mgr.score_weekly_projection({"pts_std": 7.5}, sl_lg_nonzero_21_27, "DST")

# Missing standard total and incomplete components abstain
d1_missing_total_incomplete = mgr.score_weekly_projection({"sack": 2.0}, sl_lg_std_full, "DST")

# Missing standard total with all 13 components valid -> exact component calculation
stats_all_13 = {
    "sack": 2.0, "int": 1.0, "fum_rec": 1.0, "def_td": 1.0, "def_st_td": 0.0,
    "safe": 0.0, "blk_kick": 1.0, "pts_allow_0": 0.0, "pts_allow_1_6": 0.0,
    "pts_allow_7_13": 0.0, "pts_allow_14_20": 1.0, "pts_allow_28_34": 0.0, "pts_allow_35p": 0.0
}
d1_missing_total_all_comp = mgr.score_weekly_projection(stats_all_13, sl_lg_std_full, "DST")

# 38: Custom ff 2 projected 1.5 + def_st_td 6 projected 0.25 -> 4.5
sl_lg_custom_ff_st = {"platform": "sleeper", "settings": {"scoring_settings": {"ff": 2.0, "def_st_td": 6.0}}}
d2_ff_st_score = mgr.score_weekly_projection({"ff": 1.5, "def_st_td": 0.25}, sl_lg_custom_ff_st, "DST")
d2_ff_st_missing = mgr.score_weekly_projection({"ff": 1.5}, sl_lg_custom_ff_st, "DST")
d2_ff_st_malformed = mgr.score_weekly_projection({"ff": 1.5, "def_st_td": "bad"}, sl_lg_custom_ff_st, "DST")
d2_ff_st_bool = mgr.score_weekly_projection({"ff": True, "def_st_td": 0.25}, sl_lg_custom_ff_st, "DST")

# 39: Explicit band probability pts_allow_0=.2 at weight 10 -> 2
sl_lg_band_10 = {"platform": "sleeper", "settings": {"scoring_settings": {"pts_allow_0": 10.0}}}
d2_band_score = mgr.score_weekly_projection({"pts_allow_0": 0.2}, sl_lg_band_10, "DST")
d2_band_mean_missing = mgr.score_weekly_projection({"pts_allow": 0.0}, sl_lg_band_10, "DST")
d2_band_out_high = mgr.score_weekly_projection({"pts_allow_0": 1.2}, sl_lg_band_10, "DST")
d2_band_out_low = mgr.score_weekly_projection({"pts_allow_0": -0.1}, sl_lg_band_10, "DST")
d2_band_inf = mgr.score_weekly_projection({"pts_allow_0": float("inf")}, sl_lg_band_10, "DST")
d2_band_bool = mgr.score_weekly_projection({"pts_allow_0": True}, sl_lg_band_10, "DST")

# 40: ESPN 103/104 use respective subtype, not def_td
espn_lg_103 = {"platform": "espn", "settings": {"scoring_settings": {"scoringItems": [{"statId": 103, "points": 6.0}]}}}
d2_espn_103_ok = mgr.score_weekly_projection({"def_int_td": 0.5}, espn_lg_103, "DST")
d2_espn_103_wrong_td = mgr.score_weekly_projection({"def_td": 1.0}, espn_lg_103, "DST")

espn_lg_104 = {"platform": "espn", "settings": {"scoring_settings": {"scoringItems": [{"statId": 104, "points": 6.0}]}}}
d2_espn_104_ok = mgr.score_weekly_projection({"def_fum_td": 0.3}, espn_lg_104, "DST")
d2_espn_104_wrong_td = mgr.score_weekly_projection({"def_td": 1.0}, espn_lg_104, "DST")

# ESPN 106 forced fumbles
espn_lg_106 = {"platform": "espn", "settings": {"scoring_settings": {"scoringItems": [{"statId": 106, "points": 2.0}]}}}
d2_espn_106_ok = mgr.score_weekly_projection({"ff": 1.5}, espn_lg_106, "DST")

# ESPN 120 (pts_allow) & 127 (yds_allow) linear scoring
espn_lg_linear = {
    "platform": "espn",
    "settings": {
        "scoring_settings": {
            "scoringItems": [
                {"statId": 120, "points": -1.0},
                {"statId": 127, "points": -0.02},
            ]
        }
    }
}
d2_espn_linear = mgr.score_weekly_projection({"pts_allow": 14.0, "yds_allow": 350.0}, espn_lg_linear, "DST")

# Incompatible ESPN bands and aggregates reject
espn_lg_band_121 = {"platform": "espn", "settings": {"scoring_settings": {"scoringItems": [{"statId": 121, "points": 5.0}]}}}
d2_espn_band_121 = mgr.score_weekly_projection({"sack": 2.0}, espn_lg_band_121, "DST")

espn_lg_agg_94 = {"platform": "espn", "settings": {"scoring_settings": {"scoringItems": [{"statId": 94, "points": 6.0}]}}}
d2_espn_agg_94 = mgr.score_weekly_projection({"sack": 2.0}, espn_lg_agg_94, "DST")

# Additive duplicate entries in ESPN
espn_lg_additive = {
    "platform": "espn",
    "settings": {
        "scoring_settings": {
            "scoringItems": [
                {"statId": 99, "points": 2.0},
                {"statId": 99, "points": 3.0},
            ]
        }
    }
}
d2_espn_additive = mgr.score_weekly_projection({"sack": 2.0}, espn_lg_additive, "DST")

# Nonzero pos 16 override on offense item honored -> unsupported rule abstention
espn_lg_ov_offense = {
    "platform": "espn",
    "settings": {
        "scoring_settings": {
            "scoringItems": [
                {"statId": 24, "points": 0.1, "pointsOverrides": {"16": 5.0}},
            ]
        }
    }
}
d2_espn_ov_offense = mgr.score_weekly_projection({"rush_yd": 50.0, "sack": 2.0}, espn_lg_ov_offense, "DST")

# ESPN custom dictionary never borrows Sleeper total
espn_lg_custom_total = {"platform": "espn", "settings": {"scoring_settings": {"scoringItems": [{"statId": 99, "points": 10.0}]}}}
d2_espn_no_total_borrow = mgr.score_weekly_projection({"pts_std": 6.0}, espn_lg_custom_total, "DST")

# ESPN zero-only requiring supported configured rule
espn_lg_zero_supported = {"platform": "espn", "settings": {"scoring_settings": {"scoringItems": [{"statId": 99, "points": 0.0}]}}}
d2_espn_zero_supported = mgr.score_weekly_projection({"sack": 2.0}, espn_lg_zero_supported, "DST")

espn_lg_zero_unsupported_only = {"platform": "espn", "settings": {"scoring_settings": {"scoringItems": [{"statId": 121, "points": 0.0}]}}}
d2_espn_zero_unsupp_score, d2_espn_zero_unsupp_issue = mgr._score_dst_projection({"sack": 2.0}, espn_lg_zero_unsupported_only)

# D3 Direct diagnostic helper checks
_, d3_issue_unsupported = mgr._score_dst_projection({"sack": 2.0}, {"platform": "sleeper", "settings": {"scoring_settings": {"unsupported_stat": 5.0}}})
_, d3_issue_missing_stat = mgr._score_dst_projection({"sack": 2.0}, sl_lg_custom_ff_st)
_, d3_issue_invalid_val = mgr._score_dst_projection({"pts_allow_0": 1.5}, sl_lg_band_10)
_, d3_issue_invalid_weight = mgr._score_dst_projection({"sack": 2.0}, {"platform": "sleeper", "settings": {"scoring_settings": {"sack": "invalid"}}})
_, d3_issue_missing_total = mgr._score_dst_projection({"sack": 2.0}, {"platform": "sleeper", "settings": {"scoring": "standard"}})
_, d3_issue_espn_104 = mgr._score_dst_projection({"def_td": 1.0}, espn_lg_104)
_, d3_issue_std_missing_comp = mgr._score_dst_projection({"sack": 2.0}, sl_lg_std_full)

# 41: Real temporary SQLite Team View test with controlled actual transport
class DummyResp:
    def __init__(self, data):
        payload = json.loads(data)
        if isinstance(payload, list):
            payload = [
                {**row, "season": "2026", "week": 3, "season_type": "regular"}
                for row in payload
            ]
        self.data = json.dumps(payload)
    def read(self):
        return self.data.encode("utf-8")
    def __enter__(self):
        return self
    def __exit__(self, *args):
        pass

orig_urlopen = mgr.urllib.request.urlopen

starters_swap = [
    {"id": "sf_dst", "name": "San Francisco 49ers", "pos": "DST", "team": "SF", "slot": "DST", "score": 50.0},
    {"id": "mahomes", "name": "Patrick Mahomes", "pos": "QB", "team": "KC", "slot": "QB", "score": 90.0},
]
bench_swap = [
    {"id": "bal_dst", "name": "Baltimore Ravens", "pos": "DST", "team": "BAL", "slot": "DST", "score": 60.0},
    {"id": "minshew", "name": "Gardner Minshew", "pos": "QB", "team": "LV", "slot": "QB", "score": 40.0},
]

# Scenario A: Controlled ready transport with DST swap
mgr.save_league("lg_tv_swap", "sleeper", "TV Swap League", season="2026", settings={"scoring_settings": {"sack": 10.0, "pass_yd": 0.04, "pass_td": 4.0, "rush_yd": 0.1, "rush_td": 6.0}}, my_team_id="1", db_path=db)
mgr.save_roster_snapshots("lg_tv_swap", [{
    "team_id": "1", "owner_name": "Owner1", "team_name": "Team 1",
    "starters": starters_swap, "bench": bench_swap, "taxi": [], "ir": [], "points": 0.0, "wins": 0, "losses": 0
}], snapshot_date="2026-09-24", db_path=db)

def mock_urlopen_scenario_a(req, timeout=10):
    url = req.full_url if hasattr(req, "full_url") else str(req)
    if "state/nfl" in url:
        return DummyResp(json.dumps({"season": "2026", "week": 3, "season_type": "regular"}))
    return DummyResp(json.dumps([
        {"player_id": "SF", "stats": {"sack": 1.0}},
        {"player_id": "BAL", "stats": {"sack": 3.0}},
        {"player_id": "mahomes", "stats": {"pass_yd": 300.0, "pass_td": 2.0, "pass_int": 0.0, "rush_yd": 20.0, "rush_td": 0.0}},
        {"player_id": "minshew", "stats": {"pass_yd": 200.0, "pass_td": 1.0, "pass_int": 1.0, "rush_yd": 10.0, "rush_td": 0.0}},
    ]))

mgr.urllib.request.urlopen = mock_urlopen_scenario_a
mgr.clear_projection_cache()
tv_swap_view = mgr.get_team_view_data("lg_tv_swap", team_id="1", db_path=db, snapshot_date="2026-09-24")
tv_swap_cards = tv_swap_view.get("start_sit_advice", [])
dst_swap_card = next((c for c in tv_swap_cards if c.get("starter_player") == "San Francisco 49ers"), None)
tv_swap_rec_ctx = tv_swap_view.get("recommendation_context", {})

# Scenario B: ESPN fixture with supported offense scoring + known unsupported defensive statId 121
espn_tv_settings = {
    "scoring": "ppr",
    "rosterSlots": {"qb": 1, "dst": 1},
    "scoring_settings": {
        "scoringItems": [
            {"statId": 3, "points": 0.04, "pointsOverrides": {}},   # pass_yd
            {"statId": 4, "points": 4.0, "pointsOverrides": {}},    # pass_td
            {"statId": 24, "points": 0.1, "pointsOverrides": {}},   # rush_yd
            {"statId": 25, "points": 6.0, "pointsOverrides": {}},   # rush_td
            {"statId": 121, "points": 5.0, "pointsOverrides": {}},  # Unsupported ESPN band 121
        ]
    }
}
mgr.save_league("lg_tv_unsupp_espn", "espn", "ESPN TV Unsupp", season="2026", settings=espn_tv_settings, my_team_id="1", db_path=db)
mgr.save_roster_snapshots("lg_tv_unsupp_espn", [{
    "team_id": "1", "owner_name": "Owner1", "team_name": "Team 1",
    "starters": starters_swap, "bench": bench_swap, "taxi": [], "ir": [], "points": 0.0, "wins": 0, "losses": 0
}], snapshot_date="2026-09-24", db_path=db)

def mock_urlopen_scenario_b(req, timeout=10):
    url = req.full_url if hasattr(req, "full_url") else str(req)
    if "state/nfl" in url:
        return DummyResp(json.dumps({"season": "2026", "week": 3, "season_type": "regular"}))
    return DummyResp(json.dumps([
        {"player_id": "SF", "stats": {"sack": 2.0}},
        {"player_id": "BAL", "stats": {"sack": 3.0}},
        {"player_id": "mahomes", "stats": {"pass_yd": 300.0, "pass_td": 2.0, "pass_int": 0.0, "rush_yd": 20.0, "rush_td": 0.0}},
        {"player_id": "minshew", "stats": {"pass_yd": 400.0, "pass_td": 3.0, "pass_int": 0.0, "rush_yd": 30.0, "rush_td": 0.0}},
    ]))

mgr.urllib.request.urlopen = mock_urlopen_scenario_b
mgr.clear_projection_cache()
tv_unsupp_view = mgr.get_team_view_data("lg_tv_unsupp_espn", team_id="1", db_path=db, snapshot_date="2026-09-24")
tv_unsupp_rec_ctx = tv_unsupp_view.get("recommendation_context", {})
qb_swap = next(card for card in tv_unsupp_view["start_sit_advice"] if card.get("starter_player") == "Patrick Mahomes")
mahomes_bounds = qb_swap["starter_points"]

# Scenario C: Projection source outage -> no false unsupported rules
def mock_urlopen_outage(req, timeout=10):
    raise OSError("Simulated Sleeper API outage")

mgr.urllib.request.urlopen = mock_urlopen_outage
mgr.clear_projection_cache()
tv_outage_view = mgr.get_team_view_data("lg_tv_unsupp_espn", team_id="1", db_path=db, snapshot_date="2026-09-24")
tv_outage_rec_ctx = tv_outage_view.get("recommendation_context", {})

# Scenario D: Absent defense player projection in ready context
def mock_urlopen_absent(req, timeout=10):
    url = req.full_url if hasattr(req, "full_url") else str(req)
    if "state/nfl" in url:
        return DummyResp(json.dumps({"season": "2026", "week": 3, "season_type": "regular"}))
    return DummyResp(json.dumps([
        {"player_id": "mahomes", "stats": {"pass_yd": 300.0, "pass_td": 2.0, "pass_int": 0.0, "rush_yd": 20.0, "rush_td": 0.0}},
    ]))

mgr.urllib.request.urlopen = mock_urlopen_absent
mgr.clear_projection_cache()
tv_absent_view = mgr.get_team_view_data("lg_tv_unsupp_espn", team_id="1", db_path=db, snapshot_date="2026-09-24")
tv_absent_rec_ctx = tv_absent_view.get("recommendation_context", {})

mgr.urllib.request.urlopen = orig_urlopen

print(json.dumps({
    "d1_std_full_score": d1_std_full_score,
    "d1_std_full_zero": d1_std_full_zero,
    "d1_std_str_score": d1_std_str_score,
    "d1_std_nan_total": d1_std_nan_total,
    "d1_std_bool_total": d1_std_bool_total,
    "d1_changed_sack": d1_changed_sack,
    "d1_removed_st_td": d1_removed_st_td,
    "d1_zero_safe": d1_zero_safe,
    "d1_added_yds": d1_added_yds,
    "d1_added_subtype": d1_added_subtype,
    "d1_nonzero_21_27": d1_nonzero_21_27,
    "d1_missing_total_incomplete": d1_missing_total_incomplete,
    "d1_missing_total_all_comp": d1_missing_total_all_comp,
    "d2_ff_st_score": d2_ff_st_score,
    "d2_ff_st_missing": d2_ff_st_missing,
    "d2_ff_st_malformed": d2_ff_st_malformed,
    "d2_ff_st_bool": d2_ff_st_bool,
    "d2_band_score": d2_band_score,
    "d2_band_mean_missing": d2_band_mean_missing,
    "d2_band_out_high": d2_band_out_high,
    "d2_band_out_low": d2_band_out_low,
    "d2_band_inf": d2_band_inf,
    "d2_band_bool": d2_band_bool,
    "d2_espn_103_ok": d2_espn_103_ok,
    "d2_espn_103_wrong_td": d2_espn_103_wrong_td,
    "d2_espn_104_ok": d2_espn_104_ok,
    "d2_espn_104_wrong_td": d2_espn_104_wrong_td,
    "d2_espn_106_ok": d2_espn_106_ok,
    "d2_espn_linear": d2_espn_linear,
    "d2_espn_band_121": d2_espn_band_121,
    "d2_espn_agg_94": d2_espn_agg_94,
    "d2_espn_additive": d2_espn_additive,
    "d2_espn_ov_offense": d2_espn_ov_offense,
    "d2_espn_no_total_borrow": d2_espn_no_total_borrow,
    "d2_espn_zero_supported": d2_espn_zero_supported,
    "d2_espn_zero_unsupp_score": d2_espn_zero_unsupp_score,
    "d2_espn_zero_unsupp_issue": d2_espn_zero_unsupp_issue,
    "d3_issue_unsupported": d3_issue_unsupported,
    "d3_issue_missing_stat": d3_issue_missing_stat,
    "d3_issue_invalid_val": d3_issue_invalid_val,
    "d3_issue_invalid_weight": d3_issue_invalid_weight,
    "d3_issue_missing_total": d3_issue_missing_total,
    "d3_issue_espn_104": d3_issue_espn_104,
    "d3_issue_std_missing_comp": d3_issue_std_missing_comp,
    "dst_swap_card": dst_swap_card,
    "tv_swap_rec_ctx": tv_swap_rec_ctx,
    "tv_unsupp_rec_ctx": tv_unsupp_rec_ctx,
    "mahomes_bounds": mahomes_bounds,
    "tv_outage_rec_ctx": tv_outage_rec_ctx,
    "tv_absent_rec_ctx": tv_absent_rec_ctx,
}))
`;

  const defRes = runPythonJson(defScript, {
    env: { DEF_DB: join(defFixture.dir, 'defense_test.db') },
  });

  // Acceptance 36: Full explicit standard dict + only pts_std 7.5 yields (7.5, 7.5, 7.5)
  eq(
    defRes.d1_std_full_score,
    [7.5, 7.5, 7.5],
    '36: Explicit standard dict + pts_std 7.5 yields (7.5, 7.5, 7.5)',
  );
  eq(defRes.d1_std_full_zero, [0.0, 0.0, 0.0], '36: Explicit total 0.0 stays 0.0');
  eq(
    defRes.d1_std_str_score,
    [7.5, 7.5, 7.5],
    '36: Numeric string weights in standard dict parsed correctly',
  );
  eq(defRes.d1_std_nan_total, null, '36: Non-numeric total in standard equivalence abstains');
  eq(defRes.d1_std_bool_total, null, '36: Boolean total in standard equivalence abstains');

  // Acceptance 37: Changing / removing required standard weight cannot borrow pts_std
  eq(defRes.d1_changed_sack, null, '37: Changing sack to 2.0 prevents borrowing pts_std');
  eq(defRes.d1_removed_st_td, null, '37: Omitting def_st_td prevents borrowing pts_std');
  eq(
    defRes.d1_zero_safe,
    null,
    '37: Required rule set to 0.0 is not equivalent to standard profile',
  );
  eq(defRes.d1_added_yds, null, '37: Adding nonzero yardage rule prevents borrowing pts_std');
  eq(defRes.d1_added_subtype, null, '37: Adding nonzero subtype rule prevents borrowing pts_std');
  eq(defRes.d1_nonzero_21_27, null, '37: Nonzero pts_allow_21_27 prevents borrowing pts_std');
  eq(
    defRes.d1_missing_total_incomplete,
    null,
    '37: Missing standard total and incomplete components abstain',
  );
  eq(
    defRes.d1_missing_total_all_comp,
    [15.0, 15.0, 15.0],
    '37: Missing standard total with all components valid calculates exact score',
  );

  // Acceptance 38: Custom ff 2 projected 1.5 + def_st_td 6 projected 0.25 -> 4.5
  eq(
    defRes.d2_ff_st_score,
    [4.5, 4.5, 4.5],
    '38: Custom ff=2 + def_st_td=6 scores 4.5 for projected 1.5 and 0.25',
  );
  eq(defRes.d2_ff_st_missing, null, '38: Custom component with missing def_st_td abstains');
  eq(
    defRes.d2_ff_st_malformed,
    null,
    '38: Custom component with malformed string def_st_td abstains',
  );
  eq(defRes.d2_ff_st_bool, null, '38: Custom component with boolean stat abstains');

  // Acceptance 39: Explicit band probability pts_allow_0=.2 at weight 10 -> 2
  eq(
    defRes.d2_band_score,
    [2.0, 2.0, 2.0],
    '39: Band probability pts_allow_0=0.2 at weight 10 scores 2.0',
  );
  eq(
    defRes.d2_band_mean_missing,
    null,
    '39: Mean pts_allow=0 without band field cannot satisfy band rule',
  );
  eq(defRes.d2_band_out_high, null, '39: Band probability > 1.0 (1.2) rejected');
  eq(defRes.d2_band_out_low, null, '39: Band probability < 0.0 (-0.1) rejected');
  eq(defRes.d2_band_inf, null, '39: Infinite band probability rejected');
  eq(defRes.d2_band_bool, null, '39: Boolean band probability rejected');

  // Acceptance 40: ESPN 103/104 use respective subtype, not def_td
  eq(defRes.d2_espn_103_ok, [3.0, 3.0, 3.0], '40: ESPN 103 uses def_int_td (weight 6 * 0.5 = 3.0)');
  eq(
    defRes.d2_espn_103_wrong_td,
    null,
    '40: ESPN 103 abstains when def_int_td missing even if def_td present',
  );
  eq(defRes.d2_espn_104_ok, [1.8, 1.8, 1.8], '40: ESPN 104 uses def_fum_td (weight 6 * 0.3 = 1.8)');
  eq(
    defRes.d2_espn_104_wrong_td,
    null,
    '40: ESPN 104 abstains when def_fum_td missing even if def_td present',
  );
  eq(defRes.d2_espn_106_ok, [3.0, 3.0, 3.0], '40: ESPN 106 uses ff (weight 2 * 1.5 = 3.0)');
  eq(
    defRes.d2_espn_linear,
    [-21.0, -21.0, -21.0],
    '40: ESPN 120 and 127 linear scoring supported (-14 + -7 = -21)',
  );
  eq(defRes.d2_espn_band_121, null, '40: Incompatible ESPN band statId 121 rejected (abstains)');
  eq(defRes.d2_espn_agg_94, null, '40: ESPN aggregate statId 94 rejected (abstains)');
  eq(
    defRes.d2_espn_additive,
    [10.0, 10.0, 10.0],
    '40: Duplicate ESPN statId 99 entries additively combine (2+3)*2 = 10',
  );
  eq(
    defRes.d2_espn_ov_offense,
    null,
    '40: Nonzero pos 16 override on offense item honored as unsupported rule',
  );
  eq(
    defRes.d2_espn_no_total_borrow,
    null,
    '40: ESPN custom dictionary never borrows Sleeper total',
  );
  eq(
    defRes.d2_espn_zero_supported,
    [0.0, 0.0, 0.0],
    '40: ESPN explicit zero-weight supported rule scores 0.0',
  );
  eq(
    defRes.d2_espn_zero_unsupp_score,
    null,
    '40: ESPN with only unsupported zero-weight rule abstains',
  );
  eq(
    defRes.d2_espn_zero_unsupp_issue?.reason,
    'UNSUPPORTED_RULE',
    '40: ESPN with only unsupported zero-weight rule reports UNSUPPORTED_RULE',
  );

  // Acceptance D3: Diagnostic helper issues
  eq(
    defRes.d3_issue_unsupported,
    { reason: 'UNSUPPORTED_RULE', rule: 'unsupported_stat', stat: null },
    'D3: Unsupported rule emits UNSUPPORTED_RULE diagnostic',
  );
  eq(
    defRes.d3_issue_missing_stat,
    { reason: 'MISSING_STAT', rule: 'ff', stat: 'ff' },
    'D3: Missing stat emits MISSING_STAT diagnostic with rule and stat',
  );
  eq(
    defRes.d3_issue_invalid_val,
    { reason: 'INVALID_VALUE', rule: 'pts_allow_0', stat: 'pts_allow_0' },
    'D3: Out-of-range band emits INVALID_VALUE diagnostic',
  );
  eq(
    defRes.d3_issue_invalid_weight,
    { reason: 'INVALID_VALUE', rule: 'sack', stat: null },
    'D3: Malformed weight emits INVALID_VALUE diagnostic',
  );
  eq(
    defRes.d3_issue_missing_total,
    { reason: 'MISSING_TOTAL', rule: null, stat: null },
    'D3: Missing standard total emits MISSING_TOTAL diagnostic',
  );
  eq(
    defRes.d3_issue_espn_104,
    { reason: 'MISSING_STAT', rule: '104', stat: 'def_fum_td' },
    'D3: ESPN missing subtype emits MISSING_STAT with ESPN statId',
  );
  eq(
    defRes.d3_issue_std_missing_comp,
    { reason: 'MISSING_STAT', rule: 'int', stat: 'int' },
    'D3: Standard equivalence with missing total reuses component loop and reports missing stat',
  );

  // Acceptance 41: Real temporary SQLite Team View test with controlled transport
  assert(
    defRes.dst_swap_card !== null,
    '41: Team View emits DST swap advice card for higher projected bench DST',
  );
  eq(
    defRes.dst_swap_card?.starter_player,
    'San Francisco 49ers',
    '41: Swap card targets starter San Francisco 49ers',
  );
  eq(
    defRes.dst_swap_card?.bench_player,
    'Baltimore Ravens',
    '41: Swap card recommends bench Baltimore Ravens',
  );
  eq(
    defRes.dst_swap_card?.starter_points,
    { lower: 10.0, upper: 10.0 },
    'Custom DST starter uses configured sack weight',
  );
  eq(
    defRes.dst_swap_card?.bench_points,
    { lower: 30.0, upper: 30.0 },
    'Custom DST bench uses configured sack weight',
  );
  eq(defRes.dst_swap_card?.guaranteed_gain, 20.0, 'Custom DST swap exposes exact projected gain');
  eq(
    defRes.tv_swap_rec_ctx.status,
    'ready',
    '41: Clean DST swap Team View recommendation context is ready',
  );
  eq(
    defRes.tv_swap_rec_ctx.defense_projection_issues,
    [],
    '41: No defense projection issues when defenses score cleanly',
  );

  // 41: ESPN unsupported starter defense alongside projected offense (Finding 1)
  eq(
    defRes.mahomes_bounds,
    { lower: 22.0, upper: 22.0 },
    '41: Offensive swap retains correctly scored starter points alongside unavailable defense',
  );
  eq(
    defRes.tv_unsupp_rec_ctx.status,
    'partial',
    '41: Unsupported starter defense alongside projected offense yields partial status',
  );
  eq(
    defRes.tv_unsupp_rec_ctx.reason,
    'MISSING_PLAYER_PROJECTION',
    '41: Context reason is MISSING_PLAYER_PROJECTION',
  );
  assert(
    Array.isArray(defRes.tv_unsupp_rec_ctx.defense_projection_issues),
    '41: defense_projection_issues is an array',
  );
  const sfIssue = defRes.tv_unsupp_rec_ctx.defense_projection_issues.find(
    (i) => i.player === 'San Francisco 49ers',
  );
  eq(
    sfIssue,
    {
      player: 'San Francisco 49ers',
      reason: 'UNSUPPORTED_RULE',
      rule: '121',
      stat: null,
    },
    '41: Starter defense issue explains exact unsupported rule 121',
  );

  // 41: Outage context does NOT emit false unsupported rules
  eq(
    defRes.tv_outage_rec_ctx.status,
    'unavailable',
    '41: Outage recommendation context is unavailable',
  );
  eq(
    defRes.tv_outage_rec_ctx.defense_projection_issues,
    [],
    '41: Outage context emits empty defense_projection_issues (no false unsupported rules)',
  );

  // 41: Absent defense player projection in ready context reports MISSING_STAT with stat='projection'
  eq(
    defRes.tv_absent_rec_ctx.status,
    'partial',
    '41: Absent defense projection yields partial status',
  );
  const absentIssue = defRes.tv_absent_rec_ctx.defense_projection_issues.find(
    (i) => i.player === 'San Francisco 49ers',
  );
  eq(
    absentIssue,
    {
      player: 'San Francisco 49ers',
      reason: 'MISSING_STAT',
      rule: null,
      stat: 'projection',
    },
    '41: Absent defense projection reports MISSING_STAT with stat=projection',
  );

  // 42: ESPN native league-scored weekly D/ST projections (synced snapshot + cached live fallback + explicit 0)
  const espnNativeDstScript = `
import json, os, sys
from unittest.mock import patch
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr
from scripts import espn_client as ec

db = os.environ["ESPN_NATIVE_DB"]
mgr.init_db(db)
mgr.clear_projection_cache()

fixture_players = os.path.join(os.path.dirname(db), "espn_native_players.json")
with open(fixture_players, "w", encoding="utf-8") as f:
    json.dump({
        "players": [
            {"id": "kc_dst", "name": "Kansas City Chiefs", "pos": "DST", "team": "KC", "redraft": 100.0},
            {"id": "bal_dst", "name": "Baltimore Ravens", "pos": "DST", "team": "BAL", "redraft": 110.0},
            {"id": "mia_dst", "name": "Miami Dolphins", "pos": "DST", "team": "MIA", "redraft": 120.0},
            {"id": "lar_dst", "name": "Los Angeles Rams", "pos": "DST", "team": "LAR", "redraft": 130.0},
            {"id": "qb1", "name": "Patrick Mahomes", "pos": "QB", "team": "KC", "redraft": 20.0},
        ]
    }, f)
mgr.PLAYERS_JSON = fixture_players
mgr.invalidate_player_dataset()

mgr._SLEEPER_PLAYERS_CACHE = {
    "mahomes": {"full_name": "Patrick Mahomes", "position": "QB", "team": "KC"},
}
mgr._SLEEPER_CACHE_ID = None

class MockResp:
    def __init__(self, payload):
        self.payload = json.dumps(payload).encode("utf-8")
    def read(self):
        return self.payload
    def __enter__(self):
        return self
    def __exit__(self, *a):
        pass

def mock_sleeper_urlopen(req, timeout=10):
    url = req.full_url if hasattr(req, "full_url") else str(req)
    if "/state/nfl" in url:
        return MockResp({"season": "2026", "season_type": "regular", "week": 16})
    if "/projections/nfl/2026/16" in url:
        return MockResp([
            {"player_id": "mahomes", "season": "2026", "season_type": "regular", "week": 16, "stats": {"pass_yd": 250.0, "pass_td": 2.0, "pass_int": 0.0, "rush_yd": 10.0, "rush_td": 0.0}},
            {"player_id": "KC", "season": "2026", "season_type": "regular", "week": 16, "stats": {"pts_std": 7.0, "sack": 2.0}},
            {"player_id": "BAL", "season": "2026", "season_type": "regular", "week": 16, "stats": {"pts_std": 8.0, "sack": 3.0}},
            {"player_id": "MIA", "season": "2026", "season_type": "regular", "week": 16, "stats": {"pts_std": 0.0}},
        ])
    raise OSError(f"Unexpected URL: {url}")

espn_rules_with_89 = {
    "scoring_settings": {
        "scoringItems": [
            {"statId": 3, "points": 0.04, "pointsOverrides": {}},
            {"statId": 4, "points": 4.0, "pointsOverrides": {}},
            {"statId": 20, "points": -2.0, "pointsOverrides": {}},
            {"statId": 24, "points": 0.1, "pointsOverrides": {}},
            {"statId": 25, "points": 6.0, "pointsOverrides": {}},
            {"statId": 89, "points": 0.0, "pointsOverrides": {"16": 5.0}},
            {"statId": 99, "points": 0.0, "pointsOverrides": {"16": 1.0}},
        ]
    }
}

# A. Roster already carries synced espn_weekly_projections -> zero ESPN network calls, exact swap & no warnings
mgr.save_league("lg_espn_synced_dst", "espn", "Synced ESPN", "2026", espn_rules_with_89, "1", "platform", db_path=db)
mgr.save_roster_snapshots(
    "lg_espn_synced_dst",
    [{
        "team_id": "1",
        "owner_name": "Owner",
        "team_name": "My Team",
        "starters": [
            {"id": "mahomes", "name": "Patrick Mahomes", "pos": "QB", "team": "KC", "slot": "QB"},
            {"id": "-16012", "name": "Kansas City Chiefs", "pos": "DST", "team": "KC", "slot": "DST",
             "espn_weekly_projections": {"2025:16": 25.0, "2026:16": 5.5}},
        ],
        "bench": [
            {"id": "-16033", "name": "Baltimore Ravens", "pos": "DST", "team": "BAL", "slot": "BENCH",
             "espn_weekly_projections": {"2026:16": 9.2}},
        ],
        "taxi": [],
        "ir": [],
    }],
    snapshot_date="2026-12-22",
    db_path=db,
)

espn_fetch_calls = []
def mock_espn_fetch(url, timeout=10, cookie=None):
    espn_fetch_calls.append(url)
    return json.dumps({
        "scoringPeriodId": 16,
        "teams": [{
            "id": 1,
            "roster": {
                "entries": [
                    {
                        "lineupSlotId": 16,
                        "playerId": -16012,
                        "playerPoolEntry": {
                            "player": {
                                "id": -16012,
                                "fullName": "Chiefs D/ST",
                                "defaultPositionId": 16,
                                "proTeamId": 12,
                                "stats": [
                                    {"seasonId": 2026, "scoringPeriodId": 16, "statSourceId": 0, "statSplitTypeId": 1, "appliedTotal": 99.0},
                                    {"seasonId": 2026, "scoringPeriodId": 0, "statSourceId": 1, "statSplitTypeId": 0, "appliedTotal": 140.0},
                                    {"seasonId": 2026, "scoringPeriodId": 16, "statSourceId": 1, "statSplitTypeId": 1, "appliedTotal": 4.2},
                                ],
                            }
                        },
                    },
                    {
                        "lineupSlotId": 20,
                        "playerId": -16033,
                        "playerPoolEntry": {
                            "player": {
                                "id": -16033,
                                "fullName": "Ravens D/ST",
                                "defaultPositionId": 16,
                                "proTeamId": 33,
                                "stats": [
                                    {"seasonId": 2026, "scoringPeriodId": 16, "statSourceId": 1, "statSplitTypeId": 1, "appliedTotal": 8.7},
                                ],
                            }
                        },
                    },
                ]
            },
        }],
    })

with (
    patch.object(mgr.urllib.request, "urlopen", side_effect=mock_sleeper_urlopen),
    patch.object(ec, "fetch_espn_text", side_effect=mock_espn_fetch),
):
    tv_synced = mgr.get_team_view_data("lg_espn_synced_dst", db_path=db)
    synced_espn_calls = len(espn_fetch_calls)

    # B. Roster lacks synced espn_weekly_projections, league has numeric platformLeagueId -> fetches once & caches
    espn_rules_remote = dict(espn_rules_with_89)
    espn_rules_remote["platformLeagueId"] = "12345678"
    mgr.save_league("lg_espn_ondemand_dst", "espn", "OnDemand ESPN", "2026", espn_rules_remote, "1", "platform", db_path=db)
    mgr.save_roster_snapshots(
        "lg_espn_ondemand_dst",
        [{
            "team_id": "1",
            "owner_name": "Owner",
            "team_name": "My Team",
            "starters": [
                {"id": "mahomes", "name": "Patrick Mahomes", "pos": "QB", "team": "KC", "slot": "QB"},
                {"id": "-16012", "name": "Kansas City Chiefs", "pos": "DST", "team": "KC", "slot": "DST"},
            ],
            "bench": [
                {"id": "-16033", "name": "Baltimore Ravens", "pos": "DST", "team": "BAL", "slot": "BENCH"},
            ],
            "taxi": [],
            "ir": [],
        }],
        snapshot_date="2026-12-22",
        db_path=db,
    )
    tv_ondemand_1 = mgr.get_team_view_data("lg_espn_ondemand_dst", db_path=db)
    calls_after_1 = len(espn_fetch_calls)
    tv_ondemand_2 = mgr.get_team_view_data("lg_espn_ondemand_dst", db_path=db)
    calls_after_2 = len(espn_fetch_calls)
    mgr.clear_projection_cache()
    tv_ondemand_3 = mgr.get_team_view_data("lg_espn_ondemand_dst", db_path=db)
    calls_after_3 = len(espn_fetch_calls)

    # C. Explicit 0.0 native ESPN projection stays exact 0.0 without diagnostic
    mgr.save_league("lg_espn_zero_dst", "espn", "Zero ESPN", "2026", espn_rules_with_89, "1", "platform", db_path=db)
    mgr.save_roster_snapshots(
        "lg_espn_zero_dst",
        [{
            "team_id": "1",
            "owner_name": "Owner",
            "team_name": "My Team",
            "starters": [
                {"id": "-16012", "name": "Kansas City Chiefs", "pos": "DST", "team": "KC", "slot": "DST",
                 "espn_weekly_projections": {"2026:16": 0.0}},
            ],
            "bench": [],
            "taxi": [],
            "ir": [],
        }],
        snapshot_date="2026-12-22",
        db_path=db,
    )
    tv_zero = mgr.get_team_view_data("lg_espn_zero_dst", db_path=db)

    # D. fetch_espn_league extracts espn_weekly_projections on D/ST entries
    prep_espn = mgr.fetch_espn_league("12345678", season="2026")
    extracted_dst_projs = None
    if prep_espn.ok and prep_espn.roster_rows:
        kc_item = next((p for p in prep_espn.roster_rows[0]["starters"] if p.get("pos") == "DST"), None)
        extracted_dst_projs = kc_item.get("espn_weekly_projections") if kc_item else None

    # E. Auth-scoped cache key & completion timestamp (private league cookie update bypasses 60s unavailable cache)
    mgr.clear_projection_cache()
    auth_clock = [1000.0]
    auth_espn_calls = []

    def mock_auth_espn_fetch(url, timeout=10, cookie=None):
        auth_espn_calls.append({"url": url, "cookie": cookie})
        if not cookie:
            auth_clock[0] = 1010.0
            return None
        auth_clock[0] = 1025.0
        return json.dumps({
            "scoringPeriodId": 16,
            "teams": [{
                "id": 1,
                "roster": {
                    "entries": [
                        {
                            "lineupSlotId": 16,
                            "playerId": -16012,
                            "playerPoolEntry": {
                                "player": {
                                    "id": -16012,
                                    "fullName": "Chiefs D/ST",
                                    "defaultPositionId": 16,
                                    "proTeamId": 12,
                                    "stats": [
                                        {"seasonId": 2026, "scoringPeriodId": 16, "statSourceId": 1, "statSplitTypeId": 1, "appliedTotal": 6.4},
                                    ],
                                }
                            },
                        }
                    ]
                },
            }],
        })

    auth_settings_no_cookie = dict(espn_rules_with_89)
    auth_settings_no_cookie["platformLeagueId"] = "55667788"
    mgr.save_league("lg_espn_auth_dst", "espn", "Auth ESPN", "2026", auth_settings_no_cookie, "1", "platform", db_path=db)
    mgr.save_roster_snapshots(
        "lg_espn_auth_dst",
        [{
            "team_id": "1",
            "owner_name": "Owner",
            "team_name": "My Team",
            "starters": [
                {"id": "mahomes", "name": "Patrick Mahomes", "pos": "QB", "team": "KC", "slot": "QB"},
                {"id": "-16012", "name": "Kansas City Chiefs", "pos": "DST", "team": "KC", "slot": "DST"},
            ],
            "bench": [],
            "taxi": [],
            "ir": [],
        }],
        snapshot_date="2026-12-22",
        db_path=db,
    )

    with (
        patch.object(mgr.time, "time", side_effect=lambda: auth_clock[0]),
        patch.object(ec, "fetch_espn_text", side_effect=mock_auth_espn_fetch),
    ):
        tv_auth_1 = mgr.get_team_view_data("lg_espn_auth_dst", db_path=db)
        auth_cache_ts_1 = [
            v.get("timestamp")
            for k, v in mgr._ESPN_DST_PROJECTIONS_CACHE.items()
            if k[0] == "55667788"
        ]
        # Immediately update cookies without calling clear_projection_cache()
        auth_settings_with_cookie = dict(auth_settings_no_cookie)
        auth_settings_with_cookie["espnSwid"] = "TEST-SWID"
        auth_settings_with_cookie["espnS2"] = "TEST_S2_TOKEN"
        mgr.save_league("lg_espn_auth_dst", "espn", "Auth ESPN", "2026", auth_settings_with_cookie, "1", "platform", db_path=db)
        tv_auth_2 = mgr.get_team_view_data("lg_espn_auth_dst", db_path=db)
        auth_cache_ts_2 = sorted(
            v.get("timestamp")
            for k, v in mgr._ESPN_DST_PROJECTIONS_CACHE.items()
            if k[0] == "55667788"
        )
        tv_auth_3 = mgr.get_team_view_data("lg_espn_auth_dst", db_path=db)
    mgr.clear_projection_cache()

    # F. BYE defense with a Sleeper proj_row present makes zero ESPN HTTP calls & emits zero diagnostics
    bye_espn_calls = []

    def mock_bye_espn_fetch(url, timeout=10, cookie=None):
        bye_espn_calls.append(url)
        return None

    bye_settings = dict(espn_rules_with_89)
    bye_settings["platformLeagueId"] = "99887766"
    mgr.save_league("lg_espn_bye_dst", "espn", "Bye ESPN", "2026", bye_settings, "1", "platform", db_path=db)
    mgr.save_roster_snapshots(
        "lg_espn_bye_dst",
        [{
            "team_id": "1",
            "owner_name": "Owner",
            "team_name": "My Team",
            "starters": [
                {"id": "mahomes", "name": "Patrick Mahomes", "pos": "QB", "team": "KC", "slot": "QB"},
                {"id": "mia_dst", "name": "Miami Dolphins", "pos": "DST", "team": "MIA", "bye": 16, "slot": "DST"},
            ],
            "bench": [],
            "taxi": [],
            "ir": [],
        }],
        snapshot_date="2026-12-22",
        db_path=db,
    )
    with patch.object(ec, "fetch_espn_text", side_effect=mock_bye_espn_fetch):
        tv_bye = mgr.get_team_view_data("lg_espn_bye_dst", db_path=db)

    # G. Unnormalized defense name fallback ("Rams D/ST", id="legacy_rams", team="LA" vs ESPN proTeamId 14 -> "LAR")
    def mock_rams_espn_fetch(url, timeout=10, cookie=None):
        return json.dumps({
            "scoringPeriodId": 16,
            "teams": [{
                "id": 1,
                "roster": {
                    "entries": [
                        {
                            "lineupSlotId": 16,
                            "playerId": -16014,
                            "playerPoolEntry": {
                                "player": {
                                    "id": -16014,
                                    "fullName": "Rams D/ST",
                                    "defaultPositionId": 16,
                                    "proTeamId": 14,
                                    "stats": [
                                        {"seasonId": 2026, "scoringPeriodId": 16, "statSourceId": 1, "statSplitTypeId": 1, "appliedTotal": 7.3},
                                    ],
                                }
                            },
                        }
                    ]
                },
            }],
        })

    rams_settings = dict(espn_rules_with_89)
    rams_settings["platformLeagueId"] = "44332211"
    mgr.save_league("lg_espn_rams_dst", "espn", "Rams ESPN", "2026", rams_settings, "1", "platform", db_path=db)
    mgr.save_roster_snapshots(
        "lg_espn_rams_dst",
        [{
            "team_id": "1",
            "owner_name": "Owner",
            "team_name": "My Team",
            "starters": [
                {"id": "mahomes", "name": "Patrick Mahomes", "pos": "QB", "team": "KC", "slot": "QB"},
                {"id": "legacy_rams", "name": "Rams D/ST", "pos": "DST", "team": "LA", "slot": "DST"},
            ],
            "bench": [
                {"id": "-16033", "name": "Baltimore Ravens", "pos": "DST", "team": "BAL", "slot": "BENCH",
                 "espn_weekly_projections": {"2026:16": 9.8}},
            ],
            "taxi": [],
            "ir": [],
        }],
        snapshot_date="2026-12-22",
        db_path=db,
    )
    with patch.object(ec, "fetch_espn_text", side_effect=mock_rams_espn_fetch):
        tv_rams = mgr.get_team_view_data("lg_espn_rams_dst", db_path=db)

synced_swap = next((a for a in tv_synced.get("start_sit_advice", []) if a.get("starter_slot") == "DST"), None)
ondemand_swap = next((a for a in tv_ondemand_1.get("start_sit_advice", []) if a.get("starter_slot") == "DST"), None)
rams_swap = next((a for a in tv_rams.get("start_sit_advice", []) if a.get("starter_slot") == "DST"), None)

print(json.dumps({
    "synced_status": tv_synced.get("recommendation_context", {}).get("status"),
    "synced_issues": tv_synced.get("recommendation_context", {}).get("defense_projection_issues"),
    "synced_swap": {
        "starter": synced_swap.get("starter_player"),
        "bench": synced_swap.get("bench_player"),
        "starter_points": synced_swap.get("starter_points"),
        "bench_points": synced_swap.get("bench_points"),
        "gain": synced_swap.get("guaranteed_gain"),
    } if synced_swap else None,
    "synced_espn_calls": synced_espn_calls,
    "ondemand_status": tv_ondemand_1.get("recommendation_context", {}).get("status"),
    "ondemand_issues": tv_ondemand_1.get("recommendation_context", {}).get("defense_projection_issues"),
    "ondemand_swap": {
        "starter": ondemand_swap.get("starter_player"),
        "bench": ondemand_swap.get("bench_player"),
        "starter_points": ondemand_swap.get("starter_points"),
        "bench_points": ondemand_swap.get("bench_points"),
        "gain": ondemand_swap.get("guaranteed_gain"),
    } if ondemand_swap else None,
    "calls_after_1": calls_after_1,
    "calls_after_2": calls_after_2,
    "calls_after_3": calls_after_3,
    "zero_status": tv_zero.get("recommendation_context", {}).get("status"),
    "zero_issues": tv_zero.get("recommendation_context", {}).get("defense_projection_issues"),
    "extracted_dst_projs": extracted_dst_projs,
    "auth_status_1": tv_auth_1.get("recommendation_context", {}).get("status"),
    "auth_status_2": tv_auth_2.get("recommendation_context", {}).get("status"),
    "auth_issues_2": tv_auth_2.get("recommendation_context", {}).get("defense_projection_issues"),
    "auth_status_3": tv_auth_3.get("recommendation_context", {}).get("status"),
    "auth_call_count": len(auth_espn_calls),
    "auth_cookies": [c["cookie"] for c in auth_espn_calls],
    "auth_cache_ts_1": auth_cache_ts_1,
    "auth_cache_ts_2": auth_cache_ts_2,
    "bye_status": tv_bye.get("recommendation_context", {}).get("status"),
    "bye_issues": tv_bye.get("recommendation_context", {}).get("defense_projection_issues"),
    "bye_espn_calls": len(bye_espn_calls),
    "rams_status": tv_rams.get("recommendation_context", {}).get("status"),
    "rams_issues": tv_rams.get("recommendation_context", {}).get("defense_projection_issues"),
    "rams_swap": {
        "starter": rams_swap.get("starter_player"),
        "bench": rams_swap.get("bench_player"),
        "starter_points": rams_swap.get("starter_points"),
        "bench_points": rams_swap.get("bench_points"),
        "gain": rams_swap.get("guaranteed_gain"),
    } if rams_swap else None,
}))
`;
  const espnNativeRes = runPythonJson(espnNativeDstScript, {
    env: { ESPN_NATIVE_DB: join(defFixture.dir, 'espn_native_dst.db') },
  });
  eq(
    espnNativeRes.synced_status,
    'ready',
    '42: ESPN league with rule 89 and synced native D/ST projections resolves ready',
  );
  eq(
    espnNativeRes.synced_issues,
    [],
    '42: ESPN league with synced native D/ST projections emits zero defense_projection_issues',
  );
  eq(
    espnNativeRes.synced_espn_calls,
    0,
    '42: Synced espn_weekly_projections requires zero extra ESPN HTTP requests',
  );
  eq(
    espnNativeRes.synced_swap,
    {
      starter: 'Kansas City Chiefs',
      bench: 'Baltimore Ravens',
      starter_points: { lower: 5.5, upper: 5.5 },
      bench_points: { lower: 9.2, upper: 9.2 },
      gain: 3.7,
    },
    '42: Synced ESPN native D/ST projections drive exact DST swap (ignoring stale 2025:16 entry)',
  );
  eq(
    espnNativeRes.ondemand_status,
    'ready',
    '42: On-demand ESPN native D/ST projection fetch resolves ready for rule 89 league',
  );
  eq(
    espnNativeRes.ondemand_issues,
    [],
    '42: On-demand ESPN native D/ST projection fetch clears UNSUPPORTED_RULE 89 warning',
  );
  eq(
    espnNativeRes.ondemand_swap,
    {
      starter: 'Kansas City Chiefs',
      bench: 'Baltimore Ravens',
      starter_points: { lower: 4.2, upper: 4.2 },
      bench_points: { lower: 8.7, upper: 8.7 },
      gain: 4.5,
    },
    '42: On-demand ESPN mRoster projections use only statSourceId=1 & statSplitTypeId=1 for exact swap',
  );
  eq(espnNativeRes.calls_after_1, 1, '42: First on-demand Team View fetches ESPN projections once');
  eq(espnNativeRes.calls_after_2, 1, '42: Second on-demand Team View reuses 30-min ESPN cache');
  eq(
    espnNativeRes.calls_after_3,
    2,
    '42: clear_projection_cache invalidates cached ESPN D/ST projections',
  );
  eq(
    espnNativeRes.zero_status,
    'ready',
    '42: Explicit 0.0 native ESPN D/ST projection stays ready',
  );
  eq(
    espnNativeRes.zero_issues,
    [],
    '42: Explicit 0.0 native ESPN D/ST projection emits zero diagnostic issues',
  );
  eq(
    espnNativeRes.extracted_dst_projs,
    { '2026:16': 4.2 },
    '42: fetch_espn_league extracts only statSourceId=1 & statSplitTypeId=1 weekly projections',
  );
  eq(
    espnNativeRes.auth_status_1,
    'partial',
    '42: Unauthenticated private ESPN league caches unavailable result as partial',
  );
  eq(
    espnNativeRes.auth_status_2,
    'ready',
    '42: Updating ESPN cookies immediately bypasses unauthenticated unavailable cache and resolves ready',
  );
  eq(
    espnNativeRes.auth_issues_2,
    [],
    '42: Authenticated retry emits zero defense_projection_issues',
  );
  eq(
    espnNativeRes.auth_status_3,
    'ready',
    '42: Subsequent authenticated Team View remains ready from auth-scoped cache',
  );
  eq(
    espnNativeRes.auth_call_count,
    2,
    '42: Auth update triggers one new authenticated fetch and subsequent call hits cache',
  );
  eq(
    espnNativeRes.auth_cookies,
    [null, 'SWID={TEST-SWID}; espn_s2=TEST_S2_TOKEN'],
    '42: First call sends no cookie and second call sends updated SWID/espn_s2 cookies',
  );
  eq(
    espnNativeRes.auth_cache_ts_1,
    [1010.0],
    '42: Unavailable ESPN D/ST cache entry records completion timestamp rather than pre-request time',
  );
  eq(
    espnNativeRes.auth_cache_ts_2,
    [1010.0, 1025.0],
    '42: Separate auth-scoped cache entries coexist and stamp completion times',
  );
  eq(
    espnNativeRes.bye_status,
    'ready',
    '42: ESPN league with rule 89 and BYE defense stays ready even with Sleeper proj_row present',
  );
  eq(
    espnNativeRes.bye_issues,
    [],
    '42: BYE defense with Sleeper proj_row emits zero defense_projection_issues',
  );
  eq(
    espnNativeRes.bye_espn_calls,
    0,
    '42: BYE defense with Sleeper proj_row triggers zero ESPN HTTP requests',
  );
  eq(
    espnNativeRes.rams_status,
    'ready',
    '42: Unnormalized defense name ("Rams D/ST") resolves native ESPN projection via resolve_defense_name fallback',
  );
  eq(
    espnNativeRes.rams_issues,
    [],
    '42: Unnormalized defense name fallback emits zero defense_projection_issues',
  );
  eq(
    espnNativeRes.rams_swap,
    {
      starter: 'Rams D/ST',
      bench: 'Baltimore Ravens',
      starter_points: { lower: 7.3, upper: 7.3 },
      bench_points: { lower: 9.8, upper: 9.8 },
      gain: 2.5,
    },
    '42: Unnormalized "Rams D/ST" (id/team mismatch) resolves exact 7.3 native projection for DST swap',
  );
} finally {
  defFixture.cleanup();
}
const success = finishSuite('In-Season Roster Management & Multi-League Engine');
if (!success) {
  process.exit(1);
}
