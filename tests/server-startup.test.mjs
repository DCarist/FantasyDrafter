// Test suite for Server Startup & 1-Click Opener

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { assert, eq, finishSuite, printSuiteHeader, resetFailures } from './test-helper.mjs';

resetFailures();
printSuiteHeader('Server Startup & 1-Click Launchers');

// --- Test 1: Launcher Scripts Existence ---
assert(existsSync('start.bat'), 'start.bat exists in repository root');
assert(existsSync('start.ps1'), 'start.ps1 exists in repository root');

// --- Test 3: package.json Script Commands ---
assert(existsSync('package.json'), 'package.json exists');
const pkg = JSON.parse(readFileSync('package.json', 'utf-8'));
assert(Boolean(pkg.scripts), 'package.json defines scripts');
eq(pkg.scripts.start, 'python server.py', 'npm start invokes python server.py');
eq(
  pkg.scripts['start:headless'],
  'python server.py --no-browser',
  'npm run start:headless passes --no-browser',
);
eq(pkg.scripts.serve, 'python server.py', 'npm run serve alias invokes python server.py');

// --- Test 4: server.py CLI Argument Parsing & Help Flags ---
const helpResult = spawnSync('python', ['server.py', '--help'], { encoding: 'utf-8' });
eq(helpResult.status, 0, 'python server.py --help exits with code 0');
assert(
  helpResult.stdout.includes('--no-browser'),
  'server.py documents --no-browser flag in help output',
);
assert(helpResult.stdout.includes('--port'), 'server.py documents --port flag in help output');
assert(
  helpResult.stdout.includes('--skip-update'),
  'server.py documents --skip-update flag in help output',
);
assert(helpResult.stdout.includes('--update'), 'server.py documents --update flag in help output');
assert(
  helpResult.stdout.includes('--max-age'),
  'server.py documents --max-age flag in help output',
);

// Dispatch real handler methods against an in-memory HTTP response. A source
// string containing an endpoint name does not prove that it is reachable.
const handlerScript = `
import io, json
from unittest.mock import patch
from server import SyncRelayHandler

def request(path, method, body=b''):
    handler = SyncRelayHandler.__new__(SyncRelayHandler)
    handler.path = path
    handler.wfile = io.BytesIO()
    handler.rfile = io.BytesIO(body)
    handler.headers = {'Content-Length': str(len(body))}
    statuses, headers = [], {}
    handler.send_response = lambda status: statuses.append(status)
    handler.send_header = lambda name, value: headers.__setitem__(name, value)
    handler.end_headers = lambda: None
    with patch('server.log_event') as log:
        getattr(handler, method)()
    return statuses[0], headers, handler.wfile.getvalue().decode(), log.call_args is not None

favicon = request('/favicon.ico', 'do_GET')
logged = request('/api/sync/log', 'do_POST', json.dumps({'message': 'fixture'}).encode())
print(json.dumps({'favicon': favicon, 'logged': logged}))
`;
const handlerResult = spawnSync('python', ['-c', handlerScript], { encoding: 'utf-8' });
eq(
  handlerResult.status,
  0,
  `HTTP handler dispatches (${handlerResult.stderr || 'no Python errors'})`,
);
if (handlerResult.status === 0) {
  const { favicon, logged } = JSON.parse(handlerResult.stdout);
  eq(favicon[0], 200, 'Favicon GET succeeds');
  eq(favicon[1]['Content-Type'], 'image/svg+xml', 'Favicon serves SVG');
  assert(favicon[2].includes('<svg'), 'Favicon body contains SVG markup');
  eq(logged[0], 200, 'Log POST succeeds');
  eq(JSON.parse(logged[2]), { ok: true }, 'Log POST acknowledges the message');
  assert(logged[3], 'Log POST records the submitted message');
}

// --- Test 7: Player Data Age Evaluation ---
const ageCheckResult = spawnSync(
  'python',
  [
    '-c',
    'from server import get_player_data_age; age, d = get_player_data_age(); assert age is not None; print(f"{age},{d}")',
  ],
  { encoding: 'utf-8' },
);
eq(ageCheckResult.status, 0, 'get_player_data_age runs without error');
assert(/\b\d{4}-\d{2}-\d{2}\b/.test(ageCheckResult.stdout), 'get_player_data_age returns a date');

// Rankings freshness must not suppress startup NFL updates.
const startupRefreshScript = `
import contextlib, functools, io, json, os, tempfile
from unittest.mock import patch
import server
from scripts import in_season_manager as mgr, espn_client

with tempfile.TemporaryDirectory(prefix="startup-nfl-") as directory:
    db = os.path.join(directory, "manager.db")
    real_refresh = mgr.refresh_nfl_data
    points = 12
    offline = False

    def weekly_response(request, **kwargs):
        if offline:
            raise OSError("fixture feed unavailable")
        return io.BytesIO(json.dumps({"fixture": {"gp": 1, "pts_ppr": points}}).encode())

    scoreboard = {"events": [{
        "competitions": [{"competitors": [
            {"homeAway": "home", "team": {"abbreviation": "MIN"}},
            {"homeAway": "away", "team": {"abbreviation": "GB"}}
        ]}]
    }]}

    def persisted():
        with contextlib.closing(mgr.get_db_connection(db)) as conn:
            return [list(row) for row in conn.execute(
                "SELECT week, fantasy_pts_ppr FROM player_game_logs ORDER BY week"
            )]

    with (
        patch.object(server, "get_player_data_age", return_value=(0, "2026-10-18")),
        patch.object(server.subprocess, "run", side_effect=AssertionError("fresh rankings must not update")),
        patch.object(mgr, "refresh_nfl_data", functools.partial(real_refresh, db_path=db)),
        patch.object(mgr, "_fetch_nfl_state", return_value={"status": "ready", "season": 2026, "week": 2}),
        patch.object(mgr, "load_sleeper_players", return_value={
            "fixture": {"full_name": "Startup Runner", "position": "RB", "team": "MIN"}
        }),
        patch.object(espn_client, "fetch_espn_json", return_value=scoreboard),
        patch.object(mgr.urllib.request, "urlopen", side_effect=weekly_response),
        contextlib.redirect_stdout(io.StringIO()) as output,
    ):
        mgr.init_db(db)
        def complete_startup(**kwargs):
            worker = server.ensure_player_data_fresh(**kwargs)
            if worker is not None:
                worker.join(timeout=5.0)
                assert not worker.is_alive(), "Startup fixture worker did not complete"
            return worker
        complete_startup()
        fresh = persisted()
        points = 24
        with (
            patch.object(server, "get_player_data_age", return_value=(10, "2026-10-08")),
            patch.object(server.subprocess, "run", return_value=type("Result", (), {"returncode": 1})()),
        ):
            complete_startup()
        rankings_failed = persisted()
        points = 36
        complete_startup(skip=True, force=True)
        skipped = persisted()
        offline = True
        complete_startup()
        retained = persisted()
        with patch.object(mgr, "refresh_nfl_data", side_effect=RuntimeError("fixture database unavailable")):
            complete_startup()
        warnings = output.getvalue()
    print(json.dumps({
        "fresh": fresh, "rankings_failed": rankings_failed,
        "skipped": skipped, "retained": retained,
        "outage_warning": "fixture feed unavailable" in warnings,
        "exception_warning": "fixture database unavailable" in warnings,
    }))
`;
const startupRefreshResult = spawnSync('python', ['-'], {
  input: startupRefreshScript,
  encoding: 'utf-8',
});
eq(
  startupRefreshResult.status,
  0,
  `Startup refresh fixture completes (${startupRefreshResult.stderr})`,
);
if (startupRefreshResult.status === 0) {
  const result = JSON.parse(startupRefreshResult.stdout);
  eq(
    result.fresh,
    [
      [1, 12],
      [2, 12],
    ],
    'Fresh rankings still allow startup to persist current NFL logs',
  );
  eq(
    result.rankings_failed,
    [
      [1, 12],
      [2, 24],
    ],
    'Rankings failure does not block NFL current-week updates while preserving fresh historical weeks',
  );
  eq(
    result.skipped,
    [
      [1, 12],
      [2, 24],
    ],
    '--skip-update preserves logs even with --update',
  );
  eq(
    result.retained,
    [
      [1, 12],
      [2, 24],
    ],
    'Startup feed outage retains last-good logs',
  );
  assert(result.outage_warning, 'Startup reports incomplete NFL refresh');
  assert(result.exception_warning, 'Startup reports NFL exceptions without aborting');
}

// --- Test 8: Player News & Manager Route Protections & Dispatch ---
const newsRoutesScript = `
import contextlib, functools, http.server, io, json, os, tempfile, threading, urllib.error, urllib.request
from unittest.mock import patch, MagicMock
from server import SyncRelayHandler
import scripts.in_season_manager as mgr
import server

def request(path, method, body=b'', client_ip='127.0.0.1', headers=None, capture_logs=False):
    handler = SyncRelayHandler.__new__(SyncRelayHandler)
    handler.path = path
    handler.client_address = (client_ip, 54321)
    handler.command = method.replace("do_", "")
    handler.request_version = "HTTP/1.1"
    handler.extra_response_headers = []
    handler.directory = server.DIRECTORY
    handler.wfile = io.BytesIO()
    handler.rfile = io.BytesIO(body)
    hdrs = {'Content-Length': str(len(body)), 'Host': 'localhost:8517', 'Origin': 'http://localhost:8517'}
    if headers:
        hdrs.update(headers)
    handler.headers = hdrs
    statuses, res_headers = [], {}
    handler.send_response = lambda status, *args: statuses.append(status)
    handler.send_header = lambda name, value: res_headers.__setitem__(name, value)
    handler.end_headers = lambda: None
    handler.send_error = lambda code, *args: (statuses.append(code), handler.end_headers())
    captured_logs = []
    if capture_logs:
        with patch('server.log_event', side_effect=lambda msg, **kw: captured_logs.append(msg)):
            getattr(handler, method)()
    else:
        with patch('server.log_event'):
            getattr(handler, method)()
    status = statuses[0] if statuses else 200
    res_body = handler.wfile.getvalue().decode('utf-8')
    try:
        parsed_body = json.loads(res_body)
    except Exception:
        parsed_body = res_body
    if capture_logs:
        return status, res_headers, parsed_body, captured_logs
    return status, res_headers, parsed_body

results = {}

# 1. GET news feed
mock_feed = MagicMock(return_value={
    "news": [{"id": "n1", "player_name": "Patrick Mahomes", "headline": "Threw 3 TDs"}],
    "meta": {"unique_players": 1, "total_items": 1}
})
with patch.object(mgr, 'get_news_feed', mock_feed, create=True):
    status, _, data = request('/api/manager/news?impact=injury&league_id=lg1&players=Patrick%20Mahomes,Travis%20Kelce&limit=10&offset=5', 'do_GET')
    results['get_news'] = {
        'status': status,
        'data': data,
        'kwargs': mock_feed.call_args[1]
    }

# 2. POST news refresh with sync_rosters=true and partial league failure
mock_get_leagues = MagicMock(return_value=[
    {"id": "lg_sleeper", "platform": "sleeper", "season": "2026", "name": "Sleeper League", "settings": {"remote_league_id": "12345"}},
    {"id": "lg_espn", "platform": "espn", "season": "2026", "name": "ESPN League", "settings": {"remote_league_id": "67890"}},
])
def mock_portfolio_sync(leagues, manual_drafts=None, db_path=None):
    statuses = []
    for lg in leagues:
        lid = lg.get("id")
        if lid == "lg_sleeper":
            statuses.append({"ok": True, "league_id": "lg_sleeper", "platform": "sleeper", "teams_synced": 10, "status": "synced"})
        elif lid == "lg_espn":
            statuses.append({"ok": False, "league_id": "lg_espn", "platform": "espn", "error": "ESPN connection timeout", "status": "failed"})
        else:
            statuses.append({"ok": True, "league_id": lid, "status": "synced"})
    return statuses
mock_sync_portfolio_fn = MagicMock(side_effect=mock_portfolio_sync)
mock_refresh_news = MagicMock(return_value={"status": "ok", "provider_status": {"cbs": "ok"}})

import server
server.last_news_refresh_time = 0.0
with patch.object(mgr, 'get_leagues', mock_get_leagues), \
     patch.object(mgr, 'sync_portfolio_leagues', mock_sync_portfolio_fn, create=True), \
     patch.object(mgr, 'get_current_season', MagicMock(return_value="2026")), \
     patch.object(mgr, 'refresh_player_news', mock_refresh_news, create=True):
    status, _, data = request('/api/manager/news/refresh', 'do_POST', json.dumps({"sync_rosters": True}).encode())
    force_passed_sync = mock_refresh_news.call_args[1].get('force')
    status_spam, _, data_spam = request('/api/manager/news/refresh', 'do_POST', json.dumps({"sync_rosters": True}).encode())
    results['refresh_sync'] = {
        'status': status,
        'data': data,
        'refresh_called': mock_refresh_news.call_count,
        'force_passed': force_passed_sync,
        'spam_status': status_spam,
        'spam_data': data_spam,
    }

# 3. POST news refresh with sync_rosters=false (stale-on-open preserves TTL)
server.last_news_refresh_time = 0.0
mock_refresh_news.reset_mock()
with patch.object(mgr, 'refresh_player_news', mock_refresh_news, create=True):
    status, _, data = request('/api/manager/news/refresh', 'do_POST', json.dumps({"sync_rosters": False}).encode())
    force_passed_nosync = mock_refresh_news.call_args[1].get('force')
    results['refresh_nosync'] = {
        'status': status,
        'data': data,
        'refresh_called': mock_refresh_news.call_count,
        'force_passed': force_passed_nosync,
    }

# 3b. POST news refresh with dynamic season resolution (future year 2027)
mock_get_leagues_future = MagicMock(return_value=[
    {"id": "lg_2026", "platform": "manual", "season": "2026", "name": "Old 2026 League"},
    {"id": "lg_2027", "platform": "manual", "season": "2027", "name": "Current 2027 League"},
])
mock_get_season = MagicMock(return_value="2027")
mock_sync_future = MagicMock(side_effect=lambda leagues, **kw: [{"ok": True, "league_id": lg.get("id"), "status": "synced"} for lg in leagues])
with patch.object(mgr, 'get_leagues', mock_get_leagues_future), \
     patch.object(mgr, 'sync_portfolio_leagues', mock_sync_future, create=True), \
     patch.object(mgr, 'get_current_season', mock_get_season, create=True), \
     patch.object(mgr, 'refresh_player_news', mock_refresh_news, create=True):
    status, _, data = request('/api/manager/news/refresh', 'do_POST', json.dumps({"sync_rosters": True, "force": True}).encode())
    results['refresh_future_season'] = {
        'status': status,
        'data': data,
        'synced_leagues': [s['league_id'] for s in data.get('league_statuses', [])]
    }

# 4. POST team selection valid & invalid
mock_set_team = MagicMock(return_value={"id": "lg1", "my_team_id": "team3"})
with patch.object(mgr, 'set_my_team', mock_set_team, create=True):
    s_valid, _, d_valid = request('/api/manager/leagues/team', 'do_POST', json.dumps({"league_id": "lg1", "team_id": "team3"}).encode())
    results['team_valid'] = {'status': s_valid, 'data': d_valid}

mock_set_team_err = MagicMock(side_effect=ValueError("Team 99 not found in league"))
with patch.object(mgr, 'set_my_team', mock_set_team_err, create=True):
    s_invalid, _, d_invalid = request('/api/manager/leagues/team', 'do_POST', json.dumps({"league_id": "lg1", "team_id": "99"}).encode())
    results['team_invalid'] = {'status': s_invalid, 'data': d_invalid}

s_missing, _, d_missing = request('/api/manager/leagues/team', 'do_POST', b'{}')
results['team_missing'] = {'status': s_missing, 'data': d_missing}
# Unauthorized news actions must not touch upstream feeds or change ownership.
server.last_news_refresh_time = 0.0
with patch.object(mgr, 'refresh_player_news', MagicMock(return_value={"status": "ok"})) as blocked_feed:
    denied_refresh, _, _ = request('/api/manager/news/refresh', 'do_POST', json.dumps({"force": True, "sync_rosters": True}).encode(), headers={'Origin': 'http://evil.example'})
    results['refresh_forbidden'] = {'status': denied_refresh, 'fetches': blocked_feed.call_count}
denied_refresh_options, _, _ = request('/api/manager/news/refresh', 'do_OPTIONS', headers={'Origin': 'http://evil.example'})
results['refresh_options_forbidden'] = {'status': denied_refresh_options}
with patch.object(mgr, 'set_my_team', MagicMock()) as blocked_selection:
    denied_team, _, _ = request('/api/manager/leagues/team', 'do_POST', json.dumps({"league_id": "lg1", "team_id": "team3"}).encode(), headers={'Origin': 'http://evil.example'})
    results['team_forbidden'] = {'status': denied_team, 'selections': blocked_selection.call_count}

# 5. AI summary route protections
s_ext, _, d_ext = request('/api/manager/news/summary', 'do_POST', json.dumps({"name": "Patrick Mahomes"}).encode(), client_ip='192.168.1.100')
results['ai_ext'] = {'status': s_ext, 'data': d_ext}

s_cors, _, d_cors = request('/api/manager/news/summary', 'do_POST', json.dumps({"name": "Patrick Mahomes"}).encode(), headers={'Origin': 'http://evil.com', 'Sec-Fetch-Site': 'cross-site'})
results['ai_cors'] = {'status': s_cors, 'data': d_cors}

s_opt_cors, _, _ = request('/api/manager/news/summary', 'do_OPTIONS', headers={'Origin': 'http://evil.com'})
results['ai_options_cors'] = {'status': s_opt_cors}

s_cross_port, _, d_cross_port = request('/api/manager/news/summary', 'do_POST', json.dumps({"name": "Patrick Mahomes"}).encode(), headers={'Host': 'localhost:8517', 'Origin': 'http://localhost:3000'})
results['ai_cross_port'] = {'status': s_cross_port, 'data': d_cross_port}
s_cross_scheme, _, d_cross_scheme = request('/api/manager/news/summary', 'do_POST', json.dumps({"name": "Patrick Mahomes"}).encode(), headers={'Host': 'localhost:8517', 'Origin': 'https://localhost:8517', 'X-Forwarded-Proto': 'https'})
results['ai_cross_scheme'] = {'status': s_cross_scheme, 'data': d_cross_scheme}
mock_summary = MagicMock(return_value={"status": "ok", "pros": [{"text": "Elite", "article_ids": ["a1"]}], "cons": [], "model": "qwen3:1.7b"})
with patch.object(mgr, 'get_player_news_summary', mock_summary, create=True):
    s_cli, _, d_cli = request('/api/manager/news/summary', 'do_POST', json.dumps({"name": "Patrick Mahomes", "model": "qwen3:1.7b"}).encode(), headers={'Host': 'localhost:8517'})
    results['ai_cli_valid'] = {'status': s_cli, 'data': d_cli}

s_bad_model, _, d_bad_model = request('/api/manager/news/summary', 'do_POST', json.dumps({"name": "Patrick Mahomes", "model": "bad-model"}).encode())
results['ai_bad_model'] = {'status': s_bad_model, 'data': d_bad_model}

s_bad_name, _, d_bad_name = request('/api/manager/news/summary', 'do_POST', json.dumps({"name": "<script>"}).encode())
results['ai_bad_name'] = {'status': s_bad_name, 'data': d_bad_name}

with patch.object(mgr, 'get_player_news_summary', mock_summary, create=True):
    s_good, _, d_good = request('/api/manager/news/summary', 'do_POST', json.dumps({"name": "Patrick Mahomes", "model": "qwen3:1.7b"}).encode())
    results['ai_valid'] = {'status': s_good, 'data': d_good}

with patch.object(mgr, 'get_player_news_summary', mock_summary, create=True):
    s_dst, _, d_dst = request('/api/manager/news/summary', 'do_POST', json.dumps({"name": "49ers D/ST", "model": "qwen3:1.7b"}).encode())
    results['ai_dst_valid'] = {'status': s_dst, 'data': d_dst}
    s_accented, _, d_accented = request('/api/manager/news/summary', 'do_POST', json.dumps({"name": "Ka'imi Fairbairn", "model": "qwen3:1.7b"}).encode())
    results['ai_accented_valid'] = {'status': s_accented, 'data': d_accented}

s_ctrl, _, d_ctrl = request('/api/manager/news/summary', 'do_POST', json.dumps({"name": "Patrick\\nMahomes"}).encode())
results['ai_control_char'] = {'status': s_ctrl, 'data': d_ctrl}
# 6. AI clear summaries
mock_clear = MagicMock(return_value=3)
with patch.object(mgr, 'clear_player_news_summaries', mock_clear, create=True):
    s_clear, _, d_clear = request('/api/manager/news/summaries/clear', 'do_POST', b'{}')
    results['ai_clear'] = {'status': s_clear, 'data': d_clear}

mock_clear_alias = MagicMock(return_value=2)
with patch.object(mgr, 'clear_player_news_summaries', mock_clear_alias, create=True):
    s_alias, _, d_alias = request('/api/manager/news/clear', 'do_POST', b'{}')
    results['ai_clear_alias'] = {'status': s_alias, 'data': d_alias}

# 8. Manager status API version & legacy distinguishability
mock_status_leagues = MagicMock(return_value=[{"id": "lg1"}])
with patch.object(mgr, 'get_leagues', mock_status_leagues):
    s_status, _, d_status = request('/api/manager/status', 'do_GET')
    results['manager_status'] = {
        'status': s_status,
        'data': d_status,
        'has_version': 'manager_api_version' in d_status,
        'version': d_status.get('manager_api_version'),
        'version_is_int': isinstance(d_status.get('manager_api_version'), int)
    }

legacy_response = {"ok": True, "status": "online", "leagues_count": 0, "db_path": "data/in-season.db"}
results['legacy_distinguishable'] = {
    'legacy_has_version': 'manager_api_version' in legacy_response,
    'current_has_version': 'manager_api_version' in d_status,
    'legacy_version': legacy_response.get('manager_api_version'),
    'current_version': d_status.get('manager_api_version'),
    'is_distinguishable': ('manager_api_version' not in legacy_response) and (d_status.get('manager_api_version') == 2)
}

# 9. Structured 404 for unknown manager GET and POST routes
s_404_get, _, d_404_get = request('/api/manager/nonexistent_get_path', 'do_GET')
results['manager_get_404'] = {
    'status': s_404_get,
    'data': d_404_get,
}

s_404_post, _, d_404_post = request('/api/manager/nonexistent_post_path', 'do_POST', b'{}')
results['manager_post_404'] = {
    'status': s_404_post,
    'data': d_404_post,
}

# 10. Structured 500 on news refresh exception (with embedded fake secret URL)
server.last_news_refresh_time = 0.0
mock_refresh_error = MagicMock(side_effect=Exception("Database disk I/O error on https://db.internal/sync?auth=SUPER_SECRET_DB_PASS_12345"))
with patch.object(mgr, 'refresh_player_news', mock_refresh_error, create=True):
    s_500, _, d_500 = request('/api/manager/news/refresh', 'do_POST', json.dumps({"sync_rosters": False, "force": True}).encode())
    results['refresh_500'] = {
        'status': s_500,
        'data': d_500,
    }

# 11. Safe news refresh logging with correlation ID, stages/outcomes, and embedded fake secrets
server.last_news_refresh_time = 0.0
mock_refresh_logging = MagicMock(return_value={
    "status": "partial",
    "provider_status": {
        "cbs": {"status": "ok", "last_success": "2026-09-25T12:00:00Z"},
        "rotowire": {
            "status": "error",
            "last_error": "HTTP 503 at https://api.rotowire.com/rss?token=PROVIDER_SECRET_TOKEN_XYZ",
            "last_success": None,
        }
    },
    "items_ingested": 4,
    "unique_players": 8,
    "last_success": "2026-09-25T12:00:00Z",
})
mock_sync_portfolio_with_secret = MagicMock(return_value=[
    {"ok": True, "league_id": "lg_sleeper", "platform": "sleeper", "teams_synced": 10, "status": "synced"},
    {"ok": False, "league_id": "lg_espn", "platform": "espn", "error": "ESPN connection timeout at https://fantasy.espn.com/api?espn_s2=LEAGUE_SECRET_COOKIE_VAL_12345&swid={LEAGUE_SECRET_SWID_67890}", "status": "failed"},
])
with patch.object(mgr, 'get_leagues', mock_get_leagues), \
     patch.object(mgr, 'sync_portfolio_leagues', mock_sync_portfolio_with_secret, create=True), \
     patch.object(mgr, 'get_current_season', MagicMock(return_value="2026")), \
     patch.object(mgr, 'refresh_player_news', mock_refresh_logging, create=True):
    s_log, _, d_log, logs_captured = request(
        '/api/manager/news/refresh', 'do_POST',
        json.dumps({
            "sync_rosters": True,
            "force": True,
            "espn_s2": "REQ_BODY_SECRET_COOKIE_555",
            "swid": "{REQ_BODY_SECRET_SWID_777}",
            "secret_key": "SUPER_SECRET_KEY"
        }).encode(),
        capture_logs=True
    )
    req_id = d_log.get('request_id')
    forbidden_tokens = [
        'LEAGUE_SECRET_COOKIE_VAL_12345',
        'LEAGUE_SECRET_SWID_67890',
        'PROVIDER_SECRET_TOKEN_XYZ',
        'SUPER_SECRET_DB_PASS_12345',
        'REQ_BODY_SECRET_COOKIE_555',
        'REQ_BODY_SECRET_SWID_777',
        'SUPER_SECRET_KEY',
    ]
    results['news_logging'] = {
        'status': s_log,
        'data': d_log,
        'request_id': req_id,
        'logs': logs_captured,
        'has_start_log': any('News refresh started' in l for l in logs_captured),
        'has_league_success_log': any("League 'lg_sleeper' (sleeper) sync ok" in l for l in logs_captured),
        'has_league_fail_log': any("League 'lg_espn' (espn) sync failed" in l for l in logs_captured),
        'has_feed_outcome_log': any("Feed 'rotowire' outcome: status=error" in l for l in logs_captured),
        'has_completion_log': any('News refresh completed in' in l for l in logs_captured),
        'all_have_req_id': all(req_id in l for l in logs_captured if req_id),
        'no_secrets_in_logs': not any(
            any(sec in l for sec in forbidden_tokens)
            for l in logs_captured
        ),
    }

# 12. Static private path protections (GET & HEAD) and public asset preservation
with tempfile.TemporaryDirectory(prefix="test-static-") as s_dir:
    os.mkdir(os.path.join(s_dir, "data"))
    os.mkdir(os.path.join(s_dir, ".git"))
    with open(os.path.join(s_dir, "data", "in_season_store.db"), "w", encoding="utf-8") as f:
        f.write("SECRET_DB_BYTES")
    with open(os.path.join(s_dir, "data", "in_season_store.db-wal"), "w", encoding="utf-8") as f:
        f.write("SECRET_WAL_BYTES")
    with open(os.path.join(s_dir, ".git", "config"), "w", encoding="utf-8") as f:
        f.write("SECRET_GIT_CONFIG")
    with open(os.path.join(s_dir, "data", "players-data.js"), "w", encoding="utf-8") as f:
        f.write("window.DRAFT_DATA = {};")

    s_http = server.ThreadedHTTPServer(
        ("127.0.0.1", 0), functools.partial(server.SyncRelayHandler, directory=s_dir)
    )
    s_thread = threading.Thread(target=s_http.serve_forever, daemon=True)
    s_thread.start()
    s_base = f"http://127.0.0.1:{s_http.server_port}"

    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    def real_static_req(path, method="GET"):
        req = urllib.request.Request(s_base + path, method=method)
        try:
            with opener.open(req, timeout=5) as resp:
                return resp.status, resp.read().decode("utf-8")
        except urllib.error.HTTPError as err:
            return err.code, err.read().decode("utf-8")

    try:
        st_db_get, _ = real_static_req('/data/in_season_store.db', 'GET')
        st_db_head, _ = real_static_req('/data/in_season_store.db', 'HEAD')
        st_wal_get, _ = real_static_req('/data/in_season_store.db-wal', 'GET')
        st_git_get, _ = real_static_req('/.git/config', 'GET')
        st_enc_git, _ = real_static_req('/%2egit/config', 'GET')
        st_dir_get, _ = real_static_req('/data/', 'GET')
        st_pub_get, d_pub = real_static_req('/data/players-data.js', 'GET')

        results['b1_static'] = {
            'db_get_status': st_db_get,
            'db_head_status': st_db_head,
            'wal_get_status': st_wal_get,
            'git_get_status': st_git_get,
            'enc_git_status': st_enc_git,
            'dir_get_status': st_dir_get,
            'pub_get_status': st_pub_get,
            'pub_loaded': 'window.DRAFT_DATA' in d_pub,
        }
    finally:
        s_http.shutdown()
        s_thread.join()
        s_http.server_close()

# 13. Manager read redaction, status without db_path, and hostile origin protections
secret_leagues = [
    {
        "id": "lg_espn_secret",
        "platform": "espn",
        "name": "Secret League",
        "season": "2026",
        "settings": {
            "remote_league_id": "123456",
            "espnS2": "SUPER_SECRET_S2_TOKEN",
            "espnSwid": "{SUPER_SECRET_SWID}",
            "scoring": "std"
        },
        "settings_json": json.dumps({
            "remote_league_id": "123456",
            "espnS2": "SUPER_SECRET_S2_TOKEN",
            "espnSwid": "{SUPER_SECRET_SWID}",
            "scoring": "std"
        }),
        "my_team_id": "3"
    }
]
with patch.object(mgr, 'get_leagues', MagicMock(return_value=secret_leagues)):
    st_hostile_get, _, _ = request('/api/manager/leagues', 'do_GET', headers={'Origin': 'http://evil.com'})
    st_loopback_get, _, d_leagues = request('/api/manager/leagues', 'do_GET')

    results['b1_redaction'] = {
        'hostile_get_status': st_hostile_get,
        'loopback_get_status': st_loopback_get,
        's2_not_in_settings': 'espnS2' not in (d_leagues.get('leagues', [{}])[0].get('settings', {}) if isinstance(d_leagues, dict) else {}),
        'swid_not_in_settings': 'espnSwid' not in (d_leagues.get('leagues', [{}])[0].get('settings', {}) if isinstance(d_leagues, dict) else {}),
        'no_s2_in_raw_json': 'SUPER_SECRET_S2_TOKEN' not in json.dumps(d_leagues),
        'no_swid_in_raw_json': 'SUPER_SECRET_SWID' not in json.dumps(d_leagues),
    }

st_hostile_status, _, d_hostile_status = request('/api/manager/status', 'do_GET', headers={'Origin': 'http://evil.com'})
results['b1_status_safe'] = {
    'status': st_hostile_status,
    'ok': d_hostile_status.get('ok') is True if isinstance(d_hostile_status, dict) else False,
    'has_api_version': 'manager_api_version' in d_hostile_status if isinstance(d_hostile_status, dict) else False,
    'db_path_omitted': 'db_path' not in d_hostile_status if isinstance(d_hostile_status, dict) else False,
}

mock_del_league = MagicMock(return_value=True)
mock_save_league = MagicMock(return_value={"id": "lg_new"})
with patch.object(mgr, 'delete_league', mock_del_league), patch.object(mgr, 'save_league', mock_save_league):
    st_hostile_del, _, _ = request('/api/manager/leagues/delete', 'do_POST', json.dumps({"id": "lg1"}).encode(), headers={'Origin': 'http://evil.com'})
    st_hostile_add, _, _ = request('/api/manager/leagues/add', 'do_POST', json.dumps({"name": "Evil"}).encode(), headers={'Origin': 'http://evil.com'})
    st_hostile_sync, _, _ = request('/api/manager/sync', 'do_POST', json.dumps({"platform": "espn"}).encode(), headers={'Origin': 'http://evil.com'})

    results['b2_hostile_mutations'] = {
        'del_status': st_hostile_del,
        'del_called': mock_del_league.call_count,
        'add_status': st_hostile_add,
        'add_called': mock_save_league.call_count,
        'sync_status': st_hostile_sync,
    }

# 14. Fresh ESPN sync initializes existing=None and reaches provider adapter
mock_espn_sync = MagicMock(return_value={"ok": True, "league_id": "fresh_espn"})
with patch.object(mgr, 'sync_espn_league', mock_espn_sync):
    st_fresh_espn, _, d_fresh_espn = request(
        '/api/manager/sync', 'do_POST',
        json.dumps({
            "platform": "espn",
            "remote_league_id": "123456",
            "season": "2026",
            "espn_s2": "NEW_S2",
            "espn_swid": "NEW_SWID"
        }).encode()
    )
    st_invalid_espn, _, d_invalid_espn = request(
        '/api/manager/sync', 'do_POST',
        json.dumps({
            "platform": "espn",
            "remote_league_id": "non_numeric_id"
        }).encode()
    )
    results['b4_fresh_espn'] = {
        'status': st_fresh_espn,
        'ok': d_fresh_espn.get('ok') if isinstance(d_fresh_espn, dict) else False,
        'adapter_called': mock_espn_sync.call_count,
        'adapter_clean_id': mock_espn_sync.call_args[0][0] if mock_espn_sync.call_count else None,
        'adapter_s2': mock_espn_sync.call_args[1].get('espn_s2') if mock_espn_sync.call_count else None,
        'invalid_status': st_invalid_espn,
    }

# 15. Provider settings save preserves stored credentials, team selection, and omits draft_state roster ingestion
stored_provider_league = {
    "id": "lg_provider_b6",
    "platform": "espn",
    "name": "Original Name",
    "season": "2026",
    "settings": {
        "platformLeagueId": "999888",
        "espnS2": "PRESERVED_SECRET_S2",
        "espnSwid": "{PRESERVED_SECRET_SWID}",
        "scoring": "ppr",
    },
    "my_team_id": "4",
    "my_team_source": "user"
}
saved_capture = []
def mock_save_capture(lid, platform, name, season, settings, my_team_id, **kw):
    saved_obj = {
        "id": lid, "platform": platform, "name": name, "season": season,
        "settings": settings, "my_team_id": my_team_id
    }
    saved_capture.append(saved_obj)
    return saved_obj

mock_ingest = MagicMock()
with patch.object(mgr, 'get_leagues', MagicMock(return_value=[stored_provider_league])), \
     patch.object(mgr, 'save_league', side_effect=mock_save_capture), \
     patch.object(mgr, 'ingest_draft_board_rosters', mock_ingest):
    st_b6, _, d_b6 = request(
        '/api/manager/leagues/add', 'do_POST',
        json.dumps({
            "id": "lg_provider_b6",
            "platform": "espn",
            "name": "Renamed Provider League",
            "settings": {
                "scoring": "half_ppr",
                "espnS2": "",
                "espnSwid": ""
            },
            "draft_state": {"settings": {"teams": 10}, "log": []}
        }).encode()
    )

    results['b6_provider_save'] = {
        'status': st_b6,
        'saved_count': len(saved_capture),
        'saved_name': saved_capture[0]['name'] if saved_capture else None,
        's2_preserved': saved_capture[0]['settings'].get('espnS2') == 'PRESERVED_SECRET_S2' if saved_capture else False,
        'swid_preserved': saved_capture[0]['settings'].get('espnSwid') == '{PRESERVED_SECRET_SWID}' if saved_capture else False,
        'platform_id_preserved': saved_capture[0]['settings'].get('platformLeagueId') == '999888' if saved_capture else False,
        'team_preserved': saved_capture[0]['my_team_id'] == '4' if saved_capture else False,
        'ingest_called': mock_ingest.call_count,
        'no_secrets_in_response': 'PRESERVED_SECRET_S2' not in json.dumps(d_b6),
    }

with patch.object(mgr, 'get_leagues', MagicMock(return_value=[])), \
     patch.object(mgr, 'save_league', side_effect=mock_save_capture), \
     patch.object(mgr, 'ingest_draft_board_rosters', mock_ingest):
    st_manual, _, _ = request(
        '/api/manager/leagues/add', 'do_POST',
        json.dumps({
            "id": "lg_manual_1",
            "platform": "manual",
            "name": "Manual Board",
            "draft_state": {"settings": {"teams": 12}, "log": []}
        }).encode()
    )
    results['b6_manual_save'] = {
        'status': st_manual,
        'ingest_called': mock_ingest.call_count > 0,
    }

# Exercise credential aliases and repeated batch registrations against real persistence.
with tempfile.TemporaryDirectory(prefix="registration-merge-") as merge_dir:
    merge_db = os.path.join(merge_dir, "manager.db")
    real_save = functools.partial(mgr.save_league, db_path=merge_db)
    real_leagues = functools.partial(mgr.get_leagues, db_path=merge_db)
    real_save("alias", "espn", "Alias League", "2026", {"espnSwid": "OLD"}, "2")
    with patch.object(mgr, "get_leagues", real_leagues), patch.object(mgr, "save_league", real_save):
        alias_status, _, _ = request(
            "/api/manager/leagues/add", "do_POST",
            json.dumps({"id": "alias", "settings": {"swid": "NEW", "espn_s_2": "NEW_S2"}}).encode()
        )
        alias_saved = next(league for league in real_leagues() if league["id"] == "alias")
        batch_status, _, _ = request(
            "/api/manager/leagues/batch-add", "do_POST",
            json.dumps({"leagues": [
                {"id": "duplicate", "platform": "espn", "name": "Initial", "my_team_id": "3",
                 "settings": {"platformLeagueId": "123456", "espnS2": "FIRST_SECRET"}},
                {"id": "duplicate", "name": "Renamed"},
                {"id": "alias", "settings": {"swid": "LATEST"}},
                {"id": "alias", "name": "Latest Name"}
            ]}).encode()
        )
        # Sleeper league registration & sync must never clobber roster_id with draft slot or username
        real_save(
            "sleeper_own",
            "sleeper",
            "Sleeper Dynasty",
            "2026",
            {"platformLeagueId": "555666777", "platformUserId": "DougC95", "username": "2", "slot": 2},
            "6",
            "platform",
        )
        request(
            "/api/manager/leagues/add",
            "do_POST",
            json.dumps({
                "id": "sleeper_own",
                "platform": "sleeper",
                "name": "Sleeper Dynasty",
                "my_team_id": "DougC95",
                "settings": {"platformLeagueId": "555666777", "platformUserId": "DougC95", "slot": 2},
            }).encode(),
        )
        request(
            "/api/manager/leagues/batch-add",
            "do_POST",
            json.dumps({
                "leagues": [
                    {
                        "id": "sleeper_own",
                        "platform": "sleeper",
                        "name": "Sleeper Dynasty",
                        "settings": {"platformLeagueId": "555666777", "platformUserId": "DougC95", "slot": 2},
                    }
                ]
            }).encode(),
        )
        captured_sleeper_sync = {}
        def mock_sync_sleeper(clean_id, my_username=None, target_league_id=None, **kw):
            captured_sleeper_sync["clean_id"] = clean_id
            captured_sleeper_sync["my_username"] = my_username
            captured_sleeper_sync["target_league_id"] = target_league_id
            return {"ok": True, "league_id": target_league_id, "teams_synced": 12}
        with patch.object(mgr, "sync_sleeper_league", side_effect=mock_sync_sleeper):
            request(
                "/api/manager/sync",
                "do_POST",
                json.dumps({"league_id": "sleeper_own"}).encode(),
            )
        # Guard: manual draft overwrite against a live Sleeper/ESPN league is rejected with 400
        manual_overwrite_ingest = MagicMock()
        with patch.object(mgr, "ingest_draft_board_rosters", manual_overwrite_ingest):
            overwrite_status, _, overwrite_body = request(
                "/api/manager/sync",
                "do_POST",
                json.dumps({
                    "league_id": "sleeper_own",
                    "platform": "manual",
                    "draft_state": {"settings": {"slot": 2}, "log": []},
                }).encode(),
            )
        # Bulk sync_all action reports exact synced/failed counts
        mock_bulk = MagicMock(return_value=[
            {"ok": True, "league_id": "sleeper_own", "name": "Sleeper Dynasty", "platform": "sleeper"},
            {"ok": False, "league_id": "alias", "name": "Latest Name", "platform": "espn", "error": "Cookie expired"},
        ])
        with patch.object(mgr, "sync_portfolio_leagues", mock_bulk):
            bulk_status, _, bulk_body = request(
                "/api/manager/sync",
                "do_POST",
                json.dumps({"action": "sync_all"}).encode(),
            )
        latest = {league["id"]: league for league in real_leagues()}
    results["registration_merge"] = {
        "alias_status": alias_status,
        "alias_credentials": alias_saved["settings"],
        "batch_status": batch_status,
        "new_settings": latest["duplicate"]["settings"],
        "new_team": latest["duplicate"]["my_team_id"],
        "new_name": latest["duplicate"]["name"],
        "existing_credentials": latest["alias"]["settings"],
        "sleeper_team": latest["sleeper_own"]["my_team_id"],
        "sleeper_username": latest["sleeper_own"]["settings"].get("username"),
        "sleeper_sync_user": captured_sleeper_sync.get("my_username"),
        "overwrite_status": overwrite_status,
        "overwrite_ok": overwrite_body.get("ok"),
        "overwrite_ingest_called": manual_overwrite_ingest.call_count,
        "bulk_status": bulk_status,
        "bulk_body": bulk_body,
    }

# Startup may return while a provider is held, but the fixture retains ownership
# of transport and logging until that worker has completed.
slow_worker_event = threading.Event()
worker_entered = threading.Event()
def slow_refresh(**kwargs):
    worker_entered.set()
    if not slow_worker_event.wait(timeout=10.0):
        raise TimeoutError("Fixture provider was never released")
    return {"ok": True, "logs_synced": 5}

captured_startup_logs = []
with (
    contextlib.redirect_stdout(io.StringIO()),
    patch.object(server, "get_player_data_age", return_value=(0, "2026-11-01")),
    patch.object(mgr, "refresh_nfl_data", side_effect=slow_refresh),
    patch("server.log_event", side_effect=lambda msg, **kw: captured_startup_logs.append(msg)),
):
    worker_skip = server.ensure_player_data_fresh(skip=True)
    running_worker = server.ensure_player_data_fresh()
    try:
        assert worker_entered.wait(timeout=5.0)
        assert running_worker.is_alive()
        has_bg_log = any("background" in message.lower() for message in captured_startup_logs)
    finally:
        slow_worker_event.set()
        running_worker.join(timeout=5.0)
    assert not running_worker.is_alive()
results["o1_worker"] = {
    "skip_returns_none": worker_skip is None,
    "has_background_log": has_bg_log,
}

print(json.dumps(results))
`;
const newsRoutesResult = spawnSync('python', ['-'], {
  input: newsRoutesScript,
  encoding: 'utf-8',
});
eq(
  newsRoutesResult.status,
  0,
  `News routes test harness dispatches (${newsRoutesResult.stderr || 'no Python errors'})`,
);
if (newsRoutesResult.status === 0) {
  const r = JSON.parse(newsRoutesResult.stdout);
  // GET news feed
  eq(r.get_news.status, 200, 'GET /api/manager/news returns 200');
  eq(r.get_news.data.ok, true, 'GET /api/manager/news returns ok: true');
  eq(r.get_news.kwargs.impact, 'injury', 'GET news passes impact parameter');
  eq(r.get_news.kwargs.league_id, 'lg1', 'GET news passes league_id parameter');
  eq(
    r.get_news.kwargs.player_names,
    ['Patrick Mahomes', 'Travis Kelce'],
    'GET news passes parsed player_names list',
  );
  eq(r.get_news.kwargs.limit, 10, 'GET news passes limit parameter');
  eq(r.get_news.kwargs.offset, 5, 'GET news passes offset parameter');

  // POST news refresh with sync_rosters=true
  eq(r.refresh_sync.status, 200, 'POST /api/manager/news/refresh returns 200');
  eq(r.refresh_sync.data.ok, true, 'POST news refresh returns ok: true');
  eq(
    r.refresh_sync.force_passed,
    true,
    'Manual Sync Now (sync_rosters=true) forces news feed refresh bypassing TTL',
  );
  eq(r.refresh_sync.spam_status, 429, 'Rapid manual clicks on Sync Now are rate-limited with 429');
  eq(r.refresh_sync.refresh_called, 1, 'News refresh feeds refreshed exactly once');
  eq(
    r.refresh_sync.data.league_statuses.length,
    2,
    'League statuses reported for all current-season leagues',
  );
  eq(r.refresh_sync.data.league_statuses[0].ok, true, 'Sleeper league sync succeeds');
  eq(
    r.refresh_sync.data.league_statuses[1].ok,
    false,
    'ESPN league sync reports failure without disguising as success',
  );
  assert(
    r.refresh_sync.data.league_statuses[1].error.includes('ESPN connection timeout'),
    'ESPN failure error message preserved in league_statuses',
  );

  // POST news refresh with sync_rosters=false
  eq(r.refresh_nosync.status, 200, 'POST news refresh with sync_rosters=false returns 200');
  eq(
    r.refresh_nosync.force_passed,
    false,
    'Stale-on-open (sync_rosters=false) preserves TTL (force=false)',
  );
  eq(r.refresh_nosync.data.league_statuses.length, 0, 'No leagues synced when sync_rosters=false');
  eq(r.refresh_nosync.refresh_called, 1, 'Feeds still refreshed once when sync_rosters=false');
  // POST news refresh with dynamic season resolution
  eq(
    r.refresh_future_season.status,
    200,
    'POST news refresh with future season resolution returns 200',
  );
  eq(
    r.refresh_future_season.synced_leagues,
    ['lg_2027'],
    'Only leagues matching resolved active season are synced',
  );

  // POST team selection
  eq(r.team_valid.status, 200, 'POST /api/manager/leagues/team valid returns 200');
  eq(r.team_valid.data.ok, true, 'Team select ok: true');
  eq(r.team_valid.data.league.my_team_id, 'team3', 'Team select returns updated league');
  eq(r.team_invalid.status, 400, 'POST /api/manager/leagues/team invalid returns 400');
  eq(r.team_invalid.data.ok, false, 'Team select invalid returns ok: false');
  assert(
    r.team_invalid.data.error.includes('not found in league'),
    'Team select invalid error message preserved',
  );
  eq(r.team_missing.status, 400, 'POST /api/manager/leagues/team missing fields returns 400');
  eq(r.refresh_forbidden.status, 403, 'Cross-origin forced refresh is forbidden');
  eq(r.refresh_forbidden.fetches, 0, 'Forbidden refresh makes no upstream requests');
  eq(r.refresh_options_forbidden.status, 403, 'Cross-origin refresh preflight is forbidden');
  eq(r.team_forbidden.status, 403, 'Cross-origin team selection is forbidden');
  eq(r.team_forbidden.selections, 0, 'Forbidden selection never changes ownership');

  // AI summary route protections
  eq(r.ai_ext.status, 403, 'AI summary rejects off-loopback client with 403');
  eq(r.ai_ext.data.ok, false, 'Off-loopback response ok: false');
  eq(r.ai_cors.status, 403, 'AI summary rejects cross-origin request with 403');
  eq(r.ai_options_cors.status, 403, 'AI summary rejects cross-origin OPTIONS preflight with 403');
  eq(r.ai_bad_model.status, 400, 'AI summary rejects undocumented model with 400');
  eq(r.ai_bad_name.status, 400, 'AI summary rejects unsafe/empty player name with 400');
  eq(r.ai_valid.status, 200, 'AI summary succeeds for valid loopback same-origin request');
  eq(r.ai_valid.data.ok, true, 'AI summary valid returns ok: true');
  eq(r.ai_valid.data.summary.model, 'qwen3:1.7b', 'AI summary returns expected model');
  eq(r.ai_cross_port.status, 403, 'AI summary rejects cross-port Origin (localhost:3000) with 403');
  eq(r.ai_cross_port.data.ok, false, 'Cross-port Origin response ok: false');
  eq(
    r.ai_cross_scheme.status,
    403,
    'AI summary rejects cross-scheme Origin (https vs http) with 403 even with X-Forwarded-Proto',
  );
  eq(r.ai_cross_scheme.data.ok, false, 'Cross-scheme response ok: false');
  eq(r.ai_dst_valid.status, 200, 'AI summary accepts D/ST name with slash (49ers D/ST)');
  eq(r.ai_dst_valid.data.ok, true, 'D/ST summary request ok: true');
  eq(
    r.ai_accented_valid.status,
    200,
    "AI summary accepts player name with apostrophe/special char (Ka'imi Fairbairn)",
  );
  eq(r.ai_accented_valid.data.ok, true, 'Special/accented name request ok: true');
  eq(
    r.ai_control_char.status,
    400,
    'AI summary rejects player name with control characters with 400',
  );
  eq(r.ai_control_char.data.ok, false, 'Control-char response ok: false');
  eq(r.ai_cli_valid.status, 200, 'AI summary allows loopback CLI access without Origin');
  eq(r.ai_cli_valid.data.ok, true, 'CLI loopback request ok: true');

  // AI clear summaries
  eq(r.ai_clear.status, 200, 'AI clear summaries succeeds for valid loopback request');
  eq(r.ai_clear.data.cleared, 3, 'AI clear summaries returns cleared count');
  eq(r.ai_clear_alias.status, 200, 'AI clear summaries alias succeeds');
  eq(r.ai_clear_alias.data.cleared, 2, 'AI clear summaries alias returns cleared count');

  // Manager status API version & legacy distinguishability
  eq(r.manager_status.status, 200, 'GET /api/manager/status returns 200');
  eq(r.manager_status.data.ok, true, 'GET /api/manager/status returns ok: true');
  eq(r.manager_status.has_version, true, 'GET /api/manager/status includes manager_api_version');
  eq(r.manager_status.version, 2, 'GET /api/manager/status advertises manager_api_version: 2');
  eq(r.manager_status.version_is_int, true, 'manager_api_version is an integer');
  eq(
    r.legacy_distinguishable.is_distinguishable,
    true,
    'Legacy server response lacking revision is distinguishable from current response',
  );

  // Structured 404 for unknown manager GET and POST routes
  eq(r.manager_get_404.status, 404, 'GET /api/manager/nonexistent returns 404');
  eq(r.manager_get_404.data.ok, false, 'GET unknown manager route ok: false');
  eq(r.manager_get_404.data.status, 404, 'GET unknown manager route reports status: 404');
  assert(
    r.manager_get_404.data.error.includes(
      'Manager endpoint /api/manager/nonexistent_get_path not found',
    ),
    'GET 404 error preserves path',
  );
  assert(
    typeof r.manager_get_404.data.request_id === 'string' &&
      r.manager_get_404.data.request_id.startsWith('mgr_'),
    'GET 404 returns structured request_id',
  );

  eq(r.manager_post_404.status, 404, 'POST /api/manager/nonexistent returns 404');
  eq(r.manager_post_404.data.ok, false, 'POST unknown manager route ok: false');
  eq(r.manager_post_404.data.status, 404, 'POST unknown manager route reports status: 404');
  assert(
    r.manager_post_404.data.error.includes(
      'Manager endpoint /api/manager/nonexistent_post_path not found',
    ),
    'POST 404 error preserves path',
  );
  assert(
    typeof r.manager_post_404.data.request_id === 'string' &&
      r.manager_post_404.data.request_id.startsWith('mgr_'),
    'POST 404 returns structured request_id',
  );

  // Structured 500 on news refresh exception
  eq(r.refresh_500.status, 500, 'POST news refresh upstream failure returns 500');
  eq(r.refresh_500.data.ok, false, 'POST news refresh failure returns ok: false');
  eq(r.refresh_500.data.status, 500, 'POST news refresh failure reports status: 500');
  assert(
    r.refresh_500.data.error.includes('News refresh failed: Exception(io_error)'),
    'POST news refresh returns generic safe error with classified reason',
  );
  assert(
    !r.refresh_500.data.error.includes('SUPER_SECRET_DB_PASS_12345'),
    'POST news refresh response error never exposes raw secret tokens',
  );
  assert(
    !r.refresh_500.data.error.includes('Database disk I/O error'),
    'POST news refresh response error never exposes raw exception text',
  );
  assert(
    typeof r.refresh_500.data.request_id === 'string' &&
      r.refresh_500.data.request_id.startsWith('news_'),
    'POST news refresh failure returns request_id',
  );

  // Safe news refresh logging
  eq(r.news_logging.status, 200, 'POST news refresh with logging returns 200');
  eq(r.news_logging.data.ok, true, 'POST news refresh with logging returns ok: true');
  assert(
    typeof r.news_logging.request_id === 'string' && r.news_logging.request_id.startsWith('news_'),
    'News refresh returns request_id',
  );
  eq(r.news_logging.has_start_log, true, 'News refresh logs start stage with eligible leagues');
  eq(r.news_logging.has_league_success_log, true, 'News refresh logs successful league sync stage');
  eq(
    r.news_logging.has_league_fail_log,
    true,
    'News refresh logs failed league sync with safe classification',
  );
  eq(
    r.news_logging.has_feed_outcome_log,
    true,
    'News refresh logs provider feed outcome with safe classification',
  );
  eq(r.news_logging.has_completion_log, true, 'News refresh logs completion stage with duration');
  eq(
    r.news_logging.all_have_req_id,
    true,
    'All news refresh logs include bounded correlation request_id',
  );
  eq(
    r.news_logging.no_secrets_in_logs,
    true,
    'No embedded secret tokens or cookies appear in server logs',
  );

  // Static private path protections (GET & HEAD) and public asset preservation
  eq(r.b1_static.db_get_status, 403, 'GET /data/in_season_store.db returns 403');
  eq(r.b1_static.db_head_status, 403, 'HEAD /data/in_season_store.db returns 403');
  eq(r.b1_static.wal_get_status, 403, 'GET /data/in_season_store.db-wal returns 403');
  eq(r.b1_static.git_get_status, 403, 'GET /.git/config returns 403');
  eq(r.b1_static.enc_git_status, 403, 'GET /%2egit/config returns 403');
  eq(r.b1_static.dir_get_status, 403, 'GET /data/ directory listing returns 403');
  eq(r.b1_static.pub_get_status, 200, 'GET /data/players-data.js returns 200');
  eq(r.b1_static.pub_loaded, true, 'GET /data/players-data.js serves public script');

  // Manager read redaction, status without db_path, hostile origin protections
  eq(r.b1_redaction.hostile_get_status, 403, 'Hostile origin GET /api/manager/leagues returns 403');
  eq(r.b1_redaction.loopback_get_status, 200, 'Loopback GET /api/manager/leagues returns 200');
  eq(r.b1_redaction.s2_not_in_settings, true, 'espnS2 omitted from settings');
  eq(r.b1_redaction.swid_not_in_settings, true, 'espnSwid omitted from settings');
  eq(r.b1_redaction.no_s2_in_raw_json, true, 'Raw secret token not in serialized settings_json');
  eq(r.b1_redaction.no_swid_in_raw_json, true, 'Raw swid token not in serialized settings_json');

  eq(r.b1_status_safe.status, 200, 'Public GET /api/manager/status returns 200');
  eq(r.b1_status_safe.ok, true, 'Status returns ok: true');
  eq(r.b1_status_safe.db_path_omitted, true, 'Status response omits private db_path');

  eq(
    r.b2_hostile_mutations.del_status,
    403,
    'Hostile POST /api/manager/leagues/delete returns 403',
  );
  eq(r.b2_hostile_mutations.del_called, 0, 'Hostile delete does not invoke manager delete_league');
  eq(r.b2_hostile_mutations.add_status, 403, 'Hostile POST /api/manager/leagues/add returns 403');
  eq(r.b2_hostile_mutations.add_called, 0, 'Hostile add does not invoke manager save_league');
  eq(r.b2_hostile_mutations.sync_status, 403, 'Hostile POST /api/manager/sync returns 403');

  // Fresh ESPN sync initializes existing=None and calls provider adapter
  eq(r.b4_fresh_espn.status, 200, 'Fresh ESPN sync returns 200 without UnboundLocalError');
  eq(r.b4_fresh_espn.ok, true, 'Fresh ESPN sync returns ok: true');
  eq(r.b4_fresh_espn.adapter_called, 1, 'Fresh ESPN sync reaches sync_espn_league adapter');
  eq(r.b4_fresh_espn.adapter_clean_id, '123456', 'Fresh ESPN sync passes clean remote_league_id');
  eq(r.b4_fresh_espn.adapter_s2, 'NEW_S2', 'Fresh ESPN sync passes credentials');
  eq(r.b4_fresh_espn.invalid_status, 400, 'Non-numeric ESPN remote_league_id returns 400');

  // Provider settings save preserves stored credentials, team selection, and omits draft_state roster ingestion
  eq(r.b6_provider_save.status, 200, 'Provider league settings save returns 200');
  eq(r.b6_provider_save.saved_count, 1, 'Provider league save called once');
  eq(r.b6_provider_save.saved_name, 'Renamed Provider League', 'League name updated');
  eq(r.b6_provider_save.s2_preserved, true, 'Stored espnS2 preserved on blank input');
  eq(r.b6_provider_save.swid_preserved, true, 'Stored espnSwid preserved on blank input');
  eq(
    r.b6_provider_save.platform_id_preserved,
    true,
    'Omitted platformLeagueId preserved from stored settings',
  );
  eq(
    r.b6_provider_save.team_preserved,
    true,
    'Stored team selection preserved when omitted in payload',
  );
  eq(
    r.b6_provider_save.ingest_called,
    0,
    'Provider league save never ingests draft_state into rosters',
  );
  eq(r.b6_provider_save.no_secrets_in_response, true, 'Save response redacts stored secrets');
  eq(r.b6_manual_save.status, 200, 'Manual league save returns 200');
  eq(r.b6_manual_save.ingest_called, true, 'Manual league save ingests draft_state');
  eq(r.registration_merge.alias_status, 200, 'Credential alias replacement succeeds');
  eq(
    r.registration_merge.alias_credentials,
    { espnSwid: 'NEW', espnS2: 'NEW_S2' },
    'Replacement aliases supersede the old canonical credentials in SQLite',
  );
  eq(r.registration_merge.batch_status, 200, 'Repeated batch IDs update successfully');
  eq(
    r.registration_merge.new_settings,
    { platformLeagueId: '123456', espnS2: 'FIRST_SECRET' },
    'A name-only duplicate retains the first registration configuration',
  );
  eq(r.registration_merge.new_team, '3', 'Duplicate registration preserves the selected team');
  eq(r.registration_merge.new_name, 'Renamed', 'Later registration applies the name change');
  eq(
    r.registration_merge.existing_credentials,
    { espnSwid: 'LATEST', espnS2: 'NEW_S2' },
    'Later name-only registration cannot restore superseded credentials',
  );
  eq(
    r.registration_merge.sleeper_team,
    '6',
    'Sleeper add and batch-add preserve numeric roster_id without clobbering by username or draft slot',
  );
  eq(
    r.registration_merge.sleeper_username,
    'DougC95',
    'Sleeper registration heals stored username from platformUserId',
  );
  eq(
    r.registration_merge.sleeper_sync_user,
    'DougC95',
    'POST /api/manager/sync resolves Sleeper username from platformUserId instead of numeric my_team_id',
  );
  eq(
    r.registration_merge.overwrite_status,
    400,
    'POST /api/manager/sync rejects manual draft overwrite on a live Sleeper/ESPN league with 400',
  );
  eq(r.registration_merge.overwrite_ok, false, 'Manual overwrite guard returns ok: false');
  eq(
    r.registration_merge.overwrite_ingest_called,
    0,
    'Manual overwrite guard never calls ingest_draft_board_rosters for live provider leagues',
  );
  eq(r.registration_merge.bulk_status, 200, 'POST /api/manager/sync action=sync_all returns 200');
  eq(r.registration_merge.bulk_body.ok, false, 'Bulk sync reports ok: false when one league fails');
  eq(r.registration_merge.bulk_body.total, 2, 'Bulk sync reports total league count');
  eq(r.registration_merge.bulk_body.synced, 1, 'Bulk sync reports exact synced count');
  eq(r.registration_merge.bulk_body.failed, 1, 'Bulk sync reports exact failed count');

  // NFL startup daemon worker
  eq(r.o1_worker.skip_returns_none, true, '--skip-update starts no worker and returns None');
  eq(
    r.o1_worker.has_background_log,
    true,
    'Slow startup worker logs ongoing background update after join timeout',
  );
}

// --- Test 9: Port Conflict Detection & Log Preservation ---
const testServer = net.createServer();
await new Promise((resolve) => testServer.listen(0, '0.0.0.0', resolve));
const occupiedPort = testServer.address().port;

// Use a dedicated temporary logfile in an isolated directory via FANTASY_DRAFTER_LOG_FILE
// to avoid touching or interacting with the user's running logs/last-run.log file,
// and proving that init_logging creates the parent directory if needed.
const tempLogDir = mkdtempSync(path.join(os.tmpdir(), 'fd-occupied-test-'));
const tempLogFile = path.join(tempLogDir, 'isolated-last-run.log');
const activeLogContent = `ACTIVE_SESSION_BASELINE_${Date.now()}`;
writeFileSync(tempLogFile, activeLogContent, 'utf-8');

try {
  const envWithTempLog = { ...process.env, FANTASY_DRAFTER_LOG_FILE: tempLogFile };

  const occupiedResult = spawnSync(
    'python',
    ['server.py', '--port', String(occupiedPort), '--no-browser', '--skip-update'],
    { env: envWithTempLog, encoding: 'utf-8' },
  );
  eq(occupiedResult.status, 1, 'server.py exits with code 1 when port is already occupied');
  assert(
    occupiedResult.stderr.includes(`Port ${occupiedPort} is already in use by another process`),
    'Occupied port reports actionable diagnostic naming the conflicting port',
  );
  assert(
    occupiedResult.stderr.includes(`http://127.0.0.1:${occupiedPort}/`),
    'Occupied port diagnostic includes the URL of the running server',
  );
  assert(
    occupiedResult.stderr.includes('Please stop the existing process before starting a new server'),
    'Occupied port diagnostic directs operator to stop the existing process',
  );

  // Assert temporary log file was NOT erased, overwritten, or modified
  const currentTempLog = readFileSync(tempLogFile, 'utf-8');
  eq(
    currentTempLog,
    activeLogContent,
    'Occupied port conflict preserves active log file without erasing',
  );

  // --- Test 10: Launcher (start.bat & start.ps1) Port Conflict Non-Retry ---
  if (process.platform === 'win32') {
    const batOccupiedResult = spawnSync(
      'cmd.exe',
      ['/c', 'start.bat', '--port', String(occupiedPort), '--no-browser', '--skip-update'],
      { env: envWithTempLog, input: '', encoding: 'utf-8' },
    );
    eq(batOccupiedResult.status, 1, 'start.bat exits with code 1 on occupied port');
    assert(
      batOccupiedResult.stderr.includes(
        `Port ${occupiedPort} is already in use by another process`,
      ),
      'start.bat preserves server port conflict error message',
    );
    assert(
      !batOccupiedResult.stdout.includes("Trying 'py'") &&
        !batOccupiedResult.stdout.includes("Trying 'python3'"),
      'start.bat does not retry other Python interpreters when server fails with port conflict',
    );
    assert(
      !batOccupiedResult.stdout.includes('Python could not be found on your system PATH'),
      'start.bat does not falsely claim Python was not found when port is occupied',
    );

    // Assert temporary log still preserved after bat launcher invocation
    const batTempLog = readFileSync(tempLogFile, 'utf-8');
    eq(
      batTempLog,
      activeLogContent,
      'start.bat launcher invocation preserves active log file without erasing',
    );

    const psOccupiedResult = spawnSync(
      'powershell',
      [
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        'start.ps1',
        '--port',
        String(occupiedPort),
        '--no-browser',
        '--skip-update',
      ],
      { env: envWithTempLog, encoding: 'utf-8' },
    );
    eq(psOccupiedResult.status, 1, 'start.ps1 exits with code 1 on occupied port');
    assert(
      psOccupiedResult.stderr.includes(`Port ${occupiedPort} is already in use by another process`),
      'start.ps1 preserves server port conflict error message',
    );

    // Assert temporary log still preserved after powershell launcher invocation
    const psTempLog = readFileSync(tempLogFile, 'utf-8');
    eq(
      psTempLog,
      activeLogContent,
      'start.ps1 launcher invocation preserves active log file without erasing',
    );
  }
} finally {
  rmSync(tempLogDir, { recursive: true, force: true });
  await new Promise((resolve) => testServer.close(resolve));
}
// --- Test 11: R09/R10/R14/R17 Refresh Concurrency, Invalidation, DB Count, and Cache Control ---
const refreshAndCacheTestScript = `
import functools
import http.client
import json
import os
import shutil
import socket
import sqlite3
import sys
import tempfile
import threading
import time
import urllib.parse
from types import SimpleNamespace
from unittest.mock import patch

import scripts.in_season_manager as mgr
import server
from server import SyncRelayHandler, ThreadedHTTPServer

# Finding 4: Patch server.safe_print and server.log_event for fixture entire lifetime to prevent stdout pollution
server.safe_print = lambda *a, **k: None
server.log_event = lambda *a, **k: None

# Finding 5: Temporary work directory and real temp DB initialized with mgr.init_db, scoped for entire test lifetime
temp_work_dir = tempfile.mkdtemp(prefix="fd-server-fixture-")
temp_db = os.path.join(temp_work_dir, "test-in-season.db")
mgr.init_db(db_path=temp_db)

orig_mgr_db = mgr.DB_PATH
orig_players_json = getattr(mgr, "PLAYERS_JSON", None)
orig_server_dir = server.DIRECTORY

mgr.DB_PATH = temp_db
server.DIRECTORY = temp_work_dir

temp_data_dir = os.path.join(temp_work_dir, "data")
os.makedirs(temp_data_dir, exist_ok=True)
temp_css_dir = os.path.join(temp_work_dir, "css")
os.makedirs(temp_css_dir, exist_ok=True)

temp_players_json = os.path.join(temp_data_dir, "players-data.json")
mgr.PLAYERS_JSON = temp_players_json

# Static fixtures inside temporary directory
t_base = int(time.time()) - 100
html_path = os.path.join(temp_work_dir, "draft-board.html")
js_path = os.path.join(temp_work_dir, "draft-logic.js")
css_path = os.path.join(temp_css_dir, "test.css")
gen_data_path = os.path.join(temp_data_dir, "players-data.js")

with open(html_path, "w", encoding="utf-8") as f:
    f.write("<!DOCTYPE html><html><body>Draft Board Fixture</body></html>")
with open(js_path, "w", encoding="utf-8") as f:
    f.write("// Draft Logic Fixture\\nconst DRAFT_VERSION = 1;\\n")
with open(css_path, "w", encoding="utf-8") as f:
    f.write("body { background: #111; }\\n")
with open(gen_data_path, "w", encoding="utf-8") as f:
    f.write('window.PLAYERS_DATA = { version: "v1_initial" };\\n')

for p in [html_path, js_path, css_path, gen_data_path]:
    os.utime(p, (t_base, t_base))

# Initial dataset for R10 warming
initial_dataset = {
    "players": [
        {"name": "Patrick Mahomes", "pos": "QB", "team": "KC", "bye": 10, "rank": 1, "injury": {"status": "Healthy"}},
        {"name": "Josh Allen", "pos": "QB", "team": "BUF", "bye": 12, "rank": 2, "injury": {"status": "Healthy"}}
    ],
    "depthCharts": {
        "KC": {"qb": ["Patrick Mahomes"]},
        "BUF": {"qb": ["Josh Allen"]}
    },
    "injuriesUpdated": "2026-09-01"
}
with open(temp_players_json, "w", encoding="utf-8") as f:
    json.dump(initial_dataset, f)

# Warm real dataset in memory before any HTTP refresh
warmed = mgr.load_players_data()
assert len(warmed) == 2 and warmed[0]["name"] == "Patrick Mahomes"

httpd = ThreadedHTTPServer(("127.0.0.1", 0), functools.partial(SyncRelayHandler, directory=temp_work_dir))
port = httpd.server_address[1]
server_thread = threading.Thread(target=httpd.serve_forever, daemon=True)
server_thread.start()
results = {}

mock_nfl_refresh = {
    "ok": True,
    "season": 2026,
    "requested_weeks": [1, 2],
    "refreshed_weeks": [1, 2],
    "empty_weeks": [],
    "failed_weeks": [],
    "cached": False,
    "logs_synced": 4,
    "error": None,
    "schedules": {"refreshed": True},
}
nfl_patcher = patch.object(mgr, "refresh_nfl_data", return_value=mock_nfl_refresh)
nfl_mock = nfl_patcher.start()

try:
    # Refresh is a private POST-only mutation, including before joining active work.
    def boundary_request(method, headers=None, path="/api/data/refresh"):
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        conn.request(method, path, headers=headers or {})
        resp = conn.getresponse()
        status, allow = resp.status, resp.getheader("Allow")
        resp.read()
        conn.close()
        return status, allow

    with (
        patch.object(server.subprocess, "run") as denied_updater,
        patch.object(mgr, "invalidate_player_dataset") as denied_invalidation,
    ):
        boundary_cases = [
            boundary_request("GET"),
            boundary_request("GET", path="/api/data/refresh?force=1"),
            boundary_request("HEAD"),
            boundary_request("GET", {"Origin": "http://evil.example"}),
            boundary_request("POST", {"Origin": "http://evil.example"}),
            boundary_request("POST", {"Origin": f"http://127.0.0.1:{port + 1}"}),
            boundary_request("POST", {"Sec-Fetch-Site": "cross-site"}),
            boundary_request("POST", {"Host": "evil.example"}),
            boundary_request("OPTIONS", {"Origin": "http://evil.example"}),
            boundary_request("HEAD", {"Origin": "http://evil.example"}),
        ]
        results["refresh_boundary"] = {
            "statuses": [status for status, _ in boundary_cases],
            "allow": [allow for _, allow in boundary_cases[:3]],
            "updater_calls": denied_updater.call_count,
            "invalidations": denied_invalidation.call_count,
            "nfl_calls": nfl_mock.call_count,
        }

    # 1. R09 & R10: Barrier-controlled concurrent POSTs share success
    # -------------------------------------------------------------------------
    child_enter_event = threading.Event()
    child_release_event = threading.Event()
    child_call_count = [0]

    updated_dataset = {
        "players": [
            {"name": "Patrick Mahomes", "pos": "QB", "team": "KC", "bye": 10, "rank": 1, "injury": {"status": "Questionable"}},
            {"name": "Josh Allen", "pos": "QB", "team": "BUF", "bye": 12, "rank": 2, "injury": {"status": "Healthy"}},
            {"name": "Lamar Jackson", "pos": "QB", "team": "BAL", "bye": 13, "rank": 3, "injury": {"status": "Healthy"}}
        ],
        "depthCharts": {
            "KC": {"qb": ["Patrick Mahomes"]},
            "BUF": {"qb": ["Josh Allen"]},
            "BAL": {"qb": ["Lamar Jackson"]}
        },
        "injuriesUpdated": "2026-09-10"
    }

    def controlled_updater(*args, **kwargs):
        child_call_count[0] += 1
        with open(temp_players_json, "w", encoding="utf-8") as f:
            json.dump(updated_dataset, f)
        child_enter_event.set()
        child_release_event.wait(timeout=10)
        return SimpleNamespace(returncode=0, stdout="", stderr="")

    post_res, join_res = {}, {}

    def do_post_refresh():
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        conn.request("POST", "/api/data/refresh")
        resp = conn.getresponse()
        post_res["status"] = resp.status
        post_res["body"] = json.loads(resp.read().decode())
        conn.close()

    def do_join_refresh():
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        conn.request("POST", "/api/data/refresh?source=joiner")
        resp = conn.getresponse()
        join_res["status"] = resp.status
        join_res["body"] = json.loads(resp.read().decode())
        conn.close()

    with patch.object(server.subprocess, "run", side_effect=controlled_updater):
        t_post = threading.Thread(target=do_post_refresh)
        t_join = threading.Thread(target=do_join_refresh)

        # Start POST request (becomes owner)
        t_post.start()
        assert child_enter_event.wait(timeout=5), "Owner did not enter child updater"
        results["refresh_boundary"]["inflight_forbidden"] = boundary_request(
            "POST", {"Origin": "http://evil.example"}
        )[0]

        # Finding 3: Exact join-event observation via wrapping op.event.wait without elapsed sleep
        op = server.current_data_refresh_op
        assert op is not None, "current_data_refresh_op must be active while child runs"
        join_entered_event = threading.Event()
        orig_op_wait = op.event.wait

        def instrumented_op_wait(*w_args, **w_kwargs):
            join_entered_event.set()
            return orig_op_wait(*w_args, **w_kwargs)

        op.event.wait = instrumented_op_wait

        # Start a second authorized POST request (becomes joiner)
        t_join.start()
        assert join_entered_event.wait(timeout=5), "Joiner did not enter event.wait"

        # Release child updater
        child_release_event.set()

        t_post.join(timeout=5)
        t_join.join(timeout=5)

    # Finding 5: Real R10 dataset invalidation assertion without restart
    post_http_players = mgr.load_players_data()
    mahomes_entry = next((p for p in post_http_players if p.get("name") == "Patrick Mahomes"), {})
    depth_bal = getattr(mgr, "_DEPTH_CHARTS_CACHE", {}).get("BAL", {}).get("qb", []) if getattr(mgr, "_DEPTH_CHARTS_CACHE", None) else []

    results["r09_success_join"] = {
        "post_status": post_res.get("status"),
        "post_ok": post_res.get("body", {}).get("ok"),
        "post_rankings_ok": post_res.get("body", {}).get("rankings", {}).get("ok"),
        "post_nfl_ok": post_res.get("body", {}).get("nfl", {}).get("ok"),
        "join_status": join_res.get("status"),
        "join_ok": join_res.get("body", {}).get("ok"),
        "child_calls": child_call_count[0],
        "dataset_reloaded_len": len(post_http_players),
        "mahomes_injury": mahomes_entry.get("injury", {}).get("status"),
        "depth_bal": depth_bal,
    }

    # -------------------------------------------------------------------------
    # 2. R09 Barrier-controlled concurrent POSTs share failure (500)
    # -------------------------------------------------------------------------
    fail_enter_event = threading.Event()
    fail_release_event = threading.Event()
    fail_child_calls = [0]

    def failing_updater(*args, **kwargs):
        fail_child_calls[0] += 1
        fail_enter_event.set()
        fail_release_event.wait(timeout=10)
        return SimpleNamespace(returncode=1, stdout="", stderr="consensus source failed")

    post_fail_res, join_fail_res = {}, {}

    def do_post_fail():
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        conn.request("POST", "/api/data/refresh")
        resp = conn.getresponse()
        post_fail_res["status"] = resp.status
        post_fail_res["body"] = json.loads(resp.read().decode())
        conn.close()

    def do_join_fail():
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        conn.request("POST", "/api/data/refresh")
        resp = conn.getresponse()
        join_fail_res["status"] = resp.status
        join_fail_res["body"] = json.loads(resp.read().decode())
        conn.close()

    with patch.object(server.subprocess, "run", side_effect=failing_updater):
        t_post_fail = threading.Thread(target=do_post_fail)
        t_join_fail = threading.Thread(target=do_join_fail)

        t_post_fail.start()
        assert fail_enter_event.wait(timeout=5), "Owner did not enter failing child"

        fail_op = server.current_data_refresh_op
        assert fail_op is not None
        fail_join_entered = threading.Event()
        orig_fail_wait = fail_op.event.wait

        def instrumented_fail_wait(*w_args, **w_kwargs):
            fail_join_entered.set()
            return orig_fail_wait(*w_args, **w_kwargs)

        fail_op.event.wait = instrumented_fail_wait

        t_join_fail.start()
        assert fail_join_entered.wait(timeout=5), "Joiner did not enter fail event.wait"

        fail_release_event.set()
        t_post_fail.join(timeout=5)
        t_join_fail.join(timeout=5)

    results["r09_failure_join"] = {
        "post_status": post_fail_res.get("status"),
        "post_ok": post_fail_res.get("body", {}).get("ok"),
        "post_rankings_ok": post_fail_res.get("body", {}).get("rankings", {}).get("ok"),
        "post_nfl": post_fail_res.get("body", {}).get("nfl"),
        "join_status": join_fail_res.get("status"),
        "join_ok": join_fail_res.get("body", {}).get("ok"),
        "child_calls": fail_child_calls[0],
    }

    # -------------------------------------------------------------------------
    # 3. Child Exception Releases Waiters
    # -------------------------------------------------------------------------
    exc_enter_event = threading.Event()
    exc_release_event = threading.Event()

    def crashing_updater(*args, **kwargs):
        exc_enter_event.set()
        exc_release_event.wait(timeout=10)
        raise RuntimeError("updater killed by os")

    post_exc_res, join_exc_res = {}, {}

    def do_post_exc():
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        conn.request("POST", "/api/data/refresh")
        resp = conn.getresponse()
        post_exc_res["status"] = resp.status
        post_exc_res["body"] = json.loads(resp.read().decode())
        conn.close()

    def do_join_exc():
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        conn.request("POST", "/api/data/refresh")
        resp = conn.getresponse()
        join_exc_res["status"] = resp.status
        join_exc_res["body"] = json.loads(resp.read().decode())
        conn.close()

    with patch.object(server.subprocess, "run", side_effect=crashing_updater):
        t_post_exc = threading.Thread(target=do_post_exc)
        t_join_exc = threading.Thread(target=do_join_exc)

        t_post_exc.start()
        assert exc_enter_event.wait(timeout=5)

        exc_op = server.current_data_refresh_op
        assert exc_op is not None
        exc_join_entered = threading.Event()
        orig_exc_wait = exc_op.event.wait

        def instrumented_exc_wait(*w_args, **w_kwargs):
            exc_join_entered.set()
            return orig_exc_wait(*w_args, **w_kwargs)

        exc_op.event.wait = instrumented_exc_wait

        t_join_exc.start()
        assert exc_join_entered.wait(timeout=5)

        exc_release_event.set()
        t_post_exc.join(timeout=5)
        t_join_exc.join(timeout=5)

    results["r09_exception_join"] = {
        "post_status": post_exc_res.get("status"),
        "join_status": join_exc_res.get("status"),
        "has_error": "updater killed by os" in str(post_exc_res.get("body", {}).get("message")),
    }

    # -------------------------------------------------------------------------
    # 4. Invalidation Exception Causes Status 500 (Finding 1)
    # -------------------------------------------------------------------------
    inv_err_res = {}
    with patch.object(server.subprocess, "run", return_value=SimpleNamespace(returncode=0, stdout="", stderr="")), \
         patch.object(mgr, "invalidate_player_dataset", side_effect=RuntimeError("invalidation write error")):
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        conn.request("POST", "/api/data/refresh")
        resp = conn.getresponse()
        inv_err_res["status"] = resp.status
        inv_err_res["body"] = json.loads(resp.read().decode())
        conn.close()

    results["r10_invalidation_exception"] = {
        "status": inv_err_res.get("status"),
        "ok": inv_err_res.get("body", {}).get("ok"),
        "rankings_ok": inv_err_res.get("body", {}).get("rankings", {}).get("ok"),
        "has_error": "invalidation write error" in str(inv_err_res.get("body", {}).get("message")),
    }

    # -------------------------------------------------------------------------
    # 5. Later Recovery
    # -------------------------------------------------------------------------
    rec_res = {}
    with patch.object(server.subprocess, "run", return_value=SimpleNamespace(returncode=0, stdout="", stderr="")):
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        conn.request("POST", "/api/data/refresh")
        resp = conn.getresponse()
        rec_res["status"] = resp.status
        rec_res["body"] = json.loads(resp.read().decode())
        conn.close()

    results["r09_recovery"] = {
        "status": rec_res.get("status"),
        "ok": rec_res.get("body", {}).get("ok"),
    }

    # -------------------------------------------------------------------------
    # 6. Disconnected Client Does Not Poison Shared Work
    # -------------------------------------------------------------------------
    disc_enter_event = threading.Event()
    disc_release_event = threading.Event()

    def disc_updater(*args, **kwargs):
        disc_enter_event.set()
        disc_release_event.wait(timeout=10)
        return SimpleNamespace(returncode=0, stdout="", stderr="")

    joiner_res = {}

    def do_joiner():
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        conn.request("POST", "/api/data/refresh")
        resp = conn.getresponse()
        joiner_res["status"] = resp.status
        joiner_res["body"] = json.loads(resp.read().decode())
        conn.close()

    with patch.object(server.subprocess, "run", side_effect=disc_updater):
        s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        s.connect(("127.0.0.1", port))
        s.sendall(b"POST /api/data/refresh HTTP/1.1\\r\\nHost: 127.0.0.1\\r\\nContent-Length: 0\\r\\n\\r\\n")

        assert disc_enter_event.wait(timeout=5)

        disc_op = server.current_data_refresh_op
        assert disc_op is not None
        disc_join_entered = threading.Event()
        orig_disc_wait = disc_op.event.wait

        def instrumented_disc_wait(*w_args, **w_kwargs):
            disc_join_entered.set()
            return orig_disc_wait(*w_args, **w_kwargs)

        disc_op.event.wait = instrumented_disc_wait

        t_joiner = threading.Thread(target=do_joiner)
        t_joiner.start()
        assert disc_join_entered.wait(timeout=5)

        s.close()
        disc_release_event.set()
        t_joiner.join(timeout=5)

    results["r09_disconnect_joiner"] = {
        "status": joiner_res.get("status"),
        "ok": joiner_res.get("body", {}).get("ok"),
    }

    # -------------------------------------------------------------------------
    # 7. R14 Real Temporary DB 0/1/Many League Counts in Status (Finding 5)
    # -------------------------------------------------------------------------
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    conn.request("GET", "/api/manager/status")
    resp = conn.getresponse()
    status_0 = json.loads(resp.read().decode())
    conn.close()

    mgr.save_league("lg_1", "sleeper", "League One", "2026", db_path=temp_db)

    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    conn.request("GET", "/api/manager/status")
    resp = conn.getresponse()
    status_1 = json.loads(resp.read().decode())
    conn.close()

    mgr.save_league("lg_2", "espn", "League Two", "2026", db_path=temp_db)
    mgr.save_league("lg_3", "manual", "League Three", "2026", db_path=temp_db)

    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    conn.request("GET", "/api/manager/status")
    resp = conn.getresponse()
    status_3 = json.loads(resp.read().decode())
    conn.close()

    results["r14_status_counts"] = {
        "count_0": status_0.get("leagues_count"),
        "count_1": status_1.get("leagues_count"),
        "count_3": status_3.get("leagues_count"),
    }

    # -------------------------------------------------------------------------
    # 8. R17 Single-Header Cache Policy & Static Revalidation (Finding 6)
    # -------------------------------------------------------------------------
    def request_static(path, extra_headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        conn.request("GET", path, headers=extra_headers or {})
        resp = conn.getresponse()
        raw_headers = resp.getheaders()
        cc_headers = [v for k, v in raw_headers if k.lower() == "cache-control"]
        lm = resp.getheader("last-modified")
        st = resp.status
        b = resp.read()
        conn.close()
        return st, cc_headers, lm, b

    # HTML: 200 and conditional 304
    html_st, html_cc, html_lm, html_b = request_static("/draft-board.html")
    html_cond_st, html_cond_cc, _, html_cond_b = request_static("/draft-board.html", {"If-Modified-Since": html_lm})

    # JS: 200 and conditional 304
    js_st, js_cc, js_lm, js_b = request_static("/draft-logic.js")
    js_cond_st, js_cond_cc, _, js_cond_b = request_static("/draft-logic.js", {"If-Modified-Since": js_lm})

    # CSS: 200 and conditional 304
    css_st, css_cc, css_lm, css_b = request_static("/css/test.css")
    css_cond_st, css_cond_cc, _, css_cond_b = request_static("/css/test.css", {"If-Modified-Since": css_lm})

    # Generated data fixed ?v=20260831: 200, conditional 304, and whole-second mtime modification to 200
    data_st, data_cc, data_lm, data_b = request_static("/data/players-data.js?v=20260831")
    data_cond_st, data_cond_cc, _, data_cond_b = request_static("/data/players-data.js?v=20260831", {"If-Modified-Since": data_lm})

    # Modify generated data across whole-second mtime boundary without elapsed sleep
    with open(gen_data_path, "w", encoding="utf-8") as f:
        f.write('window.PLAYERS_DATA = { version: "v2_updated_content" };\\n')
    t_mod = t_base + 10
    os.utime(gen_data_path, (t_mod, t_mod))

    data_mod_st, data_mod_cc, data_mod_lm, data_mod_b = request_static(
        "/data/players-data.js?v=20260831", {"If-Modified-Since": data_lm}
    )

    # Favicon
    fav_st, fav_cc, _, _ = request_static("/favicon.ico")

    # API routes
    api_st, api_cc, _, _ = request_static("/api/manager/status")

    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    with patch.object(server.subprocess, "run", return_value=SimpleNamespace(returncode=0, stdout="", stderr="")):
        conn.request("POST", "/api/data/refresh")
        resp = conn.getresponse()
        api_refresh_raw = resp.getheaders()
        api_refresh_cc = [v for k, v in api_refresh_raw if k.lower() == "cache-control"]
        resp.read()
    conn.close()

    results["r17_caching"] = {
        "html_status": html_st,
        "html_cc": html_cc,
        "html_cond_status": html_cond_st,
        "html_cond_body_len": len(html_cond_b),
        "js_status": js_st,
        "js_cc": js_cc,
        "js_cond_status": js_cond_st,
        "js_cond_body_len": len(js_cond_b),
        "css_status": css_st,
        "css_cc": css_cc,
        "css_cond_status": css_cond_st,
        "css_cond_body_len": len(css_cond_b),
        "data_status": data_st,
        "data_cc": data_cc,
        "data_cond_status": data_cond_st,
        "data_mod_status": data_mod_st,
        "data_mod_cc": data_mod_cc,
        "data_mod_content": data_mod_b.decode(errors="replace"),
        "fav_status": fav_st,
        "fav_cc": fav_cc,
        "api_status_cc": api_cc,
        "api_refresh_cc": api_refresh_cc,
    }

finally:
    nfl_patcher.stop()
    httpd.shutdown()
    httpd.server_close()
    mgr.DB_PATH = orig_mgr_db
    if orig_players_json is not None:
        mgr.PLAYERS_JSON = orig_players_json
    server.DIRECTORY = orig_server_dir
    shutil.rmtree(temp_work_dir, ignore_errors=True)

print(json.dumps(results))
`;

const refreshAndCacheResult = spawnSync('python', ['-c', refreshAndCacheTestScript], {
  encoding: 'utf-8',
});
eq(
  refreshAndCacheResult.status,
  0,
  `Refresh concurrency & caching harness dispatches (${refreshAndCacheResult.stderr || 'no Python errors'})`,
);

if (refreshAndCacheResult.status === 0) {
  const r11 = JSON.parse(refreshAndCacheResult.stdout);
  eq(
    r11.refresh_boundary.statuses,
    [405, 405, 405, 403, 403, 403, 403, 403, 403, 403],
    'Refresh rejects non-POST methods, foreign origins, cross-site requests and invalid hosts',
  );
  eq(r11.refresh_boundary.allow, ['POST', 'POST', 'POST'], 'Refresh advertises POST-only access');
  eq(r11.refresh_boundary.updater_calls, 0, 'Rejected refreshes never launch the updater');
  eq(r11.refresh_boundary.invalidations, 0, 'Rejected refreshes never invalidate player data');
  eq(r11.refresh_boundary.nfl_calls, 0, 'Rejected refreshes never launch NFL refresh');
  eq(
    r11.refresh_boundary.inflight_forbidden,
    403,
    'Foreign refresh cannot join an authorized operation while its updater is held',
  );

  // R09/R10 Success Joining & Real Invalidation
  eq(r11.r09_success_join.post_status, 200, 'POST /api/data/refresh returns 200 on child success');
  eq(r11.r09_success_join.post_ok, true, 'POST /api/data/refresh payload reports ok: true');
  eq(
    r11.r09_success_join.post_rankings_ok,
    true,
    'POST /api/data/refresh reports rankings.ok: true',
  );
  eq(
    r11.r09_success_join.post_nfl_ok,
    true,
    'POST /api/data/refresh reports nfl coordinator ok: true',
  );
  eq(
    r11.r09_success_join.join_status,
    200,
    'Concurrent authorized POST joins in-flight operation and returns 200',
  );
  eq(r11.r09_success_join.join_ok, true, 'Joined POST refresh payload reports ok: true');
  eq(
    r11.r09_success_join.child_calls,
    1,
    'Single child updater execution runs for concurrent POSTs',
  );
  eq(
    r11.r09_success_join.dataset_reloaded_len,
    3,
    'Real player dataset reload post-refresh contains newly added player without restart',
  );
  eq(
    r11.r09_success_join.mahomes_injury,
    'Questionable',
    'Real dataset invalidation reflects updated injury status without restart',
  );
  eq(
    r11.r09_success_join.depth_bal,
    ['Lamar Jackson'],
    'Real dataset invalidation reflects updated depth chart without restart',
  );

  // R09 Failure Joining
  eq(
    r11.r09_failure_join.post_status,
    500,
    'POST /api/data/refresh returns 500 on child exit code 1',
  );
  eq(r11.r09_failure_join.post_ok, false, 'POST /api/data/refresh failure reports ok: false');
  eq(
    r11.r09_failure_join.post_rankings_ok,
    false,
    'POST /api/data/refresh failure reports rankings.ok: false',
  );
  eq(r11.r09_failure_join.post_nfl, null, 'POST /api/data/refresh failure leaves nfl null');
  eq(r11.r09_failure_join.join_status, 500, 'Concurrent POST receives shared 500 on child failure');
  eq(
    r11.r09_failure_join.child_calls,
    1,
    'Single child updater execution runs for failed concurrent requests',
  );

  // Child Exception Releases Waiters
  eq(
    r11.r09_exception_join.post_status,
    500,
    'Child exception releases owner request with status 500',
  );
  eq(
    r11.r09_exception_join.join_status,
    500,
    'Child exception releases waiting joiner request with status 500',
  );
  eq(r11.r09_exception_join.has_error, true, 'Safe exception message propagated without hang');

  // R10 Invalidation Exception
  eq(
    r11.r10_invalidation_exception.status,
    500,
    'Invalidation exception propagates to outer failure status 500',
  );
  eq(r11.r10_invalidation_exception.ok, false, 'Invalidation exception reports ok: false');
  eq(
    r11.r10_invalidation_exception.rankings_ok,
    true,
    'Invalidation exception preserves rankings.ok: true',
  );
  eq(
    r11.r10_invalidation_exception.has_error,
    true,
    'Invalidation exception message returned to client',
  );

  // Recovery
  eq(
    r11.r09_recovery.status,
    200,
    'Subsequent refresh request after failure starts new operation and succeeds',
  );
  eq(r11.r09_recovery.ok, true, 'Recovered refresh payload reports ok: true');

  // Disconnected Client Joiner
  eq(
    r11.r09_disconnect_joiner.status,
    200,
    'Disconnected owner socket does not poison shared operation for joiner',
  );
  eq(
    r11.r09_disconnect_joiner.ok,
    true,
    'Joiner receives successful response despite owner disconnection',
  );

  // R14 Real Temporary DB Status Counts
  eq(
    r11.r14_status_counts.count_0,
    0,
    'GET /api/manager/status returns leagues_count: 0 for empty database',
  );
  eq(
    r11.r14_status_counts.count_1,
    1,
    'GET /api/manager/status returns leagues_count: 1 after inserting 1 league',
  );
  eq(
    r11.r14_status_counts.count_3,
    3,
    'GET /api/manager/status returns leagues_count: 3 after inserting 3 leagues',
  );

  // R17 Single-Header Cache Policy & Static Revalidation
  eq(r11.r17_caching.html_status, 200, 'Static HTML GET returns 200');
  eq(
    r11.r17_caching.html_cc.length,
    1,
    'Static HTML response has exactly one Cache-Control header',
  );
  eq(r11.r17_caching.html_cc[0], 'no-cache', 'Static HTML Cache-Control header is no-cache');
  eq(
    r11.r17_caching.html_cond_status,
    304,
    'Static HTML conditional GET with If-Modified-Since returns 304',
  );
  eq(r11.r17_caching.html_cond_body_len, 0, 'HTML 304 Not Modified response body is empty');

  eq(r11.r17_caching.js_status, 200, 'Static JS GET returns 200');
  eq(r11.r17_caching.js_cc.length, 1, 'Static JS response has exactly one Cache-Control header');
  eq(r11.r17_caching.js_cc[0], 'no-cache', 'Static JS Cache-Control header is no-cache');
  eq(
    r11.r17_caching.js_cond_status,
    304,
    'Static JS conditional GET with If-Modified-Since returns 304',
  );
  eq(r11.r17_caching.js_cond_body_len, 0, 'JS 304 Not Modified response body is empty');

  eq(r11.r17_caching.css_status, 200, 'Static CSS GET returns 200');
  eq(r11.r17_caching.css_cc.length, 1, 'Static CSS response has exactly one Cache-Control header');
  eq(r11.r17_caching.css_cc[0], 'no-cache', 'Static CSS Cache-Control header is no-cache');
  eq(
    r11.r17_caching.css_cond_status,
    304,
    'Static CSS conditional GET with If-Modified-Since returns 304',
  );
  eq(r11.r17_caching.css_cond_body_len, 0, 'CSS 304 Not Modified response body is empty');

  eq(r11.r17_caching.data_status, 200, 'Generated data with query string returns 200');
  eq(
    r11.r17_caching.data_cc.length,
    1,
    'Generated data response has exactly one Cache-Control header',
  );
  eq(
    r11.r17_caching.data_cc[0],
    'no-cache',
    'Generated data Cache-Control header is no-cache (no long freshness)',
  );
  eq(r11.r17_caching.data_cond_status, 304, 'Generated data conditional GET returns 304');
  eq(
    r11.r17_caching.data_mod_status,
    200,
    'Generated data fixed ?v= query returns 200 after whole-second mtime modification',
  );
  eq(
    r11.r17_caching.data_mod_cc.length,
    1,
    'Modified generated data response has exactly one Cache-Control header',
  );
  eq(
    r11.r17_caching.data_mod_cc[0],
    'no-cache',
    'Modified generated data Cache-Control header is no-cache',
  );
  assert(
    r11.r17_caching.data_mod_content.includes('v2_updated_content'),
    'Modified generated data returns updated content on conditional revalidation',
  );

  eq(r11.r17_caching.fav_status, 200, 'Favicon GET returns 200');
  eq(r11.r17_caching.fav_cc.length, 1, 'Favicon response has exactly one Cache-Control header');
  eq(
    r11.r17_caching.fav_cc[0],
    'no-cache',
    'Favicon Cache-Control header is no-cache (conflicting max-age removed)',
  );

  eq(
    r11.r17_caching.api_status_cc.length,
    1,
    'API manager status response has exactly one Cache-Control header',
  );
  eq(
    r11.r17_caching.api_status_cc[0],
    'no-store',
    'API manager status Cache-Control header is no-store',
  );
  eq(
    r11.r17_caching.api_refresh_cc.length,
    1,
    'API data refresh response has exactly one Cache-Control header',
  );
  eq(
    r11.r17_caching.api_refresh_cc[0],
    'no-store',
    'API data refresh Cache-Control header is no-store',
  );
}
// Dossiers remain portfolio-wide through both HTTP methods, independent of active league.
const dossierRoutesScript = `
import functools, json, os, tempfile, threading, urllib.request
from http.server import ThreadingHTTPServer
from unittest.mock import patch
from server import SyncRelayHandler
from scripts import in_season_manager as mgr

class FixedDateTime(mgr.datetime.datetime):
    @classmethod
    def now(cls, tz=None):
        return cls(2026, 9, 20, tzinfo=mgr.datetime.timezone.utc).astimezone(tz)

with tempfile.TemporaryDirectory(prefix="dossier-http-") as directory:
    db = os.path.join(directory, "manager.db")
    dataset = os.path.join(directory, "players.json")
    with open(dataset, "w", encoding="utf-8") as file:
        json.dump({"players": [{"name": "Portfolio Runner", "pos": "RB", "team": "MIN", "bye": 6}]}, file)
    mgr.PLAYERS_JSON = dataset
    mgr._PLAYERS_CACHE = None
    mgr._SLEEPER_PLAYERS_CACHE = {}
    mgr.init_db(db)
    player = {"name": "Portfolio Runner", "pos": "RB", "team": "MIN"}
    for league, date, group in [
        ("own", "2026-09-01", "starters"),
        ("opponent", "2026-09-08", "taxi"),
        ("available", "2026-09-15", None),
    ]:
        mgr.save_league(league, "manual", league, "2026", {}, my_team_id="1", my_team_source="user", db_path=db)
        mine = {"team_id": "1", "team_name": "Mine", "wins": 3, "losses": 1}
        other = {"team_id": "2", "team_name": "Other", "owner_name": "Opponent"}
        if league == "own":
            mine[group] = [player]
        elif group:
            other[group] = [player]
        mgr.save_roster_snapshots(league, [mine, other], snapshot_date=date, db_path=db)
    real_details = mgr.get_player_details
    class QuietHandler(SyncRelayHandler):
        def log_message(self, *args):
            pass
    mock_refresh_dossier = {
        "ok": True,
        "season": 2026,
        "requested_weeks": [],
        "refreshed_weeks": [],
        "empty_weeks": [],
        "failed_weeks": [],
        "cached": False,
        "logs_synced": 0,
        "error": None,
        "schedules": {"ok": True, "refreshed": True},
    }
    with (
        patch.object(mgr, "get_player_details", functools.partial(real_details, db_path=db)),
        patch.object(mgr, "refresh_nfl_data", return_value=mock_refresh_dossier),
        patch.object(mgr, "sync_nfl_schedules", return_value={"ok": True, "refreshed": False}),
        patch.object(mgr.datetime, "datetime", FixedDateTime),
        patch("server.log_event"),
    ):
        http = ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        worker = threading.Thread(target=http.serve_forever, daemon=True)
        worker.start()
        try:
            base = f"http://127.0.0.1:{http.server_port}/api/manager/player/details"
            requests = [
                urllib.request.Request(base + "?name=Portfolio%20Runner", headers={"Host": f"127.0.0.1:{http.server_port}", "Origin": f"http://127.0.0.1:{http.server_port}"}),
                urllib.request.Request(base, data=json.dumps({"name": "Portfolio Runner"}).encode(), headers={"Content-Type": "application/json", "Host": f"127.0.0.1:{http.server_port}", "Origin": f"http://127.0.0.1:{http.server_port}"}),
            ]
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            responses = []
            for request in requests:
                with opener.open(request, timeout=5) as response:
                    responses.append(json.load(response))
            print(json.dumps(responses))
        finally:
            http.shutdown()
            worker.join()
            http.server_close()
`;
const dossierRoutesResult = spawnSync('python', ['-'], {
  input: dossierRoutesScript,
  encoding: 'utf-8',
});
eq(
  dossierRoutesResult.status,
  0,
  `Real dossier HTTP routes succeed (${dossierRoutesResult.stderr || 'no Python errors'})`,
);
if (dossierRoutesResult.status === 0) {
  const responses = JSON.parse(dossierRoutesResult.stdout);
  for (const [index, response] of responses.entries()) {
    const method = index === 0 ? 'GET' : 'POST';
    eq(response.ok, true, `${method} dossier succeeds`);
    eq(
      response.details.portfolio.rostered.map((league) => league.league_id),
      ['own'],
      `${method} dossier includes owned league`,
    );
    eq(
      response.details.portfolio.opponent_owned.map((league) => league.league_id),
      ['opponent'],
      `${method} dossier includes opponent taxi ownership from its own latest snapshot`,
    );
    eq(
      response.details.portfolio.waivers.map((league) => league.league_id),
      ['available'],
      `${method} dossier includes available league from its own latest snapshot`,
    );
  }
}
const success = finishSuite('Server Startup & 1-Click Launchers');
if (!success) {
  process.exit(1);
}
