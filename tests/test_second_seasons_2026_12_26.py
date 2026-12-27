"""2026-12-26: a crop grown two or three times a year is read on the season that is in the field.

Somalia's Deyr maize showed "off season" in December because the calendar held only the Gu (harvest July). Also: 29 calendars
carry a "disputed" note that must hold the level at Early sign, but calendar_for dropped the note, so the rule never ran.
"""
import json
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import _crop_regions as CR  # noqa: E402
import build_crop_signals as B  # noqa: E402

CALS = json.loads((ROOT / "data" / "crop_calendars.json").read_text())["data"]


def at(rid, iso, crop, day, lat=5.0, lon=30.0):
    cal = B.in_field(B.calendar(CALS, iso, crop, lat, lon, rid), day)
    return B.stage(cal, day)[0], cal.get("name"), cal


def test_deyr_is_read_in_december_and_gu_in_may():
    for rid, crop in (("som-corn", "corn"), ("som-sorghum", "sorghum")):
        st, name, cal = at(rid, "SOM", crop, date(2026, 12, 26))
        assert (st, name, cal["harvest"]) == ("grain fill", "Deyr", [1, 2]), (rid, st, name)
        assert at(rid, "SOM", crop, date(2026, 5, 15))[:2] == ("growing", None)


def test_the_growing_crop_goes_before_a_harvest_that_is_ending():
    assert at("ind-rice-m", "IND", "rice", date(2026, 12, 26))[1] is None        # kharif harvest, rabi still being sown
    assert at("ind-corn", "IND", "corn", date(2026, 12, 26))[1] == "Rabi"
    assert at("phl-corn", "PHL", "corn", date(2026, 12, 26))[:2] == ("planting", "Second crop")
    assert at("vnm-rice-m2", "VNM", "rice", date(2026, 9, 15))[1] is not None


def test_solapur_sorghum_is_the_rabi_crop():
    st, _n, cal = at("ind-sorghum", "IND", "sorghum", date(2026, 12, 26), 17.7, 75.9)
    assert st == "growing" and cal["harvest"] == [2, 3]


def test_every_second_season_reaches_a_region_and_is_cited():
    rows = json.loads((ROOT / "data" / "ref" / "second_crop_seasons.json").read_text())["rows"]
    n = sum(len(v) for v in CR.SECOND_SEASONS.values())
    assert n >= len(rows)
    for r in rows:
        assert r["units"] and r["name"] and r["note"] and r["source"].startswith("https://"), r
        assert all(1 <= m <= 12 for m in r["plant"] + r["harvest"])


def test_a_disputed_calendar_keeps_its_note():
    assert CALS["KGZ"]["barley"].get("disputed")
    assert B.calendar(CALS, "KGZ", "barley", 42.0, 74.0, None).get("disputed")


if __name__ == "__main__":
    for k, v in list(globals().items()):
        if k.startswith("test_"):
            v()
            print("ok", k)
