// Test Suite for Draft League Setup & In-Season Manager Connection

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { assert, eq, finishSuite, printSuiteHeader, resetFailures } from './test-helper.mjs';

const require = createRequire(import.meta.url);
const L = require('../draft-logic.js');

resetFailures();
printSuiteHeader('Draft League Setup & In-Season Manager Connection');

// 1. Season Default Calculation Logic (Jan vs beyond Jan 31)
const jan15 = new Date(2026, 0, 15); // Month 0 = January
eq(L.getDefaultSeason(jan15), '2025', 'January 15 defaults to prior year (2025)');

const jan31 = new Date(2026, 0, 31, 23, 59, 59);
eq(L.getDefaultSeason(jan31), '2025', 'January 31 defaults to prior year (2025)');

const feb1 = new Date(2026, 1, 1); // Month 1 = February
eq(L.getDefaultSeason(feb1), '2026', 'February 1 defaults to current year (2026)');

const sep20 = new Date(2026, 8, 20); // Month 8 = September
eq(L.getDefaultSeason(sep20), '2026', 'September 20 defaults to current year (2026)');

const currentSeason = L.getDefaultSeason();
assert(
  /^\d{4}$/.test(currentSeason),
  'getDefaultSeason() returns a 4-digit string without arguments',
);

// 2. Duplicate League Settings with In-Season Fields
const sourceState = {
  settings: {
    leagueName: 'Premier Dynasty',
    teams: 12,
    platform: 'sleeper',
    platformLeagueId: '1049281928374',
    platformUserId: 'commish_dan',
    season: '2026',
    inSeasonLeagueId: 'sleeper_1049281928374',
    inSeasonConnected: true,
    espnSwid: '',
    espnS2: '',
    sleeperDraftId: '999888777',
    sleeperUsername: 'commish_dan',
  },
  keepers: [],
  log: [],
  watchlist: [1, 2, 3],
};

const cloned = L.duplicateLeagueSettings(sourceState, 'Premier Dynasty (Dev)');
eq(cloned.settings.leagueName, 'Premier Dynasty (Dev)', 'Cloned league gets new name');
eq(cloned.settings.platformLeagueId, '', 'Cloned league resets platformLeagueId');
eq(cloned.settings.inSeasonLeagueId, '', 'Cloned league resets inSeasonLeagueId');
eq(cloned.settings.inSeasonConnected, false, 'Cloned league sets inSeasonConnected to false');
eq(cloned.settings.sleeperDraftId, '', 'Cloned league resets sleeperDraftId');
eq(cloned.settings.sleeperUsername, '', 'Cloned league resets sleeperUsername');

// 3. Draft State Sandbox: Normalization of In-Season Properties
const stateSandbox = {
  window: {},
  globalThis: {},
  localStorage: {
    getItem: () => null,
    setItem: () => {},
  },
  document: {
    getElementById: () => null,
  },
  getDefaultSeason: L.getDefaultSeason,
};
stateSandbox.window = stateSandbox;
vm.createContext(stateSandbox);
const draftStateCode = readFileSync('js/draft-state.js', 'utf8');
vm.runInContext(draftStateCode, stateSandbox);

const draftState = stateSandbox.window.state;
eq(draftState.settings.platform, 'manual', 'New draft starts without a platform connection');
eq(draftState.settings.inSeasonConnected, false, 'New draft is not linked to an in-season league');
const restored = {
  settings: {
    platform: 'espn',
    platformLeagueId: 'provider-123',
    platformUserId: 'owner-5',
    season: '2026',
    espnSwid: 'swid-value',
    espnS2: 'cookie-value',
    inSeasonLeagueId: 'manager-123',
    inSeasonConnected: 1,
  },
  log: [],
  keepers: [],
};
const restoredStore = new Map([
  [
    'fantasy_drafter_leagues_manifest',
    JSON.stringify({
      activeLeagueId: 'league_restored',
      leagues: [{ id: 'league_restored', name: 'Restored League' }],
    }),
  ],
  ['fantasy_drafter_league_league_restored', JSON.stringify(restored)],
]);
const restoredSandbox = {
  localStorage: {
    getItem: (key) => restoredStore.get(key) ?? null,
    setItem: (key, value) => restoredStore.set(key, String(value)),
  },
  document: { getElementById: () => null },
};
restoredSandbox.window = restoredSandbox;
restoredSandbox.globalThis = restoredSandbox;
vm.createContext(restoredSandbox);
vm.runInContext(draftStateCode, restoredSandbox);
const restoredSettings = restoredSandbox.state.settings;
eq(
  restoredSettings.platformLeagueId,
  'provider-123',
  'Restored draft retains provider league identity',
);
eq(restoredSettings.platformUserId, 'owner-5', 'Restored draft retains its platform user');
eq(restoredSettings.inSeasonLeagueId, 'manager-123', 'Restored draft retains manager connection');
eq(restoredSettings.espnS2, 'cookie-value', 'Restored draft retains private ESPN credentials');
eq(restoredSettings.inSeasonConnected, true, 'Restored connection status is normalized');

// 4. In-Season UI Sandbox: League Setup Buttons & openLeagueSetupForManager
const managerView = { innerHTML: '' };
const uiSandbox = {
  localStorage: {
    getItem: (k) => {
      if (k === 'fantasy_drafter_league_league_dynasty_1') {
        return JSON.stringify({
          settings: { leagueName: 'Alpha Dynasty', inSeasonLeagueId: 'lg_sleeper_100' },
        });
      }
      return null;
    },
    setItem: () => {},
  },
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
    getElementById: (id) => (id === 'manager_views_container' ? managerView : null),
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
    activeLeagueId: 'lg_sleeper_100',
    leagues: [
      {
        id: 'lg_sleeper_100',
        name: 'Alpha Dynasty',
        platform: 'sleeper',
        season: '2026',
        team_count: 12,
      },
      {
        id: 'lg_espn_200',
        name: 'Work ESPN League',
        platform: 'espn',
        season: '2026',
        team_count: 10,
      },
    ],
  },
  getLeagueList: () => [{ id: 'league_dynasty_1', name: 'Alpha Dynasty' }],
  getDefaultSeason: L.getDefaultSeason,
};
uiSandbox.window = uiSandbox;
uiSandbox.globalThis = uiSandbox;
vm.createContext(uiSandbox);
const managerUiCode = readFileSync('js/roster-manager-ui.js', 'utf8');
vm.runInContext(managerUiCode, uiSandbox);

assert(
  typeof uiSandbox.window.openLeagueSetupForManager === 'function',
  'Exports openLeagueSetupForManager on window',
);

// Exercise the handlers in rendered league cards and the active-league header.
let switchedToLeague = null;
let openedSetup = false;
uiSandbox.switchLeague = (id) => {
  switchedToLeague = id;
};
uiSandbox.openLeagueSetup = () => {
  openedSetup = true;
};
const cards = uiSandbox.renderLeaguesView();
const cardActions = [...cards.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].filter(
  ([, , text]) => text.includes('League Setup'),
);
eq(cardActions.length, 2, 'Each in-season league offers a setup action');
const clickSetup = (markup) => {
  const handler = markup.match(/\bonclick="([^"]+)"/)?.[1];
  assert(handler, 'League setup action has a click handler');
  vm.runInContext(handler, uiSandbox);
};
clickSetup(cardActions[0][0]);
eq(
  switchedToLeague,
  'league_dynasty_1',
  'Existing matching draft league is selected from its card',
);
assert(openedSetup, 'League setup opens for the existing league');
uiSandbox.inSeasonState.currentView = 'team';
uiSandbox.renderManagerView();
const subheaderAction = [
  ...managerView.innerHTML.matchAll(/<button\b[^>]*onclick="([^"]+)"[^>]*>([\s\S]*?)<\/button>/g),
].find(([, , text]) => text.includes('League Setup'));
assert(subheaderAction, 'Active league header offers League Setup');
switchedToLeague = null;
vm.runInContext(subheaderAction[1], uiSandbox);
eq(switchedToLeague, 'league_dynasty_1', 'Active league header opens the matching draft league');

// Test new league auto-creation when no draft league exists
let createdLeagueName = null;
uiSandbox.createNewLeague = (name) => {
  createdLeagueName = name;
  return { ok: true, id: 'new_league_espn' };
};
uiSandbox.state = { settings: {} };
uiSandbox.save = () => {};

openedSetup = false;
clickSetup(cardActions[1][0]);
eq(
  createdLeagueName,
  'Work ESPN League',
  'Creates matching draft league for unlinked in-season league',
);
eq(uiSandbox.state.settings.platform, 'espn', 'Sets platform on created draft league');
eq(
  uiSandbox.state.settings.inSeasonLeagueId,
  'lg_espn_200',
  'Sets inSeasonLeagueId on created draft league',
);
assert(openedSetup, 'Opens league setup modal after creating draft league');

eq(uiSandbox.state.settings.inSeasonConnected, true, 'Created draft league is marked connected');

// 3b. Team View Start/Sit Advice & League Switch Freshness Tests
uiSandbox.inSeasonState.currentView = 'team';
uiSandbox.inSeasonState.activeLeagueId = 'lg_sleeper_100';
uiSandbox.inSeasonState.isServerOnline = true;
uiSandbox.inSeasonState.rosterData = {
  league_id: 'lg_sleeper_100',
  team_name: 'Team Alpha',
  starters: [{ name: 'Justin Herbert', pos: 'QB', slot: 'QB', score: 96, rank: 12 }],
  bench: [{ name: 'Patrick Mahomes', pos: 'QB', slot: 'BENCH', score: 98, rank: 5 }],
  recommendation_context: {
    week: 3,
    source: 'Sleeper',
    status: 'ready',
    fetched_at: '2026-09-24T12:00:00Z',
  },
  start_sit_advice: [
    {
      type: 'UPGRADE_START',
      severity: 'medium',
      starter_player: 'Justin Herbert',
      starter_slot: 'QB',
      bench_player: 'Patrick Mahomes',
      starter_points: { lower: 15.0, upper: 16.0 },
      bench_points: { lower: 20.0, upper: 22.0 },
      guaranteed_gain: 4.0,
      reason: 'PROJECTED_EDGE',
      message: 'Consider starting Patrick Mahomes over Justin Herbert in QB (+4.0 pt safe gain).',
    },
  ],
  drop_candidates: [],
};

uiSandbox.renderManagerView();
let teamHtml = managerView.innerHTML;
assert(teamHtml.includes('Week 3'), 'Renders week in recommendation header');
assert(teamHtml.includes('Projections via Sleeper'), 'Renders projection source provenance');
assert(teamHtml.includes('Patrick Mahomes'), 'Renders recommended bench player');
assert(teamHtml.includes('+4 pt safe gain'), 'Renders guaranteed point gain badge');
assert(teamHtml.includes('Rank Score'), 'Roster table headers label long-term Rank Score');

// Optimal lineup confirmation when status is ready and no swaps needed
uiSandbox.inSeasonState.rosterData.recommendation_context = {
  week: 3,
  source: 'Sleeper',
  status: 'ready',
  reason: 'NO_SAFE_EDGE',
  fetched_at: '2026-09-24T12:00:00Z',
};
uiSandbox.inSeasonState.rosterData.start_sit_advice = [];
uiSandbox.renderManagerView();
teamHtml = managerView.innerHTML;
assert(
  teamHtml.includes('Starting Lineup Optimal'),
  'Shows positive Starting Lineup Optimal banner when lineup is optimal',
);
assert(teamHtml.includes('alert-good'), 'Uses alert-good styling for optimal lineup banner');

// Non-projectable roster with unsupported scoring shows abstention
uiSandbox.inSeasonState.rosterData.recommendation_context = {
  week: 3,
  source: 'Sleeper',
  status: 'unavailable',
  reason: 'UNSUPPORTED_SCORING',
  fetched_at: '2026-09-24T12:00:00Z',
};
uiSandbox.inSeasonState.rosterData.start_sit_advice = [];
uiSandbox.renderManagerView();
teamHtml = managerView.innerHTML;
assert(
  teamHtml.includes('Weekly Projections Unavailable'),
  'Shows explicit unavailable header on abstention',
);
assert(
  teamHtml.includes('League uses custom scoring rules or unprojected bonuses'),
  'Explains unsupported scoring rule reason code',
);
assert(
  !teamHtml.includes('Start/Sit Upgrade'),
  'Does not render bogus upgrade cards when abstaining',
);

// League switch mismatch: switching league hides previous league advice
uiSandbox.inSeasonState.activeLeagueId = 'lg_espn_200';
uiSandbox.renderManagerView();
teamHtml = managerView.innerHTML;
assert(
  teamHtml.includes('No Roster Data Available'),
  'League mismatch renders empty state instead of stale roster',
);
assert(
  !teamHtml.includes('Weekly Start/Sit Intelligence'),
  'Stale advice is never shown for a mismatched league',
);

// Offline mode renders offline banner
uiSandbox.inSeasonState.activeLeagueId = 'lg_sleeper_100';
uiSandbox.inSeasonState.isServerOnline = false;
uiSandbox.renderManagerView();
teamHtml = managerView.innerHTML;
assert(teamHtml.includes('Offline Mode'), 'Offline mode renders offline notice banner');
assert(
  teamHtml.includes('Live weekly start/sit recommendations unavailable'),
  'Offline mode informs user live advice is unavailable',
);

// 3b-defense. Team View Defense Projection Diagnostics (D4)
// Renders defense projection diagnostic alongside start/sit advice and escapes hostile input
uiSandbox.inSeasonState.isServerOnline = true;
uiSandbox.inSeasonState.activeLeagueId = 'lg_sleeper_100';
uiSandbox.inSeasonState.rosterData = {
  league_id: 'lg_sleeper_100',
  team_name: 'Team Alpha',
  starters: [
    { name: 'Justin Herbert', pos: 'QB', slot: 'QB', score: 96, rank: 12 },
    {
      name: '<script>alert("xss")</script> 49ers D/ST',
      pos: 'DST',
      slot: 'DEF',
      score: 80,
      rank: 3,
    },
  ],
  bench: [{ name: 'Patrick Mahomes', pos: 'QB', slot: 'BENCH', score: 98, rank: 5 }],
  recommendation_context: {
    week: 3,
    source: 'Sleeper',
    status: 'ready',
    fetched_at: '2026-09-24T12:00:00Z',
    defense_projection_issues: [
      {
        player: '<script>alert("xss")</script> 49ers D/ST',
        reason: 'UNSUPPORTED_RULE',
        rule: 'custom_<img src=x onerror=alert(1)>_rule',
        stat: null,
      },
    ],
  },
  start_sit_advice: [
    {
      type: 'UPGRADE_START',
      severity: 'medium',
      starter_player: 'Justin Herbert',
      starter_slot: 'QB',
      bench_player: 'Patrick Mahomes',
      starter_points: { lower: 15.0, upper: 16.0 },
      bench_points: { lower: 20.0, upper: 22.0 },
      guaranteed_gain: 4.0,
      reason: 'PROJECTED_EDGE',
      message: 'Consider starting Patrick Mahomes over Justin Herbert in QB (+4.0 pt safe gain).',
    },
  ],
  drop_candidates: [],
};
uiSandbox.renderManagerView();
let defHtml = managerView.innerHTML;

// Coexistence with offensive advice
assert(
  defHtml.includes('Patrick Mahomes'),
  'Offensive start/sit advice renders alongside defense issues',
);
assert(defHtml.includes('UNSUPPORTED_RULE'), 'Reason badge renders UNSUPPORTED_RULE');
assert(
  defHtml.includes('custom_&lt;img src=x onerror=alert(1)&gt;_rule'),
  'Renders escaped unsupported rule identifier',
);
// Escaped hostile strings
assert(
  !defHtml.includes('<script>alert("xss")</script>'),
  'Defense player name with script tag is not injected unescaped',
);
assert(
  defHtml.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; 49ers D/ST'),
  'Defense player name is safely escaped',
);
assert(
  !defHtml.includes('<img src=x onerror=alert(1)>'),
  'Hostile rule name is not injected as HTML tag',
);
assert(
  defHtml.includes('&lt;img src=x onerror=alert(1)&gt;'),
  'Hostile rule name is escaped in rule code display',
);

// Diagnostic on partial status with missing stat
uiSandbox.inSeasonState.rosterData.start_sit_advice = [];
uiSandbox.inSeasonState.rosterData.recommendation_context = {
  week: 3,
  source: 'Sleeper',
  status: 'partial',
  fetched_at: '2026-09-24T12:00:00Z',
  defense_projection_issues: [
    {
      player: 'Steelers D/ST',
      reason: 'MISSING_STAT',
      rule: 'pts_allow_0',
      stat: 'pts_allow_0',
    },
  ],
};
uiSandbox.renderManagerView();
defHtml = managerView.innerHTML;
assert(defHtml.includes('MISSING_STAT'), 'Reason badge renders MISSING_STAT');
assert(defHtml.includes('pts_allow_0'), 'Renders missing statistic identifier');
assert(defHtml.includes('Rule: <code>pts_allow_0</code>'), 'Displays rule tag');
assert(defHtml.includes('Stat: <code>pts_allow_0</code>'), 'Displays stat tag');

// Diagnostic on unavailable status with MISSING_TOTAL
uiSandbox.inSeasonState.rosterData.recommendation_context = {
  week: 3,
  source: 'Sleeper',
  status: 'unavailable',
  reason: 'UNSUPPORTED_SCORING',
  fetched_at: '2026-09-24T12:00:00Z',
  defense_projection_issues: [
    {
      player: 'Patriots D/ST',
      reason: 'MISSING_TOTAL',
      rule: null,
      stat: null,
    },
  ],
};
uiSandbox.renderManagerView();
defHtml = managerView.innerHTML;
assert(defHtml.includes('MISSING_TOTAL'), 'Reason badge renders MISSING_TOTAL');
assert(defHtml.includes('Patriots D/ST'), 'Renders player for missing total defense issue');

// Diagnostic on INVALID_VALUE with stat
uiSandbox.inSeasonState.rosterData.recommendation_context = {
  week: 3,
  source: 'Sleeper',
  status: 'ready',
  fetched_at: '2026-09-24T12:00:00Z',
  defense_projection_issues: [
    {
      player: 'Ravens D/ST',
      reason: 'INVALID_VALUE',
      rule: '120',
      stat: 'pts_allow',
    },
  ],
};
uiSandbox.renderManagerView();
defHtml = managerView.innerHTML;
assert(defHtml.includes('INVALID_VALUE'), 'Reason badge renders INVALID_VALUE');
assert(defHtml.includes('pts_allow'), 'Renders invalid statistic identifier');
assert(defHtml.includes('120'), 'Renders rule identifier for invalid value');

// Absent offline: defense issues must NOT render in offline mode
uiSandbox.inSeasonState.isServerOnline = false;
uiSandbox.renderManagerView();
defHtml = managerView.innerHTML;
assert(defHtml.includes('Offline Mode'), 'Renders offline mode banner');
assert(!defHtml.includes('Ravens D/ST'), 'Offline mode does not show online defense issue details');

// Absent on mismatched league: defense issues must NOT render for wrong league
uiSandbox.inSeasonState.isServerOnline = true;
uiSandbox.inSeasonState.activeLeagueId = 'lg_espn_200'; // rosterData is lg_sleeper_100
uiSandbox.renderManagerView();
defHtml = managerView.innerHTML;
assert(defHtml.includes('No Roster Data Available'), 'Mismatched league renders empty state');
assert(
  !defHtml.includes('Ravens D/ST'),
  'Mismatched league does not show previous league defense issues',
);

// Diagnostic with whitespace-only player falls back to default label
uiSandbox.inSeasonState.isServerOnline = true;
uiSandbox.inSeasonState.activeLeagueId = 'lg_sleeper_100';
uiSandbox.inSeasonState.rosterData.recommendation_context = {
  week: 3,
  source: 'Sleeper',
  status: 'ready',
  fetched_at: '2026-09-24T12:00:00Z',
  defense_projection_issues: [
    {
      player: '   ',
      reason: 'UNSUPPORTED_RULE',
      rule: 'custom_rule',
      stat: null,
    },
  ],
};
uiSandbox.renderManagerView();
defHtml = managerView.innerHTML;
assert(
  defHtml.includes('<b>Defense / Special Teams</b>:'),
  'Whitespace-only defense issue player falls back to Defense / Special Teams label',
);

// 3c. Player News View & Portfolio Aggregator Integration Tests
// ----------------------------------------------------------------------------
// Load client state script into uiSandbox to bind inSeasonManager
const stateScript = readFileSync('js/roster-manager-state.js', 'utf8');
vm.runInContext(stateScript, uiSandbox);

// Switch to News view and set test state
uiSandbox.inSeasonState.currentView = 'news';
uiSandbox.inSeasonState.isServerOnline = true;
uiSandbox.inSeasonState.news = [
  {
    id: 201,
    player_name: 'CeeDee Lamb',
    headline: 'Lamb logs full practice session ahead of Week 3',
    body: 'CeeDee Lamb was a full participant in team drills and looks ready for Sunday.',
    source: 'CBS Sports',
    source_url: 'https://www.cbssports.com/nfl/news/ceedee-lamb-practice-update',
    timestamp: '2026-09-24T15:00:00Z',
    impact: 'injury',
    leagues: [
      { id: 'lg_sleeper_100', name: 'Alpha Dynasty', platform: 'sleeper', slot: 'WR1' },
      { id: 'lg_dyn_2', name: 'Empire League', platform: 'sleeper', slot: 'FLEX' },
    ],
  },
];
uiSandbox.inSeasonState.newsMeta = {
  unique_players: 52,
  total_items: 120,
  unresolved_identities: 2,
  included_leagues: [
    {
      id: 'lg_sleeper_100',
      name: 'Alpha Dynasty',
      platform: 'sleeper',
      snapshot_date: '2026-09-24T10:00:00Z',
    },
    {
      id: 'lg_dyn_2',
      name: 'Empire League',
      platform: 'sleeper',
      snapshot_date: '2026-09-23T18:00:00Z',
    },
  ],
  excluded_leagues: [
    {
      league_id: 'lg_espn_200',
      name: 'Work ESPN League',
      platform: 'espn',
      reason: 'UNVERIFIED_TEAM_SELECTION',
      eligible_teams: [
        { team_id: 'tm_88', team_name: 'The Champs', owner_name: 'Dave' },
        { team_id: 'tm_99', team_name: 'Underdogs', owner_name: 'Bob' },
      ],
    },
  ],
  last_success: '2026-09-24T12:00:00Z',
  provider_status: {
    cbs: { status: 'ok' },
    espn: { status: 'error', last_error: 'Feed timeout after 10s' },
  },
};

uiSandbox.renderManagerView();
let newsHtml = managerView.innerHTML;

// 1. Portfolio player count separate from article count
assert(newsHtml.includes('52'), 'Renders unique portfolio players monitored count (52)');
assert(
  newsHtml.includes('Portfolio Players Monitored'),
  'Labels monitored unique roster players distinctly',
);
assert(newsHtml.includes('120'), 'Renders total feed articles count (120)');
assert(
  newsHtml.includes('Feed Articles Available'),
  'Labels feed articles available separately from player count',
);
assert(newsHtml.includes('⚠️ 2'), 'Renders unresolved identities warning metric');

// 2. Included & Excluded Leagues display
assert(newsHtml.includes('2 of 3 leagues included'), 'Shows included vs total leagues ratio');
assert(newsHtml.includes('Excluded Leagues (1)'), 'Renders excluded leagues alert banner');
assert(
  newsHtml.includes('Work ESPN League'),
  'Names specific excluded league in notification panel',
);
assert(
  newsHtml.includes('select_team_lg_espn_200'),
  'Provides candidate team selection dropdown for excluded league',
);
assert(
  newsHtml.includes('The Champs (Dave)'),
  'Lists eligible candidate team names and owners in selection dropdown',
);
uiSandbox.inSeasonState.newsMeta.excluded_leagues[0].reason = 'NOT_CURRENT_SEASON';
uiSandbox.renderManagerView();
assert(
  !managerView.innerHTML.includes('select_team_lg_espn_200'),
  'Past-season league cannot offer an ineffective team confirmation',
);
uiSandbox.inSeasonState.newsMeta.excluded_leagues[0].reason = 'UNVERIFIED_TEAM_SELECTION';
uiSandbox.renderManagerView();
newsHtml = managerView.innerHTML;

// 3. Provider status and partial error notice
assert(
  newsHtml.includes('Partial Feed Notice'),
  'Shows partial feed warning banner when a provider errors',
);
assert(newsHtml.includes('Feed timeout after 10s'), 'Displays provider failure reason in notice');
assert(
  newsHtml.includes('Included Rosters (2)'),
  'Renders compact included rosters provenance header',
);
assert(newsHtml.includes('Alpha Dynasty'), 'Renders first included league name in provenance bar');
assert(newsHtml.includes('Empire League'), 'Renders second included league name in provenance bar');
assert(newsHtml.includes('roster-snap-time'), 'Renders roster snapshot time in provenance chip');

// 4. News card formatting: safe links, badges, excerpts
assert(newsHtml.includes('CeeDee Lamb'), 'Renders player tag in news feed card');
assert(newsHtml.includes('Lamb logs full practice session'), 'Renders headline in news feed card');
assert(newsHtml.includes('CeeDee Lamb was a full participant'), 'Renders publisher body excerpt');
assert(
  newsHtml.includes('href="https://www.cbssports.com/nfl/news/ceedee-lamb-practice-update"'),
  'Renders safe HTTPS publisher link',
);
assert(
  newsHtml.includes('target="_blank" rel="noopener noreferrer"'),
  'Uses secure target and rel attributes for external publisher link',
);
assert(
  newsHtml.includes('Alpha Dynasty [WR1]'),
  'Renders first relevant league badge with roster slot',
);
assert(
  newsHtml.includes('Empire League [FLEX]'),
  'Renders second relevant league badge with roster slot',
);

// 5. Impact filter tabs and League filter dropdown
assert(newsHtml.includes('All News (120)'), 'Renders All News filter tab with total count');
assert(newsHtml.includes('🚨 Breaking'), 'Renders Breaking impact filter tab');
assert(newsHtml.includes('🚑 Injuries'), 'Renders Injuries impact filter tab');
assert(newsHtml.includes('📊 Matchup Outlook'), 'Renders Matchup Outlook filter tab');
assert(
  newsHtml.includes('news_league_filter'),
  'Renders league filter dropdown to isolate stories by league',
);
assert(
  newsHtml.includes('🌐 All Monitored Leagues'),
  'Offers All Monitored Leagues option in league filter',
);

// 6. Pagination controls
assert(newsHtml.includes('Page 1 of 6 (120 total stories)'), 'Renders server pagination indicator');
assert(newsHtml.includes('◀ Previous'), 'Renders previous page button');
assert(newsHtml.includes('Next ▶'), 'Renders next page button');

// 7. Manual excluded-league team confirmation
let assignedLeague = null;
let assignedTeam = null;
uiSandbox.inSeasonManager.setLeagueTeam = async (lId, tId) => {
  assignedLeague = lId;
  assignedTeam = tId;
  return { ok: true };
};
const prevGetById = uiSandbox.document.getElementById;
uiSandbox.document.getElementById = (id) => {
  if (id === 'select_team_lg_espn_200') {
    return { value: 'tm_88' };
  }
  return prevGetById(id);
};
await uiSandbox.confirmExcludedLeagueTeam('lg_espn_200');
eq(assignedLeague, 'lg_espn_200', 'confirmExcludedLeagueTeam identifies correct league ID');
eq(assignedTeam, 'tm_88', 'confirmExcludedLeagueTeam passes selected candidate team ID');
uiSandbox.document.getElementById = prevGetById;
uiSandbox.fetch = async (url) => {
  if (url.includes('/api/manager/status')) {
    return {
      ok: true,
      json: async () => ({ ok: true, status: 'online', manager_api_version: 2 }),
    };
  }
  return { ok: true, json: async () => ({ ok: true }) };
};

// 8. News Sync Now vs Stale Opening Semantics
let refreshSyncRostersVal = null;
let newsRefreshCalls = 0;
uiSandbox.inSeasonManager.refreshNews = async (syncRosters) => {
  refreshSyncRostersVal = syncRosters;
  newsRefreshCalls++;
  return { ok: true };
};

// News Sync Now triggers POST /api/manager/news/refresh with sync_rosters=true
uiSandbox.inSeasonState.currentView = 'news';
await uiSandbox.refreshActiveManagerView();
eq(newsRefreshCalls, 1, 'News Sync Now triggers news refresh');
eq(refreshSyncRostersVal, true, 'News Sync Now explicitly sets sync_rosters=true');
uiSandbox.renderManagerView();
const newsSubHeaderHtml = managerView.innerHTML;
assert(
  newsSubHeaderHtml.includes('All Synced Leagues'),
  'News tab displays portfolio-wide All Synced Leagues subheader instead of single active league',
);
assert(
  newsSubHeaderHtml.includes('Sync All Rosters & News'),
  'News tab provides unambiguous Sync All Rosters & News action',
);

// Stale opening triggers refreshNews with sync_rosters=false
newsRefreshCalls = 0;
refreshSyncRostersVal = null;
uiSandbox.inSeasonState.lastNewsSyncTimestamp = null; // Stale!
uiSandbox.document.querySelectorAll = () => [];
await uiSandbox.inSeasonManager.setView('news');
eq(newsRefreshCalls, 1, 'Stale view opening triggers refreshNews');
eq(refreshSyncRostersVal, false, 'Stale view opening explicitly sets sync_rosters=false');

// Fresh opening does NOT call refreshNews; it only calls fetchNews
newsRefreshCalls = 0;
let fetchNewsCalls = 0;
uiSandbox.inSeasonState.lastNewsSyncTimestamp = new Date().toISOString(); // Fresh!
uiSandbox.inSeasonManager.fetchNews = async () => {
  fetchNewsCalls++;
  return { news: [], meta: {} };
};
await uiSandbox.inSeasonManager.setView('news');
eq(newsRefreshCalls, 0, 'Fresh view opening does NOT trigger refreshNews');
eq(fetchNewsCalls, 1, 'Fresh view opening calls fetchNews using stored rosters');

// 9. Offline state preserves cached news with stale/offline banner
uiSandbox.inSeasonState.isServerOnline = false;
uiSandbox.renderManagerView();
newsHtml = managerView.innerHTML;
assert(newsHtml.includes('Offline Mode'), 'News view displays Offline Mode notice');
assert(
  newsHtml.includes('Displaying cached news snapshot'),
  'Explains live RSS feed refresh is currently unavailable',
);
assert(
  newsHtml.includes('CeeDee Lamb'),
  'Cached stories remain completely preserved and visible during offline mode',
);

// 10. Empty feed state renders best-effort explanation and external search link
uiSandbox.inSeasonState.isServerOnline = true;
uiSandbox.inSeasonState.news = [];
uiSandbox.inSeasonState.newsMeta.total_items = 0;
uiSandbox.renderManagerView();
newsHtml = managerView.innerHTML;
assert(
  newsHtml.includes('No matched headlines in available public feeds'),
  'Renders explicit best-effort empty state instead of "no news"',
);
assert(
  newsHtml.includes('Search Google News for NFL Updates'),
  'Provides external search fallback link on empty state',
);

// 11. 429 Rate Limit Transition: Server remains online, cached news retained
const realStateCode = readFileSync('js/roster-manager-state.js', 'utf8');
vm.runInContext(realStateCode, uiSandbox);

uiSandbox.inSeasonState.currentView = 'news';
uiSandbox.inSeasonState.isServerOnline = true;
const cachedArticles = [
  {
    id: 999,
    player_name: 'Cached Star',
    headline: 'Cached headline retained during 429',
    body: 'Body text retained during rate limit.',
    source: 'CBS Sports',
    source_url: 'https://www.cbssports.com/nfl/news/cached-story',
    timestamp: '2026-09-24T12:00:00Z',
    impact: 'info',
    leagues: [],
  },
];
uiSandbox.inSeasonState.news = cachedArticles;

uiSandbox.fetch = async (url) => {
  if (url.includes('/api/manager/status')) {
    return {
      ok: true,
      json: async () => ({ ok: true, status: 'online', manager_api_version: 2 }),
    };
  }
  if (url.includes('/api/manager/news/refresh')) {
    return {
      ok: false,
      status: 429,
      json: async () => ({
        ok: false,
        error: 'Rate limit exceeded: Please wait before refreshing again',
      }),
    };
  }
  return { ok: true, json: async () => ({ ok: true, news: cachedArticles, meta: {} }) };
};

const rateLimitResult = await uiSandbox.inSeasonManager.refreshNews(false);
eq(rateLimitResult.ok, false, 'Rate limited refresh reports ok: false');
eq(
  uiSandbox.inSeasonState.isServerOnline,
  true,
  'Server remains ONLINE on HTTP 429 (not marked offline)',
);
uiSandbox.renderManagerView();
const rateLimitHtml = managerView.innerHTML;
assert(
  !rateLimitHtml.includes('Offline Mode'),
  'Does not falsely display Offline Mode on 429 rate limit',
);
assert(rateLimitHtml.includes('Cached Star'), 'Retains read-only cached news during rate limit');

// 12. Refresh Failure Timestamp Preservation & Stale Status
const oldTimestamp = '2026-09-24T08:00:00Z'; // 4+ hours ago
uiSandbox.inSeasonState.lastNewsSyncTimestamp = oldTimestamp;
uiSandbox.inSeasonState.newsMeta.last_success = oldTimestamp;
eq(uiSandbox.inSeasonManager.isNewsStale(), true, 'Initially stale before failed refresh attempt');

// Mock refresh reporting total failure (both feeds timed out)
uiSandbox.fetch = async (url) => {
  if (url.includes('/api/manager/status')) {
    return {
      ok: true,
      json: async () => ({ ok: true, status: 'online', manager_api_version: 2 }),
    };
  }
  if (url.includes('/api/manager/news/refresh')) {
    return {
      ok: true,
      json: async () => ({
        ok: true,
        refresh: {
          status: 'error',
          errors: { cbs: 'Network timeout', espn: 'Connection refused' },
        },
      }),
    };
  }
  if (url.includes('/api/manager/news')) {
    return {
      ok: true,
      json: async () => ({
        ok: true,
        news: cachedArticles,
        meta: {
          last_success: oldTimestamp,
          provider_status: {
            cbs: { status: 'error', last_error: 'Network timeout' },
            espn: { status: 'error', last_error: 'Connection refused' },
          },
        },
      }),
    };
  }
  return { ok: true, json: async () => ({ ok: true }) };
};

const failRefreshResult = await uiSandbox.inSeasonManager.refreshNews(false);
eq(failRefreshResult.ok, false, 'Total provider failure returns ok: false');
eq(
  uiSandbox.inSeasonState.lastNewsSyncTimestamp,
  oldTimestamp,
  'Preserves old last_success timestamp on total failure (does NOT overwrite with now)',
);
eq(
  uiSandbox.inSeasonManager.isNewsStale(),
  true,
  'isNewsStale remains true after failed refresh attempt',
);

uiSandbox.renderManagerView();
const failedRefreshHtml = managerView.innerHTML;
assert(
  failedRefreshHtml.includes('Network timeout'),
  'Displays actual provider failure reason from last_error in banner',
);
assert(
  failedRefreshHtml.includes('Cached Star'),
  'Preserves and displays last-good news feed items during refresh failure',
);

// 13. Capability Check & Incompatible Server Revision Blocks Sync
let postRefreshDispatched = 0;
uiSandbox.fetch = async (url) => {
  if (url.includes('/api/manager/status')) {
    // Return old server response without manager_api_version
    return {
      ok: true,
      status: 200,
      json: async () => ({ ok: true, status: 'online', leagues_count: 2 }),
    };
  }
  if (url.includes('/api/manager/news/refresh')) {
    postRefreshDispatched++;
    return { ok: true, json: async () => ({ ok: true }) };
  }
  if (url.includes('/api/manager/news')) {
    return { ok: true, json: async () => ({ ok: true, news: cachedArticles, meta: {} }) };
  }
  return { ok: true, json: async () => ({ ok: true }) };
};

uiSandbox.inSeasonState.currentView = 'news';
uiSandbox.inSeasonState.lastNewsSyncTimestamp = null; // Stale!
uiSandbox.inSeasonState.isNewsSyncing = false;
uiSandbox.inSeasonState.serverIncompatible = false;
uiSandbox.inSeasonState.news = cachedArticles;

// Open news view on incompatible server
await uiSandbox.inSeasonManager.setView('news');
eq(postRefreshDispatched, 0, 'On stale server no sync POST is sent on news view open');
eq(
  uiSandbox.inSeasonState.serverIncompatible,
  true,
  'Marks serverIncompatible when manager_api_version is missing',
);
eq(uiSandbox.inSeasonState.isServerOnline, true, 'Server remains online (not marked offline)');
eq(
  uiSandbox.inSeasonManager.isNewsStale(),
  true,
  'isNewsStale returns true on incompatible server',
);

uiSandbox.renderManagerView();
const incompatibleHtml = managerView.innerHTML;
assert(
  incompatibleHtml.includes(
    'This server predates news sync. Stop/restart D.R.A.G.O., then reload this page.',
  ),
  'Displays persistent, actionable restart/reload message for incompatible server',
);
assert(
  incompatibleHtml.includes('GET /api/manager/status'),
  'Includes GET /api/manager/status diagnostic detail in warning',
);
assert(
  incompatibleHtml.includes('disabled'),
  'Sync All button is rendered disabled on incompatible server',
);
assert(
  !incompatibleHtml.includes('Offline Mode'),
  'Does not falsely display Offline Mode for responding incompatible server',
);
assert(
  incompatibleHtml.includes('Cached Star'),
  'Cached stories remain visible as stale on incompatible server',
);

// Manual sync click on incompatible server is blocked
await uiSandbox.refreshActiveManagerView();
eq(postRefreshDispatched, 0, 'Manual refresh click on incompatible server does NOT dispatch POST');

// 14. Unrelated 404 vs News Refresh 404 Diagnostics
// 14a. 404 from POST /api/manager/news/refresh: treated as incompatible server
uiSandbox.fetch = async (url) => {
  if (url.includes('/api/manager/status')) {
    return { ok: true, json: async () => ({ ok: true, status: 'online', manager_api_version: 2 }) };
  }
  if (url.includes('/api/manager/news/refresh')) {
    return { ok: false, status: 404, json: async () => ({ ok: false, error: 'Not Found' }) };
  }
  return { ok: true, json: async () => ({ ok: true, news: cachedArticles, meta: {} }) };
};
uiSandbox.inSeasonState.serverIncompatible = false;
uiSandbox.inSeasonState.news = cachedArticles;
const refresh404Res = await uiSandbox.inSeasonManager.refreshNews(true, true);
eq(refresh404Res.ok, false, 'Refresh 404 reports ok: false');
eq(uiSandbox.inSeasonState.serverIncompatible, true, 'Refresh route 404 marks server incompatible');
uiSandbox.renderManagerView();
const refresh404Html = managerView.innerHTML;
assert(
  refresh404Html.includes('POST /api/manager/news/refresh (HTTP 404)'),
  'Refresh 404 displays POST /api/manager/news/refresh (HTTP 404) diagnostic',
);
assert(
  refresh404Html.includes('This server predates news sync'),
  'Refresh 404 explains server predates news sync',
);
assert(refresh404Html.includes('Cached Star'), 'Cached news preserved during refresh 404');

// 14b. Unrelated 404 from GET /api/manager/news: displays exact path/status without blaming server version
uiSandbox.inSeasonState.serverIncompatible = false;
uiSandbox.inSeasonState.serverIncompatibleNotice = null;
uiSandbox.inSeasonState.newsRefreshError = null;
uiSandbox.inSeasonState.newsFetchError = null;
uiSandbox.fetch = async (url) => {
  if (url.includes('/api/manager/status')) {
    return { ok: true, json: async () => ({ ok: true, status: 'online', manager_api_version: 2 }) };
  }
  if (url.includes('/api/manager/news?')) {
    return { ok: false, status: 404, json: async () => ({ ok: false, error: 'Not Found' }) };
  }
  return { ok: true, json: async () => ({ ok: true }) };
};
await uiSandbox.inSeasonManager.fetchNews({ offset: 0 });
eq(
  uiSandbox.inSeasonState.serverIncompatible,
  false,
  'Unrelated 404 does NOT mark server incompatible',
);
eq(uiSandbox.inSeasonState.isServerOnline, true, 'Server remains online on unrelated 404');
uiSandbox.renderManagerView();
const unrelated404Html = managerView.innerHTML;
assert(
  unrelated404Html.includes('GET /api/manager/news') && unrelated404Html.includes('HTTP 404'),
  'Unrelated 404 renders exact method, path, and HTTP 404 diagnostic',
);
assert(
  !unrelated404Html.includes('This server predates news sync'),
  'Unrelated 404 does NOT claim server predates news sync',
);
assert(unrelated404Html.includes('Cached Star'), 'Cached news preserved during unrelated 404');

// 15. Persistent Pending State Across Re-renders
uiSandbox.inSeasonState.serverIncompatible = false;
uiSandbox.inSeasonState.isNewsSyncing = true;
uiSandbox.renderManagerView();
const pendingHtml1 = managerView.innerHTML;
assert(
  pendingHtml1.includes('news_syncing_banner'),
  'Pending banner is rendered when isNewsSyncing is true',
);
assert(
  pendingHtml1.includes('🔄 Syncing All Rosters & News...'),
  'Button text reflects ongoing sync during pending state',
);
assert(pendingHtml1.includes('disabled'), 'Button is rendered disabled during pending state');

// Re-render while still pending: remains visible and disabled
uiSandbox.renderManagerView();
const pendingHtml2 = managerView.innerHTML;
assert(
  pendingHtml2.includes('news_syncing_banner'),
  'Pending banner remains visible across re-renders',
);
assert(
  pendingHtml2.includes('disabled'),
  'Button remains disabled across re-renders while pending',
);
uiSandbox.inSeasonState.isNewsSyncing = false;

// 16. Duplicate Click Guard
let dispatchedPosts = 0;
let resolveFirstPost;
let signalFirstPostDispatched;
const firstPostDispatched = new Promise((resolve) => {
  signalFirstPostDispatched = resolve;
});

uiSandbox.fetch = async (url) => {
  if (url.includes('/api/manager/status')) {
    return { ok: true, json: async () => ({ ok: true, status: 'online', manager_api_version: 2 }) };
  }
  if (url.includes('/api/manager/news/refresh')) {
    dispatchedPosts++;
    signalFirstPostDispatched();
    await new Promise((resolve) => {
      resolveFirstPost = resolve;
    });
    return {
      ok: true,
      json: async () => ({
        ok: true,
        refresh: {
          status: 'ok',
          provider_status: { cbs: { status: 'ok' } },
          items_ingested: 3,
          unique_players: 10,
        },
        league_statuses: [{ id: 'lg1', ok: true }],
      }),
    };
  }
  return { ok: true, json: async () => ({ ok: true, news: cachedArticles, meta: {} }) };
};

// Dispatch first manual refresh and wait until POST dispatch barrier is reached
const click1 = uiSandbox.refreshActiveManagerView();
await firstPostDispatched;

// Assert real pending surface while held in-flight
eq(uiSandbox.inSeasonState.isNewsSyncing, true, 'isNewsSyncing is true while refresh is in-flight');
uiSandbox.renderManagerView();
const pendingHtmlDuringHold = managerView.innerHTML;
assert(
  pendingHtmlDuringHold.includes('news_syncing_banner'),
  'Pending banner is rendered while refresh is in-flight',
);
assert(
  pendingHtmlDuringHold.includes('🔄 Syncing All Rosters & News...'),
  'Sync button indicates in-flight refresh',
);
const heldSyncButtons = [
  ...pendingHtmlDuringHold.matchAll(/<button\b[^>]*class="[^"]*\bnews-sync-all-btn\b[^"]*"[^>]*>/g),
].map((match) => match[0]);
assert(
  heldSyncButtons.length > 0 &&
    heldSyncButtons.every((button) => /\sdisabled(?:\s|=|>)/.test(button)),
  'Every rendered portfolio sync button is disabled while refresh is in-flight',
);

// Invoke duplicate click while first is held and await its guarded completion
const click2 = uiSandbox.refreshActiveManagerView();
await click2;
eq(dispatchedPosts, 1, 'Duplicate click guard ensures only one POST is dispatched');

// Release the held first refresh and await its completion
resolveFirstPost();
await click1;

// Assert final state after release
eq(uiSandbox.inSeasonState.isNewsSyncing, false, 'isNewsSyncing is false after sync completion');
eq(dispatchedPosts, 1, 'Still exactly one POST dispatched after full completion');
// 17. Outcome Banners: Full Success, Partial (League or Provider), Full Failure
// 17a. Full Success Banner
uiSandbox.renderManagerView();
const successHtml = managerView.innerHTML;
assert(
  successHtml.includes('news_sync_success_banner'),
  'Renders news_sync_success_banner on full sync success',
);
assert(
  successHtml.includes('Portfolio Sync Complete'),
  'Displays Portfolio Sync Complete heading on success',
);
assert(
  successHtml.includes('3 new stories ingested'),
  'Includes ingested stories count in success banner',
);

// 17b. Partial Failure (1 of 2 leagues failed, feeds ok)
uiSandbox.fetch = async (url) => {
  if (url.includes('/api/manager/status')) {
    return { ok: true, json: async () => ({ ok: true, status: 'online', manager_api_version: 2 }) };
  }
  if (url.includes('/api/manager/news/refresh')) {
    return {
      ok: true,
      json: async () => ({
        ok: true,
        refresh: {
          status: 'ok',
          provider_status: { cbs: { status: 'ok' } },
          items_ingested: 0,
          unique_players: 5,
        },
        league_statuses: [
          { id: 'lg1', name: 'League 1', ok: true },
          { id: 'lg2', name: 'League 2', ok: false, error: 'Auth failed' },
        ],
      }),
    };
  }
  return { ok: true, json: async () => ({ ok: true, news: cachedArticles, meta: {} }) };
};
await uiSandbox.refreshActiveManagerView();
uiSandbox.renderManagerView();
const partialLeagueHtml = managerView.innerHTML;
assert(
  partialLeagueHtml.includes('news_sync_warn_banner'),
  'Renders warning banner on partial league sync failure',
);
assert(
  partialLeagueHtml.includes('Partial sync') ||
    partialLeagueHtml.includes('Roster sync incomplete'),
  'Banner indicates partial sync outcome',
);
assert(
  !partialLeagueHtml.includes('news_sync_success_banner'),
  'Does not render success banner on partial sync failure',
);

// 17c. Full Failure (all feeds error, all leagues error)
uiSandbox.fetch = async (url) => {
  if (url.includes('/api/manager/status')) {
    return { ok: true, json: async () => ({ ok: true, status: 'online', manager_api_version: 2 }) };
  }
  if (url.includes('/api/manager/news/refresh')) {
    return {
      ok: true,
      json: async () => ({
        ok: true,
        refresh: {
          status: 'error',
          error: 'All feeds timed out',
          provider_status: { cbs: { status: 'error', last_error: 'Timeout' } },
        },
        league_statuses: [{ id: 'lg1', ok: false, error: 'Connection refused' }],
      }),
    };
  }
  return { ok: true, json: async () => ({ ok: true, news: cachedArticles, meta: {} }) };
};
await uiSandbox.refreshActiveManagerView();
uiSandbox.renderManagerView();
const fullFailureHtml = managerView.innerHTML;
assert(
  fullFailureHtml.includes('news_sync_error_banner'),
  'Renders error banner on complete sync failure',
);
assert(fullFailureHtml.includes('Sync Failed'), 'Labels complete failure as Sync Failed');
assert(
  !fullFailureHtml.includes('Portfolio Sync Complete'),
  'Never displays success on complete sync failure',
);
assert(
  fullFailureHtml.includes('Cached Star'),
  'Cached news is retained and visible after complete sync failure',
);

// 18. Distinct Pending Text for Feed-Only Refresh vs Full Portfolio Roster Sync (Finding 1)
uiSandbox.inSeasonState.serverIncompatible = false;
uiSandbox.inSeasonState.isNewsSyncing = true;
uiSandbox.inSeasonState.newsSyncPendingScope = 'feeds';
uiSandbox.renderManagerView();
const feedsPendingHtml = managerView.innerHTML;
assert(
  feedsPendingHtml.includes('Refreshing Feeds:') &&
    feedsPendingHtml.includes('Refreshing latest public news feeds...'),
  'Renders distinct feed-only pending banner when newsSyncPendingScope is feeds',
);
assert(
  feedsPendingHtml.includes('🔄 Refreshing Feeds...'),
  'Renders distinct button text for feed-only sync in progress',
);
uiSandbox.inSeasonState.isNewsSyncing = false;
uiSandbox.inSeasonState.newsSyncPendingScope = null;

// 19. HTTP 500 Status Error Diagnostics Without False Restart Warning (Finding 3)
let postCalledOn500 = 0;
uiSandbox.fetch = async (url) => {
  if (url.includes('/api/manager/status')) {
    return { ok: false, status: 500, json: async () => ({ ok: false, error: 'Database locked' }) };
  }
  if (url.includes('/api/manager/news/refresh')) {
    postCalledOn500++;
    return { ok: true, json: async () => ({ ok: true }) };
  }
  return { ok: true, json: async () => ({ ok: true, news: cachedArticles, meta: {} }) };
};
uiSandbox.inSeasonState.serverIncompatible = false;
uiSandbox.inSeasonState.serverIncompatibleNotice = null;
uiSandbox.inSeasonState.newsRefreshError = null;
const status500Res = await uiSandbox.inSeasonManager.refreshNews(false);
eq(status500Res.ok, false, 'Status 500 reports ok: false');
eq(postCalledOn500, 0, 'POST refresh is blocked when status check returns 500');
eq(
  uiSandbox.inSeasonState.serverIncompatible,
  false,
  'Status 500 does NOT mark server incompatible',
);
uiSandbox.renderManagerView();
const status500Html = managerView.innerHTML;
assert(
  !status500Html.includes('This server predates news sync'),
  'Status 500 does NOT falsely show server restart/predates sync diagnosis',
);
assert(
  status500Html.includes('GET /api/manager/status') && status500Html.includes('HTTP 500'),
  'Displays exact method, path, and HTTP 500 diagnostic for status error',
);

// 20. GET Success Clears GET Error Without Masking POST Failure (Finding 4)
uiSandbox.inSeasonState.serverIncompatible = false;
uiSandbox.inSeasonState.newsRefreshError =
  'POST /api/manager/news/refresh (HTTP 500): Server Error';
uiSandbox.inSeasonState.newsFetchError = 'GET /api/manager/news (HTTP 404): Not Found';
// Run successful GET fetchNews
uiSandbox.fetch = async (url) => {
  if (url.includes('/api/manager/news?')) {
    return { ok: true, json: async () => ({ ok: true, news: cachedArticles, meta: {} }) };
  }
  return { ok: true, json: async () => ({ ok: true, status: 'online', manager_api_version: 2 }) };
};
await uiSandbox.inSeasonManager.fetchNews({ offset: 0 });
eq(
  uiSandbox.inSeasonState.newsFetchError,
  null,
  'Successful fetchNews clears its own earlier newsFetchError',
);
eq(
  uiSandbox.inSeasonState.newsRefreshError,
  'POST /api/manager/news/refresh (HTTP 500): Server Error',
  'Successful fetchNews does NOT clear or mask an actual POST refresh failure',
);

// 21. Refresh Lacking Provider Status Cannot Claim Success (Finding 5)
uiSandbox.fetch = async (url) => {
  if (url.includes('/api/manager/status')) {
    return { ok: true, json: async () => ({ ok: true, status: 'online', manager_api_version: 2 }) };
  }
  if (url.includes('/api/manager/news/refresh')) {
    // Return ok: true, but refresh has empty provider_status and no status
    return {
      ok: true,
      json: async () => ({
        ok: true,
        refresh: {},
        league_statuses: [{ id: 'lg1', ok: true }],
      }),
    };
  }
  return { ok: true, json: async () => ({ ok: true, news: cachedArticles, meta: {} }) };
};
uiSandbox.inSeasonState.newsRefreshError = null;
uiSandbox.inSeasonState.newsSyncNotice = null;
const missingProviderRes = await uiSandbox.inSeasonManager.refreshNews(false);
eq(missingProviderRes.ok, false, 'Refresh lacking provider status returns ok: false');
uiSandbox.renderManagerView();
const missingProviderHtml = managerView.innerHTML;
assert(
  !missingProviderHtml.includes('news_sync_success_banner'),
  'Does not render success banner when provider status is missing from refresh',
);
assert(
  !missingProviderHtml.includes('Portfolio Sync Complete'),
  'Does not claim Portfolio Sync Complete without provider status',
);
assert(
  missingProviderHtml.includes('provider status') ||
    missingProviderHtml.includes('News Update Notice'),
  'Informs user that feed provider status was not reported',
);

// 22. Stale Cached Provider Error Does NOT Fail Fresh Successful Refresh (Finding a)
uiSandbox.inSeasonState.newsMeta.provider_status = {
  cbs: { status: 'error', last_error: 'Old timeout 4 hours ago' },
};
uiSandbox.inSeasonState.newsRefreshError = null;
uiSandbox.inSeasonState.newsSyncNotice = null;
uiSandbox.fetch = async (url) => {
  if (url.includes('/api/manager/status')) {
    return { ok: true, json: async () => ({ ok: true, status: 'online', manager_api_version: 2 }) };
  }
  if (url.includes('/api/manager/news/refresh')) {
    return {
      ok: true,
      json: async () => ({
        ok: true,
        refresh: {
          status: 'ok',
          provider_status: { espn: { status: 'ok' } },
          items_ingested: 4,
          unique_players: 8,
        },
        league_statuses: [{ id: 'lg1', ok: true }],
      }),
    };
  }
  return { ok: true, json: async () => ({ ok: true, news: cachedArticles, meta: {} }) };
};
const freshSuccessRes = await uiSandbox.inSeasonManager.refreshNews(true, true);
eq(
  freshSuccessRes.ok,
  true,
  'Fresh successful refresh returns ok: true even with old cached CBS error',
);
uiSandbox.renderManagerView();
const freshSuccessHtml = managerView.innerHTML;
assert(
  freshSuccessHtml.includes('news_sync_success_banner'),
  'Renders success banner because current refreshData provider_status succeeded',
);
assert(
  !freshSuccessHtml.includes('news_sync_error_banner'),
  'Does not let stale cached error fail current refresh',
);

// 23. Fresh Refresh Lacking Provider Data Does NOT Show Success Using Cached Statuses (Finding a)
uiSandbox.inSeasonState.newsMeta.provider_status = {
  cbs: { status: 'ok' },
  espn: { status: 'ok' },
};
uiSandbox.inSeasonState.newsRefreshError = null;
uiSandbox.inSeasonState.newsSyncNotice = null;
uiSandbox.fetch = async (url) => {
  if (url.includes('/api/manager/status')) {
    return { ok: true, json: async () => ({ ok: true, status: 'online', manager_api_version: 2 }) };
  }
  if (url.includes('/api/manager/news/refresh')) {
    // POST returns status: 'ok' but NO provider_status!
    return {
      ok: true,
      json: async () => ({
        ok: true,
        refresh: { status: 'ok' },
        league_statuses: [{ id: 'lg1', ok: true }],
      }),
    };
  }
  return { ok: true, json: async () => ({ ok: true, news: cachedArticles, meta: {} }) };
};
const missingFreshStatusRes = await uiSandbox.inSeasonManager.refreshNews(false);
eq(missingFreshStatusRes.ok, false, 'Missing fresh provider_status reports ok: false');
uiSandbox.renderManagerView();
const missingFreshStatusHtml = managerView.innerHTML;
assert(
  !missingFreshStatusHtml.includes('news_sync_success_banner'),
  'Does NOT claim success using cached provider statuses when fresh status is missing',
);

// 24. refresh.status: 'partial' is Treated as Warning Regardless of Provider Details (Finding a)
uiSandbox.inSeasonState.newsRefreshError = null;
uiSandbox.inSeasonState.newsSyncNotice = null;
uiSandbox.fetch = async (url) => {
  if (url.includes('/api/manager/status')) {
    return { ok: true, json: async () => ({ ok: true, status: 'online', manager_api_version: 2 }) };
  }
  if (url.includes('/api/manager/news/refresh')) {
    return {
      ok: true,
      json: async () => ({
        ok: true,
        refresh: {
          status: 'partial',
          provider_status: { espn: { status: 'ok' } },
        },
        league_statuses: [{ id: 'lg1', ok: true }],
      }),
    };
  }
  return { ok: true, json: async () => ({ ok: true, news: cachedArticles, meta: {} }) };
};
await uiSandbox.inSeasonManager.refreshNews(false);
uiSandbox.renderManagerView();
const partialStatusHtml = managerView.innerHTML;
assert(
  partialStatusHtml.includes('news_sync_warn_banner'),
  'status: partial is rendered as warning banner',
);
assert(
  !partialStatusHtml.includes('news_sync_success_banner'),
  'status: partial never renders success banner',
);

// 25. setView('news') Branches on !compat.ok and Checks Status Once on 500 (Finding b)
let statusCheckCalls500 = 0;
let postCallsOnSetView500 = 0;
uiSandbox.fetch = async (url) => {
  if (url.includes('/api/manager/status')) {
    statusCheckCalls500++;
    return { ok: false, status: 500, json: async () => ({ ok: false, error: 'Database locked' }) };
  }
  if (url.includes('/api/manager/news/refresh')) {
    postCallsOnSetView500++;
    return { ok: true, json: async () => ({ ok: true }) };
  }
  return { ok: true, json: async () => ({ ok: true, news: cachedArticles, meta: {} }) };
};
uiSandbox.inSeasonState.serverIncompatible = false;
uiSandbox.inSeasonState.lastNewsSyncTimestamp = null; // Stale!
uiSandbox.inSeasonState.news = cachedArticles;
await uiSandbox.inSeasonManager.setView('news');
eq(statusCheckCalls500, 1, 'setView checks /status exactly once when 500 returned');
eq(postCallsOnSetView500, 0, 'setView on status 500 NEVER dispatches POST refresh');
uiSandbox.renderManagerView();
const setView500Html = managerView.innerHTML;
assert(
  !setView500Html.includes('This server predates news sync'),
  'setView on status 500 does NOT falsely show server restart diagnosis',
);
assert(
  setView500Html.includes('GET /api/manager/status') && setView500Html.includes('HTTP 500'),
  'setView on status 500 renders exact method/path/status diagnostic banner',
);
assert(setView500Html.includes('Cached Star'), 'setView on status 500 retains cached news');

// 26. Explicit Error Without Provider Map Classifies as Full Failure Error (Finding 2)
uiSandbox.inSeasonState.newsRefreshError = null;
uiSandbox.inSeasonState.newsSyncNotice = null;
uiSandbox.fetch = async (url) => {
  if (url.includes('/api/manager/status')) {
    return { ok: true, json: async () => ({ ok: true, status: 'online', manager_api_version: 2 }) };
  }
  if (url.includes('/api/manager/news/refresh')) {
    return {
      ok: true,
      json: async () => ({
        ok: true,
        refresh: {
          status: 'error',
          error: 'Feed server down',
        },
      }),
    };
  }
  return { ok: true, json: async () => ({ ok: true, news: cachedArticles, meta: {} }) };
};
const explicitErrorRes = await uiSandbox.inSeasonManager.refreshNews(false);
eq(explicitErrorRes.ok, false, 'Explicit status: error without provider map reports ok: false');
uiSandbox.renderManagerView();
const explicitErrorHtml = managerView.innerHTML;
assert(
  explicitErrorHtml.includes('news_sync_error_banner'),
  'Explicit status: error renders error banner (not warning)',
);
assert(
  explicitErrorHtml.includes('Feed Update Failed') || explicitErrorHtml.includes('Sync Failed'),
  'Explicit status: error is labeled as failure/failed',
);
assert(
  !explicitErrorHtml.includes('news_sync_success_banner'),
  'Explicit status: error never renders success banner',
);

// 27. Unknown/Incomplete Provider Status Rejects Success (Finding 3)
uiSandbox.inSeasonState.newsRefreshError = null;
uiSandbox.inSeasonState.newsSyncNotice = null;
uiSandbox.fetch = async (url) => {
  if (url.includes('/api/manager/status')) {
    return { ok: true, json: async () => ({ ok: true, status: 'online', manager_api_version: 2 }) };
  }
  if (url.includes('/api/manager/news/refresh')) {
    return {
      ok: true,
      json: async () => ({
        ok: true,
        refresh: {
          status: 'ok',
          provider_status: { cbs: { status: 'unknown' } },
        },
      }),
    };
  }
  return { ok: true, json: async () => ({ ok: true, news: cachedArticles, meta: {} }) };
};
const unknownStatusRes = await uiSandbox.inSeasonManager.refreshNews(false);
eq(unknownStatusRes.ok, false, 'Unknown provider status reports ok: false');
uiSandbox.renderManagerView();
const unknownStatusHtml = managerView.innerHTML;
assert(
  !unknownStatusHtml.includes('news_sync_success_banner'),
  'Unknown provider status never claims success',
);
assert(
  unknownStatusHtml.includes('news_sync_warn_banner'),
  'Unknown provider status renders warning banner',
);

// 28. Feed-Only Refresh Success Displays Scope-Specific Heading (UI Detail)
uiSandbox.inSeasonState.newsRefreshError = null;
uiSandbox.inSeasonState.newsSyncNotice = null;
uiSandbox.fetch = async (url) => {
  if (url.includes('/api/manager/status')) {
    return { ok: true, json: async () => ({ ok: true, status: 'online', manager_api_version: 2 }) };
  }
  if (url.includes('/api/manager/news/refresh')) {
    return {
      ok: true,
      json: async () => ({
        ok: true,
        refresh: {
          status: 'ok',
          provider_status: { cbs: { status: 'ok' }, espn: { status: 'ok' } },
          items_ingested: 5,
        },
      }),
    };
  }
  return { ok: true, json: async () => ({ ok: true, news: cachedArticles, meta: {} }) };
};
await uiSandbox.inSeasonManager.refreshNews(false);
uiSandbox.renderManagerView();
const feedSuccessHtml = managerView.innerHTML;
assert(
  feedSuccessHtml.includes('Feeds Updated:'),
  'Feed-only refresh renders scope-specific Feeds Updated heading',
);
assert(
  !feedSuccessHtml.includes('Portfolio Sync Complete:'),
  'Feed-only refresh does NOT claim Portfolio Sync Complete',
);
assert(
  feedSuccessHtml.includes('news_sync_success_banner'),
  'Feed-only refresh renders success banner',
);

uiSandbox.fetch = async () => ({
  ok: true,
  json: async () => ({ ok: true, status: 'online', manager_api_version: 2 }),
});
// Reset fetch
uiSandbox.fetch = async () => ({ ok: true, json: async () => ({ ok: true }) });

// Open the real draft setup modal; test the user-visible connection fields and provider transition.
const inputs = new Map();
const getInput = (id) => {
  if (!inputs.has(id)) {
    const defaults = {
      setup_roster_qb: 1,
      setup_roster_rb: 2,
      setup_roster_wr: 2,
      setup_roster_te: 1,
      setup_roster_flex: 3,
      setup_roster_superflex: 1,
      setup_roster_k: 0,
      setup_roster_dst: 0,
      setup_roster_bench: 15,
    };
    inputs.set(id, {
      value: defaults[id] ?? '',
      innerHTML: '',
      style: {},
      classList: { add: () => {} },
      addEventListener: () => {},
    });
  }
  return inputs.get(id);
};
const draftUi = {
  document: { getElementById: getInput },
  state: {
    settings: {
      ...sourceState.settings,
      slot: 1,
      rounds: 25,
      mode: 'snake',
      scoring: 'half',
      qbFormat: 'sf',
      teamNames: Array.from({ length: 12 }, (_, i) => `Team ${i + 1}`),
      rosterSlots: {},
    },
    keepers: [],
  },
  getLeagueList: () => [{ id: 'league_dynasty_1', name: 'Alpha Dynasty' }],
  formatLineupSummary: () => 'Lineup',
};
draftUi.window = draftUi;
draftUi.globalThis = draftUi;
vm.createContext(draftUi);
vm.runInContext(readFileSync('js/draft-ui.js', 'utf8'), draftUi);
draftUi.openLeagueSetup();
const setupMarkup = getInput('modalbox').innerHTML;
for (const label of [
  'Platform Provider',
  'Platform League ID',
  'My Team / User ID',
  'Season',
  'SWID',
  'espn_s2',
]) {
  assert(setupMarkup.includes(label), `League setup presents ${label}`);
}
assert(
  setupMarkup.includes('Sleeper Fantasy') && setupMarkup.includes('ESPN Fantasy'),
  'League setup offers both platform providers',
);
draftUi.onSetupPlatformChange('espn');
eq(
  getInput('setup_espn_creds_container').style.display,
  'block',
  'Selecting ESPN reveals credential fields',
);
draftUi.onSetupPlatformChange('sleeper');
eq(
  getInput('setup_espn_creds_container').style.display,
  'none',
  'Selecting Sleeper hides ESPN credentials',
);

// ============================================================================
// 30. Phase 4 Remediation: R18 / R19 / R21 Lifecycle & Concurrency (Phase 4)
// ============================================================================

// Helper to create a fresh isolated sandbox with controlled DOM and realistic link lifecycle
function createLifecycleSandbox() {
  const heldLinks = [];
  const headElements = [];
  const head = {
    appendChild(el) {
      headElements.push(el);
      el.parentNode = this;
      if (el.tagName === 'LINK') {
        heldLinks.push(el);
      }
      return el;
    },
    removeChild(el) {
      const idx = headElements.indexOf(el);
      if (idx !== -1) headElements.splice(idx, 1);
      el.parentNode = null;
      return el;
    },
  };

  const managerContainer = {
    id: 'manager_views_container',
    style: { display: 'none' },
    innerHTML: '',
  };
  const draftMain = { id: 'main_draft_view', style: { display: '' } };
  const modalBox = { id: 'playerModalbox', className: '', innerHTML: '' };
  const overlay = {
    id: 'playerOverlay',
    style: { display: 'none' },
    classList: {
      classes: new Set(),
      add(c) {
        this.classes.add(c);
      },
      remove(c) {
        this.classes.delete(c);
      },
      contains(c) {
        return this.classes.has(c);
      },
    },
  };

  const elements = {
    manager_views_container: managerContainer,
    main_draft_view: draftMain,
    playerModalbox: modalBox,
    playerOverlay: overlay,
  };

  const sb = {
    URLSearchParams,
    Date: class extends Date {
      constructor(value) {
        super(value === undefined ? '2026-10-10T12:00:00Z' : value);
      }
      static now() {
        return Date.parse('2026-10-10T12:00:00Z');
      }
    },
    localStorage: {
      _data: {},
      getItem(k) {
        return this._data[k] ?? null;
      },
      setItem(k, v) {
        this._data[k] = String(v);
      },
      removeItem(k) {
        delete this._data[k];
      },
    },
    alertCalls: [],
    alert(msg) {
      sb.alertCalls.push(msg);
    },
    console: { warn: () => {}, error: () => {}, log: () => {} },
    setTimeout: (fn) => setTimeout(fn, 0),
    clearTimeout: () => {},
  };
  sb.window = sb;
  sb.globalThis = sb;

  sb.document = {
    head,
    body: { appendChild: () => {} },
    getElementById: (id) => elements[id] || null,
    querySelectorAll: () => [],
    querySelector: (sel) => {
      if (sel?.includes('css/manager-views.css')) {
        return headElements.find((e) => e.href?.includes('css/manager-views.css')) || null;
      }
      return null;
    },
    createElement: (tag) => {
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
        remove() {
          if (this.parentNode && typeof this.parentNode.removeChild === 'function') {
            this.parentNode.removeChild(this);
          }
        },
      };
    },
  };

  vm.createContext(sb);
  vm.runInContext(readFileSync('js/roster-manager-state.js', 'utf8'), sb);
  vm.runInContext(readFileSync('js/roster-manager-ui.js', 'utf8'), sb);

  return { sb, heldLinks, headElements, managerContainer, draftMain, modalBox, overlay };
}

// ----------------------------------------------------------------------------
// 30a. R18 Consumer Surface Coverage across All 5 Views + Failure & View Switch
// ----------------------------------------------------------------------------
const p4 = createLifecycleSandbox();
// Automatic link load for data surface tests
p4.sb.document.head.appendChild = function (el) {
  p4.headElements.push(el);
  el.parentNode = this;
  if (el.tagName === 'LINK') {
    queueMicrotask(() => {
      if (el.dataset) el.dataset.loaded = 'true';
      el.dispatchEvent('load');
    });
  }
  return el;
};

let currentRosterPlayer = 'Baker Mayfield';
let currentLeaguesName = 'Alpha Premier League';
let currentWaiverPlayer = 'Jared Goff';
let currentRankingTeam = 'Alpha Power Team';
let currentNewsHeadline = 'Lamb contract extension finalized';
let shouldSyncFail = false;

p4.sb.fetch = async (url) => {
  if (url.includes('/api/manager/sync')) {
    if (shouldSyncFail) {
      return {
        ok: false,
        status: 500,
        json: async () => ({ ok: false, error: 'Database locked during sync' }),
      };
    }
    return { ok: true, json: async () => ({ ok: true, synced: true }) };
  }
  if (url.includes('/api/manager/roster')) {
    return {
      ok: true,
      json: async () => ({
        ok: true,
        data: {
          league_id: 'lg_1',
          team_id: 'tm_1',
          team_name: 'Alpha Stars',
          starters: [{ name: currentRosterPlayer, pos: 'QB', slot: 'QB', score: 98, rank: 1 }],
          bench: [],
        },
      }),
    };
  }
  if (url.includes('/api/manager/leagues')) {
    return {
      ok: true,
      json: async () => ({
        ok: true,
        leagues: [
          {
            id: 'lg_1',
            name: currentLeaguesName,
            platform: 'sleeper',
            season: '2026',
            team_count: 12,
          },
        ],
      }),
    };
  }
  if (url.includes('/api/manager/waivers')) {
    return {
      ok: true,
      json: async () => ({
        ok: true,
        waivers: [{ name: currentWaiverPlayer, pos: 'QB', team: 'DET', score: 85, rank: 14 }],
      }),
    };
  }
  if (url.includes('/api/manager/watchlist')) {
    return { ok: true, json: async () => ({ ok: true, watchlist: {} }) };
  }
  if (url.includes('/api/manager/power-rankings')) {
    return {
      ok: true,
      json: async () => ({
        ok: true,
        rankings: {
          week: 3,
          teams: [
            {
              team_name: currentRankingTeam,
              starter_score: 110,
              depth_score: 30,
              composite_score: 86,
              power_rank: 1,
              wins: 2,
              losses: 1,
            },
          ],
        },
      }),
    };
  }
  if (url.includes('/api/manager/status')) {
    return { ok: true, json: async () => ({ ok: true, manager_api_version: 2 }) };
  }
  if (url.includes('/api/manager/news/refresh')) {
    return {
      ok: true,
      json: async () => ({
        ok: true,
        refresh: {
          status: 'ok',
          last_success: '2026-10-10T12:00:00Z',
          provider_status: { cbs: { status: 'ok' }, espn: { status: 'ok' } },
          errors: {},
        },
        league_statuses: [{ league_id: 'lg_1', ok: true }],
      }),
    };
  }
  if (url.includes('/api/manager/news')) {
    return {
      ok: true,
      json: async () => ({
        ok: true,
        news: [{ id: 501, player_name: 'CeeDee Lamb', headline: currentNewsHeadline }],
        meta: { total_items: 1 },
      }),
    };
  }
  return { ok: true, json: async () => ({ ok: true }) };
};

p4.sb.inSeasonState.activeLeagueId = 'lg_1';

// 1. Team View: initial surface and post-sync refresh surface
await p4.sb.inSeasonManager.setView('team');
assert(
  p4.managerContainer.innerHTML.includes('Baker Mayfield'),
  'Team view surface renders initial starter Baker Mayfield',
);
assert(
  p4.managerContainer.innerHTML.includes('Alpha Stars'),
  'Team view surface renders team name',
);

currentRosterPlayer = 'Brock Purdy';
currentLeaguesName = 'Updated League Status';
p4.sb.inSeasonState.waivers = [{ name: 'Cached Offline Runner' }];
p4.sb.inSeasonState.powerRankings = { teams: [{ team_name: 'Cached Offline Team' }] };
p4.sb.inSeasonState.lastNewsSyncTimestamp = '2026-10-10T12:00:00Z';
await p4.sb.refreshActiveManagerView();
assert(
  p4.managerContainer.innerHTML.includes('Brock Purdy'),
  'Team view surface renders refreshed starter Brock Purdy after sync',
);
assert(
  p4.managerContainer.innerHTML.includes('Updated League Status'),
  'Team sync refreshes the displayed league selector metadata',
);
eq(
  p4.sb.inSeasonState.waivers,
  [{ name: 'Cached Offline Runner' }],
  'Sync retains last-good hidden waiver rows',
);
eq(
  p4.sb.inSeasonState.powerRankings,
  { teams: [{ team_name: 'Cached Offline Team' }] },
  'Sync retains last-good hidden rankings',
);
eq(
  p4.sb.inSeasonState.lastNewsSyncTimestamp,
  '2026-10-10T12:00:00Z',
  'Roster sync preserves news-feed success time',
);
eq(
  JSON.parse(p4.sb.localStorage.getItem('fantasy_drafter_in_season_latest_cache')).waivers,
  [{ name: 'Cached Offline Runner' }],
  'Last-good hidden snapshots remain persisted for offline entry',
);
currentLeaguesName = 'Alpha Premier League';

// 2. Leagues View: initial surface and post-sync refresh surface
await p4.sb.inSeasonManager.setView('leagues');
assert(
  p4.managerContainer.innerHTML.includes('Alpha Premier League'),
  'Leagues view surface renders initial league name',
);

currentLeaguesName = 'Beta Dynasty League';
await p4.sb.refreshActiveManagerView();
assert(
  p4.managerContainer.innerHTML.includes('Beta Dynasty League'),
  'Leagues view surface renders refreshed league name after sync',
);

// 3. Waivers View: initial surface and post-sync refresh surface
await p4.sb.inSeasonManager.setView('waivers');
assert(
  p4.managerContainer.innerHTML.includes('Jared Goff'),
  'Waivers view surface renders initial candidate Jared Goff',
);

currentWaiverPlayer = 'Geno Smith';
await p4.sb.refreshActiveManagerView();
assert(
  p4.managerContainer.innerHTML.includes('Geno Smith'),
  'Waivers view surface renders refreshed candidate Geno Smith after sync',
);

// 4. Rankings View: initial surface and post-sync refresh surface
await p4.sb.inSeasonManager.setView('rankings');
assert(
  p4.managerContainer.innerHTML.includes('Alpha Power Team'),
  'Rankings view surface renders initial ranking team',
);

currentRankingTeam = 'Omega Champion Team';
await p4.sb.refreshActiveManagerView();
assert(
  p4.managerContainer.innerHTML.includes('Omega Champion Team'),
  'Rankings view surface renders refreshed ranking team after sync',
);

// 5. News View: initial surface and post-sync refresh surface
await p4.sb.inSeasonManager.setView('news');
assert(
  p4.managerContainer.innerHTML.includes('Lamb contract extension finalized'),
  'News view surface renders initial article',
);

currentNewsHeadline = 'Saquon Barkley explodes for 3 TDs';
await p4.sb.refreshActiveManagerView();
assert(
  p4.managerContainer.innerHTML.includes('Saquon Barkley explodes for 3 TDs'),
  'News view surface renders refreshed article after sync',
);

// 6. Sync failure surface: user alerted, existing rows preserved, timestamp not updated
const prevSyncTime = p4.sb.inSeasonState.lastSyncTimestamp;
shouldSyncFail = true;
await p4.sb.inSeasonManager.setView('team');
assert(
  p4.managerContainer.innerHTML.includes('Brock Purdy'),
  'Team view retains current starter before failed sync',
);

p4.sb.alertCalls.length = 0;
await p4.sb.refreshActiveManagerView();
assert(
  p4.sb.alertCalls.some((msg) => msg.includes('Database locked during sync')),
  'User alerted of sync failure',
);
eq(p4.sb.inSeasonState.lastSyncTimestamp, prevSyncTime, 'Failed sync preserves earlier timestamp');
assert(
  p4.managerContainer.innerHTML.includes('Brock Purdy'),
  'Failed sync retains existing surface without masquerading as fresh',
);
shouldSyncFail = false;

// 7. Deferred sync followed by view switch: refreshes completion-current view, not initiation view
let resolveDeferredSync;
const origFetch = p4.sb.fetch;
p4.sb.fetch = async (url, opts) => {
  if (url.includes('/api/manager/sync')) {
    return new Promise((res) => {
      resolveDeferredSync = () => res({ ok: true, json: async () => ({ ok: true, synced: true }) });
    });
  }
  return origFetch(url, opts);
};

await p4.sb.inSeasonManager.setView('team');
const syncDeferredPromise = p4.sb.refreshActiveManagerView();

// User switches to 'rankings' view during deferred in-flight sync
currentRankingTeam = 'Titan Power Team';
await p4.sb.inSeasonManager.setView('rankings');
resolveDeferredSync();
await syncDeferredPromise;

eq(
  p4.sb.inSeasonState.currentView,
  'rankings',
  'Active view is rankings after deferred sync completion',
);
assert(
  p4.managerContainer.innerHTML.includes('Titan Power Team'),
  'Completion-current view rankings shows updated response',
);
p4.sb.fetch = origFetch;

// Portfolio news sync also refreshes the view selected at completion.
let releasePortfolioRefresh;
let observePortfolioDispatch;
const portfolioDispatched = new Promise((resolve) => {
  observePortfolioDispatch = resolve;
});
p4.sb.fetch = async (url, opts) => {
  if (url.includes('/api/manager/news/refresh')) {
    observePortfolioDispatch();
    await new Promise((resolve) => {
      releasePortfolioRefresh = resolve;
    });
  }
  return origFetch(url, opts);
};
await p4.sb.inSeasonManager.setView('news');
const portfolioRefresh = p4.sb.refreshActiveManagerView();
await portfolioDispatched;
await p4.sb.inSeasonManager.setView('waivers');
assert(
  p4.managerContainer.innerHTML.includes('Geno Smith'),
  'Waivers initially show the pre-sync snapshot',
);
currentWaiverPlayer = 'Jordan Love';
releasePortfolioRefresh();
await portfolioRefresh;
eq(
  p4.sb.inSeasonState.currentView,
  'waivers',
  'Portfolio refresh preserves the completion-current view',
);
assert(
  p4.managerContainer.innerHTML.includes('Jordan Love'),
  'Portfolio completion refreshes visible waiver data',
);
assert(
  !p4.managerContainer.innerHTML.includes('Geno Smith'),
  'Portfolio completion replaces the older waiver surface',
);
p4.sb.fetch = origFetch;

// ----------------------------------------------------------------------------
// 30b. R18 Manifest Snapshot Consistency
// ----------------------------------------------------------------------------
p4.sb.localStorage.setItem(
  'fantasy_drafter_leagues_manifest',
  JSON.stringify({
    leagues: [
      { id: 'dl_1', name: 'Draft League 1' },
      { id: 'dl_2', name: 'Draft League 2' },
    ],
  }),
);
p4.sb.localStorage.setItem(
  'fantasy_drafter_league_dl_1',
  JSON.stringify({ settings: { leagueName: 'Draft League 1' } }),
);
p4.sb.localStorage.setItem(
  'fantasy_drafter_league_dl_2',
  JSON.stringify({ settings: { leagueName: 'Draft League 2' } }),
);

await p4.sb.inSeasonManager.setView('leagues');
assert(
  p4.managerContainer.innerHTML.includes('2 Draft Window Leagues Detected'),
  'Renders 2 unsynced draft window leagues',
);

p4.sb.localStorage.setItem(
  'fantasy_drafter_leagues_manifest',
  JSON.stringify({ leagues: [{ id: 'dl_1', name: 'Draft League 1' }] }),
);
await p4.sb.inSeasonManager.setView('leagues');
assert(
  p4.managerContainer.innerHTML.includes('1 Draft Window League Detected'),
  'Renders updated 1 unsynced league from new snapshot',
);

p4.sb.localStorage.setItem('fantasy_drafter_leagues_manifest', '{damaged_json:');
await p4.sb.inSeasonManager.setView('leagues');
assert(
  !p4.managerContainer.innerHTML.includes('Draft Window League Detected'),
  'Damaged manifest JSON yields empty discovery without exception',
);

// ----------------------------------------------------------------------------
// 30c. R19 Watchlist State Optimistic and Acknowledged Transitions
// ----------------------------------------------------------------------------
await p4.sb.inSeasonManager.setView('waivers');
p4.sb.inSeasonState.watchlist = {};
p4.sb.inSeasonState.waivers = [{ name: 'Bijan Robinson', is_watchlisted: false }];
p4.sb.renderManagerView();

p4.sb.fetch = async (url) => {
  if (url.includes('/api/manager/watchlist/toggle')) {
    return {
      ok: true,
      json: async () => ({ ok: true, player_name: 'Bijan Robinson', is_watchlisted: true }),
    };
  }
  return { ok: true, json: async () => ({ ok: true }) };
};

const wlTogglePromise = p4.sb.inSeasonManager.toggleWatchlist('Bijan Robinson');
// Optimistic update immediately reflects on state and surface
eq(
  p4.sb.inSeasonState.waivers[0].is_watchlisted,
  true,
  'Optimistic watchlist update applied immediately',
);
assert(
  p4.managerContainer.innerHTML.includes('is-active'),
  'Optimistic star active on surface immediately',
);

await wlTogglePromise;
eq(
  p4.sb.inSeasonState.waivers[0].is_watchlisted,
  true,
  'Acknowledged watchlist update retained on state',
);
assert(
  p4.managerContainer.innerHTML.includes('is-active'),
  'Acknowledged star remains active on surface',
);

// ----------------------------------------------------------------------------
// 30d. R21 Genuinely Held Real DOM Link & Events: Pending Hidden & Rapid Return
// ----------------------------------------------------------------------------
const lc1 = createLifecycleSandbox();
const setViewTeamPromise = lc1.sb.inSeasonManager.setView('team');
eq(lc1.heldLinks.length, 1, 'Link element appended to head');
const link1 = lc1.heldLinks[0];

// Before stylesheet loads: manager container is hidden, draft view is visible
eq(lc1.managerContainer.style.display, 'none', 'Manager view remains hidden while styles loading');
eq(lc1.draftMain.style.display, '', 'Draft view remains visible while styles loading');

// User rapidly returns to Draft before stylesheet resolves
await lc1.sb.inSeasonManager.setView('draft');
eq(lc1.sb.inSeasonState.currentView, 'draft', 'User returned to draft view');

// Now the held stylesheet link finishes loading
link1.dispatchEvent('load');
await setViewTeamPromise;

// Rapid Draft return won!
eq(lc1.sb.inSeasonState.currentView, 'draft', 'Current view remains draft');
eq(lc1.draftMain.style.display, '', 'Draft view remains displayed');
eq(
  lc1.managerContainer.style.display,
  'none',
  'Manager view never revealed unstyled after rapid Draft return',
);

// ----------------------------------------------------------------------------
// 30e. R21 Stylesheet Load Failure & Retry Recovery
// ----------------------------------------------------------------------------
const lc2 = createLifecycleSandbox();
const failPromise = lc2.sb.inSeasonManager.setView('team');
eq(lc2.heldLinks.length, 1, 'Link element created');
const failedLink = lc2.heldLinks[0];

// Stylesheet fails to load
failedLink.dispatchEvent('error');
await failPromise;

// Failure handling: failed link removed, draft view restored coherently, user alerted
eq(lc2.headElements.length, 0, 'Failed link removed from head');
eq(
  lc2.sb.inSeasonState.currentView,
  'draft',
  'Failed manager entry coherently restored to draft view',
);
eq(lc2.managerContainer.style.display, 'none', 'Manager container hidden on load failure');
eq(lc2.draftMain.style.display, '', 'Draft view visible on load failure');
assert(lc2.sb.alertCalls.length > 0, 'User alerted of stylesheet load failure');

// Retry creates a fresh link and succeeds upon load
const retryPromise = lc2.sb.inSeasonManager.setView('team');
eq(lc2.heldLinks.length, 2, 'Retry creates fresh link element');
const retryLink = lc2.heldLinks[1];
assert(retryLink !== failedLink, 'Retry link is a fresh element');

retryLink.dispatchEvent('load');
await retryPromise;
eq(lc2.sb.inSeasonState.currentView, 'team', 'Manager entry succeeded on retry');
eq(lc2.managerContainer.style.display, 'block', 'Manager view revealed once styles loaded');

// ----------------------------------------------------------------------------
// 30f. R21 Modal Close & Replacement Across Stylesheet Await
// ----------------------------------------------------------------------------
// Scenario A: Modal closed across stylesheet await does NOT reveal stale modal
const lc3 = createLifecycleSandbox();
lc3.sb.inSeasonManager.fetchPlayerDetails = async (name) => ({
  player: { name, pos: 'WR', team: 'BUF', ranks: {} },
  portfolio: { rostered: [], waivers: [] },
  news: [],
});

const modalPromiseA = lc3.sb.openPlayerModal('Player A');
eq(lc3.heldLinks.length, 1, 'Link created for manager modal styles');
const modalLink = lc3.heldLinks[0];

// User closes modal before stylesheet loads
lc3.sb.closePlayerModal();
eq(lc3.overlay.style.display, 'none', 'Modal closed immediately by user');

// Stylesheet resolves
modalLink.dispatchEvent('load');
await modalPromiseA;

eq(
  lc3.overlay.style.display,
  'none',
  'Stale player dossier does NOT reveal after being closed during stylesheet await',
);

// Scenario B: Modal replaced across stylesheet await reveals replacement, not superseded
const lc4 = createLifecycleSandbox();
lc4.sb.inSeasonManager.fetchPlayerDetails = async (name) => ({
  player: { name, pos: 'WR', team: 'BUF', ranks: {} },
  portfolio: { rostered: [], waivers: [] },
  news: [],
});

const modalSuperseded = lc4.sb.openPlayerModal('Superseded Player');
const linkReplace = lc4.heldLinks[0];

// User selects replacement player before stylesheet resolves
const modalWinner = lc4.sb.openPlayerModal('Winning Player');

// Stylesheet resolves
linkReplace.dispatchEvent('load');
await modalSuperseded;
await modalWinner;

assert(
  lc4.modalBox.innerHTML.includes('Winning Player'),
  'Replacement Winning Player modal wins over superseded modal',
);
assert(
  !lc4.modalBox.innerHTML.includes('Superseded Player'),
  'Superseded player modal is not displayed',
);

// A sync during first stylesheet loading must not reject a current-generation fetch.
const lc5 = createLifecycleSandbox();
lc5.sb.fetch = async (url) => ({
  ok: true,
  json: async () =>
    url.includes('/player/details')
      ? {
          ok: true,
          details: {
            player: { name: 'Current Player', pos: 'WR', team: 'BUF', ranks: {} },
            portfolio: { rostered: [], waivers: [] },
            news: [],
          },
        }
      : { ok: true },
});
const currentOpening = lc5.sb.openPlayerModal('Current Player');
await lc5.sb.inSeasonManager.syncLeague('lg_1');
lc5.heldLinks[0].dispatchEvent('load');
await currentOpening;
eq(
  lc5.sb.inSeasonState.activePlayerDetails?.player?.name,
  'Current Player',
  'Post-style current-generation dossier opens after intervening sync',
);
assert(
  lc5.modalBox.innerHTML.includes('Current Player'),
  'Current-generation dossier is rendered rather than reported missing',
);
// ============================================================================
// 31. Phase 1 Priority Remediation: B6 Provider Save-Only & Config Reuse
// ============================================================================

// --- B6: openLeagueSetupForManager reuses provider config for newly created workspace ---
const b6Lc = createLifecycleSandbox();
b6Lc.sb.inSeasonState.leagues = [
  {
    id: 'lg_espn_new',
    platform: 'espn',
    name: 'New ESPN League',
    season: '2026',
    team_count: 12,
    remote_id: 'remote_123456',
    settings: {
      scoring: 'std',
      qbFormat: '1qb',
      leagueType: 'dynasty',
      teams: 12,
      rosterSlots: { qb: 1, rb: 2, wr: 2, te: 1, flex: 2, superflex: 0 },
      platformLeagueId: 'remote_123456',
    },
  },
];
b6Lc.sb.inSeasonState.activeLeagueId = 'lg_espn_new';

let b6CreatedLeague = null;
b6Lc.sb.createNewLeague = (name) => {
  b6CreatedLeague = name;
  return { ok: true, id: 'draft_new' };
};
b6Lc.sb.state = {
  settings: {
    scoring: 'half',
    qbFormat: 'sf',
    teams: 10,
    rosterSlots: { qb: 1, rb: 2, wr: 2, te: 1, flex: 2, superflex: 1 },
    platformLeagueId: '',
    espnSwid: '',
    espnS2: '',
  },
};
let b6SetupOpened = false;
b6Lc.sb.openLeagueSetup = () => {
  b6SetupOpened = true;
};

b6Lc.sb.openLeagueSetupForManager('lg_espn_new');
eq(b6CreatedLeague, 'New ESPN League', 'createNewLeague called with in-season league name');
assert(b6SetupOpened, 'openLeagueSetup modal opened for newly created league');
eq(
  b6Lc.sb.state.settings.platformLeagueId,
  'remote_123456',
  'Newly created workspace reuses provider remote league ID',
);
eq(
  b6Lc.sb.state.settings.scoring,
  'std',
  'Newly created workspace reuses saved standard scoring (not defaulting to half)',
);
eq(
  b6Lc.sb.state.settings.qbFormat,
  '1qb',
  'Newly created workspace reuses saved 1QB format (not defaulting to superflex)',
);
eq(
  b6Lc.sb.state.settings.rosterSlots?.superflex,
  0,
  'Newly created workspace reuses saved rosterSlots (superflex 0)',
);
eq(b6Lc.sb.state.settings.teams, 12, 'Newly created workspace reuses saved team count');
eq(b6Lc.sb.state.settings.espnSwid, '', 'Newly created workspace does not copy secrets from HTTP');

// --- B6: openLeagueSetupForManager updates preexisting stale-linked draft workspace ---
const staleLinkedDraft = {
  id: 'draft_stale_linked',
  settings: {
    platform: 'espn',
    platformLeagueId: '', // Stale missing remote ID
    leagueName: 'Stale ESPN Draft',
    season: '2025',
    teams: 10, // Stale default team count
    scoring: 'half', // Stale broken default
    qbFormat: 'sf', // Stale broken default
    rosterSlots: { qb: 1, rb: 2, wr: 2, te: 1, flex: 2, superflex: 1 }, // Stale superflex 1
    inSeasonLeagueId: 'lg_espn_stale',
    inSeasonConnected: true,
    espnSwid: '{LOCAL-SAVED-SWID}',
    espnS2: 'LOCAL-SAVED-S2',
  },
  log: [],
  keepers: [],
};
b6Lc.sb.localStorage.setItem(
  'fantasy_drafter_league_draft_stale_linked',
  JSON.stringify(staleLinkedDraft),
);
b6Lc.sb.getLeagueList = () => [{ id: 'draft_stale_linked', name: 'Stale ESPN Draft' }];
b6Lc.sb.switchLeague = (id) => {
  if (id === 'draft_stale_linked') {
    b6Lc.sb.state = JSON.parse(JSON.stringify(staleLinkedDraft));
  }
};
b6Lc.sb.inSeasonState.leagues.push({
  id: 'lg_espn_stale',
  platform: 'espn',
  name: 'Authoritative ESPN League',
  season: '2026',
  team_count: 14,
  remote_id: 'remote_789012',
  settings: {
    scoring: 'std',
    qbFormat: '1qb',
    leagueType: 'dynasty',
    teams: 14,
    rosterSlots: { qb: 1, rb: 2, wr: 2, te: 1, flex: 2, superflex: 0 },
    platformLeagueId: 'remote_789012',
  },
});
b6SetupOpened = false;

b6Lc.sb.openLeagueSetupForManager('lg_espn_stale');
assert(b6SetupOpened, 'openLeagueSetup modal opened for existing stale-linked league');
eq(
  b6Lc.sb.state.settings.platformLeagueId,
  'remote_789012',
  'Preexisting linked draft workspace receives remote league ID from stored config',
);
eq(
  b6Lc.sb.state.settings.scoring,
  'half',
  'Preexisting linked draft workspace retains local editable scoring on setup open',
);
eq(
  b6Lc.sb.state.settings.qbFormat,
  'sf',
  'Preexisting linked draft workspace retains local editable qbFormat on setup open',
);
eq(
  b6Lc.sb.state.settings.rosterSlots?.superflex,
  1,
  'Preexisting linked draft workspace retains local superflex on setup open',
);
eq(
  b6Lc.sb.state.settings.teams,
  10,
  'Preexisting linked draft workspace retains local team count on setup open',
);
eq(
  b6Lc.sb.state.settings.espnSwid,
  '{LOCAL-SAVED-SWID}',
  'Preexisting draft local credentials are not wiped by config reuse',
);

// --- B6: saveLeagueSetup saves provider settings without draft_state or online resync ---
const b6Elements = new Map();
function getB6Element(id) {
  if (!b6Elements.has(id)) {
    b6Elements.set(id, {
      id,
      value: '',
      textContent: '',
      innerHTML: '',
      style: {},
      classList: { add() {}, remove() {}, contains: () => false },
      children: [],
      addEventListener: () => {},
    });
  }
  return b6Elements.get(id);
}

const b6Store = new Map([
  [
    'fantasy_drafter_leagues_manifest',
    JSON.stringify({
      activeLeagueId: 'draft_b6',
      leagues: [{ id: 'draft_b6', name: 'Renamed ESPN League' }],
    }),
  ],
  [
    'fantasy_drafter_league_draft_b6',
    JSON.stringify({
      settings: {
        platform: 'espn',
        platformLeagueId: 'remote_123456',
        leagueName: 'Renamed ESPN League',
        season: '2026',
        teams: 12,
        mode: 'snake',
        scoring: 'std',
        qbFormat: '1qb',
        leagueType: 'dynasty',
        teamNames: Array.from({ length: 12 }, (_, i) => `Team ${i + 1}`),
        rosterSlots: { qb: 1, rb: 2, wr: 2, te: 1, flex: 2, superflex: 0, k: 0, dst: 0, bench: 7 },
        inSeasonLeagueId: 'lg_espn_b6',
        inSeasonConnected: true,
        espnSwid: '{SAVED-SWID-123}',
        espnS2: 'SAVED_S2_COOKIE',
      },
      log: [{ overall: 1, playerId: 10 }],
      keepers: [],
    }),
  ],
]);

let b6PostedAddPayload = null;
let b6SyncCalled = false;
const b6Ui = {
  document: {
    readyState: 'loading',
    title: '',
    getElementById: getB6Element,
    addEventListener: () => {},
  },
  localStorage: {
    getItem: (key) => b6Store.get(key) ?? null,
    setItem: (key, value) => b6Store.set(key, String(value)),
    removeItem: (key) => b6Store.delete(key),
  },
  inSeasonManager: {
    fetchLeagues: async () => ({ ok: true }),
    refreshCurrentView: () => {},
    syncLeague: async () => {
      b6SyncCalled = true;
      throw new Error('syncLeague must not be called on settings save');
    },
  },
  fetch: async (url, opts) => {
    if (url === '/api/manager/leagues/add') {
      b6PostedAddPayload = JSON.parse(opts.body);
      return { ok: true, json: async () => ({ ok: true, league: { id: 'lg_espn_b6' } }) };
    }
    return { ok: true, json: async () => ({ ok: true }) };
  },
};
b6Ui.window = b6Ui;
b6Ui.globalThis = b6Ui;

vm.createContext(b6Ui);
for (const script of ['draft-logic.js', 'js/draft-state.js', 'js/draft-ui.js']) {
  vm.runInContext(readFileSync(script, 'utf8'), b6Ui);
}

for (const [id, value] of Object.entries({
  setup_league_name: 'Renamed ESPN League',
  setup_team_count: '12',
  setup_mode_select: 'snake',
  setup_leaguetype_select: 'dynasty',
  setup_scoring_select: 'std',
  setup_qb_select: '1qb',
  setup_platform_select: 'espn',
  setup_platform_league_id: 'remote_123456',
  setup_platform_user_id: 'owner_1',
  setup_season: '2026',
  setup_espn_swid: '', // Blank input preserves stored SWID
  setup_espn_s2: '', // Blank input preserves stored s2
  setup_max_keepers: '2',
  setup_roster_qb: '1',
  setup_roster_rb: '2',
  setup_roster_wr: '2',
  setup_roster_te: '1',
  setup_roster_flex: '2',
  setup_roster_superflex: '0',
  setup_roster_k: '0',
  setup_roster_dst: '0',
  setup_roster_bench: '7',
})) {
  getB6Element(id).value = value;
}

b6Ui.saveLeagueSetup();

assert(b6PostedAddPayload != null, 'saveLeagueSetup posted to /api/manager/leagues/add');
eq(
  b6PostedAddPayload.id,
  'lg_espn_b6',
  'Provider settings save targets correct in-season league ID',
);
eq(
  b6PostedAddPayload.settings.platformLeagueId,
  'remote_123456',
  'Provider settings save preserves platformLeagueId',
);
eq(b6PostedAddPayload.settings.scoring, 'std', 'Provider settings save preserves scoring format');
eq(b6PostedAddPayload.settings.qbFormat, '1qb', 'Provider settings save preserves QB format');
eq(
  b6PostedAddPayload.draft_state,
  undefined,
  'draft_state is omitted from provider league settings save (no roster overwrite)',
);
eq(b6SyncCalled, false, 'syncLeague was not called during settings save');
eq(
  b6Ui.state.settings.espnSwid,
  '{SAVED-SWID-123}',
  'Blank credential inputs in setup modal preserve existing stored espnSwid',
);
eq(
  b6Ui.state.settings.espnS2,
  'SAVED_S2_COOKIE',
  'Blank credential inputs in setup modal preserve existing stored espnS2',
);
assert(
  !Object.hasOwn(b6PostedAddPayload.settings, 'espnSwid') &&
    !Object.hasOwn(b6PostedAddPayload.settings, 'espnS2'),
  'Blank credential inputs cannot replace newer server credentials with stale local values',
);

// --- B6: pullDraftLeagues omits draft_state for provider leagues ---
b6Lc.sb.localStorage.setItem(
  'fantasy_drafter_leagues_manifest',
  JSON.stringify({
    activeLeagueId: 'draft_sleeper_prov',
    leagues: [
      { id: 'draft_sleeper_prov', name: 'Sleeper Provider League' },
      { id: 'draft_manual_full', name: 'Manual League' },
    ],
  }),
);
b6Lc.sb.localStorage.setItem(
  'fantasy_drafter_league_draft_sleeper_prov',
  JSON.stringify({
    settings: { platform: 'sleeper', leagueName: 'Sleeper Provider League' },
    log: [{ overall: 1, playerId: 50 }],
  }),
);
b6Lc.sb.localStorage.setItem(
  'fantasy_drafter_league_draft_manual_full',
  JSON.stringify({
    settings: { platform: 'manual', leagueName: 'Manual League' },
    log: [{ overall: 1, playerId: 60 }],
  }),
);
b6Lc.sb.state = JSON.parse(
  b6Lc.sb.localStorage.getItem('fantasy_drafter_league_draft_sleeper_prov'),
);
let b6BatchPayload = null;
b6Lc.sb.fetch = async (url, opts) => {
  if (url === '/api/manager/leagues/batch-add') {
    b6BatchPayload = JSON.parse(opts.body);
    return { ok: true, json: async () => ({ ok: true, leagues: [] }) };
  }
  return { ok: true, json: async () => ({ ok: true }) };
};

await b6Lc.sb.inSeasonManager.pullDraftLeagues();
assert(
  b6BatchPayload != null && Array.isArray(b6BatchPayload.leagues),
  'pullDraftLeagues sends batch payload',
);
const sleeperBatchItem = b6BatchPayload.leagues.find((l) => l.id === 'draft_sleeper_prov');
eq(sleeperBatchItem.platform, 'sleeper', 'Batch fixture exercises the active Sleeper workspace');
const manualBatchItem = b6BatchPayload.leagues.find((l) => l.id === 'draft_manual_full');
assert(sleeperBatchItem != null, 'Found sleeper league in batch');
eq(
  sleeperBatchItem.draft_state,
  undefined,
  'pullDraftLeagues omits draft_state for sleeper provider league',
);
assert(manualBatchItem != null, 'Found manual league in batch');
assert(
  manualBatchItem.draft_state != null,
  'pullDraftLeagues includes draft_state for manual league',
);
// ============================================================================
// C11: Latest news request guards publication, state, error, and localStorage cache
// ============================================================================
const c11Lc = createLifecycleSandbox();
const initialArticles = [{ id: 101, headline: 'Initial News Story', impact: 'all' }];
const filterHighArticles = [{ id: 102, headline: 'High Impact Story', impact: 'high' }];
const filterAllArticles = [{ id: 103, headline: 'Newer All Impact Story', impact: 'all' }];

c11Lc.sb.inSeasonState.news = initialArticles;
c11Lc.sb.inSeasonState.newsFilter = 'all';

let resolveRequest1;
const request1Deferred = new Promise((resolve) => {
  resolveRequest1 = resolve;
});

c11Lc.sb.fetch = async (url) => {
  if (url.includes('/api/manager/news?')) {
    if (url.includes('impact=high')) {
      return request1Deferred;
    }
    return {
      ok: true,
      json: async () => ({ ok: true, news: filterAllArticles, meta: { total: 1 } }),
    };
  }
  return { ok: true, json: async () => ({ ok: true }) };
};

// Dispatch Request 1 (impact: high) - held in-flight
const req1Promise = c11Lc.sb.inSeasonManager.fetchNews({ impact: 'high' });

// Dispatch Request 2 (impact: all) - resolves immediately
const req2Result = await c11Lc.sb.inSeasonManager.fetchNews({ impact: 'all' });
eq(req2Result.news[0].id, 103, 'Request 2 news payload returned');
eq(c11Lc.sb.inSeasonState.news[0].id, 103, 'Request 2 published to inSeasonState.news');

const cacheAfterReq2 = JSON.parse(
  c11Lc.sb.localStorage.getItem('fantasy_drafter_in_season_latest_cache'),
);
eq(cacheAfterReq2.news[0].id, 103, 'localStorage cache contains Request 2 news');

// Resolve Request 1 with older 'high' articles
resolveRequest1({
  ok: true,
  json: async () => ({ ok: true, news: filterHighArticles, meta: { total: 1 } }),
});
await req1Promise;

// Stale Request 1 MUST NOT overwrite state or localStorage
eq(
  c11Lc.sb.inSeasonState.news[0].id,
  103,
  'Stale Request 1 resolution did NOT overwrite current state news',
);
const cacheAfterReq1 = JSON.parse(
  c11Lc.sb.localStorage.getItem('fantasy_drafter_in_season_latest_cache'),
);
eq(
  cacheAfterReq1.news[0].id,
  103,
  'Stale Request 1 resolution did NOT overwrite localStorage cache',
);

// Stale error handling: older failing request cannot set newsFetchError over newer success
let resolveFailingReq;
const failingReqDeferred = new Promise((resolve) => {
  resolveFailingReq = resolve;
});

c11Lc.sb.fetch = async (url) => {
  if (url.includes('offset=20')) {
    return failingReqDeferred;
  }
  return {
    ok: true,
    json: async () => ({ ok: true, news: filterAllArticles, meta: { total: 1 } }),
  };
};

const staleFailingPromise = c11Lc.sb.inSeasonManager.fetchNews({ offset: 20 });
await c11Lc.sb.inSeasonManager.fetchNews({ offset: 0 });
eq(c11Lc.sb.inSeasonState.newsFetchError, null, 'Newer request cleared any prior fetch error');

resolveFailingReq({
  ok: false,
  status: 500,
  json: async () => ({ ok: false, error: 'Database timeout', status: 500 }),
});
await staleFailingPromise;

eq(
  c11Lc.sb.inSeasonState.newsFetchError,
  null,
  'Stale failing request did not set newsFetchError over newer successful request',
);
const cacheAfterFailing = JSON.parse(
  c11Lc.sb.localStorage.getItem('fantasy_drafter_in_season_latest_cache'),
);
eq(
  cacheAfterFailing.newsFetchError,
  null,
  'Stale failing request did not write error to localStorage',
);

// Current request error preserves last-good news in state and cache
c11Lc.sb.fetch = async (url) => {
  if (url.includes('/api/manager/news?')) {
    return {
      ok: false,
      status: 404,
      json: async () => ({ ok: false, error: 'News feed offline', status: 404 }),
    };
  }
  return { ok: true, json: async () => ({ ok: true }) };
};

await c11Lc.sb.inSeasonManager.fetchNews({ offset: 0 });
assert(
  c11Lc.sb.inSeasonState.newsFetchError?.includes('404'),
  'Current request failure sets newsFetchError with diagnostic',
);
eq(
  c11Lc.sb.inSeasonState.news[0].id,
  103,
  'Current request failure preserves last-good news in state',
);
const cachePreserved = JSON.parse(
  c11Lc.sb.localStorage.getItem('fantasy_drafter_in_season_latest_cache'),
);
eq(
  cachePreserved.news[0].id,
  103,
  'Current request failure preserves last-good news in localStorage cache',
);
assert(
  cachePreserved.newsFetchError?.includes('404'),
  'Current request failure saves error to cache',
);

// ============================================================================
// C12: Fresh browser navigation to Team & Rankings bootstraps leagues before data
// ============================================================================
const c12Lc = createLifecycleSandbox();
c12Lc.sb.document.head.appendChild = function (el) {
  c12Lc.headElements.push(el);
  el.parentNode = this;
  if (el.tagName === 'LINK') {
    c12Lc.heldLinks.push(el);
    if (el.dataset) el.dataset.loaded = 'true';
    for (const fn of el.listeners?.load || []) fn();
  }
  return el;
};

let c12LeaguesCalls = 0;
let c12RosterCalls = 0;

c12Lc.sb.fetch = async (url) => {
  if (url.includes('/api/manager/leagues')) {
    c12LeaguesCalls++;
    return {
      ok: true,
      json: async () => ({
        ok: true,
        leagues: [{ id: 'lg_boot_1', name: 'Bootstrapped League 1' }],
      }),
    };
  }
  if (url.includes('/api/manager/roster?')) {
    c12RosterCalls++;
    return {
      ok: true,
      json: async () => ({
        ok: true,
        data: { league_id: 'lg_boot_1', team_id: '1', starters: [], bench: [] },
      }),
    };
  }
  return { ok: true, json: async () => ({ ok: true }) };
};

eq(c12Lc.sb.inSeasonState.activeLeagueId, null, 'Fresh browser session has null activeLeagueId');
eq(c12Lc.sb.inSeasonState.leagues.length, 0, 'Fresh browser session has 0 leagues');

await c12Lc.sb.inSeasonManager.setView('team');
eq(c12LeaguesCalls, 1, 'Fresh entry into Team calls /api/manager/leagues');
eq(
  c12Lc.sb.inSeasonState.activeLeagueId,
  'lg_boot_1',
  'Active league reconciled from bootstrapped leagues',
);
eq(c12RosterCalls, 1, 'fetchTeamView called with reconciled league ID');
eq(c12Lc.sb.inSeasonState.currentView, 'team', 'Team view active');

// Repeated entry into 'team' does NOT duplicate metadata fetch
await c12Lc.sb.inSeasonManager.setView('team');
eq(c12LeaguesCalls, 1, 'Repeated entry into Team does not duplicate leagues fetch within session');

// Fresh entry to 'rankings' bootstraps leagues and loads rankings
const c12RankingsLc = createLifecycleSandbox();
c12RankingsLc.sb.document.head.appendChild = c12Lc.sb.document.head.appendChild;
let c12RankingsLeaguesCalls = 0;
let c12RankingsDataCalls = 0;
c12RankingsLc.sb.fetch = async (url) => {
  if (url.includes('/api/manager/leagues')) {
    c12RankingsLeaguesCalls++;
    return {
      ok: true,
      json: async () => ({
        ok: true,
        leagues: [{ id: 'lg_rank_1', name: 'Rankings League' }],
      }),
    };
  }
  if (url.includes('/api/manager/power-rankings?')) {
    c12RankingsDataCalls++;
    return {
      ok: true,
      json: async () => ({
        ok: true,
        rankings: { league_id: 'lg_rank_1', teams: [{ team_name: 'Team 1', power_rank: 1 }] },
      }),
    };
  }
  return { ok: true, json: async () => ({ ok: true }) };
};

await c12RankingsLc.sb.inSeasonManager.setView('rankings');
eq(c12RankingsLeaguesCalls, 1, 'Fresh entry into Rankings bootstraps leagues');
eq(
  c12RankingsLc.sb.inSeasonState.activeLeagueId,
  'lg_rank_1',
  'Active league reconciled for Rankings',
);
eq(c12RankingsDataCalls, 1, 'Power rankings fetched with bootstrapped league');

// Abandoned entry: user navigates to Team, but switches to Draft while leagues fetch is deferred
const c12AbandonLc = createLifecycleSandbox();
c12AbandonLc.sb.document.head.appendChild = c12Lc.sb.document.head.appendChild;
let notifyLeaguesDispatched;
const leaguesDispatched = new Promise((resolve) => {
  notifyLeaguesDispatched = resolve;
});
let resolveAbandonLeagues;
const abandonLeaguesDeferred = new Promise((resolve) => {
  resolveAbandonLeagues = resolve;
});
let abandonRosterCalled = false;

c12AbandonLc.sb.fetch = async (url) => {
  if (url.includes('/api/manager/leagues')) {
    notifyLeaguesDispatched();
    return abandonLeaguesDeferred;
  }
  if (url.includes('/api/manager/roster?')) {
    abandonRosterCalled = true;
    return { ok: true, json: async () => ({ ok: true, data: {} }) };
  }
  return { ok: true, json: async () => ({ ok: true }) };
};

const abandonTeamPromise = c12AbandonLc.sb.inSeasonManager.setView('team');
await leaguesDispatched;
await c12AbandonLc.sb.inSeasonManager.setView('draft');
eq(c12AbandonLc.sb.inSeasonState.currentView, 'draft', 'User switched back to draft');

resolveAbandonLeagues({
  ok: true,
  json: async () => ({
    ok: true,
    leagues: [{ id: 'lg_abandon', name: 'Abandon League' }],
  }),
});
await abandonTeamPromise;

eq(abandonRosterCalled, false, 'Abandoned entry did NOT start irrelevant roster request');
eq(c12AbandonLc.sb.inSeasonState.currentView, 'draft', 'Current view remains draft');

// ============================================================================
// C13: Rankings fallback only for same league; A->B isolation; explicit identity
// ============================================================================
const c13Lc = createLifecycleSandbox();
c13Lc.sb.document.head.appendChild = c12Lc.sb.document.head.appendChild;

const leagueARankings = {
  league_id: 'league_a',
  teams: [{ power_rank: 1, team_name: 'Team Alpha', is_my_team: true, room_grades: {} }],
};

let notifyRankingsBDispatched;
const rankingsBDispatched = new Promise((resolve) => {
  notifyRankingsBDispatched = resolve;
});
let resolveRankingsB;
const deferredRankingsB = new Promise((resolve) => {
  resolveRankingsB = resolve;
});

c13Lc.sb.fetch = async (url) => {
  if (url.includes('/api/manager/power-rankings?league_id=league_a')) {
    return { ok: true, json: async () => ({ ok: true, rankings: leagueARankings }) };
  }
  if (url.includes('/api/manager/power-rankings?league_id=league_b')) {
    notifyRankingsBDispatched();
    return deferredRankingsB;
  }
  return { ok: true, json: async () => ({ ok: true }) };
};

c13Lc.sb.inSeasonState.activeLeagueId = 'league_a';
c13Lc.sb.inSeasonState.currentView = 'rankings';
await c13Lc.sb.inSeasonManager.fetchPowerRankings('league_a');
eq(c13Lc.sb.inSeasonState.powerRankings.league_id, 'league_a', 'League A rankings loaded');

const selectBPromise = c13Lc.sb.inSeasonManager.selectLeague('league_b');
await rankingsBDispatched;
eq(c13Lc.sb.inSeasonState.activeLeagueId, 'league_b', 'Active league switched to League B');
eq(
  c13Lc.sb.inSeasonState.powerRankings,
  null,
  'While League B is pending, powerRankings does not contain League A rankings',
);

c13Lc.sb.renderManagerView();
const pendingHtml = c13Lc.managerContainer.innerHTML;
assert(
  !pendingHtml.includes('Team Alpha'),
  'UI does not render foreign League A team while League B is pending',
);
assert(
  pendingHtml.includes('No Power Rankings Available'),
  'UI renders empty state while League B rankings are not yet available',
);

resolveRankingsB({
  ok: false,
  status: 500,
  json: async () => ({ ok: false, error: 'Rankings computation failed' }),
});
await selectBPromise;

eq(
  c13Lc.sb.inSeasonState.powerRankings,
  null,
  'Failed League B load does NOT fallback to League A rankings',
);
c13Lc.sb.renderManagerView();
const failedHtml = c13Lc.managerContainer.innerHTML;
assert(
  !failedHtml.includes('Team Alpha'),
  'UI does not display League A rankings under League B after failure',
);

await c13Lc.sb.inSeasonManager.selectLeague('league_a');
eq(
  c13Lc.sb.inSeasonState.powerRankings?.league_id,
  'league_a',
  'Reselecting League A restores League A last-good rankings',
);
c13Lc.sb.renderManagerView();
const restoredHtml = c13Lc.managerContainer.innerHTML;
assert(
  restoredHtml.includes('Team Alpha'),
  'UI renders restored League A rankings when League A is reselected',
);

const legacyCacheLc = createLifecycleSandbox();
legacyCacheLc.sb.localStorage.setItem(
  'fantasy_drafter_in_season_latest_cache',
  JSON.stringify({
    activeLeagueId: 'league_x',
    powerRankings: {
      teams: [{ power_rank: 1, team_name: 'Unlabeled Legacy Team' }],
    },
  }),
);
vm.runInContext(readFileSync('js/roster-manager-state.js', 'utf8'), legacyCacheLc.sb);
eq(
  legacyCacheLc.sb.inSeasonState.powerRankings,
  null,
  'Identity-less legacy cache is NOT assigned as powerRankings for active league',
);

// Ensure fetching foreign rankings response with mismatched explicit league_id cannot cache under requested league
let c13ForeignCallMade = false;
c13Lc.sb.fetch = async (url) => {
  if (url.includes('/api/manager/power-rankings?league_id=league_req')) {
    c13ForeignCallMade = true;
    return {
      ok: true,
      json: async () => ({
        ok: true,
        rankings: {
          league_id: 'foreign_mismatched_league',
          teams: [{ team_name: 'Foreign Team', power_rank: 1 }],
        },
      }),
    };
  }
  return { ok: true, json: async () => ({ ok: true }) };
};
c13Lc.sb.inSeasonState.activeLeagueId = 'league_req';
await c13Lc.sb.inSeasonManager.fetchPowerRankings('league_req');
assert(c13ForeignCallMade, 'fetchPowerRankings requested league_req');
eq(
  c13Lc.sb.inSeasonState.powerRankingsByLeague?.league_req,
  undefined,
  'Mismatched foreign rankings response cannot cache under requested league',
);
eq(
  c13Lc.sb.inSeasonState.powerRankings,
  null,
  'Mismatched foreign rankings response is not assigned as active powerRankings',
);

// ============================================================================
// C14: Direct mutation entry points invalidate dossier generation before reads
// ============================================================================
const c14Lc = createLifecycleSandbox();
c14Lc.sb.document.head.appendChild = c12Lc.sb.document.head.appendChild;
c14Lc.sb.confirm = () => true;

const playerVersions = {
  'Josh Allen': { details: { name: 'Josh Allen', team: 'BUF', news: 'Allen v1 pre-mutation' } },
  'CeeDee Lamb': { details: { name: 'CeeDee Lamb', team: 'DAL', news: 'Lamb v1 pre-mutation' } },
  'Breece Hall': { details: { name: 'Breece Hall', team: 'NYJ', news: 'Hall v1 pre-mutation' } },
  'Amon-Ra St. Brown': {
    details: { name: 'Amon-Ra St. Brown', team: 'DET', news: 'Amon-Ra v1 pre-mutation' },
  },
  'Bijan Robinson': {
    details: { name: 'Bijan Robinson', team: 'ATL', news: 'Bijan v1 pre-mutation' },
  },
  'Jahmyr Gibbs': { details: { name: 'Jahmyr Gibbs', team: 'DET', news: 'Gibbs v1 pre-mutation' } },
};

const playerFetchCounts = {};
let resolveInflightDossier;
const inflightDossierDeferred = new Promise((resolve) => {
  resolveInflightDossier = resolve;
});

c14Lc.sb.fetch = async (url, opts) => {
  if (url.includes('/api/manager/player/details')) {
    const body = JSON.parse(opts?.body || '{}');
    const name = body.name || 'Unknown';
    if (name === 'Stefon Diggs') {
      return inflightDossierDeferred;
    }
    playerFetchCounts[name] = (playerFetchCounts[name] || 0) + 1;
    const p = playerVersions[name] || { details: { name, team: 'FA', news: 'Default' } };
    return {
      ok: true,
      json: async () => JSON.parse(JSON.stringify({ ok: true, details: p.details })),
    };
  }
  if (url.includes('/api/manager/sync')) {
    return {
      ok: true,
      json: async () => ({ ok: true, name: 'Sleeper Discovered', league_id: 'slp_disc_1' }),
    };
  }
  if (url.includes('/api/manager/leagues/batch-add')) {
    return { ok: true, json: async () => ({ ok: true, count: 1 }) };
  }
  if (url.includes('/api/manager/leagues/delete')) {
    return { ok: true, json: async () => ({ ok: true }) };
  }
  if (url.includes('/api/manager/leagues')) {
    return { ok: true, json: async () => ({ ok: true, leagues: [{ id: 'slp_disc_1' }] }) };
  }
  return { ok: true, json: async () => ({ ok: true }) };
};

// 1. Direct Sleeper discovery import: warm cache, dispatch in-flight, mutate, observe invalidation
const allenWarm = await c14Lc.sb.inSeasonManager.fetchPlayerDetails('Josh Allen');
eq(allenWarm.news, 'Allen v1 pre-mutation', 'Initial transport returns Allen v1');
eq(playerFetchCounts['Josh Allen'], 1, 'Transport called once for Allen');

const allenHit = await c14Lc.sb.inSeasonManager.fetchPlayerDetails('Josh Allen');
eq(allenHit.news, 'Allen v1 pre-mutation', 'Cached Allen returned');
eq(playerFetchCounts['Josh Allen'], 1, 'Transport was not called on cache hit');

// Dispatch in-flight dossier for Stefon Diggs (held)
const inflightPromise = c14Lc.sb.inSeasonManager.fetchPlayerDetails('Stefon Diggs');

// Server updates Allen to v2
playerVersions['Josh Allen'].details.news = 'Allen v2 post-discovery-mutation';

// Trigger mutation: importDiscoveredSleeperLeague
await c14Lc.sb.importDiscoveredSleeperLeague('remote_1', 'test_user');

// Resolve the held in-flight dossier request: must return null due to generation mismatch
resolveInflightDossier({
  ok: true,
  json: async () => ({
    ok: true,
    details: { name: 'Stefon Diggs', team: 'HOU', news: 'Stale Diggs' },
  }),
});
const inflightResult = await inflightPromise;
eq(inflightResult, null, 'Stale in-flight dossier returns null after mutation invalidation');

// Second fetch for Allen observes changed returned player/news from transport
const allenPostMutation = await c14Lc.sb.inSeasonManager.fetchPlayerDetails('Josh Allen');
eq(
  allenPostMutation.news,
  'Allen v2 post-discovery-mutation',
  'Second dossier fetch after mutation observes updated data from transport',
);
eq(playerFetchCounts['Josh Allen'], 2, 'Transport was invoked for fresh dossier after mutation');

// 2. Direct Sleeper Sync (syncDirectSleeperLeague)
const lambWarm = await c14Lc.sb.inSeasonManager.fetchPlayerDetails('CeeDee Lamb');
eq(lambWarm.news, 'Lamb v1 pre-mutation', 'Initial transport returns Lamb v1');
eq(playerFetchCounts['CeeDee Lamb'], 1, 'Lamb transport called once');

await c14Lc.sb.inSeasonManager.fetchPlayerDetails('CeeDee Lamb');
eq(playerFetchCounts['CeeDee Lamb'], 1, 'Lamb served from cache');

playerVersions['CeeDee Lamb'].details.news = 'Lamb v2 post-sleeper-sync';
const fakeBtn = { textContent: 'Sync', disabled: false };
const sleeperInput = { value: 'sleeper_league_123' };
c14Lc.sb.document.getElementById = (id) =>
  id === 'sleeper_import_league_id' ? sleeperInput : null;
await c14Lc.sb.syncDirectSleeperLeague(fakeBtn);

const lambPostMutation = await c14Lc.sb.inSeasonManager.fetchPlayerDetails('CeeDee Lamb');
eq(
  lambPostMutation.news,
  'Lamb v2 post-sleeper-sync',
  'Second dossier fetch after Sleeper sync observes updated data from transport',
);
eq(playerFetchCounts['CeeDee Lamb'], 2, 'Transport invoked for Lamb after Sleeper sync');

// 3. Direct ESPN Sync (syncEspnLeague)
const hallWarm = await c14Lc.sb.inSeasonManager.fetchPlayerDetails('Breece Hall');
eq(hallWarm.news, 'Hall v1 pre-mutation', 'Initial transport returns Hall v1');
playerVersions['Breece Hall'].details.news = 'Hall v2 post-espn-sync';

const espnInputs = {
  espn_import_league_id: { value: 'espn_12345' },
  espn_import_swid: { value: '{SWID}' },
  espn_import_s2: { value: 's2cookie' },
};
c14Lc.sb.document.getElementById = (id) => espnInputs[id] || null;
await c14Lc.sb.syncEspnLeague(fakeBtn);

const hallPostMutation = await c14Lc.sb.inSeasonManager.fetchPlayerDetails('Breece Hall');
eq(
  hallPostMutation.news,
  'Hall v2 post-espn-sync',
  'Second dossier fetch after ESPN sync observes updated data from transport',
);
eq(playerFetchCounts['Breece Hall'], 2, 'Transport invoked for Hall after ESPN sync');

// 4. Direct Manual Draft Board sync (syncDraftBoardRoster)
const amonWarm = await c14Lc.sb.inSeasonManager.fetchPlayerDetails('Amon-Ra St. Brown');
eq(amonWarm.news, 'Amon-Ra v1 pre-mutation', 'Initial transport returns Amon-Ra v1');
playerVersions['Amon-Ra St. Brown'].details.news = 'Amon-Ra v2 post-draft-sync';

await c14Lc.sb.syncDraftBoardRoster('manual_league_1', fakeBtn);

const amonPostMutation = await c14Lc.sb.inSeasonManager.fetchPlayerDetails('Amon-Ra St. Brown');
eq(
  amonPostMutation.news,
  'Amon-Ra v2 post-draft-sync',
  'Second dossier fetch after draft board sync observes updated data from transport',
);
eq(playerFetchCounts['Amon-Ra St. Brown'], 2, 'Transport invoked for Amon-Ra after draft sync');

// 5. Batch pullDraftLeagues
const bijanWarm = await c14Lc.sb.inSeasonManager.fetchPlayerDetails('Bijan Robinson');
eq(bijanWarm.news, 'Bijan v1 pre-mutation', 'Initial transport returns Bijan v1');
playerVersions['Bijan Robinson'].details.news = 'Bijan v2 post-pull-draft';

c14Lc.sb.localStorage.setItem(
  'fantasy_drafter_leagues_manifest',
  JSON.stringify({
    activeLeagueId: 'draft_batch_1',
    leagues: [{ id: 'draft_batch_1', name: 'Batch League' }],
  }),
);
c14Lc.sb.localStorage.setItem(
  'fantasy_drafter_league_draft_batch_1',
  JSON.stringify({ settings: { platform: 'manual' } }),
);
await c14Lc.sb.inSeasonManager.pullDraftLeagues();

const bijanPostMutation = await c14Lc.sb.inSeasonManager.fetchPlayerDetails('Bijan Robinson');
eq(
  bijanPostMutation.news,
  'Bijan v2 post-pull-draft',
  'Second dossier fetch after pullDraftLeagues observes updated data from transport',
);
eq(playerFetchCounts['Bijan Robinson'], 2, 'Transport invoked for Bijan after batch pull');

// 6. deleteManagerLeague
const gibbsWarm = await c14Lc.sb.inSeasonManager.fetchPlayerDetails('Jahmyr Gibbs');
eq(gibbsWarm.news, 'Gibbs v1 pre-mutation', 'Initial transport returns Gibbs v1');
playerVersions['Jahmyr Gibbs'].details.news = 'Gibbs v2 post-delete-league';

await c14Lc.sb.deleteManagerLeague('draft_batch_1');

const gibbsPostMutation = await c14Lc.sb.inSeasonManager.fetchPlayerDetails('Jahmyr Gibbs');
eq(
  gibbsPostMutation.news,
  'Gibbs v2 post-delete-league',
  'Second dossier fetch after league deletion observes updated data from transport',
);
eq(playerFetchCounts['Jahmyr Gibbs'], 2, 'Transport invoked for Gibbs after delete');

// ============================================================================
// C15: Completed partial news refresh invalidates dossier; all-provider failure
// ============================================================================
const c15Lc = createLifecycleSandbox();
c15Lc.sb.document.head.appendChild = c12Lc.sb.document.head.appendChild;

let cmcFetchCount = 0;
let cmcVersion = 'CMC v1 pre-refresh';

c15Lc.sb.inSeasonState.news = [{ id: 1, headline: 'Existing Story' }];

c15Lc.sb.fetch = async (url) => {
  if (url.includes('/api/manager/player/details')) {
    cmcFetchCount++;
    return {
      ok: true,
      json: async () => ({
        ok: true,
        details: { name: 'Christian McCaffrey', news: cmcVersion },
      }),
    };
  }
  if (url.includes('/api/manager/status')) {
    return { ok: true, json: async () => ({ ok: true, status: 'online', manager_api_version: 2 }) };
  }
  if (url.includes('/api/manager/news/refresh')) {
    return {
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        refresh: {
          ok: false,
          status: 'partial',
          items_ingested: 3,
          provider_status: {
            sleeper: { status: 'ok', last_sync: '2026-10-10T12:00:00Z' },
            espn: { status: 'error', last_error: 'Timeout', error: 'Timeout' },
          },
        },
        league_statuses: [],
      }),
    };
  }
  if (url.includes('/api/manager/news?')) {
    return {
      ok: true,
      json: async () => ({ ok: true, news: [{ id: 2, headline: 'New Partial Story' }], meta: {} }),
    };
  }
  if (url.includes('/api/manager/leagues')) {
    return { ok: true, json: async () => ({ ok: true, leagues: [] }) };
  }
  return { ok: true, json: async () => ({ ok: true }) };
};

const cmcWarm = await c15Lc.sb.inSeasonManager.fetchPlayerDetails('Christian McCaffrey');
eq(cmcWarm.news, 'CMC v1 pre-refresh', 'Warm CMC returns v1');
eq(cmcFetchCount, 1, 'Transport called once for CMC');

await c15Lc.sb.inSeasonManager.fetchPlayerDetails('Christian McCaffrey');
eq(cmcFetchCount, 1, 'Second fetch served from cache');

cmcVersion = 'CMC v2 practicing in full';

await c15Lc.sb.inSeasonManager.refreshNews(false);

eq(
  c15Lc.sb.inSeasonState.newsSyncNotice?.type,
  'warn',
  'Partial news refresh reports warning notice, not total failure',
);

const cmcPostRefresh = await c15Lc.sb.inSeasonManager.fetchPlayerDetails('Christian McCaffrey');
eq(
  cmcPostRefresh.news,
  'CMC v2 practicing in full',
  'Second dossier fetch after partial news refresh observes updated data from transport',
);
eq(cmcFetchCount, 2, 'Transport invoked for CMC after partial news refresh invalidation');

// All-provider feed failure preserves last-good fallback news and reports error
c15Lc.sb.inSeasonState.news = [{ id: 1, headline: 'Last Good Story' }];
c15Lc.sb.fetch = async (url) => {
  if (url.includes('/api/manager/status')) {
    return { ok: true, json: async () => ({ ok: true, status: 'online', manager_api_version: 2 }) };
  }
  if (url.includes('/api/manager/news/refresh')) {
    return {
      ok: false,
      status: 500,
      json: async () => ({
        ok: false,
        error: 'All news feeds failed to refresh',
        refresh: {
          status: 'error',
          provider_status: {
            sleeper: { status: 'error', last_error: 'Down' },
            espn: { status: 'error', last_error: 'Down' },
          },
        },
        league_statuses: [],
      }),
    };
  }
  return { ok: true, json: async () => ({ ok: true }) };
};

await c15Lc.sb.inSeasonManager.refreshNews(false);
eq(
  c15Lc.sb.inSeasonState.news[0].headline,
  'Last Good Story',
  'All-provider failure preserves last-good fallback news',
);
assert(
  c15Lc.sb.inSeasonState.newsRefreshError != null,
  'All-provider failure reports error in newsRefreshError (no false success)',
);
eq(
  c15Lc.sb.inSeasonState.newsSyncNotice?.type,
  'error',
  'All-provider failure produces error sync notice',
);

// ============================================================================
// C16: fetchLeagues reconciles membership before save; delete handler state owner
// ============================================================================
const c16Lc = createLifecycleSandbox();
c16Lc.sb.confirm = () => true;

c16Lc.sb.inSeasonState.leagues = [
  { id: 'lg_to_delete', name: 'To Be Deleted' },
  { id: 'lg_surviving', name: 'Surviving League' },
];
c16Lc.sb.inSeasonState.activeLeagueId = 'lg_to_delete';
c16Lc.sb.inSeasonState.rosterData = { league_id: 'lg_to_delete', starters: ['Player A'] };
c16Lc.sb.inSeasonState.powerRankings = {
  league_id: 'lg_to_delete',
  teams: [{ team_name: 'To Delete Team' }],
};
c16Lc.sb.inSeasonState.powerRankingsByLeague = {
  lg_to_delete: { league_id: 'lg_to_delete', teams: [{ team_name: 'To Delete Team' }] },
  lg_surviving: { league_id: 'lg_surviving', teams: [{ team_name: 'Surviving Team' }] },
};

c16Lc.sb.fetch = async (url) => {
  if (url.includes('/api/manager/leagues/delete')) {
    return { ok: true, json: async () => ({ ok: true }) };
  }
  if (url.includes('/api/manager/leagues')) {
    return {
      ok: true,
      json: async () => ({
        ok: true,
        leagues: [{ id: 'lg_surviving', name: 'Surviving League' }],
      }),
    };
  }
  return { ok: true, json: async () => ({ ok: true }) };
};

await c16Lc.sb.deleteManagerLeague('lg_to_delete');

eq(
  c16Lc.sb.inSeasonState.activeLeagueId,
  'lg_surviving',
  'activeLeagueId reconciled to surviving league after deletion',
);
eq(
  c16Lc.sb.inSeasonState.rosterData,
  null,
  'rosterData for deleted league cleared after membership reconciliation',
);
eq(
  c16Lc.sb.inSeasonState.powerRankings,
  { league_id: 'lg_surviving', teams: [{ team_name: 'Surviving Team' }] },
  'Deletion displays only the surviving league’s own last-good rankings',
);
eq(
  c16Lc.sb.inSeasonState.powerRankingsByLeague?.lg_to_delete,
  undefined,
  'Deleted league is pruned from powerRankingsByLeague so it cannot be resurrected',
);
eq(
  c16Lc.sb.inSeasonState.powerRankingsByLeague?.lg_surviving?.league_id,
  'lg_surviving',
  'Surviving league rankings retained in powerRankingsByLeague',
);

const cacheAfterDelete = JSON.parse(
  c16Lc.sb.localStorage.getItem('fantasy_drafter_in_season_latest_cache'),
);
eq(
  cacheAfterDelete.activeLeagueId,
  'lg_surviving',
  'localStorage cache persists reconciled activeLeagueId (lg_surviving)',
);
eq(
  cacheAfterDelete.powerRankingsByLeague?.lg_to_delete,
  undefined,
  'localStorage cache prunes deleted league rankings from powerRankingsByLeague',
);

// Reload test: fresh sandbox restores lg_surviving, NOT deleted ID
const c16ReloadLc = createLifecycleSandbox();
c16ReloadLc.sb.localStorage.setItem(
  'fantasy_drafter_in_season_latest_cache',
  JSON.stringify(cacheAfterDelete),
);
vm.runInContext(readFileSync('js/roster-manager-state.js', 'utf8'), c16ReloadLc.sb);
eq(
  c16ReloadLc.sb.inSeasonState.activeLeagueId,
  'lg_surviving',
  'Reload restores reconciled surviving league, never deleted ID',
);
eq(
  c16ReloadLc.sb.inSeasonState.powerRankingsByLeague?.lg_to_delete,
  undefined,
  'Reload cannot resurrect pruned rankings for deleted league',
);

// Deleting the ONLY remaining league reconciles activeLeagueId to null
c16Lc.sb.fetch = async (url) => {
  if (url.includes('/api/manager/leagues/delete')) {
    return { ok: true, json: async () => ({ ok: true }) };
  }
  if (url.includes('/api/manager/leagues')) {
    return { ok: true, json: async () => ({ ok: true, leagues: [] }) };
  }
  return { ok: true, json: async () => ({ ok: true }) };
};

await c16Lc.sb.deleteManagerLeague('lg_surviving');
eq(
  c16Lc.sb.inSeasonState.activeLeagueId,
  null,
  'Deleting the last league reconciles activeLeagueId to null',
);
const cacheEmpty = JSON.parse(
  c16Lc.sb.localStorage.getItem('fantasy_drafter_in_season_latest_cache'),
);
eq(
  cacheEmpty.activeLeagueId,
  null,
  'localStorage cache persists null activeLeagueId when all leagues deleted',
);

// Failed fetch preserves prior offline state
const c16OfflineLc = createLifecycleSandbox();
c16OfflineLc.sb.inSeasonState.activeLeagueId = 'offline_active';
c16OfflineLc.sb.inSeasonState.leagues = [{ id: 'offline_active', name: 'Offline League' }];
c16OfflineLc.sb.fetch = async () => {
  return { ok: false, status: 500, json: async () => ({ ok: false, error: 'Server error' }) };
};

await c16OfflineLc.sb.inSeasonManager.fetchLeagues();
eq(
  c16OfflineLc.sb.inSeasonState.activeLeagueId,
  'offline_active',
  'Failed fetchLeagues preserves prior offline activeLeagueId',
);
eq(
  c16OfflineLc.sb.inSeasonState.leagues.length,
  1,
  'Failed fetchLeagues preserves prior offline leagues list',
);

// ============================================================================
// R3: Setup matching identity (explicit manager/provider links over names)
// ============================================================================
const r3Lc = createLifecycleSandbox();
const r3Store = new Map();
r3Lc.sb.localStorage.getItem = (key) => r3Store.get(key) ?? null;
r3Lc.sb.localStorage.setItem = (key, value) => r3Store.set(key, String(value));

// League A: Friends (sleeper remote 111, local ID lg_A)
// League B: Friends (sleeper remote 222, local ID lg_B)
r3Lc.sb.inSeasonState.leagues = [
  {
    id: 'lg_A',
    platform: 'sleeper',
    name: 'Friends',
    season: '2026',
    remote_id: '111',
    settings: {
      platformLeagueId: '111',
      scoring_settings: { rec: 0.5 },
    },
  },
  {
    id: 'lg_B',
    platform: 'sleeper',
    name: 'Friends',
    season: '2026',
    remote_id: '222',
    settings: {
      platformLeagueId: '222',
      scoring_settings: { rec: 0.5 },
    },
  },
];

// Draft A: Explicitly linked to lg_A (remote 111)
const draftAState = {
  id: 'draft_A',
  settings: {
    platform: 'sleeper',
    platformLeagueId: '111',
    inSeasonLeagueId: 'lg_A',
    inSeasonConnected: true,
    leagueName: 'Friends',
    scoring: 'half',
    qbFormat: 'sf',
    teams: 12,
  },
  log: [],
  keepers: [],
};
r3Store.set('fantasy_drafter_league_draft_A', JSON.stringify(draftAState));
r3Lc.sb.getLeagueList = () => [{ id: 'draft_A', name: 'Friends' }];

let r3CreatedLeagueName = null;
r3Lc.sb.createNewLeague = (name) => {
  r3CreatedLeagueName = name;
  const newId = 'draft_B';
  const newDraft = {
    id: newId,
    settings: { leagueName: name, teams: 12, platform: 'manual' },
    log: [],
    keepers: [],
  };
  r3Lc.sb.state = newDraft;
  r3Store.set(`fantasy_drafter_league_${newId}`, JSON.stringify(newDraft));
  return { ok: true, id: newId };
};

// Opening setup for League B (remote 222):
// Must NEVER retarget or overwrite Draft A (linked to League A / remote 111)
r3Lc.sb.openLeagueSetupForManager('lg_B');

const draftAInStoreAfter = JSON.parse(r3Store.get('fantasy_drafter_league_draft_A'));
eq(
  draftAInStoreAfter.settings.inSeasonLeagueId,
  'lg_A',
  'Draft A in storage retains inSeasonLeagueId lg_A (not hijacked by lg_B)',
);
eq(
  draftAInStoreAfter.settings.platformLeagueId,
  '111',
  'Draft A in storage retains provider remote ID 111 (not overwritten with 222)',
);
eq(
  r3CreatedLeagueName,
  'Friends',
  'Separate draft workspace created for League B because Draft A had conflicting explicit manager/provider links',
);

// Scenario B: Explicit match preferred over earlier unlinked same-name draft candidate
const r3ExplicitLc = createLifecycleSandbox();
const r3ExplicitStore = new Map();
r3ExplicitLc.sb.localStorage.getItem = (key) => r3ExplicitStore.get(key) ?? null;
r3ExplicitLc.sb.localStorage.setItem = (key, value) => r3ExplicitStore.set(key, String(value));

const draftUnlinked = {
  id: 'draft_unlinked',
  settings: {
    platform: 'manual',
    leagueName: 'Friends',
    scoring: 'std',
  },
};
const draftExplicitB = {
  id: 'draft_explicit_b',
  settings: {
    platform: 'sleeper',
    platformLeagueId: '222',
    inSeasonLeagueId: 'lg_B',
    inSeasonConnected: true,
    leagueName: 'Friends',
    scoring: 'half',
  },
};
r3ExplicitStore.set('fantasy_drafter_league_draft_unlinked', JSON.stringify(draftUnlinked));
r3ExplicitStore.set('fantasy_drafter_league_draft_explicit_b', JSON.stringify(draftExplicitB));

r3ExplicitLc.sb.inSeasonState.leagues = [
  {
    id: 'lg_B',
    platform: 'sleeper',
    name: 'Friends',
    remote_id: '222',
    settings: { platformLeagueId: '222' },
  },
];
r3ExplicitLc.sb.getLeagueList = () => [
  { id: 'draft_unlinked', name: 'Friends' },
  { id: 'draft_explicit_b', name: 'Friends' },
];

let r3SwitchedId = null;
r3ExplicitLc.sb.switchLeague = (id) => {
  r3SwitchedId = id;
  r3ExplicitLc.sb.state = JSON.parse(r3ExplicitStore.get(`fantasy_drafter_league_${id}`));
};

r3ExplicitLc.sb.openLeagueSetupForManager('lg_B');
eq(
  r3SwitchedId,
  'draft_explicit_b',
  'Explicit match for lg_B is preferred over earlier unlinked same-name candidate',
);

// A genuinely unlinked manual workspace may be reused by name, but Save must
// register provider settings rather than importing its unrelated local draft.
r3ExplicitLc.sb.getLeagueList = () => [{ id: 'draft_unlinked', name: 'Friends' }];
r3ExplicitLc.sb.openLeagueSetupForManager('lg_B');
eq(r3SwitchedId, 'draft_unlinked', 'Unambiguous unlinked workspace can be reused');
eq(
  r3ExplicitLc.sb.state.settings.platform,
  'sleeper',
  'Linking replaces the manual platform default',
);
eq(r3ExplicitLc.sb.state.settings.scoring, 'std', 'Linking preserves local editable rules');
eq(
  r3ExplicitLc.sb.state.settings.inSeasonLeagueId,
  'lg_B',
  'Name-only linking targets the existing manager league',
);
eq(
  r3ExplicitLc.sb.state.settings.platformLeagueId,
  '222',
  'Name-only linking supplies the target remote identity',
);

// Scenario C: Remote-only matching establishes the manager association without changing local rules.
const r3RemoteLc = createLifecycleSandbox();
const r3RemoteStore = new Map();
r3RemoteLc.sb.localStorage.getItem = (key) => r3RemoteStore.get(key) ?? null;
r3RemoteLc.sb.localStorage.setItem = (key, value) => r3RemoteStore.set(key, String(value));

const remoteOnlyDraft = {
  id: 'draft_remote_only_xyz',
  settings: {
    platform: 'sleeper',
    platformLeagueId: 'rem_sleeper_888',
    inSeasonLeagueId: '',
    inSeasonConnected: false,
    leagueName: 'Remote Sleeper Workspace',
    scoring: 'std',
    qbFormat: '1qb',
    teams: 12,
  },
  log: [],
  keepers: [],
};
r3RemoteStore.set('fantasy_drafter_league_draft_remote_only_xyz', JSON.stringify(remoteOnlyDraft));
r3RemoteStore.set(
  'fantasy_drafter_leagues_manifest',
  JSON.stringify({
    activeLeagueId: 'draft_remote_only_xyz',
    leagues: [{ id: 'draft_remote_only_xyz', name: 'Remote Sleeper Workspace' }],
  }),
);

r3RemoteLc.sb.inSeasonState.leagues = [
  {
    id: 'lg_manager_target_888',
    platform: 'sleeper',
    name: 'Different Name Target League',
    season: '2026',
    remote_id: 'rem_sleeper_888',
    settings: {
      platformLeagueId: 'rem_sleeper_888',
      scoring: 'half',
    },
  },
];
r3RemoteLc.sb.getLeagueList = () => [
  { id: 'draft_remote_only_xyz', name: 'Remote Sleeper Workspace' },
];
r3RemoteLc.sb.getActiveLeagueId = () => 'draft_remote_only_xyz';
r3RemoteLc.sb.switchLeague = (id) => {
  if (id === 'draft_remote_only_xyz') {
    r3RemoteLc.sb.state = JSON.parse(
      r3RemoteStore.get('fantasy_drafter_league_draft_remote_only_xyz'),
    );
  }
};

r3RemoteLc.sb.openLeagueSetupForManager('lg_manager_target_888');

eq(
  r3RemoteLc.sb.state.settings.inSeasonLeagueId,
  'lg_manager_target_888',
  'Remote-only match associates target in-season manager league ID in memory',
);
eq(
  r3RemoteLc.sb.state.settings.scoring,
  'std',
  'Remote-only matched workspace retains local editable std scoring',
);

eq(
  r3RemoteLc.sb.state.settings.platform,
  'sleeper',
  'Remote-only linking preserves the provider platform',
);
eq(
  r3RemoteLc.sb.state.settings.platformLeagueId,
  'rem_sleeper_888',
  'Remote-only linking preserves the explicit remote identity',
);

// ============================================================================
// R4: Provider rules on setup creation (Sleeper & ESPN native schemas)
// ============================================================================
const r4Lc = createLifecycleSandbox();
const r4Store = new Map();
r4Lc.sb.localStorage.getItem = (key) => r4Store.get(key) ?? null;
r4Lc.sb.localStorage.setItem = (key, value) => r4Store.set(key, String(value));

// Native Sleeper Dynasty 1QB Standard Schema:
// Neutral name 'Metro Football' ensures dynasty inference comes strictly from type: 2
const nativeSleeperLeague = {
  id: 'lg_sleeper_dyn_1qb',
  platform: 'sleeper',
  name: 'Metro Football',
  season: '2026',
  remote_id: 'sleeper_rem_123',
  settings: {
    total_rosters: 10,
    type: 2,
    roster_positions: ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'BN', 'BN', 'BN'],
    scoring_settings: {
      rec: 0,
    },
    platformLeagueId: 'sleeper_rem_123',
  },
};
r4Lc.sb.inSeasonState.leagues = [nativeSleeperLeague];
r4Lc.sb.getLeagueList = () => [];

let r4CreatedId = null;
r4Lc.sb.createNewLeague = (name) => {
  r4CreatedId = 'draft_dyn_fresh';
  const newDraft = {
    id: r4CreatedId,
    settings: {
      leagueName: name,
      teams: 12,
      scoring: 'half',
      qbFormat: 'sf',
      leagueType: 'redraft',
      rosterSlots: { qb: 1, rb: 2, wr: 2, te: 1, flex: 3, superflex: 1, bench: 15 },
    },
    log: [],
    keepers: [],
  };
  r4Lc.sb.state = newDraft;
  return { ok: true, id: r4CreatedId };
};

r4Lc.sb.openLeagueSetupForManager('lg_sleeper_dyn_1qb');
eq(r4Lc.sb.state.settings.leagueType, 'dynasty', 'Native Sleeper type 2 maps to dynasty');
eq(r4Lc.sb.state.settings.scoring, 'std', 'Native Sleeper rec:0 maps to standard scoring');
eq(r4Lc.sb.state.settings.qbFormat, '1qb', 'Native Sleeper without superflex slot maps to 1QB');
eq(
  r4Lc.sb.state.settings.rosterSlots?.superflex,
  0,
  'Native Sleeper superflex slot is explicitly 0 (not default 1)',
);
eq(r4Lc.sb.state.settings.rosterSlots?.qb, 1, 'Native Sleeper QB slot count is 1');
eq(r4Lc.sb.state.settings.rosterSlots?.rb, 2, 'Native Sleeper RB slot count is 2');
eq(r4Lc.sb.state.settings.rosterSlots?.wr, 2, 'Native Sleeper WR slot count is 2');
eq(r4Lc.sb.state.settings.rosterSlots?.te, 1, 'Native Sleeper TE slot count is 1');
eq(r4Lc.sb.state.settings.rosterSlots?.flex, 1, 'Native Sleeper FLEX slot count is 1');
eq(r4Lc.sb.state.settings.rosterSlots?.bench, 3, 'Native Sleeper bench slot count is 3');
eq(r4Lc.sb.state.settings.teams, 10, 'Native Sleeper total_rosters maps to teams 10');

// Sleeper setup prefill ignores small roster slots (1..32) across candidate fields
// while preserving numeric usernames outside 1..32 (e.g., '0', '99', Sleeper user_id).
const prefillSleeperUser = (settingsOverride, myTeamId = '') => {
  const lc = createLifecycleSandbox();
  lc.sb.inSeasonState.leagues = [
    {
      id: 'lg_sl_prefill',
      platform: 'sleeper',
      name: 'Sleeper Slot Check',
      season: '2026',
      remote_id: 'sl_rem_999',
      my_team_id: myTeamId,
      settings: { platformLeagueId: 'sl_rem_999', ...settingsOverride },
    },
  ];
  lc.sb.getLeagueList = () => [];
  lc.sb.createNewLeague = (name) => {
    lc.sb.state = { settings: { leagueName: name, platformUserId: '' } };
    return { ok: true, id: 'draft_sl_prefill' };
  };
  lc.sb.openLeagueSetupForManager('lg_sl_prefill');
  return lc.sb.state.settings.platformUserId;
};
eq(
  prefillSleeperUser({
    platformUserId: '2',
    platform_user_id: '32',
    sleeperUsername: '16',
    username: 'real_sleeper_user',
  }),
  'real_sleeper_user',
  'Sleeper setup prefill skips small roster slots (1-32) and selects real fallback username',
);
eq(
  prefillSleeperUser({ platformUserId: '1', username: '32' }, '5'),
  '',
  'Sleeper setup prefill returns empty string when all candidates are small roster slots',
);
eq(
  prefillSleeperUser({ platformUserId: '99' }),
  '99',
  'Sleeper setup prefill preserves numeric username above 32',
);
eq(
  prefillSleeperUser({ platformUserId: '0' }),
  '0',
  'Sleeper setup prefill preserves numeric username 0 outside 1-32 range',
);
eq(
  prefillSleeperUser({ username: '123456789' }),
  '123456789',
  'Sleeper setup prefill preserves numeric Sleeper user_id strings',
);

// Native ESPN Schema: lineupSlotCounts and scoringItems statId 53 = 0.0
const r4EspnLc = createLifecycleSandbox();
r4EspnLc.sb.inSeasonState.leagues = [
  {
    id: 'lg_espn_native_1',
    platform: 'espn',
    name: 'ESPN Standard League',
    season: '2026',
    remote_id: 'espn_rem_456',
    settings: {
      total_teams: 12,
      roster_settings: {
        lineupSlotCounts: {
          0: 1,
          2: 2,
          4: 2,
          6: 1,
          23: 2,
          7: 0,
          16: 1,
          17: 1,
          20: 7,
        },
      },
      scoring_settings: {
        scoringItems: [{ statId: 53, points: 0.0 }],
      },
      platformLeagueId: 'espn_rem_456',
    },
  },
];
r4EspnLc.sb.getLeagueList = () => [];
r4EspnLc.sb.createNewLeague = (name) => {
  r4EspnLc.sb.state = {
    settings: {
      leagueName: name,
      teams: 10,
      scoring: 'half',
      qbFormat: 'sf',
      rosterSlots: { qb: 1, rb: 2, wr: 2, te: 1, flex: 3, superflex: 1, bench: 15 },
    },
  };
  return { ok: true, id: 'draft_espn_fresh' };
};

r4EspnLc.sb.openLeagueSetupForManager('lg_espn_native_1');
eq(
  r4EspnLc.sb.state.settings.scoring,
  'std',
  'Native ESPN statId 53 points 0.0 maps to standard scoring',
);
eq(
  r4EspnLc.sb.state.settings.qbFormat,
  '1qb',
  'Native ESPN lineupSlotCounts slot 7 count 0 maps to 1QB',
);
eq(
  r4EspnLc.sb.state.settings.rosterSlots?.superflex,
  0,
  'Native ESPN superflex count is explicitly 0',
);
eq(r4EspnLc.sb.state.settings.rosterSlots?.flex, 2, 'Native ESPN slot 23 maps to flex count 2');
eq(r4EspnLc.sb.state.settings.rosterSlots?.dst, 1, 'Native ESPN slot 16 maps to dst count 1');
eq(r4EspnLc.sb.state.settings.rosterSlots?.k, 1, 'Native ESPN slot 17 maps to k count 1');
eq(r4EspnLc.sb.state.settings.rosterSlots?.bench, 7, 'Native ESPN slot 20 maps to bench count 7');
eq(r4EspnLc.sb.state.settings.teams, 12, 'Native ESPN total_teams maps to teams 12');

// ============================================================================
// R5: Existing workspace authority (opening/cancelling setup does NOT overwrite local settings)
// ============================================================================
const r5Lc = createLifecycleSandbox();
const r5Store = new Map();
r5Lc.sb.localStorage.getItem = (key) => r5Store.get(key) ?? null;
r5Lc.sb.localStorage.setItem = (key, value) => r5Store.set(key, String(value));

const existingLinkedDraft = {
  id: 'draft_linked_std',
  settings: {
    platform: 'manual',
    leagueName: 'Existing League',
    scoring: 'std',
    qbFormat: '1qb',
    leagueType: 'dynasty',
    teams: 12,
    rosterSlots: { qb: 1, rb: 2, wr: 2, te: 1, flex: 2, superflex: 0, bench: 10 },
    inSeasonLeagueId: 'lg_mgr_half',
    inSeasonConnected: true,
  },
  log: [],
  keepers: [],
};
r5Store.set('fantasy_drafter_league_draft_linked_std', JSON.stringify(existingLinkedDraft));

r5Lc.sb.getLeagueList = () => [{ id: 'draft_linked_std', name: 'Existing League' }];
r5Lc.sb.switchLeague = (id) => {
  if (id === 'draft_linked_std') {
    r5Lc.sb.state = JSON.parse(r5Store.get('fantasy_drafter_league_draft_linked_std'));
  }
};
r5Lc.sb.inSeasonState.leagues = [
  {
    id: 'lg_mgr_half',
    platform: 'manual',
    name: 'Existing League',
    season: '2026',
    team_count: 12,
    settings: {
      scoring: 'half',
      qbFormat: 'sf',
      teams: 12,
      rosterSlots: { qb: 1, rb: 2, wr: 2, te: 1, flex: 2, superflex: 1, bench: 10 },
    },
  },
];

let r5SetupModalOpened = false;
r5Lc.sb.openLeagueSetup = () => {
  r5SetupModalOpened = true;
};

r5Lc.sb.openLeagueSetupForManager('lg_mgr_half');
assert(r5SetupModalOpened, 'Setup modal opened for existing linked league');
eq(
  r5Lc.sb.state.settings.scoring,
  'std',
  'Existing linked draft retains local std scoring on setup open (not reverted to manager half)',
);
eq(
  r5Lc.sb.state.settings.qbFormat,
  '1qb',
  'Existing linked draft retains local 1qb format on setup open (not reverted to manager sf)',
);
eq(
  r5Lc.sb.state.settings.rosterSlots?.superflex,
  0,
  'Existing linked draft retains local superflex 0 on setup open',
);

const storeJsonAfterOpen = JSON.parse(r5Store.get('fantasy_drafter_league_draft_linked_std'));
eq(
  storeJsonAfterOpen.settings.scoring,
  'std',
  'Storage retains std scoring after opening setup (Cancel cannot revert storage to half)',
);

// ============================================================================
// R9: Legacy active-ID repair on Team and Rankings entry
// ============================================================================
function setupSandboxWithAutoStyles() {
  const lc = createLifecycleSandbox();
  lc.sb.document.head.appendChild = function (el) {
    lc.headElements.push(el);
    el.parentNode = this;
    if (el.tagName === 'LINK') {
      lc.heldLinks.push(el);
      if (el.dataset) el.dataset.loaded = 'true';
      for (const fn of el.listeners?.load || []) fn();
    }
    return el;
  };
  return lc;
}

// Scenario 1: Team entry with active deleted-A + nonempty B list
const r9TeamLc = setupSandboxWithAutoStyles();
const r9TeamStore = new Map();
r9TeamLc.sb.localStorage.getItem = (key) => r9TeamStore.get(key) ?? null;
r9TeamLc.sb.localStorage.setItem = (key, value) => r9TeamStore.set(key, String(value));

const r9CachedState = {
  activeLeagueId: 'deleted-A',
  leagues: [{ id: 'lg_B', name: 'Surviving League B' }],
  rosterData: { league_id: 'deleted-A', team_id: '1', starters: [{ name: 'Foreign Player' }] },
  powerRankings: { league_id: 'deleted-A', teams: [{ team_name: 'Foreign Team' }] },
};
r9TeamStore.set('fantasy_drafter_in_season_latest_cache', JSON.stringify(r9CachedState));

vm.runInContext(readFileSync('js/roster-manager-state.js', 'utf8'), r9TeamLc.sb);
eq(
  r9TeamLc.sb.inSeasonState.activeLeagueId,
  'deleted-A',
  'Actual initialization loads cached deleted-A',
);
eq(r9TeamLc.sb.inSeasonState.leagues.length, 1, 'Actual initialization loads 1 surviving league');

const r9DispatchedUrls = [];
r9TeamLc.sb.fetch = async (url) => {
  r9DispatchedUrls.push(url);
  if (url.includes('/api/manager/leagues')) {
    return {
      ok: true,
      json: async () => ({
        ok: true,
        leagues: [{ id: 'lg_B', name: 'Surviving League B' }],
      }),
    };
  }
  if (url.includes('/api/manager/roster?')) {
    return {
      ok: true,
      json: async () => ({
        ok: true,
        data: { league_id: 'lg_B', team_id: '1', starters: [{ name: 'Surviving Player' }] },
      }),
    };
  }
  return { ok: true, json: async () => ({ ok: true }) };
};

await r9TeamLc.sb.inSeasonManager.setView('team');
assert(
  r9DispatchedUrls[0]?.includes('/api/manager/leagues'),
  'Metadata /api/manager/leagues precedes data fetch on Team entry',
);
assert(
  r9DispatchedUrls[1]?.includes('league_id=lg_B'),
  'Roster data is requested for surviving league lg_B',
);
assert(
  !r9DispatchedUrls.some((u) => u.includes('league_id=deleted-A')),
  'No request is ever made for deleted-A',
);
eq(
  r9TeamLc.sb.inSeasonState.activeLeagueId,
  'lg_B',
  'activeLeagueId reconciled to surviving league lg_B',
);
const r9CacheAfterTeam = JSON.parse(r9TeamStore.get('fantasy_drafter_in_season_latest_cache'));
eq(r9CacheAfterTeam.activeLeagueId, 'lg_B', 'localStorage cache persists survivor lg_B');
eq(
  r9TeamLc.sb.inSeasonState.rosterData?.league_id,
  'lg_B',
  'Foreign cached roster cannot render under survivor; rosterData belongs to lg_B',
);

// Scenario 2: Rankings entry with active deleted-A + nonempty B list
const r9RankingsLc = setupSandboxWithAutoStyles();
const r9RankingsStore = new Map();
r9RankingsLc.sb.localStorage.getItem = (key) => r9RankingsStore.get(key) ?? null;
r9RankingsLc.sb.localStorage.setItem = (key, value) => r9RankingsStore.set(key, String(value));
r9RankingsStore.set('fantasy_drafter_in_season_latest_cache', JSON.stringify(r9CachedState));

vm.runInContext(readFileSync('js/roster-manager-state.js', 'utf8'), r9RankingsLc.sb);

const r9RankingsDispatchedUrls = [];
r9RankingsLc.sb.fetch = async (url) => {
  r9RankingsDispatchedUrls.push(url);
  if (url.includes('/api/manager/leagues')) {
    return {
      ok: true,
      json: async () => ({
        ok: true,
        leagues: [{ id: 'lg_B', name: 'Surviving League B' }],
      }),
    };
  }
  if (url.includes('/api/manager/power-rankings?')) {
    return {
      ok: true,
      json: async () => ({
        ok: true,
        rankings: { league_id: 'lg_B', teams: [{ team_name: 'Surviving Team' }] },
      }),
    };
  }
  return { ok: true, json: async () => ({ ok: true }) };
};

await r9RankingsLc.sb.inSeasonManager.setView('rankings');
assert(
  r9RankingsDispatchedUrls[0]?.includes('/api/manager/leagues'),
  'Metadata precedes Rankings data fetch',
);
assert(
  r9RankingsDispatchedUrls[1]?.includes('league_id=lg_B'),
  'Power rankings requested for survivor lg_B',
);
assert(
  !r9RankingsDispatchedUrls.some((u) => u.includes('league_id=deleted-A')),
  'No request is ever made for deleted-A on Rankings entry',
);
eq(
  r9RankingsLc.sb.inSeasonState.activeLeagueId,
  'lg_B',
  'activeLeagueId reconciled to lg_B for rankings',
);

// Scenario 3: Held bootstrap abandoned navigation
const r9AbandonLc = setupSandboxWithAutoStyles();
r9AbandonLc.sb.localStorage.setItem(
  'fantasy_drafter_in_season_latest_cache',
  JSON.stringify(r9CachedState),
);
vm.runInContext(readFileSync('js/roster-manager-state.js', 'utf8'), r9AbandonLc.sb);

let r9NotifyLeagues;
const r9LeaguesDeferred = new Promise((resolve) => {
  r9NotifyLeagues = resolve;
});
let r9ResolveLeagues;
const r9LeaguesResponse = new Promise((resolve) => {
  r9ResolveLeagues = resolve;
});
let r9AbandonRosterCalled = false;

r9AbandonLc.sb.fetch = async (url) => {
  if (url.includes('/api/manager/leagues')) {
    r9NotifyLeagues();
    return r9LeaguesResponse;
  }
  if (url.includes('/api/manager/roster?')) {
    r9AbandonRosterCalled = true;
    return { ok: true, json: async () => ({ ok: true, data: {} }) };
  }
  return { ok: true, json: async () => ({ ok: true }) };
};

const r9TeamNavPromise = r9AbandonLc.sb.inSeasonManager.setView('team');
await r9LeaguesDeferred;
await r9AbandonLc.sb.inSeasonManager.setView('draft');
eq(r9AbandonLc.sb.inSeasonState.currentView, 'draft', 'User switched to draft view');

r9ResolveLeagues({
  ok: true,
  json: async () => ({
    ok: true,
    leagues: [{ id: 'lg_B', name: 'Surviving League B' }],
  }),
});
await r9TeamNavPromise;

eq(
  r9AbandonRosterCalled,
  false,
  'Abandoned navigation during held bootstrap suppresses irrelevant data requests',
);

// Scenario 4: Offline failure preserves last-good state without relabeling or falsely persisting
const r9OfflineLc = setupSandboxWithAutoStyles();
const r9OfflineStore = new Map();
r9OfflineLc.sb.localStorage.getItem = (key) => r9OfflineStore.get(key) ?? null;
r9OfflineLc.sb.localStorage.setItem = (key, value) => r9OfflineStore.set(key, String(value));
r9OfflineStore.set('fantasy_drafter_in_season_latest_cache', JSON.stringify(r9CachedState));

vm.runInContext(readFileSync('js/roster-manager-state.js', 'utf8'), r9OfflineLc.sb);
r9OfflineLc.sb.fetch = async () => {
  throw new Error('Failed to fetch: Network unreachable');
};

let r9OfflineRosterCalled = false;
r9OfflineLc.sb.inSeasonManager.fetchTeamView = async () => {
  r9OfflineRosterCalled = true;
};

await r9OfflineLc.sb.inSeasonManager.setView('team');
eq(
  r9OfflineLc.sb.inSeasonState.activeLeagueId,
  'deleted-A',
  'Offline failure preserves last-good activeLeagueId without relabeling',
);
const r9OfflineCache = JSON.parse(r9OfflineStore.get('fantasy_drafter_in_season_latest_cache'));
eq(
  r9OfflineCache.activeLeagueId,
  'deleted-A',
  'Offline failure does not falsely persist a new identity to localStorage',
);
eq(
  r9OfflineRosterCalled,
  false,
  'Offline failure does not attempt data fetch with invalid activeLeagueId',
);

// --- Connected Leagues: Live-provider draft row protection & Refresh All Leagues ---
const bulkLc = setupSandboxWithAutoStyles();
const bulkStore = new Map();
bulkLc.sb.localStorage.getItem = (k) => bulkStore.get(k) ?? null;
bulkLc.sb.localStorage.setItem = (k, v) => bulkStore.set(k, String(v));
bulkStore.set(
  'fantasy_drafter_leagues_manifest',
  JSON.stringify({
    activeLeagueId: 'lg_sl_1',
    leagues: [
      { id: 'lg_sl_1', name: 'Sleeper Dynasty' },
      { id: 'lg_espn_1', name: 'Office ESPN' },
      { id: 'lg_man_1', name: 'Manual Board' },
    ],
  }),
);
bulkStore.set(
  'fantasy_drafter_league_lg_sl_1',
  JSON.stringify({
    settings: { platform: 'sleeper', platformLeagueId: '111', platformUserId: 'UserA', slot: 2 },
    log: [],
  }),
);
bulkStore.set(
  'fantasy_drafter_league_lg_espn_1',
  JSON.stringify({
    settings: { platform: 'espn', platformLeagueId: '222', slot: 3 },
    log: [],
  }),
);
bulkStore.set(
  'fantasy_drafter_league_lg_man_1',
  JSON.stringify({
    settings: { platform: 'manual', slot: 1 },
    log: [{ overall: 1, playerId: 10 }],
  }),
);

vm.runInContext(readFileSync('js/roster-manager-state.js', 'utf8'), bulkLc.sb);
vm.runInContext(readFileSync('js/roster-manager-ui.js', 'utf8'), bulkLc.sb);

const bulkManagerView = bulkLc.sb.document.getElementById('manager_views_container');
bulkLc.sb.inSeasonState.isServerOnline = true;
bulkLc.sb.inSeasonState.currentView = 'leagues';
bulkLc.sb.inSeasonState.leagues = [
  { id: 'lg_sl_1', name: 'Sleeper Dynasty', platform: 'sleeper', season: '2026', team_count: 12 },
  { id: 'lg_espn_1', name: 'Office ESPN', platform: 'espn', season: '2026', team_count: 10 },
  { id: 'lg_man_1', name: 'Manual Board', platform: 'manual', season: '2026', team_count: 12 },
];
bulkLc.sb.renderManagerView();
const leaguesDashHtml = bulkManagerView.innerHTML;

assert(
  leaguesDashHtml.includes('syncAllManagerLeagues') &&
    leaguesDashHtml.includes('Refresh All Leagues'),
  'Connected Leagues Dashboard renders Refresh All Leagues button',
);
assert(
  leaguesDashHtml.includes("syncManagerLeague('lg_sl_1', this)") &&
    leaguesDashHtml.includes('Sync Sleeper'),
  'Draft window row for connected Sleeper league routes to live Sleeper sync instead of draft overwrite',
);
assert(
  leaguesDashHtml.includes("syncManagerLeague('lg_espn_1', this)") &&
    leaguesDashHtml.includes('Sync ESPN'),
  'Draft window row for connected ESPN league routes to live ESPN sync instead of draft overwrite',
);
assert(
  leaguesDashHtml.includes("syncDraftBoardRoster('lg_man_1', this)"),
  'Draft window row for manual league retains manual draft board re-sync',
);

const syncRequests = [];
bulkLc.sb.alert = () => {};
bulkLc.sb.fetch = async (url, opts) => {
  const body = opts?.body ? JSON.parse(opts.body) : null;
  if (url === '/api/manager/sync') {
    syncRequests.push(body);
    if (body?.action === 'sync_all') {
      return {
        ok: true,
        json: async () => ({
          ok: true,
          total: 3,
          synced: 3,
          failed: 0,
          league_statuses: [],
        }),
      };
    }
    return { ok: true, json: async () => ({ ok: true, teams_synced: 12 }) };
  }
  return { ok: true, json: async () => ({ ok: true, leagues: bulkLc.sb.inSeasonState.leagues }) };
};

// Even direct syncDraftBoardRoster on a Sleeper league must delegate to live platform sync
await bulkLc.sb.syncDraftBoardRoster('lg_sl_1');
eq(syncRequests.length, 1, 'syncDraftBoardRoster on Sleeper league sends one sync request');
eq(
  syncRequests[0],
  { league_id: 'lg_sl_1' },
  'syncDraftBoardRoster on Sleeper league never sends platform: manual or draft_state',
);

// syncAllLeagues sends action: sync_all with manual_drafts containing ONLY manual leagues
syncRequests.length = 0;
const bulkRes = await bulkLc.sb.inSeasonManager.syncAllLeagues();
eq(bulkRes.ok, true, 'syncAllLeagues completes successfully');
eq(syncRequests.length, 1, 'syncAllLeagues posts one bulk sync request');
eq(syncRequests[0].action, 'sync_all', 'syncAllLeagues uses action: sync_all');
eq(
  Object.keys(syncRequests[0].manual_drafts),
  ['lg_man_1'],
  'syncAllLeagues sends manual_drafts only for manual leagues, never Sleeper or ESPN',
);

// --- Waivers Hide IR / OUT toggle & persistence ---
const hideUnavailLc = setupSandboxWithAutoStyles();
const hideUnavailStore = new Map();
hideUnavailLc.sb.localStorage.getItem = (k) => hideUnavailStore.get(k) ?? null;
hideUnavailLc.sb.localStorage.setItem = (k, v) => hideUnavailStore.set(k, String(v));
vm.runInContext(readFileSync('js/roster-manager-state.js', 'utf8'), hideUnavailLc.sb);
vm.runInContext(readFileSync('js/roster-manager-ui.js', 'utf8'), hideUnavailLc.sb);

const hideUnavailWaivers = [
  { name: 'Healthy Starter', pos: 'WR', team: 'BUF', score: 82, rank: 10 },
  {
    name: 'Questionable Flex',
    pos: 'RB',
    team: 'KC',
    score: 76,
    rank: 18,
    injury: 'Questionable',
  },
  {
    name: 'IR Stash',
    pos: 'WR',
    team: 'SF',
    score: 50,
    rank: 35,
    player: { injury: 'IR' },
  },
  {
    name: 'Out Runner',
    pos: 'RB',
    team: 'DET',
    score: 48,
    rank: 40,
    injury: 'OUT',
  },
  {
    name: 'PUP Wideout',
    pos: 'WR',
    team: 'MIN',
    score: 40,
    rank: 52,
    injury_adjustment: { status: 'PUP', estimatedWeeks: 4, redraftPenalty: 0.2 },
  },
  {
    name: 'Suspended TE',
    pos: 'TE',
    team: 'LV',
    score: 38,
    rank: 60,
    injury: 'SUSPENDED',
  },
];

const hideUnavailRequests = [];
hideUnavailLc.sb.fetch = async (url) => {
  if (url.includes('/api/manager/waivers')) {
    hideUnavailRequests.push(url);
    return {
      ok: true,
      json: async () => ({
        ok: true,
        waivers: hideUnavailWaivers,
      }),
    };
  }
  return { ok: true, json: async () => ({ ok: true }) };
};

hideUnavailLc.sb.inSeasonState.currentView = 'waivers';
hideUnavailLc.sb.inSeasonState.waivers = hideUnavailWaivers;
hideUnavailLc.sb.renderManagerView();

const hideUnavailView = hideUnavailLc.sb.document.getElementById('manager_views_container');
assert(
  hideUnavailView.innerHTML.includes('Hide IR / OUT') &&
    hideUnavailView.innerHTML.includes('onWaiverHideUnavailableToggle()'),
  'Waivers & Market renders Hide IR / OUT toggle button',
);
assert(
  hideUnavailView.innerHTML.includes('IR Stash') &&
    hideUnavailView.innerHTML.includes('Out Runner') &&
    hideUnavailView.innerHTML.includes('PUP Wideout') &&
    hideUnavailView.innerHTML.includes('Suspended TE'),
  'All unavailable rows render when Hide IR / OUT is off',
);

await hideUnavailLc.sb.onWaiverHideUnavailableToggle();
eq(
  hideUnavailLc.sb.inSeasonState.waiverFilters.hideUnavailable,
  true,
  'onWaiverHideUnavailableToggle enables hideUnavailable filter state',
);
assert(
  hideUnavailRequests[0]?.includes('hide_unavailable=true'),
  'onWaiverHideUnavailableToggle sends hide_unavailable=true to /api/manager/waivers',
);
assert(
  hideUnavailView.innerHTML.includes('Healthy Starter') &&
    hideUnavailView.innerHTML.includes('Questionable Flex'),
  'Hide IR / OUT keeps healthy and QUESTIONABLE players visible',
);
assert(
  !hideUnavailView.innerHTML.includes('IR Stash') &&
    !hideUnavailView.innerHTML.includes('Out Runner') &&
    !hideUnavailView.innerHTML.includes('PUP Wideout') &&
    !hideUnavailView.innerHTML.includes('Suspended TE'),
  'Hide IR / OUT filters out IR, OUT, PUP, and SUSPENDED players',
);

// Verify persisted cache restores hideUnavailable on reload
const hideUnavailReloadLc = setupSandboxWithAutoStyles();
hideUnavailReloadLc.sb.localStorage.getItem = (k) => hideUnavailStore.get(k) ?? null;
hideUnavailReloadLc.sb.localStorage.setItem = (k, v) => hideUnavailStore.set(k, String(v));
vm.runInContext(readFileSync('js/roster-manager-state.js', 'utf8'), hideUnavailReloadLc.sb);
eq(
  hideUnavailReloadLc.sb.inSeasonState.waiverFilters.hideUnavailable,
  true,
  'loadLocalCache restores waiverFilters.hideUnavailable from localStorage',
);

const success = finishSuite('Draft League Setup & In-Season Manager Connection');
if (!success) {
  process.exit(1);
}
