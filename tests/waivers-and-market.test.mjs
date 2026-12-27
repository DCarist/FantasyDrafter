// Test Suite for Waivers & Market Radar, Need Matching Tiers, Watchlist, and Positional Depth Rooms
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import vm from 'node:vm';
import {
  assert,
  createTempFixture,
  eq,
  finishSuite,
  printSuiteHeader,
  resetFailures,
  runPythonJson,
} from './test-helper.mjs';

const require = createRequire(import.meta.url);
const draftLogic = require('../draft-logic.js');

resetFailures();
printSuiteHeader('Waivers & Market Radar, Need Matching & Team Rooms');

const { dir: tempDir, cleanup: cleanupTempDir } = createTempFixture('fantasy-waivers-market-');
const TEST_DB = join(tempDir, 'waivers.db');
try {
  const pyRunner = (script, watchlistPlayer = '') => {
    return runPythonJson(script, {
      env: { TEST_DB, WATCHLIST_PLAYER: watchlistPlayer, TEMP_DIR: tempDir },
    });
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
    ...draftLogic,
    normalizeInjuryStatus: draftLogic.normalizeInjuryStatus,
    getInjuryAdjustment: draftLogic.getInjuryAdjustment,
    STATUS_CODE_MAP: draftLogic.STATUS_CODE_MAP,
  };
  ctx.window = ctx;
  ctx.global = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);

  const draftLogicCode = readFileSync(resolve('draft-logic.js'), 'utf-8');
  const stateCode = readFileSync(resolve('js/roster-manager-state.js'), 'utf-8');
  const uiCode = readFileSync(resolve('js/roster-manager-ui.js'), 'utf-8');

  vm.runInContext(draftLogicCode, ctx);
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

  // Stale success/failure cannot replace last-good rows while the latest request is pending.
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
  state.waivers = [{ name: 'Before pending' }];
  const pending1 = mgr.fetchWaivers({ pos: 'WR' });
  const pending2 = mgr.fetchWaivers({ pos: 'RB' });

  // Stale success arrives while newer is pending
  resolveStaleReq();
  await pending1;
  eq(state.waivers, [{ name: 'Before pending' }], 'Stale success preserves last-good rows');

  // Newer resolves
  resolveNewerReq();
  await pending2;
  eq(state.waivers[0].name, 'Newer', 'Newer rows committed to state');

  // Test: Stale failure while newer pending
  resolveStaleReq = null;
  resolveNewerReq = null;
  isStaleFailing = true;
  const failPending1 = mgr.fetchWaivers({ pos: 'WR' });
  const failPending2 = mgr.fetchWaivers({ pos: 'RB' });

  // Stale fails
  resolveStaleReq();
  await failPending1;
  eq(state.waivers, [{ name: 'Newer' }], 'Stale failure preserves the latest successful rows');

  // Newer resolves
  resolveNewerReq();
  await failPending2;
  eq(state.waivers[0].name, 'Newer', 'Newer rows committed');

  // Latest failure preserves last valid rows.
  state.waivers = [{ name: 'Last Valid Player' }];
  ctx.fetch = async () => ({
    ok: false,
    status: 500,
    json: async () => ({ ok: false, error: 'Internal Error' }),
  });
  const failResult = await mgr.fetchWaivers({ pos: 'ALL' });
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

  // Case E: Modal opened while search fetch was awaiting - do NOT restore focus to search input
  ctx.document.activeElement = mockSearchInput;
  mockSearchInput.focused = true;
  mockOtherButton.focused = false;
  mockSearchInput.selectionStart = 3;
  mockSearchInput.selectionEnd = 3;

  const mockOverlay = { style: { display: 'none' }, classList: { add() {}, remove() {} } };
  elementsMap.playerOverlay = mockOverlay;
  elementsMap.playerModalbox = { innerHTML: '', className: '' };
  const noteInput = {
    value: '',
    focus() {
      ctx.document.activeElement = this;
      mockSearchInput.focused = false;
    },
  };
  elementsMap.waiver_note_textarea = noteInput;

  let resolveModalFetch;
  ctx.fetch = async () =>
    new Promise((res) => {
      resolveModalFetch = () =>
        res({ ok: true, json: async () => ({ ok: true, waivers: [{ name: 'Modal Test' }] }) });
    });

  let modalSearchCb = null;
  ctx.window.setTimeout = (fn) => {
    modalSearchCb = fn;
    return 444;
  };

  ctx.window.onWaiverSearchInput('modal open test');
  const inflightModalPromise = modalSearchCb();

  // Open the actual shared modal owner, then move focus into its note field.
  ctx.window.setTimeout = (fn) => {
    fn();
    return 445;
  };
  await ctx.openWaiverNoteModal('Modal Test');
  noteInput.focus();

  resolveModalFetch();
  await inflightModalPromise;

  eq(
    mockSearchInput.focused,
    false,
    'Focus is NOT stolen to search input when modal opened while search was in flight',
  );
  ctx.closePlayerModal();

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
  let observeWatchlist;
  const watchlistDispatched = new Promise((resolve) => {
    observeWatchlist = resolve;
  });
  let abandonedWaiverRequests = 0;
  ctx.fetch = async (url) => {
    if (url.includes('/watchlist'))
      return new Promise((resolve) => {
        releaseWatchlist = resolve;
        observeWatchlist();
      });
    if (url.includes('/waivers')) abandonedWaiverRequests++;
    return { ok: true, json: async () => ({ ok: true, data: {} }) };
  };
  const abandonedEntry = mgr.setView('waivers');
  await watchlistDispatched;
  await mgr.setView('team');
  releaseWatchlist({ ok: true, json: async () => ({ ok: true, watchlist: {} }) });
  await abandonedEntry;
  eq(abandonedWaiverRequests, 0, 'Abandoned view entry does not dispatch a late waiver request');

  // ----------------------------------------------------------------------------
  // 11. Bounded Top-K Heap Selection, Limits & Stable Tie-Breaking (R07)
  // ----------------------------------------------------------------------------
  const r07SelectionScript = `
import json, os, sys, tempfile
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr

with tempfile.TemporaryDirectory(prefix='r07-selection-') as td:
    db = os.path.join(td, 'selection.db')
    mgr.PLAYERS_JSON = os.path.join(td, 'players.json')
    def set_pool(players):
        with open(mgr.PLAYERS_JSON, 'w', encoding='utf-8') as f:
            json.dump({'players': players}, f)
        mgr.invalidate_player_dataset()
    mgr.init_db(db)
    mgr.save_league(
        'lg1', 'manual', 'Dynasty 1',
        settings={'leagueType': 'dynasty', 'roster_positions': ['QB', 'RB', 'WR', 'TE']},
        my_team_id='t1', db_path=db
    )
    mgr.save_roster_snapshots('lg1', [{'team_id': 't1', 'starters': [], 'bench': []}], snapshot_date='2026-09-01', db_path=db)

    # Master pool:
    # p0: rank 10, score 97.0
    # p1: rank 20, score 93.7
    # p2: rank 20, score 93.7 (exact tie with p1 in sort key)
    # p3: rank 30, score 90.3
    pool = [
        {'id': 'p0', 'name': 'Player Zero', 'pos': 'QB', 'team': 'BUF', 'dynSF': 10, 'dyn1QB': 10, 'redraft': 10},
        {'id': 'p1', 'name': 'Player One', 'pos': 'WR', 'team': 'MIA', 'dynSF': 20, 'dyn1QB': 20, 'redraft': 20},
        {'id': 'p2', 'name': 'Player Two', 'pos': 'WR', 'team': 'NE', 'dynSF': 20, 'dyn1QB': 20, 'redraft': 20},
        {'id': 'p3', 'name': 'Player Three', 'pos': 'TE', 'team': 'NYJ', 'dynSF': 30, 'dyn1QB': 30, 'redraft': 30},
    ]
    set_pool(pool)

    res_1 = mgr.get_waiver_matrix(limit=1, db_path=db)
    res_2 = mgr.get_waiver_matrix(limit=2, db_path=db)
    res_3 = mgr.get_waiver_matrix(limit=3, db_path=db)
    res_exceed = mgr.get_waiver_matrix(limit=100, db_path=db)
    res_0 = mgr.get_waiver_matrix(limit=0, db_path=db)
    res_neg1 = mgr.get_waiver_matrix(limit=-1, db_path=db)
    res_neg2 = mgr.get_waiver_matrix(limit=-2, db_path=db)
    res_neg5 = mgr.get_waiver_matrix(limit=-5, db_path=db)
    needs_limits = {
        str(limit): [r['player']['id'] for r in mgr.get_waiver_matrix(limit=limit, needs_only=True, db_path=db)]
        for limit in (1, 2, 3, 100, 0, -1, -2, -5)
    }


    # Fill QB, RB, WR slots with healthy starters so ONLY TE has an unfilled/injured need!
    mgr.save_roster_snapshots(
        'lg1',
        [{'team_id': 't1', 'starters': [
            {'name': 'Healthy QB', 'pos': 'QB', 'team': 'BUF', 'bye': 5},
            {'name': 'Healthy RB', 'pos': 'RB', 'team': 'KC', 'bye': 6},
            {'name': 'Healthy WR', 'pos': 'WR', 'team': 'DAL', 'bye': 7},
            {'name': 'Injured TE', 'pos': 'TE', 'team': 'SF', 'bye': 8, 'injury': {'status': 'OUT'}},
        ], 'bench': []}],
        snapshot_date='2026-09-02', db_path=db
    )
    needs_normal = mgr.get_waiver_matrix(limit=10, needs_only=False, db_path=db)
    needs_only_res = mgr.get_waiver_matrix(limit=10, needs_only=True, db_path=db)

    # Boundary ties testing:
    # Add a second league lg2 to test available_count ties
    mgr.save_league(
        'lg2', 'manual', 'Dynasty 2',
        settings={'leagueType': 'dynasty', 'roster_positions': []},
        my_team_id='t2', db_path=db
    )
    mgr.save_roster_snapshots(
        'lg2',
        [{'team_id': 't2', 'starters': [], 'bench': [{'name': 'Rostered B', 'pos': 'WR', 'team': 'MIA'}]}],
        snapshot_date='2026-09-02', db_path=db
    )
    tie_pool = [
        {'id': 'tie_need', 'name': 'Tie Need', 'pos': 'TE', 'team': 'NYJ', 'dynSF': 25, 'dyn1QB': 25, 'redraft': 25},
        {'id': 'tie_a', 'name': 'Tie High Avail', 'pos': 'WR', 'team': 'NE', 'dynSF': 25, 'dyn1QB': 25, 'redraft': 25},
        {'id': 'tie_b', 'name': 'Rostered B', 'pos': 'WR', 'team': 'MIA', 'dynSF': 25, 'dyn1QB': 25, 'redraft': 25},
    ]
    set_pool(tie_pool)

    tie_normal = mgr.get_waiver_matrix(limit=3, needs_only=False, db_path=db)
    tie_needs = mgr.get_waiver_matrix(limit=3, needs_only=True, db_path=db)

    print(json.dumps({
        'ids_1': [r['player']['id'] for r in res_1],
        'ids_2': [r['player']['id'] for r in res_2],
        'ids_3': [r['player']['id'] for r in res_3],
        'ids_exceed': [r['player']['id'] for r in res_exceed],
        'count_0': len(res_0),
        'ids_neg1': [r['player']['id'] for r in res_neg1],
        'ids_neg2': [r['player']['id'] for r in res_neg2],
        'count_neg5': len(res_neg5),
        'needs_limits': needs_limits,
        'needs_normal_first_id': needs_normal[0]['player']['id'] if needs_normal else None,
        'needs_only_ids': [r['player']['id'] for r in needs_only_res],
        'needs_only_target': needs_only_res[0]['need_matches'][0].get('target_player') if needs_only_res and needs_only_res[0]['need_matches'] else None,
        'tie_normal_ids': [r['player']['id'] for r in tie_normal],
        'tie_needs_ids': [r['player']['id'] for r in tie_needs],
    }))
`;

  const selRes = pyRunner(r07SelectionScript);
  eq(selRes.ids_1, ['p0'], 'Limit 1 retains only the top candidate');
  eq(
    selRes.ids_2,
    ['p0', 'p1'],
    'Equal sort keys tie-break stably by original pool ordinal (p1 beats p2)',
  );
  eq(
    selRes.ids_3,
    ['p0', 'p1', 'p2'],
    'Limit 3 selects the highest-valued candidates with stable ties',
  );
  eq(
    selRes.ids_exceed,
    ['p0', 'p1', 'p2', 'p3'],
    'Limit exceeding candidate pool returns all candidates in value order',
  );
  eq(selRes.count_0, 0, 'Limit 0 returns empty candidate list');
  eq(
    selRes.ids_neg1,
    ['p0', 'p1', 'p2'],
    'Negative limit -1 retains Python slice semantics (all but last 1)',
  );
  eq(
    selRes.ids_neg2,
    ['p0', 'p1'],
    'Negative limit -2 retains Python slice semantics (all but last 2)',
  );
  eq(selRes.count_neg5, 0, 'Negative limit -5 exceeding length returns empty list');
  eq(
    selRes.needs_limits,
    {
      1: ['p0'],
      2: ['p0', 'p1'],
      3: ['p0', 'p1', 'p2'],
      100: ['p0', 'p1', 'p2', 'p3'],
      0: [],
      '-1': ['p0', 'p1', 'p2'],
      '-2': ['p0', 'p1'],
      '-5': [],
    },
    'Needs-only selection preserves stable ties and positive/nonpositive limit boundaries',
  );
  eq(
    selRes.needs_normal_first_id,
    'p0',
    'Normal mode prioritizes adjusted value before need matches',
  );
  eq(
    selRes.needs_only_ids,
    ['p3'],
    'Needs-only mode filters to only candidates filling an active roster need',
  );
  eq(selRes.needs_only_target, 'Injured TE', 'Injury substitute targets the unavailable starter');
  eq(
    selRes.tie_normal_ids,
    ['tie_need', 'tie_a', 'tie_b'],
    'Normal mode breaks ties: has_needs first, then higher available_count',
  );
  eq(
    selRes.tie_needs_ids,
    ['tie_need'],
    'Needs-only mode filters out candidates without active needs',
  );

  // ----------------------------------------------------------------------------
  // 12. Precomputed Need Matching, Snapshot Semantics & Ownership Fallbacks (R07)
  // ----------------------------------------------------------------------------
  const r07NeedMatchingScript = `
import json, os, sys, tempfile
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr

with tempfile.TemporaryDirectory(prefix='r07-needs-') as td:
    db = os.path.join(td, 'needs.db')
    mgr.PLAYERS_JSON = os.path.join(td, 'players.json')
    def set_pool(players):
        with open(mgr.PLAYERS_JSON, 'w', encoding='utf-8') as f:
            json.dump({'players': players}, f)
        mgr.invalidate_player_dataset()
    mgr.init_db(db)

    mgr.save_league(
        'lg_dyn', 'manual', 'Dynasty Superflex',
        settings={'leagueType': 'dynasty', 'roster_positions': ['QB', 'RB', 'WR', 'WR', 'TE', 'SUPER_FLEX']},
        my_team_id='mine', db_path=db
    )
    mgr.save_league(
        'lg_red', 'manual', 'Redraft PPR',
        settings={'leagueType': 'redraft', 'scoring': 'ppr', 'roster_positions': ['QB', 'RB', 'WR', 'TE']},
        my_team_id='mine', db_path=db
    )

    starters_dyn = [
        {'name': 'Starter QB', 'pos': 'QB', 'team': 'BUF', 'bye': 12},
        {'name': 'Ken Walker', 'pos': 'RB', 'team': 'SEA', 'bye': 10},
        {'name': 'Starter WR1', 'pos': 'WR', 'team': 'DAL', 'bye': 7},
        {'name': 'Starter WR2', 'pos': 'WR', 'team': 'KC', 'bye': 8},
        {'name': 'Starter TE', 'pos': 'TE', 'team': 'SF', 'bye': 9},
    ]
    bench_dyn = [
        {'name': 'Zach Charbonnet', 'pos': 'RB', 'team': 'SEA', 'bye': 10},
        {'name': 'Bench WR', 'pos': 'WR', 'team': 'GB', 'bye': 7},
    ]
    opponent_roster = {
        'team_id': 'opp',
        'starters': [],
        'bench': [],
        'taxi': [{'name': 'Taxi Prospect', 'pos': 'WR', 'team': 'CHI'}],
        'ir': [{'name': 'IR Veteran', 'pos': 'RB', 'team': 'BAL'}]
    }
    mgr.save_roster_snapshots(
        'lg_dyn',
        [{'team_id': 'mine', 'starters': starters_dyn, 'bench': bench_dyn}, opponent_roster],
        snapshot_date='2026-09-01', db_path=db
    )

    pool = [
        {'id': 'cand_wr_bye9', 'name': 'Candidate WR9', 'pos': 'WR', 'team': 'MIA', 'bye': 9, 'dynSF': 50, 'redraft': 50},
        {'id': 'cand_wr_bye7', 'name': 'Candidate WR7', 'pos': 'WR', 'team': 'NE', 'bye': 7, 'dynSF': 55, 'redraft': 55},
        {'id': 'cand_rb_sea', 'name': 'Kenny McIntosh', 'pos': 'RB', 'team': 'SEA', 'bye': 10, 'dynSF': 60, 'redraft': 60},
        {'id': 'taxi_guy', 'name': 'Taxi Prospect', 'pos': 'WR', 'team': 'CHI', 'dynSF': 70, 'redraft': 70},
        {'id': 'ir_guy', 'name': 'IR Veteran', 'pos': 'RB', 'team': 'BAL', 'dynSF': 80, 'redraft': 80},
        {'id': 'owned_star', 'name': 'Ken Walker', 'pos': 'RB', 'team': 'SEA', 'bye': 10, 'dynSF': 15, 'redraft': 15},
    ]
    set_pool(pool)

    res1 = mgr.get_waiver_matrix(league_id='lg_dyn', db_path=db)
    wr9_rec = next(r for r in res1 if r['player']['id'] == 'cand_wr_bye9')
    wr9_bye_m = next((m for m in wr9_rec['need_matches'] if m['type'] == 'BYE_FILLER'), None)
    wr9_bye_target = wr9_bye_m.get('target_player') if wr9_bye_m else None
    wr9_bye_week = wr9_bye_m.get('bye_week') if wr9_bye_m else None

    wr7_rec = next(r for r in res1 if r['player']['id'] == 'cand_wr_bye7')
    wr7_bye_found = any(m['type'] == 'BYE_FILLER' for m in wr7_rec['need_matches'])

    mcintosh_rec = next(r for r in res1 if r['player']['id'] == 'cand_rb_sea')
    mcintosh_hc = next((m for m in mcintosh_rec['need_matches'] if m['type'] == 'HANDCUFF'), None)
    handcuff_target = mcintosh_hc.get('target_player') if mcintosh_hc else None
    taxi_in_res = any(r['player']['id'] == 'taxi_guy' for r in res1)
    ir_in_res = any(r['player']['id'] == 'ir_guy' for r in res1)

    # With no healthy bench coverage, skip the candidate's own bye and label WR2.
    mgr.save_roster_snapshots(
        'lg_dyn',
        [{'team_id': 'mine', 'starters': starters_dyn, 'bench': [
            {'name': 'Bench WR', 'pos': 'WR', 'team': 'GB', 'bye': 7, 'injury': {'status': 'OUT'}},
        ]}],
        snapshot_date='2026-09-01', db_path=db
    )
    next_starter_rec = next(
        r for r in mgr.get_waiver_matrix(league_id='lg_dyn', db_path=db)
        if r['player']['id'] == 'cand_wr_bye7'
    )
    next_starter_targets = [m.get('target_player') for m in next_starter_rec['need_matches'] if m['type'] == 'BYE_FILLER']

    # Coverage variants: differing bye covers
    bench_dyn_differing = [
        {'name': 'Zach Charbonnet', 'pos': 'RB', 'team': 'SEA', 'bye': 10},
        {'name': 'Bench WR', 'pos': 'WR', 'team': 'GB', 'bye': 8},
    ]
    mgr.save_roster_snapshots(
        'lg_dyn',
        [{'team_id': 'mine', 'starters': [{'name': 'Starter WR1', 'pos': 'WR', 'team': 'DAL', 'bye': 7}], 'bench': bench_dyn_differing}],
        snapshot_date='2026-09-02', db_path=db
    )
    res_differing = mgr.get_waiver_matrix(league_id='lg_dyn', db_path=db)
    wr9_rec_diff = next(r for r in res_differing if r['player']['id'] == 'cand_wr_bye9')
    wr9_diff_bye_tags = [m['tag'] for m in wr9_rec_diff['need_matches'] if m['type'] == 'BYE_FILLER']

    # Missing bye covers
    bench_dyn_missing = [
        {'name': 'Zach Charbonnet', 'pos': 'RB', 'team': 'SEA', 'bye': 10},
        {'name': 'Bench WR', 'pos': 'WR', 'team': 'GB', 'bye': None},
    ]
    mgr.save_roster_snapshots(
        'lg_dyn',
        [{'team_id': 'mine', 'starters': [{'name': 'Starter WR1', 'pos': 'WR', 'team': 'DAL', 'bye': 7}], 'bench': bench_dyn_missing}],
        snapshot_date='2026-09-03', db_path=db
    )
    res_missing = mgr.get_waiver_matrix(league_id='lg_dyn', db_path=db)
    wr9_rec_miss = next(r for r in res_missing if r['player']['id'] == 'cand_wr_bye9')
    wr9_miss_bye_tags = [m['tag'] for m in wr9_rec_miss['need_matches'] if m['type'] == 'BYE_FILLER']

    # Injury OUT does not cover
    bench_dyn_out = [
        {'name': 'Bench WR', 'pos': 'WR', 'team': 'GB', 'bye': 8, 'injury': {'status': 'OUT'}},
    ]
    mgr.save_roster_snapshots(
        'lg_dyn',
        [{'team_id': 'mine', 'starters': [{'name': 'Starter WR1', 'pos': 'WR', 'team': 'DAL', 'bye': 7}], 'bench': bench_dyn_out}],
        snapshot_date='2026-09-04', db_path=db
    )
    res_out = mgr.get_waiver_matrix(league_id='lg_dyn', db_path=db)
    wr9_rec_out = next(r for r in res_out if r['player']['id'] == 'cand_wr_bye9')
    wr9_out_m = next((m for m in wr9_rec_out['need_matches'] if m['type'] == 'BYE_FILLER'), None)
    wr9_out_bye_target = wr9_out_m.get('target_player') if wr9_out_m else None

    # Injury IR does not cover
    bench_dyn_ir = [
        {'name': 'Bench WR', 'pos': 'WR', 'team': 'GB', 'bye': 8, 'injury': {'status': 'IR'}},
    ]
    mgr.save_roster_snapshots(
        'lg_dyn',
        [{'team_id': 'mine', 'starters': [{'name': 'Starter WR1', 'pos': 'WR', 'team': 'DAL', 'bye': 7}], 'bench': bench_dyn_ir}],
        snapshot_date='2026-09-05', db_path=db
    )
    res_ir = mgr.get_waiver_matrix(league_id='lg_dyn', db_path=db)
    wr9_rec_ir = next(r for r in res_ir if r['player']['id'] == 'cand_wr_bye9')
    wr9_ir_m = next((m for m in wr9_rec_ir['need_matches'] if m['type'] == 'BYE_FILLER'), None)
    wr9_ir_bye_target = wr9_ir_m.get('target_player') if wr9_ir_m else None

    # Injury DOUBTFUL covers
    bench_dyn_doubtful = [
        {'name': 'Bench WR', 'pos': 'WR', 'team': 'GB', 'bye': 8, 'injury': {'status': 'DOUBTFUL'}},
    ]
    mgr.save_roster_snapshots(
        'lg_dyn',
        [{'team_id': 'mine', 'starters': [{'name': 'Starter WR1', 'pos': 'WR', 'team': 'DAL', 'bye': 7}], 'bench': bench_dyn_doubtful}],
        snapshot_date='2026-09-06', db_path=db
    )
    res_doubtful = mgr.get_waiver_matrix(league_id='lg_dyn', db_path=db)
    wr9_rec_doubtful = next(r for r in res_doubtful if r['player']['id'] == 'cand_wr_bye9')
    wr9_doubtful_bye_tags = [m['tag'] for m in wr9_rec_doubtful['need_matches'] if m['type'] == 'BYE_FILLER']

    # Restore owned RB starter + two RB bench entries (including duplicate normalized starter variant Ken Walker III)
    starters_walker = [
        {'name': 'Ken Walker', 'pos': 'RB', 'team': 'SEA', 'bye': 10},
    ]
    bench_walker_variants = [
        {'name': 'Ken Walker III', 'pos': 'RB', 'team': 'SEA', 'bye': 10},
        {'name': 'Zach Charbonnet', 'pos': 'RB', 'team': 'SEA', 'bye': 10},
    ]
    mgr.save_roster_snapshots(
        'lg_dyn',
        [{'team_id': 'mine', 'starters': starters_walker, 'bench': bench_walker_variants}],
        snapshot_date='2026-09-07', db_path=db
    )

    # Explicit waiver snapshot has ['Ken Walker'], overriding ownership
    conn = mgr.get_db_connection(db)
    conn.execute(
        "INSERT INTO waiver_snapshots (snapshot_date, league_id, available_players_json, refreshed_at) VALUES (?, ?, ?, ?)",
        ('2026-09-07', 'lg_dyn', json.dumps([{'name': 'Ken Walker'}]), '2026-09-07T00:00:00Z')
    )
    conn.commit()
    conn.close()
    res_explicit = mgr.get_waiver_matrix(league_id='lg_dyn', db_path=db)
    walker_in_res = next((r for r in res_explicit if r['player']['id'] == 'owned_star'), None)
    walker_avail_count = walker_in_res['available_count'] if walker_in_res else 0
    walker_hc_m = next((m for m in walker_in_res['need_matches'] if m['type'] == 'HANDCUFF'), None) if walker_in_res else None
    walker_handcuff_target = walker_hc_m.get('target_player') if walker_hc_m else None

    # Newest explicit-empty snapshot falls back to roster ownership without scanning backward
    conn = mgr.get_db_connection(db)
    conn.execute(
        "INSERT INTO waiver_snapshots (snapshot_date, league_id, available_players_json, refreshed_at) VALUES (?, ?, ?, ?)",
        ('2026-09-08', 'lg_dyn', '[]', '2026-09-08T00:00:00Z')
    )
    conn.commit()
    conn.close()
    res_fallback_empty = mgr.get_waiver_matrix(league_id='lg_dyn', db_path=db)
    walker_in_fallback = next((r for r in res_fallback_empty if r['player']['id'] == 'owned_star'), None)

    # Missing selected-team fallback
    mgr.save_league(
        'lg_fallback', 'manual', 'Fallback League',
        settings={'leagueType': 'dynasty'},
        my_team_id='nonexistent', db_path=db
    )
    mgr.save_roster_snapshots(
        'lg_fallback',
        [{'team_id': 'mine', 'starters': [{'name': 'Injured QB', 'pos': 'QB', 'injury': {'status': 'OUT'}}], 'bench': []}],
        snapshot_date='2026-09-01', db_path=db
     )
    set_pool([{'id': 'qb1', 'name': 'Test QB', 'pos': 'QB', 'dynSF': 10, 'redraft': 10}])
    res_fallback_team = mgr.get_waiver_matrix(league_id='lg_fallback', db_path=db)
    fallback_needs = res_fallback_team[0]['need_matches'] if res_fallback_team else []

    # Mixed format isolation and override
    set_pool([{'id': 'p_mix', 'name': 'Player Mix', 'pos': 'RB', 'dynSF': 12, 'dyn1QB': 25, 'redraft': 45}])
    red_single = mgr.get_waiver_matrix(league_id='lg_red', format_key='dyn_sf', db_path=db)
    dyn_all = mgr.get_waiver_matrix(format_key='dyn_sf', db_path=db)
    red_all = mgr.get_waiver_matrix(format_key='red_ppr', db_path=db)

    # Full ordered tag emission fixture (Finding 7)
    # Single league, single candidate triggers all 5 tiers:
    # 1) INJURY_SUB for Injured RB 1 (IR)
    # 2) INJURY_SUB for Injured RB 2 (OUT)
    # 3) HANDCUFF for Ken Walker (SEA)
    # 4) UPGRADE over Bench RB Target (+66.7 score upgrade)
    # 5) BYE_FILLER for Ken Walker (Week 7)
    # 6) EMPTY_SLOT for unfilled 4th starting RB slot
    mgr.save_league(
        'lg_all_needs', 'manual', 'All Needs League',
        settings={'leagueType': 'dynasty', 'roster_positions': ['RB', 'RB', 'RB', 'RB']},
        my_team_id='mine', db_path=db
    )
    starters_all = [
        {'name': 'Injured RB 1', 'pos': 'RB', 'team': 'KC', 'bye': 5, 'injury': {'status': 'IR'}},
        {'name': 'Injured RB 2', 'pos': 'RB', 'team': 'BUF', 'bye': 6, 'injury': {'status': 'OUT'}},
        {'name': 'Ken Walker', 'pos': 'RB', 'team': 'SEA', 'bye': 7},
    ]
    bench_all = [
        {'name': 'Bench RB Target', 'pos': 'RB', 'team': 'GB', 'bye': 7, 'dynSF': 250},
    ]
    mgr.save_roster_snapshots(
        'lg_all_needs',
        [{'team_id': 'mine', 'starters': starters_all, 'bench': bench_all}],
        snapshot_date='2026-09-01', db_path=db
    )
    all_needs_candidate = [
        {'id': 'all_needs_rb', 'name': 'All Needs RB', 'pos': 'RB', 'team': 'SEA', 'bye': 9, 'dynSF': 50, 'redraft': 50}
    ]
    set_pool(all_needs_candidate)
    all_needs_res = mgr.get_waiver_matrix(league_id='lg_all_needs', db_path=db)
    full_ordered_matches = [
        {'type': m['type'], 'target_player': m.get('target_player'), 'score_gain': m.get('score_gain')}
        for m in all_needs_res[0]['need_matches']
    ] if all_needs_res else []

    print(json.dumps({
        'wr9_bye_target': wr9_bye_target,
        'wr9_bye_week': wr9_bye_week,
        'wr7_bye_found': wr7_bye_found,
        'next_starter_targets': next_starter_targets,
        'handcuff_target': handcuff_target,
        'taxi_in_res': taxi_in_res,
        'ir_in_res': ir_in_res,
        'wr9_diff_bye_count': len(wr9_diff_bye_tags),
        'wr9_miss_bye_count': len(wr9_miss_bye_tags),
        'wr9_out_bye_target': wr9_out_bye_target,
        'wr9_ir_bye_target': wr9_ir_bye_target,
        'wr9_doubtful_bye_count': len(wr9_doubtful_bye_tags),
        'walker_avail_count': walker_avail_count,
        'walker_handcuff_target': walker_handcuff_target,
        'walker_in_fallback': walker_in_fallback is not None,
        'fallback_team_need_type': fallback_needs[0]['type'] if fallback_needs else None,
        'red_single_format': red_single[0]['format_key'] if red_single else None,
        'red_single_rank': red_single[0]['rank'] if red_single else None,
        'dyn_all_leagues': [avail['league_id'] for r in dyn_all for avail in r['available_in']],
        'red_all_leagues': [avail['league_id'] for r in red_all for avail in r['available_in']],
        'full_ordered_matches': full_ordered_matches,
    }))
`;

  const needsRes = pyRunner(r07NeedMatchingScript);
  eq(
    needsRes.wr9_bye_target,
    'Starter WR1',
    'Same-bye healthy bench does not cover; first starter in roster order is labeled',
  );
  eq(needsRes.wr9_bye_week, 7, 'Bye week matches starter bye');
  eq(
    needsRes.wr7_bye_found,
    false,
    'Candidate cannot fill the sole uncovered starter bye; the other starter is bench-covered',
  );
  eq(
    needsRes.next_starter_targets,
    ['Starter WR2'],
    'Without healthy bench coverage, same-bye candidate labels the next uncovered starter',
  );
  eq(
    needsRes.handcuff_target,
    'Ken Walker',
    'Direct handcuff matches first owned RB in roster order (Ken Walker over Charbonnet)',
  );
  eq(needsRes.taxi_in_res, false, 'Taxi squad players are excluded by fallback roster ownership');
  eq(needsRes.ir_in_res, false, 'IR players are excluded by fallback roster ownership');
  eq(needsRes.wr9_diff_bye_count, 0, 'Healthy bench player with differing bye covers starter');
  eq(needsRes.wr9_miss_bye_count, 0, 'Healthy bench player with missing bye covers starter');
  eq(
    needsRes.wr9_out_bye_target,
    'Starter WR1',
    'Bench player with OUT status does not cover starter',
  );
  eq(
    needsRes.wr9_ir_bye_target,
    'Starter WR1',
    'Bench player with IR status does not cover starter',
  );
  eq(
    needsRes.wr9_doubtful_bye_count,
    0,
    'Bench player with DOUBTFUL status covers starter (no bye filler emitted)',
  );
  eq(
    needsRes.walker_avail_count,
    1,
    'Newest nonempty waiver snapshot overrides roster ownership, making owned player available',
  );
  eq(
    needsRes.walker_handcuff_target,
    'Zach Charbonnet',
    'Waiver candidate owned on roster excludes self and duplicate-normalized variants to tag first different RB',
  );
  eq(
    needsRes.walker_in_fallback,
    false,
    'Newest explicit-empty snapshot does not scan backward to older snapshot; falls back to ownership',
  );
  eq(
    needsRes.fallback_team_need_type,
    'INJURY_SUB',
    'Missing selected team ID falls back to first league roster for need matching',
  );
  eq(
    needsRes.red_single_format,
    'red_ppr',
    'Selected league format overrides passed dyn_sf format parameter',
  );
  eq(needsRes.red_single_rank, 45.0, 'Resolved rank uses selected league redraft format');
  assert(
    needsRes.dyn_all_leagues.includes('lg_dyn') && !needsRes.dyn_all_leagues.includes('lg_red'),
    'Dynasty format evaluation isolates dynasty leagues from redraft',
  );
  assert(
    needsRes.red_all_leagues.includes('lg_red') && !needsRes.red_all_leagues.includes('lg_dyn'),
    'Redraft format evaluation isolates redraft leagues from dynasty',
  );
  eq(
    needsRes.full_ordered_matches,
    [
      { type: 'INJURY_SUB', target_player: 'Injured RB 1', score_gain: null },
      { type: 'INJURY_SUB', target_player: 'Injured RB 2', score_gain: null },
      { type: 'HANDCUFF', target_player: 'Ken Walker', score_gain: null },
      { type: 'UPGRADE', target_player: 'Bench RB Target', score_gain: 66.7 },
      { type: 'BYE_FILLER', target_player: 'Ken Walker', score_gain: null },
      { type: 'EMPTY_SLOT', target_player: null, score_gain: null },
    ],
    'Need matches emitted in strict canonical tier order with structured target and score gain',
  );

  // 5. Spec C: Injury-Adjusted Waiver Order, Tie-Breaking Heap Parity, Need Suppression, and Long-form Aliases
  const specCWaiversScript = `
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

db = os.environ["TEST_DB"]

# Setup test league
mgr.save_league(
    'lg_spec_c', 'manual', 'Spec C Waiver League',
    settings={'leagueType': 'redraft', 'roster_positions': ['RB', 'RB']},
    my_team_id='my_spec_c_team', db_path=db
)

# Starters with long-form and code aliases
starters = [
    {'name': 'Alias Starter 1', 'pos': 'RB', 'team': 'KC', 'bye': 5, 'injury': {'status': 'Injured Reserve'}},
    {'name': 'Alias Starter 2', 'pos': 'RB', 'team': 'BUF', 'bye': 6, 'injury': {'status': 'out'}},
]
# Bench player 1 is on IR (cannot cover bye), Bench player 2 is DOUBTFUL (can cover bye), Bench player 3 is healthy weak bench (rank 200)
bench = [
    {'name': 'Bench IR Guy', 'pos': 'RB', 'team': 'MIA', 'bye': 8, 'injury': {'status': 'Injured Reserve'}, 'red_1qb_ppr': 180},
    {'name': 'Bench Doubtful Guy', 'pos': 'RB', 'team': 'GB', 'bye': 9, 'injury': {'status': 'doubtful'}, 'red_1qb_ppr': 190},
    {'name': 'Weak Bench Target', 'pos': 'RB', 'team': 'SF', 'bye': 10, 'red_1qb_ppr': 200}, # score = 100 - 199/3 = 33.7
]
mgr.save_roster_snapshots(
    'lg_spec_c',
    [{'team_id': 'my_spec_c_team', 'starters': starters, 'bench': bench}],
    snapshot_date='2026-10-11', db_path=db
)

# Pool candidates:
# 1. ir_star: raw rank 10, 4-week IR -> redraftPenalty = 0.20, score = (100 - 9/3) * 0.8 = 77.6
# 2. healthy_solid: raw rank 30, healthy -> redraftPenalty = 0.0, score = 100 - 29/3 = 90.3
# 3. tie_pool_1: raw rank 100, healthy -> score = 67.0
# 4. tie_pool_2: raw rank 100, healthy -> score = 67.0 (identical score and rank to tie_pool_1; tie_pool_1 is earlier in pool)
# 5. small_upgrade: rank 190 -> score 37.0; gap over injury-adjusted Bench IR Guy (32.3) is 4.7 < 5.
# 6. valid_upgrade: rank 180 -> score 40.3; gap over injury-adjusted Bench IR Guy (32.3) is 8.0 >= 5.
# 7. ir_top_asset: raw rank 1, IR -> unavailable -> NO immediate need tags even though raw rank 1
pool_candidates = [
    {'id': 'cand_ir_star', 'name': 'IR Star', 'pos': 'RB', 'team': 'KC', 'bye': 11, 'injury': {'status': 'IR'}, 'red_1qb_ppr': 10},
    {'id': 'cand_healthy_solid', 'name': 'Healthy Solid', 'pos': 'RB', 'team': 'DAL', 'bye': 11, 'red_1qb_ppr': 30},
    {'id': 'cand_tie_1', 'name': 'Tie Pool One', 'pos': 'RB', 'team': 'PHI', 'bye': 11, 'red_1qb_ppr': 100},
    {'id': 'cand_tie_2', 'name': 'Tie Pool Two', 'pos': 'RB', 'team': 'NYG', 'bye': 11, 'red_1qb_ppr': 100},
    {'id': 'cand_small_up', 'name': 'Small Upgrade Cand', 'pos': 'RB', 'team': 'DEN', 'bye': 11, 'red_1qb_ppr': 190},
    {'id': 'cand_valid_up', 'name': 'Valid Upgrade Cand', 'pos': 'RB', 'team': 'LAC', 'bye': 11, 'red_1qb_ppr': 180},
    {'id': 'cand_ir_top', 'name': 'IR Top Asset', 'pos': 'RB', 'team': 'KC', 'bye': 11, 'injury': {'status': 'IR'}, 'red_1qb_ppr': 1},
]
pool_json_file = os.path.join(os.path.dirname(db), "test_spec_c_pool.json")
def set_test_pool(players, injuries_updated_val="2026-10-11T12:00:00Z"):
    payload = {
        "players": players,
        "injuriesUpdated": injuries_updated_val,
    }
    with open(pool_json_file, "w") as f:
        json.dump(payload, f)
    mgr.PLAYERS_JSON = pool_json_file
    mgr.invalidate_player_dataset()
    mgr.load_players_data()

set_test_pool(pool_candidates)

# 1. Test adjusted ordering vs raw rank:
res_all = mgr.get_waiver_matrix(league_id='lg_spec_c', limit=10, format_key='red_ppr', db_path=db)
all_names = [r['name'] for r in res_all]

healthy_solid_rec = next(r for r in res_all if r['name'] == 'Healthy Solid')
ir_star_rec = next(r for r in res_all if r['name'] == 'IR Star')
ir_top_rec = next(r for r in res_all if r['name'] == 'IR Top Asset')
valid_up_rec = next(r for r in res_all if r['name'] == 'Valid Upgrade Cand')
small_up_rec = next(r for r in res_all if r['name'] == 'Small Upgrade Cand')

# 2. Heap and full-sort paths preserve input order on exact ties; zero limit intentionally returns no rows.
set_test_pool([pool_candidates[2], pool_candidates[3]]) # tie_pool_1 and tie_pool_2
heap_tie_res = mgr.get_waiver_matrix(league_id='lg_spec_c', limit=2, format_key='red_ppr', db_path=db)
full_tie_res = mgr.get_waiver_matrix(league_id='lg_spec_c', limit=-1, format_key='red_ppr', db_path=db)

# 3. Test needs_only filters out unavailable assets even if rank 1:
set_test_pool([pool_candidates[6], pool_candidates[1]]) # ir_top and healthy_solid
needs_only_res = mgr.get_waiver_matrix(league_id='lg_spec_c', needs_only=True, limit=10, format_key='red_ppr', db_path=db)
needs_only_names = [r['name'] for r in needs_only_res]

print(json.dumps({
    'healthy_score': healthy_solid_rec['score'],
    'healthy_rank': healthy_solid_rec['rank'],
    'ir_star_score': ir_star_rec['score'],
    'ir_star_rank': ir_star_rec['rank'],
    'healthy_before_ir_star': all_names.index('Healthy Solid') < all_names.index('IR Star'),
    'ir_star_adjustment': ir_star_rec.get('injury_adjustment'),
    'ir_top_need_matches_count': len(ir_top_rec.get('need_matches', [])),
    'valid_up_matches': [
        {'type': m['type'], 'target_player': m.get('target_player'), 'score_gain': m.get('score_gain')}
        for m in valid_up_rec.get('need_matches', []) if m['type'] == 'UPGRADE'
    ],
    'small_up_matches': [
        {'type': m['type'], 'target_player': m.get('target_player'), 'score_gain': m.get('score_gain')}
        for m in small_up_rec.get('need_matches', []) if m['type'] == 'UPGRADE'
    ],
    'heap_tie_first': heap_tie_res[0]['name'] if heap_tie_res else None,
    'full_tie_first': full_tie_res[0]['name'] if full_tie_res else None,
    'needs_only_names': needs_only_names,
    'starter_alias_matches': [
        {'type': m['type'], 'target_player': m.get('target_player'), 'status': m.get('status')}
        for m in healthy_solid_rec.get('need_matches', []) if m['type'] == 'INJURY_SUB'
    ],
}))
`;

  const specCRes = pyRunner(specCWaiversScript);

  // A. Adjusted ordering drops better raw-ranked injured player below worse raw-ranked healthy player
  assert(
    specCRes.healthy_before_ir_star,
    'Healthy player (raw rank 30, score 90.3) sorts BEFORE 4-week IR player (raw rank 10, adjusted score 77.6)',
  );
  eq(specCRes.healthy_rank, 30.0, 'Source rank 30 remains untouched for healthy player');
  eq(specCRes.ir_star_rank, 10.0, 'Source rank 10 remains untouched for IR player');
  eq(specCRes.healthy_score, 90.3, 'Healthy score correctly computed');
  eq(specCRes.ir_star_score, 77.6, 'IR score reflects 20% duration penalty');
  eq(
    specCRes.ir_star_adjustment,
    {
      status: 'IR',
      estimatedWeeks: 4,
      outForSeason: false,
      redraftPenalty: 0.2,
      dynastyPenalty: 0.05,
    },
    'injury_adjustment payload explains displayed rating on waiver row',
  );

  // B. Exact ties in score and rank preserve player pool order in heap and full sort
  eq(
    specCRes.heap_tie_first,
    'Tie Pool One',
    'Heap sort (limit > 0) preserves pool order on exact tie',
  );
  eq(
    specCRes.full_tie_first,
    'Tie Pool One',
    'Full sort (limit <= 0) preserves pool order on exact tie',
  );

  // C. Unavailable candidates suppressed from immediate need matches
  eq(
    specCRes.ir_top_need_matches_count,
    0,
    'Unavailable IR candidate has zero immediate need matches despite raw rank 1',
  );
  assert(
    !specCRes.needs_only_names.includes('IR Top Asset'),
    'Unavailable IR candidate omitted when needs_only=True',
  );
  assert(
    specCRes.needs_only_names.includes('Healthy Solid'),
    'Healthy candidate included when needs_only=True',
  );

  // D. Upgrade score threshold >= 5.0 and structured properties
  eq(
    specCRes.valid_up_matches,
    [{ type: 'UPGRADE', target_player: 'Bench IR Guy', score_gain: 8.0 }],
    'Valid upgrade >= 5.0 score points emitted with structured target_player and score_gain',
  );
  eq(
    specCRes.small_up_matches,
    [],
    'Small upgrade < 5.0 score points is suppressed from upgrade matches',
  );

  // E. Long-form and code aliases correctly match injured starters
  eq(
    specCRes.starter_alias_matches,
    [
      { type: 'INJURY_SUB', target_player: 'Alias Starter 1', status: 'IR' },
      { type: 'INJURY_SUB', target_player: 'Alias Starter 2', status: 'OUT' },
    ],
    'Injured starters with long-form Injured Reserve and lowercase out recognized as canonical IR and OUT',
  );

  // F. Stale waiver_snapshots older than latest roster_snapshots are ignored, and live sync clears them
  const staleWaiverDb = join(tempDir, 'stale_waiver_test.db');
  const staleWaiverScript = `
import json, os, sys
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr

db = ${JSON.stringify(staleWaiverDb)}
mgr.init_db(db)

pool = [
    {"id": "p_gibbs", "name": "Jahmyr Gibbs", "pos": "RB", "team": "DET", "redraft": 1.0, "dynSF": 5.0},
    {"id": "p_chase", "name": "Ja'Marr Chase", "pos": "WR", "team": "CIN", "redraft": 2.0, "dynSF": 2.0},
    {"id": "p_fa", "name": "Actual Free Agent", "pos": "WR", "team": "MIA", "redraft": 180.0, "dynSF": 180.0},
]
fixture_players_path = os.path.join(os.path.dirname(db), "stale_waiver_players.json")
with open(fixture_players_path, "w", encoding="utf-8") as f:
    json.dump({"players": pool}, f)
mgr.PLAYERS_JSON = fixture_players_path
mgr.invalidate_player_dataset()

# League 1: ESPN league with stale older waiver_snapshot (2026-12-20) and newer roster_snapshots (2026-12-22)
mgr.save_league("lg_espn_stale", "espn", "ESPN Redraft", "2026", {"leagueType": "redraft"}, "1", "platform", db_path=db)
mgr.save_waiver_snapshot("lg_espn_stale", pool, snapshot_date="2026-12-20", db_path=db)
mgr.save_roster_snapshots(
    "lg_espn_stale",
    [
        {"team_id": "1", "starters": [{"name": "Jahmyr Gibbs", "pos": "RB", "team": "DET"}], "bench": []},
        {"team_id": "2", "starters": [{"name": "Ja'Marr Chase", "pos": "WR", "team": "CIN"}], "bench": []},
    ],
    snapshot_date="2026-12-22",
    db_path=db,
)
matrix_after_newer_rosters = mgr.get_waiver_matrix(league_id="lg_espn_stale", format_key="red_1qb", db_path=db)
avail_names_after_newer_rosters = [w["name"] for w in matrix_after_newer_rosters]

# League 2: Same-day stale waiver_snapshot cleared automatically when live provider sync persists
mgr.save_league("lg_sleeper_clear", "sleeper", "Sleeper Dynasty", "2026", {"leagueType": "dynasty", "type": 2}, "1", "platform", db_path=db)
mgr.save_waiver_snapshot("lg_sleeper_clear", pool, db_path=db)
prep = mgr.PreparedLeagueSync(
    league_id="lg_sleeper_clear",
    name="Sleeper Dynasty",
    platform="sleeper",
    season="2026",
    discriminator="sleeper",
    ok=True,
    settings={"platformLeagueId": "999111", "type": 2},
    roster_rows=[
        {"team_id": "1", "owner_name": "Owner1", "team_name": "Team 1", "starters": [{"name": "Jahmyr Gibbs", "pos": "RB", "team": "DET"}], "bench": [], "taxi": [], "ir": [], "wins": 5, "losses": 1, "points": 500.0},
        {"team_id": "2", "owner_name": "Owner2", "team_name": "Team 2", "starters": [{"name": "Ja'Marr Chase", "pos": "WR", "team": "CIN"}], "bench": [], "taxi": [], "ir": [], "wins": 4, "losses": 2, "points": 450.0},
    ],
    matching_roster_ids=["1"],
)
mgr.persist_prepared_sync(prep, db_path=db)
conn = mgr.get_db_connection(db)
remaining_waiver_rows = conn.execute("SELECT COUNT(*) as c FROM waiver_snapshots WHERE league_id='lg_sleeper_clear'").fetchone()["c"]
conn.close()
matrix_after_sync = mgr.get_waiver_matrix(league_id="lg_sleeper_clear", format_key="dyn_sf", db_path=db)
avail_names_after_sync = [w["name"] for w in matrix_after_sync]

print(json.dumps({
    "avail_after_newer": avail_names_after_newer_rosters,
    "remaining_waiver_rows": remaining_waiver_rows,
    "avail_after_sync": avail_names_after_sync,
}))
`;
  const staleRes = runPythonJson(staleWaiverScript);
  eq(
    staleRes.avail_after_newer,
    ['Actual Free Agent'],
    'Stale older waiver_snapshots do not mark rostered players available when newer roster_snapshots exist',
  );
  eq(
    staleRes.remaining_waiver_rows,
    0,
    'Live provider sync clears stale waiver_snapshots rows for the synced league',
  );
  eq(
    staleRes.avail_after_sync,
    ['Actual Free Agent'],
    'Waiver matrix after live provider sync excludes all rostered players even on same day',
  );

  // G. Week 16 season-aware redraft vs dynasty waiver penalties and hide_unavailable filter
  const w16Db = join(tempDir, 'week16_waiver_test.db');
  const w16Script = `
import datetime, json, os, sys
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr

class Week16DateTime(datetime.datetime):
    @classmethod
    def now(cls, tz=None):
        dt = datetime.datetime(2026, 12, 27, 12, 0, 0, tzinfo=datetime.timezone.utc)
        if tz is not None:
            return dt.astimezone(tz)
        return dt

datetime.datetime = Week16DateTime

db = ${JSON.stringify(w16Db)}
mgr.init_db(db)

pool = [
    {"id": "w16_ofs_ir", "name": "OFS IR Star", "pos": "WR", "team": "KC", "injury": {"status": "IR", "returnDate": "2027-01-16"}, "red_1qb_ppr": 14, "dynSF": 4},
    {"id": "w16_indef_ir", "name": "Indef IR Star", "pos": "RB", "team": "BUF", "injury": {"status": "IR"}, "red_1qb_ppr": 16, "dynSF": 16},
    {"id": "w16_out_2wk", "name": "Two Week Out", "pos": "WR", "team": "DAL", "injury": {"status": "OUT", "returnDate": "2027-01-10"}, "red_1qb_ppr": 44, "dynSF": 44},
    {"id": "w16_ir_1wk", "name": "One Week IR", "pos": "RB", "team": "SF", "injury": {"status": "IR", "returnDate": "2027-01-03"}, "red_1qb_ppr": 47, "dynSF": 47},
    {"id": "w16_healthy", "name": "Healthy Starter", "pos": "WR", "team": "PHI", "red_1qb_ppr": 75, "dynSF": 75},
    {"id": "w16_q", "name": "Questionable Guy", "pos": "RB", "team": "MIA", "injury": {"status": "QUESTIONABLE"}, "red_1qb_ppr": 120, "dynSF": 120},
    {"id": "w16_d", "name": "Doubtful Guy", "pos": "WR", "team": "GB", "injury": {"status": "DOUBTFUL"}, "red_1qb_ppr": 130, "dynSF": 130},
    {"id": "w16_pup", "name": "PUP Stash", "pos": "TE", "team": "DEN", "injury": {"status": "PUP"}, "red_1qb_ppr": 90, "dynSF": 90},
    {"id": "w16_susp", "name": "Suspended Guy", "pos": "WR", "team": "LAC", "injury": {"status": "SUSPENDED"}, "red_1qb_ppr": 95, "dynSF": 95},
]
pool_path = os.path.join(os.path.dirname(db), "w16_pool.json")
with open(pool_path, "w", encoding="utf-8") as f:
    json.dump({"players": pool, "injuriesUpdated": "2026-12-27T12:00:00Z"}, f)
mgr.PLAYERS_JSON = pool_path
mgr.invalidate_player_dataset()

mgr.save_league("lg_w16_red", "manual", "W16 Redraft", "2026", {"leagueType": "redraft"}, "t1", db_path=db)
mgr.save_roster_snapshots("lg_w16_red", [{"team_id": "t1", "starters": [], "bench": []}], snapshot_date="2026-12-27", db_path=db)

mgr.save_league("lg_w16_dyn", "manual", "W16 Dynasty", "2026", {"leagueType": "dynasty", "type": 2}, "t1", db_path=db)
mgr.save_roster_snapshots("lg_w16_dyn", [{"team_id": "t1", "starters": [], "bench": []}], snapshot_date="2026-12-27", db_path=db)

red_all = mgr.get_waiver_matrix(league_id="lg_w16_red", limit=20, format_key="red_ppr", db_path=db)
red_avail_only = mgr.get_waiver_matrix(league_id="lg_w16_red", limit=20, format_key="red_ppr", hide_unavailable=True, db_path=db)
dyn_all = mgr.get_waiver_matrix(league_id="lg_w16_dyn", limit=20, format_key="dyn_sf", db_path=db)

red_by_name = {r["name"]: r for r in red_all}
dyn_by_name = {r["name"]: r for r in dyn_all}

print(json.dumps({
    "red_order": [r["name"] for r in red_all],
    "red_scores": {k: v["score"] for k, v in red_by_name.items()},
    "red_ofs_adj": red_by_name["OFS IR Star"]["injury_adjustment"],
    "red_indef_adj": red_by_name["Indef IR Star"]["injury_adjustment"],
    "red_hide_unavail_names": [r["name"] for r in red_avail_only],
    "dyn_elite_score": dyn_by_name["OFS IR Star"]["score"],
    "dyn_elite_adj": dyn_by_name["OFS IR Star"]["injury_adjustment"],
}))
`;
  const w16Res = runPythonJson(w16Script);
  const w16Order = w16Res.red_order;
  assert(
    w16Order.indexOf('Healthy Starter') < w16Order.indexOf('One Week IR'),
    'Week 16 Redraft: healthy rank #75 sorts above 1-week IR rank #47',
  );
  assert(
    w16Order.indexOf('One Week IR') < w16Order.indexOf('Two Week Out'),
    'Week 16 Redraft: 1-week IR rank #47 sorts above 2-week OUT rank #44',
  );
  assert(
    w16Order.indexOf('Two Week Out') < w16Order.indexOf('OFS IR Star'),
    'Week 16 Redraft: 2-week OUT rank #44 sorts above out-for-season IR rank #14',
  );
  assert(
    w16Order.indexOf('OFS IR Star') < w16Order.indexOf('Indef IR Star'),
    'Week 16 Redraft: out-for-season IR rank #14 sorts above indefinite IR rank #16',
  );
  eq(w16Res.red_scores['OFS IR Star'], 9.6, 'Week 16 Redraft: OFS IR rank #14 drops to score 9.6');
  eq(
    w16Res.red_scores['Indef IR Star'],
    9.5,
    'Week 16 Redraft: indefinite IR rank #16 drops to score 9.5',
  );
  eq(
    w16Res.red_ofs_adj.outForSeason,
    true,
    'Week 16 Redraft: OFS IR Star flagged outForSeason=true',
  );
  eq(
    w16Res.red_indef_adj.outForSeason,
    true,
    'Week 16 Redraft: Indef IR Star flagged outForSeason=true',
  );
  eq(
    w16Res.dyn_elite_score,
    84.1,
    'Week 16 Dynasty: elite out-for-season IR rank #4 retains strong score 84.1',
  );
  eq(
    w16Res.dyn_elite_adj,
    {
      status: 'IR',
      estimatedWeeks: 3,
      outForSeason: true,
      redraftPenalty: 0.9,
      dynastyPenalty: 0.15,
    },
    'Week 16 Dynasty: elite out-for-season IR adjustment caps dynasty penalty at 0.15',
  );
  eq(
    w16Res.red_hide_unavail_names,
    ['Healthy Starter', 'Questionable Guy', 'Doubtful Guy'],
    'hide_unavailable=True excludes OUT/IR/PUP/SUSPENDED while keeping healthy, Q, and D candidates',
  );
} finally {
  cleanupTempDir();
}

const suitePassed = finishSuite('Waivers & Market Radar, Need Matching & Team Rooms');
if (!suitePassed) {
  process.exit(1);
}
