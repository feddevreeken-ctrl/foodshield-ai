#!/usr/bin/env python3
"""Standing crises for the Disturbances board, derived by written rules from feeds the cron already collects (no network).

Until 2026-12-14 the board opened on eight hand-written "baseline" cards (index.html BASELINE_EVENTS) whose numbers
were typed in from reports and aged in place. This builder replaces them with a list a reader can check line by line:
every sentence on a card is one feed row with that feed's source and date, and a country is listed only when the
rules below say so. Nothing is weighted by judgement and nothing is estimated.

Signals per country (points):
  ipc_famine    IPC/CH (data/ipc.json): any population in Phase 5, analysis period not yet ended        3
  ipc_crisis    IPC/CH: Phase 3+ share >= 25% of the analysed population and >= 1 million people,
                analysis period not yet ended                                                          2
  fews          FEWS NET (data/fews.json): country phase 4 (Emergency) or worse, or any area in 5 (Famine), period <= 9 months
                old                                                                             2 (5 -> 3)
  giews         FAO GIEWS (data/giews_crea.json): on the external-assistance list as "exceptional
                shortfall" or "widespread lack of access"                                              1
  conflict      ACLED via HDX HAPI (data/hapi_conflict.json): >= 500 conflict deaths in the window
                (>= 2,000 -> 2 points)                                                               1-2
  crop          JRC ASAP (data/asap.json): "major hotspot"                                             1
  drought       GDACS (data/gdacs.json): current drought alert, Orange or Red, naming the country
                among at most 10 affected countries                                                    1
  prices        FAO GIEWS FPMA (data/fpma_prices.json): staple price >= 50% above a year earlier,
                month within the last 4 months                                                         1
  displacement  HDX HAPI (data/hapi_idps.json): >= 1 million internally displaced, round within 24 months 1

A country is a standing crisis when it has at least one hunger signal (ipc_famine, ipc_crisis, fews, giews) and
3 points or more, or an IPC Phase 5 population on its own. Severity: critical with Phase 5 (IPC or FEWS) or 6+
points; high with 4-5 points; otherwise medium. The card type follows the strongest signal family. At most 14 cards,
most points first.

Output: data/standing_events.json, a list in the shape of the page's disturbance events (live: true, derived: true).
"""
from __future__ import annotations

import json
import re
from datetime import date, datetime, timezone

from _common import COUNTRY_COORDS, DATA_DIR, keep_last_good, load_input, write_json
from _news_gazetteer import COUNTRY_NAMES

MAX_CARDS = 14
EXTRA_NAMES = {"PSG": "Gaza Strip", "PSW": "West Bank", "PSE": "Palestine"}
EXTRA_COORDS = {"PSG": (31.50, 34.47), "PSE": (31.90, 35.20), "PSW": (31.90, 35.20)}
MONTHS = {m: i for i, m in enumerate(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], 1)}
RULES = __doc__.split("Signals per country")[1].split("Output:")[0].strip()


def _load(name):
    p = DATA_DIR / name
    if not p.exists():
        return {}, {}
    try:
        env = json.loads(p.read_text())
    except ValueError:
        return {}, {}
    return (env.get("data", env) or {}), (env.get("_meta") or {})


def _period_end(period: str):
    """'Oct 2026 - Jan 2027 (Projection)' -> date(2027, 1, 31)-ish (first of the month after); None when unreadable."""
    m = re.findall(r"([A-Z][a-z]{2}) (\d{4})", str(period or ""))
    if not m:
        return None
    mon, yr = MONTHS.get(m[-1][0]), int(m[-1][1])
    if not mon:
        return None
    return date(yr + (mon == 12), mon % 12 + 1, 1)


def _month_age(token: str, today: date):
    m = re.match(r"(\d{4})-(\d{2})", str(token or ""))
    if m:
        return (today.year - int(m.group(1))) * 12 + today.month - int(m.group(2))
    m = re.match(r"([A-Z][a-z]{2}) (\d{4})", str(token or ""))
    if m and m.group(1) in MONTHS:
        return (today.year - int(m.group(2))) * 12 + today.month - MONTHS[m.group(1)]
    return None


def _fmt_people(n):
    n = float(n)
    return f"{n / 1e6:.1f} million" if n >= 1e6 else f"{round(n):,}"


def _day(s):
    return str(s or "")[:10]


def build(today: date | None = None) -> list:
    today = today or datetime.now(timezone.utc).date()
    # the two hunger feeds are required: a missing, unreadable or kept-from-an-earlier-run file would drop every
    # country it alone supports and quietly shrink the board
    for name in ("ipc.json", "fews.json"):
        d, _m, prob = load_input(name)
        if prob or not d:
            raise RuntimeError(f"{name} {prob or 'empty'}; required hunger input")
    ipc, ipc_m = _load("ipc.json")
    fews, _ = _load("fews.json")
    crea, crea_m = _load("giews_crea.json")
    conf, conf_m = _load("hapi_conflict.json")
    asap, _ = _load("asap.json")
    gdacs, _ = _load("gdacs.json")
    fpma, _ = _load("fpma_prices.json")
    idps, _ = _load("hapi_idps.json")
    if not ipc and not fews:
        raise RuntimeError("neither ipc.json nor fews.json has rows; no hunger signal to build from")

    sig: dict[str, list] = {}

    def add(iso, key, pts, family, line, people=None, commodities=None, duration=None):
        sig.setdefault(iso, []).append({"key": key, "pts": pts, "family": family, "line": line,
                                        "people": people, "commodities": commodities, "duration": duration})

    for iso, r in ipc.items():
        if not isinstance(r, dict):
            continue
        nation = r if r.get("partial_analysis") else None      # nationwide but lapsed; a newer analysis of part of it runs
        r = r.get("partial_analysis") or r
        end = _period_end(r.get("period"))
        if not end or end <= today:
            continue
        src = f"IPC/CH ({r.get('data_source') or 'IPC'}, period {r.get('period')}, via WFP HungerMap)"
        p5, p3, n3 = r.get("phase5_count") or 0, r.get("phase3plus_pct"), r.get("phase3plus_count") or 0
        ppl = (f"{_fmt_people(n3)} in IPC Phase 3 or worse ({p3:g}% of the {_fmt_people(r['assessed_population'])} analysed"
               + (f", {r['analysis_coverage_ratio']:.0%} of the population)" if (r.get("analysis_coverage_ratio") or 1) < 0.6 else ")")
               if n3 and isinstance(p3, (int, float)) and r.get("assessed_population") else None)
        if ppl and nation:
            ppl += f"; {_fmt_people(nation['phase3plus_count'])} nationwide in the last full analysis ({nation['period']})"
        if p5 > 0:
            add(iso, "ipc_famine", 3, "hunger",
                f"{_fmt_people(p5)} people in IPC Phase 5 (Catastrophe); {ppl or 'Phase 3+ count not given'}. Source: {src}.",
                people=(ppl + f", {_fmt_people(p5)} in Phase 5") if ppl else f"{_fmt_people(p5)} in IPC Phase 5",
                duration=f"IPC analysis period: {r.get('period')}.")
        elif isinstance(p3, (int, float)) and p3 >= 25 and n3 >= 1e6:
            add(iso, "ipc_crisis", 2, "hunger", f"{ppl}. Source: {src}.", people=ppl,
                duration=f"IPC analysis period: {r.get('period')}.")

    for iso, r in fews.items():
        ph = r.get("current_phase") if isinstance(r, dict) else None
        worst = r.get("worst_area_phase") if isinstance(r, dict) else None
        n, m = (r.get("areas_at_current_phase"), r.get("areas_rated")) if isinstance(r, dict) else (None, None)
        if worst == 5:       # famine in any one area always counts
            ph, n = 5, r.get("areas_at_worst_phase")
        age = _month_age(r.get("current_period"), today) if isinstance(r, dict) else None
        if isinstance(ph, int) and ph >= 4 and age is not None and age <= 9:
            add(iso, "fews", 3 if ph >= 5 else 2, "hunger",
                (f"FEWS NET classifies {n} of {m} areas at Phase {ph} or worse" if n and m and m > 1 else f"FEWS NET classifies it at Phase {ph}")
                + f" ({r.get('current_period')}). "
                f"Source: FEWS NET Data Warehouse, {r.get('report_url') or 'fews.net'}.")

    for iso, r in crea.items():
        if isinstance(r, dict) and r.get("category_code") in (1, 2):
            reasons = ", ".join(r.get("main_reasons") or [])
            add(iso, "giews", 1, "hunger",
                f"FAO GIEWS lists it as requiring external assistance: {str(r.get('category') or '').lower()}"
                f"{' (' + reasons.lower() + ')' if reasons else ''}. Source: FAO GIEWS, {str(crea_m.get('notes') or '').split(':')[0] or 'latest list'}.")

    for iso, r in conf.items():
        f = (r or {}).get("fatalities_90d") or 0
        if f >= 500:
            add(iso, "conflict", 2 if f >= 2000 else 1, "conflict",
                f"{f:,} conflict deaths and {r.get('events_90d') or 0:,} political-violence events, {r.get('window_start')} to "
                f"{r.get('window_end')} (calendar months). Source: ACLED via HDX HAPI, collected {_day(conf_m.get('generated_at'))}.")

    for iso, r in asap.items():
        if isinstance(r, dict) and (r.get("hotspot_code") or 0) >= 2:
            add(iso, "crop", 1, "drought",
                f"JRC ASAP rates it a major agricultural hotspot ({r.get('units_crop_warning') or 0} crop and "
                f"{r.get('units_range_warning') or 0} rangeland warning areas). Source: JRC ASAP, assessment {r.get('assessment_date')}.")

    for eid, r in gdacs.items():
        if not isinstance(r, dict) or r.get("event_type") != "DR" or not r.get("is_current") or r.get("alert_level") not in ("Orange", "Red"):
            continue
        aff = r.get("affected_iso3") or [r.get("iso3")]
        if len(aff) > 10:
            continue
        for iso in aff:
            add(iso, "drought", 1, "drought",
                f"GDACS {r['alert_level']} drought alert covering it ({r.get('severity_text') or r.get('title')}), since {r.get('from_date')}. "
                f"Source: GDACS, {r.get('url') or 'gdacs.org'}.")

    for iso, r in fpma.items():
        yoy = (r or {}).get("staple_price_yoy_pct")
        age = _month_age(r.get("latest_month"), today) if isinstance(r, dict) else None
        if isinstance(yoy, (int, float)) and yoy >= 50 and age is not None and age <= 4:
            add(iso, "prices", 1, "prices",
                f"Staple food prices {yoy:+.0f}% on a year earlier ({', '.join(r.get('commodities') or [])}; median of "
                f"{r.get('n_series')} series, {r.get('latest_month')}). Source: FAO GIEWS FPMA.",
                commodities=r.get("commodities"))

    for iso, r in idps.items():
        n, asof = (r or {}).get("idps") or 0, (r or {}).get("as_of")
        try:
            fresh = asof and (today - date.fromisoformat(_day(asof))).days <= 730
        except ValueError:
            fresh = False
        if n >= 1e6 and fresh:
            add(iso, "displacement", 1, "conflict",
                f"{_fmt_people(n)} people internally displaced (round of {asof}). Source: HDX HAPI (IOM DTM / UNHCR).")

    # IPC splits Palestine (Gaza Strip analysed on its own); every other feed reports Palestine as a whole. Put the
    # whole-country rows on the Gaza card, saying so, and drop PSE's own mixed-period IPC row.
    if "PSG" in sig and "PSE" in sig:
        for s in sig.pop("PSE"):
            if not s["key"].startswith("ipc"):
                s["line"] = "Palestine as a whole: " + s["line"]
                sig["PSG"].append(s)

    cards = []
    for iso, ss in sig.items():
        keys = {s["key"] for s in ss}
        pts = sum(s["pts"] for s in ss)
        hunger = keys & {"ipc_famine", "ipc_crisis", "fews", "giews"}
        if not (("ipc_famine" in keys) or (hunger and pts >= 3)):
            continue
        fews_row = fews.get(iso) if isinstance(fews.get(iso), dict) else {}
        p5 = "ipc_famine" in keys or max(fews_row.get("current_phase") or 0, fews_row.get("worst_area_phase") or 0) >= 5
        sev = "critical" if (p5 or pts >= 6) else "high" if pts >= 4 else "medium"
        fam = {s["family"] for s in ss}
        if p5 or "fews" in keys or "ipc_crisis" in keys:
            typ = "famine"
        elif "conflict" in fam and any(s["key"] == "conflict" and s["pts"] == 2 for s in ss):
            typ = "conflict"
        elif "drought" in fam:
            typ = "drought"
        elif "prices" in fam:
            typ = "price_spike"
        else:
            typ = "famine"
        name = EXTRA_NAMES.get(iso) or COUNTRY_NAMES.get(iso) or (crea.get(iso) or {}).get("country") or iso
        words = {"hunger": "hunger", "conflict": "conflict", "drought": "crop stress", "prices": "price shock"}
        parts = [words[f] for f in ("hunger", "conflict", "drought", "prices") if f in fam]
        title = f"Standing crisis: {name} ({', '.join(parts)})"
        ss.sort(key=lambda s: -s["pts"])
        lat, lng = EXTRA_COORDS.get(iso) or COUNTRY_COORDS.get(iso) or (None, None)
        if lat is None:
            print(f"  [DROP] {iso}: meets the rules but has no coordinates")
            continue
        people = next((s["people"] for s in ss if s["people"]), None)
        cards.append({
            "id": f"standing_{iso}", "type": typ, "severity": sev, "title": title,
            "country": name, "iso": iso, "lat": lat, "lng": lng,
            "detail": " ".join(s["line"] for s in ss),
            "source": "Derived by written rules from IPC, FEWS NET, FAO GIEWS, ACLED (HDX HAPI), JRC ASAP, GDACS and FAO FPMA",
            "date": today.isoformat(), "live": True, "derived": True,
            "affectedISOs": [iso],
            "affectedLabels": [f"{name}: {', '.join(sorted(keys))} ({pts} points under the written rules)"],
            "duration": next((s["duration"] for s in ss if s["duration"]), "No end date: listed while the feeds keep meeting the rules."),
            "foodImpact": (asap.get(iso) or {}).get("comment") and f"JRC ASAP assessment {asap[iso].get('assessment_date')}: {asap[iso]['comment']}"
                          or "Not stated: no feed in this list describes the food-production impact for this country.",
            "commoditiesAffected": next((s["commodities"] for s in ss if s["commodities"]), []),
            "peopleAffected": people or "",
            "signals": [{"key": s["key"], "points": s["pts"]} for s in ss],
            "points": pts,
        })
    cards.sort(key=lambda c: (-c["points"], c["severity"] != "critical", c["country"]))
    for c in cards[MAX_CARDS:]:
        print(f"  [DROP] {c['iso']}: below the {MAX_CARDS}-card cut ({c['points']} points)")
    return [_plain(c) for c in cards[:MAX_CARDS]]


MIN_SHARE_OF_PREVIOUS = 0.5


def _check_collapse(cards):
    """Refuse a board that collapsed against the previous run (0 cards, or under half of the previous count): an
    input glitch, not the world getting better overnight. Logs the countries that left the board."""
    prev, _m, prob = load_input("standing_events.json")
    prev = prev if isinstance(prev, list) and not prob else []
    gone = sorted({c.get("iso") for c in prev if isinstance(c, dict)} - {c["iso"] for c in cards})
    if gone:
        print(f"  [DROPPED vs previous run] {', '.join(gone)}")
    if not cards:
        raise RuntimeError("0 standing cards")
    if prev and len(cards) < MIN_SHARE_OF_PREVIOUS * len(prev):
        raise RuntimeError(f"{len(cards)} standing cards vs {len(prev)} last run (< {MIN_SHARE_OF_PREVIOUS:.0%}); "
                           f"dropped: {', '.join(gone)}")


def _plain(x):
    """Site copy uses plain hyphens; quoted feed text (ASAP comments) arrives with en and em dashes."""
    if isinstance(x, str):
        return x.replace("\u2013", "-").replace("\u2014", "-").replace("\u2212", "-")
    if isinstance(x, list):
        return [_plain(v) for v in x]
    if isinstance(x, dict):
        return {k: _plain(v) for k, v in x.items()}
    return x


def main():
    try:
        cards = build()
        _check_collapse(cards)
    except Exception as e:
        keep_last_good("standing_events.json", f"standing events not rebuilt: {e}")
        raise
    write_json("standing_events.json", cards,
               source="Derived (no network): data/ipc.json, fews.json, giews_crea.json, hapi_conflict.json, asap.json, gdacs.json, "
                      "fpma_prices.json, hapi_idps.json",
               notes="Rule-based standing crises for the Disturbances board; every sentence is one feed row with its source and "
                     "date. Rules:\n" + RULES, status="ok")
    for c in cards:
        print(f"  {c['severity']:8s} {c['points']:2d} pts  {c['type']:11s} {c['title']}")
    return 0   # not True: safe_run reads a truthy int (bool is int) as a failed step


if __name__ == "__main__":
    main()
