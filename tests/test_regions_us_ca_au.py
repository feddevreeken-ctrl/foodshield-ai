"""Crop regions of the United States, Canada and Australia (2026-12-26 check against NASS, Statistics Canada, ABS, IPAD)."""
import json
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import build_crop_signals as B  # noqa: E402
import build_us_crop_area as A  # noqa: E402

CALS = json.loads((ROOT / "data" / "crop_calendars.json").read_text())["data"]
ROWS = {t[0]: t for t in [*B.EW.EW_POINTS, *B.CR.REGIONS]}


def stage(rid, day):
    _id, iso, crop, _area, lat, lon = ROWS[rid][:6]
    return B.stage(B.calendar(CALS, iso, crop, lat, lon, rid), day)[0]


def test_us_shares_use_the_newest_nass_release():
    doc = {"North Dakota": {"oats": {"latest": {"year": 2026, "report": "Small Grains Summary", "released": "2026-09-30", "forecast": False,
                                                "original": {"area_1000_acres": 20}}}},
           "United States": {"oats": {"latest": {"year": 2026, "original": {"area_1000_acres": 100}}},
                             "corn": {"latest": {"year": 2025, "original": {"area_1000_acres": 100}}}},
           "Iowa": {"corn": {"latest": {"year": 2026, "original": {"area_1000_acres": 20}}}}}
    assert B.CR._newest_us_area(doc, "oats", "North Dakota") == (20, 100, 2026, "Small Grains Summary, 2026-09-30")
    assert B.CR._newest_us_area(doc, "corn", "Iowa") is None   # two different years are never divided
    assert B.CR._newest_us_area(doc, "oats", "Texas") is None


def test_us_oats_rye_and_canola_sit_where_nass_counts_them():
    s = {k: v["share"] for k, v in B.CR.us_shares().items()}
    oats = {k: v for k, v in s.items() if k.startswith("usa-oats")}
    assert max(oats, key=oats.get) == "usa-oats-nd" and oats["usa-oats-tx"] < 0.10
    assert s["usa-rye-ok"] < 0.25 and s["usa-canola-nd"] > 0.6
    assert not [k for k in ROWS if k.startswith(("usa-oats-m", "usa-rye-m")) and k != "usa-oats-mn"]   # no grid-placed rows left


def test_oats_and_rye_titles_are_read_from_the_annual_summary():
    csv = '1,t,"Oat Area Planted and Harvested - States"\n1,h,,"Area harvested"\n1,h,"State","2025"\n1,d,"Iowa",50\n1,d,"United States",944\n'
    import io
    import zipfile
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("a.csv", csv)
    got = A.parse_zip(buf.getvalue())
    assert got["oats"]["states"] == {"Iowa": 50.0} and got["oats"]["united_states"] == 944.0


def test_texas_oats_are_a_winter_crop_and_northern_oats_are_not():
    assert stage("usa-oats-tx", date(2026, 12, 26)) != "planting" and stage("usa-oats-tx", date(2026, 6, 10)) == "harvest"
    assert stage("usa-oats-nd", date(2026, 12, 26)) == "off season" and stage("usa-oats-nd", date(2026, 6, 26)) == "growing"


def test_australian_states_keep_their_own_season():
    new_year = date(2027, 1, 5)
    assert stage("aus-wheat-vic", new_year) == stage("aus-wheat-nsw", new_year) == stage("aus-barley", new_year) == "harvest"
    assert stage("aus-wheat-wa", new_year) == "off season"            # WA is done by the end of December
    assert stage("aus-rapeseed-m", date(2026, 12, 26)) == "harvest"   # canola had no region before
    assert stage("aus-oats-nsw", date(2026, 3, 15)) == "planting"


def test_every_main_australian_state_is_watched():
    """A 60% stopping rule left out Queensland and South Australia for wheat, so a failed state crop there was invisible."""
    stats = json.loads((ROOT / "data" / "ref" / "subnational_area.json").read_text())["rows"]
    pts = json.loads((ROOT / "data" / "ref" / "crop_region_points.json").read_text())["rows"]
    ew = json.loads((ROOT / "data" / "ref" / "ew_area_share.json").read_text())["rows"].values()
    have = {(r["iso"], r["crop"], r["admin1_ne"]) for r in pts} | {(r["iso"], r["crop"], r["unit"]) for r in ew}
    for crop in ("wheat", "barley", "rapeseed", "sorghum", "cotton", "oats", "lentils", "chickpeas"):
        units = stats[f"AUS|{crop}"]["units"]
        gaps = [u for u, ha in units.items() if ha >= 0.05 * sum(units.values()) and ("AUS", crop, u) not in have]
        assert not gaps, (crop, gaps)


def test_cane_states_carry_their_cutting_months():
    fl, la = (B.calendar(CALS, "USA", "sugarcane", *ROWS[k][4:6], k) for k in ("usa-sugarcane-fl", "usa-sugarcane-la"))
    assert fl["perennial"] and fl["harvest"] == [11, 12, 1, 2, 3] and la["harvest"] == [10, 11, 12]
    assert B.CS.stage_of(fl, 12, B.EW._months_between) == "harvest"


def test_a_group_figure_says_it_is_a_group_and_psd_fills_the_gap():
    flows = {"pulses": {"balances": {"CAN": {"exp": 6300, "imp": 250, "cons": 2100, "src": "fao", "year": "2024"}}},
             "barley": {"balances": {"CAN": {"exp": 3500, "imp": 125, "cons": 7000, "src": "usdaPSD", "year": "2026/27"}}}}
    psd = {"DZA": {"barley": {"exports_kt": 0, "imports_kt": 400, "consumption_kt": 2300, "year": 2026}},
           "CAN": {"barley": {"exports_kt": 3500, "imports_kt": 125, "consumption_kt": 7000, "year": 2026}},
           "FRA": {"barley": {"exports_kt": 1, "imports_kt": 1, "consumption_kt": 1, "year": 2019, "quality_flag": "stale"}}}
    assert B.trade("CAN", "lentils", flows, psd)["group"] == "pulses"
    assert B.trade("CAN", "barley", flows, psd)["group"] is None
    dza = B.trade("DZA", "barley", flows, psd)
    assert (dza["imports_dependency"], dza["year"], dza["exports_share"]) == (17.4, "2026/27", 0.0)
    assert B.trade("FRA", "barley", flows, psd) is None and B.trade("USA", "cotton", flows, psd) is None


def test_no_dormant_or_unsown_region_is_flagged_by_the_rules():
    out = json.loads((ROOT / "data" / "crop_signals.json").read_text())["data"]["regions"]
    assert {"aus-rapeseed-m", "aus-wheat-qld", "usa-canola-nd", "usa-oats-nd"} <= {r["id"] for r in out}
    for r in out:
        if r["iso"] in ("USA", "CAN", "AUS") and r["stage"] == "off season":
            assert r["level"] in (("winter_rest", "watch") if r["dormant"] else ("season_result", "not_in_season")), r["id"]


if __name__ == "__main__":
    for name, fn in sorted(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
