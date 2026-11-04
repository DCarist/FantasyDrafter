// Test suite for Live Draft Strategy Radar and Opponent Threat Detection
import { createRequire } from 'node:module';
import { assert, eq, finishSuite, printSuiteHeader, resetFailures } from './test-helper.mjs';

const require = createRequire(import.meta.url);
const L = require('../draft-logic.js');

resetFailures();
printSuiteHeader('Live Draft Strategy Radar & Opponent Threat Analysis');

const mockPlayers = {
  101: { id: 101, name: 'Josh Allen', pos: 'QB', team: 'BUF', bye: 12, adp: 22, rank: 15 },
  102: { id: 102, name: "Ja'Marr Chase", pos: 'WR', team: 'CIN', bye: 12, adp: 3, rank: 3 },
  103: { id: 103, name: 'Bijan Robinson', pos: 'RB', team: 'ATL', bye: 12, adp: 5, rank: 4 },
  104: { id: 104, name: 'Brock Bowers', pos: 'TE', team: 'LV', bye: 10, adp: 28, rank: 25 },
  105: { id: 105, name: 'Justin Tucker', pos: 'K', team: 'BAL', bye: 14, adp: 140, rank: 150 },
  106: {
    id: 106,
    name: 'San Francisco 49ers',
    pos: 'DST',
    team: 'SF',
    bye: 9,
    adp: 130,
    rank: 145,
  },
  107: { id: 107, name: 'CeeDee Lamb', pos: 'WR', team: 'DAL', bye: 7, adp: 2, rank: 2 },
  108: { id: 108, name: 'Breece Hall', pos: 'RB', team: 'NYJ', bye: 12, adp: 6, rank: 6 },
};

const byIdLookup = (id) => mockPlayers[id] || null;

const availablePool = [
  { id: 201, name: 'Lamar Jackson', pos: 'QB', team: 'BAL', bye: 14, adp: 25, rank: 20 },
  { id: 202, name: 'Justin Jefferson', pos: 'WR', team: 'MIN', bye: 6, adp: 4, rank: 5 },
  { id: 203, name: 'Jahmyr Gibbs', pos: 'RB', team: 'DET', bye: 5, adp: 8, rank: 8 },
  { id: 204, name: 'George Kittle', pos: 'TE', team: 'SF', bye: 9, adp: 45, rank: 40 },
];

// Scenario: 4 teams, 3 rounds, Snake draft.
// My slot is 4.
// Current pick is #1.
// User's next pick is pick #4 (Round 1 Slot 4) and pick #5 (Round 2 Slot 4).
const stratRes = L.analyzeLiveDraftStrategy({
  teams: 4,
  rounds: 3,
  mode: 'snake',
  log: [],
  keepers: [],
  tradedPicks: {},
  teamNames: ['Alpha', 'Bravo', 'Charlie', 'Delta'],
  mySlot: 4,
  currentPickNum: 1,
  playersLookup: byIdLookup,
  rosterSlots: { qb: 1, rb: 2, wr: 2, te: 1, flex: 1, superflex: 0, k: 0, dst: 0, bench: 3 },
  availablePlayers: availablePool,
});

assert(stratRes != null, 'Strategy result generated');
eq(stratRes.isComplete, false, 'Draft is not complete');
eq(stratRes.mySlot, 4, 'My slot is 4');
eq(stratRes.nextUserPick, 4, 'Next user pick is #4');
eq(stratRes.picksUntilUserTurn, 3, '3 picks until user turn (picks 1, 2, 3)');
eq(stratRes.isOnClock, false, 'User is not yet on clock');

// Check opponent threats for picks 1, 2, 3
eq(stratRes.opponentThreats.length, 3, '3 opponent picks in threat window');
eq(stratRes.opponentThreats[0].overall, 1, 'First opponent pick is #1 (Alpha)');
eq(stratRes.opponentThreats[0].teamName, 'Alpha', 'Opponent team name is Alpha');
eq(stratRes.opponentThreats[1].overall, 2, 'Second opponent pick is #2 (Bravo)');
eq(stratRes.opponentThreats[2].overall, 3, 'Third opponent pick is #3 (Charlie)');

// Check opponent unfilled needs (all empty at start of draft)
assert(
  stratRes.opponentThreats[0].urgentNeeds.some((n) => n.pos === 'QB'),
  'Alpha needs QB',
);
assert(
  stratRes.opponentThreats[0].urgentNeeds.some((n) => n.pos === 'RB'),
  'Alpha needs RB',
);

// Check user needs (all empty at start of draft)
const qbNeed = stratRes.userNeeds.find((n) => n.pos === 'QB');
assert(qbNeed != null, 'QB need tracked');
eq(qbNeed.urgency, 'CRITICAL', '0/1 QB is CRITICAL need');
eq(qbNeed.filled, 0, '0 QBs filled');

// Check targets by position (Top 5 BPA per position)
assert(stratRes.targetsByPosition != null, 'targetsByPosition is defined');
assert(Array.isArray(stratRes.targetsByPosition.QB), 'QB targets is an array');
eq(stratRes.targetsByPosition.QB[0].name, 'Lamar Jackson', 'Top QB target is Lamar Jackson');
eq(stratRes.targetsByPosition.WR[0].name, 'Justin Jefferson', 'Top WR target is Justin Jefferson');
eq(stratRes.targetsByPosition.RB[0].name, 'Jahmyr Gibbs', 'Top RB target is Jahmyr Gibbs');
eq(stratRes.targetsByPosition.TE[0].name, 'George Kittle', 'Top TE target is George Kittle');

// Scenario 2: User is on the clock (Pick 4) with watchlist and bye checks
const onClockRes = L.analyzeLiveDraftStrategy({
  teams: 4,
  rounds: 3,
  mode: 'snake',
  log: [
    { overall: 1, playerId: 101 }, // Alpha picked Josh Allen (QB, Bye 12)
    { overall: 2, playerId: 103 }, // Bravo picked Bijan Robinson (RB, Bye 12)
    { overall: 3, playerId: 102 }, // Charlie picked Ja'Marr Chase (WR, Bye 12)
  ],
  keepers: [
    { slot: 4, round: 2, playerId: 108 }, // Delta (user) has Keeper Breece Hall (RB, Bye 12)
  ],
  tradedPicks: {},
  teamNames: ['Alpha', 'Bravo', 'Charlie', 'Delta'],
  mySlot: 4,
  currentPickNum: 4,
  playersLookup: byIdLookup,
  rosterSlots: { qb: 1, rb: 2, wr: 2, te: 1, flex: 1, superflex: 0, k: 0, dst: 0, bench: 3 },
  availablePlayers: availablePool,
  watchlist: [201, 204], // Lamar Jackson and George Kittle are in watchlist
});

eq(onClockRes.isOnClock, true, 'User is on the clock at Pick 4');
eq(onClockRes.picksUntilUserTurn, 0, '0 picks until turn');
eq(onClockRes.opponentThreats.length, 0, '0 opponent picks before current pick');

// Check watchlist flags on targets
eq(onClockRes.targetsByPosition.QB[0].isWatched, true, 'Lamar Jackson is flagged isWatched=true');
eq(onClockRes.targetsByPosition.WR[0].isWatched, false, 'Justin Jefferson is isWatched=false');
eq(onClockRes.targetsByPosition.TE[0].isWatched, true, 'George Kittle is isWatched=true');

// Check bye clash: Delta has Keeper Breece Hall (RB, Bye 12).
// A candidate with Bye 12 would clash. Candidate Justin Jefferson has Bye 6 (no clash).
eq(onClockRes.targetsByPosition.WR[0].byeClash.type, 'none', 'Justin Jefferson has no bye clash');

// Scenario 3: Draft completed
const completeRes = L.analyzeLiveDraftStrategy({
  teams: 4,
  rounds: 2,
  mode: 'snake',
  log: [
    { overall: 1, playerId: 101 },
    { overall: 2, playerId: 102 },
    { overall: 3, playerId: 103 },
    { overall: 4, playerId: 104 },
    { overall: 5, playerId: 105 },
    { overall: 6, playerId: 106 },
    { overall: 7, playerId: 107 },
    { overall: 8, playerId: 108 },
  ],
  keepers: [],
  tradedPicks: {},
  mySlot: 1,
  currentPickNum: 9,
  playersLookup: byIdLookup,
});

eq(completeRes.isComplete, true, 'Draft is complete');

// Scenario 4: Mid-draft with posTier and rookie tags on candidates
const tieredPool = [
  {
    id: 301,
    name: 'Marvin Harrison Jr.',
    pos: 'WR',
    team: 'ARI',
    bye: 11,
    adp: 15,
    rank: 14,
    rookie: true,
    posTier: 2,
  },
  {
    id: 302,
    name: 'Malik Nabers',
    pos: 'WR',
    team: 'NYG',
    bye: 11,
    adp: 24,
    rank: 22,
    rookie: true,
    posTier: 3,
  },
  {
    id: 303,
    name: 'Kyren Williams',
    pos: 'RB',
    team: 'LAR',
    bye: 6,
    adp: 18,
    rank: 16,
    rookie: false,
    posTier: 2,
  },
];

const midDraftRes = L.analyzeLiveDraftStrategy({
  teams: 4,
  rounds: 4,
  mode: 'snake',
  log: [
    { overall: 1, playerId: 101 }, // Pick 1 made
  ],
  keepers: [],
  tradedPicks: {},
  mySlot: 3,
  currentPickNum: 2, // Pick 2 is on clock (Slot 2)
  playersLookup: byIdLookup,
  rosterSlots: { qb: 1, rb: 2, wr: 2, te: 1, flex: 1, superflex: 0, k: 0, dst: 0, bench: 3 },
  availablePlayers: tieredPool,
});

eq(midDraftRes.isOnClock, false, 'User is not on clock at Pick 2 (User is Slot 3, Pick 3)');
eq(midDraftRes.nextUserPick, 3, 'User next pick is Pick 3');
eq(midDraftRes.picksUntilUserTurn, 1, '1 pick until user turn');
eq(midDraftRes.opponentThreats.length, 1, '1 opponent pick in threat window (Pick 2)');
eq(midDraftRes.targetsByPosition.WR.length, 2, '2 WR targets available');
eq(midDraftRes.targetsByPosition.WR[0].posTier, 2, 'Top WR target has posTier=2 preserved');
eq(midDraftRes.targetsByPosition.WR[0].rookie, true, 'Top WR target has rookie=true preserved');

// Scenario 5: User has no more remaining picks while draft is still ongoing
const allUserPicksDoneRes = L.analyzeLiveDraftStrategy({
  teams: 4,
  rounds: 2, // 8 picks total, Slot 1 has Picks 1 and 8
  mode: 'snake',
  log: [
    { overall: 1, playerId: 101 },
    { overall: 2, playerId: 102 },
    { overall: 3, playerId: 103 },
    { overall: 4, playerId: 104 },
  ],
  keepers: [],
  tradedPicks: { 8: 2 }, // Slot 1 traded away Pick 8 to Slot 2! So Slot 1 has NO remaining picks
  mySlot: 1,
  currentPickNum: 5,
  playersLookup: byIdLookup,
  availablePlayers: tieredPool,
});

eq(allUserPicksDoneRes.nextUserPick, null, 'nextUserPick is null when user has no remaining picks');
eq(allUserPicksDoneRes.picksUntilUserTurn, 0, 'picksUntilUserTurn is 0');
eq(allUserPicksDoneRes.isComplete, false, 'Overall draft is not yet complete');

// Scenario 6: User on the clock with opponent anticipation until next turn
const onClockAnticipationRes = L.analyzeLiveDraftStrategy({
  teams: 4,
  rounds: 4,
  mode: 'snake',
  log: [], // At pick 1, no picks made yet
  keepers: [],
  tradedPicks: {},
  mySlot: 1,
  currentPickNum: 1,
  teamNames: ['Alpha', 'Bravo', 'Charlie', 'Delta'],
  playersLookup: byIdLookup,
  rosterSlots: { qb: 1, rb: 2, wr: 2, te: 1, flex: 1, superflex: 0, k: 0, dst: 0, bench: 3 },
  availablePlayers: availablePool,
});

eq(onClockAnticipationRes.isOnClock, true, 'User is on the clock at Pick 1');
eq(onClockAnticipationRes.nextUserPick, 1, 'Current user pick is Pick 1');
eq(onClockAnticipationRes.subsequentUserPick, 8, 'User subsequent pick in 4-team snake is Pick 8');
eq(onClockAnticipationRes.threatWindowStart, 2, 'Threat window starts at Pick 2');
eq(onClockAnticipationRes.threatWindowEnd, 8, 'Threat window ends before Pick 8');
eq(
  onClockAnticipationRes.opponentThreats.length,
  6,
  'Anticipates exactly 6 opponent picks between Pick 1 and Pick 8',
);
eq(onClockAnticipationRes.opponentThreats[0].overall, 2, 'First opponent pick is Pick 2');
eq(onClockAnticipationRes.opponentThreats[0].teamName, 'Bravo', 'Pick 2 team is Bravo');
eq(
  onClockAnticipationRes.opponentThreats[5].overall,
  7,
  'Last opponent pick before user turn is Pick 7',
);
eq(
  onClockAnticipationRes.opponentThreats[5].teamName,
  'Bravo',
  'Pick 7 team is Bravo (snake reverse)',
);

// Scenario 7: Strategy radar valuation reflects injury duration discounts & unranked fallbacks
const injuredStarWr = {
  id: 301,
  name: 'Injured Elite WR',
  pos: 'WR',
  team: 'MIA',
  bye: 6,
  dynSF: 5,
  red_sf_half: 5,
  adp: 5,
  score: 95.0, // Stale high score that must be recalculated
  injury: { status: 'Injured Reserve', returnDate: '2026-11-22' }, // 6 weeks -> 30% redraft penalty
};
const healthySolidWr = {
  id: 302,
  name: 'Healthy Solid WR',
  pos: 'WR',
  team: 'DET',
  bye: 5,
  dynSF: 15,
  red_sf_half: 15,
  adp: 15,
  score: 80.0,
  injury: null,
};
const customUnrankedWr = {
  id: 303,
  name: 'Custom Unranked WR',
  pos: 'WR',
  team: 'FA',
  score: 75.0, // Legitimate explicit fallback for player with no ranks
};

const radarInjuryRes = L.analyzeLiveDraftStrategy({
  teams: 4,
  rounds: 3,
  mode: 'snake',
  log: [],
  keepers: [],
  tradedPicks: {},
  mySlot: 1,
  currentPickNum: 1,
  teamNames: ['Alpha', 'Bravo', 'Charlie', 'Delta'],
  playersLookup: byIdLookup,
  rosterSlots: { qb: 1, rb: 2, wr: 2, te: 1, flex: 1, superflex: 0, k: 0, dst: 0, bench: 3 },
  availablePlayers: [injuredStarWr, healthySolidWr, customUnrankedWr],
  scoringSettings: { qbFormat: 'sf', scoring: 'half', blend: 0.1, asOf: '2026-10-11' },
});

const wrTargets = radarInjuryRes.targetsByPosition.WR;
assert(wrTargets && wrTargets.length >= 2, 'WR targets analyzed in strategy radar');
eq(
  wrTargets[0].name,
  'Healthy Solid WR',
  'Healthy WR with worse raw rank surpasses long-absent injured WR in strategy recommendations',
);
assert(
  wrTargets[0].score > wrTargets[1].score,
  'Healthy WR target score exceeds discounted score of injured star',
);
const customTarget = wrTargets.find((t) => t.name === 'Custom Unranked WR');
assert(customTarget != null, 'Custom unranked player included in targets');
eq(customTarget.score, 75.0, 'Custom unranked player preserves legitimate explicit score fallback');

// --- 8. Canonical Recommendation Scores, Format Precedence, and Stable Tie-Breaking ---
const candidateWr1 = Object.freeze({
  id: 401,
  name: 'Candidate Top WR',
  pos: 'WR',
  team: 'DET',
  bye: 5,
  dyn_sf: 1,
  red_sf_half: 1,
  adp: 3,
  score: 10.0, // Stale supplied score; format calculation must take precedence
});

const candidateWr4Injured = Object.freeze({
  id: 404,
  name: 'Candidate Injured WR',
  pos: 'WR',
  team: 'CIN',
  bye: 12,
  dyn_sf: 1,
  red_sf_half: 1,
  adp: 5,
  injury: { status: 'OUT', returnDate: '2026-10-29' },
});

const candidateWr2TiedA = Object.freeze({
  id: 402,
  name: 'Candidate Tied WR A',
  pos: 'WR',
  team: 'PHI',
  bye: 6,
  dyn_sf: null,
  red_sf_half: null,
  adp: 40,
  score: 80.0, // Unranked format fallback to explicit score
});

const candidateWr3TiedB = Object.freeze({
  id: 403,
  name: 'Candidate Tied WR B',
  pos: 'WR',
  team: 'DAL',
  bye: 7,
  dyn_sf: null,
  red_sf_half: null,
  adp: 40,
  score: 80.0, // Identical score to WR A, but appears later in input list
});

const canonicalStrategyRes = L.analyzeLiveDraftStrategy({
  teams: 4,
  rounds: 3,
  mode: 'snake',
  log: [],
  keepers: [],
  tradedPicks: {},
  mySlot: 1,
  currentPickNum: 1,
  teamNames: ['Alpha', 'Bravo', 'Charlie', 'Delta'],
  playersLookup: byIdLookup,
  rosterSlots: { qb: 1, rb: 2, wr: 2, te: 1, flex: 1, superflex: 0, k: 0, dst: 0, bench: 3 },
  availablePlayers: [candidateWr1, candidateWr4Injured, candidateWr2TiedA, candidateWr3TiedB],
  scoringSettings: { qbFormat: 'sf', scoring: 'half', blend: 0.5, asOf: '2026-10-15' },
});

const wrTargetsOrdered = canonicalStrategyRes.targetsByPosition.WR;
const recTargetsOrdered = canonicalStrategyRes.recommendedTargets;

// Exact ordered candidate IDs in positional targets: Top WR (100.0) -> Injured WR (93.8) -> Tied WR A (80.0) -> Tied WR B (80.0)
eq(
  wrTargetsOrdered.map((p) => p.id),
  [401, 404, 402, 403],
  'Positional targets preserve exact ranking order and stable tie precedence (A before B)',
);

// Exact scores in positional targets reflecting format precedence (100.0 vs stale 10.0) and calendar injury discount
eq(
  wrTargetsOrdered.map((p) => p.score),
  [100.0, 93.8, 80.0, 80.0],
  'Positional targets yield exact canonical scores under controlled scoring and injury asOf date',
);

// Exact ordered candidate IDs in recommended targets
eq(
  recTargetsOrdered.map((p) => p.id),
  [401, 404, 402, 403],
  'Recommended targets preserve exact ranking order and stable tie precedence matching positional targets',
);

// Exact scores in recommended targets verifying canonical score reuse without recomputation drift
eq(
  recTargetsOrdered.map((p) => p.score),
  [100.0, 93.8, 80.0, 80.0],
  'Recommended targets yield identical exact scores reused from canonical candidate valuation',
);
const success = finishSuite('Live Draft Strategy Radar & Opponent Threat Analysis');
if (!success) {
  process.exit(1);
}
