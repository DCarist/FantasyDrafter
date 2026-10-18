// Test suite for Multi-Format League Rankings, Scoring Models, and Prospect Evaluations
import { createRequire } from 'node:module';
import { assert, eq, finishSuite, printSuiteHeader, resetFailures } from './test-helper.mjs';

const require = createRequire(import.meta.url);
const L = require('../draft-logic.js');

resetFailures();
printSuiteHeader('Multi-Format Rankings & League Scoring Models');

// --- Mock Player Fixtures ---
const joshAllen = {
  name: 'Josh Allen',
  pos: 'QB',
  team: 'BUF',
  rookie: false,
  dynSF: 1.0,
  dyn1QB: 22.0,
  red_1qb_ppr: 27.0,
  red_1qb_half: 26.0,
  red_1qb_std: 22.0,
  red_sf_ppr: 1.0,
  red_sf_half: 1.0,
  red_sf_std: 1.0,
  redraft: 26.0,
  adp: 24.0,
};

const jamarrChase = {
  name: "Ja'Marr Chase",
  pos: 'WR',
  team: 'CIN',
  rookie: false,
  dynSF: 5.0,
  dyn1QB: 1.0,
  red_1qb_ppr: 1.0,
  red_1qb_half: 3.0,
  red_1qb_std: 2.0,
  red_sf_ppr: 6.0,
  red_sf_half: 9.0,
  red_sf_std: 10.0,
  redraft: 1.0,
  adp: 2.0,
};

const brockBowers = {
  name: 'Brock Bowers',
  pos: 'TE',
  team: 'LV',
  rookie: false,
  dynSF: 20.0,
  dyn1QB: 15.0,
  red_1qb_ppr: 18.0,
  red_1qb_half: 22.0,
  red_1qb_std: 25.0,
  red_sf_ppr: 30.0,
  red_sf_half: 32.0,
  red_sf_std: 35.0,
  redraft: 22.0,
  adp: 20.0,
};

const jeremiyahLove = {
  name: 'Jeremiyah Love',
  pos: 'RB',
  team: 'ARI',
  rookie: true,
  rookieRank: 1,
  dynSF: 24.0,
  dyn1QB: 11.0,
  red_1qb_ppr: 41.0,
  red_1qb_half: 41.0,
  red_1qb_std: 44.0,
  red_sf_ppr: 59.0,
  red_sf_half: 61.0,
  red_sf_std: 63.0,
  redraft: 41.0,
};

const fernandoMendoza = {
  name: 'Fernando Mendoza',
  pos: 'QB',
  team: 'LV',
  rookie: true,
  rookieRank: 8,
  dynSF: 53.0,
  dyn1QB: 113.0,
  red_1qb_ppr: 247.0,
  red_1qb_half: 250.0,
  red_1qb_std: 260.0,
  red_sf_ppr: 137.0,
  red_sf_half: 140.0,
  red_sf_std: 145.0,
  redraft: 247.0,
};

// 1. Format Constants & Supported Modes
assert(L.FORMAT_OPTIONS && typeof L.FORMAT_OPTIONS === 'object', 'FORMAT_OPTIONS exists');
assert(
  L.FORMAT_OPTIONS.scoring.ppr && L.FORMAT_OPTIONS.scoring.half && L.FORMAT_OPTIONS.scoring.std,
  'Includes PPR, Half-PPR, STD scoring modes',
);
assert(L.FORMAT_OPTIONS.qb.sf && L.FORMAT_OPTIONS.qb['1qb'], 'Includes Superflex and 1QB formats');

// 2. getDynastyRank
eq(L.getDynastyRank(joshAllen, 'sf'), 1.0, 'Josh Allen is #1 in Dynasty Superflex');
eq(L.getDynastyRank(joshAllen, '1qb'), 22.0, 'Josh Allen drops to #22 in Dynasty 1QB');
eq(L.getDynastyRank(jamarrChase, '1qb'), 1.0, "Ja'Marr Chase is #1 in Dynasty 1QB");
eq(L.getDynastyRank(jamarrChase, 'sf'), 5.0, "Ja'Marr Chase is #5 in Dynasty Superflex");

// 3. getRedraftRank (Scoring x QB Format)
eq(L.getRedraftRank(joshAllen, 'sf', 'ppr'), 1.0, 'Josh Allen SF PPR redraft rank is 1.0');
eq(L.getRedraftRank(joshAllen, '1qb', 'ppr'), 27.0, 'Josh Allen 1QB PPR redraft rank is 27.0');
eq(L.getRedraftRank(joshAllen, '1qb', 'std'), 22.0, 'Josh Allen 1QB Standard redraft rank is 22.0');
eq(L.getRedraftRank(jamarrChase, '1qb', 'ppr'), 1.0, "Ja'Marr Chase 1QB PPR redraft rank is 1.0");
eq(
  L.getRedraftRank(jamarrChase, '1qb', 'half'),
  3.0,
  "Ja'Marr Chase 1QB Half-PPR redraft rank is 3.0",
);
eq(
  L.getRedraftRank(jamarrChase, '1qb', 'std'),
  2.0,
  "Ja'Marr Chase 1QB Standard redraft rank is 2.0",
);
eq(L.getRedraftRank(jamarrChase, 'sf', 'ppr'), 6.0, "Ja'Marr Chase SF PPR redraft rank is 6.0");

// 4. computeFormatScore Calculations
const allenSFScore = L.computeFormatScore(joshAllen, {
  qbFormat: 'sf',
  scoring: 'half',
  blend: 0.6,
});
const allen1QBScore = L.computeFormatScore(joshAllen, {
  qbFormat: '1qb',
  scoring: 'half',
  blend: 0.6,
});
assert(
  allenSFScore > allen1QBScore + 10,
  'Josh Allen draft score is significantly higher in Superflex than 1QB',
);

const chase1QBScore = L.computeFormatScore(jamarrChase, {
  qbFormat: '1qb',
  scoring: 'ppr',
  blend: 0.6,
});
const chaseSFScore = L.computeFormatScore(jamarrChase, {
  qbFormat: 'sf',
  scoring: 'ppr',
  blend: 0.6,
});
assert(chase1QBScore > chaseSFScore, "Ja'Marr Chase score is higher in 1QB than Superflex");

// 5. TE Premium Multiplier
const bowersStandard = L.computeFormatScore(brockBowers, {
  qbFormat: 'sf',
  scoring: 'half',
  tePremium: false,
});
const bowersPremium = L.computeFormatScore(brockBowers, {
  qbFormat: 'sf',
  scoring: 'half',
  tePremium: true,
});
eq(
  Math.round(bowersPremium * 100),
  Math.round(bowersStandard * 1.08 * 100),
  'TE Premium applies exact 1.08x boost to TE score',
);

const chaseStandard = L.computeFormatScore(jamarrChase, {
  qbFormat: 'sf',
  scoring: 'half',
  tePremium: false,
});
const chasePremium = L.computeFormatScore(jamarrChase, {
  qbFormat: 'sf',
  scoring: 'half',
  tePremium: true,
});
eq(chaseStandard, chasePremium, 'TE Premium does not alter non-TE (WR) score');

// 6. Prospect / Rookie Evaluations
eq(L.getProspectRank(jeremiyahLove, '1qb'), 1, 'Jeremiyah Love is #1 rookie rank in 1QB');
eq(
  L.getProspectRank(jeremiyahLove, 'sf'),
  24.0,
  'Jeremiyah Love resolves to #24 overall in Superflex dynasty',
);

eq(L.getProspectRank(fernandoMendoza, '1qb'), 8, 'Fernando Mendoza rookie draft rank is #8 in 1QB');
eq(
  L.getProspectRank(fernandoMendoza, 'sf'),
  53.0,
  'Fernando Mendoza resolves to #53 in Superflex dynasty (big jump for rookie QB)',
);

eq(L.getProspectRank(joshAllen, 'sf'), null, 'Non-rookie returns null for prospect rank');

// 7. Edge Cases & Null Boundaries
eq(L.getDynastyRank(null, 'sf'), null, 'Handles null player gracefully in getDynastyRank');
eq(L.getRedraftRank(null, '1qb', 'ppr'), null, 'Handles null player gracefully in getRedraftRank');
eq(L.computeFormatScore(null, {}), null, 'Handles null player gracefully in computeFormatScore');
eq(L.getProspectRank(null, 'sf'), null, 'Handles null player gracefully in getProspectRank');

// 8. Duration-Aware Injury Valuation & Component Discounts
const fixedAsOf = '2026-10-11';

// Base player with identical rank across dynasty and redraft
const testRbHealthy = {
  id: 501,
  pos: 'RB',
  dynSF: 20,
  red_sf_half: 20,
  injury: null,
};
const testRbOut1Wk = {
  id: 502,
  pos: 'RB',
  dynSF: 20,
  red_sf_half: 20,
  injury: { status: 'Out', returnDate: '2026-10-18' }, // 1 week
};
const testRbIr4Wk = {
  id: 503,
  pos: 'RB',
  dynSF: 20,
  red_sf_half: 20,
  injury: { status: 'Injured Reserve', returnDate: '2026-11-08' }, // 4 weeks
};

const healthyScore = L.computeFormatScore(testRbHealthy, {
  qbFormat: 'sf',
  scoring: 'half',
  blend: 0.5,
  asOf: fixedAsOf,
});
const out1WkScore = L.computeFormatScore(testRbOut1Wk, {
  qbFormat: 'sf',
  scoring: 'half',
  blend: 0.5,
  asOf: fixedAsOf,
});
const ir4WkScore = L.computeFormatScore(testRbIr4Wk, {
  qbFormat: 'sf',
  scoring: 'half',
  blend: 0.5,
  asOf: fixedAsOf,
});

assert(
  healthyScore > out1WkScore,
  'Healthy player scores higher than identical-rank 1-week OUT player',
);
assert(
  out1WkScore > ir4WkScore,
  '1-week OUT player scores higher than identical-rank 4-week IR player',
);

// Dynasty reduction is exactly 25% of redraft reduction
const pureRedraftScore = L.computeFormatScore(testRbOut1Wk, {
  qbFormat: 'sf',
  scoring: 'half',
  blend: 0.0,
  asOf: fixedAsOf,
});
const pureDynastyScore = L.computeFormatScore(testRbOut1Wk, {
  qbFormat: 'sf',
  scoring: 'half',
  blend: 1.0,
  asOf: fixedAsOf,
});
const baseCompScore = L.computeFormatScore(testRbHealthy, {
  qbFormat: 'sf',
  scoring: 'half',
  blend: 0.0,
  asOf: fixedAsOf,
});

const redraftDiff = baseCompScore - pureRedraftScore;
const dynastyDiff = baseCompScore - pureDynastyScore;
eq(
  Math.round(dynastyDiff * 1000) / 1000,
  Math.round(redraftDiff * 0.25 * 1000) / 1000,
  'Dynasty injury discount is exactly 25% of redraft injury discount',
);

// Missing component fallback receives available component penalty directly
const dynastyOnlyInjured = {
  id: 504,
  pos: 'WR',
  dynSF: 15,
  injury: { status: 'Injured Reserve', returnDate: '2026-11-08' }, // 4 weeks -> 5% dynasty penalty
};
const dynastyOnlyHealthy = {
  id: 505,
  pos: 'WR',
  dynSF: 15,
  injury: null,
};
const dynOnlyScoreInjured = L.computeFormatScore(dynastyOnlyInjured, {
  qbFormat: 'sf',
  scoring: 'half',
  blend: 0.5,
  asOf: fixedAsOf,
});
const dynOnlyScoreHealthy = L.computeFormatScore(dynastyOnlyHealthy, {
  qbFormat: 'sf',
  scoring: 'half',
  blend: 0.5,
  asOf: fixedAsOf,
});
eq(
  Math.round(dynOnlyScoreInjured * 100) / 100,
  Math.round(dynOnlyScoreHealthy * (1 - 0.05) * 100) / 100,
  'Missing redraft rank receives dynasty penalty directly without blend distortion',
);

const redraftOnlyInjured = {
  id: 506,
  pos: 'WR',
  red_sf_half: 15,
  injury: { status: 'Injured Reserve', returnDate: '2026-11-08' }, // 4 weeks -> 20% redraft penalty
};
const redraftOnlyHealthy = {
  id: 507,
  pos: 'WR',
  red_sf_half: 15,
  injury: null,
};
const redOnlyScoreInjured = L.computeFormatScore(redraftOnlyInjured, {
  qbFormat: 'sf',
  scoring: 'half',
  blend: 0.5,
  asOf: fixedAsOf,
});
const redOnlyScoreHealthy = L.computeFormatScore(redraftOnlyHealthy, {
  qbFormat: 'sf',
  scoring: 'half',
  blend: 0.5,
  asOf: fixedAsOf,
});
eq(
  Math.round(redOnlyScoreInjured * 100) / 100,
  Math.round(redOnlyScoreHealthy * (1 - 0.2) * 100) / 100,
  'Missing dynasty rank receives redraft penalty directly without blend distortion',
);

// Better raw-ranked long-absence player drops below worse raw-ranked healthy player by default score
const starWithLongAbsence = {
  id: 508,
  pos: 'WR',
  dynSF: 10,
  red_sf_half: 10,
  injury: { status: 'Injured Reserve', returnDate: '2026-11-22' }, // 6 weeks -> 30% redraft penalty
};
const healthyLesserPlayer = {
  id: 509,
  pos: 'WR',
  dynSF: 16,
  red_sf_half: 16,
  injury: null,
};
const starScore = L.computeFormatScore(starWithLongAbsence, {
  qbFormat: 'sf',
  scoring: 'half',
  blend: 0.2,
  asOf: fixedAsOf,
});
const lesserScore = L.computeFormatScore(healthyLesserPlayer, {
  qbFormat: 'sf',
  scoring: 'half',
  blend: 0.2,
  asOf: fixedAsOf,
});
assert(
  lesserScore > starScore,
  'Worse raw-rank healthy player scores higher in redraft-heavy blend than better raw-rank player with long absence',
);

// Raw rank properties remain strictly untouched on player object
eq(starWithLongAbsence.dynSF, 10, 'Source dynSF rank remains strictly immutable');
eq(starWithLongAbsence.red_sf_half, 10, 'Source red_sf_half rank remains strictly immutable');

const success = finishSuite('Multi-Format Rankings & League Scoring Models');
if (!success) {
  process.exit(1);
}
