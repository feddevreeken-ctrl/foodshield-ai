"""
_schedule.py - when a feed's stored copy stops being good enough, from its publisher's release rhythm (no network).

A failed refresh says nothing about the copy: a monthly file is not late because its host was silent for a day. Each
rule below gives the moment (good_until) from which the stored copy is really behind if nothing newer is confirmed.
_common._stamp_kept, build_source_manifest and the page (through the manifest) all use it. Any doubt returns None, and
the failure is then reported as before.

Rhythms, checked 2026-12-24:
  WASDE day   USDA's 2027 list: 12 Jan, 10 Feb, 10 Mar, 9 Apr, 12 May, 11 Jun, 9 Jul, 12 Aug, 10 Sep, 8 Oct, 10 Nov,
              10 Dec. NASS Crop Production and the PSD grain, oilseed and cotton files follow it (PSD files of 10 Dec
              2026 in data/ref/market_psd_world.json).
  Coffee      PSD file changes with the June and December circulars (18 Dec 2025, 16 Dec 2026; next 23 Jun 2027).
  Sugar       with the May and November circulars (28 May 2026, 17 Nov 2026).
  ASAP        the assessment dated the 11th was first in our file early the next month (4 Sep, 6 Oct, 5 Dec 2026).
"""
from __future__ import annotations

import calendar
from datetime import date, datetime, time, timedelta, timezone
from email.utils import parsedate_to_datetime

GRACE = 2                                      # days after the last usual release day
WASDE = [(m, 8, 12) for m in range(1, 13)]     # (month, first usual day, last usual day)
COFFEE_SUGAR = [(5, 17, 31), (6, 15, 25), (11, 15, 30), (12, 15, 20)]


def _day(value) -> date:
    return date.fromisoformat(str(value)[:10])


def _windows(rule, start: date):
    for y in range(start.year, start.year + 3):
        for m, a, b in sorted(rule):
            b = min(b, calendar.monthrange(y, m)[1])
            if date(y, m, b) >= start:
                yield date(y, m, a), date(y, m, b)


def _by_window(rule, known: date, checked: date):
    """known: release date of the copy. checked: last day the publisher confirmed it as the newest."""
    for a, b in _windows(rule, known):
        if known < a and checked <= b:
            return a, b, b + timedelta(days=GRACE)
    raise ValueError("no release window ahead")


def _wasde(env):
    d = _day(env["_meta"]["newest_listed"])
    return (d, *_by_window(WASDE, d, _day(env["_meta"]["generated_at"])))


def _psd(rule):
    def f(env):
        checked = _day(env["_meta"]["generated_at"])
        stamps = [parsedate_to_datetime(v).date() for v in (env["_meta"].get("last_modified") or {}).values()]
        known = max(stamps) if stamps else None      # undated: only the last check counts
        return (known, *_by_window(rule, known or checked - timedelta(days=40), checked))
    return f


def _progress(env):
    d = _day(env["data"]["released"])
    if (d.month == 11 and d.day >= 20) or d.month == 12:      # last report of the season; it starts again in April
        return d, date(d.year + 1, 4, 1), date(d.year + 1, 4, 8), date(d.year + 1, 4, 10)
    return d, d + timedelta(days=7), d + timedelta(days=8), d + timedelta(days=9)


def _asap(env):
    d = max(_day(r["assessment_date"]) for r in env["data"].values() if r.get("assessment_date"))
    y, m = d.year + (d.month + 1) // 12, (d.month + 1) % 12 + 1      # two months on
    return d, date(y, m, 1), date(y, m, 10), date(y, m, 14)


def _sst(env):
    d = _day(env["data"]["time_end"])
    return d, d + timedelta(days=1), d + timedelta(days=2), d + timedelta(days=4)


# file -> (kind, rule, what on the site rests on it). kind "release": inside good_until the copy IS the publisher's
# newest release, so nothing that reads it needs to know a check was missed. "live": the source may have moved on.
FEEDS = {
    "us_crop_production.json": ("release", _wasde, "US harvested area, yield and production by state"),
    "us_crop_condition.json": ("release", _progress, "US crop condition and progress by state"),
    "usda_psd.json": ("release", _psd(WASDE), "wheat, rice, corn and soybean balances, import dependence and stocks"),
    "usda_psd_more.json": ("release", _psd(WASDE + COFFEE_SUGAR),
                           "balances for oilseeds, vegetable oils, cotton, sugar, coffee, oats and rye"),
    "asap.json": ("release", _asap, "crop-stress verdicts in the risk score of 81 countries"),
    "sst_anomaly.json": ("live", _sst, "the sea temperature map on the El Niño page"),
    "gdacs.json": ("live", None, "drought, flood and cyclone alerts on the map and the Disturbances page"),
}


def _end(d: date) -> datetime:
    return datetime.combine(d, time(23, 59), timezone.utc)


def schedule(filename, env) -> dict | None:
    """{kind, affects, as_of, next_from, next_to, good_until} for a scheduled feed with usable data, else None."""
    feed = FEEDS.get(filename)
    if not feed or not isinstance(env, dict) or not env.get("data"):
        return None
    kind, rule, affects = feed
    try:
        if rule is None:                                     # continuous: four missed refreshes is a day
            t = datetime.fromisoformat(str(env["_meta"]["generated_at"]))
            as_of, a, b, good = t.date(), None, None, (t if t.tzinfo else t.replace(tzinfo=timezone.utc)) + timedelta(hours=24)
        else:
            as_of, a, b, last = rule(env)
            good = _end(last)
    except (KeyError, ValueError, TypeError, AttributeError) as e:
        print(f"[WARN] schedule of {filename} unreadable ({type(e).__name__}: {e}); a failure counts as a failure")
        return None
    iso = lambda d: d.isoformat() if d else None
    return {"kind": kind, "affects": affects, "as_of": iso(as_of), "next_from": iso(a), "next_to": iso(b),
            "good_until": good.isoformat()}


def is_current(filename, env, now=None) -> bool:
    s = schedule(filename, env)
    return bool(s) and (now or datetime.now(timezone.utc)) <= datetime.fromisoformat(s["good_until"])


def is_newest_release(filename, env, now=None) -> bool:
    return is_current(filename, env, now) and FEEDS[filename][0] == "release"
