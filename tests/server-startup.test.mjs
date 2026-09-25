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

// --- Test 8: Player News & Manager Route Protections & Dispatch ---
const newsRoutesScript = `
import io, json
from unittest.mock import patch, MagicMock
from server import SyncRelayHandler
import scripts.in_season_manager as mgr

def request(path, method, body=b'', client_ip='127.0.0.1', headers=None, capture_logs=False):
    handler = SyncRelayHandler.__new__(SyncRelayHandler)
    handler.path = path
    handler.client_address = (client_ip, 54321)
    handler.wfile = io.BytesIO()
    handler.rfile = io.BytesIO(body)
    hdrs = {'Content-Length': str(len(body)), 'Host': 'localhost:8517', 'Origin': 'http://localhost:8517'}
    if headers:
        hdrs.update(headers)
    handler.headers = hdrs
    statuses, res_headers = [], {}
    handler.send_response = lambda status: statuses.append(status)
    handler.send_header = lambda name, value: res_headers.__setitem__(name, value)
    handler.end_headers = lambda: None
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
mock_extract_sleeper = MagicMock(return_value="12345")
mock_sync_sleeper = MagicMock(return_value={"ok": True, "teams_synced": 10})
mock_extract_espn = MagicMock(return_value="67890")
mock_sync_espn = MagicMock(side_effect=Exception("ESPN connection timeout"))
mock_refresh_news = MagicMock(return_value={"status": "ok", "provider_status": {"cbs": "ok"}})

import server
server.last_news_refresh_time = 0.0
with patch.object(mgr, 'get_leagues', mock_get_leagues), \\
     patch.object(mgr, 'extract_sleeper_league_id', mock_extract_sleeper), \\
     patch.object(mgr, 'sync_sleeper_league', mock_sync_sleeper), \\
     patch.object(mgr, 'extract_espn_league_id', mock_extract_espn), \\
     patch.object(mgr, 'sync_espn_league', mock_sync_espn), \\
     patch.object(mgr, 'get_current_season', MagicMock(return_value="2026")), \\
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
with patch.object(mgr, 'get_leagues', mock_get_leagues_future), \\
     patch.object(mgr, 'get_current_season', mock_get_season, create=True), \\
     patch.object(mgr, 'refresh_player_news', mock_refresh_news, create=True):
    status, _, data = request('/api/manager/news/refresh', 'do_POST', json.dumps({"sync_rosters": True, "force": True}).encode())
    results['refresh_future_season'] = {
        'status': status,
        'data': data,
        'synced_leagues': [s['league_id'] for s in data.get('league_statuses', [])]
    }

# 3c. ESPN sync regression: unverified saved team ID must not be forwarded/promoted
from server import sync_single_league
mock_sync_espn_reg = MagicMock(return_value={"ok": True})
with patch.object(mgr, 'extract_espn_league_id', MagicMock(return_value="99999")), \\
     patch.object(mgr, 'sync_espn_league', mock_sync_espn_reg):
    lg_unverified = {
        "id": "espn_unverified",
        "platform": "espn",
        "season": "2026",
        "my_team_id": "1",
        "my_team_source": "unverified",
        "settings": {"remote_league_id": "99999"}
    }
    sync_single_league(lg_unverified, mgr)
    unverified_passed = mock_sync_espn_reg.call_args[1].get('my_team_id')

    mock_sync_espn_reg.reset_mock()
    lg_verified = {
        "id": "espn_verified",
        "platform": "espn",
        "season": "2026",
        "my_team_id": "5",
        "my_team_source": "user",
        "settings": {"remote_league_id": "99999"}
    }
    sync_single_league(lg_verified, mgr)
    verified_passed = mock_sync_espn_reg.call_args[1].get('my_team_id')

    results['espn_team_source_guard'] = {
        'unverified_passed': unverified_passed,
        'verified_passed': verified_passed,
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

# 7. Player details routes
mock_details = MagicMock(return_value={"name": "Patrick Mahomes", "position": "QB"})
with patch.object(mgr, 'get_player_details', mock_details):
    s_det_get, _, d_det_get = request('/api/manager/player/details?name=Patrick%20Mahomes&league_id=lg1', 'do_GET')
    s_det_post, _, d_det_post = request('/api/manager/player/details', 'do_POST', json.dumps({"name": "Patrick Mahomes", "league_id": "lg1"}).encode())
    results['details_get'] = {'status': s_det_get, 'data': d_det_get}
    results['details_post'] = {'status': s_det_post, 'data': d_det_post}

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
mock_sync_espn_with_secret = MagicMock(side_effect=Exception("ESPN connection timeout at https://fantasy.espn.com/api?espn_s2=LEAGUE_SECRET_COOKIE_VAL_12345&swid={LEAGUE_SECRET_SWID_67890}"))
with patch.object(mgr, 'get_leagues', mock_get_leagues), \
     patch.object(mgr, 'extract_sleeper_league_id', mock_extract_sleeper), \
     patch.object(mgr, 'sync_sleeper_league', mock_sync_sleeper), \
     patch.object(mgr, 'extract_espn_league_id', mock_extract_espn), \
     patch.object(mgr, 'sync_espn_league', mock_sync_espn_with_secret), \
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

print(json.dumps(results))
`;
const newsRoutesResult = spawnSync('python', ['-c', newsRoutesScript], { encoding: 'utf-8' });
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

  // ESPN unverified team_id protection regression test
  eq(
    r.espn_team_source_guard.unverified_passed,
    null,
    'Unverified saved ESPN team ID is not forwarded to sync_espn_league',
  );
  eq(
    r.espn_team_source_guard.verified_passed,
    '5',
    'Explicit user-selected team ID is forwarded to sync_espn_league',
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

  // Player details routes unchanged interface
  eq(r.details_get.status, 200, 'GET /api/manager/player/details returns 200');
  eq(r.details_get.data.details.name, 'Patrick Mahomes', 'GET player details returns player info');
  eq(r.details_post.status, 200, 'POST /api/manager/player/details returns 200');
  eq(
    r.details_post.data.details.name,
    'Patrick Mahomes',
    'POST player details returns player info',
  );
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
const success = finishSuite('Server Startup & 1-Click Launchers');
if (!success) {
  process.exit(1);
}
