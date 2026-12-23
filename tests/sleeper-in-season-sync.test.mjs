// Test Suite for Sleeper In-Season Sync, ID Extraction, Player Resolution, and UI Handlers
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assert, eq, finishSuite, printSuiteHeader, resetFailures } from './test-helper.mjs';

resetFailures();
printSuiteHeader('Sleeper In-Season League Sync & Player Resolution');

const tempDir = mkdtempSync(join(tmpdir(), 'fantasy-sleeper-sync-'));
const TEST_DB = join(tempDir, 'sleeper.db');
try {
  const pyRunner = (script) => {
    const output = execFileSync(process.execPath ? 'python' : 'python3', ['-c', script], {
      encoding: 'utf-8',
      env: { ...process.env, TEST_DB },
    });
    return JSON.parse(output.trim());
  };

  // 1. Sleeper ID Extraction Tests (raw, prefixed, web URL, app URL)
  const idExtractionScript = `
import json, sys, os
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr

ids = [
    mgr.extract_sleeper_league_id("1125219984928374784"),
    mgr.extract_sleeper_league_id("sleeper_1125219984928374784"),
    mgr.extract_sleeper_league_id("https://sleeper.com/leagues/1125219984928374784"),
    mgr.extract_sleeper_league_id("https://sleeper.app/leagues/1222367201336508416/matchup"),
    mgr.extract_sleeper_league_id("invalid_id")
]

print(json.dumps({
    "ids": ids
}))
`;

  const res1 = pyRunner(idExtractionScript);
  eq(res1.ids[0], '1125219984928374784', 'Extracts raw numeric Sleeper league ID');
  eq(res1.ids[1], '1125219984928374784', 'Extracts ID from sleeper_ prefixed string');
  eq(res1.ids[2], '1125219984928374784', 'Extracts ID from sleeper.com URL');
  eq(res1.ids[3], '1222367201336508416', 'Extracts ID from sleeper.app URL with subpaths');

  // 2. Sleeper Player ID & Defense Resolution
  const playerResolutionScript = `
import json, sys, os
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr
mgr._SLEEPER_PLAYERS_CACHE = {
    "4984": {"full_name": "Josh Allen", "position": "QB", "team": "BUF"},
    "BAL": {"full_name": "Baltimore Ravens", "position": "DEF", "team": "BAL"},
}

mgr.load_players_data()
sp_dict = mgr.load_sleeper_players()

# Test 4984 (Josh Allen)
josh_entry = sp_dict.get("4984", {})
josh_name = josh_entry.get("full_name") or josh_entry.get("name")
josh_consensus = mgr.get_player_by_name(josh_name) if josh_name else None

# Test Defense BAL (Baltimore Ravens)
bal_entry = sp_dict.get("BAL", {})
bal_name = bal_entry.get("full_name") or f"{bal_entry.get('first_name', '')} {bal_entry.get('last_name', '')}".strip()
bal_consensus = mgr.get_player_by_name(bal_name) if bal_name else None

print(json.dumps({
    "has_sleeper_dict": len(sp_dict) > 0,
    "josh_name": josh_name,
    "josh_team": josh_entry.get("team"),
    "josh_has_consensus": josh_consensus is not None,
    "josh_bye": josh_consensus.get("bye") if josh_consensus else None,
    "bal_name": bal_name,
    "bal_has_consensus": bal_consensus is not None,
    "bal_pos": bal_consensus.get("pos") if bal_consensus else None
}))
`;

  const res2 = pyRunner(playerResolutionScript);
  assert(res2.has_sleeper_dict, 'Sleeper player dictionary loaded successfully');
  eq(res2.josh_name, 'Josh Allen', 'Sleeper ID 4984 resolves to Josh Allen');
  eq(res2.josh_team, 'BUF', 'Josh Allen team is BUF');
  assert(res2.josh_has_consensus, 'Josh Allen matches consensus dataset');
  eq(res2.josh_bye, 7, 'Josh Allen has consensus bye week 7');
  eq(res2.bal_name, 'Baltimore Ravens', 'Sleeper ID BAL resolves to Baltimore Ravens');
  assert(res2.bal_has_consensus, 'Baltimore Ravens matches consensus dataset');
  eq(res2.bal_pos, 'DST', 'Baltimore Ravens maps to DST position');

  // 3. Database Persistence & Target League In-Place Update
  const dbSyncScript = `
import json, sys, os
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr

db = os.environ["TEST_DB"]
mgr.init_db(db)

# Create pre-existing league entry as if created from League Setup modal
target_lid = "league_custom_sleeper"
mgr.save_league(
    league_id=target_lid,
    platform="sleeper",
    name="My Sleeper League",
    season="2026",
    settings={"platformLeagueId": "1354636057651445760", "scoring": "half", "teams": 12},
    my_team_id="DougC95",
    db_path=db
)

# Stub every Sleeper API response; unexpected URLs fail without touching the network.
import io
from urllib.parse import urlparse
mgr._SLEEPER_PLAYERS_CACHE = {
    "4984": {"full_name": "Josh Allen", "position": "QB", "team": "BUF"},
    "BAL": {"full_name": "Baltimore Ravens", "position": "DEF", "team": "BAL"},
    "9228": {"full_name": "Bryce Young", "position": "QB", "team": "CAR"},
}
league_id = "1354636057651445760"
payloads = {
    f"/v1/league/{league_id}": {
        "name": "Fixture Sleeper League", "season": "2026", "total_rosters": 12,
        "roster_positions": ["QB", "DEF", "BN"], "scoring_settings": {"rec": 0.5},
    },
    f"/v1/league/{league_id}/users": [
        {"user_id": f"user_{i}", "display_name": "DougC95" if i == 3 else f"Owner {i}"}
        for i in range(1, 13)
    ],
    f"/v1/league/{league_id}/rosters": [
        {
            "roster_id": i, "owner_id": f"user_{i}",
            "starters": ["4984", "BAL"], "players": ["4984", "BAL", "9228"],
            "settings": {"wins": i, "losses": 12 - i, "fpts": 1000 + i},
        }
        for i in range(1, 13)
    ],
}
def fixture_urlopen(request, **kwargs):
    url = request.full_url
    assert url.startswith("https://api.sleeper.app"), url
    path = urlparse(url).path
    assert path in payloads, url
    return io.BytesIO(json.dumps(payloads[path]).encode("utf-8"))
mgr.urllib.request.urlopen = fixture_urlopen

# Perform sync targeting this existing league
sync_res = mgr.sync_sleeper_league(
    "1354636057651445760",
    my_username="DougC95",
    target_league_id=target_lid,
    db_path=db
)

leagues_after = mgr.get_leagues(db_path=db)
target_after = next(lg for lg in leagues_after if lg["id"] == target_lid)
snaps = mgr.get_roster_snapshots(target_lid, db_path=db)
my_team = next((r for r in snaps if str(r["team_id"]) == str(target_after.get("my_team_id"))), None)

print(json.dumps({
    "sync_ok": sync_res.get("ok"),
    "target_id": target_after["id"],
    "preserved_scoring": target_after["settings"].get("scoring"),
    "teams_synced": len(snaps),
    "my_team_found": my_team is not None,
    "my_team_owner": my_team.get("owner_name") if my_team else None,
    "starters_count": len(my_team.get("starters", [])) if my_team else 0,
    "starter_names": [p["name"] for p in my_team["starters"]] if my_team else [],
    "bench_names": [p["name"] for p in my_team["bench"]] if my_team else [],
    "my_team_wins": my_team["wins"] if my_team else None,
    "has_named_starters": all(
        isinstance(p, dict) and not p.get("name", "").isdigit()
        for p in (my_team.get("starters", []) if my_team else [])
    ),
    "all_have_slots": all(
        bool(p.get("slot"))
        for p in (my_team.get("starters", []) if my_team else [])
    ),
    "qb_first": (my_team.get("starters", [])[0].get("slot") == "QB") if (my_team and len(my_team.get("starters", [])) > 0) else False
}))
`;

  const res3 = pyRunner(dbSyncScript);
  assert(res3.sync_ok, 'sync_sleeper_league executes successfully');
  eq(res3.target_id, 'league_custom_sleeper', 'Preserves target league ID in SQLite');
  eq(res3.preserved_scoring, 'half', 'Preserves custom settings during in-place league update');
  eq(res3.teams_synced, 12, 'Synced all 12 teams in Sleeper league');
  assert(res3.my_team_found, 'Matched user team by username');
  eq(res3.my_team_owner, 'DougC95', 'User team owner matched to DougC95');
  eq(res3.starters_count, 2, 'Both fixture starters persisted');
  eq(
    res3.starter_names,
    ['Josh Allen', 'Baltimore Ravens'],
    'Starter IDs resolve to QB and defense names',
  );
  eq(res3.bench_names, ['Bryce Young'], 'Unstarted player is persisted on the bench');
  eq(res3.my_team_wins, 3, 'Fixture standings persist for the matched team');
  assert(
    res3.has_named_starters,
    'All starters resolved to real player names, no bare numeric IDs',
  );
  assert(res3.all_have_slots, 'All Sleeper starters have slot attribute populated');
  assert(res3.qb_first, 'Sleeper starters are sorted with QB in lead position');

  // 4. Client State & UI Integration
  const clientUiScript = execFileSync(
    process.execPath,
    [
      '-e',
      `
  const fs = require('fs');
  const vm = require('vm');
  const sandbox = {
    window: {},
    globalThis: {},
    document: {
      querySelectorAll: () => [],
      getElementById: () => null,
      querySelector: () => null
    },
    localStorage: { getItem: () => null, setItem: () => {} },
    fetch: async () => ({ ok: true, json: async () => ({ ok: true, leagues: [] }) })
  };
  vm.createContext(sandbox);
  const codeState = fs.readFileSync('js/roster-manager-state.js', 'utf8');
  vm.runInContext(codeState, sandbox);
  const codeUi = fs.readFileSync('js/roster-manager-ui.js', 'utf8');
  vm.runInContext(codeUi, sandbox);

  const mgr = sandbox.window.inSeasonManager;
  console.log(JSON.stringify({
    hasSyncLeague: typeof mgr.syncLeague === 'function',
    hasRefreshActive: typeof sandbox.window.refreshActiveManagerView === 'function',
    hasSyncManagerLeague: typeof sandbox.window.syncManagerLeague === 'function',
    hasSyncDirectSleeperLeague: typeof sandbox.window.syncDirectSleeperLeague === 'function',
    hasImportDiscovered: typeof sandbox.window.importDiscoveredSleeperLeague === 'function'
  }));
`,
    ],
    { encoding: 'utf-8' },
  );

  const res4 = JSON.parse(clientUiScript.trim());
  assert(res4.hasSyncLeague, 'inSeasonManager.syncLeague is defined');
  assert(res4.hasRefreshActive, 'window.refreshActiveManagerView is defined');
  assert(res4.hasSyncManagerLeague, 'window.syncManagerLeague is defined');
  assert(res4.hasSyncDirectSleeperLeague, 'window.syncDirectSleeperLeague is defined');
  assert(res4.hasImportDiscovered, 'window.importDiscoveredSleeperLeague is defined');

  // 5. Phase 3 R16a Real Sleeper Sync Boundary & Persistence
  const preparedSleeperScript = `
import json, sys, os
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr

db = os.environ["TEST_DB"]
bad_res = mgr.sync_sleeper_league("invalid_id", db_path=db)
bad_ok = (not bad_res.get("ok"))

def mock_urlopen(req, timeout=10):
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
        return DummyResp(json.dumps([{"user_id": "u1", "display_name": "owner_alpha"}]))
    elif url.endswith("/rosters"):
        return DummyResp(json.dumps([{
            "roster_id": 1,
            "owner_id": "u1",
            "starters": ["4984"],
            "players": ["4984"],
            "settings": {"wins": 5, "losses": 2, "fpts": 120, "fpts_decimal": 50}
        }]))
    else:
        return DummyResp(json.dumps({
            "name": "Live Sleeper League",
            "season": "2026",
            "total_rosters": 12,
            "roster_positions": ["QB", "BN"]
        }))

orig_url = mgr.urllib.request.urlopen
mgr.urllib.request.urlopen = mock_urlopen
try:
    sync_res = mgr.sync_sleeper_league("1125219984928374784", my_username="owner_alpha", db_path=db)
finally:
    mgr.urllib.request.urlopen = orig_url

leagues = mgr.get_leagues(db_path=db)
saved_lg = next((lg for lg in leagues if lg["id"] == "sleeper_1125219984928374784"), None)

print(json.dumps({
    "bad_ok": bad_ok,
    "sync_ok": sync_res.get("ok"),
    "my_team_source": sync_res.get("my_team_source"),
    "my_team_id": sync_res.get("my_team_id"),
    "saved_exists": saved_lg is not None,
    "saved_team_count": saved_lg.get("team_count") if saved_lg else 0,
}))
`;
  const res5 = pyRunner(preparedSleeperScript);
  assert(
    res5.bad_ok,
    'R16a: sync_sleeper_league returns error on invalid ID without transport error',
  );
  assert(
    res5.sync_ok,
    'R16a: sync_sleeper_league successfully completes through real fetch/persist boundary',
  );
  eq(res5.my_team_source, 'platform', 'R16a: Single matching user resolves to platform ownership');
  eq(res5.my_team_id, '1', 'R16a: Resolved team ID matches single matching roster ID');
  assert(res5.saved_exists, 'R16a: Saved league exists in SQLite store');
  eq(res5.saved_team_count, 1, 'R16a: Saved league has 1 synced team');

  // Scenario 6 (C2): Native Sleeper settings.type=2 survives fetch/persist and resolves neutral-name ordinary roster to dynasty
  const c2DynastyScript = `
import json, os, sys
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr

db = os.environ["TEST_DB"]
mgr.DATA_DIR = os.path.dirname(db)
mgr.PLAYERS_JSON = os.path.join(mgr.DATA_DIR, "dynasty-players.json")
with open(mgr.PLAYERS_JSON, "w", encoding="utf-8") as f:
    json.dump({"players": [{"name": "Josh Allen", "pos": "QB", "team": "BUF"}]}, f)
with open(os.path.join(mgr.DATA_DIR, "sleeper_players_cache.json"), "w", encoding="utf-8") as f:
    json.dump({"4984": {"full_name": "Josh Allen", "position": "QB", "team": "BUF"}}, f)
mgr.invalidate_player_dataset()

class DummyResp:
    def __init__(self, data_str):
        self.data_str = data_str
    def read(self):
        return self.data_str.encode('utf-8')
    def __enter__(self):
        return self
    def __exit__(self, exc_type, exc_val, exc_tb):
        pass

def mock_dynasty_urlopen(req, timeout=10):
    url = req.full_url if hasattr(req, 'full_url') else str(req)
    if "/users" in url:
        return DummyResp(json.dumps([
            {"user_id": "u_dyn", "display_name": "DynastyOwner", "metadata": {"team_name": "Dynasty Team"}}
        ]))
    elif "/rosters" in url:
        return DummyResp(json.dumps([{
            "roster_id": 1,
            "owner_id": "u_dyn",
            "starters": ["4984"],
            "players": ["4984"],
            "settings": {"wins": 3, "losses": 1, "fpts": 95, "fpts_decimal": 20}
        }]))
    else:
        return DummyResp(json.dumps({
            "league_id": "999888777666",
            "name": "The Ordinary League",
            "season": "2026",
            "total_rosters": 10,
            "status": "in_season",
            "settings": {"type": 2},
            "scoring_settings": {"rec": 1.0},
            "roster_positions": ["QB", "RB", "RB", "WR", "WR", "TE", "FLEX", "BN"]
        }))

orig_url = mgr.urllib.request.urlopen
mgr.urllib.request.urlopen = mock_dynasty_urlopen
try:
    prep_res = mgr.fetch_sleeper_league("999888777666", my_username="DynastyOwner")
    sync_res = mgr.sync_sleeper_league("999888777666", my_username="DynastyOwner", db_path=db)
finally:
    mgr.urllib.request.urlopen = orig_url

leagues = mgr.get_leagues(db_path=db)
saved_dyn = next((lg for lg in leagues if lg["id"] == "sleeper_999888777666"), None)

is_dyn = mgr.is_dynasty_league(saved_dyn) if saved_dyn else False
fmt_key = mgr.get_league_format_key(saved_dyn) if saved_dyn else None

print(json.dumps({
    "prep_type": prep_res.settings.get("type"),
    "saved_type": saved_dyn.get("settings", {}).get("type") if saved_dyn else None,
    "is_dynasty": is_dyn,
    "format_key": fmt_key,
}))
`;
  const res6 = pyRunner(c2DynastyScript);
  eq(
    res6.prep_type,
    2,
    'C2: fetch_sleeper_league preserves native settings.type=2 in prepared settings',
  );
  eq(res6.saved_type, 2, 'C2: settings.type=2 survives SQLite persistence');
  eq(
    res6.is_dynasty,
    true,
    'C2: Neutral-name ordinary roster league is recognized as dynasty from persisted type=2',
  );
  eq(
    res6.format_key,
    'dyn_1qb',
    'C2: Neutral-name ordinary roster league resolves to dyn_1qb format key',
  );

  // Test 7: Sleeper team identity heals from poisoned numeric username/slot using platformUserId
  const sleeperTeamHealScript = `
import json, os, sys
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr

db = os.environ["TEST_DB"]
mgr.DATA_DIR = os.path.dirname(db)
mgr.PLAYERS_JSON = os.path.join(mgr.DATA_DIR, "heal-players.json")
with open(mgr.PLAYERS_JSON, "w", encoding="utf-8") as f:
    json.dump({"players": [{"name": "Josh Allen", "pos": "QB", "team": "BUF"}]}, f)
with open(os.path.join(mgr.DATA_DIR, "sleeper_players_cache.json"), "w", encoding="utf-8") as f:
    json.dump({"4984": {"full_name": "Josh Allen", "position": "QB", "team": "BUF"}}, f)
mgr.invalidate_player_dataset()
mgr.init_db(db)

# Simulate a Sleeper league whose my_team_id and settings.username were previously
# poisoned with draft slot '2', while platformUserId holds the actual Sleeper username.
mgr.save_league(
    league_id="lg_sleeper_heal",
    platform="sleeper",
    name="Healed Sleeper Dynasty",
    season="2026",
    settings={
        "platformLeagueId": "777888999000",
        "slot": 2,
        "username": "2",
        "platformUserId": "RealOwner95",
    },
    my_team_id="2",
    my_team_source="user",
    db_path=db,
)

class DummyResp:
    def __init__(self, payload):
        self.payload = payload.encode("utf-8")
    def read(self):
        return self.payload
    def __enter__(self):
        return self
    def __exit__(self, *args):
        pass

def mock_heal_urlopen(req, timeout=10):
    url = req.full_url if hasattr(req, "full_url") else str(req)
    if "/users" in url:
        return DummyResp(json.dumps([
            {"user_id": "u_other", "username": "OtherPerson", "display_name": "OtherPerson", "metadata": {"team_name": "Wrong Team"}},
            {"user_id": "u_real", "username": "RealOwner95", "display_name": "RealOwner95", "metadata": {"team_name": "My Real Team"}},
        ]))
    elif "/rosters" in url:
        return DummyResp(json.dumps([
            {"roster_id": 2, "owner_id": "u_other", "starters": ["4984"], "players": ["4984"], "settings": {"wins": 1, "losses": 5, "fpts": 50}},
            {"roster_id": 6, "owner_id": "u_real", "starters": ["4984"], "players": ["4984"], "settings": {"wins": 6, "losses": 0, "fpts": 120}},
        ]))
    return DummyResp(json.dumps({
        "league_id": "777888999000",
        "name": "Healed Sleeper Dynasty",
        "season": "2026",
        "total_rosters": 12,
        "status": "in_season",
        "settings": {"type": 2},
        "scoring_settings": {"rec": 0.5},
        "roster_positions": ["QB", "BN"],
    }))

orig_url = mgr.urllib.request.urlopen
mgr.urllib.request.urlopen = mock_heal_urlopen
try:
    lg = next(l for l in mgr.get_leagues(db_path=db) if l["id"] == "lg_sleeper_heal")
    prep = mgr.fetch_single_league(lg)
    persisted = mgr.persist_prepared_sync(prep, db_path=db)
finally:
    mgr.urllib.request.urlopen = orig_url

healed = next(l for l in mgr.get_leagues(db_path=db) if l["id"] == "lg_sleeper_heal")
tv = mgr.get_team_view_data("lg_sleeper_heal", db_path=db)

print(json.dumps({
    "ok": persisted.get("ok"),
    "my_team_id": healed.get("my_team_id"),
    "my_team_source": healed.get("my_team_source"),
    "stored_username": healed.get("settings", {}).get("username"),
    "tv_team_id": tv.get("team_id"),
    "tv_team_name": tv.get("team_name"),
}))
`;
  const res7 = pyRunner(sleeperTeamHealScript);
  eq(res7.ok, true, 'Sleeper league sync succeeds during team healing');
  eq(
    res7.my_team_id,
    '6',
    'Sleeper sync resolves platformUserId to actual roster_id 6 instead of poisoned slot 2',
  );
  eq(res7.my_team_source, 'platform', 'Healed Sleeper league updates my_team_source to platform');
  eq(res7.stored_username, 'RealOwner95', 'Poisoned numeric username is replaced with RealOwner95');
  eq(res7.tv_team_id, '6', 'Team View displays healed roster_id 6');
  eq(res7.tv_team_name, 'My Real Team', 'Team View displays the user owned team name');
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}

const success = finishSuite('Sleeper In-Season League Sync & Player Resolution');
if (!success) {
  process.exit(1);
}
