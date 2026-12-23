#!/usr/bin/env python3
"""
D.R.A.G.O. Fantasy Assistant — Local Server & Cross-Origin Live Sync Relay
Serves the web application and provides a real-time CORS-enabled relay bridge
between the ESPN Live Draft Room bookmarklet / extension and D.R.A.G.O.
Supports HTTP Fetch, Private Network Access (PNA), Image Beacons, SSE, and REST Polling.
"""

import argparse
import contextlib
import datetime
import errno
import http.server
import ipaddress
import json
import os
import posixpath
import socket
import socketserver
import subprocess
import sys
import threading
import time
import urllib.parse
import uuid
import webbrowser

# Force UTF-8 encoding on Windows console so emojis and special characters render cleanly
if sys.platform == "win32":
    try:
        if hasattr(sys.stdout, "reconfigure"):
            sys.stdout.reconfigure(encoding="utf-8", errors="replace")  # ty: ignore
        if hasattr(sys.stderr, "reconfigure"):
            sys.stderr.reconfigure(encoding="utf-8", errors="replace")  # ty: ignore
    except Exception:
        pass


def safe_print(msg):
    try:
        print(msg)
    except Exception:
        with contextlib.suppress(Exception):
            print(str(msg).encode("ascii", errors="replace").decode("ascii"))


PORT = 8517
MANAGER_API_VERSION = 2
# Logging configuration: Persist all server and sync events to logs/last-run.log
LOG_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "logs")
LAST_RUN_LOG = os.environ.get("FANTASY_DRAFTER_LOG_FILE") or os.path.join(LOG_DIR, "last-run.log")
log_file_lock = threading.Lock()


def init_logging(port=PORT, api_version=MANAGER_API_VERSION):
    try:
        log_parent = os.path.dirname(os.path.abspath(LAST_RUN_LOG))
        if log_parent and not os.path.exists(log_parent):
            os.makedirs(log_parent, exist_ok=True)
        with log_file_lock, open(LAST_RUN_LOG, "w", encoding="utf-8") as f:
            now_str = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
            f.write("=" * 80 + "\n")
            f.write("D.R.A.G.O. Fantasy Assistant — Server & Sync Event Log\n")
            f.write(f"Session Started: {now_str} (Port {port}, API Version {api_version})\n")
            f.write("=" * 80 + "\n\n")
    except Exception as e:
        safe_print(f"Warning: Could not initialize log file: {e}")


def log_event(msg, write_to_terminal=True):
    now_str = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S.%f")[:-3]
    formatted = f"[{now_str}] {msg}"
    try:
        log_parent = os.path.dirname(os.path.abspath(LAST_RUN_LOG))
        if log_parent and not os.path.exists(log_parent):
            os.makedirs(log_parent, exist_ok=True)
        with log_file_lock, open(LAST_RUN_LOG, "a", encoding="utf-8") as f:
            f.write(formatted + "\n")
            f.flush()
    except Exception:
        pass

    if write_to_terminal:
        safe_print(formatted)


def generate_request_id(prefix: str = "req") -> str:
    """Generates a bounded correlation ID for request tracing."""
    return f"{prefix}_{uuid.uuid4().hex[:8]}"


def classify_safe_error_reason(err: object) -> str:
    """Classifies an error or status reason into a safe, credential-free classification code
    and exception class, never leaking raw tokens, URLs, cookies, or query strings.
    """
    if err is None:
        return "none"

    if isinstance(err, Exception):
        exc_type = type(err).__name__
        err_str = str(err).lower()
    else:
        exc_type = "SyncError"
        err_str = str(err).lower()

    if "timeout" in err_str:
        reason_code = "timeout"
    elif "connection" in err_str or "unreachable" in err_str or "refused" in err_str:
        reason_code = "connection_error"
    elif "disk" in err_str or "io error" in err_str or "i/o" in err_str:
        reason_code = "io_error"
    elif (
        "401" in err_str
        or "unauthorized" in err_str
        or "authentication" in err_str
        or "auth failed" in err_str
    ):
        reason_code = "unauthorized"
    elif "403" in err_str or "forbidden" in err_str:
        reason_code = "forbidden"
    elif "404" in err_str or "not found" in err_str:
        reason_code = "not_found"
    elif "429" in err_str or "rate limit" in err_str:
        reason_code = "rate_limited"
    elif any(c in err_str for c in ("500", "502", "503", "504", "server error")):
        reason_code = "upstream_server_error"
    elif any(c in err_str for c in ("xml", "json", "parse", "decode")):
        reason_code = "parse_error"
    elif "not found in league" in err_str or "invalid" in err_str:
        reason_code = "invalid_input"
    else:
        reason_code = "general_error"

    return f"{exc_type}({reason_code})"


# 1x1 Transparent GIF for Image Beacon transport
GIF_1X1 = b"GIF89a\x01\x00\x01\x00\x80\x00\x00\xff\xff\xff\x00\x00\x00!\xf9\x04\x01\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;"

# SVG Football Favicon
FAVICON_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text y=".9em" font-size="90">🏈</text></svg>'.encode()

# In-memory sync state
sync_lock = threading.Lock()
last_espn_ping = 0
last_reset_timestamp = 0
sync_events = []
latest_snapshot = []
latest_league_info = {}
sse_clients = []
server_seen_picks = set()


# Data rankings refresh coordinator state (R09)
class DataRefreshOperation:
    """Represents a single in-flight rankings refresh operation."""

    def __init__(self) -> None:
        self.event = threading.Event()
        self.status: int = 500
        self.body: bytes = b""


data_refresh_lock = threading.Lock()
current_data_refresh_op: DataRefreshOperation | None = None

# News refresh & AI safety state
news_refresh_lock = threading.Lock()
last_news_refresh_time = 0.0
NEWS_REFRESH_MIN_INTERVAL = 2.0  # seconds between manual refresh triggers
ALLOWED_AI_MODELS = {"qwen3:1.7b", "gemma3:1b"}
DEFAULT_AI_MODEL = "qwen3:1.7b"

CREDENTIAL_KEY_NAMES = {
    "espns2",
    "espnswid",
    "swid",
}


def is_credential_key(key: str) -> bool:
    """Returns True if the key represents a sensitive provider credential."""
    norm = str(key).lower().replace("_", "").replace("-", "")
    return norm in CREDENTIAL_KEY_NAMES


def redact_credentials(obj):
    """Recursively redacts credential keys and raw serialized credential JSON."""
    if isinstance(obj, dict):
        cleaned = {}
        for k, v in obj.items():
            if is_credential_key(k):
                continue
            if k == "settings_json" and isinstance(v, str):
                try:
                    parsed_settings = json.loads(v)
                    cleaned_settings = redact_credentials(parsed_settings)
                    cleaned[k] = json.dumps(cleaned_settings)
                    continue
                except Exception:
                    cleaned[k] = "{}"
                    continue
            cleaned[k] = redact_credentials(v)
        return cleaned
    if isinstance(obj, list):
        return [redact_credentials(item) for item in obj]
    return obj


PERMITTED_ROOT_FILES = {
    "draft-board.html",
    "draft-logic.js",
    "players-data.js",
    "players-data.json",
    "favicon.ico",
    "favicon.svg",
    "espn_cookies.md",
}

PERMITTED_DATA_FILES = {
    "data/players-data.js",
    "data/players-data.json",
}


def is_permitted_public_relative_path(rel_path: str) -> bool:
    """Checks whether a normalized relative path matches the narrow public asset allowlist."""
    norm = posixpath.normpath(rel_path)
    if norm in PERMITTED_ROOT_FILES or norm in PERMITTED_DATA_FILES:
        return True
    if norm.startswith("js/") and norm.count("/") == 1 and norm.endswith(".js"):
        return True
    return norm.startswith("css/") and norm.count("/") == 1 and norm.endswith(".css")


def merge_league_registration(
    existing: dict | None,
    incoming_platform: str | None,
    name: str | None,
    season: str | None,
    incoming_settings: dict | None,
    my_team_id: str | None,
    default_name: str = "New League",
) -> tuple[str, str, str, dict, str | None]:
    """Merges incoming league attributes and settings with existing stored league configuration.
    Preserves stored credentials when incoming credentials are blank, omitted, or redacted.
    Preserves stored my_team_id, platform, name, and settings when omitted in incoming payload.
    """
    previous = existing or {}
    platform = incoming_platform or previous.get("platform") or "manual"
    league_name = (
        str(name).strip()
        if name is not None and str(name).strip()
        else previous.get("name", default_name)
    )
    league_season = str(season or previous.get("season") or "2026")
    effective_team = (
        str(my_team_id).strip()
        if my_team_id is not None and str(my_team_id).strip()
        else previous.get("my_team_id")
    )
    merged_settings = dict(previous.get("settings") or {})
    if isinstance(incoming_settings, dict):
        for key, value in incoming_settings.items():
            if not is_credential_key(key):
                merged_settings[key] = value
                continue
            if value is None or str(value).strip() in ("", "[REDACTED]"):
                continue
            normalized = str(key).lower().replace("_", "").replace("-", "")
            aliases = {"espns2"} if normalized == "espns2" else {"espnswid", "swid"}
            canonical = "espnS2" if normalized == "espns2" else "espnSwid"
            for stored_key in tuple(merged_settings):
                if str(stored_key).lower().replace("_", "").replace("-", "") in aliases:
                    del merged_settings[stored_key]
            merged_settings[canonical] = value

    if str(platform).lower() == "sleeper":
        import scripts.in_season_manager as mgr

        prev_team = previous.get("my_team_id")
        incoming_team_str = str(my_team_id).strip() if my_team_id is not None else ""
        if incoming_team_str and not incoming_team_str.isdigit():
            # Non-numeric Sleeper identifier is a username, not a numeric roster_id
            if not merged_settings.get("platformUserId"):
                merged_settings["platformUserId"] = incoming_team_str
            merged_settings["username"] = incoming_team_str
            effective_team = (
                str(prev_team).strip()
                if prev_team is not None and str(prev_team).strip().isdigit()
                else None
            )
        else:
            resolved_user = mgr.resolve_sleeper_username(merged_settings)
            if resolved_user:
                merged_settings["username"] = resolved_user
            elif mgr._is_likely_roster_slot(merged_settings.get("username")):
                merged_settings.pop("username", None)
    return platform, league_name, league_season, merged_settings, effective_team


def is_safe_player_name(name: str) -> bool:
    """Validates player name, allowing real NFL player and D/ST names (including
    slashes and non-ASCII Unicode characters) while rejecting control characters,
    injection delimiters, and oversized inputs.
    """
    if not name or len(name) > 100:
        return False
    if any(ord(c) < 32 or ord(c) == 127 for c in name):
        return False
    return not any(c in '<>"{};`' for c in name)


def is_loopback_address(ip_str: str) -> bool:
    """Returns True if the IP address string is a loopback address."""
    if not ip_str:
        return False
    if ":" in ip_str and not ip_str.startswith("[") and ip_str.count(":") == 1:
        ip_str = ip_str.split(":", 1)[0]
    if ip_str.startswith("[") and "]" in ip_str:
        ip_str = ip_str[1 : ip_str.index("]")]
    if ip_str in ("127.0.0.1", "localhost", "::1"):
        return True
    try:
        addr = ipaddress.ip_address(ip_str)
        if addr.is_loopback:
            return True
        if isinstance(addr, ipaddress.IPv6Address) and addr.ipv4_mapped is not None:
            return addr.ipv4_mapped.is_loopback
        return False
    except Exception:
        return False


def sync_single_league(league, mgr=None, draft_state=None):
    """Synchronizes a single league roster snapshot using existing platform functions,
    returning the per-league status result without throwing unhandled exceptions.
    """
    if mgr is not None and hasattr(mgr, "sync_single_league"):
        return mgr.sync_single_league(league, draft_state=draft_state)
    import scripts.in_season_manager as default_mgr

    return default_mgr.sync_single_league(league, draft_state=draft_state)


class SyncRelayHandler(http.server.SimpleHTTPRequestHandler):
    def handle(self):
        try:
            super().handle()
        except (ConnectionResetError, ConnectionAbortedError, BrokenPipeError):
            pass
        except OSError as e:
            if getattr(e, "winerror", None) in (10053, 10054):
                pass
            else:
                raise
        except Exception:
            pass

    def finish(self):
        with contextlib.suppress(Exception):
            super().finish()

    def log_message(self, format, *args):
        # Suppress high-frequency polling, heartbeat, SSE stream, pick relay, snapshot, and log messages from raw HTTP terminal output
        req_line = str(args[0]) if args else ""
        if any(
            k in req_line
            for k in (
                "/api/sync/poll",
                "/api/sync/ping",
                "/api/sync/events",
                "/api/sync/pick",
                "/api/sync/snapshot",
                "/api/sync/log",
                "/favicon.ico",
            )
        ):
            return
        super().log_message(format, *args)

    def end_headers(self):
        # Allow cross-origin requests from any origin (e.g. fantasy.espn.com)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header(
            "Access-Control-Allow-Headers",
            "Content-Type, X-Requested-With, Access-Control-Request-Private-Network",
        )
        self.send_header("Access-Control-Allow-Private-Network", "true")

        # Cache policy by parsed URL path (R17): APIs use no-store; static assets use no-cache with Last-Modified revalidation
        parsed_path = (
            urllib.parse.urlparse(self.path).path if hasattr(self, "path") and self.path else ""
        )
        if parsed_path.startswith("/api/"):
            self.send_header("Cache-Control", "no-store")
        else:
            self.send_header("Cache-Control", "no-cache")

        super().end_headers()

    def is_same_origin_loopback(self) -> bool:
        """Verifies that the request originates from a local loopback client
        and matches the serving scheme, host, and port (protecting against CSRF
        and cross-port attacks on localhost).
        """
        # 1. Verify client IP is loopback
        client_ip = None
        if (
            hasattr(self, "client_address")
            and self.client_address
            and isinstance(self.client_address, (list, tuple))
        ):
            client_ip = self.client_address[0]
        if not client_ip or not is_loopback_address(str(client_ip)):
            return False

        # 2. Determine serving scheme
        serving_scheme = "http"
        if hasattr(self, "connection") and (
            hasattr(self.connection, "getpeercert") or type(self.connection).__name__ == "SSLSocket"
        ):
            serving_scheme = "https"

        # 3. Resolve expected host and effective port from Host header and server config
        server_port = PORT
        if hasattr(self, "server") and self.server:
            if hasattr(self.server, "server_port"):
                server_port = self.server.server_port
            elif hasattr(self.server, "server_address") and isinstance(
                self.server.server_address, tuple
            ):
                server_port = self.server.server_address[1]

        default_port = 443 if serving_scheme == "https" else 80
        host_header = self.headers.get("Host", "").strip()
        if host_header:
            if host_header.startswith("["):
                if "]" in host_header:
                    idx = host_header.index("]")
                    req_host = host_header[1:idx].lower()
                    rest = host_header[idx + 1 :]
                    req_port = (
                        int(rest[1:])
                        if rest.startswith(":") and rest[1:].isdigit()
                        else default_port
                    )
                else:
                    req_host, req_port = host_header.lower(), default_port
            elif ":" in host_header:
                parts = host_header.split(":", 1)
                req_host = parts[0].lower()
                req_port = int(parts[1]) if parts[1].isdigit() else default_port
            else:
                req_host = host_header.lower()
                req_port = server_port
        else:
            req_host = "localhost"
            req_port = server_port

        if not is_loopback_address(req_host):
            return False

        # 4. Check Sec-Fetch-Site if provided by browser
        sec_fetch_site = self.headers.get("Sec-Fetch-Site", "").lower()
        if sec_fetch_site in ("cross-site",):
            return False

        # 5. Check Origin header if present
        origin = self.headers.get("Origin")
        if origin is not None:
            origin = origin.strip()
            if origin in ("", "null"):
                return False
            try:
                parsed_origin = urllib.parse.urlparse(origin)
            except Exception:
                return False

            origin_scheme = (parsed_origin.scheme or "").lower()
            if origin_scheme != serving_scheme:
                return False

            origin_hostname = (parsed_origin.hostname or "").lower()
            if not origin_hostname or not is_loopback_address(origin_hostname):
                return False

            if origin_hostname != req_host:
                return False

            origin_port = parsed_origin.port or (443 if origin_scheme == "https" else 80)
            if origin_port != req_port:
                return False

        # 6. Check Referer header if present
        referer = self.headers.get("Referer")
        if referer is not None:
            referer = referer.strip()
            if referer:
                try:
                    parsed_ref = urllib.parse.urlparse(referer)
                except Exception:
                    return False

                ref_scheme = (parsed_ref.scheme or "").lower()
                if ref_scheme != serving_scheme:
                    return False

                ref_hostname = (parsed_ref.hostname or "").lower()
                if not ref_hostname or not is_loopback_address(ref_hostname):
                    return False

                if ref_hostname != req_host:
                    return False

                ref_port = parsed_ref.port or (443 if ref_scheme == "https" else 80)
                if ref_port != req_port:
                    return False

        # 7. No Origin and no Referer from a loopback client allows direct CLI/curl access
        return True

    def translate_path(self, path):
        if not hasattr(self, "directory") or self.directory is None:
            self.directory = DIRECTORY
        return super().translate_path(path)

    def send_head(self):
        root_dir = os.path.abspath(getattr(self, "directory", None) or DIRECTORY)
        clean_path = self.path.split("?", 1)[0].split("#", 1)[0]
        if clean_path.endswith("/") or clean_path == "":
            self.send_error(403, "Directory listing is forbidden")
            return None

        translated = self.translate_path(self.path)
        if os.path.isdir(translated):
            self.send_error(403, "Directory listing is forbidden")
            return None

        canonical_path = os.path.realpath(translated)
        canonical_root = os.path.realpath(root_dir)

        try:
            if os.path.commonpath([canonical_path, canonical_root]) != canonical_root:
                self.send_error(403, "Access to this resource is forbidden")
                return None
            rel_translated = os.path.relpath(os.path.abspath(translated), root_dir).replace(
                "\\", "/"
            )
            rel_canonical = os.path.relpath(canonical_path, canonical_root).replace("\\", "/")
        except Exception:
            self.send_error(403, "Access to this resource is forbidden")
            return None

        if (
            os.path.isdir(canonical_path)
            or not is_permitted_public_relative_path(rel_translated)
            or not is_permitted_public_relative_path(rel_canonical)
        ):
            self.send_error(403, "Access to this resource is forbidden")
            return None

        return super().send_head()

    def list_directory(self, path):
        self.send_error(403, "Directory listing is forbidden")
        return None

    def do_HEAD(self):
        if self.path == "/" or self.path == "":
            self.send_response(302)
            self.send_header("Location", "/draft-board.html")
            self.end_headers()
            return
        if self.path in ("/favicon.ico", "/favicon.svg"):
            self.send_response(200)
            self.send_header("Content-Type", "image/svg+xml")
            self.end_headers()
            return
        if urllib.parse.urlparse(self.path).path == "/api/data/refresh":
            self.handle_data_refresh()
            return
        if self.path.startswith("/api/manager/"):
            if self.path != "/api/manager/status" and not self.is_same_origin_loopback():
                self.send_error(403, "Forbidden")
                return
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            return
        if self.path.startswith("/api/"):
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            return
        super().do_HEAD()

    def do_OPTIONS(self):
        parsed = urllib.parse.urlparse(self.path)
        if (
            (parsed.path.startswith("/api/manager/") and parsed.path != "/api/manager/status")
            or parsed.path == "/api/data/refresh"
        ) and not self.is_same_origin_loopback():
            self.send_response(403)
            self.end_headers()
            return
        self.send_response(204)
        self.end_headers()

    def do_POST(self):
        global last_espn_ping, latest_snapshot, latest_league_info, last_reset_timestamp
        if self.path.startswith("/api/manager/"):
            self.handle_manager_post()
            return

        if urllib.parse.urlparse(self.path).path == "/api/data/refresh":
            self.handle_data_refresh()
            return

        if self.path.startswith("/api/sync/reset"):
            with sync_lock:
                last_reset_timestamp = int(time.time() * 1000)
                latest_snapshot.clear()
                latest_league_info.clear()
                sync_events.clear()
                server_seen_picks.clear()
                broadcast_sse(
                    {
                        "type": "RESET",
                        "source": "drafter",
                        "lastReset": last_reset_timestamp,
                        "timestamp": last_reset_timestamp,
                    }
                )
            log_event("🧹 Draft state reset on server relay")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(
                json.dumps({"ok": True, "reset": True, "timestamp": last_reset_timestamp}).encode(
                    "utf-8"
                )
            )
            return

        if self.path.startswith("/api/sync/log"):
            content_length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(content_length).decode("utf-8") if content_length > 0 else "{}"
            try:
                log_data = json.loads(body)
            except Exception:
                log_data = {}
            msg = log_data.get("message", "")
            if msg:
                log_event(f"📝 {msg}")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"ok": True}).encode("utf-8"))
            return

        if self.path.startswith("/api/sync/ping"):
            with sync_lock:
                last_espn_ping = time.time()
                broadcast_sse(
                    {
                        "type": "PONG",
                        "source": "espn",
                        "timestamp": int(last_espn_ping * 1000),
                    }
                )
            log_event(
                "🔌 Ping received from ESPN Live Sync extension",
                write_to_terminal=False,
            )
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(
                json.dumps(
                    {
                        "ok": True,
                        "pong": True,
                        "timestamp": int(last_espn_ping * 1000),
                        "lastReset": last_reset_timestamp,
                    }
                ).encode("utf-8")
            )
            return

        if self.path.startswith("/api/sync/snapshot"):
            content_length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(content_length).decode("utf-8") if content_length > 0 else "{}"
            try:
                snap_data = json.loads(body)
            except Exception:
                snap_data = {}

            source = snap_data.get("source", "espn")
            picks = snap_data.get("picks", [])
            league_info = snap_data.get("leagueInfo") or snap_data.get("league_info") or {}
            with sync_lock:
                if source == "espn":
                    last_espn_ping = time.time()
                latest_snapshot = list(picks)
                if league_info:
                    latest_league_info = dict(league_info)
                snap_event = {
                    "type": "DRAFT_SNAPSHOT",
                    "source": source,
                    "picks": latest_snapshot,
                    "leagueInfo": latest_league_info,
                    "timestamp": int(time.time() * 1000),
                }
                broadcast_sse(snap_event)

            latest_desc = (
                f"#{picks[-1].get('overall', '?')} {picks[-1].get('name', '?')}"
                if picks
                else "empty"
            )
            teams_desc = (
                f" ({latest_league_info['teams']} Teams)" if latest_league_info.get("teams") else ""
            )
            log_event(
                f"📋 Draft Snapshot: {len(picks)} picks synced{teams_desc} (Latest: {latest_desc}) [{source.upper()}]"
            )

            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"ok": True, "count": len(picks)}).encode("utf-8"))
            return

        if self.path.startswith("/api/sync/pick"):
            content_length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(content_length).decode("utf-8") if content_length > 0 else "{}"
            try:
                pick_data = json.loads(body)
            except Exception:
                pick_data = {}

            # Handle snapshot embedded in /api/sync/pick
            if pick_data.get("type") == "DRAFT_SNAPSHOT" or "picks" in pick_data:
                source = pick_data.get("source", "espn")
                picks = pick_data.get("picks", [])
                league_info = pick_data.get("leagueInfo") or pick_data.get("league_info") or {}
                with sync_lock:
                    if source == "espn":
                        last_espn_ping = time.time()
                    latest_snapshot = list(picks)
                    if league_info:
                        latest_league_info = dict(league_info)
                    snap_event = {
                        "type": "DRAFT_SNAPSHOT",
                        "source": source,
                        "picks": latest_snapshot,
                        "leagueInfo": latest_league_info,
                        "timestamp": int(time.time() * 1000),
                    }
                    broadcast_sse(snap_event)
                latest_desc = (
                    f"#{picks[-1].get('overall', '?')} {picks[-1].get('name', '?')}"
                    if picks
                    else "empty"
                )
                teams_desc = (
                    f" ({latest_league_info['teams']} Teams)"
                    if latest_league_info.get("teams")
                    else ""
                )
                log_event(
                    f"📋 Draft Snapshot: {len(picks)} picks synced{teams_desc} (Latest: {latest_desc}) [{source.upper()}]"
                )
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(json.dumps({"ok": True, "count": len(picks)}).encode("utf-8"))
                return

            source = pick_data.get("source", "espn")
            is_new = False
            with sync_lock:
                if source == "espn":
                    last_espn_ping = time.time()
                pick_event = {
                    "type": "PICK_MADE",
                    "source": source,
                    "name": pick_data.get("name", ""),
                    "overall": pick_data.get("overall"),
                    "pos": pick_data.get("pos", ""),
                    "team": pick_data.get("team", ""),
                    "by": pick_data.get("by", ""),
                    "timestamp": int(time.time() * 1000),
                }
                pick_key = f"{pick_event.get('overall')}_{pick_event.get('name')}"
                if pick_key not in server_seen_picks:
                    server_seen_picks.add(pick_key)
                    is_new = True
                    sync_events.append(pick_event)
                    if len(sync_events) > 100:
                        sync_events.pop(0)
                    if source == "espn":
                        broadcast_sse(pick_event)

            if is_new:
                pick_num = f"#{pick_event.get('overall')}" if pick_event.get("overall") else "Pick"
                details = []
                if pick_event.get("pos"):
                    details.append(pick_event["pos"])
                if pick_event.get("team"):
                    details.append(pick_event["team"])
                detail_str = f" ({' - '.join(details)})" if details else ""
                by_str = f" · {pick_event['by']}" if pick_event.get("by") else ""
                source_tag = f" [{source.upper()}]" if source and source != "manual" else ""
                log_event(
                    f"🏈 Pick {pick_num}: {pick_event.get('name')}{detail_str}{by_str}{source_tag}"
                )

            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"ok": True}).encode("utf-8"))
            return

        self.send_error(404, "Endpoint not found")

    def do_GET(self):
        global last_espn_ping, latest_snapshot
        # Redirect root to draft-board.html
        if self.path == "/" or self.path == "":
            self.send_response(302)
            self.send_header("Location", "/draft-board.html")
            self.end_headers()
            return

        # Football Favicon handler
        if self.path == "/favicon.ico":
            self.send_response(200)
            self.send_header("Content-Type", "image/svg+xml")
            self.end_headers()
            self.wfile.write(FAVICON_SVG)
            return

        # Handle Image Beacon / GET Ping, Snapshot & Pick (bypasses CORS & mixed-content preflights)
        if self.path.startswith("/api/sync/reset"):
            global last_reset_timestamp
            with sync_lock:
                last_reset_timestamp = int(time.time() * 1000)
                latest_snapshot.clear()
                latest_league_info.clear()
                sync_events.clear()
                server_seen_picks.clear()
                broadcast_sse(
                    {
                        "type": "RESET",
                        "source": "drafter",
                        "lastReset": last_reset_timestamp,
                        "timestamp": last_reset_timestamp,
                    }
                )
            log_event("🧹 Draft state reset beacon received on server relay")
            self.send_response(200)
            self.send_header("Content-Type", "image/gif")
            self.end_headers()
            self.wfile.write(GIF_1X1)
            return

        if self.path.startswith("/api/sync/ping"):
            with sync_lock:
                last_espn_ping = time.time()
                broadcast_sse(
                    {
                        "type": "PONG",
                        "source": "espn",
                        "timestamp": int(last_espn_ping * 1000),
                    }
                )
            log_event(
                "🔌 Ping beacon received from ESPN Live Sync extension",
                write_to_terminal=False,
            )
            self.send_response(200)
            self.send_header("Content-Type", "image/gif")
            self.end_headers()
            self.wfile.write(GIF_1X1)
            return

        if self.path.startswith("/api/sync/snapshot"):
            parsed = urllib.parse.urlparse(self.path)
            params = urllib.parse.parse_qs(parsed.query)
            d_raw = params.get("d", ["{}"])[0]
            try:
                snap_data = json.loads(d_raw)
            except Exception:
                snap_data = {}

            source = snap_data.get("source", "espn")
            picks = snap_data.get("picks", [])
            with sync_lock:
                if source == "espn":
                    last_espn_ping = time.time()
                latest_snapshot = list(picks)
                snap_event = {
                    "type": "DRAFT_SNAPSHOT",
                    "source": source,
                    "picks": latest_snapshot,
                    "timestamp": int(time.time() * 1000),
                }
                broadcast_sse(snap_event)

            latest_desc = (
                f"#{picks[-1].get('overall', '?')} {picks[-1].get('name', '?')}"
                if picks
                else "empty"
            )
            log_event(
                f"📋 Draft Snapshot Beacon: {len(picks)} picks synced (Latest: {latest_desc}) [{source.upper()}]"
            )

            self.send_response(200)
            self.send_header("Content-Type", "image/gif")
            self.end_headers()
            self.wfile.write(GIF_1X1)
            return

        if self.path.startswith("/api/sync/pick"):
            parsed = urllib.parse.urlparse(self.path)
            params = urllib.parse.parse_qs(parsed.query)
            d_raw = params.get("d", ["{}"])[0]
            try:
                pick_data = json.loads(d_raw)
            except Exception:
                pick_data = {}

            if pick_data.get("type") == "DRAFT_SNAPSHOT" or "picks" in pick_data:
                source = pick_data.get("source", "espn")
                picks = pick_data.get("picks", [])
                with sync_lock:
                    if source == "espn":
                        last_espn_ping = time.time()
                    latest_snapshot = list(picks)
                    snap_event = {
                        "type": "DRAFT_SNAPSHOT",
                        "source": source,
                        "picks": latest_snapshot,
                        "timestamp": int(time.time() * 1000),
                    }
                    broadcast_sse(snap_event)
                latest_desc = (
                    f"#{picks[-1].get('overall', '?')} {picks[-1].get('name', '?')}"
                    if picks
                    else "empty"
                )
                log_event(
                    f"📋 Draft Snapshot Beacon: {len(picks)} picks synced (Latest: {latest_desc}) [{source.upper()}]"
                )
                self.send_response(200)
                self.send_header("Content-Type", "image/gif")
                self.end_headers()
                self.wfile.write(GIF_1X1)
                return

            source = pick_data.get("source", "espn")
            is_new = False
            with sync_lock:
                if source == "espn":
                    last_espn_ping = time.time()
                pick_event = {
                    "type": "PICK_MADE",
                    "source": source,
                    "name": pick_data.get("name", ""),
                    "overall": pick_data.get("overall"),
                    "pos": pick_data.get("pos", ""),
                    "team": pick_data.get("team", ""),
                    "by": pick_data.get("by", ""),
                    "timestamp": int(time.time() * 1000),
                }
                pick_key = f"{pick_event.get('overall')}_{pick_event.get('name')}"
                if pick_key not in server_seen_picks:
                    server_seen_picks.add(pick_key)
                    is_new = True
                    sync_events.append(pick_event)
                    if len(sync_events) > 100:
                        sync_events.pop(0)
                    if source == "espn":
                        broadcast_sse(pick_event)

            if is_new:
                pick_num = f"#{pick_event.get('overall')}" if pick_event.get("overall") else "Pick"
                details = []
                if pick_event.get("pos"):
                    details.append(pick_event["pos"])
                if pick_event.get("team"):
                    details.append(pick_event["team"])
                detail_str = f" ({' - '.join(details)})" if details else ""
                by_str = f" · {pick_event['by']}" if pick_event.get("by") else ""
                source_tag = f" [{source.upper()}]" if source and source != "manual" else ""
                log_event(
                    f"🏈 Pick {pick_num}: {pick_event.get('name')}{detail_str}{by_str}{source_tag}"
                )

            self.send_response(200)
            self.send_header("Content-Type", "image/gif")
            self.end_headers()
            self.wfile.write(GIF_1X1)
            return

        if self.path.startswith("/api/sync/status") or self.path.startswith("/api/sync/poll"):
            since = 0
            if "since=" in self.path:
                try:
                    since = int(self.path.split("since=")[1].split("&")[0])
                except Exception:
                    since = 0

            with sync_lock:
                is_connected = (time.time() - last_espn_ping) < 25 if last_espn_ping > 0 else False
                new_picks = [e for e in sync_events if e.get("timestamp", 0) > since]
                status_payload = {
                    "espnConnected": is_connected,
                    "lastSeen": int(last_espn_ping * 1000) if last_espn_ping > 0 else None,
                    "picks": new_picks,
                    "snapshot": latest_snapshot,
                    "leagueInfo": latest_league_info,
                    "lastReset": last_reset_timestamp,
                    "serverTime": int(time.time() * 1000),
                }

            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps(status_payload).encode("utf-8"))
            return

        # Server-Sent Events (SSE) Stream
        if self.path.startswith("/api/sync/events"):
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Connection", "keep-alive")
            self.end_headers()

            with sync_lock:
                sse_clients.append(self.wfile)
                is_connected = (time.time() - last_espn_ping) < 25 if last_espn_ping > 0 else False
                init_msg = json.dumps(
                    {
                        "type": "SYNC_STATUS",
                        "espnConnected": is_connected,
                        "lastSeen": int(last_espn_ping * 1000) if last_espn_ping > 0 else None,
                    }
                )

            try:
                self.wfile.write(f"data: {init_msg}\n\n".encode())
                self.wfile.flush()
                while True:
                    time.sleep(15)
                    self.wfile.write(b": keepalive\n\n")
                    self.wfile.flush()
            except Exception:
                with sync_lock:
                    if self.wfile in sse_clients:
                        sse_clients.remove(self.wfile)
            return

        if self.path.startswith("/api/manager/"):
            self.handle_manager_get()
            return

        if urllib.parse.urlparse(self.path).path == "/api/data/refresh":
            self.handle_data_refresh()
            return

        # Serve regular static files
        super().do_GET()

    def handle_data_refresh(self):
        global current_data_refresh_op
        if not self.is_same_origin_loopback():
            self.send_error(403, "Forbidden: data refresh requires same-origin loopback access")
            return
        if self.command != "POST":
            self.send_response(405)
            self.send_header("Allow", "POST")
            self.end_headers()
            return

        with data_refresh_lock:
            op = current_data_refresh_op
            is_owner = False
            if op is None:
                op = DataRefreshOperation()
                current_data_refresh_op = op
                is_owner = True

        if is_owner:
            status = 500
            payload = {
                "ok": False,
                "message": "Unexpected error during data refresh",
                "rankings": {"ok": False},
                "nfl": None,
            }
            updater_succeeded = False
            try:
                safe_print("\n🔄 On-demand data refresh triggered from application UI...")
                update_script = os.path.join(DIRECTORY, "scripts", "update_rankings.py")
                cmd = [sys.executable, update_script]
                res = subprocess.run(
                    cmd,
                    capture_output=True,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                )
                if res.returncode == 0:
                    updater_succeeded = True
                    safe_print("✅ On-demand rankings updater completed successfully!\n")
                    log_event("✅ On-demand rankings updater completed successfully")
                    # Invalidate the manager dataset exactly once only after child success before publishing shared result
                    import scripts.in_season_manager as mgr

                    mgr.invalidate_player_dataset()

                    try:
                        nfl_res = mgr.refresh_nfl_data(season=2026)
                        if isinstance(nfl_res, dict) and nfl_res.get("ok"):
                            empty_weeks = nfl_res.get("empty_weeks") or []
                            if empty_weeks:
                                empty_str = ", ".join(str(w) for w in empty_weeks)
                                message = (
                                    f"Player consensus rankings, depth charts, injury reports, and NFL game logs "
                                    f"updated successfully! (Week {empty_str} stats awaiting publication)"
                                )
                            else:
                                message = (
                                    "Player consensus rankings, depth charts, injury reports, and NFL game logs "
                                    "updated successfully!"
                                )
                            safe_print(f"✅ On-demand data refresh completed: {message}\n")
                            log_event("✅ On-demand data refresh completed successfully")
                            payload = {
                                "ok": True,
                                "message": message,
                                "rankings": {"ok": True},
                                "nfl": nfl_res,
                            }
                            status = 200
                        else:
                            details = []
                            if isinstance(nfl_res, dict):
                                if nfl_res.get("failed_weeks"):
                                    details.append(f"failed weeks: {nfl_res['failed_weeks']}")
                                if nfl_res.get("error"):
                                    details.append(str(nfl_res["error"]))
                            detail_str = f" ({'; '.join(details)})" if details else ""
                            message = (
                                f"Rankings updated successfully, but NFL game logs are incomplete or cached{detail_str}. "
                                "Please retry."
                            )
                            safe_print(f"⚠️  Data refresh partial: {message}\n")
                            log_event("⚠️ On-demand data refresh partial NFL sync")
                            payload = {
                                "ok": False,
                                "message": message,
                                "rankings": {"ok": True},
                                "nfl": nfl_res if isinstance(nfl_res, dict) else None,
                            }
                            status = 502
                    except Exception as nfl_e:
                        safe_print(f"⚠️  Data refresh NFL exception ({nfl_e})\n")
                        log_event(f"⚠️ Data refresh NFL exception: {nfl_e}")
                        payload = {
                            "ok": False,
                            "message": f"Rankings updated successfully, but NFL data refresh encountered an error ({nfl_e}). Please retry.",
                            "rankings": {"ok": True},
                            "nfl": None,
                        }
                        status = 502
                else:
                    err_msg = (
                        res.stderr or res.stdout or f"Updater exited with code {res.returncode}"
                    )
                    safe_print(f"⚠️  Data refresh failed ({err_msg})\n")
                    payload = {
                        "ok": False,
                        "message": f"Updater failed: {err_msg[:200]}",
                        "rankings": {"ok": False},
                        "nfl": None,
                    }
                    status = 500
            except Exception as e:
                safe_print(f"⚠️  Data refresh exception ({e})\n")
                if updater_succeeded:
                    payload = {
                        "ok": False,
                        "message": f"Rankings updated successfully, but data refresh encountered an error ({e}). Please retry.",
                        "rankings": {"ok": True},
                        "nfl": None,
                    }
                    status = 500
                else:
                    payload = {
                        "ok": False,
                        "message": str(e),
                        "rankings": {"ok": False},
                        "nfl": None,
                    }
                    status = 500
            finally:
                body = json.dumps(payload).encode("utf-8")
                op.status = status
                op.body = body
                with data_refresh_lock:
                    op.event.set()
                    if current_data_refresh_op is op:
                        current_data_refresh_op = None
        else:
            op.event.wait()

        self.send_response(op.status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(op.body)))
        self.end_headers()
        self.wfile.write(op.body)

    def send_json(self, data, status=200):
        sanitized = redact_credentials(data)
        body = json.dumps(sanitized).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def send_manager_error(self, status: int, error: str, req_id: str | None = None, **extra):
        payload = {
            "ok": False,
            "status": status,
            "error": error,
        }
        if req_id:
            payload["request_id"] = req_id
        payload.update(extra)
        self.send_json(payload, status=status)

    def handle_manager_get(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        params = urllib.parse.parse_qs(parsed.query)
        req_id = generate_request_id("mgr")

        # Status is public but omits private filesystem path.
        # All other private manager reads require same-origin loopback access.
        if path != "/api/manager/status" and not self.is_same_origin_loopback():
            log_event(f"[{req_id}] ⚠️ 403 Forbidden: GET {path}")
            self.send_manager_error(
                403,
                "Forbidden: private manager access requires same-origin loopback access",
                req_id,
            )
            return

        try:
            import scripts.in_season_manager as mgr

            if path == "/api/manager/status":
                leagues_count = mgr.get_leagues_count(db_path=mgr.DB_PATH)
                self.send_json(
                    {
                        "ok": True,
                        "status": "online",
                        "manager_api_version": MANAGER_API_VERSION,
                        "leagues_count": leagues_count,
                    }
                )
                return
            if path == "/api/manager/leagues":
                leagues = mgr.get_leagues()
                self.send_json({"ok": True, "leagues": leagues})
                return

            if path == "/api/manager/roster":
                league_id = params.get("league_id", [""])[0]
                team_id = params.get("team_id", [None])[0]
                data = mgr.get_team_view_data(league_id, team_id)
                self.send_json({"ok": True, "data": data})
                return

            if path == "/api/manager/history":
                league_id = params.get("league_id", [""])[0]
                team_id = params.get("team_id", [""])[0]
                limit = int(params.get("limit", ["14"])[0])
                history = mgr.get_roster_history(league_id, team_id, limit=limit)
                self.send_json({"ok": True, "history": history})
                return

            if path == "/api/manager/news":
                impact = params.get("impact", [None])[0]
                league_id = params.get("league_id", [None])[0]
                limit_raw = params.get("limit", ["50"])[0]
                try:
                    limit = max(1, min(int(limit_raw), 200))
                except (ValueError, TypeError):
                    limit = 50
                offset_raw = params.get("offset", ["0"])[0]
                try:
                    offset = max(0, int(offset_raw))
                except (ValueError, TypeError):
                    offset = 0

                raw_players = (
                    params.get("player", [])
                    or params.get("players", [])
                    or params.get("player_names", [])
                )
                players = []
                for p in raw_players:
                    if "," in p:
                        players.extend([item.strip() for item in p.split(",") if item.strip()])
                    elif p.strip():
                        players.append(p.strip())

                feed_data = mgr.get_news_feed(
                    impact=impact,
                    league_id=league_id,
                    player_names=players if players else None,
                    limit=limit,
                    offset=offset,
                )
                news_list = feed_data.get("news", []) if isinstance(feed_data, dict) else []
                meta = feed_data.get("meta", {}) if isinstance(feed_data, dict) else {}
                self.send_json({"ok": True, "news": news_list, "meta": meta})
                return

            if path == "/api/manager/waivers":
                limit = int(params.get("limit", ["50"])[0])
                league_id = params.get("league_id", [None])[0]
                format_key = params.get("format", ["dyn_sf"])[0] or "dyn_sf"
                pos_filter = params.get("pos", [None])[0]
                needs_only_str = params.get("needs_only", ["false"])[0].lower()
                needs_only = needs_only_str in ("true", "1", "yes")
                search = params.get("search", [None])[0]
                watchlist_only_str = params.get("watchlist_only", ["false"])[0].lower()
                watchlist_only = watchlist_only_str in ("true", "1", "yes")

                matrix = mgr.get_waiver_matrix(
                    limit=limit,
                    league_id=league_id,
                    format_key=format_key,
                    pos_filter=pos_filter,
                    needs_only=needs_only,
                    search=search,
                    watchlist_only=watchlist_only,
                )
                self.send_json({"ok": True, "waivers": matrix})
                return

            if path == "/api/manager/watchlist":
                watchlist = mgr.get_watchlist()
                self.send_json({"ok": True, "watchlist": watchlist})
                return

            if path == "/api/manager/power-rankings":
                league_id = params.get("league_id", [""])[0]
                date = params.get("date", [None])[0]
                rankings = mgr.get_league_power_rankings(league_id, snapshot_date=date)
                self.send_json({"ok": True, "rankings": rankings})
                return

            if path == "/api/manager/player/details":
                name = params.get("name", [""])[0] or params.get("player_name", [""])[0]
                details = mgr.get_player_details(name)
                self.send_json({"ok": True, "details": details})
                return

            log_event(f"[{req_id}] ⚠️ 404 Not Found: GET {path}")
            self.send_manager_error(404, f"Manager endpoint {path} not found", req_id)
        except Exception as e:
            safe_reason = classify_safe_error_reason(e)
            log_event(f"[{req_id}] ⚠️ 500 Error: GET {path} - {safe_reason}")
            self.send_manager_error(500, f"Internal server error: {safe_reason}", req_id)

    def handle_manager_post(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        req_id = generate_request_id("news" if path == "/api/manager/news/refresh" else "mgr")
        if not self.is_same_origin_loopback():
            log_event(f"[{req_id}] ⚠️ 403 Forbidden: POST {path}")
            self.send_manager_error(
                403,
                "Forbidden: local manager action requires same-origin loopback access",
                req_id,
            )
            return

        content_length = int(self.headers.get("Content-Length", 0))
        raw_body = self.rfile.read(content_length).decode("utf-8") if content_length > 0 else "{}"
        try:
            body = json.loads(raw_body)
        except Exception:
            body = {}

        try:
            import scripts.in_season_manager as mgr

            if path == "/api/manager/seed-demo":
                res = mgr.seed_demo_data()
                log_event("🌱 Seeded in-season demo leagues and rosters")
                self.send_json(res)
                return

            if path == "/api/manager/leagues/add":
                lid = body.get("id") or f"league_{int(time.time() * 1000)}"
                existing_leagues = mgr.get_leagues()
                existing = next((lg for lg in existing_leagues if lg.get("id") == lid), None)

                platform, name, season, settings, my_team = merge_league_registration(
                    existing=existing,
                    incoming_platform=body.get("platform"),
                    name=body.get("name"),
                    season=body.get("season"),
                    incoming_settings=body.get("settings"),
                    my_team_id=body.get("my_team_id"),
                    default_name="New League",
                )
                saved = mgr.save_league(
                    lid,
                    platform,
                    name,
                    season,
                    settings,
                    my_team,
                )

                if platform == "manual":
                    draft_state = body.get("draft_state") or body.get("state")
                    if draft_state and isinstance(draft_state, dict):
                        mgr.ingest_draft_board_rosters(lid, draft_state)

                self.send_json({"ok": True, "league": saved})
                return

            if path == "/api/manager/leagues/batch-add":
                incoming_leagues = body.get("leagues", [])
                if not isinstance(incoming_leagues, list):
                    self.send_json({"ok": False, "error": "leagues must be a list"}, status=400)
                    return
                existing_by_id = {league["id"]: league for league in mgr.get_leagues()}
                saved_leagues = []
                for item in incoming_leagues:
                    if not isinstance(item, dict):
                        continue
                    lid = item.get("id") or f"league_{int(time.time() * 1000)}"
                    existing = existing_by_id.get(lid)
                    incoming_settings = item.get("settings")
                    incoming_platform = item.get("platform") or (
                        incoming_settings.get("platform")
                        if isinstance(incoming_settings, dict)
                        else None
                    )
                    incoming_season = item.get("season") or (
                        incoming_settings.get("season")
                        if isinstance(incoming_settings, dict)
                        else None
                    )
                    resolved_platform = str(
                        incoming_platform
                        or (existing.get("platform") if existing else None)
                        or "manual"
                    ).lower()
                    if resolved_platform == "manual":
                        my_team = (
                            item.get("my_team_id")
                            or (
                                incoming_settings.get("platformUserId")
                                if isinstance(incoming_settings, dict)
                                else None
                            )
                            or (
                                incoming_settings.get("slot")
                                if isinstance(incoming_settings, dict)
                                else None
                            )
                        )
                    elif resolved_platform == "sleeper":
                        my_team = item.get("my_team_id")
                    else:
                        my_team = item.get("my_team_id") or (
                            incoming_settings.get("platformUserId")
                            if isinstance(incoming_settings, dict)
                            else None
                        )

                    platform, name, season, settings, team = merge_league_registration(
                        existing=existing,
                        incoming_platform=incoming_platform,
                        name=item.get("name"),
                        season=incoming_season,
                        incoming_settings=incoming_settings,
                        my_team_id=my_team,
                        default_name="Imported League",
                    )
                    final_team = team or ("1" if platform == "manual" else None)
                    saved = mgr.save_league(
                        lid,
                        platform,
                        name,
                        season,
                        settings,
                        final_team,
                    )
                    existing_by_id[lid] = {
                        **(existing or {}),
                        **saved,
                        "id": lid,
                        "platform": platform,
                        "name": name,
                        "season": season,
                        "settings": settings,
                        "my_team_id": final_team,
                    }

                    if platform == "manual":
                        draft_state = item.get("draft_state") or item.get("state")
                        if draft_state and isinstance(draft_state, dict):
                            mgr.ingest_draft_board_rosters(lid, draft_state)
                    saved_leagues.append(saved)
                log_event(f"📥 Batch-registered {len(saved_leagues)} leagues in In-Season Manager")
                self.send_json({"ok": True, "count": len(saved_leagues), "leagues": saved_leagues})
                return

            if path == "/api/manager/leagues/delete":
                lid = body.get("id") or body.get("league_id")
                if not lid:
                    self.send_json({"ok": False, "error": "Missing league id"}, status=400)
                    return
                ok = mgr.delete_league(lid)
                self.send_json({"ok": ok, "deleted": lid})
                return

            if path == "/api/manager/sync":
                action = body.get("action", "sync")
                if action == "discover" or body.get("discover"):
                    username = body.get("username", "")
                    season = body.get("season")
                    leagues = mgr.discover_sleeper_leagues(username, season=season)
                    self.send_json({"ok": True, "leagues": leagues})
                    return

                if action == "sync_all" or body.get("sync_all"):
                    all_leagues = mgr.get_leagues()
                    req_ids = body.get("league_ids")
                    if isinstance(req_ids, list) and len(req_ids) > 0:
                        id_set = {str(x) for x in req_ids}
                        target_leagues = [
                            lg for lg in all_leagues if str(lg.get("id", "")) in id_set
                        ]
                    else:
                        target_leagues = all_leagues
                    raw_manual_drafts = body.get("manual_drafts")
                    manual_drafts = raw_manual_drafts if isinstance(raw_manual_drafts, dict) else {}
                    statuses = mgr.sync_portfolio_leagues(
                        target_leagues, manual_drafts=manual_drafts
                    )
                    synced_cnt = sum(1 for st in statuses if st.get("ok"))
                    failed_cnt = len(statuses) - synced_cnt
                    self.send_json(
                        {
                            "ok": failed_cnt == 0,
                            "total": len(statuses),
                            "synced": synced_cnt,
                            "failed": failed_cnt,
                            "league_statuses": statuses,
                        }
                    )
                    return

                if action == "sync_all" or body.get("sync_all"):
                    all_leagues = mgr.get_leagues()
                    req_ids = body.get("league_ids")
                    if isinstance(req_ids, list) and len(req_ids) > 0:
                        id_set = {str(x) for x in req_ids}
                        target_leagues = [
                            lg for lg in all_leagues if str(lg.get("id", "")) in id_set
                        ]
                    else:
                        target_leagues = all_leagues
                    raw_manual_drafts = body.get("manual_drafts")
                    manual_drafts = raw_manual_drafts if isinstance(raw_manual_drafts, dict) else {}
                    statuses = mgr.sync_portfolio_leagues(
                        target_leagues, manual_drafts=manual_drafts
                    )
                    synced_cnt = sum(1 for st in statuses if st.get("ok"))
                    failed_cnt = len(statuses) - synced_cnt
                    self.send_json(
                        {
                            "ok": failed_cnt == 0,
                            "total": len(statuses),
                            "synced": synced_cnt,
                            "failed": failed_cnt,
                            "league_statuses": statuses,
                        }
                    )
                    return

                target_league_id = body.get("league_id")
                remote_id = str(body.get("remote_league_id") or "")
                platform = body.get("platform")

                existing = None
                # If league_id is provided, resolve from stored settings in SQLite
                if target_league_id:
                    existing_leagues = mgr.get_leagues()
                    existing = next(
                        (lg for lg in existing_leagues if lg.get("id") == target_league_id), None
                    )
                    if existing:
                        if not platform:
                            platform = existing.get("platform")
                        settings = existing.get("settings") or {}
                        if not remote_id:
                            remote_id = str(
                                settings.get("platformLeagueId")
                                or settings.get("remote_league_id")
                                or ""
                            )
                        if (platform or "sleeper").lower() == "sleeper":
                            resolved_user = mgr.resolve_sleeper_username(
                                settings,
                                my_team_id=existing.get("my_team_id"),
                                explicit_username=body.get("username"),
                            )
                            if resolved_user:
                                body["username"] = resolved_user
                            else:
                                body.pop("username", None)

                # Handle demo leagues gracefully
                if target_league_id and str(target_league_id).startswith("league_demo_"):
                    mgr.seed_demo_data()
                    self.send_json(
                        {
                            "ok": True,
                            "league_id": target_league_id,
                            "name": (
                                existing.get("name", "Demo League") if existing else "Demo League"
                            ),
                            "teams_synced": 12,
                        }
                    )
                    return

                # Handle manual or draft board state sync
                if platform == "manual":
                    existing_platform = (
                        str(existing.get("platform") or "").lower() if existing else ""
                    )
                    if existing is not None and existing_platform in ("sleeper", "espn"):
                        self.send_json(
                            {
                                "ok": False,
                                "error": (
                                    f"League '{existing.get('name') or target_league_id}' is "
                                    f"connected to {existing_platform.upper()}; sync from its "
                                    "live platform instead of overwriting from the draft board."
                                ),
                            },
                            status=400,
                        )
                        return
                    draft_state = body.get("draft_state")
                    if draft_state and isinstance(draft_state, dict):
                        res = mgr.ingest_draft_board_rosters(
                            target_league_id or "league_manual", draft_state
                        )
                        self.send_json(res)
                        return
                    self.send_json(
                        {
                            "ok": True,
                            "league_id": target_league_id,
                            "name": existing.get("name", "Manual League")
                            if existing
                            else "Manual League",
                            "message": "Manual league roster up to date",
                        }
                    )
                    return

                if not platform:
                    platform = "sleeper"

                if not remote_id and target_league_id:
                    remote_id = target_league_id

                if platform == "sleeper":
                    clean_id = mgr.extract_sleeper_league_id(remote_id)
                    if not clean_id or not clean_id.isdigit():
                        self.send_json(
                            {
                                "ok": False,
                                "error": (
                                    "No valid numeric Sleeper League ID found. "
                                    "Please check your Sleeper League ID in League Setup."
                                ),
                            },
                            status=400,
                        )
                        return
                    my_user = str(body["username"]) if body.get("username") else None
                    res = mgr.sync_sleeper_league(
                        clean_id,
                        my_username=my_user,
                        target_league_id=target_league_id,
                    )
                    self.send_json(res)
                    return

                if platform == "espn":
                    clean_id = mgr.extract_espn_league_id(remote_id)
                    if not clean_id or not clean_id.isdigit():
                        self.send_json(
                            {
                                "ok": False,
                                "error": (
                                    "No valid numeric ESPN League ID found. "
                                    "Please check your ESPN League ID in League Setup."
                                ),
                            },
                            status=400,
                        )
                        return

                    # Resolve cookies from body or stored settings
                    swid = body.get("espn_swid") or body.get("swid")
                    espn_s2 = body.get("espn_s2")
                    if existing:
                        settings = existing.get("settings") or {}
                        if not swid:
                            swid = settings.get("espnSwid") or settings.get("swid")
                        if not espn_s2:
                            espn_s2 = settings.get("espnS2")

                    season = body.get("season")
                    if not season and existing:
                        season = existing.get("season")

                    my_team = body.get("team_id") or body.get("my_team_id")
                    if not my_team and existing and existing.get("my_team_source") == "user":
                        my_team = existing.get("my_team_id")

                    res = mgr.sync_espn_league(
                        clean_id,
                        season=season,
                        swid=swid,
                        espn_s2=espn_s2,
                        my_team_id=my_team,
                        target_league_id=target_league_id,
                    )
                    self.send_json(res)
                    return

                self.send_json(
                    {"ok": False, "error": f"Unsupported platform '{platform}'"}, status=400
                )
                return

            if path == "/api/manager/watchlist/toggle":
                player_name = body.get("player_name", "")
                note = body.get("note", "")
                if not player_name:
                    self.send_json({"ok": False, "error": "Missing player_name"}, status=400)
                    return
                res = mgr.toggle_watchlist_item(player_name, note=note)
                self.send_json(res)
                return

            if path == "/api/manager/watchlist/note":
                player_name = body.get("player_name", "")
                note = body.get("note", "")
                if not player_name:
                    self.send_json({"ok": False, "error": "Missing player_name"}, status=400)
                    return
                res = mgr.save_watchlist_note(player_name, note=note)
                self.send_json(res)
                return

            if path == "/api/manager/news/refresh":
                start_time = time.time()
                sync_rosters = bool(body.get("sync_rosters", False))
                explicit_force = bool(body.get("force", False))
                feed_force = explicit_force or sync_rosters
                league_statuses = []

                if not news_refresh_lock.acquire(blocking=False):
                    log_event(
                        f"[{req_id}] ⚠️ 429 Too Many Requests: POST {path} (already in progress)"
                    )
                    self.send_manager_error(
                        429,
                        "A news refresh is already in progress. Please wait.",
                        req_id,
                    )
                    return

                try:
                    global last_news_refresh_time
                    now = time.time()
                    if (
                        not explicit_force
                        and (now - last_news_refresh_time) < NEWS_REFRESH_MIN_INTERVAL
                    ):
                        log_event(
                            f"[{req_id}] ⚠️ 429 Too Many Requests: POST {path} (throttled interval)"
                        )
                        self.send_manager_error(
                            429,
                            "News refresh was performed recently. Please wait before refreshing again.",
                            req_id,
                        )
                        return

                    manual_drafts = body.get("manual_drafts") or []
                    if not isinstance(manual_drafts, list):
                        log_event(
                            f"[{req_id}] ⚠️ 400 Bad Request: POST {path} (manual_drafts not list)"
                        )
                        self.send_manager_error(400, "manual_drafts must be a list", req_id)
                        return

                    trigger_mode = "manual" if (sync_rosters or explicit_force) else "auto"
                    eligible_leagues = []
                    if sync_rosters:
                        all_leagues = mgr.get_leagues()
                        current_season = str(mgr.get_current_season())
                        for lg in all_leagues:
                            lg_season = str(lg.get("season") or "").strip()
                            if lg_season and lg_season != current_season:
                                continue
                            eligible_leagues.append(lg)

                    log_event(
                        f"[{req_id}] 📰 News refresh started "
                        f"(trigger={trigger_mode}, eligible_leagues={len(eligible_leagues)}, "
                        f"sync_rosters={sync_rosters}, force={feed_force})"
                    )

                    manual_by_id = {
                        str(entry["league_id"]): entry["draft_state"]
                        for entry in manual_drafts
                        if isinstance(entry, dict)
                        and entry.get("league_id")
                        and isinstance(entry.get("draft_state"), dict)
                    }
                    if sync_rosters:
                        league_statuses = mgr.sync_portfolio_leagues(
                            eligible_leagues, manual_drafts=manual_by_id
                        )

                        for idx, status_entry in enumerate(league_statuses):
                            lg = eligible_leagues[idx] if idx < len(eligible_leagues) else {}
                            lid = str(status_entry.get("league_id") or lg.get("id") or "unknown")
                            plat = str(
                                status_entry.get("platform") or lg.get("platform") or "unknown"
                            )

                            is_ok = bool(status_entry.get("ok", False))
                            if is_ok:
                                teams_cnt = status_entry.get("teams_synced", 0)
                                log_event(
                                    f"[{req_id}] League '{lid}' ({plat}) sync ok: teams_synced={teams_cnt}"
                                )
                            else:
                                safe_err = classify_safe_error_reason(status_entry.get("error"))
                                log_event(
                                    f"[{req_id}] League '{lid}' ({plat}) sync failed: {safe_err}"
                                )
                    refresh_result = mgr.refresh_player_news(force=feed_force)
                    prov_statuses = (
                        refresh_result.get("provider_status", {})
                        if isinstance(refresh_result, dict)
                        else {}
                    )
                    for prov_id, p_info in prov_statuses.items():
                        if isinstance(p_info, dict):
                            p_st = p_info.get("status", "unknown")
                            p_err = p_info.get("last_error")
                            p_succ = p_info.get("last_success")
                            if p_st == "ok":
                                log_event(
                                    f"[{req_id}] Feed '{prov_id}' outcome: status=ok, last_success={p_succ}"
                                )
                            else:
                                safe_p_err = (
                                    classify_safe_error_reason(p_err) if p_err else "unknown"
                                )
                                log_event(
                                    f"[{req_id}] Feed '{prov_id}' outcome: status={p_st}, "
                                    f"reason={safe_p_err}, last_success={p_succ}"
                                )
                    duration = time.time() - start_time
                    feed_status = (
                        refresh_result.get("status", "unknown")
                        if isinstance(refresh_result, dict)
                        else "unknown"
                    )
                    items_ingested = (
                        refresh_result.get("items_ingested", 0)
                        if isinstance(refresh_result, dict)
                        else 0
                    )
                    unique_players = (
                        refresh_result.get("unique_players", 0)
                        if isinstance(refresh_result, dict)
                        else 0
                    )
                    last_news_refresh_time = time.time()

                    log_event(
                        f"[{req_id}] 📰 News refresh completed in {duration:.2f}s "
                        f"(status={feed_status}, items_ingested={items_ingested}, "
                        f"unique_players={unique_players}, leagues_synced={len(league_statuses)})"
                    )
                    self.send_json(
                        {
                            "ok": True,
                            "refresh": refresh_result,
                            "league_statuses": league_statuses,
                            "request_id": req_id,
                        }
                    )
                except Exception as e:
                    duration = time.time() - start_time
                    safe_exc = classify_safe_error_reason(e)
                    log_event(
                        f"[{req_id}] ⚠️ 500 Error: POST {path} failed after {duration:.2f}s: {safe_exc}"
                    )
                    self.send_manager_error(
                        500,
                        f"News refresh failed: {safe_exc}",
                        req_id,
                        league_statuses=league_statuses,
                    )
                finally:
                    news_refresh_lock.release()
                return

            if path == "/api/manager/leagues/team":
                league_id = body.get("league_id")
                team_id = body.get("team_id")
                if not league_id or team_id is None:
                    self.send_json(
                        {"ok": False, "error": "Missing league_id or team_id"}, status=400
                    )
                    return
                try:
                    updated_league = mgr.set_my_team(str(league_id), str(team_id))
                    self.send_json({"ok": True, "league": updated_league})
                except ValueError as ve:
                    self.send_json({"ok": False, "error": str(ve)}, status=400)
                except Exception as e:
                    self.send_json({"ok": False, "error": str(e)}, status=500)
                return

            if path == "/api/manager/news/summary":
                if not isinstance(body, dict):
                    self.send_json(
                        {"ok": False, "error": "Request body must be a JSON object"}, status=400
                    )
                    return

                name = str(body.get("name") or body.get("player_name") or "").strip()
                if not is_safe_player_name(name):
                    self.send_json(
                        {
                            "ok": False,
                            "error": "Invalid or missing player name. Must be non-empty and safe string.",
                        },
                        status=400,
                    )
                    return

                model = body.get("model")
                if model is None or model == "":
                    model = DEFAULT_AI_MODEL
                else:
                    model = str(model).strip().lower()
                    if model not in ALLOWED_AI_MODELS:
                        self.send_json(
                            {
                                "ok": False,
                                "error": f"Invalid model '{model}'. Allowed models: {sorted(list(ALLOWED_AI_MODELS))}",
                            },
                            status=400,
                        )
                        return

                try:
                    summary = mgr.get_player_news_summary(name, model=model)
                    self.send_json({"ok": True, "summary": summary})
                except Exception as e:
                    self.send_json({"ok": False, "error": str(e)}, status=500)
                return

            if path in ("/api/manager/news/summaries/clear", "/api/manager/news/clear"):
                try:
                    cleared_count = mgr.clear_player_news_summaries()
                    log_event(f"🧹 Cleared {cleared_count} player news summaries")
                    self.send_json({"ok": True, "cleared": cleared_count})
                except Exception as e:
                    self.send_json({"ok": False, "error": str(e)}, status=500)
                return

            if path == "/api/manager/player/details":
                name = body.get("name") or body.get("player_name") or ""
                details = mgr.get_player_details(name)
                self.send_json({"ok": True, "details": details})
                return

            log_event(f"[{req_id}] ⚠️ 404 Not Found: POST {path}")
            self.send_manager_error(404, f"Manager endpoint {path} not found", req_id)
        except Exception as e:
            safe_exc = classify_safe_error_reason(e)
            log_event(f"[{req_id}] ⚠️ 500 Error: POST {path} - {safe_exc}")
            self.send_manager_error(500, f"Internal server error: {safe_exc}", req_id)


DIRECTORY = os.path.dirname(os.path.abspath(__file__))
if DIRECTORY:
    os.chdir(DIRECTORY)


def get_player_data_age():
    """Returns the age of player data in days (float) and the generated date string."""
    json_path = (
        os.path.join("data", "players-data.json")
        if os.path.exists(os.path.join("data", "players-data.json"))
        else "players-data.json"
    )
    js_path = (
        os.path.join("data", "players-data.js")
        if os.path.exists(os.path.join("data", "players-data.js"))
        else "players-data.js"
    )

    gen_date_str = None
    age_days = None

    # 1. Try reading the generated field from players-data.json
    if os.path.exists(json_path):
        try:
            with open(json_path, encoding="utf-8") as f:
                data = json.load(f)
                gen_date_str = data.get("generated")
                if gen_date_str:
                    gen_d = datetime.date.fromisoformat(gen_date_str)
                    age_days = (datetime.date.today() - gen_d).days
        except Exception:
            pass

    # 2. If no generated date found in JSON, check file modification time
    if age_days is None:
        target_file = (
            json_path
            if os.path.exists(json_path)
            else (js_path if os.path.exists(js_path) else None)
        )
        if target_file:
            mtime = os.path.getmtime(target_file)
            age_days = (time.time() - mtime) / 86400.0
            gen_date_str = datetime.date.fromtimestamp(mtime).isoformat()
        else:
            return float("inf"), None

    return age_days, gen_date_str


def ensure_player_data_fresh(max_days=2, force=False, skip=False, db_path=None):
    """Age-check rankings and refresh NFL schedules/logs before serving requests."""
    if skip:
        safe_print("⏭️  Skipping player data update check (--skip-update).\n")
        return None

    age_days, gen_date = get_player_data_age()

    if force or age_days is None or age_days > max_days or age_days == float("inf"):
        reason = (
            "forced"
            if force
            else (
                "missing"
                if age_days == float("inf")
                else f"{age_days:.1f} days old (> {max_days} days)"
            )
        )
        safe_print(f"🔄 Player rankings data is {reason}. Running consensus update pipeline...")

        try:
            update_script = os.path.join(DIRECTORY, "scripts", "update_rankings.py")
            cmd = [sys.executable, update_script]
            res = subprocess.run(cmd)
            if res.returncode == 0:
                safe_print("✅ Player rankings successfully updated!\n")
            else:
                safe_print(
                    f"⚠️  Rankings updater exited with code {res.returncode}. Continuing with existing data.\n"
                )
        except Exception as e:
            safe_print(f"⚠️  Could not update player data ({e}). Continuing with existing data.\n")
    else:
        day_label = (
            "today"
            if age_days == 0
            else f"{int(age_days)} day{'s' if int(age_days) > 1 else ''} old"
        )
        safe_print(f"📊 Player data is up to date (generated: {gen_date}, {day_label}).\n")

    # NFL publication cadence is independent of the rankings generation date.
    # Launch NFL startup refresh in a daemon worker, joining at most 2 seconds before serving.
    safe_print("🔄 Refreshing NFL schedules and player game logs...")

    def _nfl_worker():
        try:
            import scripts.in_season_manager as mgr

            if db_path is None:
                result = mgr.refresh_nfl_data(season=2026, startup=True)
            else:
                result = mgr.refresh_nfl_data(season=2026, db_path=db_path, startup=True)
            if isinstance(result, dict) and result.get("ok"):
                logs_synced = result.get("logs_synced", 0)
                msg = f"✅ NFL data refreshed ({logs_synced} game logs)."
                if result.get("empty_weeks"):
                    msg += f" Week(s) {result['empty_weeks']} stats awaiting publication."
                safe_print(f"{msg}\n")
                log_event(msg)
            else:
                details = ""
                if isinstance(result, dict):
                    details = (
                        result.get("error") or f"failed weeks: {result.get('failed_weeks', [])}"
                    )
                msg = f"⚠️  NFL refresh incomplete ({details}). Continuing with available cached data. Retry with League Setup → Refresh Data Now."
                safe_print(f"{msg}\n")
                log_event(msg)
        except Exception as e:
            msg = f"⚠️  Could not refresh NFL data ({e}). Continuing with available cached data. Retry with League Setup → Refresh Data Now."
            safe_print(f"{msg}\n")
            log_event(msg)

    worker = threading.Thread(target=_nfl_worker, daemon=True, name="nfl-startup-refresh")
    worker.start()
    worker.join(timeout=2.0)

    if worker.is_alive():
        safe_print("⏳ NFL data update is continuing in the background...\n")
        log_event("⏳ NFL data update is continuing in the background")

    return worker


def broadcast_sse(event_data):
    msg = f"data: {json.dumps(event_data)}\n\n".encode()
    dead_clients = []
    for client in sse_clients:
        try:
            client.write(msg)
            client.flush()
        except Exception:
            dead_clients.append(client)
    for d in dead_clients:
        if d in sse_clients:
            sse_clients.remove(d)


class ThreadedHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def handle_error(self, request, client_address):
        # Suppress normal client socket teardown noise (e.g. browser page reloads, cancelled image beacons, closed tabs)
        exc_type, exc_val, _ = sys.exc_info()
        if exc_type in (
            ConnectionResetError,
            ConnectionAbortedError,
            BrokenPipeError,
        ) or (
            isinstance(exc_val, (ConnectionError, socket.error))
            and getattr(exc_val, "winerror", None) in (10053, 10054)
        ):
            return
        super().handle_error(request, client_address)


def main():
    parser = argparse.ArgumentParser(
        description="D.R.A.G.O. Fantasy Assistant — Local Server & Live Sync Relay"
    )
    parser.add_argument(
        "port_pos",
        nargs="?",
        type=int,
        default=None,
        help="Port to listen on (default: 8517)",
    )
    parser.add_argument(
        "-p", "--port", type=int, default=PORT, help="Port to listen on (default: 8517)"
    )
    parser.add_argument(
        "-n",
        "--no-browser",
        "--headless",
        action="store_true",
        help="Do not automatically open web browser on startup",
    )
    parser.add_argument(
        "-u",
        "--update",
        action="store_true",
        help="Force update player rankings on startup (NFL schedules/logs refresh on every start)",
    )
    parser.add_argument(
        "--skip-update",
        "--no-update",
        action="store_true",
        help="Skip all automatic player rankings and NFL data updates on startup",
    )
    parser.add_argument(
        "--max-age",
        type=int,
        default=2,
        help="Maximum allowed age of player data in days before auto-updating (default: 2)",
    )

    args = parser.parse_args()
    port = args.port_pos if args.port_pos is not None else args.port
    open_browser = not args.no_browser

    # Bind socket BEFORE initializing persistent log or running data update.
    # If the port is already occupied, exit nonzero with an actionable error
    # without touching logs/last-run.log or interrupting the running server.
    try:
        server = ThreadedHTTPServer(("0.0.0.0", port), SyncRelayHandler)
    except OSError as e:
        is_port_in_use = (
            e.errno in (errno.EADDRINUSE, errno.EACCES)
            or getattr(e, "winerror", None) in (10048, 10013, 48, 98)
            or getattr(e, "errno", None) in (10048, 10013, 48, 98)
            or "address already in use" in str(e).lower()
            or "only one usage of each socket address" in str(e).lower()
            or "access permissions" in str(e).lower()
        )
        if is_port_in_use:
            sys.stderr.write(
                f"\n[ERROR] Port {port} is already in use by another process.\n"
                f"A D.R.A.G.O. server may already be running at http://127.0.0.1:{port}/\n"
                f"Please stop the existing process before starting a new server, or choose another port with --port.\n\n"
            )
            sys.exit(1)
        else:
            sys.stderr.write(f"\n[ERROR] Failed to bind to port {port}: {e}\n\n")
            sys.exit(1)

    # Port successfully bound: now initialize persistent event log
    init_logging(port=port, api_version=MANAGER_API_VERSION)

    # Age-check rankings and refresh NFL schedules/logs before opening the app.
    ensure_player_data_fresh(max_days=args.max_age, force=args.update, skip=args.skip_update)

    server_url = f"http://127.0.0.1:{port}/draft-board.html"
    relay_url = f"http://127.0.0.1:{port}/api/sync/"

    log_event("==================================================================")
    log_event(f"🏈 D.R.A.G.O. Server running at: {server_url}")
    log_event(f"⚡ Live Sync Relay active at: {relay_url}")
    log_event(f"📝 Event log persistent output saved to: {LAST_RUN_LOG}")
    log_event(f"🔧 Manager API Version: {MANAGER_API_VERSION}")
    if open_browser:
        log_event("🌐 Opening D.R.A.G.O. in your default web browser...")
    log_event("⌨️  Press Ctrl+C to stop the server.")
    log_event("==================================================================")

    if open_browser:

        def _launch():
            time.sleep(0.5)
            try:
                webbrowser.open(server_url)
            except Exception as e:
                log_event(f"⚠️ Could not auto-launch browser: {e}")

        threading.Thread(target=_launch, daemon=True).start()

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        log_event("\nStopping server.")
        server.server_close()


if __name__ == "__main__":
    main()
