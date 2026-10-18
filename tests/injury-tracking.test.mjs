// Test suite for NFL Injury Reports, Filtering, and Collapsible Modal UI

import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { assert, eq, finishSuite, printSuiteHeader, resetFailures } from './test-helper.mjs';

const require = createRequire(import.meta.url);
const L = require('../draft-logic.js');

resetFailures();
printSuiteHeader('NFL Injury Reports & UI Integration');

// --- 2. Dataset Schema & Injury Metadata ---
const playersJsonPath = existsSync('data/players-data.json')
  ? 'data/players-data.json'
  : 'players-data.json';
assert(existsSync(playersJsonPath), 'players-data.json exists');
const rawData = JSON.parse(readFileSync(playersJsonPath, 'utf-8'));
assert(rawData.injuriesUpdated != null, 'Dataset defines injuriesUpdated timestamp');

const injuredPlayers = rawData.players.filter((p) => p.injury != null);
assert(injuredPlayers.length > 0, 'Dataset contains injured players mapped from ESPN');

const invalidInjuries = injuredPlayers
  .filter((player) => !L.normalizeInjuryStatus(player.injury))
  .map((player) => player.name);
eq(invalidInjuries, [], 'Every injured player has a recognized canonical status');

// Check that healthy players have injury === null or undefined
const healthyPlayers = rawData.players.filter((p) => p.injury == null);
assert(healthyPlayers.length > 0, 'Dataset contains healthy players with null injury');

// Exercise the actual pool renderer rather than repeating its injury predicate here.
const mockPool = [
  { id: 1, name: 'Healthy Player', pos: 'QB', injury: null, score: 50 },
  {
    id: 2,
    name: 'Questionable Player',
    pos: 'RB',
    injury: { code: 'Q', status: 'Questionable' },
    score: 49,
  },
  { id: 3, name: 'Out Player', pos: 'WR', injury: { code: 'O', status: 'Out' }, score: 48 },
  {
    id: 4,
    name: 'IR Player',
    pos: 'TE',
    injury: { code: 'IR', status: 'Injured Reserve' },
    score: 47,
  },
  {
    id: 5,
    name: 'Suspended Player',
    pos: 'WR',
    injury: { code: 'SUSP', status: 'Suspension' },
    score: 46,
  },
  {
    id: 6,
    name: 'PUP Player',
    pos: 'RB',
    injury: { status: 'Physically Unable to Perform' },
    score: 45,
  },
  {
    id: 7,
    name: 'Longform IR Player',
    pos: 'WR',
    injury: { status: 'Injured Reserve' },
    score: 44,
  },
];
// --- 4. Roster Item Rendering with Injury Tag ---
const qbWithInjury = {
  id: 10,
  name: 'Lamar Jackson',
  pos: 'QB',
  team: 'BAL',
  bye: 14,
  injury: {
    status: 'Questionable',
    code: 'Q',
    type: 'Ankle',
    detail: 'Sprain',
    returnDate: '2026-09-13',
  },
};

const qbWithoutInjury = {
  id: 11,
  name: 'Josh Allen',
  pos: 'QB',
  team: 'BUF',
  bye: 12,
  injury: null,
};

const slotWithInj = L.formatRosterSlotHtml({ player: qbWithInjury, label: 'QB' }, true, 12);
assert(slotWithInj.includes('injtag inj-q'), 'Roster slot includes injtag inj-q class');
assert(
  slotWithInj.includes('Questionable: Ankle (Sprain)'),
  'Roster slot includes injury tooltip title',
);
assert(slotWithInj.includes('>Q<'), 'Roster slot displays Q badge');

const slotWithoutInj = L.formatRosterSlotHtml({ player: qbWithoutInjury, label: 'QB' }, true, 12);
assert(!slotWithoutInj.includes('injtag'), 'Healthy player roster slot does not have injtag');

const slotLongformIr = L.formatRosterSlotHtml(
  {
    player: { name: 'DeVon Achane', pos: 'RB', team: 'MIA', injury: { status: 'Injured Reserve' } },
    label: 'RB',
  },
  true,
  12,
);
assert(
  slotLongformIr.includes('injtag inj-ir'),
  'Longform IR without code renders injtag inj-ir class',
);
assert(slotLongformIr.includes('>IR<'), 'Longform IR renders canonical IR text');

const slotScalarOut = L.formatRosterSlotHtml(
  { player: { name: 'Hollywood Brown', pos: 'WR', team: 'KC', injury: 'Out' }, label: 'WR' },
  true,
  12,
);
assert(slotScalarOut.includes('injtag inj-o'), 'Scalar string Out renders injtag inj-o class');
assert(slotScalarOut.includes('>O<'), 'Scalar string Out renders O code text');
// The modal and the depth chart must render production code, not a copied
// approximation of the same markup in the test.
const mockAthInjured = {
  name: "Ja'Marr Chase",
  rank: 1,
  playerId: 100,
  injury: { status: 'Questionable', code: 'Q', type: 'Knee' },
};
const mockAthHealthy = { name: 'Joe Burrow', rank: 1, playerId: 101, injury: null };
const elements = new Map();
const element = (id) => {
  if (!elements.has(id)) {
    elements.set(id, {
      innerHTML: '',
      classList: { add() {}, remove() {}, contains: () => false },
      style: {},
    });
  }
  return elements.get(id);
};
const browserWindow = {
  state: {
    settings: { teams: 12, mode: 'snake', slot: 1, scoring: 'ppr', qbFormat: 'sf', blend: 50 },
    log: [],
    keepers: [],
    watchlist: [],
    tradedPicks: {},
  },
  ui: { search: '', posFilter: 'ALL', sort: 'score', hideOutIR: false },
  PLAYERS: mockPool,
  DRAFT_DATA: {
    injuriesUpdated: '2026-09-01',
    depthCharts: { BAL: { qb: [mockAthInjured, mockAthHealthy] } },
  },
};
const context = vm.createContext({
  ...L,
  window: browserWindow,
  globalThis: browserWindow,
  $: element,
  document: { getElementById: element },
  byId: (id) => [qbWithInjury, qbWithoutInjury, ...mockPool].find((p) => p.id === id),
  scored: () => mockPool.slice(),
  takenMap: () => new Map(),
  currentPick: () => 1,
  teamForOverall: () => ({ isMe: false, name: 'Other Team' }),
  getDynastyRank: () => null,
  getRedraftRank: () => null,
  computeFormatScore: () => null,
  console,
});
vm.runInContext(readFileSync('js/draft-ui.js', 'utf8'), context);

browserWindow.renderPool();
assert(
  elements.get('pool').innerHTML.includes('Out Player'),
  'Out players visible with injury filter off',
);
browserWindow.ui.hideOutIR = true;
browserWindow.renderPool();
const filteredHtml = elements.get('pool').innerHTML;
assert(filteredHtml.includes('Healthy Player'), 'Healthy players remain visible');
assert(filteredHtml.includes('Questionable Player'), 'Questionable players remain visible');
assert(filteredHtml.includes('Suspended Player'), 'Suspended players remain visible');
assert(!filteredHtml.includes('Out Player'), 'Out players are hidden');
assert(!filteredHtml.includes('IR Player'), 'IR players are hidden');
assert(!filteredHtml.includes('PUP Player'), 'PUP players are hidden when hideOutIR is active');
assert(
  !filteredHtml.includes('Longform IR Player'),
  'Longform IR players are hidden when hideOutIR is active',
);
browserWindow.showPlayer(qbWithInjury.id);
const injuredHtml = elements.get('playerModalbox').innerHTML;
assert(
  injuredHtml.includes('injury-accordion active inj-theme-q'),
  'Injured modal has active injury card',
);
assert(injuredHtml.includes('Questionable:</b> Ankle (Sprain)'), 'Injured modal shows diagnosis');
assert(injuredHtml.includes('Est. Return: <b>2026-09-13</b>'), 'Injured modal shows return date');
assert(injuredHtml.includes('dc-inj inj-q'), 'Depth chart shows injured athlete badge');
assert(injuredHtml.includes('title="Questionable: Knee"'), 'Depth chart shows injury tooltip');
assert(injuredHtml.includes('Joe Burrow'), 'Healthy depth-chart teammate remains visible');

browserWindow.showPlayer(qbWithoutInjury.id);
const healthyHtml = elements.get('playerModalbox').innerHTML;
assert(
  healthyHtml.includes('No injury reported as of 2026-09-01'),
  'Healthy modal reports no injury',
);

// --- 5. Canonical Normalization & Parity Assertions ---
eq(L.normalizeInjuryStatus(null), null, 'Null injury normalizes to null');
eq(L.normalizeInjuryStatus('Active'), null, 'Clear status Active normalizes to null');
eq(L.normalizeInjuryStatus('HEALTHY'), null, 'Clear status HEALTHY normalizes to null');
eq(L.normalizeInjuryStatus('clear'), null, 'Clear status clear normalizes to null');
eq(L.normalizeInjuryStatus('normal'), null, 'Clear status normal normalizes to null');
eq(L.normalizeInjuryStatus('O'), 'OUT', 'Code O normalizes to OUT');
eq(L.normalizeInjuryStatus('out'), 'OUT', 'Status out normalizes to OUT');
eq(L.normalizeInjuryStatus('ir'), 'IR', 'Code ir normalizes to IR');
eq(L.normalizeInjuryStatus('Injured Reserve'), 'IR', 'Long-form Injured Reserve normalizes to IR');
eq(L.normalizeInjuryStatus('INJURED_RESERVE'), 'IR', 'Underscore INJURED_RESERVE normalizes to IR');
eq(L.normalizeInjuryStatus('q'), 'QUESTIONABLE', 'Code q normalizes to QUESTIONABLE');
eq(
  L.normalizeInjuryStatus('Questionable'),
  'QUESTIONABLE',
  'Questionable normalizes to QUESTIONABLE',
);
eq(L.normalizeInjuryStatus('D'), 'DOUBTFUL', 'Code D normalizes to DOUBTFUL');
eq(L.normalizeInjuryStatus('Doubtful'), 'DOUBTFUL', 'Doubtful normalizes to DOUBTFUL');
eq(L.normalizeInjuryStatus('PUP'), 'PUP', 'Code PUP normalizes to PUP');
eq(
  L.normalizeInjuryStatus('Physically Unable To Perform'),
  'PUP',
  'Long-form PUP normalizes to PUP',
);
eq(L.normalizeInjuryStatus('SUSP'), 'SUSPENDED', 'Code SUSP normalizes to SUSPENDED');
eq(L.normalizeInjuryStatus('Suspension'), 'SUSPENDED', 'Suspension normalizes to SUSPENDED');
eq(L.normalizeInjuryStatus('Suspended'), 'SUSPENDED', 'Suspended normalizes to SUSPENDED');
eq(L.normalizeInjuryStatus('P'), 'PROBABLE', 'Code P normalizes to PROBABLE');
eq(L.normalizeInjuryStatus('Probable'), 'PROBABLE', 'Probable normalizes to PROBABLE');
eq(
  L.normalizeInjuryStatus('Day-To-Day'),
  null,
  'Unknown status Day-To-Day normalizes to null (not Out)',
);
eq(L.normalizeInjuryStatus('Unknown'), null, 'Unknown status normalizes to null');

// Object precedence: explicit recognized status wins over contradictory code
eq(
  L.normalizeInjuryStatus({ status: 'Out', code: 'Q' }),
  'OUT',
  'Explicit status Out wins over contradictory code Q',
);
eq(
  L.normalizeInjuryStatus({ status: 'Active', code: 'O' }),
  null,
  'Explicit healthy status Active clears contradictory code O',
);
eq(
  L.normalizeInjuryStatus({ status: 'Unrecognized', code: 'IR' }),
  'IR',
  'Unrecognized status falls back to recognized code IR',
);
eq(L.normalizeInjuryStatus({ code: 'O' }), 'OUT', 'Missing status falls back to recognized code O');

// --- 6. Duration-Aware Adjustment Boundaries & Calendar Validation ---
const fixedAsOf = '2026-10-11';

// Healthy / unknown / PROBABLE: 0 weeks, 0 penalties
const healthyAdj = L.getInjuryAdjustment(null, { asOf: fixedAsOf });
eq(
  healthyAdj,
  { status: null, estimatedWeeks: 0, redraftPenalty: 0.0, dynastyPenalty: 0.0 },
  'Healthy adjustment is 0',
);

const probAdj = L.getInjuryAdjustment('Probable', { asOf: fixedAsOf });
eq(
  probAdj,
  { status: 'PROBABLE', estimatedWeeks: 0, redraftPenalty: 0.0, dynastyPenalty: 0.0 },
  'Probable adjustment is 0',
);

// QUESTIONABLE: 0 weeks, 0.02 redraft, 0.005 dynasty
const qAdj = L.getInjuryAdjustment('Questionable', { asOf: fixedAsOf });
eq(
  qAdj,
  { status: 'QUESTIONABLE', estimatedWeeks: 0, redraftPenalty: 0.02, dynastyPenalty: 0.005 },
  'Questionable penalty is 2% / 0.5%',
);

// DOUBTFUL: 0 weeks, 0.04 redraft, 0.01 dynasty
const dAdj = L.getInjuryAdjustment('Doubtful', { asOf: fixedAsOf });
eq(
  dAdj,
  { status: 'DOUBTFUL', estimatedWeeks: 0, redraftPenalty: 0.04, dynastyPenalty: 0.01 },
  'Doubtful penalty is 4% / 1%',
);

// Valid return dates strictly after asOf
// 2026-10-18 at 2026-10-11: 7 days -> 1 week
const out1Wk = L.getInjuryAdjustment(
  { status: 'Out', returnDate: '2026-10-18' },
  { asOf: fixedAsOf },
);
eq(out1Wk.estimatedWeeks, 1, 'Return 2026-10-18 at 2026-10-11 is exactly 1 week');
eq(out1Wk.redraftPenalty, 0.05, '1 week absence applies 5% redraft penalty');
eq(
  out1Wk.dynastyPenalty,
  0.0125,
  '1 week absence applies 1.25% dynasty penalty (exactly 25% of redraft)',
);

// 2026-11-08 at 2026-10-11: 28 days -> 4 weeks
const ir4Wk = L.getInjuryAdjustment(
  { status: 'Injured Reserve', returnDate: '2026-11-08' },
  { asOf: fixedAsOf },
);
eq(ir4Wk.estimatedWeeks, 4, 'Return 2026-11-08 at 2026-10-11 is exactly 4 weeks');
eq(ir4Wk.redraftPenalty, 0.2, '4 week absence applies 20% redraft penalty');
eq(ir4Wk.dynastyPenalty, 0.05, '4 week absence applies 5% dynasty penalty');

// Capping at 50% redraft / 12.5% dynasty
const distantAdj = L.getInjuryAdjustment(
  { status: 'IR', returnDate: '2027-10-11' },
  { asOf: fixedAsOf },
);
eq(distantAdj.redraftPenalty, 0.5, 'Very distant return date caps at 50% redraft penalty');
eq(distantAdj.dynastyPenalty, 0.125, 'Very distant return date caps at 12.5% dynasty penalty');

// Calendar invalid dates (rollover like 2026-02-31) rejected -> fallback status assumptions.
// Using asOf = '2026-01-01' so a broken rollover date (e.g. 2026-03-03, 61 days future) would produce 9 weeks (45%)
// whereas strict calendar rejection correctly falls back to 1 week (5% OUT) and 4 weeks (20% IR).
const janAsOf = '2026-01-01';
const invalidDateOut = L.getInjuryAdjustment(
  { status: 'Out', returnDate: '2026-02-31' },
  { asOf: janAsOf },
);
eq(
  invalidDateOut.estimatedWeeks,
  1,
  'Invalid calendar rollover date uses OUT fallback assumption 1 week',
);
eq(invalidDateOut.redraftPenalty, 0.05, 'Invalid calendar date uses 5% redraft penalty');

const invalidDateIr = L.getInjuryAdjustment(
  { status: 'Injured Reserve', returnDate: '2026-04-31' },
  { asOf: janAsOf },
);
eq(
  invalidDateIr.estimatedWeeks,
  4,
  'Invalid calendar rollover date uses IR fallback assumption 4 weeks',
);
eq(invalidDateIr.redraftPenalty, 0.2, 'Invalid calendar date uses 20% redraft penalty');

// Trailing junk in returnDate strictly rejected -> fallback status assumptions
const junkSuffixOut = L.getInjuryAdjustment(
  { status: 'Out', returnDate: '2026-11-08garbage' },
  { asOf: fixedAsOf },
);
eq(
  junkSuffixOut.estimatedWeeks,
  1,
  'Return date with trailing junk suffix uses OUT fallback assumption 1 week',
);
eq(junkSuffixOut.redraftPenalty, 0.05, 'Return date with trailing junk applies 5% OUT penalty');
// Past or same-day dates do NOT imply recovery; use status assumption
const pastDateOut = L.getInjuryAdjustment(
  { status: 'Out', returnDate: '2026-10-01' },
  { asOf: fixedAsOf },
);
eq(
  pastDateOut.estimatedWeeks,
  1,
  'Past return date retains ongoing OUT status with 1 week assumption',
);
eq(pastDateOut.redraftPenalty, 0.05, 'Past return date applies OUT penalty');

const sameDayIr = L.getInjuryAdjustment(
  { status: 'IR', returnDate: '2026-10-11' },
  { asOf: fixedAsOf },
);
eq(
  sameDayIr.estimatedWeeks,
  4,
  'Same-day return date retains ongoing IR status with 4 week assumption',
);
eq(sameDayIr.redraftPenalty, 0.2, 'Same-day return date applies IR penalty');

// Modal settings use percentage-scale blends; explanations must match the scored blend.
const modalInjuredPlayer = {
  pos: 'RB',
  dyn1QB: 21,
  red_1qb_ppr: 21,
  injury: { status: 'IR', returnDate: '2026-11-08' },
};
const modalStats = L.formatPlayerStats(
  modalInjuredPlayer,
  { leagueType: 'dynasty', qbFormat: '1qb', scoring: 'ppr', blend: 60, asOf: fixedAsOf },
  L.computeFormatScore(modalInjuredPlayer, {
    qbFormat: '1qb',
    scoring: 'ppr',
    blend: 0.6,
    asOf: fixedAsOf,
  }),
);
const modalDiscount = modalStats.find(([, value]) => String(value).includes('%'))?.[1] || '';
const explainedPercentages = [...modalDiscount.matchAll(/(-?\d+(?:\.\d+)?)%/g)].map((match) =>
  Number(match[1]),
);
eq(explainedPercentages[0], -11, '60% dynasty blend explains the actual 11% rating discount');
const success = finishSuite('NFL Injury Reports & UI Integration');
if (!success) {
  process.exit(1);
}
