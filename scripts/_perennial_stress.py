"""_perennial_stress.py - the level of crops that stand all year: sugarcane, bananas, plantains, cassava, tea, cocoa, coffee, oil palm.

A dry month hurts these crops months later, so a 30-day rain reading says little. For each region this module keeps the monthly
rain since 1981, works out how much water the crop missed, and ranks the shortage in the months that set the next harvest
against the same months of 1991-2020. The reading stays until that harvest has passed.

  rain     CHIRPS v3 monthly, 2.5-degree cell (data/ref/perennial_water.json.gz, built by build_perennial_water.py).
           update_store() adds each new month from the pentads refresh_sat_rain.py has already read. No network here.
  need     crop factor (FAO-56) x reference water use by month (Hargreaves-Samani radiation form, NASA POWER 1991-2020 means)
  soil     one medium soil, 140 mm per metre of root depth (our choice), FAO-56 stress factor
  phases, lags, frost limits and their sources: data/ref/perennial_calendar.json

Levels
  watch     the shortage is among the worst fifth of years and at least 5% of the crop's need above the usual shortage
  monitor   worst tenth and at least 10% above usual. FAO puts the yield loss of sugarcane at 1.2 times the water shortage, so
            10% is about where a poor harvest (10% below trend) becomes possible. The 5% is half of that. Used for all eight crops:
            our choice.
  warning   a direct hit (frost; flood water that stayed), or a monitor for a crop in SUPPORTED: the crops where the test
            on national yields showed it (build_perennial_test.py -> data/ref/perennial_test.json)
  alert     never given: no test supports it
Plant health is quoted as support and never moves a level. A missing reading never raises one.
Not read: cyclone wind (bananas), too much rain on cocoa flowers, water in canals and reservoirs, hot years (the need is a 30-year mean).
"""
from __future__ import annotations

import gzip
import json
from datetime import date, timedelta
from pathlib import Path

REF = Path(__file__).resolve().parent.parent / "data" / "ref"
CROPS = ("sugarcane", "bananas", "plantains", "cassava", "tea", "cocoa", "coffee", "palm_oil")
LABEL = {"palm_oil": "oil palm"}
MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()
DAYS = (31, 28.25, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31)
FIRST = 1981 * 12                    # month number = year * 12 + month - 1
BASE = range(1991, 2021)
WATCH, MONITOR = (0.20, 0.05), (0.10, 0.10)   # (rank among 1991-2020, extra shortage as a share of the need)
FAR = 0.20                           # a shortage this far beyond usual, in no year of 1991-2020 seen before, is a Monitor without weak plants (our choice)
FLOOD_MEMORY = 90                    # days a long flood keeps its Warning: killed plants do not come back when the water leaves (our choice)
MIN_SEEN = 0.5                       # share of the deciding months that must be over before they are judged (our choice)
MIN_HARVESTS = 3                     # crops cut every month: at least a quarter's harvest must be hit, else one odd window of many counts (our choice)
MAX_LAG_DAYS = 45                    # the newest full month may be this old, else no reading
SPIKE = 100                          # tenths of a degree: a night this far from both its neighbours is a faulty reading (our choice)
FLOOD_CROPS = {"bananas", "plantains", "cassava"}      # crop_stress_panel.json: standing water kills or rots them
FLOOD_DAYS, FLOOD_SPI = 7, 1.5       # water seen at least this many days apart, with very heavy rain (our choice)


def mon(i, year=True):
    return f"{MONTHS[i % 12]} {i // 12}" if year else MONTHS[i % 12]


def span(a, b):
    return mon(a) if a == b else f"{mon(a, a // 12 != b // 12)}-{mon(b)}"


# ---------- water ----------
def et0(temp_c, sun_mj):
    """mm a day: 0.0135 (T + 17.8) Rs / 2.45 (Hargreaves and Samani 1985; FAO-56 eq. 52 rests on it)."""
    return max(0.0, 0.0135 * (temp_c + 17.8) * sun_mj / 2.45)


def shortage(rain, ref, crop):
    """(water missed, water needed) in mm per month from January 1981. A missing month gives None and restarts the soil at full."""
    store = crop["taw"]
    line = (1 - crop["p"]) * store
    left, miss, need = store, [], []
    for i, r in enumerate(rain):
        want = crop["kc"] * ref[i % 12] * DAYS[i % 12]
        need.append(want)
        if r is None:
            miss.append(None)
            left = store
            continue
        got = 0.0
        for _ in range(3):           # ten-day steps
            left += r / 3
            use = want / 3 * min(1.0, max(0.0, left / line))
            use = min(use, left)
            got += use
            left = min(store, left - use)
        miss.append(max(0.0, want - got))
    return miss, need


# ---------- calendar ----------
def entry(doc, crop, iso, rid, lat):
    """The cited calendar of a region, or {}."""
    c = doc["calendar"].get(crop) or {}
    if crop == "sugarcane" and iso == "USA":
        return c.get("USA-LA" if "-la" in rid else "USA-FL") or {}
    if crop == "tea" and iso == "IND":
        return c["IND-N" if lat > 20 else "IND-S"]
    return c.get(iso) or {}


def crop_rules(doc, crop, cal):
    c = dict(doc["crops"][crop])
    c["taw"] = doc["soil_mm_per_m"] * c["root_m"]
    if cal.get("species") == "robusta":
        c["lag"] = c["lag_robusta"]
    return c


def seasonal(rules, cal):
    """True when one harvest season is set by one run of months (coffee, sugarcane with a cited harvest)."""
    return rules["lag_from"] == "harvest_start" and bool(cal.get("main"))


def windows(rules, cal, now):
    """[(first harvest month, last harvest month, first deciding month, last deciding month)] still open at month `now`."""
    lo, hi = rules["lag"]
    if seasonal(rules, cal):
        out, n = [], len(cal["main"])
        for y in (now // 12 - 1, now // 12, now // 12 + 1, now // 12 + 2):
            h = y * 12 + cal["main"][0] - 1
            if h + n - 1 >= now:
                out.append((h, h + n - 1, h - hi, h - lo))
        return out
    return [(t, t, t - hi, t - lo) for t in range(now, now + hi)]


def phase(crop, cal, m, doc):
    """What the crop is doing in calendar month m (1-12)."""
    hv, mid = cal.get("main") or [], cal.get("mid") or []
    if crop == "palm_oil":
        return "stands all year; bunches of every age, cut every month"
    if crop in ("bananas", "plantains"):
        return "stands all year; flowering, filling and cutting go on at the same time"
    if crop == "cassava":
        return "in the ground all year; fields of different ages"
    if crop == "tea":
        return "stands all year; winter rest now" if m in (cal.get("rest") or []) else "stands all year; leaf is being picked"
    if not hv:
        return "stands all year; no cited harvest months for this country"
    to = (hv[0] - m) % 12            # months until the main harvest starts
    if crop == "sugarcane":
        return "stands all year; " + ("being cut now" if m in hv else "ripening now" if to == 1 else "growing now")
    lead = doc["flower_months_before_harvest"]["cocoa" if crop == "cocoa" else cal.get("species", "arabica")]
    flower = cal.get("flower") or [(hv[0] - lead + i - 1) % 12 + 1 for i in range(3)]
    bits = []
    if m in flower:
        bits.append("main-crop flowering now" if crop == "cocoa" else "flowering now")
    if m in hv:
        bits.append("main crop being picked")
    elif m in mid:
        bits.append("smaller mid-crop being picked")
    if crop == "coffee" and 0 < (flower[0] - m) % 12 <= 3:
        bits.append("dry weather is wanted before flowering")
    if not bits:
        bits.append("pods filling" if crop == "cocoa" else "beans filling")
    return "stands all year; " + ", ".join(bits)


# ---------- judgement ----------
def _sum(v, a, b):
    if a < FIRST:
        return None
    x = v[a - FIRST:b - FIRST + 1]
    return None if len(x) < b - a + 1 or any(i is None for i in x) else sum(x)


def read_window(miss, need, a, b, last):
    """The shortage from month a to b (as far as `last`), ranked against the same months ending in 1991-2020, or None."""
    end = min(b, last)
    if end < a or (end - a + 1) / (b - a + 1) < MIN_SEEN:
        return None
    now, want = _sum(miss, a, end), _sum(need, a, end)
    past = [_sum(miss, a + 12 * (y - end // 12), end + 12 * (y - end // 12)) for y in BASE]
    past = sorted(x for x in past if x is not None)
    if now is None or len(past) < 25:
        return None
    usual = past[len(past) // 2]
    return {"from": a, "to": end, "short_mm": now, "usual_mm": usual, "need_mm": want, "extra": (now - usual) / want if want else 0.0,
            "rank": (sum(x > now for x in past) + 0.5 * sum(x == now for x in past)) / len(past), "years": len(past), "whole": end == b}


def step(w):
    if not w:
        return 0
    return 2 if w["rank"] <= MONITOR[0] and w["extra"] >= MONITOR[1] else 1 if w["rank"] <= WATCH[0] and w["extra"] >= WATCH[1] else 0


def normal_share_missed(miss, need):
    """Share of the crop's yearly need that is not met in the median year of 1991-2020."""
    v = sorted(s / _sum(need, y * 12, y * 12 + 11) for y in BASE if (s := _sum(miss, y * 12, y * 12 + 11)) is not None)
    return v[len(v) // 2] if v else None


def watered(doc, crop, iso, irr, missed):
    """Why the shortage of rain does not count here, or None."""
    if crop == "sugarcane" and (irr or 0) >= 0.7:
        return f"About {round(100 * irr)}% of the cane here is irrigated, so local rain is not scored. Canals and reservoirs are not read."
    if f"{iso}|{crop}" in doc["watered"]:
        return "Most fields here are irrigated in the dry season, so rain counts for a watch at most."
    if missed is not None and missed > 0.5:
        return "In a normal year rain covers under half of what this crop needs, so it is probably irrigated or our rain reading is too low here. Local rain is not scored."
    return None


def frost(doc, crop, cal, cold, now):
    """The newest frost that still weighs on a coming harvest: {month, c, limit, first, last} or None. cold = {"YYYY-MM": lowest C}."""
    lim = doc["cold"].get(crop)
    if not lim or not cold:
        return None
    line = lim["limit_c"]
    for key in sorted(cold, reverse=True):
        y, m = map(int, key.split("-"))
        i = y * 12 + m - 1
        if cold[key] is None or cold[key] > line or i > now:
            continue
        if crop == "tea":
            if m in (cal.get("rest") or []) or not cal.get("rest"):
                continue             # resting bushes stand it; where tea never rests this limit is not used
            a, b = i, i + 2
        elif cal.get("main"):
            n, a = len(cal["main"]), y * 12 + cal["main"][0] - 1
            if crop == "coffee":     # a frost kills the wood that would flower next: the harvest after the present one
                while a <= i:
                    a += 12
            else:
                a += 12 if a + n - 1 < i else 0
                if a - i > 3:
                    continue         # just cut: a freeze then finds stubble, not cane (our choice: three months before the harvest)
            b = a + n - 1
        else:
            a, b = i, i + 3          # no cited harvest months: frozen cane has to be cut soon (our choice)
        if b >= now:
            return {"month": i, "c": cold[key], "limit_c": line, "first": max(a, now), "last": b}
    return None


def untested(row, iso):
    """Why a shortage stops at Monitor for this crop, from the test on past harvests."""
    if not row or iso not in row["countries"]:
        return "this country has no long record of official yields to test it on."
    n = row["monitor_to_2012"]["cases"] + row["monitor_from_2013"]["cases"]
    return ("past harvests do not show that a poor crop follows more often." if row["monitor_to_2012"]["cases"] >= 20 else
            f"past harvests hold only {n} such dry spells, too few to show how often a poor crop follows.")


def assess(region, today, refs, flood=None, plants=None, spi=None, upto=None):
    """The level of one region.
    region: {id, iso, crop, lat}; refs: load(); flood: dates (ISO) with more flood water near the crop than in these weeks of the last five years; plants: VHI percentile or None;
    spi: 30-day rain index; upto: last month to read, for replays. Returns level, reason (sentences), phase, months hit, evidence date, tested."""
    doc, store, test = refs["calendar"], refs["water"], refs["test"]
    crop, rid, iso = region["crop"], region["id"], region["iso"]
    cal = entry(doc, crop, iso, rid, region["lat"])
    rules = crop_rules(doc, crop, cal)
    now = today.year * 12 + today.month - 1
    word = LABEL.get(crop, crop)
    out = {"level": "no_data", "phase": phase(crop, cal, today.month, doc), "months_hit": None, "as_of": None,
           "tested": crop in (test.get("supported") or []), "calendar_source": cal.get("source"), "calendar_url": cal.get("url"), "calendar_grade": cal.get("grade", "none")}
    row = store["regions"].get(rid)
    rain = store["rain"].get(str(row["cell"])) if row else None
    say, lvl, hit, deep, late = [], 0, None, False, today.day >= 15
    last = None
    if rain:
        last = FIRST + max((i for i, v in enumerate(rain) if v is not None), default=-1)
        last = min(last, upto) if upto else last
        end = date((last + 1) // 12, (last + 1) % 12 + 1, 1) - timedelta(days=1)
        if (today - end).days <= MAX_LAG_DAYS:
            miss, need = shortage(rain, row["et0"], rules)
            dry = watered(doc, crop, iso, row.get("irrigated"), normal_share_missed(miss, need))
            seen = [(step(w), h, w) for h in windows(rules, cal, now) if (w := read_window(miss, need, h[2], h[3], last))]
            out["as_of"] = end.isoformat()
            gap = [h for h in windows(rules, cal, now) if h[2] <= last and None in rain[max(0, h[2] - FIRST):min(h[3], last) + 1 - FIRST]]
            if not seen and gap:
                return {**out, "level": "no_data", "reason": "A month of rain is missing for this place, so its water cannot be judged yet."}
            if not seen:
                say.append("The months that set the next harvest are still to come, so there is nothing to judge yet.")
            else:
                enough = 1 if seasonal(rules, cal) or crop == "tea" else MIN_HARVESTS
                top = max(k for k in (0, 1, 2) if k == 0 or sum(s >= k for s, _h, _w in seen) >= enough)
                hits = [(h, w) for s, h, w in seen if s >= top] if top else []
                cap = 2 if not dry else 1 if "at most" in dry else 0
                lvl = min(top, cap)
                h, w = min(hits or [(h, w) for _s, h, w in seen], key=lambda x: x[1]["rank"])
                out["water"] = {"from": f"{w['from'] // 12}-{w['from'] % 12 + 1:02d}", "to": f"{w['to'] // 12}-{w['to'] % 12 + 1:02d}", "short_mm": round(w["short_mm"]),
                                "usual_short_mm": round(w["usual_mm"]), "need_mm": round(w["need_mm"]), "rank_pct": round(100 * w["rank"]), "years": "1991-2020", "watered": bool(dry)}
                if lvl and late and max(x[0][1] for x in hits) <= now:
                    lvl = 0          # only the harvest of this month is hit and the month is half over: nothing left to act on
                deep = lvl == 2
                if deep and not (plants is not None and plants <= 20) and not (w["rank"] == 0 and w["short_mm"] - w["usual_mm"] >= FAR * w["need_mm"]):
                    lvl = 1          # as for annual crops: a lack of rain alone is one reading, weak plants beside it make two
                months = f"{span(w['from'], w['to'])}"
                nums = f"rain and soil water fell {round(w['short_mm'])} mm short of the {round(w['need_mm'])} mm the {word} {'need' if word.endswith('s') else 'needs'}; {round(w['usual_mm'])} mm short is usual"
                if lvl:
                    hit = (max(now + late, min(x[0][0] for x in hits)), max(x[0][1] for x in hits))
                    n = round(w["rank"] * w["years"])
                    say.append(f"{months}: {nums}. " + ("No year in 1991-2020 was as dry in these months." if n == 0 else f"Only {n} of {w['years']} years in 1991-2020 {'was' if n == 1 else 'were'} as dry or drier in these months."))
                    if now > last and spi is not None and spi >= 0:
                        say.append("Rain in the last 30 days was normal or better, but the months before it already set this harvest.")
                elif top and dry:
                    say.append(f"Rain was short. {months}: {nums}.")
                else:
                    say.append(f"No unusual water shortage. {months}: {nums}.")
                if dry:
                    say.append(dry)
                elif deep and out["tested"]:
                    lvl = 3
    cold = {}
    for k in [rid, *(((doc["cold"].get(crop) or {}).get("also_read") or {}).get(rid) or [])]:
        for m, v in ((store.get("cold") or {}).get(k) or {}).items():
            cold[m] = min(v, cold.get(m, v))
    f = frost(doc, crop, cal, cold, now)
    if f:
        lvl, hit = 3, (f["first"], f["last"])
        out["frost"] = {"month": f"{f['month'] // 12}-{f['month'] % 12 + 1:02d}", "min_c": f["c"], "limit_c": f["limit_c"]}
        say.insert(0, f"Frost: {f['c']:g} C in {mon(f['month'])} in the 50 km grid cell. {word.capitalize()} is harmed at {f['limit_c']:g} C.")
        out["as_of"] = max(out["as_of"] or "", min(today.isoformat(), f"{f['month'] // 12}-{f['month'] % 12 + 1:02d}-28"))
    days = sorted(flood or [])
    if days and crop in FLOOD_CROPS and spi is not None and spi >= FLOOD_SPI and (today - date.fromisoformat(days[-1])).days <= 10:
        first = next(d for d in days if (date.fromisoformat(days[-1]) - date.fromisoformat(d)).days <= 21)
        long = (date.fromisoformat(days[-1]) - date.fromisoformat(first)).days >= FLOOD_DAYS
        if long:                     # one sighting is a hazard beside the level (_hazard_ladder.py); water that stays kills the roots
            if lvl < 3:
                lvl, hit = 3, (now, now + (11 if crop == "cassava" else 9))
                out["as_of"] = days[-1]
            say.insert(0, f"Flood water near the crop from {first} to {days[-1]}, more than in the same two weeks of any of the last five years. Standing water kills or rots this crop.")
    if out["as_of"] is None:
        out["reason"] = "No rain reading of the last months for this place, so there is no level."
        return out
    if lvl and hit:
        out["months_hit"] = {"from": f"{hit[0] // 12}-{hit[0] % 12 + 1:02d}", "to": f"{hit[1] // 12}-{hit[1] % 12 + 1:02d}", "text": span(*hit)}
        if rules["lag_from"] == "harvest_start" and not cal.get("main") and lvl < 3:
            out["months_hit"] = None         # no cited cutting months: the span would only repeat our own delay
            say.append("The next harvest can suffer; we have no source for its months here.")
        else:
            say.append(f"The harvest of {span(*hit)} is the one that can suffer.")
    if lvl and plants is not None:
        say.append("The plants also look weaker than usual from space." if plants <= 20 else "From space the plants do not look weaker than usual.")
    if lvl and lvl < 3 and not (plants is not None and plants <= 20) and deep and lvl == 1:
        say.append("One reading only, so it stops at Watch.")
    if lvl == 2:
        say.append("Not a warning: " + untested((test.get("rows") or {}).get(crop), iso))
    out["level"] = ("none", "watch", "monitor", "warning")[lvl]
    out["reason"] = " ".join(say)
    return out


# ---------- files ----------
def _read(name, default=None):
    p = REF / name
    try:
        with (gzip.open if name.endswith(".gz") else open)(p, "rt", encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError, EOFError):
        if default is None:
            raise
        print(f"[WARN] perennial_stress: {name} unreadable")
        return default


def load():
    return {"calendar": _read("perennial_calendar.json"), "water": _read("perennial_water.json.gz"), "test": _read("perennial_test.json", {})}


def update_store(store, pentads, temps, floods, today):
    """Add what the scheduled run has read since: full months of rain, each month's lowest night, flood dates. True when changed.
    pentads: sat_rain_pentads.json.gz "pentads" {"2026_70": {cell: mm}}; temps: crop_temp_days.json; floods: {id: date}."""
    state = lambda: json.dumps([store.get("cold") or {}, store.get("unusual_flood") or {}, "flood" in store, len(next(iter(store["rain"].values()))), sum(x is None for v in store["rain"].values() for x in v[-6:])], sort_keys=True)   # noqa: E731
    before = state()
    n = len(next(iter(store["rain"].values())))
    for back in range(1, 7):         # a cell that missed one pentad gets its month as soon as the pentad is there
        y, m = divmod(FIRST + n - back, 12)
        keys = [f"{y}_{m * 6 + k}" for k in range(1, 7)]
        for c, v in store["rain"].items():
            if v[-back] is None and None not in (x := [(pentads.get(k) or {}).get(c) for k in keys]):
                v[-back] = round(sum(x))
    while True:                      # rain: the next month, when most cells have all six pentads
        y, m = divmod(FIRST + n, 12)
        keys = [f"{y}_{m * 6 + k}" for k in range(1, 7)]
        got = {c: sum(v) for c in store["rain"] if None not in (v := [(pentads.get(k) or {}).get(c) for k in keys])}
        if date(y, m + 1, 1) > today or len(got) < 0.8 * len(store["rain"]):
            break
        for c, v in store["rain"].items():
            v.append(round(got[c]) if c in got else None)
        n += 1
    if temps:
        at = {tuple(c): i for i, c in enumerate(temps["_meta"]["cells"])}
        for rid, row in store["regions"].items():
            i = at.get(tuple(row["t_cell"])) if row.get("t_cell") else None
            if i is None:
                continue
            low = store.setdefault("cold", {}).setdefault(rid, {})
            days = sorted(temps["days"])
            v = [temps["days"][d][1][i] for d in days]
            for k, d in enumerate(days):
                near = [x for x in (*v[max(0, k - 1):k], *v[k + 1:k + 2]) if x is not None]
                if v[k] is not None and any(abs(v[k] - x) <= SPIKE for x in near):
                    low[d[:7]] = min(low.get(d[:7], 99.0), v[k] / 10)
            for k in sorted(low)[:-30]:
                del low[k]
    store.pop("flood", None)         # until 2026-12-26: any water in the box, not more than usual
    log = store.setdefault("unusual_flood", {})
    for rid, d in (floods or {}).items():
        if rid in store["regions"]:
            log[rid] = sorted({*log.get(rid, []), d})
    for rid in list(log):
        log[rid] = [d for d in log[rid] if (today - date.fromisoformat(d)).days <= 30]
        if not log[rid]:
            del log[rid]
    return before != state()


def save_store(store):
    p = REF / "perennial_water.json.gz"
    tmp = p.with_suffix(".tmp")
    with open(tmp, "wb") as raw, gzip.GzipFile(fileobj=raw, mode="wb", mtime=0) as gz:
        gz.write(json.dumps(store, separators=(",", ":"), sort_keys=True).encode())
    tmp.replace(p)


_RUN = {}


def year_round(c):
    """The hook of the crop-level step (_crop_ladder.year_round). c: the dict build_crop_signals.main() makes for one region.
    Returns {level, reason, months_of_effect, phase, as_of, ...}, or None for a region this module does not know."""
    if c["crop"] not in CROPS:
        return None
    if _RUN.get("day") != c["today"]:            # once per run: read the files, add the new month, keep it
        refs = load()
        pentads = (_read("sat_rain_pentads.json.gz", {"pentads": {}}) or {}).get("pentads") or {}
        if update_store(refs["water"], pentads, c.get("temps"), {}, c["today"]):
            save_store(refs["water"])
        _RUN.update(day=c["today"], refs=refs)
    refs, sig = _RUN["refs"], c["sig"]
    if c["rid"] not in refs["water"]["regions"]:
        return None
    flood = sig.get("flood") or {}
    if flood.get("fired") and flood.get("unusual") and flood.get("as_of") and c["crop"] in FLOOD_CROPS:
        log = refs["water"].setdefault("unusual_flood", {})
        if flood["as_of"] not in log.get(c["rid"], []):
            log[c["rid"]] = sorted([*log.get(c["rid"], []), flood["as_of"]])
            save_store(refs["water"])
    vhi, rain = sig.get("vhi") or {}, sig.get("rain") or {}
    got = assess({"id": c["rid"], "iso": c["iso"], "crop": c["crop"], "lat": c["lat"]}, c["today"], refs, refs["water"].get("unusual_flood", {}).get(c["rid"]),
                 vhi.get("pct") if vhi.get("basis") == "observed" else None, rain.get("spi_30d") if rain.get("basis") == "observed" else None)
    wet = refs["water"].setdefault("long_flood", {})
    if got["reason"].startswith("Flood water") and got["level"] == "warning":
        if wet.get(c["rid"]) != got["as_of"]:
            wet[c["rid"]] = got["as_of"]
            save_store(refs["water"])
    elif wet.get(c["rid"]) and got["level"] in ("none", "watch", "monitor") and (c["today"] - date.fromisoformat(wet[c["rid"]])).days <= FLOOD_MEMORY:
        got = {**got, "level": "warning", "reason": f"Flood water stood near the crop for a week or more, until {wet[c['rid']]}. Killed plants do not come back this season. " + got["reason"]}
    return {**got, "months_of_effect": (got["months_hit"] or {}).get("text")}
