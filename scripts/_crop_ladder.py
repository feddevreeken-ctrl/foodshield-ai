"""The four rising steps of a crop level: Watch, Monitor, Warning, Alert. One module for the live run (build_crop_signals.py)
and the replay on past harvests (build_ladder_record.py), so the published record is the record of the rule on the page.

Route A: the chance of a poor harvest is tested for the crop and country (_harvest_chance.py). The steps follow the chance.
Route B: it is not. The steps follow readings of plants, water, heat and frost, and stop at Warning.
Route C: year-round crops, in their own module (year_round() below is the hook).
A read is the newest week of a month. A season is walked read by read, so a level needs no stored log.
"""
import math

STEPS = ("none", "watch", "monitor", "warning", "alert")
STATES = ("no_data", "not_in_season", "season_result", "winter_rest")      # no step: nothing to act on
LEVELS = [*STATES, *STEPS]                                  # rising; the page compares by this order
STEP = {n: i for i, n in enumerate(STEPS)}
WORD = {"none": "no flag", "watch": "Watch", "monitor": "Monitor", "warning": "Warning", "alert": "Alert"}
MEANING = {"watch": "One reading is unusual. Note it and look again.",
           "monitor": "The crop is under stress, not yet confirmed. Follow it at each update and ask the origin. Where the chance is not tested, it is an early sign and not a prediction.",
           "warning": "A loss is likely: two readings in a row say so, one says it strongly, or a killing frost passed. Check your cover and look for a second origin.",
           "alert": "A clearly poor harvest is likely, and two readings say so. Act before the harvest starts: cover, switch origin or reprice.",
           "none": "Readings are in, and they do not add up to a step. A single dry or wet month can still be named beside it.", "no_data": "No usable reading.",
           "not_in_season": "The crop is not in the field.", "winter_rest": "A winter crop at rest in the field, too cold to grow. Only a very dry start or very wet ground is read.", "season_result": "The harvest has started or is over. This is where the level stood, as an estimate of the result."}

# Route A. Chosen on the harvests of 1983-2012 (court of 2026-12-26), then looked at once on 2013-2024.
SIGNAL, SIGNAL_RATIO = 0.36, 1.5      # chance, and times the usual chance there
WATCH, WATCH_RATIO = 0.28, 1.2
DOUBT = 0.8       # bad plain readings give a Watch while the chance is above this part of usual: then 34-36 in 100 harvests were poor, usual 19 (630 seasons to 2012; 37-38 and 20 in 231 since). Under it 9-25 were.
ALERT = 0.55
ALONE = 3         # months before harvest from which one reading of 55% or more is enough: at 4 months 5 of 12 came true since 2013, at 1-3 months 14 of 17
UNDER = 0.04                          # a step is left only this far under its own line


def signal(p, u):
    return p >= SIGNAL and p >= SIGNAL_RATIO * u


def raw_a(read, prev):
    """Step of one read; prev = the read about four weeks earlier or None."""
    p, u = read[:2]
    if signal(p, u):
        sure, near = prev and signal(*prev[:2]), len(read) < 3 or read[2]       # near: within ALONE months of harvest
        # one reading of 55% or more there came true in 71 of 100 (76 seasons to 2012), a Warning by two readings in 57
        return (4 if sure else 3 if near else 2) if p >= ALERT else 3 if sure else 2
    return 1 if p >= WATCH and p >= WATCH_RATIO * u else 0


def line(step, u):
    base, ratio = {4: (ALERT, SIGNAL_RATIO), 3: (SIGNAL, SIGNAL_RATIO), 2: (SIGNAL, SIGNAL_RATIO), 1: (WATCH, WATCH_RATIO)}[step]
    return max(base, ratio * u)


def walk(reads, raw, stay, early=False):
    """Step after the last of `reads` (oldest first, None = not read). Up at once; down one step, after two reads in a row under
    it and when stay() no longer holds it. early: the newest read is under two weeks younger than the one before, so it is set
    against the one before that: two looks at one week's plants do not confirm each other."""
    step, lower = 0, []
    for i, r in enumerate(reads):
        if r is None:
            lower.append(False)
            continue
        back = 2 if early and i == len(reads) - 1 else 1
        now = raw(r, reads[i - back] if i >= back else None)
        lower.append(now < step)
        if now >= step:
            step = now
        elif i >= back and lower[i - back] and not stay(step, r):
            step = max(step - 1, now)
        if stay(None, r) is False:      # at or below the usual chance there is no step at all
            step = 0
    return step


def route_a(reads, here=True, early=False, before_harvest=True, lead=0):
    """reads: [(chance, usual chance) or None], oldest first, one a month. lead: months from the newest to the harvest. here: the crop has its own record in this country."""
    reads = [r and (r[0], r[1], lead + len(reads) - 1 - i <= ALONE) for i, r in enumerate(reads)]

    def stay(step, r):
        return r[0] > r[1] if step is None else r[0] > line(step, r[1]) - UNDER
    step = walk(reads, raw_a, stay, early)
    if step == 4 and not before_harvest:      # the harvest month itself never makes a new Alert
        step = 4 if walk(reads[:-1], raw_a, stay) == 4 else 3
    return min(step, 4 if here else 3)


# Route B. Each entry: first and last month before the harvest starts in which a loss of water or heat costs most yield, one
# month wider than the crop science says because calendars are monthly. "p": the first four months after planting instead.
KEY = {"wheat": (1, 4), "barley": (1, 4), "rye": (1, 4), "oats": (1, 4), "corn": (1, 3), "sorghum": (1, 3), "millet": (1, 3), "rice": (1, 3),
       "soybeans": (1, 4), "groundnuts": (1, 4), "beans": (1, 3), "peas": (1, 3), "lentils": (1, 3), "chickpeas": (1, 3), "cowpeas": (1, 3),
       "sunflower": (1, 3), "rapeseed": (1, 4), "cotton": (1, 5), "potatoes": (1, 4), "sugar_beet": (1, 5), "sweet_potatoes": "p", "yams": "p"}
# Crops that may reach Warning by this route. Millet, groundnuts, potatoes and sugar beet: it came true at least 1.5 times as often as
# usual in 20 or more past harvests (all years, ladder_record.json; the harvests to 2012 alone pick the same crops, apart from oats and peas with 7 and 18 cases). The others: the tested chance has skill for the crop, so this route
# only serves places or weeks without that chance; the replay holds no such Warning, so it is unproven there.
# Rice, cotton, beans, cowpeas, lentils, chickpeas, sweet potatoes and yams did not or have too few cases: they stop at Monitor.
SHOWN = {"wheat", "barley", "rye", "oats", "corn", "sorghum", "millet", "soybeans", "groundnuts", "peas", "sunflower", "rapeseed", "potatoes", "sugar_beet"}
IRRIGATED = 0.70                      # from this share of the crop's land on, rain and soil say nothing about its water
KC = {"planting": 0.5, "early": 0.8, "middle": 1.15, "filling": 0.9, "harvest": 0.5}   # crop water use against reference (FAO-56, rounded)


def in_key(crop, before_harvest, since_planting):
    k = KEY[crop]
    return 0 <= since_planting <= 3 if k == "p" else k[0] <= before_harvest <= k[1]


def et0(tmax, tmin, lat, month):
    """Reference water use, mm a day, from daily highs and lows (Hargreaves; FAO-56 equations 21 and 52)."""
    p, j = math.radians(lat), 30.4 * month - 15
    dr, de = 1 + 0.033 * math.cos(2 * math.pi * j / 365), 0.409 * math.sin(2 * math.pi * j / 365 - 1.39)
    ws = math.acos(max(-1.0, min(1.0, -math.tan(p) * math.tan(de))))
    ra = 24 * 60 / math.pi * 0.082 * dr * (ws * math.sin(p) * math.sin(de) + math.cos(p) * math.cos(de) * math.sin(ws))
    return max(0.0, 0.0023 * 0.408 * ra * ((tmax + tmin) / 2 + 17.8) * math.sqrt(max(tmax - tmin, 0)))


def dry_points(spi, mm, need):
    """A dry month: unusual for the place and less than the crop uses. A small rain in a wet month is not a shortage."""
    if spi is None or mm is None or mm >= need:
        return 0
    return 2 if spi <= -1.5 else 1 if spi <= -1 else 0


def plant_points(pct):
    return 0 if pct is None else 2 if pct <= 10 else 1 if pct <= 20 else 0


def raw_b(r, prev):
    """Step of one read of plain readings. r: plants (rank of plant health for the week, 0-100, or None), dry_now, dry_key (worst
    dry spell of the key months so far), hot, cold, wet (points 0-2), frost (True: a night that kills), humid, irrigated (0-1)."""
    veg = plant_points(r["plants"])
    if r["irrigated"] >= IRRIGATED:
        veg = veg if veg == 2 else 0
        r = {**r, "dry_now": 0, "dry_key": 0}
    hit = max(r["hot"], r["cold"])
    held = prev is not None and prev["plants"] is not None and prev["plants"] <= 20
    if r["frost"] or veg and held and (r["dry_key"] or hit) and veg + r["dry_key"] + hit >= 3:
        return 3
    # plants alone said nothing in humid climates (cloud, trees) or on irrigated land; rain alone said nothing anywhere while the plants looked normal
    if veg and (r["dry_now"] or hit or r["wet"]) or veg == 2 and not r["humid"] and r["irrigated"] < IRRIGATED:
        return 2
    return 1 if veg or r["dry_now"] or hit or r["wet"] else 0


def looks_bad(step, r):
    """Plain readings that earn a Watch where the tested chance gives none: a Monitor by route B, or a very dry month while the plants are
    in the lowest third (39 of 100 harvests poor in 96 seasons to 2012, 40 of 100 in 55 since; usual 20-22). Dry and hot with normal plants
    did not (25-27 of 100)."""
    return step >= 2 or bool(r) and r["irrigated"] < IRRIGATED and r["dry_now"] >= 2 and r["plants"] is not None and r["plants"] <= 35


def route_b(reads, crop, proven_country=True, planting=False, early=False):
    """reads: [dict for raw_b or None], oldest first."""
    step = walk(reads, raw_b, lambda step, r: None, early)
    return min(step, 3 if crop in SHOWN and proven_country and not planting else 2)


def year_round(c):
    """Route C, trees and other crops that stand all year: a shortage of water is set against the harvest it reaches months later
    (_perennial_stress.py). None for a region that module does not know."""
    import _perennial_stress      # here, because only the live run needs its files
    return _perennial_stress.year_round(c)


def _self_check():
    a = lambda *p, **k: STEPS[route_a([x if x is None else (x, 0.2) for x in p], **k)]   # noqa: E731
    assert [a(0.1), a(0.29), a(0.4), a(0.4, 0.4), a(0.4, 0.6), a(0.6)] == ["none", "watch", "monitor", "warning", "alert", "monitor"]
    assert a(0.4, 0.4, 0.34) == "warning" and a(0.4, 0.4, 0.3, 0.3) == "monitor" and a(0.4, 0.4, 0.15) == "none"   # slow down, but never above usual
    assert a(0.4, 0.6, early=True) == "monitor" and a(0.4, 0.3, 0.6, early=True) == "alert"
    assert a(0.4, 0.6, here=False) == "warning" and a(0.4, 0.6, before_harvest=False) == "warning" and a(0.4, 0.6, 0.6, before_harvest=False) == "alert"
    assert STEPS[route_a([(0.5, 0.4)])] == "watch" and route_a([(0.4, 0.4)]) == 0      # poor harvests are common there
    ok = {"plants": 50, "dry_now": 0, "dry_key": 0, "hot": 0, "cold": 0, "wet": 0, "frost": False, "humid": False, "irrigated": 0.0}
    b = lambda *r, crop="corn", **k: STEPS[route_b([{**ok, **x} for x in r], crop, **k)]   # noqa: E731
    dry = {"plants": 8, "dry_now": 2, "dry_key": 2}
    assert [b({}), b({"dry_now": 2, "dry_key": 2}), b(dry), b(dry, dry), b(dry, dry, crop="rice"), b(dry, dry, planting=True)] == ["none", "watch", "monitor", "warning", "monitor", "monitor"]
    assert b({"plants": 5, "irrigated": 0.9}) == "watch" and b({"dry_now": 2, "dry_key": 2, "irrigated": 0.9}) == "none" and b({"plants": 15, "irrigated": 0.9}) == "none" and b({"frost": True}) == "warning"
    assert dry_points(-2, 160, 140) == 0 and dry_points(-2, 60, 140) == 2 and dry_points(None, 0, 9) == 0
    assert 4 < et0(30, 18, 40, 7) < 7 and et0(5, -3, 52, 1) < 1


if __name__ == "__main__":
    _self_check()
    print("[OK] _crop_ladder self-check")
