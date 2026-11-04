// Test Suite for Draft Window to In-Season Manager League Import & Synchronization
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { assert, eq, finishSuite, printSuiteHeader, resetFailures } from './test-helper.mjs';

resetFailures();
printSuiteHeader('Draft Window to In-Season Manager League Import & Sync');

const TEST_DIR = mkdtempSync(join(tmpdir(), 'fantasy-draft-import-'));
const TEST_DB = join(TEST_DIR, 'draft-import.db');
try {
  const pyRunner = (script) => {
    const output = execFileSync(process.execPath ? 'python' : 'python3', ['-c', script], {
      encoding: 'utf-8',
    });
    return JSON.parse(output.trim());
  };

  // 1. Ingest Draft Board Rosters Engine Test (Starters, Bench, Roster Slots, Waivers)
  const ingestRostersScript = `
import json, sys, os
from unittest.mock import patch
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr

db_path = ${JSON.stringify(TEST_DB.replace(/\\/g, '/'))}
mgr.init_db(db_path)

draft_state = {
    "settings": {
        "leagueName": "Apex Dynasty SF 6-Pack",
        "teams": 12,
        "teamNames": ["Dan's Dynasty", "Team Bravo", "Team Charlie", "Team Delta"],
        "slot": 1,
        "mode": "snake",
        "rosterSlots": {
            "qb": 1, "rb": 2, "wr": 3, "te": 1, "flex": 1, "superflex": 1, "k": 0, "dst": 0, "bench": 10
        },
        "platform": "manual",
        "season": "2026",
        "leagueType": "dynasty"
    },
    "keepers": [
        {"slot": 1, "round": 1, "playerName": "C.J. Stroud", "playerPos": "QB", "playerTeam": "HOU"}
    ],
    "playerSnapshots": {
        "0": {"name": "Zero ID Rookie", "pos": "RB", "team": "DET", "bye": 5}
    },
    "log": [
        {"overall": 1, "playerId": 101, "name": "Justin Jefferson", "pos": "WR", "team": "MIN", "mine": True},
        {"overall": 2, "playerId": 102, "name": "Patrick Mahomes", "pos": "QB", "team": "KC", "mine": False},
        {"overall": 23, "playerId": 103, "name": "Josh Allen", "pos": "QB", "team": "BUF", "mine": False},
        {"overall": 24, "playerId": 104, "name": "Breece Hall", "pos": "RB", "team": "NYJ", "mine": True},
        {"overall": 25, "playerId": 105, "name": "Bijan Robinson", "pos": "RB", "team": "ATL", "mine": True},
        {"overall": 48, "playerId": 106, "name": "Ja'Marr Chase", "pos": "WR", "team": "CIN", "mine": True},
        {"overall": 49, "playerId": 107, "name": "Amon-Ra St. Brown", "pos": "WR", "team": "DET", "mine": True},
        {"overall": 72, "playerId": 108, "name": "Trey McBride", "pos": "TE", "team": "ARI", "mine": True},
        {"overall": 73, "playerId": 109, "name": "Jahmyr Gibbs", "pos": "RB", "team": "DET", "mine": True},
        {"overall": 96, "playerId": 110, "name": "Lamar Jackson", "pos": "QB", "team": "BAL", "mine": True},
        {"overall": 97, "playerId": 111, "name": "Drake London", "pos": "WR", "team": "ATL", "mine": True},
        {"overall": 120, "playerId": 112, "name": "Jayden Daniels", "pos": "QB", "team": "WAS", "mine": True},
        {"overall": 121, "playerId": None, "customName": "Custom Star", "customPos": "WR", "customTeam": "FA", "mine": True},
        {"overall": 122, "playerId": 0, "name": "Zero ID Rookie", "pos": "RB", "team": "DET", "mine": False}
    ]
}

# Publish an isolated consensus snapshot through the real dataset loader.
controlled_players = [
    {**pick, "id": pick["playerId"], "rank": index + 1, "score": 50.0}
    for index, pick in enumerate(draft_state["log"])
    if pick.get("playerId") is not None and pick.get("name")
]
controlled_players.extend([
    {"id": 999, "name": "C.J. Stroud", "pos": "QB", "team": "HOU", "rank": 1, "score": 50.0},
    {"id": 2000, "name": "Unsigned Runner", "pos": "RB", "team": "GB", "rank": 150, "score": 30.0},
])
mgr.PLAYERS_JSON = os.path.join(os.path.dirname(db_path), "players.json")
def publish_players(players):
    with open(mgr.PLAYERS_JSON, "w", encoding="utf-8") as output:
        json.dump({"players": players}, output)
    mgr.invalidate_player_dataset()
publish_players(controlled_players)
mgr._SLEEPER_PLAYERS_CACHE = {}
def offline_provider(*args, **kwargs):
    raise OSError("Provider transport disabled in draft import fixture")
mgr.urllib.request.urlopen = offline_provider
from scripts import espn_client
espn_client.fetch_with_curl = lambda *args, **kwargs: (None, "Offline fixture")

res = mgr.ingest_draft_board_rosters("league_apex_dynasty", draft_state, db_path=db_path)
rosters = mgr.get_roster_snapshots("league_apex_dynasty", db_path=db_path)
team_1_view = mgr.get_team_view_data("league_apex_dynasty", team_id="1", db_path=db_path)
team_2_view = mgr.get_team_view_data("league_apex_dynasty", team_id="2", db_path=db_path)
waivers = mgr.get_waiver_matrix(league_id="league_apex_dynasty", db_path=db_path)

# 2-team 3RR draft with traded pick override
draft_3rr_state = {
    "settings": {
        "leagueName": "Two Team 3RR Showdown",
        "teams": 2,
        "teamNames": ["Alpha", "Beta"],
        "slot": 1,
        "mode": "3rr",
        "rosterSlots": {"qb": 1, "rb": 1, "wr": 1, "te": 0, "flex": 1, "superflex": 0, "k": 0, "dst": 0, "bench": 2},
        "platform": "manual",
        "season": "2026",
    },
    "tradedPicks": {"1": 2},
    "keepers": [],
    "log": [
        {"overall": 1, "playerId": 201, "name": "Pick One Traded To Two", "pos": "WR", "team": "DAL"},
        {"overall": 2, "playerId": 202, "name": "Pick Two Natural Two", "pos": "RB", "team": "SF"},
        {"overall": 3, "playerId": 203, "name": "Pick Three Round Two To Two", "pos": "QB", "team": "KC"},
        {"overall": 4, "playerId": 204, "name": "Pick Four Round Two To One", "pos": "WR", "team": "CIN"},
        {"overall": 5, "playerId": 205, "name": "Pick Five Round Three 3RR Reversal To Two", "pos": "TE", "team": "KC"},
        {"overall": 6, "playerId": 206, "name": "Pick Six Round Three 3RR Reversal To One", "pos": "RB", "team": "BAL"}
    ]
}

res_3rr = mgr.ingest_draft_board_rosters("league_two_team_3rr", draft_3rr_state, db_path=db_path)
team_3rr_1 = mgr.get_team_view_data("league_two_team_3rr", team_id="1", db_path=db_path)
team_3rr_2 = mgr.get_team_view_data("league_two_team_3rr", team_id="2", db_path=db_path)

team_1_all_3rr = [p["name"] for p in (team_3rr_1.get("starters", []) + team_3rr_1.get("bench", []))]
team_2_all_3rr = [p["name"] for p in (team_3rr_2.get("starters", []) + team_3rr_2.get("bench", []))]


# Reordered pool zero-ID regression:
# Numeric ID 0 in consensus pool belongs to a completely different player ("Veteran In Pool"),
# but draft has snapshot for ID 0 ("Zero ID Rookie"). Snapshot name & ID 0 must be preserved.
draft_reordered_state = {
    "settings": {
        "leagueName": "Reordered Pool League",
        "teams": 2,
        "teamNames": ["Team 1", "Team 2"],
        "slot": 1,
        "mode": "snake",
        "platform": "manual",
        "season": "2026",
    },
    "playerSnapshots": {
        "0": {"name": "Zero ID Rookie", "pos": "RB", "team": "DET", "bye": 5}
    },
    "log": [
        {"overall": 1, "playerId": 0, "name": "Zero ID Rookie", "pos": "RB", "team": "DET"}
    ]
}

mock_reordered_pool = [{"id": 0, "name": "Veteran In Pool", "pos": "QB", "team": "GB"}]
publish_players(mock_reordered_pool)
res_reordered = mgr.ingest_draft_board_rosters("league_reordered", draft_reordered_state, db_path=db_path)
team_reordered = mgr.get_team_view_data("league_reordered", team_id="1", db_path=db_path)
rostered_reordered = (team_reordered.get("starters", []) + team_reordered.get("bench", []))[0]
publish_players(controlled_players)

# Legacy absent-overall log with NFL team string ('MIN', 'KC') and keeper team ('HOU')
legacy_log_state = {
    "settings": {
        "leagueName": "Legacy String Team League",
        "teams": 2,
        "slot": 1,
        "mode": "snake",
        "platform": "manual",
    },
    "keepers": [
        {"slot": 1, "name": "C.J. Stroud", "team": "HOU", "player": {"name": "C.J. Stroud", "pos": "QB", "team": "HOU"}}
    ],
    "log": [
        {"team": "MIN", "player": {"name": "Justin Jefferson", "pos": "WR", "team": "MIN"}},
        {"team": "KC", "player": {"name": "Patrick Mahomes", "pos": "QB", "team": "KC"}},
    ]
}
res_legacy_nfl = mgr.ingest_draft_board_rosters("league_legacy_nfl", legacy_log_state, db_path=db_path)
team_legacy_1 = mgr.get_team_view_data("league_legacy_nfl", team_id="1", db_path=db_path)
team_legacy_2 = mgr.get_team_view_data("league_legacy_nfl", team_id="2", db_path=db_path)
team_legacy_1_names = [p["name"] for p in (team_legacy_1.get("starters", []) + team_legacy_1.get("bench", []))]
team_legacy_2_names = [p["name"] for p in (team_legacy_2.get("starters", []) + team_legacy_2.get("bench", []))]

print(json.dumps({
    "ingest_result": res,
    "rosters_count": len(rosters),
    "my_team": team_1_view,
    "team_2": team_2_view,
    "waivers_count": len(waivers),
    "rostered_in_waivers": [w["name"] for w in waivers if w["name"] in {"Justin Jefferson", "C.J. Stroud", "Patrick Mahomes", "Custom Star", "Zero ID Rookie"}],
    "res_3rr_ok": res_3rr.get("ok"),
    "team_1_3rr_players": team_1_all_3rr,
    "team_2_3rr_players": team_2_all_3rr,
    "reordered_name": rostered_reordered.get("name"),
    "reordered_id": rostered_reordered.get("id"),
    "reordered_pos": rostered_reordered.get("pos"),
    "legacy_nfl_ok": res_legacy_nfl.get("ok"),
    "legacy_team_1_names": team_legacy_1_names,
    "legacy_team_2_names": team_legacy_2_names,
}))
`;

  const res1 = pyRunner(ingestRostersScript);
  assert(res1.ingest_result?.ok, 'ingest_draft_board_rosters succeeds with production payload');
  eq(res1.rosters_count, 12, 'Ingests snapshots for all 12 teams');
  assert(
    res1.my_team?.starters?.length >= 9,
    'Team 1 has starting lineup filled according to roster slots',
  );
  assert(res1.my_team?.bench?.length >= 1, 'Team 1 overflow picks are assigned to bench');
  eq(res1.my_team?.starters?.[0]?.pos, 'QB', 'Lead starter in starting lineup is QB');
  assert(
    res1.waivers_count > 0,
    'Unrostered consensus players are populated into available waiver matrix',
  );
  eq(
    res1.rostered_in_waivers,
    [],
    'Drafted players, keepers, custom picks, and zero-ID snapshots are excluded from available waivers',
  );
  assert(
    [...res1.team_2.starters, ...res1.team_2.bench].some((p) => p.name === 'Patrick Mahomes'),
    'Team 2 is allocated pick 2 (Patrick Mahomes)',
  );
  assert(
    res1.team_2?.starters?.some((p) => p.name === 'Josh Allen') ||
      res1.team_2?.bench?.some((p) => p.name === 'Josh Allen'),
    'Team 2 is allocated pick 23 (Josh Allen)',
  );
  assert(
    res1.team_2?.starters?.some((p) => p.name === 'Zero ID Rookie') ||
      res1.team_2?.bench?.some((p) => p.name === 'Zero ID Rookie'),
    'Team 2 retains zero-ID snapshot player (Zero ID Rookie)',
  );
  assert(
    res1.my_team?.starters?.some((p) => p.name === 'Custom Star') ||
      res1.my_team?.bench?.some((p) => p.name === 'Custom Star'),
    'Team 1 retains custom unlisted draft pick (Custom Star)',
  );
  eq(res1.res_3rr_ok, true, 'Two-team 3RR draft ingest succeeds');
  eq(
    res1.team_2_3rr_players.slice().sort(),
    [
      'Pick One Traded To Two',
      'Pick Two Natural Two',
      'Pick Three Round Two To Two',
      'Pick Five Round Three 3RR Reversal To Two',
    ].sort(),
    'Team 2 owns traded pick 1, pick 2, pick 3, and 3RR round 3 reversal pick 5',
  );
  eq(
    res1.team_1_3rr_players.slice().sort(),
    ['Pick Four Round Two To One', 'Pick Six Round Three 3RR Reversal To One'].sort(),
    'Team 1 owns round 2 reverse pick 4 and round 3 3RR reverse pick 6',
  );
  eq(
    res1.reordered_name,
    'Zero ID Rookie',
    'Snapshot name is preserved even when consensus pool has different player at numeric ID 0',
  );
  eq(res1.reordered_id, 0, 'Zero numeric ID is preserved from snapshot');
  eq(res1.reordered_pos, 'RB', 'Snapshot position is preserved without consensus pool overwrite');
  eq(res1.legacy_nfl_ok, true, 'Legacy log records with NFL team string do not raise ValueError');
  assert(
    res1.legacy_team_1_names.includes('Justin Jefferson') &&
      res1.legacy_team_1_names.includes('C.J. Stroud'),
    'Legacy pick 0 and keeper allocate to team 1 without NFL team coercion error',
  );
  assert(
    res1.legacy_team_2_names.includes('Patrick Mahomes'),
    'Legacy pick 1 allocates to team 2 without NFL team coercion error',
  );
  // 2. Draft State Sandbox: Auto-Registration on Multi-League Import & syncAllDraftLeaguesToManager
  const stateSandbox = {
    window: {},
    globalThis: {},
    localStorage: (() => {
      const store = new Map();
      return {
        getItem: (k) => store.get(k) || null,
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
        clear: () => store.clear(),
      };
    })(),
    document: {
      getElementById: () => null,
    },
    getDefaultSeason: () => '2026',
    fetchCalls: [],
  };

  stateSandbox.fetch = async (url, opts) => {
    stateSandbox.fetchCalls.push({ url, opts });
    return {
      ok: true,
      json: async () => ({ ok: true, count: 6 }),
    };
  };

  stateSandbox.window = stateSandbox;
  stateSandbox.globalThis = stateSandbox;
  vm.createContext(stateSandbox);

  const draftStateCode = readFileSync('js/draft-state.js', 'utf8');
  vm.runInContext(draftStateCode, stateSandbox);

  assert(
    typeof stateSandbox.window.syncAllDraftLeaguesToManager === 'function',
    'Exports syncAllDraftLeaguesToManager on window',
  );

  // Test multi-league backup import triggers batch-add
  const multiBackupPayload = {
    backupType: 'fantasy_drafter_multi_league_backup',
    manifest: {
      activeLeagueId: 'league_1',
      leagues: [
        { id: 'league_1', name: 'Dynasty Premier' },
        { id: 'league_2', name: 'Redraft High-Roller' },
        { id: 'league_3', name: 'Workplace Trophy' },
        { id: 'league_4', name: 'Superflex Showdown' },
        { id: 'league_5', name: 'Deep Sleeper Dynasty' },
        { id: 'league_6', name: 'Legacy League' },
      ],
    },
    leagues: {
      league_1: { settings: { leagueName: 'Dynasty Premier', teams: 12 } },
      league_2: { settings: { leagueName: 'Redraft High-Roller', teams: 10 } },
      league_3: { settings: { leagueName: 'Workplace Trophy', teams: 12 } },
      league_4: { settings: { leagueName: 'Superflex Showdown', teams: 12 } },
      league_5: { settings: { leagueName: 'Deep Sleeper Dynasty', teams: 14 } },
      league_6: { settings: { leagueName: 'Legacy League', teams: 12 } },
    },
  };

  const importRes = stateSandbox.window.importLeagueBackup(multiBackupPayload);
  eq(importRes.ok, true, 'importLeagueBackup accepts 6-league multi-backup');
  eq(importRes.count, 6, 'Reports 6 leagues imported');

  const batchCall = stateSandbox.fetchCalls.find((c) =>
    c.url.includes('/api/manager/leagues/batch-add'),
  );
  assert(
    batchCall != null,
    'importLeagueBackup asynchronously posts to /api/manager/leagues/batch-add',
  );
  const postedBody = JSON.parse(batchCall.opts.body);
  eq(postedBody.leagues?.length, 6, 'Batch-add payload contains all 6 imported leagues');

  // 3. In-Season Manager State Sandbox: getUnsyncedDraftLeagues & pullDraftLeagues
  const managerStateSandbox = {
    window: {},
    globalThis: {},
    localStorage: (() => {
      const store = new Map();
      // Simulate manifest with 6 draft leagues
      store.set(
        'fantasy_drafter_leagues_manifest',
        JSON.stringify({
          activeLeagueId: 'league_1',
          leagues: [
            { id: 'league_1', name: 'Dynasty Premier' },
            { id: 'league_2', name: 'Redraft High-Roller' },
            { id: 'league_3', name: 'Workplace Trophy' },
            { id: 'league_4', name: 'Superflex Showdown' },
            { id: 'league_5', name: 'Deep Sleeper Dynasty' },
            { id: 'league_6', name: 'Legacy League' },
          ],
        }),
      );
      for (let i = 1; i <= 6; i++) {
        store.set(
          `fantasy_drafter_league_league_${i}`,
          JSON.stringify({
            settings: {
              leagueName: `League ${i}`,
              teams: 12,
              platform: 'manual',
            },
            log: [],
            keepers: [],
          }),
        );
      }
      return {
        getItem: (k) => store.get(k) || null,
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
        clear: () => store.clear(),
      };
    })(),
    document: {
      getElementById: () => null,
      querySelectorAll: () => [],
    },
    getDefaultSeason: () => '2026',
    managerFetchCalls: [],
  };

  managerStateSandbox.fetch = async (url, opts) => {
    managerStateSandbox.managerFetchCalls.push({ url, opts });
    if (url.includes('/api/manager/leagues/batch-add')) {
      return {
        ok: true,
        json: async () => ({ ok: true, count: 6 }),
      };
    }
    if (url.includes('/api/manager/leagues')) {
      return {
        ok: true,
        json: async () => ({
          ok: true,
          leagues: [
            { id: 'league_1', name: 'Dynasty Premier', platform: 'manual' },
            { id: 'league_demo_sleeper', name: 'Demo Sleeper', platform: 'sleeper' },
          ],
        }),
      };
    }
    return { ok: true, json: async () => ({ ok: true }) };
  };

  managerStateSandbox.window = managerStateSandbox;
  managerStateSandbox.globalThis = managerStateSandbox;
  vm.createContext(managerStateSandbox);

  const managerStateCode = readFileSync('js/roster-manager-state.js', 'utf8');
  vm.runInContext(managerStateCode, managerStateSandbox);

  assert(
    typeof managerStateSandbox.inSeasonManager.getUnsyncedDraftLeagues === 'function',
    'Exports getUnsyncedDraftLeagues on inSeasonManager',
  );
  assert(
    typeof managerStateSandbox.inSeasonManager.pullDraftLeagues === 'function',
    'Exports pullDraftLeagues on inSeasonManager',
  );

  // Initially 1 league matches (league_1), so 5 should be unsynced
  managerStateSandbox.inSeasonState.leagues = [
    { id: 'league_1', name: 'Dynasty Premier', platform: 'manual' },
  ];
  const unsynced = managerStateSandbox.inSeasonManager.getUnsyncedDraftLeagues();
  eq(unsynced.length, 5, 'getUnsyncedDraftLeagues identifies 5 un-pulled draft leagues');

  // Verify passing explicit manifest snapshot
  const customManifest = {
    leagues: [
      { id: 'custom_1', name: 'Custom League 1' },
      { id: 'custom_2', name: 'Custom League 2' },
    ],
  };
  const unsyncedCustom =
    managerStateSandbox.inSeasonManager.getUnsyncedDraftLeagues(customManifest);
  eq(unsyncedCustom.length, 2, 'getUnsyncedDraftLeagues accepts explicit manifest snapshot');

  // Test pullDraftLeagues
  await managerStateSandbox.inSeasonManager.pullDraftLeagues();
  const pullCall = managerStateSandbox.managerFetchCalls.find((c) =>
    c.url.includes('/api/manager/leagues/batch-add'),
  );
  assert(pullCall != null, 'pullDraftLeagues dispatches batch-add to server');

  // 4. In-Season UI Sandbox: Draft Banner & Onboarding Detection
  const managerUiSandbox = {
    window: {},
    globalThis: {},
    localStorage: managerStateSandbox.localStorage,
    document: {
      head: {
        elements: [],
        appendChild(el) {
          this.elements.push(el);
          el.parentNode = this;
          if (el.tagName === 'LINK') {
            queueMicrotask(() => {
              if (el.dataset) el.dataset.loaded = 'true';
              el.dispatchEvent?.('load');
            });
          }
          return el;
        },
        removeChild(el) {
          const idx = this.elements.indexOf(el);
          if (idx !== -1) this.elements.splice(idx, 1);
          el.parentNode = null;
          return el;
        },
      },
      getElementById: () => null,
      querySelector(sel) {
        if (sel?.includes('css/manager-views.css')) {
          return this.head.elements.find((e) => e.href?.includes('css/manager-views.css')) || null;
        }
        return null;
      },
      querySelectorAll: () => [],
      createElement(tag) {
        return {
          tagName: tag.toUpperCase(),
          dataset: {},
          listeners: {},
          addEventListener(evt, fn) {
            if (!this.listeners[evt]) this.listeners[evt] = [];
            this.listeners[evt].push(fn);
          },
          removeEventListener(evt, fn) {
            if (this.listeners[evt]) {
              this.listeners[evt] = this.listeners[evt].filter((f) => f !== fn);
            }
          },
          dispatchEvent(evt) {
            for (const listener of this.listeners[evt] || []) listener();
          },
        };
      },
    },
    inSeasonState: {
      currentView: 'leagues',
      activeLeagueId: 'league_1',
      leagues: [{ id: 'league_1', name: 'Dynasty Premier', platform: 'manual' }],
    },
    inSeasonManager: managerStateSandbox.inSeasonManager,
    getLeagueList: () => [{ id: 'league_1', name: 'Dynasty Premier' }],
  };

  managerUiSandbox.window = managerUiSandbox;
  managerUiSandbox.globalThis = managerUiSandbox;
  vm.createContext(managerUiSandbox);

  const managerUiCode = readFileSync('js/roster-manager-ui.js', 'utf8');
  vm.runInContext(managerUiCode, managerUiSandbox);

  assert(
    typeof managerUiSandbox.pullAllDraftLeagues === 'function',
    'Exports pullAllDraftLeagues action handler',
  );
  assert(
    typeof managerUiSandbox.pullSingleDraftLeague === 'function',
    'Exports pullSingleDraftLeague action handler',
  );
  assert(
    typeof managerUiSandbox.syncDraftBoardRoster === 'function',
    'Exports syncDraftBoardRoster action handler',
  );

  const leaguesViewHtml = managerUiSandbox.renderLeaguesView();
  assert(
    leaguesViewHtml.includes('5 Draft Window Leagues Detected'),
    'Onboarding reports only five unsynced draft leagues',
  );
  assert(
    leaguesViewHtml.includes('Pull from Draft Window'),
    'Onboarding offers draft league import',
  );
  const pullButton = [
    ...leaguesViewHtml.matchAll(/<button\b[^>]*onclick="([^"]+)"[^>]*>([\s\S]*?)<\/button>/g),
  ].find(([, , text]) => text.includes('Pull All'));
  assert(pullButton, 'Unsynced draft leagues have a pull-all action');
  const callsBeforeClick = managerStateSandbox.managerFetchCalls.length;
  managerUiSandbox.alert = () => {};
  managerUiSandbox.clickedButton = { disabled: false, textContent: 'Pull All' };
  await vm.runInContext(
    `(function () { return ${pullButton[1]}; }).call(clickedButton)`,
    managerUiSandbox,
  );
  assert(
    managerStateSandbox.managerFetchCalls.length > callsBeforeClick,
    'Rendered pull-all action submits a batch to the manager',
  );
  assert(
    !managerUiSandbox.clickedButton.disabled,
    'Pull-all action re-enables its button after completion',
  );

  // Save the real setup UI and observe the registration payload and subsequent sync target.
  const setupElements = new Map();
  function setupElement(id) {
    if (!setupElements.has(id)) {
      setupElements.set(id, {
        value: id === 'setup_team_count' ? '12' : id === 'setup_rounds_count' ? '25' : '',
        innerHTML: '',
        textContent: '',
        style: {},
        classList: { add: () => {}, remove: () => {}, contains: () => false },
        addEventListener: () => {},
      });
    }
    return setupElements.get(id);
  }
  const registrationCalls = [];
  const syncTargets = [];
  const setupStore = new Map([
    [
      'fantasy_drafter_leagues_manifest',
      JSON.stringify({
        activeLeagueId: 'draft_apex',
        leagues: [{ id: 'draft_apex', name: 'Apex Dynasty SF 6-Pack' }],
      }),
    ],
  ]);
  const setupSandbox = {
    document: {
      readyState: 'loading',
      title: '',
      getElementById: setupElement,
      addEventListener: () => {},
    },
    localStorage: {
      getItem: (key) => setupStore.get(key) ?? null,
      setItem: (key, value) => setupStore.set(key, String(value)),
      removeItem: (key) => setupStore.delete(key),
    },
    inSeasonManager: {
      fetchLeagues: async () => ({ ok: true }),
      syncLeague: async (id) => {
        syncTargets.push(id);
        return { ok: true };
      },
    },
    fetch: async (url, opts) => {
      registrationCalls.push({ url, opts });
      return { ok: true, json: async () => ({ ok: true }) };
    },
  };
  setupSandbox.window = setupSandbox;
  setupSandbox.globalThis = setupSandbox;
  vm.createContext(setupSandbox);
  for (const script of ['draft-logic.js', 'js/draft-state.js', 'js/draft-ui.js']) {
    vm.runInContext(readFileSync(script, 'utf8'), setupSandbox);
  }
  setupSandbox.openLeagueSetup();
  for (const [id, value] of Object.entries({
    setup_league_name: 'Apex Dynasty SF 6-Pack',
    setup_team_count: '12',
    setup_mode_select: 'snake',
    setup_leaguetype_select: 'dynasty',
    setup_scoring_select: 'half',
    setup_qb_select: 'sf',
    setup_max_keepers: '2',
    setup_platform_select: 'sleeper',
    setup_platform_league_id: 'sleeper-567',
    setup_platform_user_id: 'team-1',
    setup_season: '2026',
    setup_roster_qb: '1',
    setup_roster_rb: '2',
    setup_roster_wr: '3',
    setup_roster_te: '1',
    setup_roster_flex: '1',
    setup_roster_superflex: '1',
    setup_roster_k: '0',
    setup_roster_dst: '0',
    setup_roster_bench: '10',
  }))
    setupElement(id).value = value;
  setupSandbox.saveLeagueSetup();
  await new Promise((resolve) => setImmediate(resolve));
  eq(
    registrationCalls[0]?.url,
    '/api/manager/leagues/add',
    'Saving draft setup registers the league with the manager',
  );
  const registration = JSON.parse(registrationCalls[0]?.opts.body ?? '{}');
  eq(registration.id, 'draft_apex', 'Registration uses the active draft league identity');
  eq(
    registration.settings.platformLeagueId,
    'sleeper-567',
    'Registration includes provider league identifier',
  );
  eq(
    registration.draft_state,
    undefined,
    'Provider draft setup registration omits draft_state to preserve provider snapshots per B6',
  );
  eq(syncTargets, [], 'Saving provider settings does not require an online roster resync');

  // Manual draft setup registration includes draft_state with settings and log
  setupElement('setup_platform_select').value = 'manual';
  setupSandbox.saveLeagueSetup();
  await new Promise((resolve) => setImmediate(resolve));
  const manualReg = JSON.parse(registrationCalls[1]?.opts.body ?? '{}');
  eq(
    manualReg.draft_state?.settings?.leagueName,
    'Apex Dynasty SF 6-Pack',
    'Manual registration includes draft settings for roster ingestion',
  );
  assert(
    Array.isArray(manualReg.draft_state?.log),
    'Manual registration includes draft log for roster ingestion',
  );
} finally {
  rmSync(TEST_DIR, { recursive: true, force: true });
}

const success = finishSuite('Draft Window to In-Season Manager League Import & Sync');
if (!success) {
  process.exit(1);
}
