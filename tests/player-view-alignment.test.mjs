// Player pool alignment, rank display, market edge, and persisted filters.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { assert, eq, finishSuite, printSuiteHeader, resetFailures } from './test-helper.mjs';

const require = createRequire(import.meta.url);
const L = require('../draft-logic.js');
resetFailures();
printSuiteHeader('Player Pool Table Alignment & Filter Persistence');

// The actual header and rendered rows must agree, including the empty state.
const page = readFileSync('draft-board.html', 'utf8');
const header = page.match(/<thead>\s*<tr>([\s\S]*?)<\/tr>\s*<\/thead>/)?.[1];
assert(header, 'Player pool presents a table header');
const headerLabels = [...header.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g)].map((m) => m[1].trim());
eq(
  headerLabels,
  ['#', 'Player', 'Pos', 'Tier', 'Team', 'Bye', 'Dyn SF', 'Redraft', 'Edge', 'Score', ''],
  'Columns identify player details, ranks, edge, score and action in display order',
);

const elements = new Map();
function element(id) {
  if (!elements.has(id))
    elements.set(id, {
      value: '',
      checked: false,
      textContent: '',
      innerHTML: '',
      style: {},
      listeners: new Map(),
      addEventListener(event, fn) {
        this.listeners.set(event, fn);
      },
    });
  return elements.get(id);
}
const sandbox = {
  document: { readyState: 'loading', getElementById: element, addEventListener: () => {} },
  state: {
    settings: {
      leagueType: 'dynasty',
      qbFormat: 'sf',
      scoring: 'half',
      blend: 60,
      teams: 12,
      slot: 1,
      mode: 'snake',
      teamNames: ['Mine', ...Array.from({ length: 11 }, (_, i) => `Team ${i + 2}`)],
    },
    log: [{ overall: 1, playerId: 3 }],
    keepers: [],
    watchlist: [],
    tradedPicks: {},
  },
  getDynastyRank: (p) => p.activeDyn,
  getRedraftRank: (p) => p.activeRed,
  getProspectRank: () => null,
  computeFormatScore: (p) => p.score,
  normalizeInjuryStatus: L.normalizeInjuryStatus,
  getInjuryAdjustment: L.getInjuryAdjustment,
  STATUS_CODE_MAP: L.STATUS_CODE_MAP,
  STATUS_ALIASES: L.STATUS_ALIASES,
  CANONICAL_STATUSES: L.CANONICAL_STATUSES,
  UNAVAILABLE_STATUSES: L.UNAVAILABLE_STATUSES,
  ui: {
    search: '',
    posFilter: 'ALL',
    sort: 'score',
    tierFilter: null,
    hideTaken: false,
    hideOutIR: false,
  },
  takenMap: () => new Map([[3, 'other']]),
  normalizeName: (name) => String(name).toLowerCase(),
  resolveDstCanonical: () => null,
  isWatched: () => false,
  currentPick: () => 1,
  teamForOverall: () => ({ isMe: true, name: 'Mine' }),
  fmtPick: () => '1.01',
  getMyRosterPlayers: () => [],
  undo: () => {},
  resetDraft: () => {},
  openUnlistedPickModal: () => {},
  openLeagueSetup: () => {},
  byId: () => null,
  getByeClashStatus: () => ({ type: null }),
  getTeamName: () => 'Mine',
  save: () => {
    sandbox.saved = JSON.stringify(sandbox.state.settings);
  },
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
const players = [
  {
    id: 1,
    name: 'Market Steal',
    pos: 'QB',
    team: 'HOU',
    bye: 14,
    posTier: 1,
    overallTier: 1,
    activeDyn: 4,
    activeRed: 42,
    espn_ppr: 65,
    espn_std: 60,
    score: 90,
  },
  {
    id: 2,
    name: 'Overdraft Risk',
    pos: 'RB',
    team: 'NYJ',
    bye: 12,
    posTier: 2,
    overallTier: 2,
    activeDyn: 8,
    activeRed: 86,
    espn_ppr: 4,
    espn_std: 70,
    score: 80,
    injury: { code: 'IR', status: 'Injured' },
  },
  {
    id: 3,
    name: 'Market Neutral',
    pos: 'WR',
    team: 'MIN',
    bye: 6,
    posTier: 2,
    overallTier: 2,
    activeDyn: 50,
    activeRed: 50,
    espn_ppr: 50,
    espn_std: 50,
    score: 70,
  },
];
sandbox.PLAYERS = players;
vm.createContext(sandbox);
vm.runInContext(readFileSync('js/draft-ui.js', 'utf8'), sandbox);

function renderedRows() {
  return [...element('pool').innerHTML.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)].map((row) =>
    [...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map((cell) => cell[1]),
  );
}
function rowFor(name) {
  return renderedRows().find((cells) => cells[1]?.includes(name));
}

sandbox.renderPool();
for (const row of renderedRows())
  eq(row.length, headerLabels.length, 'Rendered player row aligns with table headers');
const dynasty = rowFor('Market Steal');
assert(
  dynasty?.[1].includes('Market Steal') &&
    dynasty[2].includes('QB') &&
    dynasty[4].includes('HOU') &&
    dynasty[5].includes('14'),
  'Player metadata is in its labeled columns',
);
eq(element('th_rank1').textContent, 'Dyn SF', 'Dynasty superflex presents dynasty rank first');
eq(
  element('th_rank2').textContent,
  'Red (SF Half)',
  'Dynasty superflex presents redraft rank second',
);
eq(dynasty[6], '4', 'Dynasty rank is displayed in first rank column');
eq(dynasty[7], '42', 'Redraft rank is displayed in second rank column');
assert(
  dynasty[8].includes('+61') && dynasty[8].includes('Market Steal'),
  'Positive market edge compares ESPN to dynasty consensus and explains opportunity',
);
assert(
  rowFor('Overdraft Risk')?.[8].includes('Overdraft Risk'),
  'Negative edge warns about overdraft risk',
);
assert(
  rowFor('Market Neutral')?.[8].includes('Market Neutral'),
  'Matching rankings explain neutral market edge',
);

sandbox.state.settings = {
  ...sandbox.state.settings,
  leagueType: 'redraft',
  qbFormat: '1qb',
  scoring: 'std',
};
sandbox.renderPool();
eq(element('th_rank1').textContent, 'Red (STD)', 'Redraft standard league labels consensus rank');
eq(element('th_rank2').textContent, 'ESPN (STD)', 'Redraft standard league labels ESPN rank');
eq(rowFor('Market Steal')[6], '42', 'Redraft consensus rank is first');
eq(rowFor('Market Steal')[7], '60', 'Standard scoring uses ESPN standard rank');
assert(
  rowFor('Market Steal')[8].includes('+18'),
  'Market edge reflects redraft consensus and standard ESPN rank',
);
assert(
  rowFor('Overdraft Risk')[8].includes('-16'),
  'Negative market edge is rendered with its magnitude',
);
assert(rowFor('Market Neutral')[8].includes('0'), 'Neutral market edge is rendered as zero');

sandbox.state.settings.qbFormat = 'sf';
sandbox.state.settings.scoring = 'ppr';
sandbox.renderPool();
eq(
  element('th_rank1').textContent,
  'Red (SF PPR)',
  'Superflex PPR rank header changes with format',
);
eq(element('th_rank2').textContent, 'ESPN (PPR)', 'PPR header names the relevant ESPN rank');
eq(rowFor('Market Steal')[7], '65', 'PPR uses ESPN PPR rank');

sandbox.ui.search = 'nobody matches';
sandbox.renderPool();
assert(
  element('pool').innerHTML.includes(`colspan="${headerLabels.length}"`) &&
    element('pool').innerHTML.includes('No players match'),
  'Empty results span every visible column and explain the filter',
);
sandbox.ui.search = '';

// Event handlers and reloaded state, rather than state-source spelling, establish filter persistence.
vm.runInContext(readFileSync('js/app.js', 'utf8'), sandbox);
sandbox.bindSettings();
element('hidetaken').checked = true;
element('hidetaken').listeners.get('change')();
assert(
  sandbox.state.settings.hideTaken && sandbox.ui.hideTaken && !rowFor('Market Neutral'),
  'Hide-taken control persists its choice and hides drafted players',
);
element('hideoutir').checked = true;
element('hideoutir').listeners.get('change')();
assert(
  sandbox.state.settings.hideOutIR && sandbox.ui.hideOutIR && !rowFor('Overdraft Risk'),
  'Out/IR control persists its choice and hides unavailable players',
);
const stored = new Map([
  [
    'fantasy_drafter_leagues_manifest',
    JSON.stringify({
      activeLeagueId: 'league_filters',
      leagues: [{ id: 'league_filters', name: 'League' }],
    }),
  ],
  [
    'fantasy_drafter_league_league_filters',
    JSON.stringify({ settings: JSON.parse(sandbox.saved), log: [], keepers: [] }),
  ],
]);
const reloaded = {
  localStorage: {
    getItem: (key) => stored.get(key) ?? null,
    setItem: (key, value) => stored.set(key, value),
    removeItem: (key) => stored.delete(key),
  },
  document: { getElementById: () => null },
  PLAYERS: [],
};
reloaded.window = reloaded;
reloaded.globalThis = reloaded;
vm.createContext(reloaded);
vm.runInContext(readFileSync('js/draft-state.js', 'utf8'), reloaded);
assert(
  reloaded.state.settings.hideTaken &&
    reloaded.state.settings.hideOutIR &&
    reloaded.ui.hideTaken &&
    reloaded.ui.hideOutIR,
  'Saved filters survive draft-state reload',
);

// --- R20: Scored / Tiered Pool Behavior, Exact Parity, Stable Ties, & Scarcity ---
// Connect real calculation functions to exercise genuine consumer-visible score and tier changes
sandbox.getDynastyRank = L.getDynastyRank;
sandbox.getRedraftRank = L.getRedraftRank;
sandbox.getProspectRank = L.getProspectRank;
sandbox.computeFormatScore = L.computeFormatScore;
sandbox.assignTiers = L.assignTiers;
sandbox.getTierScarcity = L.getTierScarcity;
sandbox.isWatched = (wl, id) => Array.isArray(wl) && wl.includes(id);
sandbox.normalizeInjuryStatus = L.normalizeInjuryStatus;
sandbox.getInjuryAdjustment = L.getInjuryAdjustment;
sandbox.STATUS_CODE_MAP = L.STATUS_CODE_MAP;
sandbox.STATUS_ALIASES = L.STATUS_ALIASES;
sandbox.CANONICAL_STATUSES = L.CANONICAL_STATUSES;
sandbox.UNAVAILABLE_STATUSES = L.UNAVAILABLE_STATUSES;

const richPool = [
  {
    id: 1,
    name: 'Top QB',
    pos: 'QB',
    team: 'BUF',
    bye: 12,
    dynSF: 1,
    dyn_sf: 1,
    dynasty_sf: 1,
    dyn1QB: 22,
    dyn_1qb: 22,
    dynasty_1qb: 22,
    red_sf_ppr: 1,
    red_sf_half: 2,
    red_sf_std: 3,
    red_1qb_ppr: 27,
    red_1qb_half: 25,
    red_1qb_std: 22,
    espn_ppr: 20,
    espn_std: 18,
  },
  {
    id: 2,
    name: 'Top WR',
    pos: 'WR',
    team: 'CIN',
    bye: 10,
    dynSF: 5,
    dyn_sf: 5,
    dynasty_sf: 5,
    dyn1QB: 1,
    dyn_1qb: 1,
    dynasty_1qb: 1,
    red_sf_ppr: 6,
    red_sf_half: 8,
    red_sf_std: 7,
    red_1qb_ppr: 1,
    red_1qb_half: 3,
    red_1qb_std: 2,
    espn_ppr: 2,
    espn_std: 2,
  },
  {
    id: 3,
    name: 'Star TE',
    pos: 'TE',
    team: 'LV',
    bye: 8,
    dynSF: 15,
    dyn_sf: 15,
    dynasty_sf: 15,
    dyn1QB: 12,
    dyn_1qb: 12,
    dynasty_1qb: 12,
    red_sf_ppr: 20,
    red_sf_half: 22,
    red_sf_std: 25,
    red_1qb_ppr: 18,
    red_1qb_half: 20,
    red_1qb_std: 24,
    espn_ppr: 20,
    espn_std: 22,
  },
  {
    id: 4,
    name: 'Tied WR Alpha',
    pos: 'WR',
    team: 'MIA',
    bye: 6,
    dynSF: 40,
    dyn_sf: 40,
    dynasty_sf: 40,
    dyn1QB: 40,
    dyn_1qb: 40,
    dynasty_1qb: 40,
    red_sf_ppr: 40,
    red_sf_half: 40,
    red_sf_std: 40,
    red_1qb_ppr: 40,
    red_1qb_half: 40,
    red_1qb_std: 40,
    espn_ppr: 40,
    espn_std: 40,
  },
  {
    id: 5,
    name: 'Tied WR Beta',
    pos: 'WR',
    team: 'SEA',
    bye: 6,
    dynSF: 40,
    dyn_sf: 40,
    dynasty_sf: 40,
    dyn1QB: 40,
    dyn_1qb: 40,
    dynasty_1qb: 40,
    red_sf_ppr: 40,
    red_sf_half: 40,
    red_sf_std: 40,
    red_1qb_ppr: 40,
    red_1qb_half: 40,
    red_1qb_std: 40,
    espn_ppr: 40,
    espn_std: 40,
  },
];
sandbox.PLAYERS = richPool;
sandbox.takenMap = () => new Map();
sandbox.state.log = [];

// Helper to extract exact numeric remaining count from tier pills HTML
function getPillCounts() {
  const html = element('tierpills').innerHTML;
  const matches = [
    ...html.matchAll(/(All|T\d+)\s*<span class="pill-count">\((\d+)[^)]*\)<\/span>/g),
  ];
  const counts = {};
  for (const m of matches) counts[m[1]] = parseInt(m[2], 10);
  return counts;
}

// Base configuration: dynasty, superflex, half ppr, blend 60, no teprem
sandbox.state.settings = {
  leagueName: 'Alignment League',
  teams: 12,
  mode: 'snake',
  slot: 1,
  rounds: 15,
  teamNames: ['Mine', ...Array.from({ length: 11 }, (_, i) => `Team ${i + 2}`)],
  leagueType: 'dynasty',
  qbFormat: 'sf',
  scoring: 'half',
  blend: 60,
  teprem: false,
};
sandbox.ui.sort = 'score';
sandbox.ui.posFilter = 'ALL';
sandbox.ui.search = '';
sandbox.ui.hideTaken = false;
sandbox.ui.hideOutIR = false;
sandbox.ui.tierFilter = null;

sandbox.renderPool();
const expectedBaseQb = L.computeFormatScore(richPool[0], {
  blend: 0.6,
  qbFormat: 'sf',
  scoring: 'half',
  tePremium: false,
}).toFixed(1);
const expectedBaseWr = L.computeFormatScore(richPool[1], {
  blend: 0.6,
  qbFormat: 'sf',
  scoring: 'half',
  tePremium: false,
}).toFixed(1);
const expectedBaseTe = L.computeFormatScore(richPool[2], {
  blend: 0.6,
  qbFormat: 'sf',
  scoring: 'half',
  tePremium: false,
}).toFixed(1);
eq(rowFor('Top QB')[9], expectedBaseQb, 'Base Top QB score cell matches exact format score');
eq(rowFor('Top WR')[9], expectedBaseWr, 'Base Top WR score cell matches exact format score');
eq(rowFor('Star TE')[9], expectedBaseTe, 'Base Star TE score cell matches exact format score');

// 1. blend: Changing blend from 60 to 0 (pure redraft) genuinely updates rendered scores
sandbox.state.settings.blend = 0;
sandbox.renderPool();
const expectedRedraftQb = L.computeFormatScore(richPool[0], {
  blend: 0.0,
  qbFormat: 'sf',
  scoring: 'half',
  tePremium: false,
}).toFixed(1);
eq(
  rowFor('Top QB')[9],
  expectedRedraftQb,
  'Rendered score cell exactly matches pure redraft calculation',
);

// 2. qbFormat: Changing qbFormat from sf to 1qb dramatically alters QB score and row order
sandbox.state.settings.qbFormat = '1qb';
sandbox.renderPool();
const expected1qbQb = L.computeFormatScore(richPool[0], {
  blend: 0.0,
  qbFormat: '1qb',
  scoring: 'half',
  tePremium: false,
}).toFixed(1);
eq(rowFor('Top QB')[9], expected1qbQb, 'Rendered score cell exactly matches 1QB calculation');

// 3. scoring: Changing scoring to ppr updates redraft ranks and scores
sandbox.state.settings.scoring = 'ppr';
sandbox.renderPool();
const expectedPprWr = L.computeFormatScore(richPool[1], {
  blend: 0.0,
  qbFormat: '1qb',
  scoring: 'ppr',
  tePremium: false,
}).toFixed(1);
eq(rowFor('Top WR')[9], expectedPprWr, 'Rendered WR score cell exactly matches PPR calculation');

// 4. leagueType: Changing leagueType between dynasty and redraft updates rank column values
sandbox.state.settings.leagueType = 'redraft';
sandbox.renderPool();
eq(element('th_rank1').textContent, 'Red (PPR)', 'Rank header updates to redraft consensus');
eq(rowFor('Top QB')[6], '27', 'Rendered rank 1 cell switches to redraft rank in redraft league');
sandbox.state.settings.leagueType = 'dynasty';
sandbox.renderPool();
eq(element('th_rank1').textContent, 'Dyn 1QB', 'Rank header updates to dynasty rank');
eq(rowFor('Top QB')[6], '22', 'Rendered rank 1 cell switches to dynasty rank in dynasty league');

// 5. teprem: Toggling TE premium boosts Star TE score by exact 1.08x in the rendered cell
sandbox.state.settings.scoring = 'half';
sandbox.state.settings.qbFormat = 'sf';
sandbox.state.settings.blend = 60;
sandbox.state.settings.teprem = false;
sandbox.renderPool();
const expectedTeStd = L.computeFormatScore(richPool[2], {
  blend: 0.6,
  qbFormat: 'sf',
  scoring: 'half',
  tePremium: false,
}).toFixed(1);
eq(rowFor('Star TE')[9], expectedTeStd, 'Rendered TE score cell matches standard TE score');

sandbox.state.settings.teprem = true;
sandbox.renderPool();
const expectedTePrem = L.computeFormatScore(richPool[2], {
  blend: 0.6,
  qbFormat: 'sf',
  scoring: 'half',
  tePremium: true,
}).toFixed(1);
eq(rowFor('Star TE')[9], expectedTePrem, 'Rendered TE score cell matches boosted TE premium score');
eq(rowFor('Top QB')[9], expectedBaseQb, 'TE Premium does not alter non-TE rendered score');
sandbox.state.settings.teprem = false;

// 6. Stable ties: Tied WR Alpha and Tied WR Beta retain stable relative order in rendered rows
sandbox.ui.sort = 'score';
sandbox.renderPool();
const rowsAfterScoreSort = renderedRows();
const alphaIdx = rowsAfterScoreSort.findIndex((r) => r[1]?.includes('Tied WR Alpha'));
const betaIdx = rowsAfterScoreSort.findIndex((r) => r[1]?.includes('Tied WR Beta'));
assert(
  alphaIdx >= 0 && betaIdx >= 0 && alphaIdx < betaIdx,
  'Tied players preserve stable original array index order in table',
);

// 7. Pool replacement: Replacing sandbox.PLAYERS renders the new roster with correct scores
const newRookie = {
  id: 6,
  name: 'New Rookie',
  pos: 'RB',
  team: 'DET',
  bye: 9,
  dynSF: 10,
  dyn_sf: 10,
  dyn1QB: 8,
  dyn_1qb: 8,
  red_sf_ppr: 15,
  red_sf_half: 15,
  red_sf_std: 15,
  red_1qb_ppr: 15,
  red_1qb_half: 15,
  red_1qb_std: 15,
  espn_ppr: 15,
  espn_std: 15,
};
const expandedRoster = [...richPool, newRookie];
sandbox.PLAYERS = expandedRoster;
sandbox.renderPool();
const expectedRookieScore = L.computeFormatScore(newRookie, {
  blend: 0.6,
  qbFormat: 'sf',
  scoring: 'half',
  tePremium: false,
}).toFixed(1);
eq(renderedRows().length, 6, 'Total rendered rows reflects expanded player pool');
eq(
  rowFor('New Rookie')[9],
  expectedRookieScore,
  'New player rendered score cell matches calculated format score',
);
eq(rowFor('New Rookie')[6], '10', 'New player rendered dynasty rank cell matches dynasty ranking');

// 8. Draft pick, undo, and scarcity dynamics without retiering
const initialCounts = getPillCounts();
eq(initialCounts.All, 6, 'Initial All pill count reflects 6 available players');
const topQbTier = rowFor('Top QB')[3];
assert(topQbTier.includes('T1'), 'Top QB rendered tier cell contains T1 tier pill');

// Draft Top QB (id: 1)
sandbox.state.log.push({ overall: 1, playerId: 1 });
sandbox.takenMap = () => new Map([[1, 'other']]);
sandbox.renderPool();
const draftedCounts = getPillCounts();
eq(draftedCounts.All, 5, 'All pill count decrements by 1 when a player is drafted');
eq(rowFor('Top QB')[3], topQbTier, 'Player intrinsic tier cell remains invariant when drafted');

// Undo draft pick
sandbox.state.log.pop();
sandbox.takenMap = () => new Map();
sandbox.renderPool();
const restoredCounts = getPillCounts();
eq(restoredCounts.All, 6, 'All pill count restores to 6 after draft pick is undone');
eq(rowFor('Top QB')[3], topQbTier, 'Player intrinsic tier cell remains invariant after undo');

// 9. Filter and search updates
sandbox.ui.search = 'Top QB';
sandbox.renderPool();
eq(renderedRows().length, 1, 'Search filter reduces rendered rows to matching player');
sandbox.ui.search = '';

sandbox.ui.posFilter = 'WR';
sandbox.renderPool();
for (const row of renderedRows()) {
  assert(row[2]?.includes('WR'), 'Position filter restricts rendered rows to WR only');
}
sandbox.ui.posFilter = 'ALL';

// 10. Watchlist panel shares identical metadata and score
sandbox.state.watchlist = [1, 2];
sandbox.renderWatchlistPanel();
const watchlistHtml = element('leftwatchlist').innerHTML;
assert(
  watchlistHtml.includes('Top QB') && watchlistHtml.includes('Top WR'),
  'Watchlist panel renders watched players',
);

// 11. Valuation Date Cache Invalidation, Unranked Fallbacks, and Modal Agreement
const injuredPlayer = {
  id: 99,
  name: 'Injured Target',
  pos: 'WR',
  dynSF: 20,
  dyn_sf: 20,
  red_sf_half: 20,
  injury: { status: 'Out', returnDate: '2026-10-25' },
};
const customUnranked = {
  id: 100,
  name: 'Custom Unranked',
  pos: 'RB',
  score: 72.5,
};
const rankedWithStaleScore = {
  id: 101,
  name: 'Ranked Overwrite',
  pos: 'RB',
  dynSF: 150,
  dyn_sf: 150,
  red_sf_half: 150,
  score: 99.0, // Stale high score that must NOT override calculated rank value
};

sandbox.PLAYERS = [...expandedRoster, injuredPlayer, customUnranked, rankedWithStaleScore];
sandbox.state.valuationDate = '2026-10-18'; // 7 days until return -> 1 week
sandbox.renderPool();

const injuredRowOct18 = rowFor('Injured Target');
assert(injuredRowOct18 != null, 'Injured player rendered in pool');
const scoreOct18 = parseFloat(injuredRowOct18[9]);
eq(injuredRowOct18[6], '20', 'Raw rank column remains unchanged by injury valuation');

const rawPoolHtml = element('pool').innerHTML;
assert(
  rawPoolHtml.includes('title="Injury discount: OUT'),
  'Score cell tooltip contains explanation of injury discount',
);

// Advance valuation date to earlier date with more weeks remaining:
// 2026-10-04 (21 days until return -> 3 weeks absence -> 15% redraft / 3.75% dynasty penalty)
sandbox.state.valuationDate = '2026-10-04';
sandbox.renderPool();
const injuredRowOct04 = rowFor('Injured Target');
const scoreOct04 = parseFloat(injuredRowOct04[9]);
assert(
  scoreOct04 < scoreOct18,
  'Valuation date change invalidates cache: earlier date with more remaining absence scores lower',
);

// Custom unranked player preserves explicitly supplied score
const customRow = rowFor('Custom Unranked');
eq(customRow[9], '72.5', 'Unranked custom player preserves explicitly supplied score');

// Ranked player with stale raw score has value recalculated from rankings, ignoring stale score
const rankedRow = rowFor('Ranked Overwrite');
const recalculatedScore = parseFloat(rankedRow[9]);
assert(
  recalculatedScore < 50.0,
  'Ranked player recalculates format score from rank rather than reusing stale 99.0 score',
);

finishSuite('Player Pool Table Alignment & Filter Persistence');
