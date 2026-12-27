"""_perennial_stress.py - the level of crops that stand all year: sugarcane, bananas, plantains, cassava, tea, cocoa, coffee, oil palm,
fruit trees, coconuts, cashews, dates, pineapples and strawberries.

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
  warning   a direct hit (frost), or a monitor for a crop in SUPPORTED: the crops where the test
            on national yields showed it (build_perennial_test.py -> data/ref/perennial_test.json)
  alert     never given: no test supports it
An Early sign and never more also follows from one of three readings of today, where the water balance gives no step (signs(), our choice, as one
odd reading gives annual crops an Early sign): the last 30 days extremely wet or extremely dry, or plants among the weakest 5% of years for two
months. The balance ends at the last full month and knows only shortage, so it is blind to all three. Tested 2026-12-26 on official national
yields of 1983-2024: none of the three came before a poor harvest more often than usual (12-14 of 100 against 12-13), so none may lead further.
Fruit (added 2026-12-26)
  water     the months that count run from the first month of bloom to the month before harvest. No fruit has a test that supports a Warning.
  frost     apples and pears: how far the buds are follows from the heat since 1 January (1 July in the south), and each stage has its own
            kill temperature. 10% of the buds killed gives an Early sign, half of them a Raised risk. Citrus: a freeze of the fruit gives an Early sign.
            Both count only where the 50 km grid shows such cold in at most 3 of 30 years. Tests: "cold" in perennial_calendar.json.
  dates     more than 50 mm of rain in 30 days while the fruit ripens gives an Early sign.
A missing reading never raises a level.
Not read: cyclone wind (bananas), water in canals and reservoirs, hot years (the need is a 30-year mean).
"""
from __future__ import annotations

import gzip
import json
from datetime import date, timedelta
from pathlib import Path

REF = Path(__file__).resolve().parent.parent / "data" / "ref"
CROPS = ("sugarcane", "bananas", "plantains", "cassava", "tea", "cocoa", "coffee", "palm_oil",
         "apples", "pears", "strawberries", "oranges", "lemons_limes", "grapefruit", "mangoes", "cashews", "coconuts", "pineapples", "dates")
LABEL = {"palm_oil": "oil palm", "lemons_limes": "lemons and limes"}
BLOOM_CROPS = ("apples", "pears")    # they rest in winter, and frost is read against the stage of the buds
FROM_BLOOM = {"apples", "pears", "oranges", "lemons_limes", "grapefruit", "mangoes"}      # the deciding months start at the cited bloom
KILL_WATCH, KILL_MONITOR = 0.1, 0.5  # share of the buds killed (our choice; 10% and 90% are the published points)
MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()
DAYS = (31, 28.25, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31)
FIRST = 1981 * 12                    # month number = year * 12 + month - 1
BASE = range(1991, 2021)
WATCH, MONITOR = (0.20, 0.05), (0.10, 0.10)   # (rank among 1991-2020, extra shortage as a share of the need)
DRIER_MM = 25                        # this much more shortage than usual, and half as much again, is named as drier than usual; it sets no level (our choice)
FAR = 0.20                           # a shortage this far beyond usual, in no year of 1991-2020 seen before, is a Raised risk without weak plants (our choice)
FLOOD_MEMORY = 90                    # days a long flood keeps its Early sign: killed plants do not come back when the water leaves (our choice)
MIN_SEEN = 0.5                       # share of the deciding months that must be over before they are judged (our choice)
MIN_HARVESTS = 3                     # crops cut every month: at least a quarter's harvest must be hit, else one odd window of many counts (our choice)
WET_SPI, WET_MM, DRY_SPI, DRY_MM, WEAK_PCT, WEAK_WEEKS = 2.0, 100, -2.0, 50, 5, 8      # signs(): one odd reading of today (our choice)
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
    if crop in FROM_BLOOM and cal.get("flower") and cal.get("main"):
        c["lag"] = [c["lag"][0], max(2, (cal["main"][0] - cal["flower"][0]) % 12)]
    if crop == "pineapples" and cal.get("main"):
        c["lag_from"] = "harvest_start"          # one season (India), not fruit in every month
    return c


def seasonal(rules, cal):
    """True when one harvest season is set by one run of months (coffee, sugarcane, fruit with a cited harvest)."""
    return rules["lag_from"] == "harvest_start" and 0 < len(cal.get("main") or []) < 10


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
    if cal.get("all_year") or crop in ("coconuts", "pineapples") and not hv:
        return "stands all year; picked in every month"
    if crop == "cassava":
        return "in the ground all year; fields of different ages"
    if crop == "tea":
        return "stands all year; winter rest now" if m in (cal.get("rest") or []) else "stands all year; leaf is being picked"
    if crop not in ("sugarcane", "cocoa", "coffee"):
        return fruit_phase(crop, cal, m)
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


def fruit_phase(crop, cal, m):
    hv, fl = cal.get("main") or [], cal.get("flower") or []
    bits = [w for w, on in (("in bloom", m in fl), ("being picked", m in hv)) if on]
    if not bits and hv:
        to = (hv[0] - m) % 12
        rest = crop in BLOOM_CROPS and (to > (hv[0] - fl[0]) % 12 if fl else to > 5)
        bits.append("winter rest" if rest else "fruit growing" if fl and to < (hv[0] - fl[0]) % 12 else "between two harvests")
    head = "stands for years" if crop != "strawberries" else "grown for one or a few seasons"
    return f"{head}; {' and '.join(bits)} now" if bits else f"{head}; no cited harvest months for this country"


# ---------- frost in bloom ----------
def bloom_kill(days, lim):
    """The worst night of one season: (share of the buds killed, ISO day, C, heat so far) or None while no night reached 10%.
    days: [(ISO day, max C, min C)] from the start of the season; lim: doc["cold"][crop]."""
    def at(x, ys):
        xs = lim["bloom_heat_f"]
        k = 0 if x < xs[1] else 1
        return ys[k] + (ys[k + 1] - ys[k]) * (x - xs[k]) / (xs[k + 1] - xs[k])
    heat, worst = 0.0, None
    for day, hi, lo in days:
        heat += 1.8 * max(0.0, (hi + lo) / 2 - 5)
        if heat < lim["bloom_heat_f"][0]:
            continue
        if heat > lim["bloom_heat_f"][-1]:
            break
        some, most, f = at(heat, lim["kill10_f"]), at(heat, lim["kill90_f"]), lo * 1.8 + 32
        dead = 0.0 if f > some else min(0.9, 0.1 + 0.8 * (some - f) / (some - most))
        if dead >= KILL_WATCH and (not worst or dead > worst[0]):
            worst = (round(dead, 2), day, round(lo, 1), round(heat))
    return worst


def season_start(today, south):
    """The day the heat count of the running or last bloom season began."""
    return date(today.year if today.month >= 7 else today.year - 1, 7, 1) if south else date(today.year, 1, 1)


def bloom_harvest(start, cal):
    """(first, last) month of the harvest that follows a season that began at `start`."""
    s, hv = start.year * 12 + start.month - 1, cal.get("main")
    if not hv:
        return s + 7, s + 9                  # no cited months: 7 to 9 months after the winter count starts (our choice)
    a = s + (hv[0] - start.month) % 12
    return a, a + len(hv) - 1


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


def watered(doc, crop, iso, irr, missed, rid=None):
    """Why the shortage of rain does not count here, or None."""
    if crop == "sugarcane" and (irr or 0) >= 0.7:
        return f"About {round(100 * irr)}% of the cane here is irrigated, so local rain is not scored. Canals and reservoirs are not read."
    own = doc["watered"].get(rid) or doc["watered"].get(f"{iso}|{crop}")      # a region's own line goes before that of its country
    if own:
        if own.get("rain_off"):
            return "These fields lie in a dry valley and are irrigated. The rain reading is a 280 km cell that also covers wetter land, so it is not scored."
        known = own.get("url")
        return ("Most fields here are irrigated in the dry season, so" if known else "We assume these fields are irrigated (no source on file), so") + " rain counts for a watch at most."
    if missed is not None and missed > 0.5:
        return "Over a whole normal year rain covers under half of what this crop needs, so it is probably irrigated or our rain reading is too low here. A lack of rain is not scored."
    return None


def frost(doc, crop, cal, cold, now, usual=0):
    """The newest frost that still weighs on a coming harvest: {month, c, limit, first, last} or None. cold = {"YYYY-MM": lowest C};
    usual: in how many of the years 1991-2020 the grid passed the line of a fruit crop here."""
    lim = doc["cold"].get(crop)
    if not lim or not cold or crop in BLOOM_CROPS or (lim.get("step") and usual > doc["frost_rare_years"]):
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
            n, a = len(cal["main"]), (y - 1) * 12 + cal["main"][0] - 1     # from last year on: a January frost falls in a harvest that began in autumn
            if crop == "coffee":     # a frost kills the wood that would flower next: the harvest after the present one
                while a <= i:
                    a += 12
            else:
                while a + n - 1 < i:
                    a += 12
                if a - i > (2 if lim.get("step") else 3):      # citrus hangs nearly ripe for two months before picking (our choice)
                    continue         # just cut: a freeze then finds stubble, not cane (our choice: three months before the harvest)
            b = a + n - 1
        else:
            a, b = i, i + 3          # no cited harvest months: frozen cane has to be cut soon (our choice)
        if b >= now:
            return {"month": i, "c": cold[key], "limit_c": line, "first": max(a, now), "last": b}
    return None


def untested(row, iso):
    """Why a shortage stops at Raised risk for this crop, from the test on past harvests."""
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
            dry = watered(doc, crop, iso, row.get("irrigated"), normal_share_missed(miss, need), rid)
            seen = [(step(w), h, w) for h in windows(rules, cal, now) if (w := read_window(miss, need, h[2], h[3], last))]
            out["as_of"] = end.isoformat()
            gap = [h for h in windows(rules, cal, now) if h[2] <= last and None in rain[max(0, h[2] - FIRST):min(h[3], last) + 1 - FIRST]]
            if not seen and gap:
                return {**out, "level": "no_data", "reason": "A month of rain is missing for this place, so its water cannot be judged yet."}
            if not seen:
                out["resting"] = "winter rest" in out["phase"]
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
                nums = f"rain and soil water fell {round(w['short_mm'])} mm short of the {round(w['need_mm'])} mm the {word} {'need' if word.endswith('s') else 'needs'}; {'none is usual' if round(w['usual_mm']) == 0 else str(round(w['usual_mm'])) + ' mm short is usual'}"
                if lvl:
                    hit = (max(now + late, min(x[0][0] for x in hits)), max(x[0][1] for x in hits))
                    n = round(w["rank"] * w["years"])
                    say.append(f"{months}: {nums}. " + ("No year in 1991-2020 was as dry in these months." if n == 0 else f"Only {n} of {w['years']} years in 1991-2020 {'was' if n == 1 else 'were'} as dry or drier in these months."))
                    if now > last and spi is not None and spi >= 0:
                        say.append("Rain in the last 30 days was normal or better, but the months before it already set this harvest.")
                elif top and dry:
                    say.append(f"Rain was short. {months}: {nums}.")
                else:
                    more = w["short_mm"] - w["usual_mm"] >= DRIER_MM and w["short_mm"] >= 1.5 * w["usual_mm"]
                    say.append(f"{'Drier than usual, but not rare enough for a level' if more else 'No unusual water shortage'}" + (f". {months}: {nums}." if round(w["short_mm"]) else f" in {months}: the {word} got the water {'they need' if word.endswith('s') else 'it needs'}."))
                if dry:
                    say.append(dry)
                elif deep and out["tested"]:
                    lvl = 3
    cold = {}
    for k in [rid, *(((doc["cold"].get(crop) or {}).get("also_read") or {}).get(rid) or [])]:
        for m, v in ((store.get("cold") or {}).get(k) or {}).items():
            cold[m] = min(v, cold.get(m, v))
    f = frost(doc, crop, cal, cold, now, (row or {}).get("frost_years") or 0)
    if f:
        cap = doc["cold"][crop].get("step", 3)
        if cap >= lvl:
            lvl, hit = cap, (f["first"], f["last"])
        out["frost"] = {"month": f"{f['month'] // 12}-{f['month'] % 12 + 1:02d}", "min_c": f["c"], "limit_c": f["limit_c"]}
        say.insert(0, f"Frost: {f['c']:g} C in {mon(f['month'])} in the 50 km grid cell. {word.capitalize()} {'are' if word.endswith('s') else 'is'} harmed at {f['limit_c']:g} C."
                   + (" The grid is coarse and growers can heat or water their groves, so it stops at Early sign." if cap == 1 else ""))
        out["as_of"] = max(out["as_of"] or "", min(today.isoformat(), f"{f['month'] // 12}-{f['month'] % 12 + 1:02d}-28"))
    b = (store.get("bloom") or {}).get(rid)
    if b and b.get("share") and ((row or {}).get("frost_years") or 0) <= doc["frost_rare_years"]:
        first, end_ = bloom_harvest(date.fromisoformat(b["start"]), cal)
        if end_ >= now:
            up = 2 if b["share"] >= KILL_MONITOR else 1
            if up >= lvl:
                lvl, hit = up, (max(first, now), end_)
            out["frost"] = {"month": b["day"][:7], "min_c": b["c"], "limit_c": doc["cold"][crop]["limit_c"], "buds_killed_pct": round(100 * b["share"])}
            say.insert(0, f"Frost near bloom: {b['c']:g} C on {b['day']} in the 50 km grid cell. At that stage of the buds such a night kills about {round(100 * b['share'])}% of them. Growers can protect orchards, and the grid does not show that.")
            out["as_of"], out["resting"] = max(out["as_of"] or "", b["day"]), False
    days = sorted(flood or [])
    if days and crop in FLOOD_CROPS and spi is not None and spi >= FLOOD_SPI and (today - date.fromisoformat(days[-1])).days <= 10:
        first = next(d for d in days if (date.fromisoformat(days[-1]) - date.fromisoformat(d)).days <= 21)
        long = (date.fromisoformat(days[-1]) - date.fromisoformat(first)).days >= FLOOD_DAYS
        if long:                     # one sighting is a hazard beside the level (_hazard_ladder.py); water that stays kills the roots
            if lvl < 1:              # an Early sign at most (27 Dec 2026): after past floods harvests were no poorer than usual (_hazard_ladder.TESTED)
                lvl, hit = 1, (now, now + (11 if crop == "cassava" else 9))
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
        say.append("One reading only, so it stops at Early sign.")
    if lvl == 2:
        say.append("Not a warning: " + untested((test.get("rows") or {}).get(crop), iso))
    out["level"] = "winter_rest" if out.pop("resting", False) and not lvl else ("none", "watch", "monitor", "warning")[lvl]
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


def update_store(store, pentads, temps, floods, today, limits=None):
    """Add what the scheduled run has read since: full months of rain, each month's lowest night, flood dates. True when changed.
    pentads: sat_rain_pentads.json.gz "pentads" {"2026_70": {cell: mm}}; temps: crop_temp_days.json; floods: {id: date};
    limits: "cold" of perennial_calendar.json, for frost in bloom."""
    state = lambda: json.dumps([store.get("cold") or {}, store.get("bloom") or {}, store.get("unusual_flood") or {}, "flood" in store, len(next(iter(store["rain"].values()))), sum(x is None for v in store["rain"].values() for x in v[-6:])], sort_keys=True)   # noqa: E731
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
            if row.get("bloom"):
                start = season_start(today, row["south"])
                hi = [temps["days"][d][0][i] for d in days]
                run = [(d, hi[k] / 10, v[k] / 10) for k, d in enumerate(days) if d >= start.isoformat() and None not in (hi[k], v[k])
                       and any(x is not None and abs(v[k] - x) <= SPIKE for x in (*v[max(0, k - 1):k], *v[k + 1:k + 2]))]
                if run and run[0][0] <= (start + timedelta(days=10)).isoformat() and len(run) >= 0.9 * ((date.fromisoformat(days[-1]) - start).days + 1):     # else the heat count is short: keep what is on file
                    worst = bloom_kill(run, limits[row["bloom"]])
                    store.setdefault("bloom", {})[rid] = {"start": start.isoformat(), **(dict(zip(("share", "day", "c", "heat"), worst)) if worst else {})}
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


WET_HARM = {None: "knock off flowers, spread rot and stop the picking", "sugarcane": "stop the cutting and lower the sugar in the cane", "cassava": "rot the roots", "palm_oil": "stop the picking and the transport",
            "bananas": "drown roots and spread leaf disease", "plantains": "drown roots and spread leaf disease", "tea": "slow the leaves and stop the picking"}


def signs(rain, vhi, word, crop=""):
    """Why today's readings earn an Early sign by themselves: [(side, sentence)]."""
    out, spi, mm, usual = [], rain.get("spi_30d"), rain.get("mm_30d"), rain.get("normal_mm_30d")
    if rain.get("basis") == "observed" and None not in (spi, mm, usual):
        if spi >= WET_SPI and mm - usual >= WET_MM:
            out.append(("wet", f"Far more rain than usual: {round(mm)} mm in the last 30 days, {round(usual)} mm is normal. Such rain can {WET_HARM.get(crop, WET_HARM[None])}."))
        if spi <= DRY_SPI and usual - mm >= DRY_MM:
            out.append(("dry", f"Far less rain than usual: {round(mm)} mm in the last 30 days, {round(usual)} mm is normal."))
    pct = vhi.get("pct")
    if vhi.get("basis") == "observed" and pct is not None and pct <= WEAK_PCT and (vhi.get("weeks_below_p20") or 0) >= WEAK_WEEKS:
        out.append(("plants", f"Crops and plants in this area look weaker than in almost any year since 1982, for {vhi['weeks_below_p20']} weeks now. The reading covers all farmland, not only {word}."))
    return out


def dry_counts(doc, region, today, got):
    """False where a short dry spell says nothing: irrigated fields, and a one-season crop in a month that does not set a coming harvest (picking, ripening)."""
    if (got.get("water") or {}).get("watered"):
        return False
    cal = entry(doc, region["crop"], region["iso"], region["id"], region["lat"])
    rules, now = crop_rules(doc, region["crop"], cal), today.year * 12 + today.month - 1
    return not seasonal(rules, cal) or any(a <= now <= b for _h, _e, a, b in windows(rules, cal, now))


def with_signs(got, found):
    """got with an Early sign where only today's readings call for one. The reason of the water balance follows the new sentence."""
    if got["level"] not in ("none", "no_data") or not found:             # a resting tree (winter_rest) is not judged on today's weather
        return got
    text = " ".join(t for _s, t in found) + " One reading only, and past harvests do not show that a poor crop follows, so it stops at Early sign."
    return {**got, "level": "watch", "sign": found[0][0], "reason": f"{text} {got['reason']}"}


def year_round(c):
    """The hook of the crop-level step (_crop_ladder.year_round). c: the dict build_crop_signals.main() makes for one region.
    Returns {level, reason, months_of_effect, phase, as_of, ...}, or None for a region this module does not know."""
    if c["crop"] not in CROPS:
        return None
    if _RUN.get("day") != c["today"]:            # once per run: read the files, add the new month, keep it
        refs = load()
        pentads = (_read("sat_rain_pentads.json.gz", {"pentads": {}}) or {}).get("pentads") or {}
        if update_store(refs["water"], pentads, c.get("temps"), {}, c["today"], refs["calendar"]["cold"]):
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
    if got["reason"].startswith("Flood water") and got["level"] in ("watch", "monitor", "warning"):
        last = max(refs["water"]["unusual_flood"][c["rid"]])
        if wet.get(c["rid"]) != last:
            wet[c["rid"]] = last
            save_store(refs["water"])
    elif wet.get(c["rid"]) and got["level"] in ("none", "watch", "monitor") and (c["today"] - date.fromisoformat(wet[c["rid"]])).days <= FLOOD_MEMORY:
        got = {**got, "level": "watch" if got["level"] == "none" else got["level"], "reason": f"Flood water stood near the crop for a week or more, until {wet[c['rid']]}. Killed plants do not come back this season. " + got["reason"]}
    found, ripe = signs(rain, vhi, LABEL.get(c["crop"], c["crop"]), c["crop"]), refs["calendar"]["ripening_rain"].get(c["crop"])
    if ripe and c["today"].month in ripe["months"] and rain.get("basis") == "observed" and (rain.get("mm_30d") or 0) > ripe["mm_30d"]:
        found.insert(0, ("wet", f"{round(rain['mm_30d'])} mm of rain in the last 30 days while the {c['crop']} ripen. More than {ripe['mm_30d']} mm in a ripening month spoils fruit."))
    if not dry_counts(refs["calendar"], {"id": c["rid"], "iso": c["iso"], "crop": c["crop"], "lat": c["lat"]}, c["today"], got):
        found = [x for x in found if x[0] != "dry"]
    got = with_signs(got, found)
    return {**got, "months_of_effect": (got["months_hit"] or {}).get("text")}
