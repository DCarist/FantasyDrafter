"""Utility functions for normalizing player names across data ingestion pipelines.

Provides norm_name with exact existing semantics across pipeline scripts.
"""

import re


def norm_name(name):
    """Normalize a player name for matching across ranking/injury/depth-chart sources.

    Converts to string, lowercases, removes punctuation [.'’,-], strips generational
    suffixes (jr, sr, ii, iii, iv, v), and collapses whitespace.
    """
    s = str(name).lower()
    s = re.sub(r"[.'’,-]", "", s)
    s = re.sub(r"\b(jr|sr|ii|iii|iv|v)\b", "", s)
    return re.sub(r"\s+", " ", s).strip()
