"""_policy_rules.py - one Python copy of the page's export-measure rule (js/fs-rules.js restrictionInForce), used by
build_early_warning.py and build_alerts.py so the feeds and the pages count the same measures (2026-12-22).

In force = a cited source and a commodity, not historical or lifted, start date reached, end date not passed, and an open-ended measure was
reconfirmed within the last 90 days. As on the page, an open-ended measure with no confirmed_date stays in.
"""
from __future__ import annotations

from datetime import date

RECONFIRM_DAYS = 90


def _day(v) -> date | None:
    try:
        return date.fromisoformat(str(v or "")[:10])
    except ValueError:
        return None


def restriction_in_force(r, today: date) -> bool:
    if not isinstance(r, dict) or not r.get("source_url") or not r.get("commodity"):
        return False
    if str(r.get("status") or "").lower() == "historical" or r.get("lifted_date"):
        return False
    starts = _day(r.get("effective_date"))
    if starts and starts > today:
        return False
    ends = _day(r.get("ends_date"))
    if ends and ends < today:
        return False
    seen = _day(r.get("confirmed_date"))
    return bool(r.get("ends_date")) or seen is None or (today - seen).days <= RECONFIRM_DAYS
