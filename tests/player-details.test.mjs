// Test Suite for Player Details Intelligence Dossier
// Covers: Backend Dossier Engine, 18-Week Schedules, 2026 Game Logs & Stats,
// Depth Chart Unit Rooms, Defensive Matchup Rankings, Multi-League Portfolio Matrix,
// and Frontend Dossier Modal Rendering & Tab Navigation.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import vm from 'node:vm';
import { assert, eq, finishSuite, printSuiteHeader, resetFailures } from './test-helper.mjs';

resetFailures();
printSuiteHeader('Player Details Intelligence Dossier & Matchup Engine');

const tempDir = mkdtempSync(join(tmpdir(), 'fantasy-player-details-'));
const TEST_DB = join(tempDir, 'dossier.db');
try {
  const pyRunner = (script) => {
    const output = execFileSync(process.execPath ? 'python' : 'python3', ['-c', script], {
      encoding: 'utf-8',
      env: { ...process.env, TEST_DB },
    });
    return JSON.parse(output.trim());
  };

  // ----------------------------------------------------------------------------
  // 1. Pipeline Initialization & Database Schema
  // ----------------------------------------------------------------------------
  const initScript = `
import json, sys, os
sys.path.insert(0, os.path.abspath('.'))
from scripts import in_season_manager as mgr
from scripts import espn_client as ec

# Exercise the deterministic offline data path rather than depending on live 2026 feeds.
def offline_feed(*args, **kwargs):
    raise OSError("offline test fixture")
ec.fetch_espn_json = offline_feed
mgr.urllib.request.urlopen = offline_feed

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
# The offline fallback marks opponents TBD. Give Week 3 a real matchup so
# the dossier can exercise its next-opponent and defensive-rank behavior.
schedule = json.loads(cur.execute(
    "SELECT schedule_json FROM nfl_team_schedules WHERE season=2026 AND team='TB'"
).fetchone()[0])
schedule[2]["opponent"] = "BUF"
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
  const byeWk = sched.find((g) => g.opponent === 'BYE');
  assert(byeWk != null, 'Schedule includes the official bye week');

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
        addEventListener: () => {},
        appendChild: () => {},
      };
      elements[id] = el;
      return el;
    };

    const modalbox = createElement('playerModalbox');
    const overlay = createElement('playerOverlay');
    overlay.style.display = 'none';

    const doc = {
      getElementById(id) {
        if (!elements[id]) {
          return createElement(id);
        }
        return elements[id];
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

  // Test Watchlist Toggle from Dossier
  context.toggleWatchlist = async () => {};
  await context.toggleDossierWatchlist('Baker Mayfield');
  assert(
    context.inSeasonState.activePlayerDetails.player.is_watchlisted !== undefined,
    'toggleDossierWatchlist updates player watchlist status',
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
  const waiversHtml = containerEl.innerHTML;

  assert(
    waiversHtml.includes("openPlayerModal('Tre\\' Harris')"),
    "Waivers table renders escaped openPlayerModal handler for Tre' Harris",
  );
  assert(
    waiversHtml.includes("toggleWaiverWatchlist('Tre\\' Harris')"),
    "Waivers table renders escaped toggleWaiverWatchlist handler for Tre' Harris",
  );
  assert(
    waiversHtml.includes("openWaiverNoteModal('Tre\\' Harris')"),
    "Waivers table renders escaped openWaiverNoteModal handler for Tre' Harris",
  );

  // Test openPlayerModal for Tre' Harris
  await context.openPlayerModal("Tre' Harris");
  eq(overlay.style.display, 'flex', "openPlayerModal shows overlay for Tre' Harris");
  assert(modalbox.innerHTML.includes("Tre' Harris"), 'Modal header displays "Tre\' Harris"');
  assert(
    modalbox.innerHTML.includes('Overview &amp; Matchup') ||
      modalbox.innerHTML.includes('Overview & Matchup'),
    'Renders overview tab',
  );
  assert(
    modalbox.innerHTML.includes('dossier-tab-btn active'),
    'Active tab button styled with active class',
  );
  assert(
    modalbox.innerHTML.includes("toggleDossierWatchlist('Tre\\' Harris')"),
    'Watchlist button in dossier header has escaped name',
  );
  assert(
    modalbox.innerHTML.includes("openWaiverNoteModal('Tre\\' Harris')"),
    'Notes button in dossier header has escaped name',
  );

  // Test tab switching
  context.setPlayerModalTab('logs');
  eq(context.inSeasonState.activePlayerModalTab, 'logs', 'Switched to logs tab');
  assert(modalbox.innerHTML.includes('Game Logs'), 'Logs tab renders');

  context.setPlayerModalTab('depth');
  eq(context.inSeasonState.activePlayerModalTab, 'depth', 'Switched to depth tab');
  assert(
    modalbox.innerHTML.includes("openPlayerModal('Quentin Johnston')"),
    'Depth chart tab renders sub-player links',
  );

  // Test watchlist toggling for Tre' Harris
  context.inSeasonManager.toggleWatchlist = async (playerName) => {
    const norm = context.normalizePlayerName(playerName);
    if (context.inSeasonState.watchlist[norm] !== undefined) {
      delete context.inSeasonState.watchlist[norm];
    } else {
      context.inSeasonState.watchlist[norm] = 'Target';
    }
  };
  context.toggleWatchlist = context.inSeasonManager.toggleWatchlist;
  await context.toggleDossierWatchlist("Tre' Harris");
  assert(
    context.inSeasonState.activePlayerDetails.player.is_watchlisted,
    "toggleDossierWatchlist toggles Tre' Harris watchlist status to true",
  );

  // Test openPlayerModal for De'Zhaun Stribling
  await context.openPlayerModal("De'Zhaun Stribling");
  eq(overlay.style.display, 'flex', "openPlayerModal shows overlay for De'Zhaun Stribling");
  assert(
    modalbox.innerHTML.includes("De'Zhaun Stribling"),
    'Modal header displays "De\'Zhaun Stribling"',
  );
  context.closePlayerModal();

  // Test Waiver Note Modal for Tre' Harris
  context.inSeasonManager.saveWatchlistNote = async (playerName, note) => {
    const norm = context.normalizePlayerName(playerName);
    context.inSeasonState.watchlist[norm] = note;
  };
  context.openWaiverNoteModal("Tre' Harris");
  eq(overlay.style.display, 'flex', 'openWaiverNoteModal opens overlay');
  assert(
    modalbox.innerHTML.includes("Waiver Note: Tre' Harris"),
    'Modal title includes player name',
  );
  assert(
    modalbox.innerHTML.includes("saveWaiverNote('Tre\\' Harris')"),
    'Save button contains escaped player name',
  );

  elements.waiver_note_textarea.value = 'High priority waiver stash';
  await context.saveWaiverNote("Tre' Harris");
  eq(overlay.style.display, 'none', 'saveWaiverNote closes overlay');
  const normKey = context.normalizePlayerName("Tre' Harris");
  eq(
    context.inSeasonState.watchlist[normKey],
    'High priority waiver stash',
    "Watchlist note saved for Tre' Harris",
  );
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}

const success = finishSuite('Player Details Intelligence Dossier & Matchup Engine');
if (!success) {
  process.exit(1);
}
