// Test suite for Multi-League Profiles, Manifest Management, and Workspace Switching
import { createRequire } from 'node:module';
import { assert, eq, finishSuite, printSuiteHeader, resetFailures } from './test-helper.mjs';

const require = createRequire(import.meta.url);
const L = require('../draft-logic.js');

resetFailures();
printSuiteHeader('Multi-League Profiles & Manifest Management');

// 1. Manifest Initialization
const defaultManifest = L.createDefaultLeagueManifest();
eq(defaultManifest.version, 1, 'Manifest has schema version 1');
eq(defaultManifest.activeLeagueId, 'league_default', 'Default active league id is league_default');
eq(defaultManifest.leagues.length, 1, 'Default manifest contains 1 initial league');
eq(defaultManifest.leagues[0].name, "Ken's Draft Board", 'Initial league name is default');

const customManifest = L.createDefaultLeagueManifest('Dynasty Superflex 2026', 'league_custom_1');
eq(customManifest.activeLeagueId, 'league_custom_1', 'Custom manifest sets active league id');
eq(
  customManifest.leagues[0].name,
  'Dynasty Superflex 2026',
  'Custom manifest sets custom league name',
);

// 2. League Profile Creation
const sampleState = {
  settings: {
    teams: 10,
    slot: 3,
    rounds: 20,
    mode: 'snake',
    scoring: 'ppr',
    qbFormat: '1qb',
    rosterSlots: { qb: 1, rb: 2, wr: 2, te: 1, flex: 2, superflex: 0, k: 1, dst: 1, bench: 10 },
  },
  keepers: [{ id: 'k1', slot: 3, round: 5, playerId: 10, customName: null, customPos: 'WR' }],
  log: [
    { overall: 1, playerId: 0, mine: false },
    { overall: 2, playerId: 4, mine: false },
    { overall: 3, playerId: 10, mine: true, isKeeper: true },
  ],
  watchlist: [20, 25, 30],
  queue: [25, 30],
  tradedPicks: { 5: 2 },
};

const profile = L.createLeagueProfile('Work Redraft League', 'league_work_1', sampleState);
eq(profile.id, 'league_work_1', 'Profile has requested id');
eq(profile.name, 'Work Redraft League', 'Profile has requested name');
eq(profile.settings.leagueName, 'Work Redraft League', 'Settings leagueName synced');
eq(profile.settings.teams, 10, 'Preserves settings team count');
eq(profile.keepers.length, 1, 'Preserves keeper configuration');
eq(profile.log.length, 3, 'Preserves draft log');
eq(profile.watchlist, [20, 25, 30], 'Preserves watchlist');
eq(profile.queue, [25, 30], 'Preserves draft queue');
eq(profile.tradedPicks, { 5: 2 }, 'Preserves traded picks');

// 3. Duplicate League Settings (Clone rules & slots, fresh draft board)
const cloned = L.duplicateLeagueSettings(sampleState, 'Work Redraft 2027', 'league_work_cloned');
eq(cloned.id, 'league_work_cloned', 'Cloned profile receives new ID');
eq(cloned.name, 'Work Redraft 2027', 'Cloned profile receives new name');
eq(cloned.settings.leagueName, 'Work Redraft 2027', 'Cloned settings has new league name');
eq(cloned.settings.teams, 10, 'Cloned settings preserves teams');
eq(cloned.settings.rosterSlots.flex, 2, 'Cloned settings preserves roster slots');
eq(cloned.keepers.length, 0, 'Cloned league starts with fresh keepers');
eq(cloned.log.length, 0, 'Cloned league starts with empty draft board');
eq(cloned.tradedPicks, {}, 'Cloned league starts with empty traded picks');
eq(cloned.watchlist, [20, 25, 30], 'Cloned league retains user watchlist');

// Duplicate fallback naming when new name omitted
const autoNamedCopy = L.duplicateLeagueSettings(sampleState);
assert(autoNamedCopy.name.includes('(Copy)'), 'Generates (Copy) suffix when name omitted');

// 4. Multi-League Backup Serialization & Deserialization
const multiLeaguesMap = {
  [defaultManifest.activeLeagueId]: profile,
  [cloned.id]: cloned,
};
const backupPayload = L.serializeLeagueBackup(defaultManifest, multiLeaguesMap);
eq(
  backupPayload.backupType,
  'fantasy_drafter_multi_league_backup',
  'Backup has correct type identifier',
);
eq(backupPayload.manifest.activeLeagueId, 'league_default', 'Backup preserves manifest active ID');
assert(backupPayload.leagues[cloned.id] != null, 'Backup includes cloned league profile');

const deserializedMulti = L.deserializeLeagueBackup(backupPayload);
eq(deserializedMulti.ok, true, 'Successfully deserializes multi-league backup');
eq(deserializedMulti.type, 'multi', 'Reports multi-league type');
eq(deserializedMulti.manifest.leagues.length, 1, 'Manifest preserved in multi restore');
assert(deserializedMulti.leagues[cloned.id] != null, 'Restored cloned league in map');

// 5. Single-League JSON Import Compatibility
const singleSerialized = L.serializeDraftState({
  settings: { leagueName: 'Standalone League', teams: 12, mySlot: 1 },
  draftLog: [{ overall: 1, playerId: 5, mine: true }],
  watchlist: [12],
});
const deserializedSingle = L.deserializeLeagueBackup(singleSerialized);
eq(deserializedSingle.ok, true, 'Successfully deserializes single-league draft payload');
eq(deserializedSingle.type, 'single', 'Reports single-league type');
eq(deserializedSingle.league.name, 'Standalone League', 'Extracts name from single-league payload');
eq(
  deserializedSingle.league.state.settings.teams,
  12,
  'Extracts settings from single-league payload',
);
eq(deserializedSingle.league.state.log.length, 1, 'Extracts draft log from single-league payload');

// 6. Error & Malformed Input Handling
eq(L.deserializeLeagueBackup(null).ok, false, 'Rejects null backup payload');
eq(L.deserializeLeagueBackup('{ broken json').ok, false, 'Rejects malformed JSON string');
eq(
  L.deserializeLeagueBackup({ someRandom: 'object' }).ok,
  false,
  'Rejects unrecognized object format',
);

// 7. Mock Storage & draft-state.js Lifecycle Integration
const mockStorage = new Map();
globalThis.localStorage = {
  getItem: (k) => (mockStorage.has(k) ? mockStorage.get(k) : null),
  setItem: (k, v) => mockStorage.set(k, String(v)),
  removeItem: (k) => mockStorage.delete(k),
  clear: () => mockStorage.clear(),
};

// Seed legacy storage
mockStorage.set(
  'kenDraftBoard-v1',
  JSON.stringify({
    settings: { leagueName: 'My Old Dynasty League', teams: 10, slot: 2 },
    log: [
      { overall: 1, playerId: 5, mine: false },
      { overall: 2, playerId: 12, mine: true },
    ],
  }),
);

// Load draft-state.js in mock environment
Object.assign(globalThis, L);
globalThis.reconcileStateWithNewPlayerPool = L.reconcileStateWithNewPlayerPool;
if (typeof global !== 'undefined') {
  global.reconcileStateWithNewPlayerPool = L.reconcileStateWithNewPlayerPool;
}
const fs = require('node:fs');
const stateCode = fs.readFileSync('./js/draft-state.js', 'utf8');
// biome-ignore lint/security/noGlobalEval: test environment evaluation of draft-state.js
eval(stateCode);

// Verify legacy migration on first load
assert(mockStorage.has('fantasy_drafter_leagues_manifest'), 'Manifest created on migration');
assert(
  mockStorage.has('fantasy_drafter_league_league_default'),
  'Default league storage created from legacy data',
);
const initialList = globalThis.getLeagueList();
eq(initialList.length, 1, 'One league migrated in list');
eq(initialList[0].name, 'My Old Dynasty League', 'Migrated legacy league name preserved');
eq(globalThis.state.log.length, 2, 'Migrated legacy picks loaded into state');

// Verify clean migration: updating state does NOT write to legacy key
globalThis.draftPlayer(20, true);
eq(globalThis.state.log.length, 3, 'Draft pick registered in memory');
const legacyAfterSave = JSON.parse(mockStorage.get('kenDraftBoard-v1'));
eq(legacyAfterSave.log.length, 2, 'Clean migration: legacy key is NOT written to on save');

// Create new league
const createRes = globalThis.createNewLeague('Fresh Redraft League');
eq(createRes.ok, true, 'Created new league successfully');
eq(globalThis.getLeagueList().length, 2, 'Two leagues now in manifest');
eq(globalThis.state.settings.leagueName, 'Fresh Redraft League', 'Switched to new league');
eq(globalThis.state.log.length, 0, 'New league has clean draft board');

// Switch back to original migrated league
const switchRes = globalThis.switchLeague('league_default');
eq(switchRes.ok, true, 'Switched back to default league');
eq(
  globalThis.state.settings.leagueName,
  'My Old Dynasty League',
  'Restored original league settings',
);
eq(globalThis.state.log.length, 3, 'Restored all original draft picks intact');

// Duplicate league
const dupRes = globalThis.duplicateCurrentLeague('Dynasty Clone 2027');
eq(dupRes.ok, true, 'Duplicated league successfully');
eq(globalThis.getLeagueList().length, 3, 'Three leagues now in manifest');
eq(
  globalThis.state.settings.leagueName,
  'Dynasty Clone 2027',
  'Active league is now cloned league',
);
eq(globalThis.state.settings.teams, 10, 'Cloned league preserves team count');
eq(globalThis.state.log.length, 0, 'Cloned league starts with clean board');

// Delete active league
const deleteRes = globalThis.deleteLeague(dupRes.id);
eq(deleteRes.ok, true, 'Deleted cloned league');
eq(globalThis.getLeagueList().length, 2, 'Two leagues remain in manifest');
assert(
  mockStorage.get(`fantasy_drafter_league_${dupRes.id}`) == null,
  'Deleted league storage removed',
);

// Prevent deleting when only 1 league left
const remaining = globalThis.getLeagueList();
globalThis.deleteLeague(remaining[1].id);
eq(globalThis.getLeagueList().length, 1, 'Only 1 league left');
const lastDeleteRes = globalThis.deleteLeague(remaining[0].id);
eq(lastDeleteRes.ok, false, 'Prevents deleting the last remaining league');

// --- 8. Non-destructive Multi-Backup Import & Activation ---
// Scenario A: Multi-backup import where incoming active ID is DIFFERENT from workspace
globalThis.state.log = [
  { overall: 1, playerId: 5, mine: true },
  { overall: 2, playerId: 12, mine: false },
  { overall: 3, playerId: 20, mine: false },
];
globalThis.state.settings.leagueName = 'Workspace Prior League';
globalThis.save();

const diffBackupPayload = {
  version: 1,
  backupType: 'fantasy_drafter_multi_league_backup',
  manifest: {
    version: 1,
    activeLeagueId: 'league_incoming_diff_1',
    leagues: [
      { id: 'league_incoming_diff_1', name: 'Incoming League Diff' },
      { id: 'league_incoming_diff_2', name: 'Incoming Second' },
    ],
  },
  leagues: {
    league_incoming_diff_1: {
      settings: { leagueName: 'Incoming League Diff', teams: 12, mode: 'snake' },
      log: [
        { overall: 1, playerId: 101, mine: false },
        { overall: 2, playerId: 102, mine: true },
        { overall: 3, playerId: 103, mine: false },
        { overall: 4, playerId: 104, mine: true },
      ],
      keepers: [],
    },
    league_incoming_diff_2: {
      settings: { leagueName: 'Incoming Second', teams: 10, mode: '3rr' },
      log: [{ overall: 1, playerId: 201, mine: true }],
      keepers: [],
    },
  },
};

const diffImportRes = globalThis.importLeagueBackup(diffBackupPayload);
eq(diffImportRes.ok, true, 'Multi-backup import succeeds for different incoming active ID');
eq(diffImportRes.count, 2, 'Reports 2 leagues imported');
eq(globalThis.getActiveLeagueId(), 'league_incoming_diff_1', 'Switched to incoming active ID');
eq(
  globalThis.state.settings.leagueName,
  'Incoming League Diff',
  'Active state settings reflects incoming backup, not prior workspace',
);
eq(
  globalThis.state.log.length,
  4,
  'Active draft log loaded 4 incoming picks without pre-load workspace overwrite',
);
const storedDiff1 = JSON.parse(mockStorage.get('fantasy_drafter_league_league_incoming_diff_1'));
eq(storedDiff1.log.length, 4, 'Stored incoming league preserves 4 picks in localStorage');
eq(
  storedDiff1.settings.leagueName,
  'Incoming League Diff',
  'Stored incoming league preserves incoming settings name in localStorage',
);

// Scenario B: Multi-backup import where incoming active ID is the SAME as the active league
const activeSameId = globalThis.getActiveLeagueId();
// Set in-memory workspace to have 1 pick
globalThis.state.settings.leagueName = 'Prior In-Memory Before Restore';
globalThis.state.log = [{ overall: 1, playerId: 999, mine: true }];
globalThis.save();

const sameIdBackupPayload = {
  version: 1,
  backupType: 'fantasy_drafter_multi_league_backup',
  manifest: {
    version: 1,
    activeLeagueId: activeSameId,
    leagues: [{ id: activeSameId, name: 'Restored Same-ID League' }],
  },
  leagues: {
    [activeSameId]: {
      settings: { leagueName: 'Restored Same-ID League', teams: 14, mode: 'snake' },
      log: [
        { overall: 1, playerId: 301, mine: false },
        { overall: 2, playerId: 302, mine: false },
        { overall: 3, playerId: 303, mine: true },
        { overall: 4, playerId: 304, mine: false },
        { overall: 5, playerId: 305, mine: true },
        { overall: 6, playerId: 306, mine: false },
      ],
      keepers: [],
    },
  },
};

const sameImportRes = globalThis.importLeagueBackup(sameIdBackupPayload);
eq(sameImportRes.ok, true, 'Multi-backup import succeeds for same incoming active ID');
eq(globalThis.getActiveLeagueId(), activeSameId, 'Active league ID remains same ID');
eq(
  globalThis.state.settings.leagueName,
  'Restored Same-ID League',
  'Settings reflects restored incoming backup, not prior in-memory workspace',
);
eq(
  globalThis.state.log.length,
  6,
  'Restored league preserves 6 incoming picks without save-before-load overwrite',
);

const reloadedSame = globalThis.load(activeSameId);
eq(reloadedSame.log.length, 6, 'Reloading same-ID league from storage yields 6 picks');
eq(
  reloadedSame.settings.leagueName,
  'Restored Same-ID League',
  'Reloading same-ID league from storage yields restored league name',
);

// A failed storage write must not discard a parsed single-league backup in memory.
const beforeStorageFailureId = globalThis.getActiveLeagueId();
const setItemBeforeFailure = globalThis.localStorage.setItem;
globalThis.localStorage.setItem = (key, value) => {
  if (
    key.startsWith('fantasy_drafter_league_') &&
    key !== `fantasy_drafter_league_${beforeStorageFailureId}`
  ) {
    throw new Error('Fixture storage unavailable');
  }
  setItemBeforeFailure(key, value);
};
try {
  const memoryImport = globalThis.importLeagueBackup(
    L.serializeDraftState({
      settings: { leagueName: 'Memory Retained Import', teams: 4 },
      draftLog: [{ overall: 1, customName: 'Retained Runner', customPos: 'RB' }],
    }),
  );
  eq(memoryImport.ok, true, 'Single backup remains usable when storage is unavailable');
  eq(
    globalThis.state.settings.leagueName,
    'Memory Retained Import',
    'Parsed settings remain active after a failed storage write',
  );
  eq(
    globalThis.state.log.map((pick) => pick.customName),
    ['Retained Runner'],
    'Parsed picks are not replaced by an empty workspace after storage failure',
  );
} finally {
  globalThis.localStorage.setItem = setItemBeforeFailure;
}

// --- 9. H3 Single-Backup Snapshot Reconciliation ---
const fixturePlayers = [
  { id: 0, name: 'Patrick Mahomes', pos: 'QB', team: 'KC', bye: 6 },
  { id: 1, name: 'Justin Jefferson', pos: 'WR', team: 'MIN', bye: 7 },
  { id: 2, name: 'Christian McCaffrey', pos: 'RB', team: 'SF', bye: 9 },
  { id: 3, name: 'CeeDee Lamb', pos: 'WR', team: 'DAL', bye: 7 },
  { id: 4, name: 'Bijan Robinson', pos: 'RB', team: 'ATL', bye: 12 },
];

// Ensure production reconcile symbol is exposed in context
globalThis.reconcileStateWithNewPlayerPool = L.reconcileStateWithNewPlayerPool;
if (typeof global !== 'undefined') {
  global.reconcileStateWithNewPlayerPool = L.reconcileStateWithNewPlayerPool;
}
if (typeof window !== 'undefined') {
  window.reconcileStateWithNewPlayerPool = L.reconcileStateWithNewPlayerPool;
}

// Ensure PLAYERS closure and host references fixture correctly before import
if (Array.isArray(globalThis.PLAYERS)) {
  globalThis.PLAYERS.length = 0;
  globalThis.PLAYERS.push(...fixturePlayers);
} else {
  globalThis.PLAYERS = fixturePlayers.slice();
}
if (typeof window !== 'undefined') {
  window.PLAYERS = globalThis.PLAYERS;
  window.DRAFT_DATA = { players: fixturePlayers };
}

let managerAddPostedPayload = null;
globalThis.inSeasonManager = {
  invalidatePlayerDetailsCache: () => {},
  fetchLeagues: async () => {},
};
const savedProfilesFetch = globalThis.fetch;
globalThis.fetch = async (url, opts) => {
  if (url === '/api/manager/leagues/add') {
    managerAddPostedPayload = JSON.parse(opts.body);
    return { ok: true, json: async () => ({ ok: true, id: managerAddPostedPayload.id }) };
  }
  if (url === '/api/manager/leagues/batch-add') {
    return { ok: true, json: async () => ({ ok: true, count: 1 }) };
  }
  return { ok: true, json: async () => ({ ok: true }) };
};

// Reordered single backup:
// Old pool had:
// 0: Justin Jefferson (now index 1)
// 1: Patrick Mahomes (now index 0)
// 2: Bijan Robinson (now index 4)
// 3: Dropped Veteran (not in new pool)
const reorderedSingleBackup = {
  version: 2,
  settings: {
    leagueName: 'Reordered Pool League',
    teams: 4,
    slot: 1,
    mode: 'snake',
    maxKeepers: 2,
  },
  keepers: [
    {
      id: 'k_reorder_1',
      slot: 1,
      round: 1,
      playerId: 0,
      playerName: 'Justin Jefferson',
      playerPos: 'WR',
      playerTeam: 'MIN',
      playerBye: 7,
    },
    {
      id: 'k_reorder_2',
      slot: 2,
      round: 2,
      playerId: 3,
      playerName: 'Dropped Veteran',
      playerPos: 'TE',
      playerTeam: 'FA',
      playerBye: null,
    },
  ],
  draftLog: [
    {
      overall: 1,
      playerId: 1,
      name: 'Patrick Mahomes',
      pos: 'QB',
      team: 'KC',
      mine: true,
    },
    {
      overall: 2,
      playerId: 3,
      name: 'Dropped Veteran',
      pos: 'TE',
      team: 'FA',
      mine: false,
    },
  ],
  watchlist: [0, 2, 3], // Jefferson(0->1), Robinson(2->4), Dropped(3->dropped)
  queue: [1, 3], // Mahomes(1->0), Dropped(3->dropped)
  playerSnapshots: {
    0: { name: 'Justin Jefferson', pos: 'WR', team: 'MIN', bye: 7 },
    1: { name: 'Patrick Mahomes', pos: 'QB', team: 'KC', bye: 6 },
    2: { name: 'Bijan Robinson', pos: 'RB', team: 'ATL', bye: 12 },
    3: { name: 'Dropped Veteran', pos: 'TE', team: 'FA', bye: null },
  },
  tradedPicks: {},
};

const reorderedImportRes = globalThis.importLeagueBackup(reorderedSingleBackup);
eq(reorderedImportRes.ok, true, 'Reordered single backup imports successfully');

// In-memory state assertions
eq(
  globalThis.state.keepers[0].playerId,
  1,
  'Keeper 1 (Justin Jefferson) remapped from old index 0 to new pool index 1',
);
eq(globalThis.state.keepers[0].playerName, 'Justin Jefferson', 'Keeper 1 preserves playerName');
eq(
  globalThis.state.keepers[1].playerId,
  null,
  'Keeper 2 (Dropped Veteran) cleared playerId per reconcile policy',
);
eq(
  globalThis.state.keepers[1].customName,
  'Dropped Veteran',
  'Keeper 2 converts to unlisted custom keeper with customName',
);
eq(
  globalThis.state.keepers[1].wasDroppedFromPool,
  true,
  'Keeper 2 marked wasDroppedFromPool = true',
);

eq(
  globalThis.state.log[0].playerId,
  0,
  'Draft pick 1 (Patrick Mahomes) remapped from old index 1 to new pool index 0 (valid zero ID)',
);
eq(globalThis.state.log[0].name, 'Patrick Mahomes', 'Draft pick 1 preserves name');
eq(
  globalThis.state.log[1].playerId,
  null,
  'Draft pick 2 (Dropped Veteran) cleared playerId per reconcile policy',
);
eq(
  globalThis.state.log[1].customName,
  'Dropped Veteran',
  'Draft pick 2 converted to unlisted pick',
);
eq(globalThis.state.log[1].isUnlisted, true, 'Draft pick 2 marked isUnlisted = true');

eq(
  globalThis.state.watchlist,
  [1, 4],
  'Watchlist remapped old IDs [0, 2] to [1, 4] and dropped missing ID 3',
);
eq(
  globalThis.state.queue,
  [0],
  'Queue remapped old ID 1 to 0 (valid zero ID) and dropped missing ID 3',
);

eq(
  globalThis.state.playerSnapshots[0]?.name,
  'Patrick Mahomes',
  'Snapshot for zero ID 0 preserved in memory',
);
eq(
  globalThis.state.playerSnapshots[1]?.name,
  'Justin Jefferson',
  'Snapshot for ID 1 preserved in memory',
);
eq(
  globalThis.state.playerSnapshots[4]?.name,
  'Bijan Robinson',
  'Snapshot for ID 4 preserved in memory',
);

// LocalStorage assertions
const storedLeague = JSON.parse(mockStorage.get(`fantasy_drafter_league_${reorderedImportRes.id}`));
eq(
  storedLeague.keepers[0].playerId,
  1,
  'Stored league in localStorage has remapped keeper playerId 1',
);
eq(storedLeague.log[0].playerId, 0, 'Stored league in localStorage has remapped pick zero ID 0');
eq(storedLeague.watchlist, [1, 4], 'Stored league in localStorage has remapped watchlist [1, 4]');
eq(storedLeague.queue, [0], 'Stored league in localStorage has remapped queue [0]');

// Outgoing manager add payload assertion
assert(managerAddPostedPayload != null, 'Manual draft state posted to /api/manager/leagues/add');
eq(
  managerAddPostedPayload.draft_state.log[0].playerId,
  0,
  'Outgoing manual draft state contains reconciled pick zero ID 0',
);
eq(
  managerAddPostedPayload.draft_state.keepers[0].playerId,
  1,
  'Outgoing manual draft state contains reconciled keeper playerId 1',
);
eq(
  managerAddPostedPayload.draft_state.watchlist,
  [1, 4],
  'Outgoing manual draft state contains reconciled watchlist [1, 4]',
);

// Same-pool import assertion
const samePoolBackup = {
  version: 2,
  settings: { leagueName: 'Same Pool League', teams: 4 },
  keepers: [{ id: 'k_same_0', slot: 1, round: 1, playerId: 0, playerName: 'Patrick Mahomes' }],
  draftLog: [{ overall: 1, playerId: 1, name: 'Justin Jefferson', mine: true }],
  watchlist: [0, 1],
  queue: [1],
  playerSnapshots: {
    0: { name: 'Patrick Mahomes', pos: 'QB', team: 'KC', bye: 6 },
    1: { name: 'Justin Jefferson', pos: 'WR', team: 'MIN', bye: 7 },
  },
};
const samePoolRes = globalThis.importLeagueBackup(samePoolBackup);
eq(samePoolRes.ok, true, 'Same pool single backup imports successfully');
eq(globalThis.state.keepers[0].playerId, 0, 'Same pool keeper retains playerId 0');
eq(globalThis.state.log[0].playerId, 1, 'Same pool log retains playerId 1');
eq(globalThis.state.watchlist, [0, 1], 'Same pool watchlist retains [0, 1]');
eq(globalThis.state.queue, [1], 'Same pool queue retains [1]');

// Restore fetch
globalThis.fetch = savedProfilesFetch;
const success = finishSuite('Multi-League Profiles & Manifest Management');
if (!success) {
  process.exit(1);
}
