// Test Suite for Waivers & Market Radar, Need Matching Tiers, Watchlist, and Positional Depth Rooms
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import vm from 'node:vm';
import { assert, eq, finishSuite, printSuiteHeader, resetFailures } from './test-helper.mjs';

resetFailures();
printSuiteHeader('Waivers & Market Radar, Need Matching & Team Rooms');

const tempDir = mkdtempSync(join(tmpdir(), 'fantasy-waivers-market-'));
const TEST_DB = join(tempDir, 'waivers.db');
try {
  const pyRunner = (script, watchlistPlayer = '') => {
    const output = execFileSync(process.execPath ? 'python' : 'python3', ['-c', script], {
      encoding: 'utf-8',
      env: { ...process.env, TEST_DB, WATCHLIST_PLAYER: watchlistPlayer },
    });
    return JSON.parse(output.trim());
  };

  // 1. Availability Exclusion & Roster Protection
  const availabilityScript = `
import json, sys, os
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr

mgr.init_db(os.environ["TEST_DB"])
mgr.seed_demo_data(db_path=os.environ["TEST_DB"])

waivers = mgr.get_waiver_matrix(limit=50, db_path=os.environ["TEST_DB"])
leagues = mgr.get_leagues(db_path=os.environ["TEST_DB"])

# Get all rostered players across all leagues
conn = mgr.get_db_connection(os.environ["TEST_DB"])
cur = conn.execute("SELECT league_id, starters_json, bench_json FROM roster_snapshots")
rostered_by_league = {}
for row in cur.fetchall():
    lid = row["league_id"]
    if lid not in rostered_by_league:
        rostered_by_league[lid] = set()
    s_list = json.loads(row["starters_json"])
    b_list = json.loads(row["bench_json"])
    for p in s_list + b_list:
        if isinstance(p, dict) and p.get("name"):
            rostered_by_league[lid].add(mgr.normalize_name(p["name"]))
conn.close()

# Verify that no waiver recommendation claims availability in a league where the player is rostered
violations = []
for w in waivers:
    norm_name = mgr.normalize_name(w["name"])
    for avail in w.get("available_in", []):
        lid = avail["league_id"]
        if norm_name in rostered_by_league.get(lid, set()):
            violations.append(f"{w['name']} marked available in {lid} but is rostered!")
qb = {"name": "Test QB", "pos": "QB", "dynSF": 15, "dyn1QB": 65, "redraft": 40}
rank_sf, score_sf = mgr.calculate_player_rank_and_score(qb, "dyn_sf")
rank_1qb, score_1qb = mgr.calculate_player_rank_and_score(qb, "dyn_1qb")
rank_red, score_red = mgr.calculate_player_rank_and_score(qb, "red_ppr")
waivers_with_needs = mgr.get_waiver_matrix(needs_only=True, limit=50, db_path=os.environ["TEST_DB"])
types_found = {m["type"] for w in waivers_with_needs for m in w.get("need_matches", [])}

print(json.dumps({
    "ok": len(violations) == 0,
    "violations": violations,
    "waiver_count": len(waivers),
    "first_player": waivers[0] if waivers else None,
    "format": {
        "sf": {"rank": rank_sf, "score": score_sf},
        "one_qb": {"rank": rank_1qb, "score": score_1qb},
        "redraft": {"rank": rank_red, "score": score_red}
    },
    "needs": {
        "count": len(waivers_with_needs),
        "types_found": list(types_found),
        "all_have_matches": all(w.get("need_matches") for w in waivers_with_needs),
        "sample_match": waivers_with_needs[0]["need_matches"][0] if waivers_with_needs and waivers_with_needs[0].get("need_matches") else None
    }
}))
`;

  const res1 = pyRunner(availabilityScript);
  assert(res1.ok, 'No rostered player is marked available on waivers');
  eq(res1.violations.length, 0, 'Zero availability violations');
  assert(res1.waiver_count > 0, 'Waiver matrix produces candidates');

  // 2. Format-Aware Scoring & Dynamic Ranking
  const res2 = res1.format;
  eq(res2.sf.rank, 15, 'Dynasty SF rank is 15');
  eq(res2.one_qb.rank, 65, 'Dynasty 1QB rank is 65');
  eq(res2.redraft.rank, 40, 'Redraft rank uses the fixture redraft value');
  assert(res2.sf.score > res2.one_qb.score, 'QB has higher score in Superflex than 1QB');
  assert(res2.sf.score >= 0 && res2.sf.score <= 100, 'Score is normalized within 0-100');

  // 3. Need Matching Tiers (Injury, Bye, Upgrade, Handcuff, Empty Slot)
  const res3 = res1.needs;
  assert(res3.count > 0, 'Found waiver recommendations with need matches');
  assert(res3.all_have_matches, 'Every needs-only candidate has a matching team need');
  assert(
    res3.types_found.some((t) =>
      ['INJURY_SUB', 'UPGRADE', 'BYE_FILLER', 'HANDCUFF', 'EMPTY_SLOT'].includes(t),
    ),
    'Matches at least one authentic need tier (Injury, Upgrade, Bye, Handcuff, Empty Slot)',
  );
  assert(res3.sample_match?.icon != null, 'Need match has icon');
  assert(res3.sample_match?.tag != null, 'Need match has tag explanation');

  // 4. Waiver Watchlist & Note Persistence
  const watchlistScript = `
import json, sys, os
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr
player_name = os.environ["WATCHLIST_PLAYER"]
player_key = mgr.normalize_name(player_name)

# 1. Add to watchlist
add_res = mgr.toggle_watchlist_item(player_name, note="Target if starter sits", db_path=os.environ["TEST_DB"])
wl1 = mgr.get_watchlist(db_path=os.environ["TEST_DB"])

# 2. Update note
note_res = mgr.save_watchlist_note(player_name, "Bid $18 FAAB week 4", db_path=os.environ["TEST_DB"])
wl2 = mgr.get_watchlist(db_path=os.environ["TEST_DB"])

# 3. Check waiver matrix reflects watchlist
matrix_wl = mgr.get_waiver_matrix(watchlist_only=True, db_path=os.environ["TEST_DB"])
watchlisted_item = next((w for w in matrix_wl if mgr.normalize_name(w["name"]) == player_key), None)

# 4. Remove from watchlist
del_res = mgr.toggle_watchlist_item(player_name, db_path=os.environ["TEST_DB"])
wl3 = mgr.get_watchlist(db_path=os.environ["TEST_DB"])

print(json.dumps({
    "add_res": add_res,
    "wl1": wl1,
    "wl2": wl2,
    "watchlisted_item": watchlisted_item,
    "player_key": player_key,
    "del_res": del_res,
    "wl3": wl3
}))
`;

  const res4 = pyRunner(watchlistScript, res1.first_player.name);
  eq(res4.add_res.is_watchlisted, true, 'Available player added to watchlist');
  assert(res4.wl1[res4.player_key] != null, 'Normalized player key appears in watchlist');
  eq(res4.wl2[res4.player_key], 'Bid $18 FAAB week 4', 'Watchlist note updated');
  assert(
    res4.watchlisted_item != null,
    'Watched available player remains in the filtered waiver matrix',
  );
  eq(res4.watchlisted_item?.is_watchlisted, true, 'Waiver matrix item marked watchlisted');
  eq(
    res4.watchlisted_item?.watchlist_note,
    'Bid $18 FAAB week 4',
    'Waiver matrix item includes note',
  );
  eq(res4.del_res.is_watchlisted, false, 'Available player toggled off watchlist');
  assert(res4.wl3[res4.player_key] == null, 'Removed player is absent from watchlist map');

  // 5. Team View Positional Room Hierarchy
  const teamRoomsScript = `
import json, sys, os
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr

leagues = mgr.get_leagues(db_path=os.environ["TEST_DB"])
target_league = leagues[0]["id"]
team_data = mgr.get_team_view_data(target_league, db_path=os.environ["TEST_DB"])

pos_rooms = team_data.get("position_rooms", {})

print(json.dumps({
    "has_rooms": len(pos_rooms) > 0,
    "positions": list(pos_rooms.keys()),
    "qb_room": pos_rooms.get("QB", []),
    "rb_room": pos_rooms.get("RB", [])
}))
`;

  const res5 = pyRunner(teamRoomsScript);
  assert(res5.has_rooms, 'Team view provides position rooms');
  assert(res5.positions.includes('QB'), 'Includes QB room');
  assert(res5.positions.includes('RB'), 'Includes RB room');
  assert(res5.qb_room.length > 0, 'Selected seeded team has a QB room');
  eq(res5.qb_room[0].room_depth, 1, 'Top QB has room depth #1');
  eq(res5.qb_room[0].is_starter, true, 'First QB in the room starts');

  // 6. Frontend State & UI Sandbox Verification
  const ctx = {
    window: {},
    document: {
      getElementById: () => null,
      querySelectorAll: () => [],
    },
    localStorage: {
      _data: {},
      getItem(key) {
        return this._data[key] ?? null;
      },
      setItem(key, value) {
        this._data[key] = String(value);
      },
    },
    fetch: async () => ({
      ok: true,
      json: async () => ({ ok: true, waivers: [], watchlist: {} }),
    }),
    clearTimeout: () => {},
    setTimeout: (fn) => fn(),
    URLSearchParams: globalThis.URLSearchParams,
    console: console,
  };
  ctx.window = ctx;
  ctx.global = ctx;
  vm.createContext(ctx);

  const stateCode = readFileSync(resolve('js/roster-manager-state.js'), 'utf-8');
  const uiCode = readFileSync(resolve('js/roster-manager-ui.js'), 'utf-8');

  vm.runInContext(stateCode, ctx);
  vm.runInContext(uiCode, ctx);

  const state = ctx.window.inSeasonState;
  const mgr = ctx.window.inSeasonManager;

  // 7. Strict Dynasty vs Redraft League Isolation
  const isolationScript = `
import json, sys, os
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr

leagues = mgr.get_leagues(db_path=os.environ["TEST_DB"])
dynasty_lids = {lg["id"] for lg in leagues if lg["is_dynasty"]}
redraft_lids = {lg["id"] for lg in leagues if not lg["is_dynasty"]}

dyn_waivers = mgr.get_waiver_matrix(format_key="dyn_sf", limit=50, db_path=os.environ["TEST_DB"])
red_waivers = mgr.get_waiver_matrix(format_key="red_ppr", limit=50, db_path=os.environ["TEST_DB"])

dyn_avail_lids = {a["league_id"] for w in dyn_waivers for a in w.get("available_in", [])}
dyn_need_lids = {m["league_id"] for w in dyn_waivers for m in w.get("need_matches", [])}

red_avail_lids = {a["league_id"] for w in red_waivers for a in w.get("available_in", [])}
red_need_lids = {m["league_id"] for w in red_waivers for m in w.get("need_matches", [])}

# Format scoring fallback test: dynasty rookie should NOT inherit rank in redraft
college_stash = {"name": "College Rookie", "pos": "WR", "dynSF": 35}
dyn_rank, dyn_score = mgr.calculate_player_rank_and_score(college_stash, "dyn_sf")
red_rank, red_score = mgr.calculate_player_rank_and_score(college_stash, "red_ppr")

print(json.dumps({
    "dynasty_lids": list(dynasty_lids),
    "redraft_lids": list(redraft_lids),
    "dyn_avail_has_redraft": bool(dyn_avail_lids.intersection(redraft_lids)),
    "dyn_need_has_redraft": bool(dyn_need_lids.intersection(redraft_lids)),
    "red_avail_has_dynasty": bool(red_avail_lids.intersection(dynasty_lids)),
    "red_need_has_dynasty": bool(red_need_lids.intersection(dynasty_lids)),
    "college_stash_dyn_rank": dyn_rank,
    "college_stash_red_rank": red_rank,
    "college_stash_red_score": red_score,
}))
`;

  const res7 = pyRunner(isolationScript);
  assert(
    !res7.dyn_avail_has_redraft,
    'Dynasty waiver matrix contains 0 Redraft leagues in available_in',
  );
  assert(
    !res7.dyn_need_has_redraft,
    'Dynasty waiver matrix contains 0 Redraft leagues in need_matches',
  );
  assert(
    !res7.red_avail_has_dynasty,
    'Redraft waiver matrix contains 0 Dynasty leagues in available_in',
  );
  assert(
    !res7.red_need_has_dynasty,
    'Redraft waiver matrix contains 0 Dynasty leagues in need_matches',
  );
  eq(res7.college_stash_dyn_rank, 35, 'College prospect has rank 35 in Dynasty SF');
  eq(
    res7.college_stash_red_rank,
    999.0,
    'College prospect without redraft rank is unranked in Redraft PPR',
  );
  eq(
    res7.college_stash_red_score,
    0.0,
    'College prospect without redraft rank has 0 score in Redraft PPR',
  );

  // 8. Frontend Auto-Sync & Scope Isolation in Sandbox
  state.leagues = [
    { id: 'lg_dyn_1', name: 'Dynasty League', platform: 'sleeper', is_dynasty: true },
    { id: 'lg_red_1', name: 'Redraft League', platform: 'espn', is_dynasty: false },
  ];

  // Selecting redraft league auto-switches format to red_ppr
  await ctx.window.onWaiverLeagueFilter('lg_red_1');
  eq(state.waiverFilters.leagueId, 'lg_red_1', 'Selected redraft league');
  eq(
    state.waiverFilters.format,
    'red_ppr',
    'Auto-switched format to red_ppr on redraft league selection',
  );

  // Selecting dynasty league auto-switches format to dyn_sf
  await ctx.window.onWaiverLeagueFilter('lg_dyn_1');
  eq(state.waiverFilters.leagueId, 'lg_dyn_1', 'Selected dynasty league');
  eq(
    state.waiverFilters.format,
    'dyn_sf',
    'Auto-switched format to dyn_sf on dynasty league selection',
  );

  // Switching format to red_ppr while on dynasty league auto-resets leagueId to 'all'
  await ctx.window.onWaiverFormatFilter('red_ppr');
  eq(state.waiverFilters.format, 'red_ppr', 'Switched format to red_ppr');
  eq(
    state.waiverFilters.leagueId,
    'all',
    'Auto-reset leagueId to all when switching format category',
  );

  // 9. Standard Scoring Resolution, Needs-Only Differentiation & Instant Star Toggle
  const stdAndNeedsScript = `
import json, sys, os
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr

# 1. Standard scoring league resolution
std_league = {
    "id": "lg_test_std",
    "name": "Test Standard League",
    "settings": {"scoring": "std", "qbFormat": "1qb", "rosterSlots": {"qb": 1, "rb": 2, "wr": 2, "te": 1, "k": 1, "dst": 1}}
}
std_format = mgr.get_league_format_key(std_league)

# Standard scoring player ranking
rb_test = {"name": "Test Standard RB", "pos": "RB", "red_1qb_std": 12, "red_1qb_ppr": 25}
rb_std_rank, rb_std_score = mgr.calculate_player_rank_and_score(rb_test, "red_std")
rb_ppr_rank, rb_ppr_score = mgr.calculate_player_rank_and_score(rb_test, "red_ppr")

# 2. Needs-only differentiation
all_w = mgr.get_waiver_matrix(needs_only=False, format_key="dyn_sf", limit=100, db_path=os.environ["TEST_DB"])
needs_w = mgr.get_waiver_matrix(needs_only=True, format_key="dyn_sf", limit=100, db_path=os.environ["TEST_DB"])
all_needs_have_matches = all(len(w.get("need_matches", [])) > 0 for w in needs_w)

print(json.dumps({
    "std_format": std_format,
    "rb_std_rank": rb_std_rank,
    "rb_ppr_rank": rb_ppr_rank,
    "all_needs_have_matches": all_needs_have_matches,
    "needs_count": len(needs_w),
    "all_count": len(all_w)
}))
`;

  const res9 = pyRunner(stdAndNeedsScript);
  eq(
    res9.std_format,
    'red_std',
    'get_league_format_key correctly resolves red_std for standard scoring league',
  );
  eq(res9.rb_std_rank, 12, 'Standard format resolves red_1qb_std rank (12)');
  eq(res9.rb_ppr_rank, 25, 'PPR format resolves red_1qb_ppr rank (25)');
  assert(
    res9.needs_count > 0 && res9.needs_count <= res9.all_count,
    'Needs filter retains a nonempty subset of available candidates',
  );
  assert(res9.all_needs_have_matches, '100% of candidates in needs_only query match team needs');

  // Instant watchlist star update in sandbox
  state.waivers = [
    { name: 'Kyren Williams', is_watchlisted: false, need_matches: [] },
    { name: 'Greg Dulcich', is_watchlisted: false, need_matches: [] },
  ];

  await ctx.window.toggleWaiverWatchlist('Kyren Williams');
  eq(
    state.waivers[0].is_watchlisted,
    true,
    'Kyren Williams is_watchlisted is immediately true after toggle',
  );
  assert(state.watchlist['kyren williams'] !== undefined, 'Kyren Williams in state.watchlist');

  await ctx.window.toggleWaiverWatchlist('Kyren Williams');
  eq(
    state.waivers[0].is_watchlisted,
    false,
    'Kyren Williams is_watchlisted is immediately false after toggle off',
  );
  assert(
    state.watchlist['kyren williams'] === undefined,
    'Kyren Williams removed from state.watchlist',
  );

  // League selection with format_key auto-selects red_std
  state.leagues.push({
    id: 'lg_std_1',
    name: 'Standard League',
    is_dynasty: false,
    format_key: 'red_std',
  });
  await ctx.window.onWaiverLeagueFilter('lg_std_1');
  eq(
    state.waiverFilters.format,
    'red_std',
    'Selecting standard league auto-switches format to red_std',
  );

  // ----------------------------------------------------------------------------
  // 10. Deferred Waiver Request Ownership & Input Continuation (R05)
  // ----------------------------------------------------------------------------

  // Helper to run deferred pair test for a filter category
  const runFilterCategoryPairTest = async (categoryName, filter1, filter2, data1, data2) => {
    let resolveReq1;
    let resolveReq2;

    const origFetch = ctx.fetch;
    ctx.fetch = async (url) => {
      if (url.includes('/api/manager/waivers')) {
        return new Promise((resolve) => {
          if (!resolveReq1) {
            resolveReq1 = () =>
              resolve({
                ok: true,
                json: async () => ({ ok: true, waivers: data1 }),
              });
          } else {
            resolveReq2 = () =>
              resolve({
                ok: true,
                json: async () => ({ ok: true, waivers: data2 }),
              });
          }
        });
      }
      return { ok: true, json: async () => ({ ok: true }) };
    };

    // Dispatch request 1
    const p1 = mgr.fetchWaivers(filter1);
    // Dispatch request 2
    const p2 = mgr.fetchWaivers(filter2);

    eq(state.loading, true, `Loading is true while both requests pending for ${categoryName}`);

    // Resolve request 2 first (reverse-order)
    resolveReq2();
    await p2;
    eq(state.waivers, data2, `Newer request commits data2 first for ${categoryName}`);
    eq(
      JSON.parse(ctx.localStorage.getItem('fantasy_drafter_in_season_latest_cache')).waivers,
      data2,
      `Latest ${categoryName} rows are persisted`,
    );

    // Resolve request 1 later
    resolveReq1();
    await p1;
    eq(state.waivers, data2, `Stale request 1 does NOT overwrite newer data2 for ${categoryName}`);
    eq(
      JSON.parse(ctx.localStorage.getItem('fantasy_drafter_in_season_latest_cache')).waivers,
      data2,
      `Stale ${categoryName} rows never reach persistence`,
    );

    ctx.fetch = origFetch;
  };

  // Test reverse-order for all 6 filter categories
  await runFilterCategoryPairTest(
    'leagueId',
    { leagueId: 'lg_dyn_1' },
    { leagueId: 'lg_red_1' },
    [{ name: 'Player L1' }],
    [{ name: 'Player L2' }],
  );

  await runFilterCategoryPairTest(
    'format',
    { format: 'dyn_1qb' },
    { format: 'red_ppr' },
    [{ name: 'Player Dyn' }],
    [{ name: 'Player Red' }],
  );

  await runFilterCategoryPairTest(
    'pos',
    { pos: 'QB' },
    { pos: 'RB' },
    [{ name: 'Player QB' }],
    [{ name: 'Player RB' }],
  );

  await runFilterCategoryPairTest(
    'needsOnly',
    { needsOnly: false },
    { needsOnly: true },
    [{ name: 'Player AllNeeds' }],
    [{ name: 'Player OnlyNeeds' }],
  );

  await runFilterCategoryPairTest(
    'watchlistOnly',
    { watchlistOnly: false },
    { watchlistOnly: true },
    [{ name: 'Player AllWatch' }],
    [{ name: 'Player OnlyWatch' }],
  );

  await runFilterCategoryPairTest(
    'search',
    { search: 'allen' },
    { search: 'baker' },
    [{ name: 'Josh Allen' }],
    [{ name: 'Baker Mayfield' }],
  );

  // Test: Immediate filter change while next debounce is pending
  let debounceTimeoutCb = null;
  ctx.window.setTimeout = (fn) => {
    debounceTimeoutCb = fn;
    return 999;
  };
  ctx.window.clearTimeout = () => {
    debounceTimeoutCb = null;
  };

  let searchDispatched = false;
  ctx.fetch = async (url) => {
    if (url.includes('search=mahomes')) {
      searchDispatched = true;
    }
    return { ok: true, json: async () => ({ ok: true, waivers: [] }) };
  };

  // User types in search input
  ctx.window.onWaiverSearchInput('mahomes');
  const capturedCb = debounceTimeoutCb;
  assert(capturedCb != null, 'Search debounce timer is scheduled');

  // Before debounce fires, user clicks a position filter
  await ctx.window.onWaiverPosFilter('TE');
  eq(state.waiverFilters.pos, 'TE', 'Position filter changed to TE');
  searchDispatched = false;

  // Now execute the captured search debounce callback
  if (capturedCb) {
    await capturedCb();
  }
  eq(
    searchDispatched,
    false,
    'Obsolete search debounce does NOT dispatch fetch after filter change',
  );

  // Test: Stale success/failure while newer pending preserves loading indicator
  let resolveStaleReq;
  let resolveNewerReq;
  let isStaleFailing = false;

  ctx.fetch = async () => {
    return new Promise((resolve) => {
      if (!resolveStaleReq) {
        resolveStaleReq = () => {
          if (isStaleFailing) {
            resolve({ ok: false, status: 500, json: async () => ({ ok: false }) });
          } else {
            resolve({ ok: true, json: async () => ({ ok: true, waivers: [{ name: 'Stale' }] }) });
          }
        };
      } else {
        resolveNewerReq = () => {
          resolve({ ok: true, json: async () => ({ ok: true, waivers: [{ name: 'Newer' }] }) });
        };
      }
    });
  };

  // Dispatch req1 then req2
  const pending1 = mgr.fetchWaivers({ pos: 'WR' });
  const pending2 = mgr.fetchWaivers({ pos: 'RB' });
  eq(state.loading, true, 'Loading is true with two requests pending');

  // Stale success arrives while newer is pending
  resolveStaleReq();
  await pending1;
  eq(
    state.loading,
    true,
    'Loading remains true after stale completion while newer request is pending',
  );

  // Newer resolves
  resolveNewerReq();
  await pending2;
  eq(state.loading, false, 'Loading is false once newer request settles');
  eq(state.waivers[0].name, 'Newer', 'Newer rows committed to state');

  // Test: Stale failure while newer pending
  resolveStaleReq = null;
  resolveNewerReq = null;
  isStaleFailing = true;
  const failPending1 = mgr.fetchWaivers({ pos: 'WR' });
  const failPending2 = mgr.fetchWaivers({ pos: 'RB' });
  eq(state.loading, true, 'Loading is true with two requests pending');

  // Stale fails
  resolveStaleReq();
  await failPending1;
  eq(
    state.loading,
    true,
    'Loading remains true after stale failure while newer request is pending',
  );

  // Newer resolves
  resolveNewerReq();
  await failPending2;
  eq(state.loading, false, 'Loading is false once newer settles after stale failure');
  eq(state.waivers[0].name, 'Newer', 'Newer rows committed');

  // Test: Latest failure preserves last valid rows and clears only latest pending state
  state.waivers = [{ name: 'Last Valid Player' }];
  ctx.fetch = async () => ({
    ok: false,
    status: 500,
    json: async () => ({ ok: false, error: 'Internal Error' }),
  });
  const failResult = await mgr.fetchWaivers({ pos: 'ALL' });
  eq(state.loading, false, 'Latest failure clears pending indicator');
  eq(
    state.waivers,
    [{ name: 'Last Valid Player' }],
    'Latest failure preserves last valid rows without clearing',
  );
  eq(failResult, state.waivers, 'fetchWaivers returns last valid rows on failure');

  // Test: Leave/return view does not render stale completion into another view
  state.currentView = 'waivers';
  let resolveLeaveReq;
  ctx.fetch = async (url) => {
    if (url.includes('/api/manager/waivers')) {
      return new Promise((res) => {
        resolveLeaveReq = () =>
          res({ ok: true, json: async () => ({ ok: true, waivers: [{ name: 'Late Waiver' }] }) });
      });
    }
    return { ok: true, json: async () => ({ ok: true, data: {} }) };
  };

  let renderedView = null;
  ctx.window.renderManagerView = () => {
    renderedView = state.currentView;
  };

  const waiverLeavePromise = mgr.fetchWaivers({ pos: 'TE' });
  // User navigates away to team view before waiver settles
  await mgr.setView('team');

  // Resolve deferred waiver
  resolveLeaveReq();
  await waiverLeavePromise;
  eq(
    renderedView !== 'waivers' || renderedView === null,
    true,
    'Stale waiver completion does not render into other view',
  );
  eq(
    state.waivers,
    [{ name: 'Last Valid Player' }],
    'Stale waiver completion from abandoned view was not committed',
  );

  // Test: Actual focus and selection continuation
  const mockSearchInput = {
    id: 'waiver_search_input',
    value: 'patrick mahomes',
    selectionStart: 7,
    selectionEnd: 7,
    focused: false,
    focus() {
      this.focused = true;
    },
    setSelectionRange(s, e) {
      this.selectionStart = s;
      this.selectionEnd = e;
    },
  };

  const mockOtherButton = {
    id: 'other_control_button',
    focused: false,
    focus() {
      this.focused = true;
    },
  };

  const elementsMap = {
    waiver_search_input: mockSearchInput,
    other_control_button: mockOtherButton,
  };

  ctx.document.getElementById = (id) => elementsMap[id] || null;
  state.currentView = 'waivers';

  // Case A: search input owned focus with middle-of-string caret (index 7)
  ctx.document.activeElement = mockSearchInput;
  mockSearchInput.focused = false;
  mockSearchInput.selectionStart = 7;
  mockSearchInput.selectionEnd = 7;

  let searchTimeoutFn = null;
  ctx.window.setTimeout = (fn) => {
    searchTimeoutFn = fn;
    return 111;
  };
  ctx.fetch = async () => ({
    ok: true,
    json: async () => ({ ok: true, waivers: [{ name: 'Patrick Mahomes' }] }),
  });

  ctx.window.onWaiverSearchInput('patrick mahomes');
  assert(searchTimeoutFn != null, 'Debounce scheduled for search continuation');

  // Trigger timeout callback
  await searchTimeoutFn();
  eq(mockSearchInput.focused, true, 'Restores focus to search input when it owned focus');
  eq(
    mockSearchInput.selectionStart,
    7,
    'Preserves captured selectionStart (middle-of-string caret at 7)',
  );
  eq(
    mockSearchInput.selectionEnd,
    7,
    'Preserves captured selectionEnd (middle-of-string caret at 7)',
  );

  // Case B: another control owned focus - do NOT steal focus
  ctx.document.activeElement = mockOtherButton;
  mockSearchInput.focused = false;
  mockOtherButton.focused = true;
  searchTimeoutFn = null;

  ctx.window.onWaiverSearchInput('lamar jackson');
  await searchTimeoutFn();
  eq(
    mockSearchInput.focused,
    false,
    'Does NOT steal focus to search input when another control owned focus',
  );

  // Case C: Leave and return view before debounce timer fires
  searchDispatched = false;
  state.currentView = 'waivers';
  let leaveReturnDebounceCb = null;
  ctx.window.setTimeout = (fn) => {
    leaveReturnDebounceCb = fn;
    return 222;
  };
  ctx.window.onWaiverSearchInput('cj stroud');
  assert(leaveReturnDebounceCb != null, 'Debounce scheduled for cj stroud');

  // User leaves to team view, then returns to waivers view
  await mgr.setView('team');
  ctx.fetch = async (url) => {
    if (url.includes('search=cj+stroud')) searchDispatched = true;
    return { ok: true, json: async () => ({ ok: true, waivers: [], watchlist: {} }) };
  };
  await mgr.setView('waivers');
  searchDispatched = false;

  // Now the old debounce callback fires
  await leaveReturnDebounceCb();
  eq(
    searchDispatched,
    false,
    'Debounce scheduled before view leave does NOT dispatch even after returning to view',
  );

  // Case D: Focus moved to another control while fetch was awaiting
  ctx.document.activeElement = mockSearchInput;
  mockSearchInput.focused = true;
  mockOtherButton.focused = false;
  mockSearchInput.selectionStart = 4;
  mockSearchInput.selectionEnd = 4;

  let resolveMovedFocusFetch;
  ctx.fetch = async () =>
    new Promise((res) => {
      resolveMovedFocusFetch = () =>
        res({ ok: true, json: async () => ({ ok: true, waivers: [{ name: 'Delayed' }] }) });
    });

  let focusMoveCb = null;
  ctx.window.setTimeout = (fn) => {
    focusMoveCb = fn;
    return 333;
  };

  ctx.window.onWaiverSearchInput('moved focus test');
  const inflightFocusPromise = focusMoveCb();

  // While fetch is awaiting, user moves focus away to otherButton
  ctx.document.activeElement = mockOtherButton;
  mockSearchInput.focused = false;
  mockOtherButton.focused = true;

  // Now fetch completes
  resolveMovedFocusFetch();
  await inflightFocusPromise;

  eq(
    mockSearchInput.focused,
    false,
    'Focus is NOT stolen back to search input when user moved focus to another control while awaiting',
  );
  eq(mockOtherButton.focused, true, 'Other control retains focus after fetch completes');

  // The latest filter handler must publish its result to the rendered table and cache.
  const renderedContainer = { innerHTML: '', style: {} };
  ctx.document.getElementById = (id) =>
    id === 'manager_views_container' ? renderedContainer : elementsMap[id] || null;
  state.currentView = 'waivers';
  state.waiverFilters = {
    leagueId: 'all',
    format: 'dyn_sf',
    pos: 'ALL',
    needsOnly: false,
    watchlistOnly: false,
    search: '',
  };
  const filterResponses = [];
  ctx.fetch = async () => new Promise((resolve) => filterResponses.push(resolve));
  const olderFilter = ctx.onWaiverPosFilter('QB');
  const latestFilter = ctx.onWaiverPosFilter('RB');
  filterResponses[1]({
    ok: true,
    json: async () => ({ ok: true, waivers: [{ name: 'Current Runner', pos: 'RB' }] }),
  });
  await latestFilter;
  assert(renderedContainer.innerHTML.includes('Current Runner'), 'Latest filter result is visible');
  filterResponses[0]({
    ok: true,
    json: async () => ({ ok: true, waivers: [{ name: 'Old Passer', pos: 'QB' }] }),
  });
  await olderFilter;
  assert(
    !renderedContainer.innerHTML.includes('Old Passer'),
    'Stale handler cannot render old rows',
  );
  eq(
    JSON.parse(ctx.localStorage.getItem('fantasy_drafter_in_season_latest_cache')).waivers,
    [{ name: 'Current Runner', pos: 'RB' }],
    'Visible latest filter result is persisted',
  );

  // Leaving during watchlist retrieval must not start a waiver fetch for the abandoned entry.
  let releaseWatchlist;
  let abandonedWaiverRequests = 0;
  ctx.fetch = async (url) => {
    if (url.includes('/watchlist'))
      return new Promise((resolve) => {
        releaseWatchlist = resolve;
      });
    if (url.includes('/waivers')) abandonedWaiverRequests++;
    return { ok: true, json: async () => ({ ok: true, data: {} }) };
  };
  const abandonedEntry = mgr.setView('waivers');
  await mgr.setView('team');
  releaseWatchlist({ ok: true, json: async () => ({ ok: true, watchlist: {} }) });
  await abandonedEntry;
  eq(abandonedWaiverRequests, 0, 'Abandoned view entry does not dispatch a late waiver request');
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}

const suitePassed = finishSuite('Waivers & Market Radar, Need Matching & Team Rooms');
if (!suitePassed) {
  process.exit(1);
}
