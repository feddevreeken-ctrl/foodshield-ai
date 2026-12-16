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
