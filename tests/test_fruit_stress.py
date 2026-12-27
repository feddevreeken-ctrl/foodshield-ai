"""Common-sense cases for fruit, nuts and other crops added on 2026-12-26 (scripts/_perennial_stress.py). Run: python3 tests/test_fruit_stress.py"""
import copy
import json
import sys
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import _crop_regions as CR  # noqa: E402
import _perennial_stress as PS  # noqa: E402

DOC = PS._read("perennial_calendar.json")
FRUIT = [c for c in PS.CROPS[8:]]
WET = [150] * 12


def refs(months=551, year=WET, **kw):
    rain = [round(year[i % 12] * (0.94 + 0.02 * ((i // 12) % 7))) for i in range(months)]
    return {"calendar": DOC, "water": {"regions": {"x": {"cell": 1, "et0": [3.5] * 12, **kw}}, "rain": {"1": rain}}, "test": {"supported": [], "rows": {}}}


def at(r, crop, iso, day=date(2026, 12, 20), lat=40.0, **kw):
    return PS.assess({"id": "x", "iso": iso, "crop": crop, "lat": lat}, day, r, **kw)


# a normal year gives no flag, for every new crop in every country on file; apples and pears rest in winter
for crop, iso in sorted(CR.SOURCING_PAIRS):
    if crop in FRUIT:
        got = at(refs(), crop, iso)
        assert got["level"] in ("none", "winter_rest"), (crop, iso, got)
        assert got["level"] == "none" or crop in PS.BLOOM_CROPS
        assert "None" not in got["reason"] and got["phase"], (crop, iso, got)
assert at(refs(), "apples", "POL")["level"] == "winter_rest", "Polish apple trees rest in December"
assert "winter rest" in at(refs(), "apples", "POL")["phase"]
assert "in bloom" in PS.phase("apples", DOC["calendar"]["apples"]["POL"], 5, DOC)

# a dry summer after bloom is read for the harvest of that autumn, and not for a tree in winter rest
for mm, want in ((55, "watch"), (5, "monitor")):       # far beyond any year on file, rain alone gives a Raised risk, as for the older crops
    r = refs(551 + 12)
    for m in (5, 6, 7, 8):
        r["water"]["rain"]["1"][2026 * 12 + m - 1 - PS.FIRST] = mm
    got = at(r, "apples", "POL", date(2026, 9, 5), 52.0, plants=60, upto=2026 * 12 + 7)
    assert got["level"] == want and got["months_hit"]["text"] == "Sep-Oct 2026", got
assert at(r, "apples", "POL", date(2026, 12, 20), 52.0, upto=2026 * 12 + 10)["level"] == "winter_rest", "the crop is in"

# no fruit gets a Warning from a lack of rain, frost or both: no test supports it
for crop, iso in sorted(CR.SOURCING_PAIRS):
    if crop in FRUIT:
        q = refs(551, frost_years=0)
        q["water"]["rain"]["1"] = [x if i < 551 - 14 else 0 for i, x in enumerate(q["water"]["rain"]["1"])]
        q["water"]["cold"] = {"x": {"2026-12": -9.0, "2026-07": -9.0}}
        assert at(q, crop, iso, plants=2)["level"] in ("none", "watch", "monitor", "winter_rest"), (crop, iso)

# a dry valley inside a wet grid cell: the rain there is not scored at all
r = refs()
r["water"]["rain"]["1"] = [x if i < 551 - 14 else 0 for i, x in enumerate(r["water"]["rain"]["1"])]
r["water"]["regions"]["per-mangoes-lambayequ"] = r["water"]["regions"]["x"]
got = PS.assess({"id": "per-mangoes-lambayequ", "iso": "PER", "crop": "mangoes", "lat": -6.0}, date(2026, 12, 20), r)
assert got["level"] == "none" and "not scored" in got["reason"], got

# frost in bloom: the same night harms open flowers, not closed buds
LIM = DOC["cold"]["apples"]


def spring(cold_day, low, warm=9.0):
    d0 = date(2026, 1, 1)
    return [((d0 + timedelta(k)).isoformat(), 2.0 if k < 60 else 15.0, (low if (d0 + timedelta(k)).isoformat() == cold_day else -4.0 if k < 60 else warm - 5)) for k in range(200)]


assert PS.bloom_kill(spring("2026-02-10", -12), LIM) is None, "a tree in rest stands -12 C"
early, late = PS.bloom_kill(spring("2026-03-14", -4), LIM), PS.bloom_kill(spring("2026-04-24", -4), LIM)
assert early is None and late and late[0] >= 0.8, (early, late)
assert PS.bloom_kill(spring("2026-04-24", -1.5), LIM) is None, "-1.5 C kills under 10% of open flowers"
assert PS.bloom_kill(spring("2026-07-15", -4), LIM) is None, "the count ends three weeks after petal fall"

# the level that follows from it, and when it ends
for share, want in ((0.2, "watch"), (0.7, "monitor")):
    r = refs(551 + 12, frost_years=1)
    r["water"]["bloom"] = {"x": {"start": "2026-01-01", "share": share, "day": "2026-04-27", "c": -2.9, "heat": 410}}
    got = at(r, "apples", "POL", date(2026, 5, 20), 52.0, upto=2026 * 12 + 3)
    assert got["level"] == want and got["months_hit"]["text"] == "Sep-Oct 2026" and "buds" in got["reason"], got
    assert at(r, "apples", "POL", date(2026, 12, 20), 52.0, upto=2026 * 12 + 10)["level"] == "winter_rest"
    r["water"]["regions"]["x"]["frost_years"] = 20
    assert at(r, "apples", "POL", date(2026, 5, 20), 52.0, upto=2026 * 12 + 3)["level"] == "none", "cold that comes most years there says little"

# the south counts from July, and its harvest falls in the next year
assert PS.season_start(date(2026, 12, 26), True) == date(2026, 7, 1) and PS.season_start(date(2027, 3, 1), True) == date(2026, 7, 1)
assert PS.bloom_harvest(date(2026, 7, 1), DOC["calendar"]["apples"]["ARG"]) == (2027 * 12 + 1, 2027 * 12 + 3)

# citrus: a freeze counts while fruit hangs, only where it is rare, and never beyond Early sign
r = refs(frost_years=1)
r["water"]["cold"] = {"x": {"2026-12": -3.0}}
assert at(r, "oranges", "ESP")["level"] == "watch"
r["water"]["regions"]["x"]["frost_years"] = 16
assert at(r, "oranges", "ESP")["level"] == "none"
r = refs(frost_years=1)
r["water"]["cold"] = {"x": {"2026-12": -3.0}}
assert at(r, "oranges", "BRA", lat=-22.0)["level"] == "watch" and at(r, "oranges", "ZAF", lat=-25.0)["level"] == "none", "Brazil still picks in December, South Africa does not"

# a January freeze falls in the harvest that began in autumn; two months before picking it counts too
for crop, iso, lat, month, day in (("oranges", "ESP", 39.0, "2027-01", date(2027, 1, 20)), ("lemons_limes", "ITA", 37.0, "2027-01", date(2027, 1, 20)),
                                   ("oranges", "MAR", 34.0, "2026-11", date(2026, 11, 20))):
    r = refs(frost_years=1)
    r["water"]["cold"] = {"x": {month: -5.0}}
    got = at(r, crop, iso, day, lat)
    assert got["level"] == "watch" and "Frost" in got["reason"], (crop, iso, got)
r = refs(frost_years=0)
r["water"]["cold"] = {"x": {"2027-01": -5.0}}
assert at(r, "sugarcane", "CHN", date(2027, 1, 20), 23.0)["level"] == "warning", "frozen cane in the middle of the cut"

# the store: 10% or more is kept with its day, a short record keeps what is on file
days = {d: [[round(h * 10)], [round(lo * 10)]] for d, h, lo in spring("2026-04-24", -4) if d < "2026-05-01"}
store = {"regions": {"x": {"cell": 1, "t_cell": [1, 1], "bloom": "apples", "south": False}}, "rain": {"1": [100] * 551}}
temps = {"_meta": {"cells": [[1, 1]]}, "days": days}
near = copy.deepcopy(temps)
for d in ("2026-04-23", "2026-04-25"):
    near["days"][d][1][0] = 0
PS.update_store(store, {}, near, {}, date(2026, 5, 1), DOC["cold"])
assert store["bloom"]["x"]["day"] == "2026-04-24" and store["bloom"]["x"]["share"] >= 0.8, store["bloom"]
gap = {"_meta": temps["_meta"], "days": {d: v for d, v in near["days"].items() if d > "2026-02-20"}}
PS.update_store(store, {}, gap, {}, date(2026, 5, 1), DOC["cold"])
assert store["bloom"]["x"]["day"] == "2026-04-24", "a record without January says nothing"

# a dry month: no sign on irrigated citrus or while coffee is picked, but one while cherries grow
ask = lambda crop, iso, lat, day, got=None: PS.dry_counts(DOC, {"id": "x", "iso": iso, "crop": crop, "lat": lat}, day, got or {})
assert not ask("oranges", "ZAF", -24.0, date(2026, 12, 20), {"water": {"watered": True}})
assert not ask("coffee", "CRI", 9.9, date(2026, 12, 20)) and ask("coffee", "CRI", 9.9, date(2026, 7, 20)) and ask("cocoa", "CIV", 6.0, date(2026, 12, 20))

# the region file: unique ids, a source for each share, every pair has a rule set
rows = CR.SOURCING_ROWS
assert len({r["id"] for r in rows}) == len(rows) and not {r["id"] for r in rows} & {t[0] for t in CR.BASE_REGIONS}
for r in rows:
    assert -60 < r["lat"] < 60 and -180 <= r["lon"] <= 180
    assert r["share"] is None or 0 < r["share"] <= 1 and r["share_url"].startswith("http"), r["id"]
by = {}
for r in rows:
    by[r["crop"], r["iso"]] = by.get((r["crop"], r["iso"]), 0) + (r["share"] or 0)
assert all(v <= 1.0001 for v in by.values()), {k: v for k, v in by.items() if v > 1}
json.dumps(rows)
print(f"[OK] {len(rows)} regions, {len(FRUIT)} new crops")
