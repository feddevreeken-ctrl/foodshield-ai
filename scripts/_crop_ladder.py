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
           "monitor": "The risk is up, by stressed plants or by an El Niño that has hurt this crop before. Follow it at each update and ask the origin. Where the chance is tested, about 1 in 3 such harvests was poor. Where it is not, it is an early sign and not a prediction.",
           "warning": "A poor harvest is much more likely than usual: where the chance is tested, more than half of all past Warnings, taken together, ended in one. Or a killing frost passed, or a fall of 20% or more in the harvest, or in what growers deliver to port, was reported where our own reading is bad too; neither of these is tested. Check your cover and look for a second origin.",
           "alert": "A clearly poor harvest is likely, and two separate signs say so. If you buy from here, look at your cover and at other origins now.",
           "none": "Readings are in, and they do not add up to a step. A dry month or a run of hot days can still be named beside it.", "no_data": "No usable reading.",
           "not_in_season": "The crop is not in the field.", "winter_rest": "A winter crop or a fruit tree at rest, too cold to grow. For a winter crop only a very dry start or very wet ground is read.", "season_result": "The season is closed. This is where the level stood, as an estimate of the result."}

# Route A. The lines were chosen on the harvests of 1983-2012 and then set against 2013-2024 (build_ladder_record.py). They are set to
# miss fewer poor harvests: a Warning comes true about twice as often as usual there, not always.
# 2026-12-26: Warning went from 33% to 27%, Monitor from 27% to 23%, Watch from 23% to 20%. To 2012 a chance of 27-33% came true 1.7 times
# as often as usual, 23-27% 1.6 times, 19-23% 1.1 times.
LINES = {4: (0.50, 1.8), 3: (0.27, 1.3), 2: (0.23, 1.2), 1: (0.20, 1.1)}      # step: chance, and times the usual chance there
WITNESS = (0.33, 1.4)                 # what each of the two signs of an Alert must reach
DOUBT = 0.8       # bad plain readings give a Watch while the chance is above this part of usual (looks_bad)
UNDER = 0.04                          # a step is left only this far under its own line
FIRM, CLEAR = 0.35, 0.45              # a Warning needs FIRM with a cause beside it (short rain, heat or a proven El Nino), or CLEAR by itself: firm()


def over(step, p, u):
    return p >= LINES[step][0] and p >= LINES[step][1] * u


def witness(p, u):
    return p >= WITNESS[0] and p >= WITNESS[1] * u


def raw_a(read, prev):
    """Step of one read; prev = the read about four weeks earlier or None. read: (chance, usual chance[, chance from the plants alone
    where El Nino is counted in]). An Alert needs two witnesses: the plants themselves over the WITNESS line, and beside them the read
    before or an El Nino. Plants and El Nino together: 70-84 of 100 poor to 2012, 62-79 since; El Nino with normal plants 40-43 to 2012."""
    p, u, plants = (*read, read[0])[:3]
    if over(4, p, u) and witness(plants, u) and (len(read) > 2 or prev and witness(*prev[:2])):
        return 4
    return next((n for n in (3, 2, 1) if over(n, p, u)), 0)


def firm(step, p, cause, u=0.0, earlier=()):
    """A Warning on the chance alone came true in 41 of 100 cases, hardly more than a Monitor should. With rain short in the deciding months
    (or heat) and 35%, or with 45% or more, it was 62 of 100 in 1983-2012 and 61-62 in 2013-2024. The others are a Monitor (2026-12-26).
    earlier: this season's reads before this one. A Warning once given stands while the chance is still 1.3 times the usual one: of those
    that would have dropped to Monitor, 46 of 100 ended poor to 2012 and 48 in 2013-2024 (usual 20 and 23; other Monitors 33 and 33)."""
    ok = lambda x, why: x >= CLEAR or why and x >= FIRM   # noqa: E731
    if step not in (2, 3):
        return step
    stood = p >= LINES[3][1] * u and any(r and over(3, *r[:2]) and ok(r[0], cause or len(r) > 2) for r in earlier)
    return 3 if step == 3 and ok(p, cause) or stood else 2


def line(step, u):
    return max(LINES[step][0], LINES[step][1] * u)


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


def route_a(reads, here=True, early=False, before_harvest=True):
    """reads: [what raw_a() reads, or None], oldest first, one a month. here: the crop has its own record in this country."""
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
# A Monitor by plain readings, all past harvests together: in these crops a poor harvest was no more common after one than usual (under 1.1 times:
# sorghum 21 of 100 against 25, wheat 10 against 18, groundnuts 25 against 28, sugar beet 15 against 14, maize 26 against 24, soybeans 21 against 21,
# rapeseed 9 against 25, sweet potatoes 9 against 21). There such readings stop at Watch, until they reach a Warning or a second kind of sign agrees.
MONITOR_UNPROVEN = {"sorghum", "wheat", "groundnuts", "sugar_beet", "corn", "soybeans", "rapeseed", "sweet_potatoes"}
NINO_MONTHS = 6                       # El Nino is read up to this long before harvest
IRRIGATED = 0.70                      # from this share of the crop's land on, rain and soil say nothing about its water
KC = {"planting": 0.5, "early": 0.8, "middle": 1.15, "filling": 0.9, "harvest": 0.5}   # crop water use against reference (FAO-56, rounded)


def in_key(crop, before_harvest, since_planting):
    k = KEY.get(crop, (1, 3))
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
    # a dry month over plants that are read and look normal came before a poor harvest no more often than usual (15 of 100, usual 18, one
    # month before harvest): it is named, not a step. At planting there is no crop to look at yet, so there it stays a Watch.
    dry = r["dry_now"] and (r["plants"] is None or r["plants"] <= 20 or r.get("sowing"))
    return 1 if veg or dry or hit or r["wet"] else 0


def looks_bad(step, r):
    """Plain readings that earn a Watch where the tested chance gives none: a Monitor by route B, or a very dry month while the plants are
    in the lowest third (39 of 100 harvests poor in 96 seasons to 2012, 40 of 100 in 55 since; usual 20-22). Dry and hot with normal plants
    did not (25-27 of 100)."""
    return step >= 2 or bool(r) and r["irrigated"] < IRRIGATED and r["dry_now"] >= 2 and r["plants"] is not None and r["plants"] <= 35


def route_b(reads, crop, proven_country=True, planting=False, early=False):
    """reads: [dict for raw_b or None], oldest first."""
    step = walk(reads, raw_b, lambda step, r: None, early)
    return min(step, 3 if crop in SHOWN and proven_country and not planting else 2)


def plain_monitor(step, crop):
    """A Monitor that rests on plain readings alone, for the crops where it proved nothing, is a Watch."""
    return 1 if step == 2 and crop in MONITOR_UNPROVEN else step


def nino_step(step, months, irrigated, clear=False, own=True):
    """El Nino as a second witness where its harm is proven (build_enso_shift.py) and this crop or month has no tested chance. Alone: a
    Monitor. With stressed plants: a Warning. Up to four months ahead a Watch is stress enough. Further ahead no plant can be
    read yet: there the record of such years counts itself, and a Warning follows where it is over the Warning line (clear).
    own: this crop itself was hurt in such years there (_enso_shift.own). With it, El Nino alone: 39 of 100 poor in 1983-2012 and 38 in 2013-2024, usual
    27-29. Without it 27 and 17, usual 29-30: then an El Nino moves nothing (2026-12-26)."""
    if not own or irrigated >= IRRIGATED or not 1 <= months <= NINO_MONTHS or step >= 3:
        return step
    return 3 if step == 2 or (clear if months > 4 else step == 1) else 2


def year_round(c):
    """Route C, trees and other crops that stand all year: a shortage of water is set against the harvest it reaches months later
    (_perennial_stress.py). None for a region that module does not know."""
    import _perennial_stress      # here, because only the live run needs its files
    return _perennial_stress.year_round(c)


def _self_check():
    a = lambda *p, **k: STEPS[route_a([x if x is None else (x, 0.2) for x in p], **k)]   # noqa: E731
    assert [a(0.1), a(0.23), a(0.25), a(0.4), a(0.4, 0.6), a(0.6)] == ["none", "watch", "monitor", "warning", "alert", "warning"]
    assert a(0.4, 0.4, 0.3) == "warning" and a(0.4, 0.4, 0.22, 0.22) == "monitor" and a(0.4, 0.4, 0.15) == "none"   # slow down, but never above usual
    assert a(0.4, 0.6, early=True) == "warning" and a(0.4, 0.3, 0.6, early=True) == "alert"
    assert a(0.4, 0.6, here=False) == "warning" and a(0.4, 0.6, before_harvest=False) == "warning" and a(0.4, 0.6, 0.6, before_harvest=False) == "alert"
    assert [STEPS[route_a([x])] for x in ((0.6, 0.2, 0.4), (0.6, 0.2, 0.3))] == ["alert", "warning"]      # plants and El Nino; El Nino with normal plants
    assert STEPS[route_a([(0.5, 0.4)])] == "monitor" and route_a([(0.4, 0.4)]) == 0      # poor harvests are common there
    ok = {"plants": 50, "dry_now": 0, "dry_key": 0, "hot": 0, "cold": 0, "wet": 0, "frost": False, "humid": False, "irrigated": 0.0}
    b = lambda *r, crop="corn", **k: STEPS[route_b([{**ok, **x} for x in r], crop, **k)]   # noqa: E731
    dry = {"plants": 8, "dry_now": 2, "dry_key": 2}
    assert b({"dry_now": 2, "plants": None}) == b({"dry_now": 2, "sowing": True}) == "watch"
    assert [firm(3, 0.36, True), firm(3, 0.36, False), firm(3, 0.45, False), firm(3, 0.3, True), firm(4, 0.5, False)] == [3, 2, 3, 2, 4]
    assert [b({}), b({"dry_now": 2, "dry_key": 2}), b(dry), b(dry, dry), b(dry, dry, crop="rice"), b(dry, dry, planting=True)] == ["none", "none", "monitor", "warning", "monitor", "monitor"]
    assert b({"plants": 5, "irrigated": 0.9}) == "watch" and b({"dry_now": 2, "dry_key": 2, "irrigated": 0.9}) == "none" and b({"plants": 15, "irrigated": 0.9}) == "none" and b({"frost": True}) == "warning"
    assert [nino_step(*x, 0.0) for x in ((0, 6), (1, 3), (1, 5), (2, 6), (3, 2), (0, 8))] == [2, 3, 2, 3, 3, 0] and nino_step(1, 3, 0.9) == 1
    assert dry_points(-2, 160, 140) == 0 and dry_points(-2, 60, 140) == 2 and dry_points(None, 0, 9) == 0
    assert 4 < et0(30, 18, 40, 7) < 7 and et0(5, -3, 52, 1) < 1


if __name__ == "__main__":
    _self_check()
    print("[OK] _crop_ladder self-check")
