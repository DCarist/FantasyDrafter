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
    getElementById: (id) => (id === 'manager_views_container' ? managerView : null),
    querySelectorAll: () => [],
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

const success = finishSuite('Draft League Setup & In-Season Manager Connection');
if (!success) {
  process.exit(1);
}
