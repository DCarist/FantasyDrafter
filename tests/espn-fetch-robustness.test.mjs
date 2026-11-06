// Exercise the Python ESPN transport and its consumers without contacting ESPN.
import { spawnSync } from 'node:child_process';
import { assert, eq, finishSuite, printSuiteHeader, resetFailures } from './test-helper.mjs';

resetFailures();
printSuiteHeader('ESPN API Client Robustness & Anti-403 Protections');

const python = `
import gzip
import io
import json
import zlib
import threading
import time
from types import SimpleNamespace
from unittest.mock import patch

from scripts import espn_client as client
from scripts import fetch_depth_charts as depth
from scripts import fetch_injuries as injuries
from scripts import in_season_manager as mgr
from scripts import update_rankings as rankings
import server
url = 'https://example.invalid/fixture'
payload = {'injuries': [{'team': 'MIN'}]}
body = json.dumps(payload).encode('utf-8')

class Response(io.BytesIO):
    def __init__(self, content, encoding):
        super().__init__(content)
        self.encoding = encoding
    def info(self):
        return {'Content-Encoding': self.encoding}

requests = []
def response_for(content, encoding):
    def open_url(req, **kwargs):
        requests.append(dict(req.header_items()))
        return Response(content, encoding)
    return open_url

with patch.object(client, 'find_curl', return_value=None), patch.object(client.urllib.request, 'urlopen', side_effect=response_for(gzip.compress(body), 'gzip')):
    gzip_result = client.fetch_espn_json(url, retries=0, cookie='session=fixture', extra_headers={'X-Test': 'offline'})
    curl_unavailable = client.fetch_with_curl(url)

with patch.object(client, 'find_curl', return_value=None), patch.object(client.urllib.request, 'urlopen', side_effect=response_for(zlib.compress(body), 'deflate')):
    deflate_result = client.fetch_espn_json(url, retries=0)

with patch.object(client, 'find_curl', return_value=None), patch.object(client.urllib.request, 'urlopen', side_effect=response_for(zlib.compress(body)[2:-4], 'deflate')):
    raw_deflate_result = client.fetch_espn_json(url, retries=0)

with patch.object(client.urllib.request, 'urlopen', side_effect=client.urllib.error.HTTPError(url, 403, 'Forbidden', None, None)):
    forbidden_text, forbidden_error = client.fetch_with_urllib(url)

with patch.object(client, 'fetch_with_curl', return_value=(None, 'HTTP 403')), patch.object(client, 'fetch_with_urllib', side_effect=[(None, 'HTTP 403'), (json.dumps(payload), None)]) as fallback:
    fallback_result = client.fetch_espn_json(url, retries=0)
    fallback_calls = fallback.call_count

with patch.object(client, 'fetch_with_curl', return_value=(None, 'HTTP 403')), patch.object(client, 'fetch_with_urllib', return_value=(None, 'HTTP 403')), patch.object(client.time, 'sleep') as sleep:
    try:
        client.fetch_espn_json(url, retries=1, backoff=0)
    except RuntimeError as exc:
        exhausted_error = str(exc)
    else:
        exhausted_error = None
    retry_sleeps = sleep.call_count

with patch.object(client, 'fetch_with_curl', return_value=('{bad json', None)):
    try:
        client.fetch_espn_json(url)
    except ValueError as exc:
        invalid_json_error = str(exc)
    else:
        invalid_json_error = None

players = [{'name': 'Justin Jefferson', 'team': 'MIN', 'pos': 'WR', 'espnId': '4262921', 'injury': {'code': 'O'}}, {'name': 'Josh Allen', 'team': 'BUF', 'pos': 'QB', 'espnId': '3918298', 'injury': None}]
existing = {'MIN': {'qb': [{'name': 'Existing'}]}}

def mock_identity_depth_fetch(team_abbr, espn_code, lookup_exact, lookup_name):
    if team_abbr == 'MIN':
        raise RuntimeError('offline')
    return {'qb': [{'name': 'New'}]}

with patch.dict(depth.ESPN_TEAM_MAP, {'MIN': 'min', 'BUF': 'buf'}, clear=True), patch.object(depth, 'fetch_team_depth_chart', side_effect=mock_identity_depth_fetch), patch('builtins.print'):
    charts = depth.fetch_all_depth_charts(players, verbose=False, existing_depth_charts=existing)

# Controlled depth overlap & worker bound probe (R16d)
four_entered_event = threading.Event()
release_event = threading.Event()
active_depth_workers = 0
max_depth_workers = 0
total_entered = 0
fifth_entered_before_release = False
depth_track_lock = threading.Lock()

def controlled_depth_worker(team_abbr, espn_code, lookup_exact, lookup_name):
    global active_depth_workers, max_depth_workers, total_entered, fifth_entered_before_release
    with depth_track_lock:
        active_depth_workers += 1
        total_entered += 1
        if active_depth_workers > max_depth_workers:
            max_depth_workers = active_depth_workers
        if total_entered == 4:
            four_entered_event.set()
        elif total_entered > 4 and not release_event.is_set():
            fifth_entered_before_release = True

    # Hold until orchestrator verifies fifth worker was not entered
    release_event.wait(timeout=5.0)

    with depth_track_lock:
        active_depth_workers -= 1
    return {'qb': [{'name': f'QB_{team_abbr}'}]}

# Use 5 teams (>4) to prove 4 concurrent workers overlap and 5th is held until release
sample_teams = {'ARI': 'ari', 'ATL': 'atl', 'BAL': 'bal', 'BUF': 'buf', 'CAR': 'car'}
sync_future_result = {}
def run_fetch():
    with patch.dict(depth.ESPN_TEAM_MAP, sample_teams, clear=True), patch.object(depth, 'fetch_team_depth_chart', side_effect=controlled_depth_worker), patch('builtins.print'):
        sync_future_result['charts'] = depth.fetch_all_depth_charts(players, verbose=False)

fetch_thread = threading.Thread(target=run_fetch)
fetch_thread.start()

# Wait for 4 workers to enter and hold
assert four_entered_event.wait(timeout=5.0), 'four depth fetches did not enter'
with depth_track_lock:
    fifth_blocked_until_release = (total_entered == 4) and not fifth_entered_before_release

# Release gate and join
release_event.set()
fetch_thread.join(timeout=5.0)
overlap_charts = sync_future_result.get('charts', {})
overlap_order = list(overlap_charts.keys())

# Fake-clock reservation spacing probe (R16d)
fake_clock_time = 1000.0
def fake_monotonic():
    return fake_clock_time

depth_sleep_calls = []
lock_released_during_sleep = []

def fake_sleep(duration):
    # Prove pacing lock was released before sleeping by acquiring it non-blocking
    acquired = depth._PACING_LOCK.acquire(blocking=False)
    if not acquired:
        lock_released_during_sleep.append(False)
    else:
        lock_released_during_sleep.append(True)
        depth._PACING_LOCK.release()
    depth_sleep_calls.append(duration)

with patch.object(depth.time, 'monotonic', side_effect=fake_monotonic), patch.object(depth.time, 'sleep', side_effect=fake_sleep):
    depth._next_allowed_start = 1000.0
    res1, _ = depth._reserve_depth_chart_start()
    res2, _ = depth._reserve_depth_chart_start()
    res3, _ = depth._reserve_depth_chart_start()
    fake_clock_time = 1005.0
    res4, _ = depth._reserve_depth_chart_start()

    fake_clock_time = 2000.0
    depth._next_allowed_start = 2000.0
    pace1 = depth._pace_depth_chart_request()
    pace2 = depth._pace_depth_chart_request()

# Reset _next_allowed_start to 0.0 for subsequent real-clock calls
depth._next_allowed_start = 0.0
# Full 32-team map order and fallback verification (R16d)
full_32_existing = {'KC': {'qb': [{'name': 'Mahomes Existing'}]}}

def mock_all32_fetch(team_abbr, espn_code, lookup_exact, lookup_name):
    if team_abbr == 'KC':
        raise RuntimeError('KC network error')
    if team_abbr == 'DET':
        raise RuntimeError('DET network error')
    return {'qb': [{'name': f'QB_{team_abbr}'}], 'rb': [], 'wr': {'wr1': [], 'wr2': [], 'wr3': []}, 'te': [], 'pk': []}

with patch.object(depth, 'fetch_team_depth_chart', side_effect=mock_all32_fetch), patch('builtins.print'):
    all32_charts = depth.fetch_all_depth_charts(players, verbose=False, existing_depth_charts=full_32_existing)

all32_keys = list(all32_charts.keys())
expected_keys = list(depth.ESPN_TEAM_MAP.keys())
all32_order_matches = (all32_keys == expected_keys)
kc_retained = (all32_charts.get('KC') == full_32_existing['KC'])
det_empty_fallback = (
    all32_charts.get('DET', {}).get('qb') == [] and
    'updated' in all32_charts.get('DET', {}) and
    'wr' in all32_charts.get('DET', {})
)
with patch.object(depth, 'fetch_espn_json', return_value={'depthchart': [{'positions': {'qb': {'athletes': [{'displayName': 'Justin Jefferson', 'id': '4262921'}]}}}]}):
    lookup_exact, lookup_name = depth.build_player_lookup(players)
    parsed_chart = depth.fetch_team_depth_chart('MIN', 'min', lookup_exact, lookup_name)

injury_data = {'players': players, 'injuriesUpdated': 'previous', 'depthCharts': {'MIN': {'qb': [{'playerId': 0, 'espnId': '4262921', 'injury': {'code': 'O'}}], 'wr': {'wr1': [{'playerId': 0, 'espnId': '4262921', 'injury': {'code': 'O'}}]}}}}
with patch.object(injuries, 'fetch_espn_injuries', side_effect=RuntimeError('offline')), patch.object(injuries, 'fetch_espn_roster', return_value=None):
    failed_injuries_count = injuries.sync_injuries_into_data(injury_data, verbose=False)
    preserved_after_error = players[0]['injury']['code']
with patch.object(injuries, 'fetch_espn_injuries', return_value={}), patch.object(injuries, 'fetch_espn_roster', return_value=None):
    missing_injuries_count = injuries.sync_injuries_into_data(injury_data, verbose=False)
    preserved_after_empty = players[0]['injury']['code']
with patch.object(injuries, 'fetch_espn_injuries', return_value={'injuries': [{'team': {'abbreviation': 'MIN'}, 'injuries': [{'athlete': {'id': '4262921', 'displayName': 'Justin Jefferson', 'team': {'abbreviation': 'MIN'}}, 'status': 'Questionable', 'type': {'abbreviation': 'Q'}}]}]}), patch.object(injuries, 'fetch_espn_roster', return_value={'athletes': [{'displayName': 'Josh Allen', 'status': {'name': 'Active'}, 'injuries': []}]}):
    matched_injuries = injuries.sync_injuries_into_data(injury_data, verbose=False)
# Invoke the actual HTTP dispatch with a fake request/response, and forbid running the updater.
def refresh_response(result):
    handler = server.SyncRelayHandler.__new__(server.SyncRelayHandler)
    handler.path = '/api/data/refresh'
    handler.command = 'POST'
    handler.client_address = ('127.0.0.1', 54321)
    handler.headers = {'Host': '127.0.0.1:8517', 'Origin': 'http://127.0.0.1:8517'}
    handler.wfile = io.BytesIO()
    statuses = []
    handler.send_response = lambda code: statuses.append(code)
    handler.send_header = lambda *args: None
    handler.end_headers = lambda: None
    with (
        patch.object(server.subprocess, 'run', return_value=result) as updater,
        patch.object(server, 'safe_print'),
        patch.object(server, 'log_event'),
        patch.object(mgr, 'refresh_nfl_data', return_value={
            'ok': True, 'season': 2026, 'requested_weeks': [1, 2], 'refreshed_weeks': [1, 2],
            'empty_weeks': [], 'failed_weeks': [], 'cached': False, 'logs_synced': 2,
            'error': None, 'schedules': {'refreshed': True}
        }),
    ):
        handler.do_POST()
        command = updater.call_args.args[0]
    return statuses[0], json.loads(handler.wfile.getvalue().decode('utf-8')), command
refresh_ok, refresh_success_body, update_command = refresh_response(SimpleNamespace(returncode=0, stdout='', stderr=''))
refresh_failed, refresh_failure_body, _ = refresh_response(SimpleNamespace(returncode=1, stdout='', stderr='fixture error'))

# TLS verification failure fails closed without unverified retry
import ssl
tls_calls = []
def cert_failed_transport(req, **kwargs):
    ctx = kwargs.get("context")
    tls_calls.append({
        "cookie": req.get_header("Cookie"),
        "verify_mode": ctx.verify_mode if ctx else None,
        "check_hostname": getattr(ctx, "check_hostname", None) if ctx else None,
    })
    raise client.urllib.error.URLError("CERTIFICATE_VERIFY_FAILED: certificate verify failed")

with patch.object(client.urllib.request, "urlopen", side_effect=cert_failed_transport):
    tls_text, tls_error = client.fetch_with_urllib(
        "https://fantasy.espn.com/apis/v3/games/ffl/seasons/2026/segments/0/leagues/12345",
        cookie="espn_s2=SUPER_SECRET_COOKIE",
    )
print(json.dumps({
    'gzip': gzip_result, 'deflate': deflate_result, 'raw_deflate': raw_deflate_result,
    'curl_unavailable': curl_unavailable, 'forbidden_text': forbidden_text,
    'forbidden_error': forbidden_error, 'request_headers': requests[0],
    'fallback': fallback_result, 'fallback_calls': fallback_calls,
    'exhausted_error': exhausted_error, 'retry_sleeps': retry_sleeps,
    'invalid_json_error': invalid_json_error,
    'depth_charts': charts, 'parsed_qb': parsed_chart['qb'],
    'failed_injuries_count': failed_injuries_count, 'preserved_after_error': preserved_after_error,
    'missing_injuries_count': missing_injuries_count, 'preserved_after_empty': preserved_after_empty,
    'matched_injuries': matched_injuries, 'new_injury': players[0]['injury'],
    'chart_qb_injury': injury_data['depthCharts']['MIN']['qb'][0]['injury'],
    'chart_wr_injury': injury_data['depthCharts']['MIN']['wr']['wr1'][0]['injury'],
    'other_player_injury': players[1]['injury'], 'injuries_updated': injury_data['injuriesUpdated'],
    'byes': rankings.DEFAULT_NFL_BYES,
    'refresh_ok': refresh_ok, 'refresh_success_body': refresh_success_body,
    'refresh_failed': refresh_failed, 'refresh_failure_body': refresh_failure_body,
    'update_command': update_command,
    'depth_overlap_succeeded': len(overlap_charts) == 5,
    'fifth_blocked_until_release': fifth_blocked_until_release,
    'max_depth_workers': max_depth_workers,
    'overlap_order': overlap_order,
    'res1': res1, 'res2': res2, 'res3': res3, 'res4': res4,
    'pace1': pace1, 'pace2': pace2,
    'depth_sleep_calls': depth_sleep_calls,
    'lock_released_during_sleep': lock_released_during_sleep,
    'all32_count': len(all32_charts),
    'all32_order_matches': all32_order_matches,
    'kc_retained': kc_retained,
    'det_empty_fallback': det_empty_fallback,
    'tls_text': tls_text, 'tls_error': tls_error, 'tls_calls': tls_calls,
}))
`;

const run = spawnSync('python', ['-c', python], { encoding: 'utf-8' });
eq(
  run.status,
  0,
  `Offline ESPN scenarios execute (${run.stderr || run.error || 'no Python errors'})`,
);
if (run.status === 0) {
  const result = JSON.parse(run.stdout);
  const fixture = { injuries: [{ team: 'MIN' }] };
  eq(result.gzip, fixture, 'gzip-compressed ESPN JSON is decoded');
  eq(result.deflate, fixture, 'deflate-compressed ESPN JSON is decoded');
  eq(result.raw_deflate, fixture, 'raw deflate-compressed ESPN JSON is decoded');
  eq(
    result.curl_unavailable,
    [null, 'curl not available'],
    'Missing curl reports a transport failure',
  );
  eq(result.forbidden_text, null, 'Forbidden urllib response does not produce data');
  assert(
    result.forbidden_error.includes('403'),
    'Forbidden urllib response reports the HTTP status',
  );
  assert(
    result.request_headers['User-agent'] && result.request_headers['User-agent'] !== 'Mozilla/5.0',
    'Fallback supplies a nontrivial client identity',
  );
  eq(result.request_headers.Cookie, 'session=fixture', 'Fallback forwards session cookie');
  eq(result.request_headers['X-test'], 'offline', 'Fallback forwards custom headers');
  eq(result.fallback, fixture, 'A rejected request falls back to the next client profile');
  eq(result.fallback_calls, 2, 'Fallback stops after the successful profile');
  assert(
    result.exhausted_error?.includes('HTTP 403') &&
      result.exhausted_error.includes('example.invalid'),
    'Exhausted transports report the URL and failure',
  );
  eq(result.retry_sleeps, 1, 'Retries pause only between rounds');
  assert(
    result.invalid_json_error?.includes('Invalid JSON') &&
      result.invalid_json_error.includes('{bad json'),
    'Invalid payload identifies the response',
  );
  eq(
    result.depth_charts.MIN,
    { qb: [{ name: 'Existing' }] },
    'Failed depth chart fetch preserves saved team data',
  );
  eq(
    result.depth_charts.BUF,
    { qb: [{ name: 'New' }] },
    'Other teams still receive refreshed depth charts',
  );
  assert(
    result.depth_overlap_succeeded,
    'Controlled depth chart fetchers overlap concurrently across workers',
  );
  assert(
    result.fifth_blocked_until_release,
    'Fifth depth chart worker is blocked until initial four are released',
  );
  assert(result.max_depth_workers <= 4, 'Depth chart concurrency obeys max-four worker bound');
  eq(
    result.overlap_order,
    ['ARI', 'ATL', 'BAL', 'BUF', 'CAR'],
    'Controlled fetch results match exact team map order',
  );
  eq(Number(result.res1.toFixed(4)), 1000.08, 'First reservation includes initial 0.08s pacing');
  eq(Number(result.res2.toFixed(4)), 1000.16, 'Second reservation spaced by 0.08s');
  eq(Number(result.res3.toFixed(4)), 1000.24, 'Third reservation spaced by 0.08s');
  eq(
    Number(result.res4.toFixed(4)),
    1005.08,
    'Reservation past interval includes initial pacing from clock',
  );
  assert(
    Number((result.pace2 - result.pace1).toFixed(4)) >= 0.08,
    'Paced depth requests maintain >= 0.08s spacing',
  );
  assert(
    result.depth_sleep_calls.length > 0 && Number(result.depth_sleep_calls[0].toFixed(4)) >= 0.08,
    'First paced depth request sleeps for initial delay',
  );
  assert(
    result.lock_released_during_sleep.length > 0 &&
      result.lock_released_during_sleep.every(Boolean),
    'Pacing lock was confirmed released during sleep calls',
  );
  eq(result.all32_count, 32, 'Depth charts fetched for all 32 teams');
  assert(
    result.all32_order_matches,
    'Depth chart dictionary keys preserve exact ESPN_TEAM_MAP order',
  );
  assert(result.kc_retained, 'Failed team with prior chart retains existing depth chart');
  assert(
    result.det_empty_fallback,
    'Failed team without prior chart falls back to empty chart structure',
  );
  eq(result.parsed_qb[0].playerId, 0, 'Depth chart links the athlete to local player index zero');
  eq(result.failed_injuries_count, 0, 'Injury transport error does not claim updates');
  eq(result.preserved_after_error, 'O', 'Injury transport error preserves saved injuries');
  eq(result.missing_injuries_count, 0, 'Missing injury payload does not claim updates');
  eq(result.preserved_after_empty, 'O', 'Missing injury payload preserves saved injuries');
  eq(result.matched_injuries, 1, 'Fresh injury report matches a player');
  eq(result.new_injury.code, 'Q', 'Fresh injury replaces the stale status');
  eq(result.chart_qb_injury, result.new_injury, 'Depth chart QB carries the refreshed injury');
  eq(
    result.chart_wr_injury,
    result.new_injury,
    'Depth chart receiver carries the refreshed injury',
  );
  eq(
    result.other_player_injury,
    null,
    'Unlisted players have stale injuries cleared after a valid refresh',
  );
  assert(
    /^\d{4}-\d{2}-\d{2}$/.test(result.injuries_updated),
    'Successful refresh records an ISO date',
  );
  const nfl32 = [
    'ARI',
    'ATL',
    'BAL',
    'BUF',
    'CAR',
    'CHI',
    'CIN',
    'CLE',
    'DAL',
    'DEN',
    'DET',
    'GB',
    'HOU',
    'IND',
    'JAX',
    'KC',
    'LAC',
    'LAR',
    'LV',
    'MIA',
    'MIN',
    'NE',
    'NO',
    'NYG',
    'NYJ',
    'PHI',
    'PIT',
    'SEA',
    'SF',
    'TB',
    'TEN',
    'WAS',
  ];
  eq(
    Object.keys(result.byes).sort(),
    nfl32.sort(),
    'Default bye coverage includes exactly the 32 NFL teams',
  );
  assert(
    Object.values(result.byes).every((bye) => Number.isInteger(bye) && bye >= 4 && bye <= 18),
    'Default byes are plausible NFL weeks',
  );
  eq(result.refresh_ok, 200, 'Refresh HTTP endpoint succeeds when updater succeeds');
  eq(result.refresh_success_body.ok, true, 'Refresh HTTP endpoint reports successful update');
  eq(
    result.refresh_success_body.rankings.ok,
    true,
    'Refresh HTTP endpoint reports rankings ok: true',
  );
  eq(
    result.refresh_success_body.nfl.ok,
    true,
    'Refresh HTTP endpoint reports nfl coordinator ok: true',
  );
  eq(result.refresh_failed, 500, 'Refresh HTTP endpoint fails when updater fails');
  eq(result.refresh_failure_body.rankings.ok, false, 'Refresh failure reports rankings.ok: false');
  eq(result.refresh_failure_body.nfl, null, 'Refresh failure leaves nfl null');
  assert(
    result.refresh_failure_body.message.includes('fixture error'),
    'Refresh failure explains the updater error',
  );
  assert(
    result.update_command.at(-1).endsWith('update_rankings.py'),
    'Refresh endpoint invokes the rankings updater',
  );
  eq(result.tls_text, null, 'TLS verification failure returns null text');
  assert(
    Boolean(result.tls_error?.includes('CERTIFICATE_VERIFY_FAILED')),
    'TLS verification failure returns actionable URLError reason',
  );
  eq(result.tls_calls.length, 1, 'TLS verification failure does not issue an unverified retry');
  assert(
    result.tls_calls.every((c) => c.verify_mode !== 0),
    'Credentialed request never reaches an unverified (CERT_NONE) context',
  );
  assert(
    result.tls_calls[0].check_hostname === true,
    'Standard verified TLS context retains hostname checks',
  );
}

const success = finishSuite('ESPN API Client Robustness & Anti-403 Protections');
if (!success) process.exit(1);
