"""
_schedule.py - when a feed's stored copy stops being good enough, from its publisher's release rhythm (no network).

A source that gives no answer says nothing about the copy: a monthly file is not late because its host was silent for a
day. (An answer we could not use is another matter; _common._stamp_kept keeps the two apart.) Each rule below gives the
moment (good_until) from which the stored copy is really behind if nothing newer is confirmed.
_common._stamp_kept, build_source_manifest and the page (through the manifest) all use it. Any doubt returns None, and
the failure is then reported as before.

Rhythms, checked 2026-12-24:
  WASDE day   USDA's 2027 list: 12 Jan, 10 Feb, 10 Mar, 9 Apr, 12 May, 11 Jun, 9 Jul, 12 Aug, 10 Sep, 8 Oct, 10 Nov,
              10 Dec. NASS Crop Production and the PSD grain, oilseed and cotton files follow it (PSD files of 10 Dec
              2026 in data/ref/market_psd_world.json).
  Small Grains Summary  30 Sep 2026, in us_crop_production.json only.
  Crop Progress  Mondays, on Tuesday after a holiday. How late in the year it stops is not fixed (30 Nov in 2026), so a
              late report counts as the last one only when the listing showed nothing newer more than nine days on
              (data.season_paused, set by the collector).
  Coffee      PSD file changes with the June and December circulars (18 Dec 2025, 16 Dec 2026; next 23 Jun 2027).
  Sugar       with the May and November circulars (28 May 2026, 17 Nov 2026).
  CHIRPS      five-day rain ending 10, 15 and 20 Dec 2026 was in our file by 15, 18 and 22 Dec.
  ASAP        the assessment dated the 11th was first in our file early the next month (4 Sep, 6 Oct, 5 Dec 2026).
"""
from __future__ import annotations

import calendar
from datetime import date, datetime, time, timedelta, timezone
from email.utils import parsedate_to_datetime

GRACE = 2                                      # days after the last usual release day
WASDE = [(m, 8, 12) for m in range(1, 13)]     # (month, first usual day, last usual day)
WASDE_DAYS = {date(2027, m, d) for m, d in zip(range(1, 13), (12, 10, 10, 9, 12, 11, 9, 12, 10, 8, 10, 10))}
SMALL_GRAINS = [(9, 26, 30)]
COFFEE = [(6, 15, 25), (12, 15, 20)]
SUGAR = [(5, 17, 31), (11, 15, 30)]


def _day(value) -> date:
    return date.fromisoformat(str(value)[:10])


def _windows(rule, start: date):
    for y in range(start.year, start.year + 3):
        for m, a, b in sorted(rule):
            b = min(b, calendar.monthrange(y, m)[1])
            exact = next((d.day for d in WASDE_DAYS if (d.year, d.month) == (y, m)), None) if (a, b) == (8, 12) else None
            a, b = (exact, exact) if exact else (a, b)
            if date(y, m, b) >= start:
                yield date(y, m, a), date(y, m, b)


def _by_window(rule, known: date, checked: date, printed=False):
    """known: date of the copy. checked: last day the publisher confirmed it as the newest. printed: known is the release
    date the publisher prints. A file's change date inside a window can be an early upload of the old release, so then
    only the window's last day, or a check after it, settles that window."""
    for a, b in _windows(rule, known):
        if known < (a if printed else b) and checked <= b:
            return a, b, b + timedelta(days=GRACE)
    raise ValueError("no release window ahead")


def _wasde(env):
    d = _day(env["_meta"]["newest_listed"])
    return (d, *_by_window(WASDE + SMALL_GRAINS, d, _day(env["_meta"]["generated_at"]), printed=True))


def _psd(rules):
    """rules: {word in the file name: its windows}; each file has its own date, and the first to fall behind counts."""
    def f(env):
        checked, stamps, out = _day(env["_meta"]["generated_at"]), env["_meta"].get("last_modified") or {}, []
        for word, rule in rules.items():
            known = max((parsedate_to_datetime(v).date() for k, v in stamps.items() if word in k), default=None)
            # undated: only the last check counts
            out.append((*_by_window(rule, known or checked - timedelta(days=40), checked), known))
        a, b, good, known = min(out, key=lambda x: x[2])
        return known, a, b, good
    return f


def _progress(env):
    d = _day(env["data"]["released"])
    if env["data"].get("season_paused") and d.month in (11, 12):      # the season's last report; it starts again in April
        return d, date(d.year + 1, 4, 1), date(d.year + 1, 4, 8), date(d.year + 1, 4, 10)
    return d, d + timedelta(days=7), d + timedelta(days=8), d + timedelta(days=9)


def _asap(env):
    d = max(_day(r["assessment_date"]) for r in env["data"].values() if r.get("assessment_date"))
    y, m = d.year + (d.month + 1) // 12, (d.month + 1) % 12 + 1      # two months on
    return d, date(y, m, 1), date(y, m, 10), date(y, m, 14)


def _sst(env):
    d = _day(env["data"]["time_end"])
    return d, d + timedelta(days=1), d + timedelta(days=2), d + timedelta(days=4)


def _pentad(env):
    """CHIRPS five-day rain: seen in our file 2 to 5 days after the five days end."""
    d = _day(env["data"]["newest_pentad"]["end"])
    n = date(d.year, d.month, calendar.monthrange(d.year, d.month)[1]) if d.day == 25 else d + timedelta(days=5)
    return d, n + timedelta(days=2), n + timedelta(days=5), n + timedelta(days=5)


# file -> (kind, rule, what on the site rests on it). kind "release": inside good_until the copy is not behind, so what
# reads it goes on using it after a missed check; from next_from on a new release may be out. "live": the source moves on
# all the time.
FEEDS = {
    "us_crop_production.json": ("release", _wasde, "US harvested area, yield and production by state"),
    "us_crop_condition.json": ("release", _progress, "US crop condition and progress by state"),
    "usda_psd.json": ("release", _psd({"": WASDE}), "wheat, rice, corn and soybean balances, import dependence and stocks"),
    "usda_psd_more.json": ("release", _psd({"grains": WASDE, "oilseeds": WASDE, "cotton": WASDE, "sugar": SUGAR,
                                                   "coffee": COFFEE}),
                           "balances for oilseeds, vegetable oils, cotton, sugar, coffee, oats and rye"),
    "asap.json": ("release", _asap, "crop-stress verdicts in the risk score of 81 countries"),
    "sst_anomaly.json": ("live", _sst, "the sea temperature map on the El Niño page"),
    "sat_rain.json": ("release", _pentad, "rain at the growing regions, on the map and in the crop levels"),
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
            "good_until": good.isoformat(),
            **({"as_of_is": "assessment"} if filename == "asap.json" else {})}


def is_current(filename, env, now=None) -> bool:
    s = schedule(filename, env)
    return bool(s) and (now or datetime.now(timezone.utc)) <= datetime.fromisoformat(s["good_until"])


def readers_may_use(filename, env, now=None) -> bool:
    """A release feed that is not behind. From next_from on that does not make it the newest: see may_be_out."""
    return is_current(filename, env, now) and FEEDS[filename][0] == "release"


def may_be_out(filename, env, now=None) -> bool:
    s = schedule(filename, env)
    return bool(s and s["next_from"]) and (now or datetime.now(timezone.utc)).date() >= _day(s["next_from"])


def excused(filename, env, now=None) -> bool:
    """The last refresh got no answer (never: an answer we could not use) and the copy is not behind."""
    meta = (env or {}).get("_meta") or {}
    miss = meta.get("check_missed") or meta.get("kept_last_good")
    return isinstance(miss, dict) and miss.get("kind") == "no_answer" and is_current(filename, env, now)
