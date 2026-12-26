"""European regions, winter dormancy, excess wetness and the shared trigger rules (2026-12-22).

No network, nothing written under data/. Run: python3 tests/test_crop_triggers_2026_12_22.py
"""
import io
import json
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import _policy_rules as P  # noqa: E402
import build_crop_signals as B  # noqa: E402
import refresh_edo_drought as D  # noqa: E402
import refresh_eurostat_crops as E  # noqa: E402
import refresh_ew_weather as EW  # noqa: E402

ND = {"basis": "no_data"}
VHI_OK = {"basis": "observed", "value": 48, "pct": 45, "weeks_stressed": 0, "as_of": "2026-12-16"}


def rain(spi, mm=None, pct=None, season_mm=None, normal=None, window="since Oct 2026"):
    return {"basis": "observed", "spi_30d": spi, "mm_30d": mm, "normal_mm_30d": 60, "pct_of_normal": pct, "mm": season_mm,
            "normal_mm": normal, "window": window, "label": "x", "as_of": "2026-12-10"}


def sig(vhi=VHI_OK, r=ND, soil=ND, forecast=None, enso=None, edo=None):
    return {"vhi": vhi, "rain": r, "soil": soil, "heat": ND, "forecast": forecast, "enso": enso, "price": None, "edo": edo}


def level(st, s, crop="wheat"):
    fam, mod = B.score(st, s, crop)
    return B.level_of(st, s, fam, mod)


# ---- winter dormancy by temperature
WHEAT = {"XXX": {"wheat": {"plant": [10, 11], "harvest": [6, 7]}}}


def _cal(temps, lat=41.0, lon=1.0):
    keep, EW._WINTER_TEMPS = EW._WINTER_TEMPS, ({f"{lat},{lon}": temps} if temps else {})
    try:
        return EW.calendar_for(WHEAT, "XXX", "wheat", lat, lon)
    finally:
        EW._WINTER_TEMPS = keep


def test_mild_winter_wheat_grows_and_cold_winter_wheat_is_dormant():
    mild = _cal([9, 10, 12, 14, 18, 22, 26, 26, 22, 18, 13, 10])
    assert mild["dormant"] == [] and B.stage({**mild, "perennial": False}, date(2026, 12, 22))[0] == "growing"
    cold = _cal([-2, 0, 4, 9, 14, 17, 19, 19, 14, 9, 4, -1])
    assert cold["dormant"] == [12, 1, 2, 3]
    assert B.stage({**cold, "perennial": False}, date(2026, 12, 22))[:2] == ("off season", "dormant")
    assert B.stage({**cold, "perennial": False}, date(2027, 4, 15))[0] == "growing"


def test_point_without_temperature_keeps_dec_feb_and_says_so():
    c = _cal(None)
    assert c["dormant"] == [12, 1, 2] and "no temperature on file" in c["dormant_basis"]
    assert "dormant" not in EW.calendar_for(WHEAT, "XXX", "wheat", 30.0, 1.0)   # Punjab, Morocco: not a cold winter


def test_dormant_region_is_not_scored():
    s = sig(vhi={"basis": "observed", "value": 12, "pct": 3, "weeks_stressed": 9, "label": "x", "as_of": "2026-12-16"}, r=rain(-2.5))
    assert level("off season", s) == "none"
    assert B.reason("wheat", "off season", s, {}, "none", None, dormant=True).startswith("Winter dormancy, not scored")


def test_winter_rule_gives_a_watch_and_never_more():
    dry = {**rain(-0.2), "d90_pct_of_normal": 60}
    assert level("dormant", sig(r=dry)) == "none"                                  # dry season start alone: no level
    s = sig(r={**dry, "drought_agrees": True})
    assert level("dormant", s) == "watch"
    fam, _m = B.score("dormant", s, "wheat")
    assert B.reason("wheat", "dormant", s, fam, "watch", None).startswith("Dry start for the winter crop: 90-day rain 60%")
    assert level("dormant", sig(r={**dry, "drought_agrees": True, "d90_pct_of_normal": 85})) == "none"
    assert level("dormant", sig(r=rain(2.6, mm=190))) == "watch"                    # very wet ground, capped at watch
    assert level("off season", sig(r=rain(2.6, mm=190))) == "none"                  # no crop in the field


# ---- excess wetness
def test_too_wet_scores_with_the_rain_floor():
    assert level("growing", sig(r=rain(2.3, mm=190))) == "watch"      # rain alone (2026-12-24)
    assert level("planting", sig(r=rain(1.6, mm=130))) == "watch"
    assert level("growing", sig(r=rain(2.3, mm=60))) == "none"        # wet for a dry month, not waterlogging
    assert level("growing", sig(r=rain(2.3, mm=400)), "rice") == "none"
    assert level("growing", sig(r=rain(0.5, mm=90, pct=170, season_mm=400, normal=235))) == "watch"
    assert level("growing", sig(r=rain(0.5, mm=20, pct=170, season_mm=100, normal=59))) == "none"


def test_dry_and_wet_are_never_added():
    soil = {"basis": "observed", "fired": True, "direction": "dry", "strong": True, "value_text": "low"}
    s = sig(r=rain(2.3, mm=190), soil=soil)
    fam, _m = B.score("growing", s, "wheat")
    assert fam == {"soil": 2} and B.direction("growing", s, fam, "wheat") == "dry"


def test_modelled_agreement_must_point_the_same_way():
    dry_models = {"forecast": {"dry": {"fired": True}}, "enso": {"basis": "modelled", "change_pct": -20}, "edo": {"fired": True}}
    assert level("growing", sig(r=rain(1.6, mm=130), **dry_models)) == "watch"
    assert level("growing", sig(r=rain(1.6, mm=130), forecast={"wet": {"fired": True}})) == "warning"
    assert level("growing", sig(r=rain(-1.2), edo={"fired": True})) == "warning"
    assert level("growing", sig(r=rain(0.0), edo={"fired": True})) == "none"      # the index alone sets nothing


def test_rain_alone_is_a_watch_unless_extremely_dry():
    assert level("growing", sig(r=rain(-1.7))) == "watch"
    assert level("growing", sig(r=rain(-2.1))) == "watch"
    assert level("growing", sig(r=rain(-1.7, pct=35))) == "watch"
    assert level("growing", sig(r=rain(-2.6))) == "warning"
    assert level("planting", sig(r=rain(-2.1), forecast={"dry": {"fired": True}})) == "warning"


def test_green_plants_hold_a_dry_spell_down():
    green, hot = {**VHI_OK, "pct": 79}, {"hot_days": {"points": 2}}
    dry = {"r": rain(-2.6), "forecast": {"dry": {"fired": True}}}
    assert level("growing", sig(vhi=green, **dry)) == "watch"
    assert level("growing", {**sig(vhi=green, **dry), **hot}) == "warning"
    assert level("growing", {**sig(vhi={**green, "pct": 40}, **dry), **hot}) == "alert"
    assert level("growing", {**sig(vhi={**green, "basis_scope": "national"}, **dry), **hot}) == "alert"    # not this region's plants


def test_one_drought_seen_twice_is_not_an_alert():
    soil = {"basis": "observed", "fired": True, "direction": "dry", "strong": True, "value_text": "low"}
    weak = {"basis": "observed", "value": 20, "pct": 5, "weeks_stressed": 4, "label": "x", "as_of": "2026-12-16", "normal": 40}
    assert level("growing", sig(r=rain(-2.1), soil=soil), "wheat") == "warning"
    assert level("growing", sig(r=rain(-2.1), vhi=weak), "wheat") == "alert"
    some = {**weak, "value": 30}
    assert level("growing", sig(r=rain(-2.1), vhi=some, edo={"fired": True}), "wheat") == "warning"     # the index mixes the same readings
    assert level("growing", sig(r=rain(-2.1), vhi=some, forecast={"dry": {"fired": True}}), "wheat") == "alert"


def test_a_strong_reading_counts_without_rain_and_greenness():
    soil = {"basis": "observed", "fired": True, "direction": "dry", "strong": True, "value_text": "low"}
    s = sig(r={"basis": "no_data"}, vhi={"basis": "no_data"}, soil=soil)
    assert level("growing", s, "wheat") == "warning"
    assert level("growing", sig(r={"basis": "no_data"}, vhi={"basis": "no_data"}), "wheat") == "no_data"


def test_a_dry_forecast_never_confirms_frost():
    weak = {"basis": "observed", "value": 30, "pct": 5, "weeks_stressed": 4, "label": "x", "as_of": "2026-12-16", "normal": 40}
    s = {**sig(r=rain(0.0), vhi=weak, forecast={"dry": {"fired": True}}), "cold_nights": {"points": 2}}
    assert level("growing", s, "wheat") == "warning"


def test_rain_not_read_is_never_normal():
    unread = B.sig_rain("new-region", {"regions": {}}, date(2026, 12, 22))
    assert unread["basis"] == "no_data" and unread["not_read"]
    assert level("planting", sig(r=unread)) == "no_data" and level("harvest", sig(r=unread)) == "no_data"
    s = sig(r=unread)
    assert level("growing", s) == "none"      # vegetation was read; the reason says rain was not
    assert "rain not read yet" in B.reason("wheat", "growing", s, {}, "none", None)
    assert "Not judged" in B.reason("wheat", "planting", s, {}, "no_data", None)


# ---- fixes asked for on 2026-12-22
def test_severe_vhi_needs_a_low_percentile():
    v = {"basis": "observed", "value": 18, "pct": 34.5, "weeks_stressed": 2, "label": "x", "as_of": "2026-12-16", "normal": 23}
    assert level("growing", sig(vhi=v), "sorghum") == "none"
    assert level("growing", sig(vhi={**v, "pct": 12}), "sorghum") == "warning"


def test_year_round_harvest_label_matches_the_fit():
    assert B._same_harvest("May-Dec 2027", "all year") and B._same_harvest("2027", "May-Dec")
    assert not B._same_harvest("Jun 2026", "Jun 2027")


def test_plain_covers_every_dash():
    assert B._plain({"a": ["1\u20122\u20133\u20144\u20155\u22126"]}) == {"a": ["1-2-3-4-5-6"]}


def test_policy_rule_matches_the_page():
    t, base = date(2026, 12, 22), {"source_url": "x", "commodity": "rice", "status": "official"}
    f = P.restriction_in_force
    assert f(base, t) and f({**base, "confirmed_date": "2026-09-23"}, t) and not f({**base, "confirmed_date": "2026-09-22"}, t)
    assert f({**base, "confirmed_date": "2026-01-01", "ends_date": "2026-12-22"}, t) and not f({**base, "ends_date": "2026-12-21"}, t)
    assert not f({**base, "lifted_date": "2026-12-01"}, t) and not f({**base, "status": "historical"}, t) and not f({**base, "source_url": ""}, t)
    assert not f({**base, "effective_date": "2027-01-08"}, t) and f({**base, "effective_date": "2026-12-22"}, t) and f({**base, "effective_date": "2025-11"}, t), "announced is not in force"


# ---- new feeds
def _tif(value):
    import numpy as np
    from PIL import Image, TiffImagePlugin
    a = np.full((1200, 1824), value, dtype="uint8")
    tags = TiffImagePlugin.ImageFileDirectory_v2()
    tags[33550], tags.tagtype[33550] = (1 / 24, 1 / 24, 0.0), 12
    tags[33922], tags.tagtype[33922] = (0.0, 0.0, 0.0, -25.0, 72.0, 0.0), 12
    out = io.BytesIO()
    Image.fromarray(a).save(out, format="TIFF", tiffinfo=tags)
    return out.getvalue()


def test_us_drought_monitor_agrees_but_never_sets():
    def us(d1, day="2026-12-15"):
        return B.sig_usdm("Texas", {"states": {"TX": {"name": "Texas", "weeks": [{"date": day, "d1": d1, "d2": 10.0}]}}}, date(2026, 12, 22), None)
    assert us(50.0)["fired"] and not us(49.9)["fired"]
    assert us(80.0, "2026-10-01")["basis"] == "no_data"                       # an old map is no reading
    assert B.sig_usdm("Iowa", {"states": {}}, date(2026, 12, 22), None)["basis"] == "no_data"
    assert level("growing", {**sig(r=rain(0.0)), "usdm": us(90.0)}) == "none"
    assert level("growing", {**sig(r=rain(-1.2)), "usdm": us(90.0)}) == "warning"
    assert level("growing", {**sig(r=rain(-1.2)), "usdm": us(10.0)}) == "watch"


def test_edo_box_shares_mask_and_unknown_class():
    g = D.read_tif(_tif(2))
    assert D.box(g, 41.7, -4.6)["share_warning_pct"] == 100 and D.CLASSES[D.box(g, 41.7, -4.6)["class"]] == "Warning"
    assert D.box(D.read_tif(_tif(8)), 41.7, -4.6) is None and D.box(g, 10.0, 0.0) is None
    try:
        D.read_tif(_tif(7))
    except ValueError as e:
        assert "[7]" in str(e)
    else:
        raise AssertionError("an unlisted class must stop the collector")


def test_eurostat_record_uses_only_reported_values():
    ys = {y: (v, None) for y, v in zip(range(2020, 2026), (3.0, 3.0, 2.0, 1.0, 3.0, 3.6))}
    r = E.record({"yield_mt_per_ha": ys, "area_1000_ha": {2025: (100, "p")}})
    assert r["yield_vs_5y_pct"] == 50.0 and r["area_1000_ha_flag"] == "p" and r["production_1000_mt"] is None
    assert "yield_vs_5y_pct" not in E.record({"yield_mt_per_ha": {2025: (3, None), 2024: (3, None)}})
    j = {"id": ["geo", "time", "crops", "strucpro"], "size": [2, 2, 1, 1], "value": {"3": 7}, "status": {"3": "e"},
         "dimension": {"geo": {"category": {"index": {"ES": 0, "FR": 1}}}, "time": {"category": {"index": {"2024": 0, "2025": 1}}},
                       "crops": {"category": {"index": {"C1100": 0}}}, "strucpro": {"category": {"index": {"AR_THS_HA": 0}}}}}
    assert E.table(j) == {("FR", "C1100", "AR_THS_HA", 2025): (7, "e")}


# ---- data on file
def test_european_calendars_are_cited_and_regions_carry_a_winter_temperature():
    cals = json.loads((ROOT / "data" / "crop_calendars.json").read_text())["data"]
    for iso in ("GBR", "HUN", "BGR", "CZE", "DNK", "SWE", "LTU", "LVA", "EST", "SVK", "HRV", "SRB", "BEL"):
        assert cals[iso]["wheat"].get("source"), iso
    import refresh_winter_temps as W
    have = json.loads((ROOT / "data" / "ref" / "winter_temps.json").read_text())["data"]
    assert not [p for p in W.points() if f"{p[0]},{p[1]}" not in have]


if __name__ == "__main__":
    fails = 0
    for _n, _f in sorted(globals().items()):
        if _n.startswith("test_") and callable(_f):
            try:
                _f()
                print("ok  ", _n)
            except Exception as e:  # noqa: BLE001 - any error is a failed test
                fails += 1
                print("FAIL", _n, type(e).__name__, e)
    print(f"{fails} failed" if fails else "all passed")
    raise SystemExit(1 if fails else 0)
