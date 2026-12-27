"""Common-sense cases for crops that stand all year (scripts/_perennial_stress.py). Run: python3 tests/test_perennial_stress.py"""
import copy
import sys
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import _perennial_stress as PS  # noqa: E402

DOC = PS._read("perennial_calendar.json")
WET = [180] * 12
DRY_SEASON = [20, 30, 60, 120, 190, 210, 180, 150, 180, 160, 60, 20]      # a West African year
MINAS = [270, 200, 170, 70, 45, 25, 20, 20, 70, 130, 200, 270]            # south Minas: dry from May to August
TEST = {"supported": [], "rows": {}}


def refs(crop, year, months=551, **kw):
    """A place with small swings from year to year; `year` = 12 usual months of rain."""
    rain = [round(year[i % 12] * (0.94 + 0.02 * ((i // 12) % 7))) for i in range(months)]
    row = {"cell": 1, "et0": [4.2] * 12, **kw}
    return {"calendar": DOC, "water": {"regions": {"x": row}, "rain": {"1": rain}}, "test": copy.deepcopy(TEST)}


def set_rain(r, year, month, mm):
    r["water"]["rain"]["1"][year * 12 + month - 1 - PS.FIRST] = mm


def at(r, crop, iso, day=date(2026, 12, 20), lat=6.0, **kw):
    return PS.assess({"id": "x", "iso": iso, "crop": crop, "lat": lat}, day, r, **kw)


# a normal year is no flag, for every crop
for crop, iso in (("sugarcane", "BRA"), ("bananas", "CRI"), ("plantains", "GHA"), ("cassava", "NGA"), ("tea", "KEN"), ("cocoa", "CIV"), ("coffee", "COL"), ("palm_oil", "MYS")):
    for year in (WET, DRY_SEASON):
        got = at(refs(crop, year), crop, iso)
        assert got["level"] == "none", (crop, got)
        assert got["as_of"] == "2026-11-30" and got["months_hit"] is None

# a long drought, then rain: the reading stays until the harvest it hits has passed, then goes
r = refs("palm_oil", WET, 551 + 24)
for m in range(1, 7):
    set_rain(r, 2026, m, 10)
seen = {}
for k in range(24):
    y, m = 2026 + (6 + k) // 12, (6 + k) % 12 + 1
    seen[(y, m)] = at(r, "palm_oil", "MYS", date(y, m, 15), spi=0.5, upto=y * 12 + m - 2)
assert seen[(2026, 8)]["level"] == seen[(2026, 12)]["level"] == "monitor", "six months later the bunches are still to come"
assert "months before it already set this harvest" in seen[(2026, 12)]["reason"]
assert seen[(2027, 12)]["level"] == "none", "a year and a half later it is over"
assert all(v["level"] not in ("warning", "alert") for v in seen.values()), "no drought warning without a test behind it"

# one dry month in a wet place is not a drought
r = refs("cocoa", WET)
set_rain(r, 2026, 8, 60)
assert at(r, "cocoa", "CIV")["level"] == "none"

# cocoa: a dry second half of the year hits the crop of the next spring
r = refs("cocoa", WET)
for m in range(7, 12):
    set_rain(r, 2026, m, 15)
got = at(r, "cocoa", "CIV", plants=60)
assert got["level"] == "watch" and got["months_hit"]["to"] >= "2027-04", got      # rain alone is one reading
assert at(r, "cocoa", "CIV", plants=5)["level"] == "monitor", "weak plants beside it make two readings"

# the wanted dry season: coffee before flowering, cane that ripens
r = refs("coffee", MINAS)
for m in (5, 6, 7, 8):
    set_rain(r, 2026, m, 0)
assert at(r, "coffee", "BRA", date(2026, 9, 10), -21.5, upto=2026 * 12 + 7)["level"] == "none"
assert "dry weather is wanted" in PS.phase("coffee", DOC["calendar"]["coffee"]["BRA"], 7, DOC)
assert "flowering now" in PS.phase("coffee", DOC["calendar"]["coffee"]["BRA"], 10, DOC)
r = refs("sugarcane", [170] * 12)
set_rain(r, 2026, 3, 0)                 # Brazil cuts from April: March is the ripening month
got = at(r, "sugarcane", "BRA", date(2026, 4, 20), -21.0, upto=2026 * 12 + 2)
assert got["level"] == "none", got
r = refs("coffee", MINAS)
for m in (9, 10, 11):
    set_rain(r, 2026, m, 0)
assert at(r, "coffee", "BRA", date(2026, 12, 20), -21.5)["level"] in ("watch", "monitor"), "but a dry flowering counts"

# watered crops: Vietnam's robusta stops at a watch; irrigated cane is not scored on rain
r = refs("coffee", DRY_SEASON)
for m in range(1, 10):
    set_rain(r, 2026, m, 5)
got = at(r, "coffee", "VNM", date(2026, 10, 15), 12.7, upto=2026 * 12 + 8)
assert got["level"] == "watch" and "irrigated" in got["reason"], got
r = refs("sugarcane", DRY_SEASON, irrigated=0.92)
for m in range(1, 12):
    set_rain(r, 2026, m, 5)
got = at(r, "sugarcane", "IND", lat=19.0)
assert got["level"] == "none" and "92%" in got["reason"], got
r = refs("bananas", [10] * 12)
assert at(r, "bananas", "ECU")["level"] == "none", "a desert plantation lives on irrigation"

# frost: 1994, 2000 and 2021 in Brazil; the harvest after the present one is hit, and the warning ends with it
r = refs("coffee", MINAS, 551 + 24)
r["water"]["cold"] = {"x": {"2026-07": 1.4}}
got = at(r, "coffee", "BRA", date(2026, 7, 20), -21.5, upto=2026 * 12 + 5)
assert got["level"] == "warning" and got["months_hit"]["from"].startswith("2027-"), got
assert at(r, "coffee", "BRA", date(2027, 3, 20), -21.5, upto=2027 * 12 + 1)["level"] == "warning"
assert at(r, "coffee", "BRA", date(2028, 1, 20), -21.5, upto=2027 * 12 + 11)["level"] == "none"
r["water"]["cold"] = {"x": {"2026-07": 3.5}}
assert at(r, "coffee", "BRA", date(2026, 7, 20), -21.5, upto=2026 * 12 + 5)["level"] == "none"
r = refs("sugarcane", WET)
r["water"]["cold"] = {"x": {"2026-11": -3.5}}
assert at(r, "sugarcane", "USA", lat=26.7)["level"] == "warning"
r["water"]["cold"] = {"x": {"2026-11": -1.0}}
assert at(r, "sugarcane", "USA", lat=26.7)["level"] == "none", "a light frost does little to cane"
r = refs("tea", WET)
r["water"]["cold"] = {"x": {"2026-12": -6.0}}
assert at(r, "tea", "CHN", lat=28.0)["level"] == "none", "tea at rest stands the cold"
r["water"]["cold"] = {"x": {"2026-04": -3.0}}
assert at(r, "tea", "CHN", date(2026, 4, 20), 28.0, upto=2026 * 12 + 2)["level"] == "warning", "at the spring flush it does not"

# flood: more water than usual that stays gives an Early sign at most; one sighting is a hazard beside the level; without heavy rain a pixel is no flood
r = refs("cassava", WET)
assert at(r, "cassava", "NGA", flood=["2026-12-08", "2026-12-17"], spi=2.1)["level"] == "watch"
assert at(r, "cassava", "NGA", flood=["2026-12-17"], spi=2.1)["level"] == "none"
assert at(r, "cassava", "NGA", flood=["2026-12-08", "2026-12-17"], spi=0.2)["level"] == "none"
assert at(r, "cassava", "NGA", flood=["2026-10-08", "2026-10-17"], spi=2.1)["level"] == "none", "old water"

# missing data never raises a level
r = refs("cocoa", WET, 551 - 4)
assert at(r, "cocoa", "CIV")["level"] == "no_data"
r = refs("cocoa", WET)
for m in range(5, 9):
    set_rain(r, 2026, m, None)
assert at(r, "cocoa", "CIV")["level"] in ("none", "no_data")
r["water"]["regions"] = {}
assert at(r, "cocoa", "CIV")["level"] == "no_data"

# no alert, and a drought warning only for a crop the test supports
r = refs("cocoa", WET)
for m in range(5, 12):
    set_rain(r, 2026, m, 0)
assert at(r, "cocoa", "CIV")["level"] == "monitor"
r["test"]["supported"] = ["cocoa"]
assert at(r, "cocoa", "CIV")["level"] == "warning"

# the store grows by whole months from the pentads, keeps each month's coldest night and drops a faulty reading
s = {"regions": {"x": {"cell": 1, "t_cell": [10, 20], "et0": [4] * 12}}, "rain": {"1": [100] * 551}}
pent = {f"2026_{p}": {"1": 10.0} for p in range(67, 73)}
nights = {(date(2026, 7, 1) + timedelta(days=i)).isoformat(): [[200], [v]] for i, v in enumerate((90, 40, 12, 60, -300, 80))}
temps = {"_meta": {"cells": [[10, 20]]}, "days": nights}
assert not PS.update_store(copy.deepcopy(s), {k: pent[k] for k in list(pent)[:5]}, None, {}, date(2027, 1, 3)), "five of six pentads is not a month"
assert PS.update_store(s, pent, temps, {}, date(2027, 1, 3))
assert s["rain"]["1"][-1] == 60 and len(s["rain"]["1"]) == 552
assert s["cold"]["x"] == {"2026-07": 1.2}
assert not PS.update_store(s, pent, temps, {}, date(2027, 1, 3)), "a second run changes nothing"

# the files: every region has rain, need and a crop rule; every cited calendar has a link
real = PS.load()
assert len(real["water"]["regions"]) >= 352
assert all(str(v["cell"]) in real["water"]["rain"] and min(v["et0"]) > 0 for v in real["water"]["regions"].values())
for crop, cs in DOC["calendar"].items():
    for iso, c in cs.items():
        assert not c.get("main") or str(c.get("url", "")).startswith("http"), (crop, iso)
print("OK perennial stress")
