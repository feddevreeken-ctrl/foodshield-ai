"""Common-sense cases through the level logic, for every crop on the site. Run: python3 tests/test_level_common_sense.py [-v]
Each case is a made-up region with plain readings. The rules under test are crop_stress, score, level_of and public_level."""
import json
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import _crop_stress as CS  # noqa: E402
import build_crop_signals as B  # noqa: E402

PANEL, HIST, USUAL, _T = CS.load()
DATA = json.loads((ROOT / "data/crop_signals.json").read_text())["data"]
RAW = {**{r["crop"]: r["crop"] for r in DATA["regions"]}, **{v: k for k, v in B.CROP_KEY.items()}}   # the page's crop key -> the rules' own
CROPS = sorted({r["crop"] for r in DATA["regions"]})
CAL = {"plant": [4], "harvest": [9], "perennial": False}      # planted April, flowers in summer, harvested September
TREE = {"plant": [], "harvest": [], "perennial": True}
WINTER = {"plant": [10], "harvest": [7], "perennial": False, "dormant": [12, 1, 2]}
YEAR_ROUND = {r["crop"] for r in DATA["regions"] if r["perennial"]}


def rain(spi, pct, normal=100.0):
    mm = normal * pct / 100
    return {"basis": "observed", "spi_30d": spi, "mm_30d": mm, "pct_of_normal": pct, "mm": 3 * mm, "normal_mm": 3 * normal, "window": "since Apr 2026",
            "d90_pct_of_normal": pct}


def plants(vhi, pct, weeks=0):
    return {"basis": "observed", "value": vhi, "pct": pct, "weeks_stressed": weeks, "as_of": "2026-07-10"}


OK_RAIN, OK_PLANTS = rain(0.1, 102), plants(55, 55)
DROUGHT = {"rain": rain(-2.2, 25), "vhi": plants(18, 2, 8)}


def level(crop, when="middle", humid=True, irrigated=None, flood=False, **sig):
    """The rules' level for one crop: when = a growth stage of CS.STAGE_WORD or "dormant"."""
    raw, tree = RAW[crop], crop in YEAR_ROUND
    cal = TREE if tree else WINTER if when == "dormant" else CAL
    month = 1 if when == "dormant" else 7 if tree else next(m for m in range(1, 13) if CS.stage_of(cal, m, B.EW._months_between) == when)
    s = {"vhi": OK_PLANTS, "rain": OK_RAIN, "soil": {"basis": "no_data"}, "heat": {"basis": "no_data"}, "forecast": None, "enso": None}
    s.update(json.loads(json.dumps(sig)))
    if irrigated:
        s["irrigated_pct"] = irrigated
    s["rain"]["drought_agrees"] = False
    day = {k: s.pop(k) for k in ("hot_days", "cold_nights") if k in s}
    today = date(2026, month, 15)
    B.crop_stress(s, raw, cal, 45.0, 5.0, today, None, (PANEL, HIST, USUAL, None), {"d30": {"normal_mm": 100 if humid else 40}}, {},
                  {"fired": flood, "px": 9, "as_of": "2026-07-14"})
    s.update(day)
    st = {"dormant": "dormant", "planting": "planting", "harvest": "harvest", "filling": "grain fill"}.get(when, "growing") if not tree else "growing"
    fam, modelled = B.score(st, s, raw)
    return B.level_of(st, s, fam, modelled)


def has(crop, when, side, humid=True):
    return CS.weight(RAW[crop], CS.stage_of(TREE, 7, B.EW._months_between) if crop in YEAR_ROUND else when, side, humid, PANEL, HIST)["w"] > 0


R = B.RANK
STAGES = ("planting", "early", "middle", "filling", "harvest")


def test_a_normal_season_gives_no_level():
    for c in CROPS:
        for w in STAGES:
            assert level(c, w) == "none", (c, w, level(c, w))


def test_severe_drought_at_a_sensitive_stage_is_at_least_a_warning():
    for c in CROPS:
        for humid in (True, False):
            assert R[level(c, "middle", humid, **DROUGHT)] >= R["warning"], (c, humid, level(c, "middle", humid, **DROUGHT))


def test_a_drier_season_never_gives_a_lower_level():
    steps = [(OK_RAIN, OK_PLANTS), (rain(-1.1, 58), plants(38, 25, 3)), (rain(-1.7, 38), plants(30, 10, 5)), (rain(-2.6, 15), plants(15, 1, 9))]
    for c in CROPS:
        got = [R[level(c, "middle", rain=a, vhi=b)] for a, b in steps]
        assert got == sorted(got), (c, got)


def test_drought_in_winter_rest_is_never_more_than_a_watch():
    for c in ("wheat", "barley", "rye", "rapeseed"):
        assert R[level(c, "dormant", **DROUGHT)] <= R["watch"], c


def test_dry_weather_on_irrigated_land():
    for c in CROPS:
        for w in STAGES:
            assert level(c, w, irrigated=95, rain=rain(-2.6, 10)) == "none", (c, w, "healthy plants on irrigated land, no rain")
        assert level(c, "middle", irrigated=95, vhi=plants(33, 12, 5)) == "none", c
        assert R[level(c, "middle", irrigated=95, **DROUGHT)] >= R["watch"], (c, "the plants themselves are very weak: the water may have run out")


def test_too_wet_at_harvest():
    for c in CROPS:
        if c not in YEAR_ROUND:
            got = level(c, "harvest", rain=rain(2.3, 260))
            assert (R[got] >= R["watch"]) == has(c, "harvest", "wet"), (c, got)
            assert R[level(c, "harvest", rain=rain(-2.3, 20))] == R["none"], (c, "dry weather at harvest is good weather")


def test_frost_on_seedlings_and_heat_at_flowering():
    for c in CROPS:
        for w, k, side in (("planting", "cold_nights", "cold"), ("middle", "hot_days", "hot")):
            got = level(c, w, **{k: {"points": 2, "basis": "observed"}})
            if has(c, w, side):
                assert R[got] >= R["watch"], (c, w, side, got)
            else:
                assert got == "none", (c, w, side, got)


def test_every_cited_frost_limit_can_give_a_level():
    for c in CROPS:
        lim = ((PANEL.get(RAW[c]) or {}).get("limits") or {}).get("cold")
        for w in [x for x in STAGES if lim and ("any" in lim["stages"] or x in lim["stages"])]:
            assert R[level(c, w, cold_nights={"points": 2, "basis": "observed"})] >= R["watch"], (c, w, lim["limit_c"])


def test_standing_water_counts_where_it_kills_the_crop():
    for c in CROPS:
        assert (level(c, "middle", flood=True) != "none") == has(c, "middle", "flood"), c


def test_missing_readings_say_no_data_and_never_no_stress():
    gone = {"basis": "no_data"}
    for c in CROPS:
        assert level(c, "middle", vhi=gone, rain=gone) == "no_data", c


def test_an_untested_region_never_reaches_alert_and_early_ones_stop_at_watch():
    for why, top in (("no_skill_crop", "warning"), ("no_skill_country", "warning"), ("year_round", "warning"), ("no_record", "warning"), ("too_early", "watch")):
        assert B.public_level("alert", {"tested": False, "why": why}) == top, why
    for r in DATA["regions"]:
        assert r["level"] != "alert" or r["chance"]["tested"], r["id"]


def test_regions_on_irrigated_land_are_not_flagged_for_rain():
    share = json.loads((ROOT / "data/ref/irrigated_share.json").read_text())["share"]
    n = 0
    for r in DATA["regions"]:
        if (share.get(r["id"]) or 0) >= B.IRRIGATED:
            n += 1
            assert r["score"]["direction"] != "dry" or not {"rain", "soil"} & set(r["score"]["families"]), r["id"]
    assert n > 100


def test_rows_on_one_satellite_series_name_each_other():
    by = {r["id"]: r for r in DATA["regions"]}
    for r in DATA["regions"]:
        for i in r["vhi_shared_with"]:
            assert by[i]["vhi_series"] == r["vhi_series"] and by[i]["crop"] == r["crop"] and r["id"] in by[i]["vhi_shared_with"], r["id"]


if __name__ == "__main__":
    if "-v" in sys.argv:
        for c in CROPS:
            d = {**{f"drought {w}": level(c, w, **DROUGHT) for w in STAGES}, "rain only": level(c, rain=rain(-2.2, 25)), "plants only": level(c, vhi=DROUGHT["vhi"]),
                 "wet harvest": level(c, "harvest", rain=rain(2.3, 260)), "wet middle": level(c, rain=rain(2.3, 260)), "flood": level(c, flood=True),
                 "heat": level(c, hot_days={"points": 2}), "frost": level(c, "planting", cold_nights={"points": 2})}
            print(c.ljust(15), {k: v for k, v in d.items()})
    bad = 0
    for name, fn in [x for x in globals().items() if x[0].startswith("test_")]:
        try:
            fn()
            print("ok  ", name)
        except AssertionError as e:
            bad += 1
            print("FAIL", name, e)
    print("all passed" if not bad else f"{bad} failed")
    sys.exit(bool(bad))
