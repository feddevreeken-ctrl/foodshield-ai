"""Rules of scripts/build_crop_signals.py: stage gating, and no level on modelled or published data alone."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import build_crop_signals as B  # noqa: E402

ND = {"basis": "no_data"}


def sig(vhi=None, rain=None, enso=None, forecast=None, price=None):
    return {"vhi": vhi or ND, "rain": rain or ND, "soil": ND, "heat": ND, "forecast": forecast, "enso": enso, "price": price}


VHI_SEVERE = {"basis": "observed", "value": 20, "pct": 5, "weeks_stressed": 4, "label": "severe drought", "as_of": "2026-12-09"}
RAIN_DRY = {"basis": "observed", "spi_30d": -1.7, "pct_of_normal": 35, "window": "since Oct 2026", "label": "severely dry", "as_of": "2026-12-10"}
RAIN_OK = {"basis": "observed", "spi_30d": 0.1, "pct_of_normal": 98, "window": "since Oct 2026", "as_of": "2026-12-10"}
ENSO_LOSS = {"basis": "modelled", "change_pct": -40.0, "tier": "moderate"}


def level(st, s):
    fam, mod, pr = B.score(st, s)
    return B.level_of(st, s, fam, mod, pr)


def test_modelled_alone_never_sets_a_level():
    s = sig(vhi={"basis": "observed", "value": 60, "pct": 70, "weeks_stressed": 0}, rain=RAIN_OK, enso=ENSO_LOSS,
            forecast={"dry": {"fired": True}, "basis": "modelled"})
    assert level("grain fill", s) == "none"


def test_published_alone_never_sets_a_level():
    s = sig(rain=RAIN_OK, enso={"basis": "published", "change_pct": -20})
    assert level("growing", s) == "none"


def test_two_strong_observed_families_alert():
    assert level("grain fill", sig(vhi=VHI_SEVERE, rain=RAIN_DRY)) == "alert"


def test_modelled_lifts_one_step_only_with_observed():
    s = sig(rain={"basis": "observed", "spi_30d": -1.1, "pct_of_normal": 90, "window": "since Oct 2026"}, enso=ENSO_LOSS)
    assert level("growing", s) == "warning"
    s["enso"] = None
    assert level("growing", s) == "watch"


def test_off_season_stress_not_scored():
    assert level("off season", sig(vhi=VHI_SEVERE, rain=RAIN_DRY)) == "none"


def test_no_reading_is_no_data():
    assert level("growing", sig()) == "no_data"


def test_rollup_small_share_steps_down():
    r = {"level": "alert", "share_of_national": 5.0}
    assert B._down(r["level"], 2, True) == "watch"
    assert B._down("watch", 2, True) == "watch"


# 2026-12-16: notable readings (rain under 70% / over 150% of normal; VHI 10+ points in 4 weeks or 4+ weeks stressed)
# are named in the reason even when they do not set the level, and never contradict the number beside them.
RAIN_LOW_USUAL = {"basis": "observed", "spi_30d": -0.7, "pct_of_normal": 46, "window": "last 30 days", "label": "near normal",
                  "as_of": "2026-12-10"}
VHI_OK_UP = {"basis": "observed", "value": 54, "trend_4w": 10.7, "weeks_stressed": 0, "label": "no stress",
             "basis_scope": "province", "as_of": "2026-12-09"}


def _reason(st, s):
    fam, mod, pr = B.score(st, s)
    return B.reason("palm_oil", st, s, fam, B.level_of(st, s, fam, mod, pr), None, mod)


def test_notable_rain_named_without_contradiction():
    s = sig(vhi=VHI_OK_UP, rain=RAIN_LOW_USUAL)
    assert level("growing", s) == "none"
    t = _reason("growing", s)
    assert "No stress signal" not in t
    assert "54% below normal over the last 30 days" in t
    assert "within the usual range" in t and "SPI -0.7" in t
    assert "near normal" not in t
    assert "up 11 points in 4 weeks" in t


def test_unremarkable_readings_say_no_stress():
    t = _reason("growing", sig(vhi={**VHI_OK_UP, "trend_4w": 2.0}, rain=RAIN_OK))
    assert t.startswith("No stress signal during growing")


def test_off_season_notable_is_context_only():
    s = sig(vhi={**VHI_OK_UP, "value": 37, "weeks_stressed": 9}, rain=RAIN_OK)
    t = _reason("off season", s)
    assert t.startswith("Off season, not scored: vegetation below the stress line (VHI 37, 9 weeks running)")
    assert level("off season", s) == "none"


def test_national_vhi_marked_and_not_named_as_local():
    rec = {"vhi": 54.0, "class": "normal", "class_label": "no stress", "vhi_pct_1991_2020": 60, "change_4w": 10.7,
           "trend": "rising", "series_key": "NGA:0", "as_of": "2026-12-09", "source_url": "x"}
    from datetime import date
    v = B.sig_vhi("nga-palm", "NGA", {"regions": {"nga-palm": rec}}, {}, date(2026, 12, 15))
    assert v["basis_scope"] == "national"
    t = _reason("growing", sig(vhi=v, rain=RAIN_OK))
    assert "up 11 points" not in t and "vegetation" not in t.lower()
    rec2 = dict(rec, series_key="NGA:12")
    assert B.sig_vhi("nga-palm", "NGA", {"regions": {"nga-palm": rec2}}, {}, date(2026, 12, 15))["basis_scope"] == "province"


def test_notable_boundaries_and_tags():
    r = lambda pct, win="last 30 days", spi=-0.5: {"basis": "observed", "spi_30d": spi, "pct_of_normal": pct, "window": win, "as_of": "2026-12-10"}
    assert "below normal" not in _reason("growing", sig(vhi={**VHI_OK_UP, "trend_4w": 0}, rain=r(70)))
    assert "31% below normal" in _reason("growing", sig(vhi={**VHI_OK_UP, "trend_4w": 0}, rain=r(69)))
    wet = _reason("planting", sig(vhi={**VHI_OK_UP, "trend_4w": 0}, rain=r(151, "since Oct 2026", 0.4)))
    assert "151% of normal since Oct 2026, not scored when wet outside harvest" in wet and "usual range" not in wet
    assert "points in 4 weeks" not in _reason("growing", sig(vhi={**VHI_OK_UP, "trend_4w": 9.9}, rain=RAIN_OK))
    assert "not scored at planting" in _reason("planting", sig(vhi={**VHI_OK_UP, "trend_4w": -12}, rain=RAIN_OK))
    usual = _reason("growing", sig(vhi={**VHI_OK_UP, "value": 35, "weeks_stressed": 6, "pct": 55}, rain=RAIN_OK))
    assert "below the stress line (VHI 35, 6 weeks running), usual for this region" in usual
    short = _reason("planting", sig(vhi={**VHI_OK_UP, "value": 34, "normal": 42, "weeks_stressed": 2}, rain=RAIN_OK))
    assert "VHI 34, normal 42 for the week, 2 weeks running), not scored at planting" in short
    grow = _reason("growing", sig(vhi={**VHI_OK_UP, "value": 34, "normal": 42, "weeks_stressed": 2, "pct": 25}, rain=RAIN_OK))
    assert "only 2 weeks so far, under the 3-week rule" in grow and "No stress signal" not in grow


def test_scored_national_vhi_says_national():
    v = {"basis": "observed", "value": 20, "pct": 5, "weeks_stressed": 4, "label": "severe drought", "basis_scope": "national", "as_of": "2026-12-09"}
    assert _reason("growing", sig(vhi=v, rain=RAIN_OK)).startswith("National vegetation average stressed")


def test_place_strips_own_crop_word_only():
    assert B.place("East Java maize", "corn") == "East Java"
    assert B.place("Ashanti cocoa belt", "cocoa") == "Ashanti"
    assert B.place("Corn Belt (central Iowa)", "corn") == "Corn Belt (central Iowa)"
    assert B.place("western Rajasthan pearl millet", "millet") == "western Rajasthan"


def test_outlook_modelled_then_published_then_none():
    eo = {"cases": {"observed": {"oni": 2.5, "label": "SON 2026 observed"}},
          "drill": [{"iso": "IDN", "crop": "corn", "change_pct_observed": 3.2, "harvest": "Feb\u2013Apr 2027", "tier": "exploratory",
                     "where": "weak", "year_from": 1961, "year_to": 2024}]}
    o = B.sig_outlook("IDN", "corn", eo, [], "2026-12-16", None)
    assert o["basis"] == "modelled" and o["change_pct"] == 3.2 and o["oni"] == 2.5 and o["harvest"] == "Feb-Apr 2027"
    pub = [{"iso": "IDN", "crop": "rice", "effect_text": "Paddy falls \u22127%", "source_name": "Naylor 2002", "source_url": "u"}]
    p = B.sig_outlook("IDN", "rice", eo, pub, None, "2026-12-15")
    assert p["basis"] == "published" and p["text"] == "Paddy falls -7%"
    assert B.sig_outlook("ESP", "wheat", eo, pub, None, None) is None


def test_every_calendar_pair_has_a_region_or_a_reason():
    import json
    root = Path(__file__).resolve().parent.parent / "data"
    cals = json.loads((root / "crop_calendars.json").read_text())["data"]
    out = json.loads((root / "crop_signals.json").read_text())["data"]
    regs = {(r["iso"], r["crop"]) for r in out["regions"]}
    told = {(u["iso"], u["crop"]) for u in out.get("unmonitored", []) if u.get("reason")}
    key = getattr(B, "CROP_KEY", {})
    gaps = [(i, c) for i, v in cals.items() for c in v
            if (i, key.get(c, c)) not in regs and (i, key.get(c, c)) not in told]
    assert not gaps, f"{len(gaps)} calendar pairs with neither a region nor a stated reason: {gaps[:10]}"


if __name__ == "__main__":   # plain `python3 tests/test_crop_signals.py` runs every test (no pytest needed)
    fails = 0
    for _n, _f in sorted(globals().items()):
        if _n.startswith("test_") and callable(_f):
            try:
                _f()
                print("ok  ", _n)
            except Exception as e:  # noqa: BLE001 - any error is a failed test
                fails += 1
                print("FAIL", _n, e)
    print(f"{fails} failed" if fails else "all passed")
    raise SystemExit(1 if fails else 0)
