// Test suite for Sleeper Sync Disconnect, Key/Username Removal, and Auto-Save
import { createRequire } from 'node:module';
import { assert, eq, finishSuite, printSuiteHeader, resetFailures } from './test-helper.mjs';

const require = createRequire(import.meta.url);
const logic = require('../draft-logic.js');
Object.assign(globalThis, logic);

resetFailures();
printSuiteHeader('Sleeper Sync Disconnect & Key Removal');

// --- 1. duplicateLeagueSettings clears both sleeperDraftId and sleeperUsername ---
const sourceState = {
  settings: {
    leagueName: 'Main Dynasty',
    sleeperDraftId: '1398522574945710080',
    sleeperUsername: 'DougC95',
    teams: 12,
    mode: 'snake',
  },
  keepers: [],
  log: [],
  watchlist: [1, 2],
};

const duplicated = logic.duplicateLeagueSettings(sourceState, 'Cloned League');
assert(duplicated != null, 'duplicateLeagueSettings returns object');
eq(duplicated.name, 'Cloned League', 'Cloned league has new name');
eq(duplicated.settings.sleeperDraftId, '', 'Clears sleeperDraftId on duplicated league');
eq(duplicated.settings.sleeperUsername, '', 'Clears sleeperUsername on duplicated league');

// --- 2. In-browser draft-state & draft-sync-client mock testing ---
// Set up mock DOM and window environment
const domElements = {};
global.document = {
  getElementById: (id) => domElements[id] || null,
  activeElement: null,
  addEventListener: () => {},
  removeEventListener: () => {},
  title: '',
};
global.window = global;
global.localStorage = {
  _store: {},
  getItem(k) {
    return this._store[k] || null;
  },
  setItem(k, v) {
    this._store[k] = String(v);
  },
  removeItem(k) {
    delete this._store[k];
  },
};

// Import draft-state and draft-sync-client into this environment
await import('../js/draft-state.js');
await import('../js/draft-sync-client.js');

// Verify initial state
assert(typeof global.saveSleeperSyncSettings === 'function', 'saveSleeperSyncSettings is exported');
assert(typeof global.disconnectSleeperDraft === 'function', 'disconnectSleeperDraft is exported');

// Setup state with active sleeper sync
global.state.settings.sleeperDraftId = '1398522574945710080';
global.state.settings.sleeperUsername = 'DougC95';
global.syncState.type = 'sleeper';
global.syncState.sleeperTimer = 12345;

// Mock input elements in DOM
domElements.sync_sleeper_draft_id = { value: '1398522574945710080' };
domElements.sync_sleeper_username = { value: 'DougC95' };
domElements.sleeper_status_box = { innerHTML: '' };
domElements.sleeper_import_msg = { innerHTML: '' };
domElements.sync_badge = { className: '', innerHTML: '' };
domElements.sleeper_toggle_btn = { textContent: '', className: '' };

// --- 3. Removing draft ID and username via saveSleeperSyncSettings() ---
// User clears out draft ID and username inputs
domElements.sync_sleeper_draft_id.value = '';
domElements.sync_sleeper_username.value = '';

global.saveSleeperSyncSettings(true);

eq(
  global.state.settings.sleeperDraftId,
  '',
  'saveSleeperSyncSettings clears sleeperDraftId in state',
);
eq(
  global.state.settings.sleeperUsername,
  '',
  'saveSleeperSyncSettings clears sleeperUsername in state',
);
eq(global.syncState.sleeperTimer, null, 'saveSleeperSyncSettings stops active polling timer');
eq(global.syncState.type, 'off', 'saveSleeperSyncSettings resets syncState.type to off');
assert(
  domElements.sleeper_import_msg.innerHTML.includes('unlinked'),
  'Displays unlinked feedback message',
);

// Verify saved in localStorage
const savedState = global.load();
eq(savedState.settings.sleeperDraftId, '', 'Empty sleeperDraftId is persisted to storage');
eq(savedState.settings.sleeperUsername, '', 'Empty sleeperUsername is persisted to storage');

// --- 4. Explicit disconnectSleeperDraft() ---
// Re-populate and activate
global.state.settings.sleeperDraftId = '987654321';
global.state.settings.sleeperUsername = 'TestUser';
domElements.sync_sleeper_draft_id.value = '987654321';
domElements.sync_sleeper_username.value = 'TestUser';
global.syncState.type = 'sleeper';
global.syncState.sleeperTimer = 99999;

global.disconnectSleeperDraft();

eq(domElements.sync_sleeper_draft_id.value, '', 'disconnectSleeperDraft clears DOM draftId input');
eq(domElements.sync_sleeper_username.value, '', 'disconnectSleeperDraft clears DOM username input');
eq(
  global.state.settings.sleeperDraftId,
  '',
  'disconnectSleeperDraft clears sleeperDraftId in state',
);
eq(
  global.state.settings.sleeperUsername,
  '',
  'disconnectSleeperDraft clears sleeperUsername in state',
);
eq(global.syncState.sleeperTimer, null, 'disconnectSleeperDraft clears polling timer');
eq(global.syncState.type, 'off', 'disconnectSleeperDraft sets syncState.type to off');

// --- 5. pollSleeperPicks halts when draftId is empty ---
global.syncState.sleeperTimer = 88888;
global.syncState.type = 'sleeper';
global.state.settings.sleeperDraftId = '';

await global.pollSleeperPicks();

eq(
  global.syncState.sleeperTimer,
  null,
  'pollSleeperPicks halts and clears timer when draftId is empty',
);
eq(
  global.syncState.type,
  'off',
  'pollSleeperPicks sets syncState.type to off when draftId is empty',
);

// --- 6. toggleSleeperSync with empty draftId unlinks cleanly ---
domElements.sync_sleeper_draft_id.value = '';
domElements.sync_sleeper_username.value = '';
global.state.settings.sleeperDraftId = '';
global.syncState.sleeperTimer = 77777;

let alerted = false;
global.alert = (_msg) => {
  alerted = true;
};

global.toggleSleeperSync();

assert(alerted, 'toggleSleeperSync alerts user when draftId is empty');
eq(global.syncState.sleeperTimer, null, 'toggleSleeperSync halts timer');
eq(global.state.settings.sleeperDraftId, '', 'toggleSleeperSync maintains empty draftId');

// --- 7. Stale Sleeper Continuation Ownership & Invalidation ---
// Test 7A: Stale in-flight poll across switchSyncContext does not corrupt new league
let resolveFetchA;
const deferredFetchA = new Promise((resolve) => {
  resolveFetchA = resolve;
});

global.state.settings.sleeperDraftId = 'draft_league_A';
global.state.settings.leagueName = 'League A';
global.state.log = [];
global.syncState.type = 'sleeper';
global.syncState.sleeperTimer = 55555;
global.getActiveLeagueId = () => 'league_A';

global.fetch = () => deferredFetchA;

// Dispatch poll for League A
const pollPromiseA = global.pollSleeperPicks();

// While poll is in-flight, user switches to League B
global.state.settings.sleeperDraftId = '';
global.state.settings.leagueName = 'League B';
global.state.log = [];
global.getActiveLeagueId = () => 'league_B';
global.switchSyncContext();

// Release League A response with 1 pick
resolveFetchA({
  ok: true,
  json: async () => [
    {
      pick_no: 1,
      player_id: '101',
      metadata: { first_name: 'Josh', last_name: 'Allen', position: 'QB', team: 'BUF' },
    },
  ],
});

await pollPromiseA;

eq(
  global.state.log.length,
  0,
  'Stale League A poll does not apply picks to League B after switchSyncContext',
);
eq(
  global.syncState.sleeperPicksCount,
  0,
  'Stale League A poll does not overwrite syncState.sleeperPicksCount on new league',
);

// Test 7B: Stale in-flight poll across disconnectSleeperDraft is dropped
let resolveFetchB;
const deferredFetchB = new Promise((resolve) => {
  resolveFetchB = resolve;
});

global.state.settings.sleeperDraftId = 'draft_to_disconnect';
global.getActiveLeagueId = () => 'league_disconnect_test';
global.syncState.type = 'sleeper';
global.syncState.sleeperTimer = 44444;
global.state.log = [];

global.fetch = () => deferredFetchB;

const pollPromiseB = global.pollSleeperPicks();

// User explicitly unlinks draft while request is in-flight
global.disconnectSleeperDraft();

resolveFetchB({
  ok: true,
  json: async () => [
    {
      pick_no: 1,
      player_id: '102',
      metadata: { first_name: 'JaMarr', last_name: 'Chase', position: 'WR', team: 'CIN' },
    },
  ],
});

await pollPromiseB;

eq(
  global.state.log.length,
  0,
  'In-flight poll dropped when disconnectSleeperDraft is called before response',
);
eq(global.syncState.type, 'off', 'syncState remains off after dropped poll');

// Test 7C: Pausing and restarting sync with SAME draft ID drops stale prior request
let resolvePoll1;
const deferredPoll1 = new Promise((resolve) => {
  resolvePoll1 = resolve;
});
let resolvePoll2;
const deferredPoll2 = new Promise((resolve) => {
  resolvePoll2 = resolve;
});

let callCount = 0;
global.fetch = () => {
  callCount++;
  return callCount === 1 ? deferredPoll1 : deferredPoll2;
};

global.state.settings.sleeperDraftId = 'draft_same_id_reappear';
global.getActiveLeagueId = () => 'league_reappear';
global.state.log = [];
global.syncState.type = 'sleeper';
global.syncState.sleeperTimer = 33333;
domElements.sync_sleeper_draft_id.value = 'draft_same_id_reappear';

// Dispatch Poll 1
const promise1 = global.pollSleeperPicks();

// User pauses live sync
global.toggleSleeperSync();
eq(global.syncState.sleeperTimer, null, 'Live sync paused');

// User restarts live sync with same draft ID
global.toggleSleeperSync();
// Clear the new timer interval to prevent unmocked timers in test
if (global.syncState.sleeperTimer) {
  clearInterval(global.syncState.sleeperTimer);
  global.syncState.sleeperTimer = null;
}

// Now resolve stale Poll 1 with 1 pick
resolvePoll1({
  ok: true,
  json: async () => [
    {
      pick_no: 1,
      player_id: '103',
      metadata: { first_name: 'Bijan', last_name: 'Robinson', position: 'RB', team: 'ATL' },
    },
  ],
});

await promise1;

eq(
  global.state.log.length,
  0,
  'Stale prior poll does not resume stopped sync or apply picks even though same draft ID was restarted',
);

// Deterministic publication barrier: intercept save to await second poll's state application
let savedPromiseResolve;
const savedPromise = new Promise((resolve) => {
  savedPromiseResolve = resolve;
});
const origSave = global.save;
global.save = () => {
  if (typeof origSave === 'function') origSave();
  savedPromiseResolve();
};

// Now resolve current Poll 2 with 1 pick
resolvePoll2({
  ok: true,
  json: async () => [
    {
      pick_no: 1,
      player_id: '103',
      metadata: { first_name: 'Bijan', last_name: 'Robinson', position: 'RB', team: 'ATL' },
    },
  ],
});

await savedPromise;
global.save = origSave;

eq(global.state.log.length, 1, 'Current active request applies picks successfully after restart');

// Test 7D: Stale error path does not touch status box or syncState
let rejectFetchError;
const deferredError = new Promise((_, reject) => {
  rejectFetchError = reject;
});

global.state.settings.sleeperDraftId = 'draft_error_test';
global.getActiveLeagueId = () => 'league_err_1';
global.syncState.sleeperStatus = 'Active on League 1';
global.fetch = () => deferredError;

const errorPollPromise = global.pollSleeperPicks();

// Context switches to unconfigured league before error returns
global.getActiveLeagueId = () => 'league_err_2';
global.state.settings.sleeperDraftId = '';
global.switchSyncContext();
global.syncState.sleeperStatus = 'Fresh on League 2';

rejectFetchError(new Error('Network transport dropped'));
await errorPollPromise;

eq(
  global.syncState.sleeperStatus,
  'Fresh on League 2',
  'Stale poll error does not overwrite syncState.sleeperStatus on new league',
);

const success = finishSuite('Sleeper Sync Disconnect & Key Removal');
process.exit(success ? 0 : 1);
