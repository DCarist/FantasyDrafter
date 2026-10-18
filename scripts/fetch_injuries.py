#!/usr/bin/env python3
"""Fetch official NFL injury reports from ESPN and integrate into players-data.js / players-data.json.

Fetches aggregate NFL injury report and team rosters from ESPN, maps records to active players
and depth chart athletes with canonical status normalization, duration-aware metadata,
and robust provenance.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import json
import os
import sys
from datetime import datetime, timezone
from typing import Any

# Ensure UTF-8 console output on Windows
if sys.platform == "win32":
    try:
        reconfig_out = getattr(sys.stdout, "reconfigure", None)
        if callable(reconfig_out):
            reconfig_out(encoding="utf-8")
        reconfig_err = getattr(sys.stderr, "reconfigure", None)
        if callable(reconfig_err):
            reconfig_err(encoding="utf-8")
    except Exception:
        pass

SCRIPTS_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, SCRIPTS_DIR)

try:
    from espn_client import fetch_espn_json
    from fetch_depth_charts import ESPN_TEAM_MAP
    from injury_util import (
        STATUS_CODE_MAP,
        is_healthy_status,
        normalize_injury_status,
    )
    from names_util import norm_name
except ImportError:
    from scripts.espn_client import fetch_espn_json
    from scripts.fetch_depth_charts import ESPN_TEAM_MAP
    from scripts.injury_util import (
        STATUS_CODE_MAP,
        is_healthy_status,
        normalize_injury_status,
    )
    from scripts.names_util import norm_name

ESPN_INJURIES_URL = "https://site.api.espn.com/apis/site/v2/sports/football/nfl/injuries"
ESPN_ROSTER_URL_TEMPLATE = (
    "https://site.api.espn.com/apis/site/v2/sports/football/nfl/teams/{code}/roster"
)

TEAM_FIX: dict[str, str] = {
    "JAC": "JAX",
    "WSH": "WAS",
    "LA": "LAR",
    "OAK": "LV",
    "SD": "LAC",
    "ARZ": "ARI",
    "BLT": "BAL",
    "CLV": "CLE",
    "HST": "HOU",
    "GNB": "GB",
    "KAN": "KC",
    "NWE": "NE",
    "NOR": "NO",
    "SFO": "SF",
    "TAM": "TB",
    "LVR": "LV",
}


def norm_team(team: Any) -> str:
    """Normalize team abbreviation to uppercase 2-3 char code."""
    if not team or team == "NA":
        return ""
    t = str(team).upper().strip()
    return TEAM_FIX.get(t, t)


def fetch_espn_injuries(timeout: int = 15) -> dict[str, Any]:
    """Fetch aggregate NFL injury report from ESPN."""
    return fetch_espn_json(ESPN_INJURIES_URL, timeout=timeout)


def fetch_espn_roster(team_code: str, timeout: int = 15) -> dict[str, Any]:
    """Fetch individual team roster from ESPN."""
    url = ESPN_ROSTER_URL_TEMPLATE.format(code=team_code)
    return fetch_espn_json(url, timeout=timeout)


def fetch_all_rosters(
    relevant_teams: set[str] | None = None, verbose: bool = True
) -> dict[str, Any]:
    """Fetch rosters for relevant NFL teams with at most four concurrent workers."""
    teams_to_fetch = {
        abbr: code
        for abbr, code in ESPN_TEAM_MAP.items()
        if relevant_teams is None or abbr in relevant_teams
    }
    rosters: dict[str, Any] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as executor:
        futures = {
            executor.submit(fetch_espn_roster, code): abbr for abbr, code in teams_to_fetch.items()
        }
        for future in concurrent.futures.as_completed(futures):
            abbr = futures[future]
            try:
                res = future.result()
                rosters[abbr] = res
            except Exception as e:
                rosters[abbr] = None
                if verbose:
                    print(f"Warning: Failed to fetch roster for {abbr}: {e}")
    return rosters


def iter_depth_athletes(depth_charts: Any):
    """Yield (team_abbr, athlete_dict) for all depth chart entries."""
    if not isinstance(depth_charts, dict):
        return
    for team_abbr, tdata in depth_charts.items():
        if not isinstance(tdata, dict):
            continue
        for key, val in tdata.items():
            if key == "updated":
                continue
            if isinstance(val, list):
                for ath in val:
                    if isinstance(ath, dict):
                        yield team_abbr, ath
            elif isinstance(val, dict):
                for _role, role_list in val.items():
                    if isinstance(role_list, list):
                        for ath in role_list:
                            if isinstance(ath, dict):
                                yield team_abbr, ath


def reconcile_depth_chart_injuries(data: dict[str, Any]) -> None:
    """Propagate master player injury objects to linked depth chart entries."""
    players = data.get("players", [])
    depth_charts = data.get("depthCharts", {})
    if not isinstance(depth_charts, dict) or not isinstance(players, list):
        return

    name_team_lookup: dict[tuple[str, str], list[int]] = {}
    for i, p in enumerate(players):
        if not isinstance(p, dict):
            continue
        nn = norm_name(p.get("name", ""))
        team = norm_team(p.get("team", ""))
        if nn and team:
            name_team_lookup.setdefault((nn, team), []).append(i)

    for team_abbr, ath in iter_depth_athletes(depth_charts):
        pid = ath.get("playerId")
        norm_t = norm_team(team_abbr)
        d_name = norm_name(ath.get("name", ""))
        d_espn_id = str(ath.get("espnId") or "").strip()
        matched_player = None

        # Verify team agreement AND (name agreement OR matching ESPN ID) before trusting playerId
        if pid is not None and isinstance(pid, int) and 0 <= pid < len(players):
            cand = players[pid]
            if isinstance(cand, dict):
                cand_team = norm_team(cand.get("team", ""))
                cand_name = norm_name(cand.get("name", ""))
                cand_espn_id = str(cand.get("espnId") or cand.get("espn_id") or "").strip()
                if cand_team == norm_t and (
                    cand_name == d_name or (d_espn_id and cand_espn_id == d_espn_id)
                ):
                    matched_player = cand

        # Fallback to safe unique name+team lookup
        if matched_player is None and d_name and norm_t and (d_name, norm_t) in name_team_lookup:
            matches = name_team_lookup[(d_name, norm_t)]
            if len(matches) == 1:
                matched_player = players[matches[0]]
        if matched_player is not None:
            ath["injury"] = matched_player.get("injury")


def build_identity_index(
    players: list[Any], depth_charts: Any
) -> tuple[
    dict[str, set[int]],
    dict[tuple[str, str], list[int]],
    dict[tuple[str, str, str], list[int]],
]:
    """Index players by ESPN athlete ID and (name, team, pos) for unambiguous identity resolution."""
    espn_id_to_pids: dict[str, set[int]] = {}
    name_team_to_pids: dict[tuple[str, str], list[int]] = {}
    name_team_pos_to_pids: dict[tuple[str, str, str], list[int]] = {}

    # 1. Index player records directly: only explicit espnId and espn_id (NO generic id!)
    for i, p in enumerate(players):
        if not isinstance(p, dict):
            continue
        for key in ("espnId", "espn_id"):
            val = p.get(key)
            if val is not None:
                sid = str(val).strip()
                if sid:
                    espn_id_to_pids.setdefault(sid, set()).add(i)

        nn = norm_name(p.get("name", ""))
        team = norm_team(p.get("team", ""))
        pos = (p.get("pos") or "").upper().strip()
        if nn and team:
            name_team_to_pids.setdefault((nn, team), []).append(i)
            if pos:
                name_team_pos_to_pids.setdefault((nn, team, pos), []).append(i)

    # 2. Reliable depth entry joins: validate team AND (name agreement OR matching ESPN ID)
    for team_abbr, ath in iter_depth_athletes(depth_charts):
        raw_espn_id = ath.get("espnId")
        if raw_espn_id is None:
            continue
        sid = str(raw_espn_id).strip()
        if not sid:
            continue

        pid = ath.get("playerId")
        d_name = norm_name(ath.get("name", ""))
        d_team = norm_team(team_abbr)

        if pid is not None and isinstance(pid, int) and 0 <= pid < len(players):
            cand = players[pid]
            if isinstance(cand, dict):
                cand_team = norm_team(cand.get("team", ""))
                cand_name = norm_name(cand.get("name", ""))
                cand_espn_id = str(cand.get("espnId") or cand.get("espn_id") or "").strip()
                if cand_team == d_team and (
                    cand_name == d_name or (cand_espn_id and cand_espn_id == sid)
                ):
                    espn_id_to_pids.setdefault(sid, set()).add(pid)
                    continue

        # If playerId was missing or stale (e.g. pool reorder), fall back to safe unique name+team
        if d_name and d_team and (d_name, d_team) in name_team_to_pids:
            matches = name_team_to_pids[(d_name, d_team)]
            if len(matches) == 1:
                espn_id_to_pids.setdefault(sid, set()).add(matches[0])

    return espn_id_to_pids, name_team_to_pids, name_team_pos_to_pids


def match_athlete(
    ath: Any,
    team_abbr: str,
    espn_id_to_pids: dict[str, set[int]],
    name_team_to_pids: dict[tuple[str, str], list[int]],
    name_team_pos_to_pids: dict[tuple[str, str, str], list[int]],
    players: list[Any],
) -> list[int]:
    """Match ESPN athlete to player index/indices in players list."""
    if not isinstance(ath, dict):
        return []

    norm_t = norm_team(team_abbr)
    if not norm_t:
        return []

    ath_id = str(ath.get("id") or "").strip()

    # 1. Prefer ESPN athlete ID when reliably available from player fields / depth entries
    if ath_id and ath_id in espn_id_to_pids:
        candidate_pids = espn_id_to_pids[ath_id]
        matching_pids = [
            pid
            for pid in candidate_pids
            if 0 <= pid < len(players)
            and isinstance(players[pid], dict)
            and norm_team(players[pid].get("team", "")) == norm_t
        ]
        if matching_pids:
            return sorted(matching_pids)

    # 2. Otherwise match normalized name+team (and position where available)
    raw_name = (
        ath.get("displayName")
        or ath.get("fullName")
        or ath.get("shortName")
        or ath.get("name")
        or ""
    )
    nn = norm_name(raw_name)
    if not nn:
        return []

    raw_pos = ath.get("position")
    pos_str = ""
    if isinstance(raw_pos, dict):
        pos_str = (raw_pos.get("abbreviation") or "").upper().strip()
    elif isinstance(raw_pos, str):
        pos_str = raw_pos.upper().strip()

    if (nn, norm_t) in name_team_to_pids:
        candidates = name_team_to_pids[(nn, norm_t)]
        if len(candidates) == 1:
            return candidates
        if pos_str and (nn, norm_t, pos_str) in name_team_pos_to_pids:
            pos_candidates = name_team_pos_to_pids[(nn, norm_t, pos_str)]
            if len(pos_candidates) == 1:
                return pos_candidates
        # Ambiguity refusal: do not choose another team or the first of multiple ambiguous matches
        return []

    return []


def select_latest_roster_entry(entries: list[Any]) -> Any:
    """Select latest dated recognized entry (injury or healthy), preserving provider order for ties."""
    if not entries:
        return None
    if len(entries) == 1:
        return entries[0]

    max_date = max((e.get("date") or "") for e in entries)
    for e in entries:
        if (e.get("date") or "") == max_date:
            return e
    return entries[0]


def build_injury_record(
    inj_item: Any,
    source: str,
    as_of_ts: str,
    existing_record: Any = None,
) -> dict[str, Any] | None:
    """Normalize and construct an injury dict with canonical status, code, and provenance."""
    canonical = normalize_injury_status(inj_item)
    if canonical is None:
        return None

    code = STATUS_CODE_MAP.get(canonical, canonical)

    details = (
        inj_item.get("details")
        if isinstance(inj_item, dict) and isinstance(inj_item.get("details"), dict)
        else {}
    )
    body_part = ""
    if details and isinstance(details.get("type"), str):
        body_part = details["type"]
    elif isinstance(inj_item, dict) and isinstance(inj_item.get("type"), str):
        body_part = inj_item["type"]

    detail = ""
    if details and details.get("detail"):
        detail = str(details["detail"])
    elif isinstance(inj_item, dict) and inj_item.get("detail"):
        detail = str(inj_item["detail"])

    return_date = ""
    if details and details.get("returnDate"):
        return_date = str(details["returnDate"])
    elif isinstance(inj_item, dict) and inj_item.get("returnDate"):
        return_date = str(inj_item["returnDate"])

    short_comment = ""
    long_comment = ""
    date_raw = ""
    if isinstance(inj_item, dict):
        short_comment = (inj_item.get("shortComment") or "").strip()
        long_comment = (inj_item.get("longComment") or "").strip()
        date_raw = (inj_item.get("date") or "").strip()

    # Sparse fallback: when same status confirmed, retain existing medical details/returnDate
    if isinstance(existing_record, dict):
        existing_canonical = normalize_injury_status(existing_record)
        if existing_canonical == canonical:
            if not body_part:
                body_part = existing_record.get("type") or ""
            if not detail:
                detail = existing_record.get("detail") or ""
            if not return_date:
                return_date = existing_record.get("returnDate") or ""
            if not short_comment:
                short_comment = (existing_record.get("shortComment") or "").strip()
            if not long_comment:
                long_comment = (existing_record.get("longComment") or "").strip()
            if not date_raw:
                date_raw = (existing_record.get("date") or "").strip()

    return {
        "status": canonical,
        "code": code,
        "type": body_part,
        "detail": detail,
        "returnDate": return_date,
        "shortComment": short_comment,
        "longComment": long_comment,
        "date": date_raw,
        "source": source,
        "asOf": as_of_ts,
    }


def sync_injuries_into_data(data: dict[str, Any], verbose: bool = True) -> int:
    """Fetch live ESPN injuries & team rosters and attach them to players and depth charts."""
    if verbose:
        print("Fetching official NFL injury report and team rosters from ESPN...")

    players = data.get("players", [])
    depth_charts = data.get("depthCharts", {})
    old_injuries_updated = data.get("injuriesUpdated")

    # Determine relevant NFL teams from active dataset (at most relevant teams fetched)
    relevant_teams = {
        norm_team(p.get("team", ""))
        for p in players
        if isinstance(p, dict) and norm_team(p.get("team", "")) in ESPN_TEAM_MAP
    }
    if not relevant_teams:
        relevant_teams = set(ESPN_TEAM_MAP.keys())

    # 1. Fetch aggregate injuries
    try:
        raw_aggregate = fetch_espn_injuries()
    except Exception as e:
        if verbose:
            print(f"Warning: Failed to fetch live ESPN injuries: {e}.")
        raw_aggregate = None

    # 2. Fetch team rosters for relevant teams
    roster_data_by_team = fetch_all_rosters(relevant_teams=relevant_teams, verbose=verbose)

    # Validate proper list envelopes
    aggregate_ok = isinstance(raw_aggregate, dict) and isinstance(
        raw_aggregate.get("injuries"), list
    )
    successful_roster_teams = {
        abbr
        for abbr, r in roster_data_by_team.items()
        if isinstance(r, dict) and isinstance(r.get("athletes"), list)
    }
    overall_success = aggregate_ok or (len(successful_roster_teams) > 0)

    if not overall_success:
        if verbose:
            print(
                "Warning: All ESPN injury and roster sources failed or malformed. Preserving existing injuries."
            )
        reconcile_depth_chart_injuries(data)
        return 0

    now_utc = datetime.now(timezone.utc)
    now_iso = now_utc.strftime("%Y-%m-%dT%H:%M:%SZ")
    now_date = now_utc.date().isoformat()

    espn_id_to_pids, name_team_to_pids, name_team_pos_to_pids = build_identity_index(
        players, depth_charts
    )

    player_covered = [False] * len(players)

    # 3. Process aggregate injuries (authoritative for weekly status)
    if aggregate_ok and isinstance(raw_aggregate, dict):
        for team_item in raw_aggregate.get("injuries", []):
            if not isinstance(team_item, dict):
                continue
            team_info = team_item.get("team") if isinstance(team_item.get("team"), dict) else {}
            group_team_abbr = team_info.get("abbreviation") or ""
            for inj in team_item.get("injuries", []):
                if not isinstance(inj, dict):
                    continue
                ath = inj.get("athlete") if isinstance(inj.get("athlete"), dict) else {}
                ath_team = (
                    ath.get("team", {}).get("abbreviation")
                    if isinstance(ath.get("team"), dict)
                    else group_team_abbr
                )
                matched_pids = match_athlete(
                    ath,
                    ath_team,
                    espn_id_to_pids,
                    name_team_to_pids,
                    name_team_pos_to_pids,
                    players,
                )
                for pid in matched_pids:
                    # Precedence 1: Explicit healthy aggregate record clears prior injury
                    if is_healthy_status(inj) or is_healthy_status(inj.get("status")):
                        player_covered[pid] = True
                        players[pid]["injury"] = None
                    else:
                        rec = build_injury_record(
                            inj,
                            source="espn_injuries",
                            as_of_ts=now_iso,
                            existing_record=players[pid].get("injury"),
                        )
                        if rec is not None:
                            player_covered[pid] = True
                            players[pid]["injury"] = rec

    # 4. Process roster fallback for athletes not covered by aggregate feed
    for team_abbr in successful_roster_teams:
        roster = roster_data_by_team[team_abbr]
        athletes_raw = roster.get("athletes", []) if isinstance(roster, dict) else []
        athletes: list[Any] = []
        for item in athletes_raw:
            if isinstance(item, dict) and "items" in item and isinstance(item["items"], list):
                athletes.extend(item["items"])
            elif isinstance(item, dict):
                athletes.append(item)

        for ath in athletes:
            if not isinstance(ath, dict):
                continue
            matched_pids = match_athlete(
                ath,
                team_abbr,
                espn_id_to_pids,
                name_team_to_pids,
                name_team_pos_to_pids,
                players,
            )
            for pid in matched_pids:
                if player_covered[pid]:
                    # Aggregate feed already authoritative for this player
                    continue
                player_covered[pid] = True

                injuries_list = ath.get("injuries") if isinstance(ath.get("injuries"), list) else []
                recognized_entries = [
                    inj
                    for inj in injuries_list
                    if isinstance(inj, dict)
                    and (normalize_injury_status(inj) is not None or is_healthy_status(inj))
                ]

                if recognized_entries:
                    # Precedence 2: Latest dated recognized entry (injury or healthy)
                    latest_entry = select_latest_roster_entry(recognized_entries)
                    if is_healthy_status(latest_entry):
                        players[pid]["injury"] = None
                    else:
                        rec = build_injury_record(
                            latest_entry,
                            source="espn_roster",
                            as_of_ts=now_iso,
                            existing_record=players[pid].get("injury"),
                        )
                        if rec is not None:
                            players[pid]["injury"] = rec
                elif len(injuries_list) > 0:
                    # Unknown entries in injuries[] -> do not let generic status imply recovery
                    pass
                else:
                    # injuries[] is completely empty -> generic roster status applies
                    raw_status = ath.get("status")
                    canonical_status = normalize_injury_status(raw_status)
                    if canonical_status is not None:
                        status_obj = (
                            raw_status if isinstance(raw_status, dict) else {"status": raw_status}
                        )
                        rec = build_injury_record(
                            status_obj,
                            source="espn_roster",
                            as_of_ts=now_iso,
                            existing_record=players[pid].get("injury"),
                        )
                        if rec is not None:
                            players[pid]["injury"] = rec
                    elif is_healthy_status(raw_status):
                        # Precedence 3: Explicit healthy generic status clears prior injury
                        players[pid]["injury"] = None
                    else:
                        # Precedence 4: Omitted/unknown coverage preserves last-known injury
                        pass

    # 5. Precedence 4: Omitted/uncovered players retain last-known injury unchanged
    # Materialize legacy asOf for retained records lacking asOf from old injuriesUpdated, date, or None
    for p in players:
        if not isinstance(p, dict):
            continue
        inj = p.get("injury")
        if isinstance(inj, dict) and "asOf" not in inj:
            if old_injuries_updated:
                inj["asOf"] = old_injuries_updated
            elif inj.get("date"):
                inj["asOf"] = inj["date"]
            else:
                inj["asOf"] = None

    # 6. Overall successful sync advances injuriesUpdated using captured UTC date
    data["injuriesUpdated"] = now_date

    # 7. Reconcile depth chart entries with master players
    reconcile_depth_chart_injuries(data)

    total_matched = sum(1 for p in players if isinstance(p, dict) and p.get("injury") is not None)
    if verbose:
        print(f"Processed injury updates. Total active players with injuries: {total_matched}.")
    return total_matched


PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_OUT_JS = os.path.join(PROJECT_ROOT, "data", "players-data.js")
DEFAULT_OUT_JSON = os.path.join(PROJECT_ROOT, "data", "players-data.json")


def main() -> None:
    parser = argparse.ArgumentParser(description="Fetch NFL Injury Reports from ESPN")
    parser.add_argument("--out-js", default=DEFAULT_OUT_JS, help="Path to players-data.js")
    parser.add_argument("--out-json", default=DEFAULT_OUT_JSON, help="Path to players-data.json")
    args = parser.parse_args()

    source_file = (
        args.out_json if (args.out_json and os.path.exists(args.out_json)) else args.out_js
    )
    if not os.path.exists(source_file):
        print(f"Error: {source_file} not found.")
        sys.exit(1)

    if source_file.endswith(".js"):
        with open(source_file, encoding="utf-8") as f:
            content = f.read()
            json_str = content.split("=", 1)[1].rstrip().rstrip(";")
            data = json.loads(json_str)
    else:
        with open(source_file, encoding="utf-8") as f:
            data = json.load(f)

    sync_injuries_into_data(data, verbose=True)

    if args.out_json:
        with open(args.out_json, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2)
        print(f"Saved updated injuries to {args.out_json}")

    if args.out_js:
        with open(args.out_js, "w", encoding="utf-8") as f:
            f.write("// Master players and rankings dataset for Ken's Fantasy Drafter\n")
            f.write("window.DRAFT_DATA = ")
            json.dump(data, f, indent=1)
            f.write(";\n")
        print(f"Saved updated injuries to {args.out_js}")


if __name__ == "__main__":
    main()
