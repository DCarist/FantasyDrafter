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
const origGetActiveLeagueId = global.getActiveLeagueId;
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

// --- 8. Stale Sleeper Import Ownership & Invalidation Across Context Switches (R1) ---
// Restore genuine getActiveLeagueId from draft-state
global.getActiveLeagueId = origGetActiveLeagueId;

// Create genuine leagues A and B using actual production APIs
const resA = global.createNewLeague('League A');
const resB = global.createNewLeague('League B');
assert(resA.ok && resA.id, 'createNewLeague created League A');
assert(resB.ok && resB.id, 'createNewLeague created League B');

// Switch to League A
global.switchLeague(resA.id);
eq(global.getActiveLeagueId(), resA.id, 'League A is active via switchLeague');

// Test 8A: Stale in-flight Sleeper import transport barrier across switchLeague
domElements.sync_sleeper_draft_id.value = 'draft_remote_A';
domElements.sync_sleeper_username.value = 'UserA';
domElements.sleeper_import_msg.innerHTML = '';

let enteredDraftA;
const enteredDraftAPromise = new Promise((resolve) => {
  enteredDraftA = resolve;
});
let resolveDraftA;
const deferredDraftA = new Promise((resolve) => {
  resolveDraftA = resolve;
});
global.fetch = (url) => {
  if (url.includes('draft_remote_A')) {
    enteredDraftA();
    return deferredDraftA;
  }
  throw new Error(`Unexpected URL: ${url}`);
};

const importPromiseA = global.importSleeperLeague();
await enteredDraftAPromise;

// Switch to League B while import is actively held at transport barrier
global.switchLeague(resB.id);
eq(global.getActiveLeagueId(), resB.id, 'Switched to League B');
eq(global.state.settings.leagueName, 'League B', 'League B loaded in memory');

// Now resolve stale draft A
resolveDraftA({
  ok: true,
  json: async () => ({
    draft_id: 'draft_remote_A',
    league_id: null,
    type: 'linear',
    settings: { teams: 8, rounds: 15 },
    metadata: { name: 'REMOTE LEAGUE A', type: 'linear' },
  }),
});

await importPromiseA;

eq(
  global.getActiveLeagueId(),
  resB.id,
  'Active league remains League B after stale import resolves',
);
eq(
  global.state.settings.leagueName,
  'League B',
  'League B in-memory name not overwritten by stale import',
);
eq(global.state.settings.teams, 12, 'League B in-memory teams unchanged');
eq(global.state.settings.mode, 'snake', 'League B in-memory mode unchanged');
eq(global.state.settings.sleeperDraftId, '', 'League B in-memory draft ID unchanged');

const storedB_8A = JSON.parse(global.localStorage.getItem(global.LEAGUE_STORE_PREFIX + resB.id));
eq(storedB_8A.settings.leagueName, 'League B', 'League B persisted storage name unchanged');
eq(storedB_8A.settings.teams, 12, 'League B persisted storage teams unchanged');
eq(storedB_8A.settings.sleeperDraftId, '', 'League B persisted storage draft ID unchanged');

// Test 8B: Stale in-flight Sleeper draft JSON decode barrier across switchLeague
global.switchLeague(resA.id);
domElements.sync_sleeper_draft_id.value = 'draft_remote_A_decode';
domElements.sync_sleeper_username.value = 'UserA';

let enteredDecodeA;
const enteredDecodeAPromise = new Promise((resolve) => {
  enteredDecodeA = resolve;
});
let resolveDraftDecodeA;
const deferredDraftDecodeA = new Promise((resolve) => {
  resolveDraftDecodeA = resolve;
});
global.fetch = async () => ({
  ok: true,
  json: () => {
    enteredDecodeA();
    return deferredDraftDecodeA;
  },
});

const importPromiseDecodeA = global.importSleeperLeague();
await enteredDecodeAPromise;

// Switch to League B while JSON decode is actively pending
global.switchLeague(resB.id);

resolveDraftDecodeA({
  draft_id: 'draft_remote_A_decode',
  league_id: null,
  type: 'linear',
  settings: { teams: 6, rounds: 10 },
  metadata: { name: 'DECODE STALE A', type: 'linear' },
});

await importPromiseDecodeA;

eq(
  global.state.settings.leagueName,
  'League B',
  'League B memory unaffected by stale draft JSON decode',
);
const storedB_8B = JSON.parse(global.localStorage.getItem(global.LEAGUE_STORE_PREFIX + resB.id));
eq(
  storedB_8B.settings.leagueName,
  'League B',
  'League B storage unaffected by stale draft JSON decode',
);

// Test 8C: Stale in-flight optional users transport barrier across switchLeague
global.switchLeague(resA.id);
domElements.sync_sleeper_draft_id.value = 'draft_with_users';
domElements.sync_sleeper_username.value = 'UserA';

let enteredUsersTransportA;
const enteredUsersTransportAPromise = new Promise((resolve) => {
  enteredUsersTransportA = resolve;
});
let resolveUsersTransportA;
const deferredUsersTransportA = new Promise((resolve) => {
  resolveUsersTransportA = resolve;
});
global.fetch = async (url) => {
  if (url.includes('/draft/')) {
    return {
      ok: true,
      json: async () => ({
        draft_id: 'draft_with_users',
        league_id: 'sleeper_league_A_users',
        type: 'snake',
        settings: { teams: 10, rounds: 20 },
        metadata: { name: 'LEAGUE WITH USERS A', type: 'snake' },
      }),
    };
  }
  if (url.includes('/users')) {
    enteredUsersTransportA();
    return deferredUsersTransportA;
  }
  throw new Error(`Unexpected URL: ${url}`);
};

const importPromiseUsersA = global.importSleeperLeague();
await enteredUsersTransportAPromise;

// Switch to League B while users fetch is in-flight
global.switchLeague(resB.id);

// Release users fetch
resolveUsersTransportA({
  ok: true,
  json: async () => [{ user_id: 'u1', display_name: 'UserA' }],
});

await importPromiseUsersA;

eq(
  global.state.settings.leagueName,
  'League B',
  'League B memory unaffected by stale users transport',
);
const storedB_8C = JSON.parse(global.localStorage.getItem(global.LEAGUE_STORE_PREFIX + resB.id));
eq(
  storedB_8C.settings.leagueName,
  'League B',
  'League B storage unaffected by stale users transport',
);

// Test 8D: Stale in-flight optional users JSON decode barrier across switchLeague
global.switchLeague(resA.id);
domElements.sync_sleeper_draft_id.value = 'draft_users_decode';
domElements.sync_sleeper_username.value = 'UserA';

let enteredUsersDecodeA;
const enteredUsersDecodeAPromise = new Promise((resolve) => {
  enteredUsersDecodeA = resolve;
});
let resolveUsersDecodeA;
const deferredUsersDecodeA = new Promise((resolve) => {
  resolveUsersDecodeA = resolve;
});
global.fetch = async (url) => {
  if (url.includes('/draft/')) {
    return {
      ok: true,
      json: async () => ({
        draft_id: 'draft_users_decode',
        league_id: 'sleeper_league_A_udecode',
        type: 'snake',
        settings: { teams: 10, rounds: 20 },
        metadata: { name: 'LEAGUE USERS DECODE A', type: 'snake' },
      }),
    };
  }
  if (url.includes('/users')) {
    return {
      ok: true,
      json: () => {
        enteredUsersDecodeA();
        return deferredUsersDecodeA;
      },
    };
  }
  throw new Error(`Unexpected URL: ${url}`);
};

const importPromiseUDecodeA = global.importSleeperLeague();
await enteredUsersDecodeAPromise;

// Switch to League B while users JSON decode is actively in-flight
global.switchLeague(resB.id);

// Release users decode
resolveUsersDecodeA([{ user_id: 'u1', display_name: 'UserA' }]);

await importPromiseUDecodeA;

eq(
  global.state.settings.leagueName,
  'League B',
  'League B memory unaffected by stale users decode',
);
const storedB_8D = JSON.parse(global.localStorage.getItem(global.LEAGUE_STORE_PREFIX + resB.id));
eq(storedB_8D.settings.leagueName, 'League B', 'League B storage unaffected by stale users decode');

// Test 8E: Optional users fetch failure remains optional only for current import
// 8E-1: Current import with users network failure still imports draft
global.switchLeague(resA.id);
domElements.sync_sleeper_draft_id.value = 'draft_optional_fail';
domElements.sync_sleeper_username.value = 'UserA';

global.fetch = async (url) => {
  if (url.includes('/draft/')) {
    return {
      ok: true,
      json: async () => ({
        draft_id: 'draft_optional_fail',
        league_id: 'sleeper_league_optional',
        type: 'snake',
        settings: { teams: 10, rounds: 16 },
        metadata: { name: 'Optional Users Fallback League', type: 'snake' },
      }),
    };
  }
  if (url.includes('/users')) {
    throw new Error('Users endpoint 500 error');
  }
  throw new Error(`Unexpected URL: ${url}`);
};

await global.importSleeperLeague();

eq(
  global.state.settings.leagueName,
  'Optional Users Fallback League',
  'Current import succeeds even when optional users fetch fails',
);
eq(global.state.settings.teams, 10, 'Team count applied on optional users failure');

// 8E-2: Context-switched import with users fetch failure does not overwrite new league
global.switchLeague(resA.id);
domElements.sync_sleeper_draft_id.value = 'draft_optional_stale';
domElements.sync_sleeper_username.value = 'UserA';

let enteredUsersStale;
const enteredUsersStalePromise = new Promise((resolve) => {
  enteredUsersStale = resolve;
});
let rejectUsersStale;
const deferredUsersStale = new Promise((_, reject) => {
  rejectUsersStale = reject;
});
global.fetch = async (url) => {
  if (url.includes('/draft/')) {
    return {
      ok: true,
      json: async () => ({
        draft_id: 'draft_optional_stale',
        league_id: 'sleeper_stale_league',
        type: 'snake',
        settings: { teams: 10, rounds: 16 },
        metadata: { name: 'Stale Users Fallback', type: 'snake' },
      }),
    };
  }
  if (url.includes('/users')) {
    enteredUsersStale();
    return deferredUsersStale;
  }
  throw new Error(`Unexpected URL: ${url}`);
};

const importPromiseOptionalStale = global.importSleeperLeague();
await enteredUsersStalePromise;

global.switchLeague(resB.id);

rejectUsersStale(new Error('Users network error after switch'));
await importPromiseOptionalStale;

eq(
  global.state.settings.leagueName,
  'League B',
  'League B unaffected when stale users fetch fails',
);

// Test 8F: Stale import error does not write to detached/new league status box
global.switchLeague(resA.id);
domElements.sync_sleeper_draft_id.value = 'draft_error_stale';
domElements.sync_sleeper_username.value = 'UserA';
domElements.sleeper_import_msg.innerHTML = '<span id="msg">League B Untouched</span>';

let enteredDraftErrorA;
const enteredDraftErrorAPromise = new Promise((resolve) => {
  enteredDraftErrorA = resolve;
});
let rejectDraftErrorA;
const deferredDraftErrorA = new Promise((_, reject) => {
  rejectDraftErrorA = reject;
});
global.fetch = () => {
  enteredDraftErrorA();
  return deferredDraftErrorA;
};

const importErrPromise = global.importSleeperLeague();
await enteredDraftErrorAPromise;

// User switches to League B
global.switchLeague(resB.id);
domElements.sleeper_import_msg.innerHTML = '<span id="msg">League B Untouched</span>';

// Draft fetch for League A rejects
rejectDraftErrorA(new Error('Sleeper 404 Draft not found'));
await importErrPromise;

eq(
  domElements.sleeper_import_msg.innerHTML,
  '<span id="msg">League B Untouched</span>',
  'Stale import error does not overwrite status box on switched league',
);

// Test 8G: Same-draft ID latest invocation boundary
global.switchLeague(resA.id);
domElements.sync_sleeper_draft_id.value = 'draft_same_id_100';
domElements.sync_sleeper_username.value = 'UserA';

let enteredSameDraft1;
const enteredSameDraft1Promise = new Promise((resolve) => {
  enteredSameDraft1 = resolve;
});
let resolveSameDraft1;
const deferredSameDraft1 = new Promise((resolve) => {
  resolveSameDraft1 = resolve;
});

let enteredSameDraft2;
const enteredSameDraft2Promise = new Promise((resolve) => {
  enteredSameDraft2 = resolve;
});
let resolveSameDraft2;
const deferredSameDraft2 = new Promise((resolve) => {
  resolveSameDraft2 = resolve;
});

let sameDraftCallCount = 0;
global.fetch = () => {
  sameDraftCallCount++;
  if (sameDraftCallCount === 1) {
    enteredSameDraft1();
    return deferredSameDraft1;
  }
  enteredSameDraft2();
  return deferredSameDraft2;
};

// User clicks Import League & Order (Invocation 1)
const samePromise1 = global.importSleeperLeague();
await enteredSameDraft1Promise;

// While Invocation 1 is in-flight, user clicks Import League & Order AGAIN with same draft ID (Invocation 2)
const samePromise2 = global.importSleeperLeague();
await enteredSameDraft2Promise;

// Now resolve Invocation 1 with stale data
resolveSameDraft1({
  ok: true,
  json: async () => ({
    draft_id: 'draft_same_id_100',
    type: 'snake',
    settings: { teams: 4, rounds: 8 },
    metadata: { name: 'STALE SAME-ID INVOCATION 1', type: 'snake' },
  }),
});

await samePromise1;

assert(
  global.state.settings.leagueName !== 'STALE SAME-ID INVOCATION 1',
  'Stale same-draft invocation 1 dropped without modifying leagueName',
);

// Now resolve Invocation 2 with fresh data
resolveSameDraft2({
  ok: true,
  json: async () => ({
    draft_id: 'draft_same_id_100',
    type: 'linear',
    settings: { teams: 12, rounds: 24 },
    metadata: { name: 'LATEST SAME-ID INVOCATION 2', type: 'linear' },
  }),
});

await samePromise2;

eq(
  global.state.settings.leagueName,
  'LATEST SAME-ID INVOCATION 2',
  'Latest invocation with same draft ID successfully applied leagueName',
);
eq(global.state.settings.teams, 12, 'Latest invocation applied teams=12');
eq(global.state.settings.mode, 'linear', 'Latest invocation applied mode=linear');

// Test 8H: Successful current import exact name/team/mode and storage
global.switchLeague(resA.id);
domElements.sync_sleeper_draft_id.value = 'draft_final_clean';
domElements.sync_sleeper_username.value = 'DougC95';

global.fetch = async (url) => {
  if (url.includes('/draft/')) {
    return {
      ok: true,
      json: async () => ({
        draft_id: 'draft_final_clean',
        league_id: 'sleeper_clean_league',
        type: '3rr',
        settings: { teams: 14, rounds: 22, reversal_round: 3 },
        metadata: { name: 'Championship 3RR 2026', type: '3rr' },
        draft_order: { u_doug: 3, u_other: 1 },
      }),
    };
  }
  if (url.includes('/users')) {
    return {
      ok: true,
      json: async () => [
        { user_id: 'u_doug', display_name: 'DougC95', metadata: { team_name: 'Doug Dynasty' } },
        { user_id: 'u_other', display_name: 'OtherManager', metadata: { team_name: 'Other Team' } },
      ],
    };
  }
  throw new Error(`Unexpected URL: ${url}`);
};

await global.importSleeperLeague();

eq(global.state.settings.leagueName, 'Championship 3RR 2026', 'Exact imported league name');
eq(global.state.settings.teams, 14, 'Exact imported teams count 14');
eq(global.state.settings.mode, '3rr', 'Exact imported mode 3rr');
eq(global.state.settings.slot, 3, 'Exact user slot 3 resolved');

const cleanStored = JSON.parse(global.localStorage.getItem(global.LEAGUE_STORE_PREFIX + resA.id));
eq(
  cleanStored.settings.leagueName,
  'Championship 3RR 2026',
  'Persisted storage has imported leagueName',
);
eq(cleanStored.settings.teams, 14, 'Persisted storage has imported teams');
eq(cleanStored.settings.mode, '3rr', 'Persisted storage has imported mode');
eq(cleanStored.settings.slot, 3, 'Persisted storage has imported slot');
const success = finishSuite('Sleeper Sync Disconnect & Key Removal');
process.exit(success ? 0 : 1);
