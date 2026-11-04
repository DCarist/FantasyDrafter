// Test suite for Draft State Serialization, Schema Versioning, and Export/Import
import { createRequire } from 'node:module';
import { assert, eq, finishSuite, printSuiteHeader, resetFailures } from './test-helper.mjs';

const require = createRequire(import.meta.url);
const L = require('../draft-logic.js');

resetFailures();
printSuiteHeader('Draft State Serialization & Schema Versioning');

// 1. Schema version constant
eq(L.DRAFT_SCHEMA_VERSION, 2, 'DRAFT_SCHEMA_VERSION is 2');

// 2. serializeDraftState
const sampleState = {
  settings: {
    teams: 12,
    rounds: 25,
    mySlot: 2,
    mode: '3rr',
    teamNames: ['Team 1', 'Ken', 'Team 3'],
  },
  draftLog: [
    {
      overall: 1,
      playerId: 0,
      customName: null,
      customPos: null,
      customTeam: null,
      customBye: null,
      mine: false,
    },
    {
      overall: 2,
      playerId: 3,
      customName: null,
      customPos: null,
      customTeam: null,
      customBye: null,
      mine: true,
    },
    {
      overall: 3,
      playerId: null,
      customName: 'Caleb Downs',
      customPos: 'DB',
      customTeam: 'OSU',
      customBye: null,
      mine: false,
    },
  ],
  watchlist: [5, 12, 18],
  queue: [3, 10, 25],
  tradedPicks: { 7: 4, 1: 2 },
  playerSnapshots: { 0: { name: "Ja'Marr Chase", pos: 'WR', team: 'CIN', bye: 12 } },
  syncSettings: { sleeperDraftId: '12345678', espnAutoSync: true },
};

const serialized = L.serializeDraftState(sampleState);
eq(serialized.version, 2, 'Serialized state has schema version 2');
assert(typeof serialized.exportedAt === 'string', 'Serialized state has exportedAt ISO timestamp');
eq(serialized.settings.mySlot, 2, 'Preserves settings');
eq(serialized.draftLog.length, 3, 'Preserves draftLog entries');
eq(serialized.watchlist, [5, 12, 18], 'Preserves watchlist');
eq(serialized.queue, [3, 10, 25], 'Preserves queue');
eq(serialized.tradedPicks, { 7: 4, 1: 2 }, 'Preserves tradedPicks');
eq(
  serialized.playerSnapshots[0]?.name,
  "Ja'Marr Chase",
  'Preserves playerSnapshots in serializeDraftState',
);
// 3. deserializeDraftState (V2 payload)
const jsonStr = JSON.stringify(serialized);
const desRes = L.deserializeDraftState(jsonStr);

eq(desRes.ok, true, 'deserializeDraftState succeeds for valid JSON');
eq(desRes.version, 2, 'Reported version is 2');
eq(desRes.migratedFrom, null, 'No migration needed for v2');
eq(desRes.state.settings.mySlot, 2, 'Deserialized mySlot');
eq(desRes.state.draftLog.length, 3, 'Deserialized 3 draft picks');
eq(desRes.state.draftLog[2].customName, 'Caleb Downs', 'Deserialized unlisted pick custom name');
eq(desRes.state.draftLog[2].customPos, 'DB', 'Deserialized unlisted pick custom pos');
eq(desRes.state.watchlist, [5, 12, 18], 'Deserialized watchlist');
eq(desRes.state.queue, [3, 10, 25], 'Deserialized queue');
eq(desRes.state.tradedPicks, { 7: 4, 1: 2 }, 'Deserialized tradedPicks');
eq(
  desRes.state.playerSnapshots[0]?.name,
  "Ja'Marr Chase",
  'Deserialized playerSnapshots in deserializeDraftState',
);
// 4. deserializeDraftState (Legacy V1 payload migration)
const legacyV1Payload = {
  settings: { teams: 10, mySlot: 1, mode: 'snake' },
  draftLog: [{ overall: 1, playerId: 5, mine: true }],
  watchlist: ['5', '10', '15'], // Strings in legacy format
  // queue and tradedPicks were absent in V1
};

const v1Migrated = L.deserializeDraftState(legacyV1Payload);
eq(v1Migrated.ok, true, 'Migrates legacy V1 payload');
eq(v1Migrated.version, 2, 'Upgrades to version 2');
eq(v1Migrated.migratedFrom, 1, 'Records migratedFrom: 1');
eq(v1Migrated.state.watchlist, [5, 10, 15], 'Sanitizes string IDs in watchlist to integers');
eq(v1Migrated.state.queue, [], 'Initializes empty queue for migrated state');
eq(v1Migrated.state.tradedPicks, {}, 'Initializes empty tradedPicks for migrated state');

// 5. Error handling & malformed input
eq(L.deserializeDraftState(null).ok, false, 'Rejects null payload');
eq(L.deserializeDraftState('not json').ok, false, 'Rejects invalid JSON syntax');
eq(L.deserializeDraftState(12345).ok, false, 'Rejects primitive number payload');

// 6. Multi-league backup serialization & deserialization with playerSnapshots
const manifestFixture = {
  version: 1,
  activeLeagueId: 'league_1',
  leagues: [{ id: 'league_1', name: 'Dynasty 2026' }],
};
const leaguesFixture = {
  league_1: {
    settings: { leagueName: 'Dynasty 2026', teams: 12 },
    log: [{ overall: 1, playerId: 5, mine: false }],
    playerSnapshots: { 5: { name: 'Player Five', pos: 'RB', team: 'KC' } },
  },
};
const multiBackup = L.serializeLeagueBackup(manifestFixture, leaguesFixture);
eq(
  multiBackup.backupType,
  'fantasy_drafter_multi_league_backup',
  'serializeLeagueBackup has correct backupType',
);
eq(multiBackup.manifest.activeLeagueId, 'league_1', 'serializeLeagueBackup stores manifest');
eq(
  multiBackup.leagues.league_1.settings.leagueName,
  'Dynasty 2026',
  'serializeLeagueBackup stores leagues',
);

const desMulti = L.deserializeLeagueBackup(multiBackup);
eq(desMulti.ok, true, 'deserializeLeagueBackup succeeds for multi-league');
eq(desMulti.type, 'multi', 'Reports multi type');
eq(desMulti.manifest.activeLeagueId, 'league_1', 'Restores manifest');
eq(
  desMulti.leagues.league_1.playerSnapshots[5]?.name,
  'Player Five',
  'Preserves playerSnapshots in multi-league',
);

// 7. Single-league draft state passed to deserializeLeagueBackup preserves playerSnapshots
const desSingle = L.deserializeLeagueBackup(serialized);
eq(desSingle.ok, true, 'deserializeLeagueBackup succeeds for single-league serialized draft');
eq(desSingle.type, 'single', 'Reports single type');
eq(
  desSingle.league.state.playerSnapshots[0]?.name,
  "Ja'Marr Chase",
  'deserializeLeagueBackup preserves playerSnapshots for single-league backup',
);

// 8. Single-league draft state with zero ID preserves zero ID in deserialization
const zeroIdDraftState = {
  version: 2,
  settings: { leagueName: 'Zero ID League', teams: 10 },
  keepers: [{ id: 'k_zero', slot: 1, round: 1, playerId: 0, playerName: 'Patrick Mahomes' }],
  draftLog: [
    { overall: 1, playerId: 0, name: 'Patrick Mahomes', pos: 'QB', team: 'KC', mine: true },
  ],
  watchlist: [0],
  queue: [0],
  playerSnapshots: { 0: { name: 'Patrick Mahomes', pos: 'QB', team: 'KC', bye: 6 } },
};
const desZero = L.deserializeLeagueBackup(zeroIdDraftState);
eq(desZero.ok, true, 'deserializeLeagueBackup succeeds for zero-ID single backup');
eq(desZero.league.state.keepers[0].playerId, 0, 'Preserves zero ID in keepers');
eq(desZero.league.state.log[0].playerId, 0, 'Preserves zero ID in log');
eq(desZero.league.state.watchlist, [0], 'Preserves zero ID in watchlist');
eq(desZero.league.state.queue, [0], 'Preserves zero ID in queue');
eq(
  desZero.league.state.playerSnapshots[0]?.name,
  'Patrick Mahomes',
  'Preserves zero ID snapshot in playerSnapshots',
);
const success = finishSuite('Draft State Serialization & Schema Versioning');
if (!success) {
  process.exit(1);
}
