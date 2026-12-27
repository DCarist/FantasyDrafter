"""Canonical injury status normalization and duration-aware valuation adjustments.

Shared interface for D.R.A.G.O. in-season injury tracking and valuation.
"""

from __future__ import annotations

import math
import re
from datetime import date, datetime, timedelta, timezone
from typing import Any

CANONICAL_STATUSES: frozenset[str] = frozenset(
    {"OUT", "IR", "QUESTIONABLE", "DOUBTFUL", "PUP", "SUSPENDED", "PROBABLE"}
)

UNAVAILABLE_STATUSES: frozenset[str] = frozenset({"OUT", "IR", "PUP", "SUSPENDED"})

STATUS_CODE_MAP: dict[str, str] = {
    "OUT": "O",
    "IR": "IR",
    "QUESTIONABLE": "Q",
    "DOUBTFUL": "D",
    "PUP": "PUP",
    "SUSPENDED": "SUSP",
    "PROBABLE": "P",
}

STATUS_ALIASES: dict[str, str] = {
    "O": "OUT",
    "OUT": "OUT",
    "IR": "IR",
    "INJURED RESERVE": "IR",
    "INJURED_RESERVE": "IR",
    "Q": "QUESTIONABLE",
    "QUESTIONABLE": "QUESTIONABLE",
    "D": "DOUBTFUL",
    "DOUBTFUL": "DOUBTFUL",
    "PUP": "PUP",
    "PHYSICALLY UNABLE TO PERFORM": "PUP",
    "SUSP": "SUSPENDED",
    "SUSPENSION": "SUSPENDED",
    "SUSPENDED": "SUSPENDED",
    "P": "PROBABLE",
    "PROBABLE": "PROBABLE",
}

CLEAR_STATUSES: frozenset[str] = frozenset({"ACTIVE", "HEALTHY", "NORMAL", "CLEAR", "A"})


def _clean_str(val: Any) -> str:
    if val is None:
        return ""
    s = str(val).strip()
    return re.sub(r"[\s_]+", " ", s).upper()


def is_healthy_status(injury: Any) -> bool:
    """Return True if the status or injury object explicitly indicates healthy/active."""
    if injury is None:
        return False
    if isinstance(injury, str):
        cleaned = _clean_str(injury)
        return cleaned in CLEAR_STATUSES
    if isinstance(injury, dict):
        status_val = injury.get("status")
        if isinstance(status_val, dict):
            status_val = status_val.get("name") or status_val.get("type")
        if status_val is not None:
            cleaned_status = _clean_str(status_val)
            if cleaned_status in CLEAR_STATUSES:
                return True
            if cleaned_status in STATUS_ALIASES:
                return False
        # If status missing or not recognized, inspect code/abbreviation/name
        for key in ("code", "abbreviation", "abbr", "name"):
            val = injury.get(key)
            if val is not None and _clean_str(val) in CLEAR_STATUSES:
                return True
    return False


def normalize_injury_status(injury: Any) -> str | None:
    """Normalize injury input to a canonical status string or None.

    Canonical statuses: OUT, IR, QUESTIONABLE, DOUBTFUL, PUP, SUSPENDED, PROBABLE.
    Clear statuses (ACTIVE, HEALTHY, NORMAL, CLEAR) yield None.
    Unknown or absent statuses yield None.
    """
    if injury is None:
        return None

    if isinstance(injury, str):
        cleaned = _clean_str(injury)
        if cleaned in CLEAR_STATUSES:
            return None
        return STATUS_ALIASES.get(cleaned)

    if isinstance(injury, dict):
        # 1. Try explicit status
        raw_status = injury.get("status")
        if isinstance(raw_status, dict):
            raw_status = (
                raw_status.get("name") or raw_status.get("type") or raw_status.get("status")
            )

        if raw_status is not None:
            cleaned_status = _clean_str(raw_status)
            if cleaned_status in CLEAR_STATUSES:
                # Explicit healthy status wins over contradictory code
                return None
            if cleaned_status in STATUS_ALIASES:
                return STATUS_ALIASES[cleaned_status]

        # 2. Status missing or unrecognized -> try code / abbreviation / type
        for key in ("code", "abbreviation", "abbr", "type", "name"):
            val = injury.get(key)
            if val is None:
                continue
            cleaned_val = _clean_str(val)
            if cleaned_val in CLEAR_STATUSES:
                return None
            if cleaned_val in STATUS_ALIASES:
                return STATUS_ALIASES[cleaned_val]

        return None

    return None


def is_unavailable_status(injury: Any) -> bool:
    """Return True if normalized injury status is in canonical unavailable set (OUT, IR, PUP, SUSPENDED)."""
    norm = normalize_injury_status(injury)
    return norm in UNAVAILABLE_STATUSES


def _parse_iso_calendar_date(raw_date: Any) -> date | None:
    """Parse strict calendar date YYYY-MM-DD, rejecting invalid dates and junk suffixes."""
    if isinstance(raw_date, date):
        return raw_date
    if not isinstance(raw_date, str):
        return None

    s = raw_date.strip()
    match = re.fullmatch(r"(\d{4})-(\d{2})-(\d{2})", s)
    if not match:
        return None

    year_str, month_str, day_str = match.groups()
    try:
        return date(int(year_str), int(month_str), int(day_str))
    except (ValueError, OverflowError):
        return None


def _nfl_regular_season_bounds(as_of_date: date) -> tuple[date | None, int]:
    """Return (week18_sunday, remaining_weeks) for the active NFL regular season."""
    if as_of_date.month >= 8:
        season_year = as_of_date.year
    elif as_of_date.month <= 2:
        season_year = as_of_date.year - 1
    else:
        return (None, 17)

    sept1 = date(season_year, 9, 1)
    days_to_mon = (7 - sept1.weekday()) % 7
    labor_day = sept1 + timedelta(days=days_to_mon)
    week1_sunday = labor_day + timedelta(days=6)
    week18_sunday = week1_sunday + timedelta(days=17 * 7)

    if as_of_date > week18_sunday:
        return (None, 17)
    if as_of_date < week1_sunday:
        return (week18_sunday, 17)

    days_left = (week18_sunday - as_of_date).days
    remaining_weeks = min(18, max(1, math.ceil(days_left / 7) + 1))
    return (week18_sunday, remaining_weeks)


def injury_adjustment(
    injury: Any,
    *,
    as_of: date | None = None,
) -> dict[str, Any]:
    """Calculate season-aware, duration-aware rating adjustments for redraft and dynasty.

    Keys returned:
    - status: canonical status string or None
    - estimatedWeeks: integer count of estimated remaining absence weeks
    - outForSeason: bool indicating the absence spans the rest of the regular season
    - redraftPenalty: float fraction penalty in [0.0, 0.90]
    - dynastyPenalty: float fraction penalty in [0.0, 0.15]
    """
    as_of_date = datetime.now(timezone.utc).date() if as_of is None else as_of

    norm_status = normalize_injury_status(injury)

    if norm_status is None or norm_status == "PROBABLE":
        return {
            "status": norm_status,
            "estimatedWeeks": 0,
            "outForSeason": False,
            "redraftPenalty": 0.0,
            "dynastyPenalty": 0.0,
        }

    if norm_status == "QUESTIONABLE":
        return {
            "status": "QUESTIONABLE",
            "estimatedWeeks": 0,
            "outForSeason": False,
            "redraftPenalty": 0.02,
            "dynastyPenalty": 0.005,
        }

    if norm_status == "DOUBTFUL":
        return {
            "status": "DOUBTFUL",
            "estimatedWeeks": 0,
            "outForSeason": False,
            "redraftPenalty": 0.04,
            "dynastyPenalty": 0.01,
        }

    # Unavailable statuses: OUT, IR, PUP, SUSPENDED
    ret_date_str = None
    if isinstance(injury, dict):
        ret_date_str = injury.get("returnDate") or injury.get("return_date")
        if not ret_date_str and isinstance(injury.get("details"), dict):
            ret_date_str = injury["details"].get("returnDate")

    cal_ret_date = _parse_iso_calendar_date(ret_date_str)

    if cal_ret_date is not None and cal_ret_date > as_of_date:
        days = (cal_ret_date - as_of_date).days
        estimated_weeks = max(1, math.ceil(days / 7))
    else:
        # Missing, malformed, past, or today -> uncertain status-only assumption
        estimated_weeks = 1 if norm_status in ("OUT", "SUSPENDED") else 4

    week18_sunday, remaining_weeks = _nfl_regular_season_bounds(as_of_date)
    out_for_season = bool(
        (week18_sunday is not None and cal_ret_date is not None and cal_ret_date > week18_sunday)
        or estimated_weeks >= remaining_weeks
    )

    if out_for_season:
        redraft_penalty = 0.9
        dynasty_penalty = 0.15
    else:
        missed_fraction = estimated_weeks / remaining_weeks
        raw_redraft = min(0.75, max(estimated_weeks * 0.05, missed_fraction * 0.65))
        redraft_penalty = round(raw_redraft, 4)
        dynasty_penalty = min(0.15, round(redraft_penalty * 0.25, 4))

    return {
        "status": norm_status,
        "estimatedWeeks": estimated_weeks,
        "outForSeason": out_for_season,
        "redraftPenalty": redraft_penalty,
        "dynastyPenalty": dynasty_penalty,
    }
