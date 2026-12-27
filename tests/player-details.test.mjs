// Test Suite for Player Details Intelligence Dossier
// Covers: Backend Dossier Engine, 18-Week Schedules, 2026 Game Logs & Stats,
// Depth Chart Unit Rooms, Defensive Matchup Rankings, Multi-League Portfolio Matrix,
// and Frontend Dossier Modal Rendering & Tab Navigation.

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import vm from 'node:vm';
import {
  assert,
  createTempFixture,
  eq,
  finishSuite,
  printSuiteHeader,
  resetFailures,
  runPythonJson,
} from './test-helper.mjs';

const require = createRequire(import.meta.url);
const draftLogic = require('../draft-logic.js');

resetFailures();
printSuiteHeader('Player Details Intelligence Dossier & Matchup Engine');

const { dir: tempDir, cleanup: cleanupTempDir } = createTempFixture('fantasy-player-details-');
const TEST_DB = join(tempDir, 'dossier.db');
try {
  const pyRunner = (script) => runPythonJson(script, { env: { TEST_DB } });

  // ----------------------------------------------------------------------------
  // 1. Pipeline Initialization & Database Schema
  // ----------------------------------------------------------------------------
  const initScript = `
import json, sys, os
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr
from scripts import espn_client as ec

# Controlled mock transport for deterministic offline fixture
class MockResponse:
    def __init__(self, data):
        self._data = data.encode("utf-8") if isinstance(data, str) else data
    def read(self):
        return self._data
    def decode(self, enc="utf-8"):
        return self._data.decode(enc)
    def __enter__(self):
        return self
    def __exit__(self, *args):
        pass

fixture_stats = {
    "4892": {
        "pass_yd": 216.0, "pass_td": 1.0, "pass_att": 35.0, "pass_cmp": 24.0,
        "rush_yd": 15.0, "rush_td": 0.0, "rush_att": 2.0, "rec_tgt": 0.0, "rec": 0.0,
        "rec_yd": 0.0, "rec_td": 0.0, "rec_air_yd": 0.0, "rec_yar": 0.0,
        "pts_ppr": 18.5, "pts_half_ppr": 15.5, "pts_std": 12.5,
        "off_snp": 57.0, "tm_off_snp": 57.0, "gp": 1, "pos_rank_ppr": 12
    },
    "9228": {
        "pass_yd": 361.0, "pass_td": 3.0, "pass_att": 35.0, "pass_cmp": 24.0,
        "rush_yd": 15.0, "rush_td": 0.0, "rush_att": 2.0, "rec_tgt": 0.0, "rec": 0.0,
        "rec_yd": 0.0, "rec_td": 0.0, "rec_air_yd": 0.0, "rec_yar": 0.0,
        "pts_ppr": 32.4, "pts_half_ppr": 29.4, "pts_std": 26.4,
        "off_snp": 61.0, "tm_off_snp": 68.0, "gp": 1, "pos_rank_ppr": 3
    },
    "6786": {
        "pass_yd": 0.0, "pass_td": 0.0, "pass_att": 0.0, "pass_cmp": 0.0,
        "rush_yd": 15.0, "rush_td": 0.0, "rush_att": 2.0, "rec_tgt": 9.0, "rec": 6.0,
        "rec_yd": 85.0, "rec_td": 1.0, "rec_air_yd": 65.0, "rec_yar": 20.0,
        "pts_ppr": 25.4, "pts_half_ppr": 22.4, "pts_std": 19.4,
        "off_snp": 47.0, "tm_off_snp": 58.0, "gp": 1, "pos_rank_ppr": 6
    },
    "11632": {
        "pass_yd": 0.0, "pass_td": 0.0, "pass_att": 0.0, "pass_cmp": 0.0,
        "rush_yd": 15.0, "rush_td": 0.0, "rush_att": 2.0, "rec_tgt": 9.0, "rec": 6.0,
        "rec_yd": 85.0, "rec_td": 1.0, "rec_air_yd": 65.0, "rec_yar": 20.0,
        "pts_ppr": 16.2, "pts_half_ppr": 13.2, "pts_std": 10.2,
        "off_snp": 45.0, "tm_off_snp": 55.0, "gp": 1, "pos_rank_ppr": 18
    },
    "8150": {
        "pass_yd": 0.0, "pass_td": 0.0, "pass_att": 0.0, "pass_cmp": 0.0,
        "rush_yd": 50.0, "rush_td": 1.0, "rush_att": 15.0, "rec_tgt": 3.0, "rec": 2.0,
        "rec_yd": 20.0, "rec_td": 0.0, "rec_air_yd": 5.0, "rec_yar": 15.0,
        "pts_ppr": 22.1, "pts_half_ppr": 19.1, "pts_std": 16.1,
        "off_snp": 50.0, "tm_off_snp": 60.0, "gp": 1, "pos_rank_ppr": 4
    },
}

# Use a complete controlled identity fixture, never an ignored workstation cache.
mgr._SLEEPER_PLAYERS_CACHE = {
    "4892": {"full_name": "Baker Mayfield", "position": "QB", "team": "TB"},
    "9228": {"full_name": "Bryce Young", "position": "QB", "team": "CAR"},
    "6786": {"full_name": "CeeDee Lamb", "position": "WR", "team": "DAL"},
    "11632": {"full_name": "Malik Nabers", "position": "WR", "team": "NYG"},
    "8150": {"full_name": "Kyren Williams", "position": "RB", "team": "LAR"},
}

def mock_urlopen(req, *args, **kwargs):
    url = req.full_url if hasattr(req, "full_url") else str(req)
    if "/stats/nfl/regular/2026/1" in url or "/stats/nfl/regular/2026/2" in url:
        return MockResponse(json.dumps(fixture_stats))
    if "/state/nfl" in url:
        return MockResponse(json.dumps({"season": "2026", "season_type": "regular", "week": 2}))
    raise OSError(f"Unhandled mock url: {url}")

def offline_feed(*args, **kwargs):
    raise OSError("offline test fixture")

ec.fetch_espn_json = offline_feed
mgr.urllib.request.urlopen = mock_urlopen
mgr.init_db(os.environ["TEST_DB"])
mgr.seed_demo_data(db_path=os.environ["TEST_DB"])

# Sync baseline NFL schedules and weekly stats
sched_count = mgr.sync_nfl_schedules(season=2026, db_path=os.environ["TEST_DB"])
logs_count = mgr.sync_nfl_weekly_stats(season=2026, weeks=[1, 2], db_path=os.environ["TEST_DB"])
def_count = mgr.calculate_defensive_rankings(season=2026, db_path=os.environ["TEST_DB"])

conn = mgr.get_db_connection(os.environ["TEST_DB"])
cur = conn.cursor()
cur.execute("SELECT COUNT(*) FROM nfl_team_schedules")
total_sched = cur.fetchone()[0]
cur.execute("SELECT COUNT(*) FROM player_game_logs")
total_logs = cur.fetchone()[0]
cur.execute("SELECT COUNT(*) FROM defensive_rankings")
total_def = cur.fetchone()[0]
# Simulate explicit last-known schedule metadata from an external store writer.
# The unavailable source must not be treated as evidence of a real matchup or bye.
schedule = json.loads(cur.execute(
    "SELECT schedule_json FROM nfl_team_schedules WHERE season=2026 AND team='TB'"
).fetchone()[0])
schedule[2].update({"opponent": "BUF", "home_away": "home", "status": "Scheduled"})
schedule[6].update({"opponent": "BYE", "status": "BYE"})
conn.execute(
    "UPDATE nfl_team_schedules SET schedule_json=? WHERE season=2026 AND team='TB'",
    (json.dumps(schedule),),
)
conn.commit()
conn.close()
qb_dossier = mgr.get_player_details("Baker Mayfield", db_path=os.environ["TEST_DB"])
wr_dossier = mgr.get_player_details("CeeDee Lamb", db_path=os.environ["TEST_DB"])
allen_port = mgr.get_player_details("Josh Allen", db_path=os.environ["TEST_DB"])["portfolio"]
bryce_port = mgr.get_player_details("Bryce Young", db_path=os.environ["TEST_DB"])["portfolio"]

print(json.dumps({
    "total_sched": total_sched,
    "total_logs": total_logs,
    "total_def": total_def,
    "qb": qb_dossier,
    "wr": wr_dossier,
    "portfolio": {"allen_port": allen_port, "bryce_port": bryce_port}
}))
`;

  const res1 = pyRunner(initScript);
  assert(res1.total_sched === 32, 'NFL schedules contains rows for all 32 teams');
  eq(res1.total_logs, 10, 'Five seeded players have game logs for both fixture weeks');
  eq(res1.total_def, 32 * 4, 'Defensive rankings cover every team and position');

  // ----------------------------------------------------------------------------
  // 2. QB Dossier Engine (Baker Mayfield)
  // ----------------------------------------------------------------------------
  const qbDossier = res1.qb;
  eq(qbDossier.player.name, 'Baker Mayfield', 'Dossier player name matches');
  eq(qbDossier.player.pos, 'QB', 'Dossier player pos matches');
  eq(qbDossier.player.team, 'TB', 'Dossier player NFL team is TB');
  assert(qbDossier.player.bye != null, 'Player bye week exists');

  // Verify Game Logs
  assert(Array.isArray(qbDossier.game_logs), 'Game logs is an array');
  assert(qbDossier.game_logs.length >= 2, 'Has at least 2 weekly game logs (W1, W2)');
  const w1 = qbDossier.game_logs.find((g) => g.week === 1);
  assert(w1 != null, 'Week 1 game log found');
  assert(w1.snaps > 0, 'Week 1 snaps recorded');
  assert(w1.snap_pct > 0, 'Week 1 snap pct recorded');
  assert(w1.fantasy_pts_ppr > 0, 'Week 1 fantasy points recorded');
  assert(w1.stats != null, 'Week 1 detailed stats object exists');
  assert(w1.stats.pass_att != null, 'Pass attempts recorded');
  assert(w1.stats.pass_yd != null, 'Pass yards recorded');

  // Verify Season Summary
  const qbSummary = qbDossier.season_summary;
  assert(qbSummary.games_played >= 2, 'Summary games played >= 2');
  assert(qbSummary.total_snaps > 0, 'Summary total snaps > 0');
  assert(qbSummary.avg_snap_pct > 0, 'Summary avg snap pct > 0');
  assert(qbSummary.pts_ppr_total > 0, 'Summary PPR total points > 0');
  assert(qbSummary.pts_ppr_avg > 0, 'Summary PPR average points > 0');
  assert(qbSummary.pass_yd_total > 0, 'Summary total passing yards > 0');

  // Verify Next Matchup Card
  const nextM = qbDossier.next_matchup;
  assert(nextM != null, 'Next matchup card generated');
  eq(nextM.week, 3, 'Next matchup is Week 3');
  assert(nextM.opponent && nextM.opponent !== 'BYE', 'Next matchup has valid opponent');
  assert(['home', 'away'].includes(nextM.home_away), 'Next matchup specifies home or away');
  assert(nextM.defensive_rank != null, 'Defensive ranking attached to next matchup');
  assert(
    nextM.defensive_rank.rank >= 1 && nextM.defensive_rank.rank <= 32,
    'Defensive rank between 1 and 32',
  );
  assert(
    ['favorable', 'neutral', 'tough'].includes(nextM.defensive_rank.tier),
    'Defensive tier valid',
  );

  // Verify Official Depth Chart Room
  const depth = qbDossier.depth_chart;
  assert(depth != null, 'Depth chart data generated');
  eq(depth.team, 'TB', 'Depth chart team matches TB');
  eq(depth.pos, 'QB', 'Depth chart pos matches QB');
  eq(depth.my_rank, 1, 'Baker Mayfield is QB1 on depth chart');
  assert(Array.isArray(depth.players) && depth.players.length >= 1, 'Depth chart contains players');
  assert(depth.handcuff_note && depth.handcuff_note.length > 5, 'Handcuff analysis note generated');

  // Verify 18-Week Schedule
  const sched = qbDossier.schedule;
  assert(Array.isArray(sched), 'Schedule is an array');
  eq(sched.length, 18, 'Schedule contains exactly 18 weeks');
  eq(sched[6].opponent, 'BYE', 'Dossier retains the explicitly cached bye week');

  // Verify Research Links
  const links = qbDossier.links;
  assert(links.espn.includes('espn.com'), 'ESPN link generated');
  assert(links.sleeper.includes('sleeper.com'), 'Sleeper link generated');
  assert(links.fantasypros.includes('fantasypros.com'), 'FantasyPros link generated');
  assert(links.pfr.includes('pro-football-reference.com'), 'PFR link generated');

  // ----------------------------------------------------------------------------
  // 3. WR / Skill Player Dossier Engine (CeeDee Lamb)
  // ----------------------------------------------------------------------------
  const wrDossier = res1.wr;
  eq(wrDossier.player.name, 'CeeDee Lamb', 'CeeDee Lamb name matches');
  eq(wrDossier.player.pos, 'WR', 'CeeDee Lamb pos is WR');
  eq(wrDossier.player.team, 'DAL', 'CeeDee Lamb team is DAL');

  // WR game logs should include receiving targets, catches, air yards, and YAC
  assert(wrDossier.game_logs.length >= 2, 'CeeDee Lamb has >= 2 game logs');
  const cdW1 = wrDossier.game_logs[0];
  assert(cdW1.stats.rec_tgt != null, 'WR log tracks targets');
  assert(cdW1.stats.rec != null, 'WR log tracks receptions');
  assert(cdW1.stats.rec_yd != null, 'WR log tracks receiving yards');
  assert(wrDossier.season_summary.rec_tgt_total != null, 'WR summary tracks targets');

  // ----------------------------------------------------------------------------
  // 4. Multi-League Portfolio Cross-Referencing
  // ----------------------------------------------------------------------------
  const portRes = res1.portfolio;
  assert(
    portRes.allen_port.rostered.length > 0,
    'Josh Allen is correctly marked rostered in user league',
  );
  eq(portRes.allen_port.rostered[0].platform, 'sleeper', 'Rostered platform is Sleeper');
  assert(
    portRes.bryce_port.waivers.length > 0,
    'Bryce Young is correctly listed in available waivers pool',
  );

  // ----------------------------------------------------------------------------
  // 5. Frontend Sandbox & UI Modal Rendering
  // ----------------------------------------------------------------------------
  const setupSandbox = () => {
    const elements = {};
    const createElement = (id, tag = 'div') => {
      const el = {
        id,
        tagName: tag.toUpperCase(),
        style: {},
        dataset: {},
        listeners: {},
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
        innerHTML: '',
        className: '',
        value: '',
        focus() {},
        setAttribute: () => {},
        getAttribute: () => null,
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
        appendChild: () => {},
        remove() {
          if (this.parentNode && typeof this.parentNode.removeChild === 'function') {
            this.parentNode.removeChild(this);
          }
        },
      };
      elements[id] = el;
      return el;
    };

    const modalbox = createElement('playerModalbox');
    const overlay = createElement('playerOverlay');
    overlay.style.display = 'none';
    let modalHtml = '';
    Object.defineProperty(modalbox, 'innerHTML', {
      get: () => modalHtml,
      set(html) {
        modalHtml = html;
        const match = html.match(/<textarea id="waiver_note_textarea"[^>]*>([\s\S]*?)<\/textarea>/);
        if (match) {
          const textarea =
            elements.waiver_note_textarea || createElement('waiver_note_textarea', 'textarea');
          textarea.value = match[1]
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"')
            .replace(/&amp;/g, '&');
        }
      },
    });

    const headElements = [];
    const head = {
      appendChild(el) {
        headElements.push(el);
        el.parentNode = this;
        if (el.tagName === 'LINK') {
          queueMicrotask(() => {
            if (el.dataset) el.dataset.loaded = 'true';
            el.dispatchEvent('load');
          });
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

    const doc = {
      head,
      getElementById(id) {
        if (!elements[id]) {
          return createElement(id);
        }
        return elements[id];
      },
      querySelector(sel) {
        if (sel?.includes('css/manager-views.css')) {
          return headElements.find((e) => e.href?.includes('css/manager-views.css')) || null;
        }
        return null;
      },
      querySelectorAll() {
        return [];
      },
      createElement(tag) {
        return createElement(`mock_${Date.now()}_${Math.random()}`, tag);
      },
    };
    const win = {
      document: doc,
      localStorage: {
        _data: {},
        getItem(k) {
          return this._data[k] || null;
        },
        setItem(k, v) {
          this._data[k] = String(v);
        },
        removeItem(k) {
          delete this._data[k];
        },
      },
      fetch: async () => ({
        ok: true,
        json: async () => ({ ok: true }),
      }),
      inSeasonState: null,
      inSeasonManager: null,
      location: { reload: () => {} },
      setTimeout: (fn) => fn(),
      alert: () => {},
      confirm: () => true,
      URLSearchParams: globalThis.URLSearchParams,
      console: console,
      toggleWatchlist: draftLogic.toggleWatchlist,
      isWatched: draftLogic.isWatched,
      normalizeInjuryStatus: draftLogic.normalizeInjuryStatus,
      getInjuryAdjustment: draftLogic.getInjuryAdjustment,
      STATUS_CODE_MAP: draftLogic.STATUS_CODE_MAP,
      STATUS_ALIASES: draftLogic.STATUS_ALIASES,
      CANONICAL_STATUSES: draftLogic.CANONICAL_STATUSES,
      UNAVAILABLE_STATUSES: draftLogic.UNAVAILABLE_STATUSES,
      state: { watchlist: [101, 102], log: [{ overall: 1, playerId: 101 }] },
    };
    win.window = win;
    win.global = win;

    const context = vm.createContext(win);
    return { context, elements, modalbox, overlay };
  };

  const { context, elements, modalbox, overlay } = setupSandbox();

  // Load client state and UI scripts
  const stateCode = readFileSync(resolve('js/roster-manager-state.js'), 'utf-8');
  const uiCode = readFileSync(resolve('js/roster-manager-ui.js'), 'utf-8');

  vm.runInContext(stateCode, context);
  vm.runInContext(uiCode, context);
  const realFetchPlayerDetails = context.inSeasonManager.fetchPlayerDetails;

  // Mock fetchPlayerDetails to return qbDossier
  context.inSeasonManager.fetchPlayerDetails = async (playerName) => {
    if (playerName === 'Baker Mayfield') return qbDossier;
    if (playerName === 'CeeDee Lamb') return wrDossier;
    return null;
  };

  // Test openPlayerModal
  await context.openPlayerModal('Baker Mayfield');
  eq(overlay.style.display, 'flex', 'openPlayerModal shows the overlay');
  assert(overlay.classList.contains('show'), 'Overlay has "show" class');
  assert(
    modalbox.className.includes('player-dossier-modal'),
    'Modal has player-dossier-modal class',
  );
  assert(modalbox.innerHTML.includes('Baker Mayfield'), 'Modal header contains player name');
  assert(modalbox.innerHTML.includes('Next Matchup'), 'Default overview tab renders Next Matchup');
  assert(
    modalbox.innerHTML.includes('Passing Yards'),
    'Default overview tab renders QB KPI stat card',
  );

  // Test Tab Navigation: 2026 Game Logs
  context.setPlayerModalTab('logs');
  eq(context.inSeasonState.activePlayerModalTab, 'logs', 'Active tab set to logs');
  assert(modalbox.innerHTML.includes('Pass Yds'), 'Logs tab renders QB pass yards column');
  assert(modalbox.innerHTML.includes('Season Totals'), 'Logs tab renders season totals footer row');

  // Test Tab Navigation: Depth Chart
  context.setPlayerModalTab('depth');
  eq(context.inSeasonState.activePlayerModalTab, 'depth', 'Active tab set to depth');
  assert(
    modalbox.innerHTML.includes('TB Official QB Depth Chart'),
    'Depth tab renders team room title',
  );
  assert(
    modalbox.innerHTML.includes('Handcuff & Contingency Note'),
    'Depth tab renders handcuff note',
  );

  // Test Tab Navigation: Full Schedule
  context.setPlayerModalTab('schedule');
  eq(context.inSeasonState.activePlayerModalTab, 'schedule', 'Active tab set to schedule');
  assert(modalbox.innerHTML.includes('2026 Regular Season Schedule'), 'Schedule tab title renders');
  assert(modalbox.innerHTML.includes('W18'), 'Schedule grid renders through Week 18');

  // Test Tab Navigation: Portfolio Matrix
  context.setPlayerModalTab('portfolio');
  eq(context.inSeasonState.activePlayerModalTab, 'portfolio', 'Active tab set to portfolio');
  assert(
    modalbox.innerHTML.includes('Rostered on My Teams'),
    'Portfolio tab renders user squads header',
  );
  assert(
    modalbox.innerHTML.includes('Available on Free Agency'),
    'Portfolio tab renders waivers header',
  );

  // Test Tab Navigation: News & Research Links
  context.setPlayerModalTab('news');
  eq(context.inSeasonState.activePlayerModalTab, 'news', 'Active tab set to news');
  assert(modalbox.innerHTML.includes('ESPN Player Profile'), 'News tab renders ESPN link');
  assert(modalbox.innerHTML.includes('Pro-Football-Reference'), 'News tab renders PFR link');

  // 5b. Dossier Sourced News, Ownership Badges, and Localhost AI Summary Tests
  // ----------------------------------------------------------------------------
  qbDossier.portfolio = {
    rostered: [{ league_id: 'lg_1', league_name: 'Superflex Dynasty', slot: 'QB' }],
    waivers: [],
  };
  qbDossier.news = [
    {
      id: 101,
      player_name: 'Baker Mayfield',
      headline: 'Mayfield throws for 3 TDs against Lions',
      body: 'Mayfield completed 24 of 33 passes for 305 yards and three touchdowns in victory.',
      source: 'CBS Sports',
      source_url: 'https://www.cbssports.com/nfl/news/baker-mayfield-update',
      timestamp: '2026-09-24T14:30:00Z',
      impact: 'breaking',
      leagues: [{ id: 'lg_1', name: 'Superflex Dynasty', platform: 'sleeper', slot: 'QB' }],
    },
  ];
  context.renderPlayerDossierModal();

  assert(
    modalbox.innerHTML.includes('Mayfield throws for 3 TDs against Lions'),
    'News tab renders matched article headline',
  );
  assert(
    modalbox.innerHTML.includes('Mayfield completed 24 of 33 passes'),
    'News tab renders publisher excerpt body',
  );
  assert(
    modalbox.innerHTML.includes('href="https://www.cbssports.com/nfl/news/baker-mayfield-update"'),
    'News tab renders safe publisher link with valid HTTPS URL',
  );
  assert(
    modalbox.innerHTML.includes('CBS Sports'),
    'News tab renders publisher attribution source',
  );
  assert(
    modalbox.innerHTML.includes('Superflex Dynasty [QB]'),
    'News tab renders relevant league chip with slot',
  );
  assert(
    modalbox.innerHTML.includes('Rostered in Your Portfolio'),
    'Owned player displays rostered portfolio banner',
  );
  assert(
    modalbox.innerHTML.includes('Matched RSS News Reports'),
    'Dossier header labels Matched RSS News Reports rather than verified reports',
  );

  // Test origin badges: feed vs demo vs legacy
  qbDossier.news = [
    {
      id: 101,
      player_name: 'Baker Mayfield',
      headline: 'Mayfield throws for 3 TDs against Lions',
      body: 'Mayfield completed 24 of 33 passes for 305 yards and three touchdowns in victory.',
      source: 'CBS Sports',
      source_url: 'https://www.cbssports.com/nfl/news/baker-mayfield-update',
      timestamp: '2026-09-24T14:30:00Z',
      impact: 'breaking',
      origin: 'feed',
      leagues: [{ id: 'lg_1', name: 'Superflex Dynasty', platform: 'sleeper', slot: 'QB' }],
    },
    {
      id: 102,
      player_name: 'Baker Mayfield',
      headline: 'Simulated Trade Buzz',
      body: 'Generated blurb for demo simulation.',
      source: 'Demo Seed',
      source_url: '',
      timestamp: '2026-09-24T10:00:00Z',
      impact: 'info',
      origin: 'demo',
      leagues: [],
    },
    {
      id: 103,
      player_name: 'Baker Mayfield',
      headline: 'Legacy Unverified Note',
      body: 'Old unverified news blurb.',
      source: 'Legacy Store',
      source_url: '',
      timestamp: '2026-09-20T10:00:00Z',
      impact: 'info',
      origin: 'legacy',
      leagues: [],
    },
  ];
  context.renderPlayerDossierModal();

  assert(
    modalbox.innerHTML.includes('🧪 Demo News'),
    'Dossier renders visible Demo News badge on origin="demo" items',
  );
  assert(
    modalbox.innerHTML.includes('⚠️ Legacy / Unverified'),
    'Dossier renders visible Legacy / Unverified badge on origin="legacy" items',
  );
  assert(
    modalbox.innerHTML.includes('Matched RSS News Reports (3)'),
    'Dossier title reflects matched count and does not claim synthetic items are verified reports',
  );

  // Reset qbDossier news to single feed item for remaining tests
  qbDossier.news = [qbDossier.news[0]];
  context.renderPlayerDossierModal();

  // Test unowned player dossier does not claim ownership
  const unownedDossier = {
    player: { name: 'Unowned FreeAgent', pos: 'WR', team: 'FA', bye: null, ranks: {} },
    portfolio: { rostered: [], waivers: [] },
    news: [],
    links: {},
  };
  context.inSeasonState.activePlayerDetails = unownedDossier;
  context.renderPlayerDossierModal();
  assert(
    modalbox.innerHTML.includes('Free Agent / Unowned in Monitored Leagues'),
    'Unowned player does not claim ownership in news tab',
  );
  assert(
    !modalbox.innerHTML.includes('Rostered in Your Portfolio'),
    'Unowned player does not show rostered banner',
  );

  // Restore Baker Mayfield active dossier
  context.inSeasonState.activePlayerDetails = qbDossier;
  context.renderPlayerDossierModal();

  // Test AI toggle default-off: makes ZERO requests and displays raw news
  let aiSummaryCalls = 0;
  context.inSeasonManager.fetchPlayerNewsSummary = async () => {
    aiSummaryCalls++;
    return null;
  };
  eq(context.inSeasonState.newsAiEnabled, false, 'AI is disabled by default (default-off)');
  await context.openPlayerModal('Baker Mayfield', 'news');
  eq(aiSummaryCalls, 0, 'Disabled AI makes zero summary requests on opening news tab');
  assert(
    modalbox.innerHTML.includes('Localhost AI Summaries are Off'),
    'Dossier shows opt-in hint when AI is disabled',
  );
  assert(
    modalbox.innerHTML.includes('Mayfield throws for 3 TDs against Lions'),
    'Raw news reports remain fully visible and available when AI is disabled',
  );

  // Test AI enabled: fetches summary and renders cited pros/cons
  await context.inSeasonManager.toggleNewsAi(true);
  eq(context.inSeasonState.newsAiEnabled, true, 'AI enabled via toggleNewsAi');
  context.inSeasonManager.fetchPlayerNewsSummary = async (_pName) => {
    aiSummaryCalls++;
    return {
      status: 'ok',
      model: 'qwen3:1.7b',
      pros: [{ text: 'High passing volume in pass-first offense', article_ids: [101] }],
      cons: [{ text: 'Upcoming matchup against elite pass rush', article_ids: [101] }],
    };
  };
  delete qbDossier.ai_summary;
  delete qbDossier.ai_summary_loading;
  await context.loadPlayerNewsSummary('Baker Mayfield');
  eq(aiSummaryCalls, 1, 'Enabled AI requests summary when News tab loaded');
  assert(
    modalbox.innerHTML.includes('Local AI Intelligence (qwen3:1.7b)'),
    'Renders AI model identifier badge',
  );
  assert(
    modalbox.innerHTML.includes('High passing volume in pass-first offense'),
    'Renders AI-generated positive bullet',
  );
  assert(
    modalbox.innerHTML.includes('Upcoming matchup against elite pass rush'),
    'Renders AI-generated concern bullet',
  );
  assert(
    modalbox.innerHTML.includes('href="#dossier-story-101"'),
    'AI citation badge renders anchor link targeting raw story card',
  );
  assert(
    modalbox.innerHTML.includes('id="dossier-story-101"'),
    'Raw story card has id attribute matching AI citation anchor target',
  );
  assert(
    modalbox.innerHTML.includes('Mayfield throws for 3 TDs against Lions'),
    'Raw news reports remain present alongside AI summary',
  );

  // Test AI fallback on insufficient evidence
  qbDossier.ai_summary = { status: 'insufficient', model: 'qwen3:1.7b', pros: [], cons: [] };
  context.renderPlayerDossierModal();
  assert(
    modalbox.innerHTML.includes('Insufficient feed evidence'),
    'Renders insufficient evidence notice when summary lacks points',
  );
  assert(
    modalbox.innerHTML.includes('Mayfield throws for 3 TDs against Lions'),
    'Raw news remains visible during insufficient evidence fallback',
  );

  // Test AI fallback on no_news status
  qbDossier.ai_summary = { status: 'no_news', model: 'qwen3:1.7b', pros: [], cons: [] };
  context.renderPlayerDossierModal();
  assert(
    modalbox.innerHTML.includes('Insufficient feed evidence'),
    'no_news status renders insufficient feed evidence notice',
  );
  assert(
    !modalbox.innerHTML.includes('Local AI summary unavailable'),
    'no_news status does not render unavailable error banner',
  );

  // Test AI unavailable status (model offline / timeout)
  qbDossier.ai_summary = { status: 'unavailable', error: 'Ollama offline at 127.0.0.1:11434' };
  context.renderPlayerDossierModal();
  assert(
    modalbox.innerHTML.includes('Local AI summary unavailable'),
    'Unavailable status renders unavailable warning banner',
  );
  assert(
    modalbox.innerHTML.includes('Ollama offline at 127.0.0.1:11434'),
    'Unavailable status preserves exact error message',
  );
  assert(
    !modalbox.innerHTML.includes('Insufficient feed evidence'),
    'Unavailable status does not mask failure as insufficient evidence',
  );
  assert(
    modalbox.innerHTML.includes('Raw matched feed reports are shown below'),
    'Explains raw matched feed reports remain available during AI unavailability',
  );
  assert(
    modalbox.innerHTML.includes('Mayfield throws for 3 TDs against Lions'),
    'Raw news reports remain accessible during unavailable fallback',
  );

  // Test AI fallback on model error
  qbDossier.ai_summary = { status: 'error', error: 'Inference request timed out after 30s' };
  context.renderPlayerDossierModal();
  assert(
    modalbox.innerHTML.includes('Local AI summary unavailable'),
    'Renders unavailable banner on model error/timeout',
  );
  assert(
    modalbox.innerHTML.includes('Inference request timed out after 30s'),
    'Displays error detail in fallback banner',
  );
  assert(
    modalbox.innerHTML.includes('Mayfield throws for 3 TDs against Lions'),
    'Raw news reports remain accessible on error fallback',
  );
  // Test AI opt-out: clears cache, removes AI summary, calls server clear
  context.inSeasonState.playerDetailsCache['baker mayfield'] = { details: qbDossier };
  let clearEndpointCalled = false;
  context.inSeasonManager.saveLocalCache = () => {};
  context.fetch = async (url) => {
    if (url.includes('/api/manager/news/summaries/clear')) {
      clearEndpointCalled = true;
      return { ok: true, json: async () => ({ ok: true, cleared: 1 }) };
    }
    return { ok: true, json: async () => ({}) };
  };
  await context.inSeasonManager.toggleNewsAi(false);
  eq(context.inSeasonState.newsAiEnabled, false, 'AI disabled after opt-out');
  eq(qbDossier.ai_summary, undefined, 'Opt-out clears ai_summary from active player details');
  eq(
    Object.keys(context.inSeasonState.playerDetailsCache).length,
    0,
    'Opt-out invalidates playerDetailsCache',
  );
  assert(clearEndpointCalled, 'Opt-out calls clear summaries API endpoint');

  // Test race condition 1: In-flight AI request discarded when user opts out mid-flight
  await context.inSeasonManager.toggleNewsAi(true);
  eq(context.inSeasonState.newsAiEnabled, true, 'AI re-enabled for race test');
  delete qbDossier.ai_summary;
  delete qbDossier.ai_summary_loading;

  let resolveAiFetch;
  const heldPromise = new Promise((resolve) => {
    resolveAiFetch = resolve;
  });
  context.inSeasonManager.fetchPlayerNewsSummary = async () => heldPromise;

  const inFlightPromise = context.loadPlayerNewsSummary('Baker Mayfield');
  eq(qbDossier.ai_summary_loading, true, 'Request is marked loading in-flight');

  // User opts out mid-flight
  await context.inSeasonManager.toggleNewsAi(false);
  eq(context.inSeasonState.newsAiEnabled, false, 'User opted out mid-flight');

  // In-flight network request finishes now
  resolveAiFetch({
    status: 'ok',
    model: 'qwen3:1.7b',
    pros: [{ text: 'Stale summary that should be discarded', article_ids: [101] }],
    cons: [],
  });
  await inFlightPromise;

  eq(qbDossier.ai_summary, undefined, 'In-flight completion discarded after opt-out');
  eq(qbDossier.ai_summary_loading, false, 'Loading flag reset after discarded in-flight request');
  assert(
    !modalbox.innerHTML.includes('Stale summary that should be discarded'),
    'Discarded in-flight summary is never rendered after opt-out',
  );

  // Test race condition 2: In-flight AI request discarded when active player changes
  await context.inSeasonManager.toggleNewsAi(true);
  delete qbDossier.ai_summary;
  delete qbDossier.ai_summary_loading;

  let resolveMayfieldFetch;
  context.inSeasonManager.fetchPlayerNewsSummary = async (pName) => {
    if (pName === 'Baker Mayfield') {
      return new Promise((res) => {
        resolveMayfieldFetch = res;
      });
    }
    return { status: 'no_news', pros: [], cons: [] };
  };

  const mayfieldFlightPromise = context.loadPlayerNewsSummary('Baker Mayfield');

  // Active player details changes before Mayfield finishes
  const ceedeeDossier = {
    player: { name: 'CeeDee Lamb', pos: 'WR', team: 'DAL', bye: 7, ranks: {} },
    portfolio: { rostered: [], waivers: [] },
    news: [],
    links: {},
  };
  context.inSeasonState.activePlayerDetails = ceedeeDossier;
  context.setPlayerModalTab('news');

  // Now Mayfield request finishes
  resolveMayfieldFetch({
    status: 'ok',
    model: 'qwen3:1.7b',
    pros: [{ text: 'Mayfield pros that must not leak onto CeeDee', article_ids: [101] }],
    cons: [],
  });
  await mayfieldFlightPromise;

  eq(
    ceedeeDossier.ai_summary?.status,
    'no_news',
    'CeeDee Lamb receives own summary instead of Mayfield',
  );
  assert(
    !modalbox.innerHTML.includes('Mayfield pros that must not leak onto CeeDee'),
    'Cross-player summary leakage prevented by epoch/object guard',
  );

  // Reset AI state and active details
  await context.inSeasonManager.toggleNewsAi(false);
  context.inSeasonState.activePlayerDetails = qbDossier;

  // Test deferred summary then opt-out checks clear request occurs strictly after summary settles
  await context.inSeasonManager.toggleNewsAi(true);
  delete qbDossier.ai_summary;
  delete qbDossier.ai_summary_loading;

  let resolveDeferredSummary;
  let summarySettled = false;
  let clearOccurredAfterSettlement = false;

  context.fetch = async (url) => {
    if (url.includes('/api/manager/news/summary')) {
      return new Promise((resolve) => {
        resolveDeferredSummary = () => {
          summarySettled = true;
          resolve({
            ok: true,
            json: async () => ({
              ok: true,
              summary: { status: 'ok', pros: [{ text: 'Late pro', article_ids: [101] }], cons: [] },
            }),
          });
        };
      });
    }
    if (url.includes('/api/manager/news/summaries/clear')) {
      clearOccurredAfterSettlement = summarySettled;
      return { ok: true, json: async () => ({ ok: true, cleared: 1 }) };
    }
    return { ok: true, json: async () => ({ ok: true }) };
  };

  // Run real state implementation for deferred summary
  const stateCodeForDeferred = readFileSync(resolve('js/roster-manager-state.js'), 'utf-8');
  vm.runInContext(stateCodeForDeferred, context);
  context.inSeasonState.newsAiEnabled = true;
  context.inSeasonState.activePlayerDetails = qbDossier;

  const deferredPromise = context.inSeasonManager.fetchPlayerNewsSummary('Baker Mayfield');
  eq(summarySettled, false, 'Summary request is pending');

  const optOutPromise = context.inSeasonManager.toggleNewsAi(false);
  eq(context.inSeasonState.newsAiEnabled, false, 'Opt-out flips newsAiEnabled immediately');

  // Resolve the deferred summary
  resolveDeferredSummary();
  await deferredPromise;
  await optOutPromise;

  assert(
    clearOccurredAfterSettlement,
    'POST /api/manager/news/summaries/clear occurs strictly after in-flight summary settles',
  );
  eq(
    qbDossier.ai_summary,
    undefined,
    'Late summary response is not written to dossier after opt-out',
  );

  // Restore fetchPlayerDetails mock
  context.inSeasonManager.fetchPlayerDetails = async (playerName) => {
    if (playerName === 'Baker Mayfield') return qbDossier;
    if (playerName === 'CeeDee Lamb') return wrDossier;
    return null;
  };

  // Test transfer and refresh invalidation of playerDetailsCache
  context.fetch = async (url) => {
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
            provider_status: { fixture: { status: 'ok' } },
            items_ingested: 1,
          },
        }),
      };
    }
    if (url.includes('/api/manager/sync')) {
      return { ok: true, json: async () => ({ ok: true, sync: { rosters: 1 } }) };
    }
    if (url.includes('/api/manager/leagues/team')) {
      return { ok: true, json: async () => ({ ok: true, league: { id: 'lg_1' } }) };
    }
    if (url.includes('/api/manager/news')) {
      return { ok: true, json: async () => ({ ok: true, news: [], meta: {} }) };
    }
    if (url.includes('/api/manager/leagues')) {
      return { ok: true, json: async () => ({ ok: true, leagues: [] }) };
    }
    if (url.includes('/api/manager/roster')) {
      return { ok: true, json: async () => ({ ok: true, data: {} }) };
    }
    if (url.includes('/api/manager/waivers')) {
      return { ok: true, json: async () => ({ ok: true, waivers: [] }) };
    }
    if (url.includes('/api/manager/rankings')) {
      return { ok: true, json: async () => ({ ok: true, rankings: {} }) };
    }
    return { ok: true, json: async () => ({ ok: true }) };
  };

  // 1. News refresh invalidates dossier cache
  context.inSeasonState.playerDetailsCache['baker mayfield'] = { cached: true };
  await context.inSeasonManager.refreshNews(false);
  eq(
    Object.keys(context.inSeasonState.playerDetailsCache).length,
    0,
    'News refresh invalidates playerDetailsCache',
  );

  // 2. League sync invalidates dossier cache
  context.inSeasonState.playerDetailsCache['baker mayfield'] = { cached: true };
  await context.inSeasonManager.syncLeague('lg_1');
  eq(
    Object.keys(context.inSeasonState.playerDetailsCache).length,
    0,
    'League sync invalidates playerDetailsCache',
  );

  // 3. Setting league team invalidates dossier cache
  context.inSeasonState.playerDetailsCache['baker mayfield'] = { cached: true };
  await context.inSeasonManager.setLeagueTeam('lg_1', 'tm_1');
  eq(
    Object.keys(context.inSeasonState.playerDetailsCache).length,
    0,
    'Team selection change invalidates playerDetailsCache',
  );

  // Reset fetch to mock
  context.fetch = async () => ({ ok: true, json: async () => ({ ok: true }) });

  // Test Watchlist Toggle from Dossier with real manager transport and draft state loaded
  context.fetch = async (url, opts) => {
    if (url.includes('/api/manager/watchlist/toggle')) {
      const body = opts?.body ? JSON.parse(opts.body) : {};
      return {
        ok: true,
        json: async () => ({
          ok: true,
          player_name: body.player_name,
          is_watchlisted: true,
          note: body.note || '',
        }),
      };
    }
    return { ok: true, json: async () => ({ ok: true }) };
  };
  const draftWlBefore = [...context.state.watchlist];
  await context.toggleDossierWatchlist('Baker Mayfield');
  eq(
    context.state.watchlist,
    draftWlBefore,
    'Draft state watchlist is untouched by manager dossier watchlist toggle',
  );
  eq(context.state.log, [{ overall: 1, playerId: 101 }], 'Draft picks remain unchanged');
  eq(
    context.inSeasonState.watchlist['baker mayfield'],
    '',
    'Manager canonical key added to manager watchlist',
  );
  eq(
    context.inSeasonState.activePlayerDetails.player.is_watchlisted,
    true,
    'toggleDossierWatchlist updates player watchlist status to true',
  );
  assert(
    modalbox.innerHTML.includes('★') && modalbox.innerHTML.includes('primary'),
    'Dossier renders active starred watchlist button with primary class',
  );

  // Toggle off from dossier
  context.fetch = async (url, opts) => {
    if (url.includes('/api/manager/watchlist/toggle')) {
      const body = opts?.body ? JSON.parse(opts.body) : {};
      return {
        ok: true,
        json: async () => ({
          ok: true,
          player_name: body.player_name,
          is_watchlisted: false,
          note: '',
        }),
      };
    }
    return { ok: true, json: async () => ({ ok: true }) };
  };
  await context.toggleDossierWatchlist('Baker Mayfield');
  eq(
    context.state.watchlist,
    draftWlBefore,
    'Draft state watchlist remains untouched after toggle off',
  );
  eq(
    context.state.log,
    [{ overall: 1, playerId: 101 }],
    'Draft picks remain unchanged after removal',
  );
  eq(
    context.inSeasonState.watchlist['baker mayfield'],
    undefined,
    'Manager canonical key removed from manager watchlist',
  );
  eq(
    context.inSeasonState.activePlayerDetails.player.is_watchlisted,
    false,
    'toggleDossierWatchlist updates player watchlist status to false',
  );
  assert(
    modalbox.innerHTML.includes('☆') && !modalbox.innerHTML.includes('primary'),
    'Dossier renders unstarred watchlist button without primary class',
  );
  // Test Modal Close
  context.closePlayerModal();
  eq(overlay.style.display, 'none', 'closePlayerModal hides overlay');
  assert(!overlay.classList.contains('show'), 'closePlayerModal removes "show" class');

  // Test openPlayerNewsModal backwards compatibility alias
  await context.openPlayerNewsModal('Baker Mayfield');
  eq(overlay.style.display, 'flex', 'openPlayerNewsModal opens overlay');
  eq(
    context.inSeasonState.activePlayerModalTab,
    'news',
    'openPlayerNewsModal directly opens news tab',
  );
  context.closePlayerModal();

  // 6. Player Names with Apostrophes (Tre' Harris, De'Zhaun Stribling)
  // ----------------------------------------------------------------------------
  const treDossier = {
    player: {
      name: "Tre' Harris",
      pos: 'WR',
      team: 'LAC',
      bye: 7,
      ranks: { dynSF: 145, red_ppr: 174 },
      headshot_url: '',
    },
    next_matchup: {
      week: 3,
      opponent: 'KC',
      home_away: 'home',
      defensive_rank: { tier: 'favorable', label: 'Plus Matchup', points_allowed_avg: 32.5 },
    },
    season_summary: {
      games_played: 2,
      rec_total: 8,
      rec_tgt_total: 12,
      rec_yd_total: 115,
      rec_td_total: 1,
      pts_ppr_total: 25.5,
      pts_ppr_avg: 12.8,
    },
    game_logs: [
      {
        week: 1,
        opp: 'MIA',
        home_away: 'away',
        game_result: 'W',
        off_snp: 45,
        tm_off_snp: 65,
        snap_pct: 69.2,
        fantasy_pts_ppr: 14.2,
        stats: { rec: 5, rec_yd: 72, rec_td: 1 },
      },
    ],
    depth_chart: {
      team: 'LAC',
      pos: 'WR',
      players: [
        { name: "Tre' Harris", rank: 2, role: 'Depth #2', snaps: 95, snap_pct: 70.3 },
        { name: 'Quentin Johnston', rank: 1, role: 'Starter', snaps: 110, snap_pct: 81.5 },
      ],
      handcuff_note: 'Rotational target with high upside.',
    },
    schedule: [
      { week: 1, opponent: 'MIA', is_home: false, status: 'Final W 24-20', is_bye: false },
    ],
    portfolio: {
      rostered: [{ league_id: 'lg_1', league_name: 'Dynasty Championship', slot: 'WR2' }],
      waivers: [{ league_id: 'lg_2', league_name: 'Redraft Superflex' }],
    },
    news: [],
  };

  const dezhaunDossier = {
    player: {
      name: "De'Zhaun Stribling",
      pos: 'WR',
      team: 'SF',
      bye: 8,
      ranks: { dynSF: 140, red_ppr: 123 },
      headshot_url: '',
    },
    next_matchup: null,
    season_summary: {},
    game_logs: [],
    depth_chart: { team: 'SF', pos: 'WR', players: [], handcuff_note: '' },
    schedule: [],
    portfolio: { rostered: [], waivers: [] },
    news: [],
  };

  const origFetch = context.inSeasonManager.fetchPlayerDetails;
  context.inSeasonManager.fetchPlayerDetails = async (playerName) => {
    if (playerName === "Tre' Harris") return treDossier;
    if (playerName === "De'Zhaun Stribling") return dezhaunDossier;
    return origFetch(playerName);
  };

  // Test Team View Roster Row Escaping
  context.inSeasonState.rosterData = {
    team_name: 'Super Team',
    starters: [
      { name: "Tre' Harris", pos: 'WR', team: 'LAC', bye: 7, rank: 145, projected_score: 12.4 },
    ],
    bench: [
      {
        name: "De'Zhaun Stribling",
        pos: 'WR',
        team: 'SF',
        bye: 8,
        rank: 140,
        projected_score: 8.5,
      },
    ],
  };

  context.inSeasonState.currentView = 'team';
  context.renderManagerView();
  const containerEl = context.document.getElementById('manager_views_container');
  const teamHtml = containerEl.innerHTML;

  for (const name of ["Tre' Harris", "De'Zhaun Stribling"]) {
    const expectedEscaped = name.replace(/'/g, "\\'");
    assert(
      teamHtml.includes(`openPlayerModal('${expectedEscaped}')`),
      `Team view contains valid escaped onclick handler for ${name}`,
    );

    const onclickRegex = new RegExp(
      `onclick="(global\\.openPlayerModal\\('${expectedEscaped.replace(/\\/g, '\\\\')}'\\))"`,
    );
    const match = teamHtml.match(onclickRegex);
    assert(match != null, `Found onclick handler attribute for ${name}`);

    let calledWith = null;
    const originalOpen = context.global.openPlayerModal;
    context.global.openPlayerModal = (arg) => {
      calledWith = arg;
    };
    vm.runInContext(match[1], context);
    eq(
      calledWith,
      name,
      `onclick execution successfully calls openPlayerModal with uncorrupted name "${name}"`,
    );
    context.global.openPlayerModal = originalOpen;
  }

  // Test Waivers Table Escaping
  context.inSeasonState.waivers = [
    {
      name: "Tre' Harris",
      pos: 'WR',
      team: 'LAC',
      bye: 7,
      rank: 145,
      score: 68.5,
      is_watchlisted: false,
      available_in: [{ league_name: 'Dynasty Championship' }],
    },
  ];
  context.inSeasonState.currentView = 'waivers';
  context.renderManagerView();

  // Test openPlayerModal for Tre' Harris
  await context.openPlayerModal("Tre' Harris");
  eq(overlay.style.display, 'flex', "openPlayerModal shows overlay for Tre' Harris");

  // Test tab switching
  context.setPlayerModalTab('logs');
  eq(context.inSeasonState.activePlayerModalTab, 'logs', 'Switched to logs tab');

  context.setPlayerModalTab('depth');
  eq(context.inSeasonState.activePlayerModalTab, 'depth', 'Switched to depth tab');

  // R1 / Contract D: Depth chart injury badge rendering without object coercion
  context.inSeasonState.activePlayerDetails.depth_chart.players = [
    { name: "Tre' Harris", rank: 1, role: 'Starter', snaps: 110, snap_pct: 81.5, injury: null },
    {
      name: 'Hollywood Brown',
      rank: 2,
      role: 'Depth #2',
      snaps: 85,
      snap_pct: 60.0,
      injury: { status: 'Out', returnDate: '2026-10-18', detail: 'Hamstring' },
    },
    {
      name: 'DeVon Achane',
      rank: 3,
      role: 'Reserve',
      snaps: 40,
      snap_pct: 25.0,
      injury: { status: 'Injured Reserve' },
    },
    {
      name: 'Scalar Out Player',
      rank: 4,
      role: 'Depth #4',
      snaps: 20,
      snap_pct: 12.0,
      injury: 'Out',
    },
  ];
  context.setPlayerModalTab('depth');
  const depthHtml = modalbox.innerHTML;
  assert(
    !/\[object object\]/i.test(depthHtml),
    'Depth badges never coerce structured injury objects',
  );
  const depthBadges = [
    ...depthHtml.matchAll(
      /<span\b([^>]*\bclass="[^"]*\binjury-badge\b[^"]*"[^>]*)>([^<]*)<\/span>/g,
    ),
  ];
  eq(
    depthBadges.map((match) => match[2]),
    ['OUT', 'IR', 'OUT'],
    'Structured, long-form, and scalar injuries display canonical badges; healthy player has none',
  );
  const diagnosisTooltip = depthBadges[0]?.[1].match(/\btitle="([^"]*)"/)?.[1] || '';
  assert(
    diagnosisTooltip.includes('Hamstring') && diagnosisTooltip.includes('2026-10-18'),
    'The OUT badge retains diagnosis and return-date information',
  );

  // Contract D: Manager displayed rating discount tooltip from injury_adjustment metadata
  const previousView = context.inSeasonState.currentView;
  const previousWaivers = context.inSeasonState.waivers;
  const previousFilters = context.inSeasonState.waiverFilters;
  for (const [name, format, penalty] of [
    ['Injured Target', 'red_half', 20],
    ['Dynasty IR', 'dyn_sf', 5],
    ['Legacy SF IR', 'sf', 5],
    ['Legacy 1QB IR', '1qb', 5],
  ]) {
    context.inSeasonState.currentView = 'waivers';
    context.inSeasonState.waiverFilters = {
      format,
      pos: 'ALL',
      search: '',
      needsOnly: false,
      watchlistOnly: false,
    };
    context.inSeasonState.waivers = [
      {
        name,
        score: 65,
        format_key: format,
        injury_adjustment: {
          status: 'IR',
          estimatedWeeks: 4,
          redraftPenalty: 0.2,
          dynastyPenalty: 0.05,
        },
      },
    ];
    context.renderManagerView();
    const html = elements.manager_views_container.innerHTML;
    const row =
      [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)].find((match) =>
        match[1].includes(`<b>${name}</b>`),
      )?.[1] || '';
    const tooltip = row.match(/<td class="num" title="([^"]+)">/)?.[1] || '';
    assert(
      tooltip.includes('IR') && tooltip.includes('4'),
      `${name} rating explains status and duration`,
    );
    assert(tooltip.includes(`-${penalty}%`), `${name} rating explains the format-specific penalty`);
  }

  for (const [name, format, expectedText] of [
    ['Season-Ending Redraft', 'red_ppr', '-90%'],
    ['Season-Ending Dynasty', 'dyn_sf', '-15% (dynasty attenuated)'],
  ]) {
    context.inSeasonState.currentView = 'waivers';
    context.inSeasonState.waiverFilters = {
      format,
      pos: 'ALL',
      search: '',
      needsOnly: false,
      watchlistOnly: false,
      hideUnavailable: false,
    };
    context.inSeasonState.waivers = [
      {
        name,
        score: 10,
        format_key: format,
        injury_adjustment: {
          status: 'IR',
          estimatedWeeks: 8,
          outForSeason: true,
          redraftPenalty: 0.9,
          dynastyPenalty: 0.15,
        },
      },
    ];
    context.renderManagerView();
    const html = elements.manager_views_container.innerHTML;
    const row =
      [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)].find((match) =>
        match[1].includes(`<b>${name}</b>`),
      )?.[1] || '';
    const tooltip = row.match(/<td class="num" title="([^"]+)">/)?.[1] || '';
    assert(
      tooltip.includes('IR') && tooltip.includes('Out for season'),
      `${name} rating tooltip displays Out for season`,
    );
    assert(tooltip.includes(expectedText), `${name} rating tooltip displays ${expectedText}`);
  }
  context.inSeasonState.currentView = previousView;
  context.inSeasonState.waivers = previousWaivers;
  context.inSeasonState.waiverFilters = previousFilters;

  // Test real manager watchlist toggling for Tre' Harris
  context.fetch = async (url, opts) => {
    if (url.includes('/api/manager/watchlist/toggle')) {
      const body = opts?.body ? JSON.parse(opts.body) : {};
      return {
        ok: true,
        json: async () => ({
          ok: true,
          player_name: body.player_name,
          is_watchlisted: true,
          note: body.note || '',
        }),
      };
    }
    if (url.includes('/api/manager/watchlist/note')) {
      const body = opts?.body ? JSON.parse(opts.body) : {};
      return {
        ok: true,
        json: async () => ({
          ok: true,
          player_name: body.player_name,
          note: body.note || '',
        }),
      };
    }
    return { ok: true, json: async () => ({ ok: true }) };
  };
  await context.toggleDossierWatchlist("Tre' Harris");
  assert(
    context.inSeasonState.activePlayerDetails.player.is_watchlisted,
    "toggleDossierWatchlist toggles Tre' Harris watchlist status to true",
  );
  eq(
    context.inSeasonState.watchlist['tre harris'],
    '',
    "Tre' Harris stored under exact canonical key 'tre harris'",
  );

  // Test openPlayerModal for De'Zhaun Stribling
  await context.openPlayerModal("De'Zhaun Stribling");
  eq(overlay.style.display, 'flex', "openPlayerModal shows overlay for De'Zhaun Stribling");
  context.closePlayerModal();

  // Test Waiver Note Modal for Tre' Harris with real manager implementation
  await context.openWaiverNoteModal("Tre' Harris");
  eq(overlay.style.display, 'flex', 'openWaiverNoteModal opens overlay');
  assert(overlay.classList.contains('show'), 'openWaiverNoteModal adds show class');

  elements.waiver_note_textarea.value = 'High priority waiver stash';
  await context.saveWaiverNote("Tre' Harris");
  eq(overlay.style.display, 'none', 'saveWaiverNote closes overlay');
  assert(!overlay.classList.contains('show'), 'saveWaiverNote removes show class');
  eq(
    context.inSeasonState.watchlist['tre harris'],
    'High priority waiver stash',
    "Watchlist note saved for Tre' Harris under canonical key",
  );

  // Reopen note modal and verify retrieved value
  await context.openWaiverNoteModal("Tre' Harris");
  eq(
    elements.waiver_note_textarea.value,
    'High priority waiver stash',
    'Reopening waiver note modal retrieves note using canonical key',
  );
  context.closePlayerModal();

  // ----------------------------------------------------------------------------
  // 7. R04 Canonical Notes, Punctuation/Suffix Names & Legacy Migration
  // ----------------------------------------------------------------------------
  const canonicalTestNames = [
    { raw: 'Baker Mayfield', expectedKey: 'baker mayfield', note: 'QB starter' },
    { raw: "Tre' Harris", expectedKey: 'tre harris', note: 'WR sleeper' },
    { raw: 'Amon-Ra St. Brown', expectedKey: 'amonra st brown', note: 'Elite slot target' },
    { raw: 'Marvin Harrison Jr.', expectedKey: 'marvin harrison', note: 'Dynasty centerpiece' },
    {
      raw: 'De’Zhaun Stribling',
      expectedKey: 'dezhaun stribling',
      note: 'Unicode apostrophe test',
    },
  ];
  context.inSeasonManager.fetchPlayerDetails = realFetchPlayerDetails;
  const noteTransport = context.fetch;
  context.fetch = async (url, opts) => {
    if (url.includes('/api/manager/player/details')) {
      const { name } = JSON.parse(opts.body);
      return {
        ok: true,
        json: async () => ({
          ok: true,
          details: { ...qbDossier, player: { ...qbDossier.player, name } },
        }),
      };
    }
    return noteTransport(url, opts);
  };

  for (const item of canonicalTestNames) {
    context.inSeasonState.waivers = [{ name: item.raw, pos: 'WR', score: 70, need_matches: [] }];
    await context.openWaiverNoteModal(item.raw);
    elements.waiver_note_textarea.value = item.note;
    await context.saveWaiverNote(item.raw);
    eq(
      context.inSeasonState.watchlist[item.expectedKey],
      item.note,
      `saveWatchlistNote saves ${item.raw} under canonical key "${item.expectedKey}"`,
    );

    // Open note modal and verify textarea and modal HTML
    await context.openWaiverNoteModal(item.raw);
    eq(
      elements.waiver_note_textarea.value,
      item.note,
      `openWaiverNoteModal retrieves note for ${item.raw} under canonical key`,
    );
    assert(
      modalbox.innerHTML.includes(item.note),
      `openWaiverNoteModal renders note in modal HTML for ${item.raw}`,
    );
    context.closePlayerModal();

    context.renderManagerView();
    assert(
      containerEl.innerHTML.includes(item.note),
      `Waivers row renders note chip for ${item.raw}`,
    );
    await context.openPlayerModal(item.raw);
    eq(
      context.inSeasonState.activePlayerDetails.player.name,
      item.raw,
      'Dossier opens the noted player',
    );
    assert(modalbox.innerHTML.includes('★'), 'Dossier uses canonical manager watchlist entry');
    context.closePlayerModal();

    // Verify agreement with persisted cache
    const persisted = JSON.parse(
      context.localStorage.getItem('fantasy_drafter_in_season_latest_cache') || '{}',
    );
    eq(
      persisted.watchlist?.[item.expectedKey],
      item.note,
      `Persisted cache agrees on note for ${item.raw} under canonical key`,
    );
  }

  // Legacy migration: recognized old key migrates
  context.inSeasonState.watchlist.treharris = 'Historic Tre alphanumeric note';
  delete context.inSeasonState.watchlist['tre harris'];
  const migrated1 = context.inSeasonManager.migrateWatchlistNotes(["Tre' Harris"]);
  eq(migrated1, 1, 'migrateWatchlistNotes migrates 1 recognized key');
  eq(
    context.inSeasonState.watchlist['tre harris'],
    'Historic Tre alphanumeric note',
    'Recognized old alphanumeric key migrates to canonical key',
  );
  eq(
    context.inSeasonState.watchlist.treharris,
    undefined,
    'Old alphanumeric key removed after migration',
  );

  // Legacy migration: two different canonical names sharing a compact key remain unresolved
  context.inSeasonState.watchlist.kenwalker = 'Ambiguous note for Ken Walker or Kenwal Ker';
  delete context.inSeasonState.watchlist['ken walker'];
  delete context.inSeasonState.watchlist['kenwal ker'];
  const migratedAmbiguous = context.inSeasonManager.migrateWatchlistNotes([
    'Ken Walker',
    'Kenwal Ker',
  ]);
  eq(migratedAmbiguous, 0, 'Ambiguous legacy candidate is not migrated');
  eq(
    context.inSeasonState.watchlist.kenwalker,
    'Ambiguous note for Ken Walker or Kenwal Ker',
    'Ambiguous legacy entry preserved unchanged',
  );
  eq(
    context.inSeasonState.watchlist['ken walker'],
    undefined,
    'Ambiguous candidate not guessed for Ken Walker',
  );
  eq(
    context.inSeasonState.watchlist['kenwal ker'],
    undefined,
    'Ambiguous candidate not guessed for Kenwal Ker',
  );

  // Legacy migration: existing canonical entry wins conflict and is not overwritten
  context.inSeasonState.watchlist['tre harris'] = 'Canonical note wins';
  context.inSeasonState.watchlist.treharris = 'Old note that must not overwrite';
  const migratedConflict = context.inSeasonManager.migrateWatchlistNotes(["Tre' Harris"]);
  eq(migratedConflict, 0, 'Conflicting legacy entry does not overwrite existing canonical entry');
  eq(
    context.inSeasonState.watchlist['tre harris'],
    'Canonical note wins',
    'Existing canonical note preserved intact',
  );
  eq(
    context.inSeasonState.watchlist.treharris,
    'Old note that must not overwrite',
    'Unmigrated conflicting entry preserved intact',
  );
  delete context.inSeasonState.watchlist.treharris;

  // Legacy migration: unmatched note retained
  context.inSeasonState.watchlist.unmatchedlegacy = 'Unmatched note';
  context.inSeasonManager.migrateWatchlistNotes(["Tre' Harris"]);
  eq(
    context.inSeasonState.watchlist.unmatchedlegacy,
    'Unmatched note',
    'Unmatched legacy note retained without guessing',
  );
  delete context.inSeasonState.watchlist.unmatchedlegacy;

  // Legacy migration: canonical single-word key protection
  context.inSeasonState.watchlist.abcd = 'Single-word canonical note';
  context.window.PLAYERS = [{ name: 'Abcd' }, { name: 'Ab Cd' }];
  const migratedAbcd = context.inSeasonManager.migrateWatchlistNotes(['Abcd', 'Ab Cd']);
  eq(migratedAbcd, 0, 'Canonical single-word key is never migrated or stolen');
  eq(
    context.inSeasonState.watchlist.abcd,
    'Single-word canonical note',
    'Single-word canonical key retains own note',
  );
  eq(context.inSeasonState.watchlist['ab cd'], undefined, 'No note stolen for Ab Cd');
  delete context.inSeasonState.watchlist.abcd;

  // ----------------------------------------------------------------------------
  // 8. R06 Shared Modal Session and Cache Ownership Regressions
  // ----------------------------------------------------------------------------

  // Reload real manager state and UI scripts to ensure clean, un-stubbed transport
  const stateCodeReload = readFileSync(resolve('js/roster-manager-state.js'), 'utf-8');
  vm.runInContext(stateCodeReload, context);
  const uiCodeReload = readFileSync(resolve('js/roster-manager-ui.js'), 'utf-8');
  vm.runInContext(uiCodeReload, context);

  // Wire real manager transport mock via context.fetch
  let resolveDossierA = null;
  let resolveDossierB = null;
  let resolveCloseA = null;
  let resolveNoteA = null;
  let resolveNoDataA = null;

  context.fetch = async (url, opts) => {
    if (url.includes('/api/manager/player/details')) {
      const body = opts?.body ? JSON.parse(opts.body) : {};
      if (body.name === 'Baker Mayfield') {
        if (resolveDossierA) {
          return new Promise((res) => {
            const cb = resolveDossierA;
            resolveDossierA = null;
            cb(() => res({ ok: true, json: async () => ({ ok: true, details: qbDossier }) }));
          });
        }
        if (resolveCloseA) {
          return new Promise((res) => {
            const cb = resolveCloseA;
            resolveCloseA = null;
            cb(() => res({ ok: true, json: async () => ({ ok: true, details: qbDossier }) }));
          });
        }
        if (resolveNoteA) {
          return new Promise((res) => {
            const cb = resolveNoteA;
            resolveNoteA = null;
            cb(() => res({ ok: true, json: async () => ({ ok: true, details: qbDossier }) }));
          });
        }
        return { ok: true, json: async () => ({ ok: true, details: qbDossier }) };
      }
      if (body.name === 'CeeDee Lamb') {
        if (resolveDossierB) {
          return new Promise((res) => {
            const cb = resolveDossierB;
            resolveDossierB = null;
            cb(() => res({ ok: true, json: async () => ({ ok: true, details: wrDossier }) }));
          });
        }
        return { ok: true, json: async () => ({ ok: true, details: wrDossier }) };
      }
      if (body.name === 'Unknown Player') {
        if (resolveNoDataA) {
          return new Promise((res) => {
            const cb = resolveNoDataA;
            resolveNoDataA = null;
            cb(() => res({ ok: false, status: 404, json: async () => ({ ok: false }) }));
          });
        }
        return { ok: false, status: 404, json: async () => ({ ok: false }) };
      }
      return { ok: true, json: async () => ({ ok: true, details: qbDossier }) };
    }
    return { ok: true, json: async () => ({ ok: true }) };
  };

  // Scenario 1: A->B reversed completions
  let triggerA;
  let triggerB;
  const dispatchedA = new Promise((resolve) => {
    resolveDossierA = (cb) => {
      triggerA = cb;
      resolve();
    };
  });
  const dispatchedB = new Promise((resolve) => {
    resolveDossierB = (cb) => {
      triggerB = cb;
      resolve();
    };
  });

  context.inSeasonState.playerDetailsCache = {};
  const pA = context.openPlayerModal('Baker Mayfield');
  await dispatchedA;
  const pB = context.openPlayerModal('CeeDee Lamb');
  await dispatchedB;

  // B completes first
  triggerB();
  await pB;
  eq(
    context.inSeasonState.activePlayerDetails?.player?.name,
    'CeeDee Lamb',
    'B completes and sets activePlayerDetails',
  );
  assert(modalbox.innerHTML.includes('CeeDee Lamb'), 'B renders in modal');

  // A completes late
  triggerA();
  await pA;
  eq(
    context.inSeasonState.activePlayerDetails?.player?.name,
    'CeeDee Lamb',
    'Stale A completion does NOT overwrite B activePlayerDetails',
  );
  assert(
    !modalbox.innerHTML.includes('Baker Mayfield'),
    'Stale A completion does NOT render into modal over B',
  );
  context.closePlayerModal();

  // Scenario 2: A->close
  let triggerCloseA;
  const dispatchedCloseA = new Promise((resolve) => {
    resolveCloseA = (cb) => {
      triggerCloseA = cb;
      resolve();
    };
  });
  context.inSeasonManager.invalidatePlayerDetailsCache();
  const pCloseA = context.openPlayerModal('Baker Mayfield');
  await dispatchedCloseA;
  context.closePlayerModal();
  eq(overlay.style.display, 'none', 'Modal closed before A settles');
  triggerCloseA();
  await pCloseA;
  eq(overlay.style.display, 'none', 'Modal remains closed after late A settles');
  eq(
    context.inSeasonState.activePlayerDetails,
    null,
    'Active details remains null after late A settles',
  );

  // Scenario 3: A->note
  let triggerNoteA;
  const dispatchedNoteA = new Promise((resolve) => {
    resolveNoteA = (cb) => {
      triggerNoteA = cb;
      resolve();
    };
  });
  context.inSeasonManager.invalidatePlayerDetailsCache();
  const pNoteA = context.openPlayerModal('Baker Mayfield');
  await dispatchedNoteA;
  await context.openWaiverNoteModal("Tre' Harris");
  eq(overlay.style.display, 'flex', 'Note modal open');
  const openNoteMarkup = modalbox.innerHTML;
  triggerNoteA();
  await pNoteA;
  eq(modalbox.innerHTML, openNoteMarkup, 'Late dossier completion preserves the open note');
  eq(
    context.inSeasonState.activePlayerDetails,
    null,
    'Active details remains null when note modal open',
  );
  context.closePlayerModal();

  // Scenario 4: old no-data->B
  let triggerNoDataA;
  const dispatchedNoDataA = new Promise((resolve) => {
    resolveNoDataA = (cb) => {
      triggerNoDataA = cb;
      resolve();
    };
  });
  const pNoDataA = context.openPlayerModal('Unknown Player');
  await dispatchedNoDataA;
  await context.openPlayerModal('CeeDee Lamb');
  eq(context.inSeasonState.activePlayerDetails?.player?.name, 'CeeDee Lamb', 'CeeDee Lamb active');
  triggerNoDataA();
  await pNoDataA;
  eq(
    context.inSeasonState.activePlayerDetails?.player?.name,
    'CeeDee Lamb',
    'CeeDee Lamb remains active after old no-data resolves',
  );
  assert(
    !modalbox.innerHTML.includes('No extended dossier data found'),
    'Old no-data branch does not overwrite active modal',
  );
  context.closePlayerModal();

  // Scenario 5: summary->note/close allows legitimate later retry
  await context.inSeasonManager.toggleNewsAi(true);
  const loadSummary = context.loadPlayerNewsSummary;
  let summaryUiTask;
  context.loadPlayerNewsSummary = (...args) => {
    summaryUiTask = loadSummary(...args);
    return summaryUiTask;
  };
  let resolveSummaryNews;
  let summaryNewsCalls = 0;
  context.inSeasonManager.fetchPlayerNewsSummary = async () => {
    summaryNewsCalls++;
    return new Promise((res) => {
      resolveSummaryNews = res;
    });
  };
  delete qbDossier.ai_summary;
  delete qbDossier.ai_summary_loading;
  delete qbDossier._aiSummaryRequestId;
  await context.openPlayerModal('Baker Mayfield', 'news');
  eq(summaryNewsCalls, 1, 'First summary fetch triggered');
  context.closePlayerModal();
  resolveSummaryNews({
    status: 'ok',
    pros: [{ text: 'Late pro', article_ids: [101] }],
    cons: [],
  });
  await summaryUiTask;
  eq(overlay.style.display, 'none', 'Modal is closed');

  // Legitimate later retry: reopen news modal
  await context.openPlayerModal('Baker Mayfield', 'news');
  eq(summaryNewsCalls, 2, 'Subsequent openPlayerModal allows legitimate later summary retry');
  resolveSummaryNews({ status: 'unavailable' });
  await summaryUiTask;
  context.closePlayerModal();

  // Summary->note: summary completing while note open does not replace note modal
  let resolveSummaryNote;
  context.inSeasonManager.fetchPlayerNewsSummary = async () =>
    new Promise((res) => {
      resolveSummaryNote = res;
    });
  delete qbDossier.ai_summary;
  delete qbDossier.ai_summary_loading;
  delete qbDossier._aiSummaryRequestId;
  await context.openPlayerModal('Baker Mayfield', 'news');
  await context.openWaiverNoteModal('Baker Mayfield');
  assert(modalbox.innerHTML.includes('Waiver Note: Baker Mayfield'), 'Note modal is open');
  resolveSummaryNote({
    status: 'ok',
    pros: [{ text: 'Late summary pro', article_ids: [101] }],
    cons: [],
  });
  await summaryUiTask;
  assert(
    modalbox.innerHTML.includes('Waiver Note: Baker Mayfield'),
    'Late summary completion does not replace note modal',
  );
  eq(qbDossier.ai_summary_loading, false, 'Loading flag is reset when note modal opened');
  context.closePlayerModal();

  // Close->reopen BEFORE settling old summary: new request starts, old completion arrives first
  let resolveOldSummary;
  let resolveNewSummary;
  let summarySeq = 0;
  context.inSeasonManager.fetchPlayerNewsSummary = async () => {
    summarySeq++;
    if (summarySeq === 1) {
      return new Promise((res) => {
        resolveOldSummary = res;
      });
    }
    return new Promise((res) => {
      resolveNewSummary = res;
    });
  };
  delete qbDossier.ai_summary;
  delete qbDossier.ai_summary_loading;
  delete qbDossier._aiSummaryRequestId;
  await context.openPlayerModal('Baker Mayfield', 'news');
  eq(summarySeq, 1, 'First summary request started');
  const oldSummaryUiTask = summaryUiTask;
  context.closePlayerModal();
  eq(qbDossier.ai_summary_loading, false, 'Loading flag reset on close');
  await context.openPlayerModal('Baker Mayfield', 'news');
  eq(summarySeq, 2, 'Second summary request started on reopen');
  const newSummaryUiTask = summaryUiTask;
  eq(qbDossier.ai_summary_loading, true, 'Second request is marked loading');
  resolveOldSummary({
    status: 'ok',
    pros: [{ text: 'Old Stale Summary #1', article_ids: [1] }],
    cons: [],
  });
  await oldSummaryUiTask;
  eq(qbDossier.ai_summary_loading, true, 'Loading flag remains true when stale summary completes');
  assert(
    !modalbox.innerHTML.includes('Old Stale Summary #1'),
    'Stale summary #1 is discarded and not rendered',
  );
  resolveNewSummary({
    status: 'ok',
    pros: [{ text: 'Fresh Newer Summary #2', article_ids: [2] }],
    cons: [],
  });
  await newSummaryUiTask;
  eq(qbDossier.ai_summary_loading, false, 'Loading flag cleared when newer summary settles');
  assert(
    modalbox.innerHTML.includes('Fresh Newer Summary #2'),
    'Newer summary #2 is rendered into modal',
  );
  context.closePlayerModal();
  context.loadPlayerNewsSummary = loadSummary;

  // Scenario 6: old watchlist toggle->B does not mutate B
  let resolveToggleA;
  context.fetch = async (url) => {
    if (url.includes('/api/manager/player/details')) {
      return { ok: true, json: async () => ({ ok: true, details: wrDossier }) };
    }
    if (url.includes('/api/manager/watchlist/toggle')) {
      return new Promise((res) => {
        resolveToggleA = () =>
          res({
            ok: true,
            json: async () => ({ ok: true, player_name: 'Baker Mayfield', is_watchlisted: true }),
          });
      });
    }
    return { ok: true, json: async () => ({ ok: true }) };
  };
  await context.openPlayerModal('Baker Mayfield');
  const togglePromiseA = context.toggleDossierWatchlist('Baker Mayfield');
  await context.openPlayerModal('CeeDee Lamb');
  eq(
    context.inSeasonState.activePlayerDetails?.player?.name,
    'CeeDee Lamb',
    'CeeDee Lamb opened while Baker toggle pending',
  );
  resolveToggleA();
  await togglePromiseA;
  eq(
    context.inSeasonState.activePlayerDetails?.player?.name,
    'CeeDee Lamb',
    'CeeDee Lamb remains active details after Baker toggle completes',
  );
  assert(modalbox.innerHTML.includes('CeeDee Lamb'), 'Modal continues to display CeeDee Lamb');
  context.closePlayerModal();

  // Old-watchlist->note: toggle watchlist on Baker, while inflight open note modal
  let resolveToggleNoteA;
  context.fetch = async (url) => {
    if (url.includes('/api/manager/player/details')) {
      return { ok: true, json: async () => ({ ok: true, details: qbDossier }) };
    }
    if (url.includes('/api/manager/watchlist/toggle')) {
      return new Promise((res) => {
        resolveToggleNoteA = () =>
          res({
            ok: true,
            json: async () => ({ ok: true, player_name: 'Baker Mayfield', is_watchlisted: true }),
          });
      });
    }
    return { ok: true, json: async () => ({ ok: true }) };
  };
  await context.openPlayerModal('Baker Mayfield');
  const toggleNotePromise = context.toggleDossierWatchlist('Baker Mayfield');
  await context.openWaiverNoteModal('Baker Mayfield');
  assert(
    modalbox.innerHTML.includes('Waiver Note: Baker Mayfield'),
    'Note modal open while toggle pending',
  );
  resolveToggleNoteA();
  await toggleNotePromise;
  assert(
    modalbox.innerHTML.includes('Waiver Note: Baker Mayfield'),
    'Note modal not destroyed when toggle settles',
  );
  eq(context.inSeasonState.watchlist['baker mayfield'], '', 'Manager watchlist was updated');
  context.closePlayerModal();

  // Scenario 7: old note save->new dossier does NOT close new dossier
  let resolveSaveNoteA;
  context.fetch = async (url) => {
    if (url.includes('/api/manager/player/details')) {
      return { ok: true, json: async () => ({ ok: true, details: wrDossier }) };
    }
    if (url.includes('/api/manager/watchlist/note')) {
      return new Promise((res) => {
        resolveSaveNoteA = () =>
          res({
            ok: true,
            json: async () => ({ ok: true, player_name: 'Baker Mayfield', note: 'Delayed note' }),
          });
      });
    }
    return { ok: true, json: async () => ({ ok: true }) };
  };
  await context.openWaiverNoteModal('Baker Mayfield');
  elements.waiver_note_textarea.value = 'Delayed note';
  const savePromiseA = context.saveWaiverNote('Baker Mayfield');
  await context.openPlayerModal('CeeDee Lamb');
  eq(overlay.style.display, 'flex', 'CeeDee Lamb modal open while note save pending');
  resolveSaveNoteA();
  await savePromiseA;
  eq(
    overlay.style.display,
    'flex',
    'CeeDee Lamb modal is NOT closed by stale note save completion',
  );
  eq(
    context.inSeasonState.activePlayerDetails?.player?.name,
    'CeeDee Lamb',
    'Active details remains CeeDee Lamb',
  );
  eq(
    context.inSeasonState.watchlist['baker mayfield'],
    'Delayed note',
    'Note was correctly persisted to manager state',
  );
  context.closePlayerModal();

  // Old-note-save->new-note: saving note for Baker while inflight opening note modal for Tre
  let resolveSaveNoteTre;
  context.fetch = async (url) => {
    if (url.includes('/api/manager/watchlist/note')) {
      return new Promise((res) => {
        resolveSaveNoteTre = () =>
          res({
            ok: true,
            json: async () => ({ ok: true, player_name: 'Baker Mayfield', note: 'Baker Note' }),
          });
      });
    }
    return { ok: true, json: async () => ({ ok: true }) };
  };
  await context.openWaiverNoteModal('Baker Mayfield');
  elements.waiver_note_textarea.value = 'Baker Note';
  const saveBakerPromise = context.saveWaiverNote('Baker Mayfield');
  await context.openWaiverNoteModal("Tre' Harris");
  const replacementNoteMarkup = modalbox.innerHTML;
  resolveSaveNoteTre();
  await saveBakerPromise;
  eq(overlay.style.display, 'flex', 'Tre Harris note modal remains open after Baker save settles');
  eq(
    modalbox.innerHTML,
    replacementNoteMarkup,
    'Completing the prior save preserves the replacement note contents',
  );
  context.closePlayerModal();

  // Scenario 8: pre-sync request resolving after invalidation cannot cache or select
  let resolvePreSyncTransport;
  context.fetch = async (url) => {
    if (url.includes('/api/manager/player/details')) {
      return new Promise((res) => {
        resolvePreSyncTransport = () =>
          res({
            ok: true,
            json: async () => ({ ok: true, details: qbDossier }),
          });
      });
    }
    if (url.includes('/api/manager/sync')) {
      return { ok: true, json: async () => ({ ok: true, sync: { rosters: 1 } }) };
    }
    if (url.includes('/api/manager/leagues')) {
      return { ok: true, json: async () => ({ ok: true, leagues: [] }) };
    }
    if (url.includes('/api/manager/roster')) {
      return { ok: true, json: async () => ({ ok: true, data: {} }) };
    }
    if (url.includes('/api/manager/waivers')) {
      return { ok: true, json: async () => ({ ok: true, waivers: [] }) };
    }
    if (url.includes('/api/manager/rankings')) {
      return { ok: true, json: async () => ({ ok: true, rankings: {} }) };
    }
    return { ok: true, json: async () => ({ ok: true }) };
  };
  context.inSeasonState.playerDetailsCache = {};
  const preSyncFetchPromise = context.inSeasonManager.fetchPlayerDetails('Baker Mayfield');
  await context.inSeasonManager.syncLeague('lg_1');
  resolvePreSyncTransport();
  const preSyncResult = await preSyncFetchPromise;
  eq(preSyncResult, null, 'Pre-sync fetchPlayerDetails resolving after invalidation returns null');
  eq(
    context.inSeasonState.playerDetailsCache['baker mayfield'],
    undefined,
    'Pre-sync result cannot repopulate invalidated playerDetailsCache',
  );

  // Scenario 9: every invalidation advances cache ownership
  let resolveInvalidatedDetails;
  context.fetch = async (url) => {
    if (url.includes('/api/manager/player/details')) {
      return new Promise((resolve) => {
        resolveInvalidatedDetails = () =>
          resolve({ ok: true, json: async () => ({ ok: true, details: wrDossier }) });
      });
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
            provider_status: { espn: { status: 'ok' } },
            items_ingested: 1,
          },
        }),
      };
    }
    if (url.includes('/api/manager/news/summaries/clear')) {
      return { ok: true, json: async () => ({ ok: true, cleared: 1 }) };
    }
    if (url.includes('/api/manager/sync')) {
      return { ok: true, json: async () => ({ ok: true, sync: { rosters: 1 } }) };
    }
    if (url.includes('/api/manager/leagues/team')) {
      return { ok: true, json: async () => ({ ok: true, league: { id: 'lg_1' } }) };
    }
    if (url.includes('/api/manager/leagues')) {
      return { ok: true, json: async () => ({ ok: true, leagues: [] }) };
    }
    if (url.includes('/api/manager/roster')) {
      return { ok: true, json: async () => ({ ok: true, data: {} }) };
    }
    if (url.includes('/api/manager/news')) {
      return { ok: true, json: async () => ({ ok: true, news: [], meta: {} }) };
    }
    if (url.includes('/api/manager/waivers')) {
      return { ok: true, json: async () => ({ ok: true, waivers: [] }) };
    }
    if (url.includes('/api/manager/rankings')) {
      return { ok: true, json: async () => ({ ok: true, rankings: {} }) };
    }
    return { ok: true, json: async () => ({ ok: true }) };
  };

  for (const [label, invalidate] of [
    ['news refresh', () => context.inSeasonManager.refreshNews(false)],
    ['ownership change', () => context.inSeasonManager.setLeagueTeam('lg_1', 'tm_1')],
    ['AI opt-out', () => context.inSeasonManager.toggleNewsAi(false)],
    ['league sync', () => context.inSeasonManager.syncLeague('lg_1')],
  ]) {
    context.inSeasonState.playerDetailsCache = { 'baker mayfield': qbDossier };
    const pendingDetails = context.inSeasonManager.fetchPlayerDetails('CeeDee Lamb');
    await invalidate();
    resolveInvalidatedDetails();
    eq(await pendingDetails, null, `${label} rejects details fetched before invalidation`);
    eq(
      context.inSeasonState.playerDetailsCache['baker mayfield'],
      undefined,
      `${label} removes previously cached details`,
    );
    eq(
      context.inSeasonState.playerDetailsCache['ceedee lamb'],
      undefined,
      `${label} prevents stale cache publication`,
    );
  }

  context.inSeasonState.playerDetailsCache['baker mayfield'] = qbDossier;
  const fetchDetailsBeforeCacheRace = context.inSeasonManager.fetchPlayerDetails;
  let notifyCachedRead;
  const cachedRead = new Promise((resolve) => {
    notifyCachedRead = resolve;
  });
  context.inSeasonManager.fetchPlayerDetails = (name) => {
    const details = fetchDetailsBeforeCacheRace(name);
    notifyCachedRead();
    return details;
  };
  const cachedOpening = context.openPlayerModal('Baker Mayfield');
  await cachedRead;
  context.inSeasonManager.invalidatePlayerDetailsCache();
  await cachedOpening;
  context.inSeasonManager.fetchPlayerDetails = fetchDetailsBeforeCacheRace;
  eq(
    context.inSeasonState.activePlayerDetails,
    null,
    'Invalidation between cached fetch and modal continuation rejects cached details',
  );
  assert(
    !modalbox.innerHTML.includes('dossier-spinner'),
    'Invalidated current request does not leave a perpetual loading surface',
  );

  // Scenario 10: current cache hit preserves chosen tab
  context.fetch = async (url) => {
    if (url.includes('/api/manager/player/details')) {
      return { ok: true, json: async () => ({ ok: true, details: qbDossier }) };
    }
    return { ok: true, json: async () => ({ ok: true }) };
  };
  context.inSeasonState.playerDetailsCache['baker mayfield'] = qbDossier;
  await context.openPlayerModal('Baker Mayfield', 'logs');
  eq(
    context.inSeasonState.activePlayerModalTab,
    'logs',
    'Current cache hit preserves requested logs tab',
  );
  assert(modalbox.innerHTML.includes('Pass Yds'), 'Renders game logs tab content on cache hit');
  await context.openPlayerModal('Baker Mayfield', 'depth');
  eq(
    context.inSeasonState.activePlayerModalTab,
    'depth',
    'Current cache hit preserves requested depth tab',
  );
  assert(
    modalbox.innerHTML.includes('Official QB Depth Chart'),
    'Renders depth tab content on cache hit',
  );
  context.closePlayerModal();

  // Phase 3 R13: Batched Dossier Assembly Verification
  const r13ProbeScript = `
import json, sys, os
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr

db = os.environ["TEST_DB"]
dossier = mgr.get_player_details("Baker Mayfield", db_path=db)
no_leaked_col = all("player_name_normalized" not in item for item in dossier.get("news", []))
print(json.dumps({
    "has_dossier": bool(dossier.get("depth_chart")),
    "no_leaked_col": no_leaked_col,
    "has_portfolio": "portfolio" in dossier,
}))
`;
  const r13Res = pyRunner(r13ProbeScript);
  assert(r13Res.has_dossier, 'R13: Batched dossier retrieves depth chart and stats');
  assert(r13Res.no_leaked_col, 'R13: Dossier news items do not leak player_name_normalized column');
  assert(r13Res.has_portfolio, 'R13: Dossier contains portfolio matrix');

  // ----------------------------------------------------------------------------
  // 9. Phase 5 R22, R24, R25, R27 Consolidation & Dossier Indexing
  // ----------------------------------------------------------------------------
  const phase5Script = `
import json, sys, os
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr

class FixedDateTime(mgr.datetime.datetime):
    @classmethod
    def now(cls, tz=None):
        return cls(2026, 9, 20, tzinfo=mgr.datetime.timezone.utc).astimezone(tz)
mgr.datetime.datetime = FixedDateTime

# Disable external schedules and stats calls deterministically
mgr.sync_nfl_schedules = lambda *args, **kwargs: 0
mgr.sync_nfl_weekly_stats = lambda *args, **kwargs: 0

db = os.environ["TEST_DB"]
test_players_json = os.path.join(os.path.dirname(db), "test_players.json")
orig_players_json = mgr.PLAYERS_JSON
mgr.PLAYERS_JSON = test_players_json

# Step 1: Real loader lifecycle with duplicate master player in temp JSON
with open(test_players_json, "w", encoding="utf-8") as f:
    json.dump({
        "players": [
            {"name": "Twin Master", "pos": "WR", "team": "MIA", "age": 24, "bye": 6, "dynSF": 10, "rookie": False},
            {"name": "Twin Master", "pos": "CB", "team": "NE", "age": 29, "bye": 10, "dynSF": 99, "rookie": False},
            {"name": "", "pos": "K", "team": "FA"},
        ]
    }, f)

mgr.invalidate_player_dataset()

# Verify first duplicate winner from real JSON dataset load
dossier_v1 = mgr.get_player_details("Twin Master", db_path=db)
r24_master_dup_winner = (
    dossier_v1["player"]["pos"] == "WR"
    and dossier_v1["player"]["team"] == "MIA"
    and dossier_v1["player"]["ranks"]["dynSF"] == 10
)

# Seed legacy story for "Twin Master"
mgr.save_player_news([{
    "player_name": "Twin Master",
    "headline": "Twin Master Legacy Headline",
    "body": "Story body",
    "source": "Local",
    "impact": "info",
    "timestamp": "2026-09-01T12:00:00Z",
    "origin": "legacy",
}], db_path=db)

# Verify legacy story is suppressed while duplicate master exists
dossier_v1_news = mgr.get_player_details("Twin Master", db_path=db)
r24_dup_news_suppressed = (len(dossier_v1_news.get("news", [])) == 0)

# Step 2: Replace duplicate master with UNIQUE updated metadata in temp JSON dataset
with open(test_players_json, "w", encoding="utf-8") as f:
    json.dump({
        "players": [
            {"name": "Twin Master", "pos": "QB", "team": "BUF", "age": 28, "bye": 12, "dynSF": 1, "rookie": False},
            {"name": "", "pos": "K", "team": "FA"},
        ]
    }, f)

mgr.invalidate_player_dataset()

# Assert metadata changes after replacing duplicate master with unique updated metadata
# AND same legacy story is now allowed!
dossier_v2 = mgr.get_player_details("Twin Master", db_path=db)
r24_metadata_updated = (
    dossier_v2["player"]["pos"] == "QB"
    and dossier_v2["player"]["team"] == "BUF"
    and dossier_v2["player"]["ranks"]["dynSF"] == 1
)
r24_same_news_allowed = (
    len(dossier_v2.get("news", [])) == 1
    and dossier_v2["news"][0]["headline"] == "Twin Master Legacy Headline"
)

# Seed Sleeper player cache via cache loader:
mgr._SLEEPER_PLAYERS_CACHE = {
    # Duplicate Sleeper full_name (first match wins):
    "101": {
        "full_name": "Sleeper Twin",
        "position": "RB",
        "team": "DAL",
        "college": "Texas",
        "years_exp": 3,
        "age": 25,
    },
    "102": {
        "full_name": "Sleeper Twin",
        "position": "DB",
        "team": "PHI",
        "college": "Ohio State",
        "years_exp": 1,
        "age": 23,
    },
    # Missing full_name (incomplete Sleeper record):
    "201": {
        "name": "Only Name Field",
        "first_name": "Only",
        "last_name": "Field",
        "position": "WR",
        "team": "GB",
        "college": "Michigan",
        "years_exp": 2,
    },
    # Multi-platform hero player:
    "s_hero_1": {
        "full_name": "Multi Platform Hero",
        "position": "WR",
        "team": "SF",
    },
    # Ambiguous identity candidates (two distinct players with same name/pos/team in Sleeper):
    "s_ambig_1": {
        "full_name": "Ambiguous Runner",
        "position": "RB",
        "team": "DEN",
    },
    "s_ambig_2": {
        "full_name": "Ambiguous Runner",
        "position": "RB",
        "team": "DEN",
    },
}
# Run actual cache loader to build indexes
mgr.load_sleeper_players_cache()

# First duplicate Sleeper winner:
dossier_s_twin = mgr.get_player_details("Sleeper Twin", db_path=db)
r24_sleeper_dup_winner = (
    dossier_s_twin["player"]["pos"] == "RB"
    and dossier_s_twin["player"]["team"] == "DAL"
    and dossier_s_twin["player"]["college"] == "Texas"
    and dossier_s_twin["player"]["exp"] == 3
    and dossier_s_twin["player"]["headshot_url"] == "https://sleepercdn.com/content/nfl/players/101.jpg"
    and "101" in dossier_s_twin["links"]["sleeper"]
)

# Incomplete Sleeper name exclusion:
dossier_incomplete = mgr.get_player_details("Only Name Field", db_path=db)
r24_incomplete_excluded = (
    dossier_incomplete["player"]["headshot_url"] == ""
    and dossier_incomplete["player"]["college"] == ""
    and dossier_incomplete["player"]["exp"] is None
    and "search?q=Only+Name+Field" in dossier_incomplete["links"]["sleeper"]
)

# Empty query direct-call edge:
dossier_empty = mgr.get_player_details("", db_path=db)
r24_empty_edge_preserved = (
    dossier_empty["player"]["pos"] == "K"
    and dossier_empty["player"]["headshot_url"] == "https://sleepercdn.com/content/nfl/players/201.jpg"
)

# Dynamic cache replacement:
mgr._SLEEPER_PLAYERS_CACHE = {
    "999": {
        "full_name": "Replaced Star",
        "position": "WR",
        "team": "SEA",
        "college": "Washington",
        "years_exp": 1,
    }
}
dossier_replaced = mgr.get_player_details("Replaced Star", db_path=db)
r24_cache_replacement = (
    dossier_replaced["player"]["college"] == "Washington"
    and dossier_replaced["player"]["headshot_url"] == "https://sleepercdn.com/content/nfl/players/999.jpg"
)

# Reset Sleeper cache for R25 multi-league test:
mgr._SLEEPER_PLAYERS_CACHE = {
    "s_hero_1": {"full_name": "Multi Platform Hero", "position": "WR", "team": "SF"},
    "s_ambig_1": {"full_name": "Ambiguous Runner", "position": "RB", "team": "DEN"},
    "s_ambig_2": {"full_name": "Ambiguous Runner", "position": "RB", "team": "DEN"},
}
mgr.load_sleeper_players_cache()

fixed_season = "2026"
fixed_date = "2026-09-12"

mgr.save_league("lg_s1", "sleeper", "Sleeper Alpha", season=fixed_season, settings={"total_rosters": 10}, my_team_id="t_s1", my_team_source="user", db_path=db)
mgr.save_league("lg_e1", "espn", "ESPN Beta", season=fixed_season, settings={"total_rosters": 10}, my_team_id="t_e1", my_team_source="user", db_path=db)

# Roster snapshots lg_s1 and lg_e1
mgr.save_roster_snapshots("lg_s1", [
    {
        "team_id": "t_s1",
        "team_name": "My Team S1",
        "owner_name": "Me",
        "wins": 2,
        "losses": 1,
        "starters": [
            {"id": "s_hero_1", "name": "Multi Platform Hero", "pos": "WR", "team": "SF", "slot": "WR"},
            {"id": "s_ambig_1", "name": "Ambiguous Runner", "pos": "RB", "team": "DEN", "slot": "RB"},
        ],
        "bench": [
            {"id": "s_hero_1", "name": "Multi Platform Hero", "pos": "WR", "team": "SF", "slot": "BENCH"},
        ],
        "taxi": [],
        "ir": [],
    }
], snapshot_date=fixed_date, db_path=db)

mgr.save_roster_snapshots("lg_e1", [
    {
        "team_id": "t_e1",
        "team_name": "My Team E1",
        "owner_name": "Me",
        "wins": 3,
        "losses": 0,
        "starters": [
            {"id": "e_hero_1", "name": "Multi Platform Hero", "pos": "WR", "team": "SF", "slot": "FLEX"},
            {"id": "s_ambig_2", "name": "Ambiguous Runner", "pos": "RB", "team": "DEN", "slot": "RB"},
        ],
        "bench": [],
        "taxi": [],
        "ir": [],
    }
], snapshot_date=fixed_date, db_path=db)

mgr.invalidate_owned_player_index()
owned_idx = mgr.get_owned_player_index(db_path=db)
dossier_hero = mgr.get_player_details("Multi Platform Hero", db_path=db)
dossier_ambig = mgr.get_player_details("Ambiguous Runner", db_path=db)

hero_rec = owned_idx["players"].get("sleeper:s_hero_1", {})
hero_leagues = hero_rec.get("leagues", [])

expected_hero_leagues = [
    {"id": "lg_s1", "name": "Sleeper Alpha", "platform": "sleeper", "slot": "WR"},
    {"id": "lg_e1", "name": "ESPN Beta", "platform": "espn", "slot": "FLEX"},
]
r25_hero_leagues_exact = (hero_leagues == expected_hero_leagues)

expected_platform_ids = {"sleeper": ["s_hero_1"], "espn": ["e_hero_1"]}
r25_hero_platform_ids_exact = (hero_rec.get("platform_ids") == expected_platform_ids)
r25_hero_not_ambiguous = (hero_rec.get("is_ambiguous") is False)

expected_dossier_rostered = [
    {"league_id": "lg_s1", "league_name": "Sleeper Alpha", "platform": "sleeper", "format": "standard", "slot": "WR", "record": "2-1"},
    {"league_id": "lg_e1", "league_name": "ESPN Beta", "platform": "espn", "format": "standard", "slot": "FLEX", "record": "3-0"},
]
r25_dossier_portfolio_exact = (
    dossier_hero["portfolio"]["rostered"] == expected_dossier_rostered
    and dossier_hero["portfolio"]["identity_ambiguous"] is False
)

ambig_recs = [p for p in owned_idx["players"].values() if p.get("norm_name") == "ambiguous runner"]
r25_ambig_unresolved = (
    len(ambig_recs) == 2
    and all(p.get("is_ambiguous") is True for p in ambig_recs)
    and {p.get("canonical_key") for p in ambig_recs} == {"sleeper:s_ambig_1", "espn:s_ambig_2"}
    and dossier_ambig["portfolio"]["identity_ambiguous"] is True
    and dossier_ambig["portfolio"]["rostered"] == []
)

r25_serialization_clean = (
    isinstance(hero_leagues, list)
    and isinstance(hero_rec.get("platform_ids", {}).get("sleeper"), list)
    and isinstance(hero_rec.get("platform_ids", {}).get("espn"), list)
    and all(not isinstance(v, set) for v in hero_rec.values())
    and json.loads(json.dumps(owned_idx))["players"]["sleeper:s_hero_1"]["leagues"] == expected_hero_leagues
    and json.loads(json.dumps(dossier_hero))["portfolio"]["rostered"] == expected_dossier_rostered
)

print(json.dumps({
    "r24_master_dup_winner": r24_master_dup_winner,
    "r24_dup_news_suppressed": r24_dup_news_suppressed,
    "r24_metadata_updated": r24_metadata_updated,
    "r24_same_news_allowed": r24_same_news_allowed,
    "r24_sleeper_dup_winner": r24_sleeper_dup_winner,
    "r24_incomplete_excluded": r24_incomplete_excluded,
    "r24_empty_edge_preserved": r24_empty_edge_preserved,
    "r24_cache_replacement": r24_cache_replacement,
    "r25_hero_leagues_exact": r25_hero_leagues_exact,
    "r25_hero_platform_ids_exact": r25_hero_platform_ids_exact,
    "r25_hero_not_ambiguous": r25_hero_not_ambiguous,
    "r25_dossier_portfolio_exact": r25_dossier_portfolio_exact,
    "r25_ambig_unresolved": r25_ambig_unresolved,
    "r25_serialization_clean": r25_serialization_clean,
}))
`;
  const r24Res = pyRunner(phase5Script);
  assert(
    r24Res.r24_master_dup_winner,
    'R24: Duplicate master name resolves to first-match metadata and ranks from real JSON dataset',
  );
  assert(r24Res.r24_dup_news_suppressed, 'R24: Duplicate master name suppresses legacy news rows');
  assert(
    r24Res.r24_metadata_updated,
    'R24: Replacing duplicate master with unique metadata updates returned dossier fields',
  );
  assert(
    r24Res.r24_same_news_allowed,
    'R24: Previously suppressed legacy news is now permitted once master metadata is unique',
  );
  assert(
    r24Res.r24_sleeper_dup_winner,
    'R24: Duplicate Sleeper full_name resolves to first matching ID and metadata',
  );
  assert(
    r24Res.r24_incomplete_excluded,
    'R24: Incomplete Sleeper names lacking full_name are excluded from matching',
  );
  assert(
    r24Res.r24_empty_edge_preserved,
    'R24: Direct-call blank query edge preserves first blank master and Sleeper entries',
  );
  assert(
    r24Res.r24_cache_replacement,
    'R24: Sleeper cache replacement rebuilds full_name index dynamically under cache lifecycle',
  );
  assert(
    r24Res.r25_hero_leagues_exact,
    'R25: Exact ordered public league records with duplicate slot in same league excluded',
  );
  assert(
    r24Res.r25_hero_platform_ids_exact,
    'R25: Platform IDs across Sleeper and ESPN are captured accurately without loss',
  );
  assert(
    r24Res.r25_hero_not_ambiguous,
    'R25: Unique multi-platform player is resolved cleanly as non-ambiguous',
  );
  assert(
    r24Res.r25_dossier_portfolio_exact,
    'R25: Dossier portfolio rostered list reflects verified cross-platform order and record',
  );
  assert(
    r24Res.r25_ambig_unresolved,
    'R25: Ambiguous cross-platform player remains separate unresolved identities with no roster attribution',
  );
  assert(
    r24Res.r25_serialization_clean,
    'R25: JSON serialization completes with clean lists/dicts and zero leaked companion sets',
  );

  // ----------------------------------------------------------------------------
  // 26. NFL Game Log Refresh, Participation Ingestion, Reconciliation, and Failure Modes
  // ----------------------------------------------------------------------------
  const r26Script = `
import json, sys, os
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr
from scripts import espn_client as ec

class MockResponse:
    def __init__(self, data):
        self._data = data.encode("utf-8") if isinstance(data, str) else data
    def read(self):
        return self._data
    def decode(self, enc="utf-8"):
        return self._data.decode(enc)
    def __enter__(self):
        return self
    def __exit__(self, *args):
        pass

test_sleeper_players = {
    "4984": {"full_name": "Josh Allen", "position": "QB", "team": "BUF"},
    "10222": {"full_name": "Jaxon Smith-Njigba", "position": "WR", "team": "SEA"},
    "4892": {"full_name": "Baker Mayfield", "position": "QB", "team": "TB"},
    "6786": {"full_name": "CeeDee Lamb", "position": "WR", "team": "DAL"},
    "kicker_1": {"full_name": "Justin Tucker", "position": "K", "team": "BAL"},
    "dst_1": {"full_name": "Baltimore Ravens", "position": "DEF", "team": "BAL"},
}
mgr._SLEEPER_PLAYERS_CACHE = test_sleeper_players
mgr._SLEEPER_BY_FULL_NAME = {
    mgr.normalize_name(v["full_name"]): (k, v) for k, v in test_sleeper_players.items()
}

results = {}

# --- Scenario 1: Backfill existing Weeks 1-2 to Weeks 1-6 without empty-table prerequisite ---
db1 = os.path.join(os.environ["TEST_DB"] + "_sc1.db")
mgr.init_db(db1)

with mgr.get_db_connection(db1) as conn:
    for w in [1, 2]:
        conn.execute(
            """INSERT INTO player_game_logs (season, week, player_id, player_name, pos, team, opp, home_away, game_result, stats_json, fantasy_pts_ppr, off_snp, tm_off_snp, snap_pct, updated_at)
               VALUES (2026, ?, '4984', 'Josh Allen', 'QB', 'BUF', 'MIA', 'home', 'W 31-10', '{"gp": 1, "pts_ppr": 25.0}', 25.0, 60.0, 60.0, 100.0, '2026-09-01T00:00:00Z')""",
            (w,)
        )

sc1_stats = {
    w: {
        "4984": {"gp": 1, "pts_ppr": 20.0 + w, "pts_half_ppr": 18.0 + w, "pts_std": 16.0 + w, "off_snp": 60.0, "tm_off_snp": 60.0, "pass_att": 30.0, "pass_yd": 250.0}
    }
    for w in range(1, 7)
}

def urlopen_sc1(req, *args, **kwargs):
    url = req.full_url if hasattr(req, "full_url") else str(req)
    if "/state/nfl" in url:
        return MockResponse(json.dumps({"season": "2026", "season_type": "regular", "week": 6}))
    for w in range(1, 7):
        if f"/stats/nfl/regular/2026/{w}" in url:
            return MockResponse(json.dumps(sc1_stats[w]))
    raise OSError(f"Unexpected URL {url}")

def scoreboard_sc1(url, *args, **kwargs):
    return {
        "events": [
            {
                "competitions": [
                    {
                        "competitors": [
                            {"homeAway": "home", "team": {"abbreviation": "BUF"}, "score": "31", "winner": True},
                            {"homeAway": "away", "team": {"abbreviation": "MIA"}, "score": "10", "winner": False},
                        ],
                        "status": {"type": {"completed": True, "detail": "Final"}},
                    }
                ]
            }
        ]
    }

mgr.urllib.request.urlopen = urlopen_sc1
ec.fetch_espn_json = scoreboard_sc1

with mgr.get_db_connection(db1) as conn:
    for t in mgr.NFL_ALL_TEAMS:
        s_list = [{"week": w, "opponent": "MIA" if t == "BUF" else "TBD", "home_away": "home", "status": "Final", "is_final": True, "result": "W 24-20"} for w in range(1, 19)]
        conn.execute("INSERT OR REPLACE INTO nfl_team_schedules (season, team, schedule_json, updated_at) VALUES (2026, ?, ?, '2026-09-01T00:00:00Z')", (t, json.dumps(s_list)))

refresh_res_1 = mgr.refresh_nfl_data(season=2026, db_path=db1)
dossier_1 = mgr.get_player_details("Josh Allen", db_path=db1)

results["sc1"] = {
    "refresh_ok": refresh_res_1.get("ok"),
    "cached": refresh_res_1.get("cached"),
    "requested_weeks": refresh_res_1.get("requested_weeks"),
    "refreshed_weeks": refresh_res_1.get("refreshed_weeks"),
    "empty_weeks": refresh_res_1.get("empty_weeks"),
    "failed_weeks": refresh_res_1.get("failed_weeks"),
    "logs_synced": refresh_res_1.get("logs_synced"),
    "dossier_weeks": [g["week"] for g in dossier_1.get("game_logs", [])],
    "games_played": dossier_1.get("season_summary", {}).get("games_played"),
}

# --- Scenario 2: Thursday player vs Sunday player in Week 6 (partial current week) ---
db2 = os.path.join(os.environ["TEST_DB"] + "_sc2.db")
mgr.init_db(db2)
with mgr.get_db_connection(db2) as conn:
    for t in mgr.NFL_ALL_TEAMS:
        s_list = [{"week": w, "opponent": "TBD", "home_away": "home", "status": "Final", "is_final": True, "result": "W 24-20"} for w in range(1, 19)]
        conn.execute("INSERT OR REPLACE INTO nfl_team_schedules (season, team, schedule_json, updated_at) VALUES (2026, ?, ?, '2026-09-01T00:00:00Z')", (t, json.dumps(s_list)))

sc2_stats = {}
for w in range(1, 6):
    sc2_stats[w] = {
        "10222": {"gp": 1, "pts_ppr": 15.0, "rec": 5.0, "rec_yd": 50.0, "off_snp": 45.0, "tm_off_snp": 60.0},
        "4984": {"gp": 1, "pts_ppr": 22.0, "pass_yd": 200.0, "off_snp": 60.0, "tm_off_snp": 60.0},
    }
sc2_stats[6] = {
    "10222": {"gp": 1, "pts_ppr": 25.4, "rec": 8.0, "rec_yd": 114.0, "off_snp": 55.0, "tm_off_snp": 65.0},
}

def urlopen_sc2(req, *args, **kwargs):
    url = req.full_url if hasattr(req, "full_url") else str(req)
    if "/state/nfl" in url:
        return MockResponse(json.dumps({"season": "2026", "season_type": "regular", "week": 6}))
    for w in range(1, 7):
        if f"/stats/nfl/regular/2026/{w}" in url:
            return MockResponse(json.dumps(sc2_stats[w]))
    raise OSError(f"Unexpected URL {url}")

mgr.urllib.request.urlopen = urlopen_sc2
mgr.refresh_nfl_data(season=2026, db_path=db2)

jsn_dossier = mgr.get_player_details("Jaxon Smith-Njigba", db_path=db2)
allen_dossier = mgr.get_player_details("Josh Allen", db_path=db2)

sc2_stats[6] = {
    "4984": {"gp": 1, "pts_ppr": 28.0, "pass_yd": 310.0, "off_snp": 62.0, "tm_off_snp": 62.0},
}
mgr.refresh_nfl_data(season=2026, db_path=db2)
jsn_dossier_repeat = mgr.get_player_details("Jaxon Smith-Njigba", db_path=db2)
allen_dossier_repeat = mgr.get_player_details("Josh Allen", db_path=db2)

results["sc2"] = {
    "jsn_initial_weeks": [g["week"] for g in jsn_dossier.get("game_logs", [])],
    "allen_initial_weeks": [g["week"] for g in allen_dossier.get("game_logs", [])],
    "jsn_games_played": jsn_dossier.get("season_summary", {}).get("games_played"),
    "allen_games_played": allen_dossier.get("season_summary", {}).get("games_played"),
    "jsn_repeat_weeks": [g["week"] for g in jsn_dossier_repeat.get("game_logs", [])],
    "allen_repeat_weeks": [g["week"] for g in allen_dossier_repeat.get("game_logs", [])],
}

# --- Scenario 3: Bye and nonparticipation ---
db3 = os.path.join(os.environ["TEST_DB"] + "_sc3.db")
mgr.init_db(db3)
with mgr.get_db_connection(db3) as conn:
    for t in mgr.NFL_ALL_TEAMS:
        s_list = [{"week": w, "opponent": "TBD", "home_away": "home", "status": "Final", "is_final": True, "result": "W 24-20"} for w in range(1, 19)]
        conn.execute("INSERT OR REPLACE INTO nfl_team_schedules (season, team, schedule_json, updated_at) VALUES (2026, ?, ?, '2026-09-01T00:00:00Z')", (t, json.dumps(s_list)))

sc3_stats = {
    1: {"4984": {"gp": 1, "pts_ppr": 20.0, "off_snp": 50.0, "tm_off_snp": 50.0}},
    2: {"4984": {"gp": 1, "pts_ppr": 21.0, "off_snp": 50.0, "tm_off_snp": 50.0}},
    3: {"4984": {"gp": 0, "pts_ppr": 0.0, "off_snp": 0.0, "tm_off_snp": 50.0}},
    4: {"4984": {"gp": 1, "pts_ppr": 22.0, "off_snp": 50.0, "tm_off_snp": 50.0}},
    5: {"4984": {"gp": 1, "pts_ppr": 23.0, "off_snp": 50.0, "tm_off_snp": 50.0}},
}
def urlopen_sc3(req, *args, **kwargs):
    url = req.full_url if hasattr(req, "full_url") else str(req)
    if "/state/nfl" in url:
        return MockResponse(json.dumps({"season": "2026", "season_type": "regular", "week": 5}))
    for w in range(1, 6):
        if f"/stats/nfl/regular/2026/{w}" in url:
            return MockResponse(json.dumps(sc3_stats[w]))
    raise OSError(f"Unexpected URL {url}")

mgr.urllib.request.urlopen = urlopen_sc3
mgr.refresh_nfl_data(season=2026, db_path=db3)
dossier_3 = mgr.get_player_details("Josh Allen", db_path=db3)
results["sc3"] = {
    "weeks": [g["week"] for g in dossier_3.get("game_logs", [])],
    "games_played": dossier_3.get("season_summary", {}).get("games_played"),
}

# --- Scenario 4: Confirmed appearance with negative points, kicker, and DST ---
db4 = os.path.join(os.environ["TEST_DB"] + "_sc4.db")
mgr.init_db(db4)
with mgr.get_db_connection(db4) as conn:
    for t in mgr.NFL_ALL_TEAMS:
        s_list = [{"week": 1, "opponent": "TBD", "home_away": "home", "status": "Final", "is_final": True, "result": "W 24-20"}]
        conn.execute("INSERT OR REPLACE INTO nfl_team_schedules (season, team, schedule_json, updated_at) VALUES (2026, ?, ?, '2026-09-01T00:00:00Z')", (t, json.dumps(s_list)))

sc4_stats = {
    "4984": {"gp": 1, "pts_ppr": -2.5, "pts_half_ppr": -2.5, "pts_std": -2.5, "off_snp": 55.0, "tm_off_snp": 55.0},
    "kicker_1": {"gp": 1, "pts_ppr": 8.0, "pts_half_ppr": 8.0, "pts_std": 8.0, "off_snp": 0.0, "tm_off_snp": 0.0},
    "dst_1": {"gp": 1, "pts_ppr": 12.0, "pts_half_ppr": 12.0, "pts_std": 12.0, "off_snp": 0.0, "tm_off_snp": 0.0},
}
def urlopen_sc4(req, *args, **kwargs):
    url = req.full_url if hasattr(req, "full_url") else str(req)
    if "/state/nfl" in url:
        return MockResponse(json.dumps({"season": "2026", "season_type": "regular", "week": 1}))
    if "/stats/nfl/regular/2026/1" in url:
        return MockResponse(json.dumps(sc4_stats))
    raise OSError(f"Unexpected URL {url}")

mgr.urllib.request.urlopen = urlopen_sc4
mgr.refresh_nfl_data(season=2026, db_path=db4)
neg_dossier = mgr.get_player_details("Josh Allen", db_path=db4)
with mgr.get_db_connection(db4) as conn:
    k_row = conn.execute("SELECT fantasy_pts_ppr, off_snp, snap_pct FROM player_game_logs WHERE player_id='kicker_1'").fetchone()
    dst_row = conn.execute("SELECT fantasy_pts_ppr, off_snp, snap_pct FROM player_game_logs WHERE player_id='dst_1'").fetchone()

results["sc4"] = {
    "neg_pts_total": neg_dossier.get("season_summary", {}).get("pts_ppr_total"),
    "neg_log_pts": neg_dossier.get("game_logs", [{}])[0].get("fantasy_pts_ppr"),
    "k_row_pts": k_row["fantasy_pts_ppr"] if k_row else None,
    "k_row_snap_pct": k_row["snap_pct"] if k_row else None,
    "dst_row_pts": dst_row["fantasy_pts_ppr"] if dst_row else None,
    "dst_row_snap_pct": dst_row["snap_pct"] if dst_row else None,
}

# --- Scenario 5: Schedule not final does not suppress stats ---
db5 = os.path.join(os.environ["TEST_DB"] + "_sc5.db")
mgr.init_db(db5)
with mgr.get_db_connection(db5) as conn:
    for t in mgr.NFL_ALL_TEAMS:
        s_list = [{"week": 1, "opponent": "TBD", "home_away": "home", "status": "In Progress", "is_final": False, "result": None}]
        conn.execute("INSERT OR REPLACE INTO nfl_team_schedules (season, team, schedule_json, updated_at) VALUES (2026, ?, ?, '2026-09-01T00:00:00Z')", (t, json.dumps(s_list)))

def urlopen_sc5(req, *args, **kwargs):
    url = req.full_url if hasattr(req, "full_url") else str(req)
    if "/state/nfl" in url:
        return MockResponse(json.dumps({"season": "2026", "season_type": "regular", "week": 1}))
    if "/stats/nfl/regular/2026/1" in url:
        return MockResponse(json.dumps({"4984": {"gp": 1, "pts_ppr": 28.5, "off_snp": 60.0, "tm_off_snp": 60.0}}))
    raise OSError(f"Unexpected URL {url}")

mgr.urllib.request.urlopen = urlopen_sc5
mgr.refresh_nfl_data(season=2026, db_path=db5)
dossier_5 = mgr.get_player_details("Josh Allen", db_path=db5)
results["sc5"] = {
    "logs_len": len(dossier_5.get("game_logs", [])),
    "pts": dossier_5.get("game_logs", [{}])[0].get("fantasy_pts_ppr"),
}

# --- Scenario 6: Authoritative reconciliation: phantom removal & score correction ---
db6 = os.path.join(os.environ["TEST_DB"] + "_sc6.db")
mgr.init_db(db6)
with mgr.get_db_connection(db6) as conn:
    for t in mgr.NFL_ALL_TEAMS:
        s_list = [{"week": 1, "opponent": "TBD", "home_away": "home", "status": "Final", "is_final": True, "result": "W 24-20"}]
        conn.execute("INSERT OR REPLACE INTO nfl_team_schedules (season, team, schedule_json, updated_at) VALUES (2026, ?, ?, '2026-09-01T00:00:00Z')", (t, json.dumps(s_list)))
    conn.execute(
        """INSERT INTO player_game_logs (season, week, player_id, player_name, pos, team, opp, home_away, game_result, stats_json, fantasy_pts_ppr, off_snp, tm_off_snp, snap_pct, updated_at)
           VALUES (2026, 1, '4892', 'Baker Mayfield', 'QB', 'TB', 'TBD', 'home', 'W 20-10', ?, 0.0, 0.0, 0.0, 0.0, '2026-09-01T00:00:00Z')""",
        (json.dumps({"pts_ppr": 0.0}),),
    )
    conn.execute(
        """INSERT INTO player_game_logs (season, week, player_id, player_name, pos, team, opp, home_away, game_result, stats_json, fantasy_pts_ppr, off_snp, tm_off_snp, snap_pct, updated_at)
           VALUES (2026, 1, '4984', 'Josh Allen', 'QB', 'BUF', 'TBD', 'home', 'W 20-10', ?, 10.0, 50.0, 50.0, 100.0, '2026-09-01T00:00:00Z')""",
        (json.dumps({"gp": 1, "pts_ppr": 10.0}),),
    )

def urlopen_sc6(req, *args, **kwargs):
    url = req.full_url if hasattr(req, "full_url") else str(req)
    if "/state/nfl" in url:
        return MockResponse(json.dumps({"season": "2026", "season_type": "regular", "week": 2}))
    if "/stats/nfl/regular/2026/1" in url:
        return MockResponse(json.dumps({"4984": {"gp": 1, "pts_ppr": 17.5, "off_snp": 55.0, "tm_off_snp": 55.0}}))
    if "/stats/nfl/regular/2026/2" in url:
        return MockResponse(json.dumps({"4984": {"gp": 1, "pts_ppr": 24.0, "off_snp": 55.0, "tm_off_snp": 55.0}}))
    raise OSError(f"Unexpected URL {url}")

mgr.urllib.request.urlopen = urlopen_sc6
mgr.refresh_nfl_data(season=2026, db_path=db6)
with mgr.get_db_connection(db6) as conn:
    baker_rows = conn.execute("SELECT COUNT(*) FROM player_game_logs WHERE player_id='4892' AND week=1").fetchone()[0]
    allen_rows = conn.execute("SELECT fantasy_pts_ppr FROM player_game_logs WHERE player_id='4984' AND week=1").fetchall()

results["sc6"] = {
    "baker_rows_after_reconciliation": baker_rows,
    "allen_week1_pts": allen_rows[0]["fantasy_pts_ppr"] if allen_rows else None,
    "allen_week1_count": len(allen_rows),
}

# --- Scenario 7: Partial failure and empty week handling ---
db7 = os.path.join(os.environ["TEST_DB"] + "_sc7.db")
mgr.init_db(db7)
with mgr.get_db_connection(db7) as conn:
    for t in mgr.NFL_ALL_TEAMS:
        s_list = [{"week": w, "opponent": "TBD", "home_away": "home", "status": "Final", "is_final": True, "result": "W 24-20"} for w in range(1, 19)]
        conn.execute("INSERT OR REPLACE INTO nfl_team_schedules (season, team, schedule_json, updated_at) VALUES (2026, ?, ?, '2026-09-01T00:00:00Z')", (t, json.dumps(s_list)))
    conn.execute(
        """INSERT INTO player_game_logs (season, week, player_id, player_name, pos, team, opp, home_away, game_result, stats_json, fantasy_pts_ppr, off_snp, tm_off_snp, snap_pct, updated_at)
           VALUES (2026, 5, '4984', 'Josh Allen', 'QB', 'BUF', 'TBD', 'home', 'W 20-10', ?, 19.0, 50.0, 50.0, 100.0, '2026-09-01T00:00:00Z')""",
        (json.dumps({"gp": 1, "pts_ppr": 19.0}),),
    )

def urlopen_sc7(req, *args, **kwargs):
    url = req.full_url if hasattr(req, "full_url") else str(req)
    if "/state/nfl" in url:
        return MockResponse(json.dumps({"season": "2026", "season_type": "regular", "week": 6}))
    for w in [1, 2, 3, 4]:
        if f"/stats/nfl/regular/2026/{w}" in url:
            return MockResponse(json.dumps({"4984": {"gp": 1, "pts_ppr": 20.0, "off_snp": 50.0, "tm_off_snp": 50.0}}))
    if "/stats/nfl/regular/2026/5" in url:
        raise OSError("Week 5 Sleeper transport timeout 504")
    if "/stats/nfl/regular/2026/6" in url:
        return MockResponse(json.dumps({}))
    raise OSError(f"Unexpected URL {url}")

mgr.urllib.request.urlopen = urlopen_sc7
res7 = mgr.refresh_nfl_data(season=2026, db_path=db7)
with mgr.get_db_connection(db7) as conn:
    w5_retained = conn.execute("SELECT COUNT(*) FROM player_game_logs WHERE season=2026 AND week=5").fetchone()[0]

results["sc7"] = {
    "ok": res7.get("ok"),
    "failed_weeks": res7.get("failed_weeks"),
    "empty_weeks": res7.get("empty_weeks"),
    "refreshed_weeks": res7.get("refreshed_weeks"),
    "cached": res7.get("cached"),
    "w5_retained": w5_retained,
}

# --- Scenario 8: Offline empty DB creates NO synthetic logs ---
db8 = os.path.join(os.environ["TEST_DB"] + "_sc8.db")
mgr.init_db(db8)
def urlopen_offline(*args, **kwargs):
    raise OSError("Provider network offline")
mgr.urllib.request.urlopen = urlopen_offline
ec.fetch_espn_json = urlopen_offline

res8 = mgr.refresh_nfl_data(season=2026, db_path=db8)
with mgr.get_db_connection(db8) as conn:
    total_logs8 = conn.execute("SELECT COUNT(*) FROM player_game_logs").fetchone()[0]
dossier_8 = mgr.get_player_details("Baker Mayfield", db_path=db8)

results["sc8"] = {
    "ok": res8.get("ok"),
    "total_logs": total_logs8,
    "dossier_logs_len": len(dossier_8.get("game_logs", [])),
}

# --- Scenario 9: Mismatched season & validation ---
db9 = os.path.join(os.environ["TEST_DB"] + "_sc9.db")
mgr.init_db(db9)
def urlopen_mismatched(req, *args, **kwargs):
    url = req.full_url if hasattr(req, "full_url") else str(req)
    if "/state/nfl" in url:
        return MockResponse(json.dumps({"season": "2025", "season_type": "regular", "week": 10}))
    raise OSError("offline")
mgr.urllib.request.urlopen = urlopen_mismatched
res9_mismatch = mgr.refresh_nfl_data(season=2026, db_path=db9)
res9_invalid_week = mgr.sync_nfl_weekly_stats(season=2026, weeks=[19], db_path=db9)
res9_explicit = mgr.sync_nfl_weekly_stats(season=2026, weeks=[2, 3], db_path=db9)

results["sc9"] = {
    "mismatch_ok": res9_mismatch.get("ok"),
    "mismatch_requested_weeks": res9_mismatch.get("requested_weeks"),
    "invalid_week_ok": res9_invalid_week.get("ok"),
    "invalid_week_err": res9_invalid_week.get("error"),
    "explicit_failed_weeks": res9_explicit.get("failed_weeks"),
    "explicit_requested_weeks": res9_explicit.get("requested_weeks"),
}

# --- Scenario 10: Unknown unmapped player preserved ---
db10 = os.path.join(os.environ["TEST_DB"] + "_sc10.db")
mgr.init_db(db10)
with mgr.get_db_connection(db10) as conn:
    conn.execute(
        """INSERT INTO player_game_logs (season, week, player_id, player_name, pos, team, opp, home_away, game_result, stats_json, fantasy_pts_ppr, off_snp, tm_off_snp, snap_pct, updated_at)
           VALUES (2026, 1, 'custom_unmapped_999', 'Unknown Custom Player', 'WR', 'FA', 'TBD', 'home', 'W 20-10', ?, 11.0, 30.0, 30.0, 100.0, '2026-09-01T00:00:00Z')""",
        (json.dumps({"gp": 1, "pts_ppr": 11.0}),),
    )

def urlopen_sc10(req, *args, **kwargs):
    url = req.full_url if hasattr(req, "full_url") else str(req)
    if "/state/nfl" in url:
        return MockResponse(json.dumps({"season": "2026", "season_type": "regular", "week": 1}))
    if "/stats/nfl/regular/2026/1" in url:
        return MockResponse(json.dumps({"4984": {"gp": 1, "pts_ppr": 20.0, "off_snp": 50.0, "tm_off_snp": 50.0}}))
    raise OSError("offline")

mgr.urllib.request.urlopen = urlopen_sc10
mgr.sync_nfl_weekly_stats(season=2026, weeks=[1], db_path=db10, current_week=1)
with mgr.get_db_connection(db10) as conn:
    custom_preserved = conn.execute("SELECT COUNT(*) FROM player_game_logs WHERE player_id='custom_unmapped_999'").fetchone()[0]

results["sc10"] = {
    "custom_preserved": custom_preserved,
}

# --- Scenario 11: Schedule fallback surfaces as not full success ---
db11 = os.path.join(os.environ["TEST_DB"] + "_sc11.db")
mgr.init_db(db11)
ec.fetch_espn_json = lambda *args, **kwargs: None
def urlopen_sc11(req, *args, **kwargs):
    url = req.full_url if hasattr(req, "full_url") else str(req)
    if "/state/nfl" in url:
        return MockResponse(json.dumps({"season": "2026", "season_type": "regular", "week": 1}))
    if "/stats/nfl/regular/2026/1" in url:
        return MockResponse(json.dumps({"4984": {"gp": 1, "pts_ppr": 20.0, "off_snp": 50.0, "tm_off_snp": 50.0}}))
    raise OSError("offline")
mgr.urllib.request.urlopen = urlopen_sc11
res11 = mgr.refresh_nfl_data(season=2026, db_path=db11)
results["sc11"] = {
    "refresh_ok": res11.get("ok"),
    "schedules_ok": res11.get("schedules", {}).get("ok"),
    "schedules_fallback": res11.get("schedules", {}).get("fallback"),
}

# --- Scenario 12: force_refresh=True does not invalidate projection generation ---
gen_before = mgr._PROJECTION_GENERATION
mgr._fetch_nfl_state(force_refresh=True)
gen_after = mgr._PROJECTION_GENERATION
results["sc12"] = {
    "gen_preserved": gen_before == gen_after,
}

# --- Scenario 13: Numeric NaN/inf and malformed rank prevalidation ---
db13 = os.path.join(os.environ["TEST_DB"] + "_sc13.db")
mgr.init_db(db13)
def urlopen_sc13(req, *args, **kwargs):
    url = req.full_url if hasattr(req, "full_url") else str(req)
    if "/stats/nfl/regular/2026/1" in url:
        return MockResponse(json.dumps({"4984": {"gp": 1, "pts_ppr": "nan", "off_snp": 50.0, "tm_off_snp": 50.0}}))
    if "/stats/nfl/regular/2026/2" in url:
        return MockResponse(json.dumps({"4984": {"gp": 1, "pts_ppr": 20.0, "off_snp": 50.0, "tm_off_snp": 50.0}}))
    if "/stats/nfl/regular/2026/3" in url:
        return MockResponse(json.dumps({"4984": {"gp": 1, "pts_ppr": 20.0, "pos_rank_ppr": "bad_rank", "off_snp": 50.0, "tm_off_snp": 50.0}}))
    raise OSError("offline")

mgr.urllib.request.urlopen = urlopen_sc13
res13 = mgr.sync_nfl_weekly_stats(season=2026, weeks=[1, 2, 3], db_path=db13)
with mgr.get_db_connection(db13) as conn:
    w1_count = conn.execute("SELECT COUNT(*) FROM player_game_logs WHERE week=1").fetchone()[0]
    w2_count = conn.execute("SELECT COUNT(*) FROM player_game_logs WHERE week=2").fetchone()[0]
    w3_count = conn.execute("SELECT COUNT(*) FROM player_game_logs WHERE week=3").fetchone()[0]

results["sc13"] = {
    "failed_weeks": res13.get("failed_weeks"),
    "refreshed_weeks": res13.get("refreshed_weeks"),
    "w1_count": w1_count,
    "w2_count": w2_count,
    "w3_count": w3_count,
}

# --- Scenario 14: Dossier fields malformed (pass_yd = "inf") ---
db14 = os.path.join(os.environ["TEST_DB"] + "_sc14.db")
mgr.init_db(db14)
def urlopen_sc14(req, *args, **kwargs):
    url = req.full_url if hasattr(req, "full_url") else str(req)
    if "/stats/nfl/regular/2026/1" in url:
        return MockResponse(json.dumps({"4984": {"gp": 1, "pts_ppr": 20.0, "pass_yd": "inf", "off_snp": 50.0, "tm_off_snp": 50.0}}))
    raise OSError("offline")

mgr.urllib.request.urlopen = urlopen_sc14
res14 = mgr.sync_nfl_weekly_stats(season=2026, weeks=[1], db_path=db14)
with mgr.get_db_connection(db14) as conn:
    w14_count = conn.execute("SELECT COUNT(*) FROM player_game_logs WHERE week=1").fetchone()[0]

results["sc14"] = {
    "failed_weeks": res14.get("failed_weeks"),
    "w14_count": w14_count,
}

# --- Scenario 15: Current-week missing gp entry does NOT erase confirmed gp; explicit gp=0 DOES ---
db15 = os.path.join(os.environ["TEST_DB"] + "_sc15.db")
mgr.init_db(db15)
with mgr.get_db_connection(db15) as conn:
    conn.execute(
        """INSERT INTO player_game_logs (season, week, player_id, player_name, pos, team, opp, home_away, game_result, stats_json, fantasy_pts_ppr, off_snp, tm_off_snp, snap_pct, updated_at)
           VALUES (2026, 6, '10222', 'Jaxon Smith-Njigba', 'WR', 'SEA', 'TBD', 'home', 'W 20-10', ?, 25.4, 55.0, 65.0, 84.6, '2026-09-01T00:00:00Z')""",
        (json.dumps({"gp": 1, "pts_ppr": 25.4}),)
    )

def urlopen_sc15a(req, *args, **kwargs):
    url = req.full_url if hasattr(req, "full_url") else str(req)
    if "/stats/nfl/regular/2026/6" in url:
        return MockResponse(json.dumps({"10222": {"pts_ppr": 0.0, "off_snp": 0.0, "tm_off_snp": 0.0}}))
    raise OSError("offline")

mgr.urllib.request.urlopen = urlopen_sc15a
mgr.sync_nfl_weekly_stats(season=2026, weeks=[6], db_path=db15, current_week=6)
with mgr.get_db_connection(db15) as conn:
    jsn_count_after_missing_gp = conn.execute("SELECT COUNT(*) FROM player_game_logs WHERE player_id='10222' AND week=6").fetchone()[0]

def urlopen_sc15b(req, *args, **kwargs):
    url = req.full_url if hasattr(req, "full_url") else str(req)
    if "/stats/nfl/regular/2026/6" in url:
        return MockResponse(json.dumps({"10222": {"gp": 0, "pts_ppr": 0.0, "off_snp": 0.0, "tm_off_snp": 0.0}}))
    raise OSError("offline")

mgr.urllib.request.urlopen = urlopen_sc15b
mgr.sync_nfl_weekly_stats(season=2026, weeks=[6], db_path=db15, current_week=6)
with mgr.get_db_connection(db15) as conn:
    jsn_count_after_explicit_zero_gp = conn.execute("SELECT COUNT(*) FROM player_game_logs WHERE player_id='10222' AND week=6").fetchone()[0]

results["sc15"] = {
    "preserved_on_missing_gp": jsn_count_after_missing_gp,
    "deleted_on_explicit_zero_gp": jsn_count_after_explicit_zero_gp,
}

# --- Scenario 16: Mapped player with incomplete pinfo preserves existing row ---
db16 = os.path.join(os.environ["TEST_DB"] + "_sc16.db")
mgr.init_db(db16)
test_sleeper_players["partial_pinfo_99"] = {"team": "MIA"}
with mgr.get_db_connection(db16) as conn:
    conn.execute(
        """INSERT INTO player_game_logs (season, week, player_id, player_name, pos, team, opp, home_away, game_result, stats_json, fantasy_pts_ppr, off_snp, tm_off_snp, snap_pct, updated_at)
           VALUES (2026, 1, 'partial_pinfo_99', 'Partial Player', 'WR', 'MIA', 'TBD', 'home', 'W 20-10', ?, 10.0, 30.0, 30.0, 100.0, '2026-09-01T00:00:00Z')""",
        (json.dumps({"gp": 1, "pts_ppr": 10.0}),)
    )

def urlopen_sc16(req, *args, **kwargs):
    url = req.full_url if hasattr(req, "full_url") else str(req)
    if "/stats/nfl/regular/2026/1" in url:
        return MockResponse(json.dumps({"4984": {"gp": 1, "pts_ppr": 20.0, "off_snp": 50.0, "tm_off_snp": 50.0}}))
    raise OSError("offline")

mgr.urllib.request.urlopen = urlopen_sc16
mgr.sync_nfl_weekly_stats(season=2026, weeks=[1], db_path=db16, current_week=2)
with mgr.get_db_connection(db16) as conn:
    partial_preserved = conn.execute("SELECT COUNT(*) FROM player_game_logs WHERE player_id='partial_pinfo_99'").fetchone()[0]

results["sc16"] = {
    "partial_preserved": partial_preserved,
}

# --- Scenario 17: Stable deduplication of explicit weeks ---
db17 = os.path.join(os.environ["TEST_DB"] + "_sc17.db")
mgr.init_db(db17)
fetch_call_urls = []
def urlopen_sc17(req, *args, **kwargs):
    url = req.full_url if hasattr(req, "full_url") else str(req)
    fetch_call_urls.append(url)
    return MockResponse(json.dumps({"4984": {"gp": 1, "pts_ppr": 20.0, "off_snp": 50.0, "tm_off_snp": 50.0}}))

mgr.urllib.request.urlopen = urlopen_sc17
res17 = mgr.sync_nfl_weekly_stats(season=2026, weeks=[3, 1, 3, 1, 2], db_path=db17)
results["sc17"] = {
    "requested_weeks": res17.get("requested_weeks"),
    "fetch_calls": [u.split("/")[-1] for u in fetch_call_urls],
}

# --- Scenario 18: Native DEF shape canonical name resolution, DST normalization, and weekly persistence (C3) ---
db18 = os.path.join(os.environ["TEST_DB"] + "_sc18.db")
mgr.init_db(db18)

native_def_pinfo = {
    "full_name": None,
    "first_name": "San Francisco",
    "last_name": "49ers",
    "position": "DEF",
    "team": None,
}
resolved_def = mgr._resolve_sleeper_player_identity(native_def_pinfo, "SF")

orig_load_players = mgr.load_sleeper_players
mgr.load_sleeper_players = lambda cache_dir=None: {"SF": native_def_pinfo}

def urlopen_sc18(req, *args, **kwargs):
    return MockResponse(json.dumps({
        "SF": {"gp": 1, "pts_std": 12.0, "pts_half_ppr": 12.0, "pts_ppr": 12.0, "sack": 4, "int": 2}
    }))

orig_url_sc18 = mgr.urllib.request.urlopen
mgr.urllib.request.urlopen = urlopen_sc18
try:
    res18 = mgr.sync_nfl_weekly_stats(season=2026, weeks=[1], db_path=db18)
finally:
    mgr.load_sleeper_players = orig_load_players
    mgr.urllib.request.urlopen = orig_url_sc18

conn18 = mgr.get_db_connection(db18)
row18_log = conn18.execute(
    "SELECT player_name, pos, team, fantasy_pts_std FROM player_game_logs WHERE season=2026 AND week=1 AND player_name='San Francisco 49ers'"
).fetchone()

row18_unnormalized = conn18.execute(
    "SELECT count(*) as c FROM player_game_logs WHERE pos='DEF'"
).fetchone()["c"]

results["sc18"] = {
    "resolved_name": resolved_def[0] if resolved_def else None,
    "resolved_pos": resolved_def[1] if resolved_def else None,
    "resolved_team": resolved_def[2] if resolved_def else None,
    "sync_ok": res18.get("ok"),
    "stats_pos": row18_log["pos"] if row18_log else None,
    "stats_team": row18_log["team"] if row18_log else None,
    "stats_pts": float(row18_log["fantasy_pts_std"]) if row18_log else 0.0,
    "unnormalized_def_count": row18_unnormalized,
}
print(json.dumps(results))
`;

  const r26Res = pyRunner(r26Script);

  // Scenario 1 assertions
  eq(r26Res.sc1.refresh_ok, true, 'R26.1: Refresh ok is true for backfilled season');
  eq(r26Res.sc1.cached, false, 'R26.1: Cached is false on full clean success');
  eq(r26Res.sc1.requested_weeks, [1, 2, 3, 4, 5, 6], 'R26.1: Requested weeks 1..6');
  eq(r26Res.sc1.refreshed_weeks, [1, 2, 3, 4, 5, 6], 'R26.1: Refreshed weeks 1..6');
  eq(r26Res.sc1.empty_weeks, [], 'R26.1: Empty weeks is empty');
  eq(r26Res.sc1.failed_weeks, [], 'R26.1: Failed weeks is empty');
  eq(
    r26Res.sc1.dossier_weeks,
    [1, 2, 3, 4, 5, 6],
    'R26.1: Reopened dossier includes all 6 games without 2-game limit',
  );
  eq(r26Res.sc1.games_played, 6, 'R26.1: Season summary games played is 6');

  // Scenario 2 assertions
  eq(r26Res.sc2.jsn_initial_weeks, [1, 2, 3, 4, 5, 6], 'R26.2: Thursday player JSN has 6 games');
  eq(
    r26Res.sc2.allen_initial_weeks,
    [1, 2, 3, 4, 5],
    'R26.2: Sunday player Josh Allen has 5 games',
  );
  eq(r26Res.sc2.jsn_games_played, 6, 'R26.2: JSN season summary shows 6 games played');
  eq(r26Res.sc2.allen_games_played, 5, 'R26.2: Allen season summary shows 5 games played');
  eq(
    r26Res.sc2.jsn_repeat_weeks,
    [1, 2, 3, 4, 5, 6],
    'R26.2: Absent entries in partial current week do not erase prior confirmed gp rows',
  );
  eq(
    r26Res.sc2.allen_repeat_weeks,
    [1, 2, 3, 4, 5, 6],
    'R26.2: Sunday player imported upon arrival',
  );

  // Scenario 3 assertions
  eq(r26Res.sc3.weeks, [1, 2, 4, 5], 'R26.3: Bye/inactive week excluded from game logs');
  eq(
    r26Res.sc3.games_played,
    4,
    'R26.3: Games played reflects actual participation rows, not calendar week',
  );

  // Scenario 4 assertions
  eq(r26Res.sc4.neg_log_pts, -2.5, 'R26.4: Negative fantasy points game log preserved');
  eq(r26Res.sc4.neg_pts_total, -2.5, 'R26.4: Negative points counted in season summary');
  eq(r26Res.sc4.k_row_pts, 8.0, 'R26.4: Kicker appearance imported');
  eq(r26Res.sc4.k_row_snap_pct, 0.0, 'R26.4: Kicker snap pct is 0');
  eq(r26Res.sc4.dst_row_pts, 12.0, 'R26.4: DST appearance imported');
  eq(r26Res.sc4.dst_row_snap_pct, 0.0, 'R26.4: DST snap pct is 0');

  // Scenario 5 assertions
  eq(r26Res.sc5.logs_len, 1, 'R26.5: Unfinished schedule does not suppress player stats');
  eq(r26Res.sc5.pts, 28.5, 'R26.5: Stats imported accurately');

  // Scenario 6 assertions
  eq(
    r26Res.sc6.baker_rows_after_reconciliation,
    0,
    'R26.6: Phantom Baker Mayfield row pruned during authoritative sync',
  );
  eq(r26Res.sc6.allen_week1_pts, 17.5, 'R26.6: Corrected score updated in-place');
  eq(r26Res.sc6.allen_week1_count, 1, 'R26.6: No duplicate rows created');

  // Scenario 7 assertions
  eq(r26Res.sc7.ok, false, 'R26.7: Partial failure returns ok false');
  eq(r26Res.sc7.failed_weeks, [5], 'R26.7: Failed weeks identified');
  eq(r26Res.sc7.empty_weeks, [6], 'R26.7: Empty current week awaiting publication identified');
  eq(r26Res.sc7.refreshed_weeks, [1, 2, 3, 4], 'R26.7: Prior successful weeks refreshed');
  eq(r26Res.sc7.cached, true, 'R26.7: Cached is true when last-good data exists');
  eq(r26Res.sc7.w5_retained, 1, 'R26.7: Last-good row retained for failed week');

  // Scenario 8 assertions
  eq(r26Res.sc8.ok, false, 'R26.8: Offline provider returns ok false');
  eq(r26Res.sc8.total_logs, 0, 'R26.8: Zero fake logs created on offline empty database');
  eq(r26Res.sc8.dossier_logs_len, 0, 'R26.8: Dossier returns empty game logs');

  // Scenario 9 assertions
  eq(r26Res.sc9.mismatch_ok, false, 'R26.9: Mismatched season returns ok false');
  eq(r26Res.sc9.mismatch_requested_weeks, [], 'R26.9: Mismatched season does not guess [1, 2]');
  eq(r26Res.sc9.invalid_week_ok, false, 'R26.9: Week 19 rejected by validation');
  assert(r26Res.sc9.invalid_week_err.includes('19'), 'R26.9: Error mentions invalid week 19');
  eq(r26Res.sc9.explicit_requested_weeks, [2, 3], 'R26.9: Explicit weeks subset supported');

  // Scenario 10 assertions
  eq(r26Res.sc10.custom_preserved, 1, 'R26.10: Unmapped player preserved during sync');

  // Scenario 11 assertions
  eq(r26Res.sc11.schedules_ok, false, 'R26.11: Schedule fallback marks schedules ok false');
  eq(r26Res.sc11.refresh_ok, false, 'R26.11: Schedule fallback surfaces as not full success');

  // Scenario 12 assertions
  eq(r26Res.sc12.gen_preserved, true, 'R26.12: Force refresh does not bump projection generation');

  // Scenario 13 assertions: prevalidation rejects NaN, inf, and invalid rank before mutation
  eq(r26Res.sc13.failed_weeks, [1, 3], 'R26.13: Weeks with NaN or malformed rank marked failed');
  eq(r26Res.sc13.refreshed_weeks, [2], 'R26.13: Valid week 2 continues and succeeds');
  eq(r26Res.sc13.w1_count, 0, 'R26.13: Week 1 unmutated on malformed NaN record');
  eq(r26Res.sc13.w2_count, 1, 'R26.13: Week 2 inserted on valid record');
  eq(r26Res.sc13.w3_count, 0, 'R26.13: Week 3 unmutated on invalid pos_rank');

  // Scenario 14 assertions: dossier consumed fields prevalidated
  eq(r26Res.sc14.failed_weeks, [1], 'R26.14: Malformed pass_yd marked failed');
  eq(r26Res.sc14.w14_count, 0, 'R26.14: Unmutated database on malformed dossier field');

  // Scenario 15 assertions: missing gp in current week does not erase confirmed gp; explicit gp=0 does
  eq(
    r26Res.sc15.preserved_on_missing_gp,
    1,
    'R26.15: Partial metadata without gp key preserves confirmed appearance',
  );
  eq(
    r26Res.sc15.deleted_on_explicit_zero_gp,
    0,
    'R26.15: Explicit gp=0 downgrades and removes appearance',
  );

  // Scenario 16 assertions: mapped player with partial pinfo preserves existing row
  eq(
    r26Res.sc16.partial_preserved,
    1,
    'R26.16: Player with incomplete pinfo preserves existing row',
  );

  // Scenario 17 assertions: stable deduplication of explicit weeks
  eq(r26Res.sc17.requested_weeks, [3, 1, 2], 'R26.17: Explicit weeks deduplicated stably');
  eq(
    r26Res.sc17.fetch_calls,
    ['3', '1', '2'],
    'R26.17: Exact 3 fetch calls made without repeated fetch',
  );

  // Scenario 18 assertions: Native DEF shape canonical name resolution, DST normalization, and weekly persistence (C3)
  eq(
    r26Res.sc18.resolved_name,
    'San Francisco 49ers',
    'C3: Native DEF shape resolves to canonical full name',
  );
  eq(r26Res.sc18.resolved_pos, 'DST', 'C3: Native DEF position normalized to DST');
  eq(r26Res.sc18.resolved_team, 'SF', 'C3: Native DEF team falls back to provider ID');
  eq(r26Res.sc18.sync_ok, true, 'C3: Weekly stats sync completes successfully for native defense');
  eq(r26Res.sc18.stats_pos, 'DST', 'C3: Weekly game log persisted with normalized DST pos');
  eq(r26Res.sc18.stats_team, 'SF', 'C3: Weekly game log persisted with provider team SF');
  eq(r26Res.sc18.stats_pts, 12.0, 'C3: Weekly game log points persisted accurately');
  eq(
    r26Res.sc18.unnormalized_def_count,
    0,
    'C3: No unnormalized DEF positions remain in player_game_logs',
  );
} finally {
  cleanupTempDir();
}

const success = finishSuite('Player Details Intelligence Dossier & Matchup Engine');
if (!success) {
  process.exit(1);
}
