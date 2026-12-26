"""Crop stress weights, season memory, effects, exposure and disruption (2026-12-24). Run: python3 tests/test_crop_logic_2026_12_24.py"""
import json
import subprocess
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import _crop_effect as CE  # noqa: E402
import _crop_stress as CS  # noqa: E402
import build_crop_signals as B  # noqa: E402

PANEL, HIST, _U, _T = CS.load()
MB = lambda a, b: [(a - 1 + i) % 12 + 1 for i in range((b - a) % 12 + 1)]  # noqa: E731
CORN = {"plant": [4, 5], "harvest": [9, 10]}


def _rain(pct, mm, normal, spi):
    return {"basis": "observed", "spi_30d": spi, "pct_of_normal": pct, "mm": mm, "normal_mm": normal, "window": "since Oct 2026"}


def _spell(kind, spi, mm, to, frm="2026-04-01", end="2026-05-31"):
    return [{"stage": "planting", "from": frm, "to": end, "ended": True, "normal_mm": 200, kind: {"spi": spi, "mm": mm, "normal_mm": 100, "to": to}}]


def _earlier(stages, today, pct):
    return CS.earlier_rain(stages, "corn", today, CORN, MB, {"basis": "observed", "pct": pct}, PANEL, HIST, 100)


def test_a_small_shortfall_never_scores():
    assert B.rain_rule("growing", _rain(40, 11.9, 29.5, -0.9))[0] == 0
    assert B.rain_rule("growing", _rain(40, 40, 100, -0.9)) == (2, "season", 40)


def test_an_old_shortfall_is_one_point_when_the_last_month_was_normal():
    assert B.rain_rule("growing", _rain(31, 15.8, 51.2, -0.02)) == (1, "season", 31)
    assert B.rain_rule("growing", _rain(31, 15.8, 51.2, None)) == (1, "season", 31)


def test_hot_days_are_judged_against_the_usual_spread():
    assert CS.past_usual(57, 49, 90 * .25) == 0      # US cotton: a long season where hot days are normal
    assert CS.past_usual(12, 2, 2) == 2 and CS.past_usual(4, 1, .5) == 0


def test_too_much_rain_at_planting_is_remembered_only_while_plants_stay_weak():
    wet = _spell("wettest", 2.1, 260, "2026-05-10")
    for pct, state, points in ((20, "still weak", 1), (80, "recovered", 0)):
        got = _earlier(wet, date(2026, 8, 1), pct)
        assert [(e["side"], e["state"], e["points"]) for e in got] == [("wet", state, points)], got
    assert _earlier(wet, date(2026, 6, 5), 80)[0]["state"] == "too early to see"
    assert not _earlier(_spell("wettest", 2.1, 60, "2026-05-10"), date(2026, 8, 1), 20)      # under 100 mm


def test_a_dry_flowering_counts_until_harvest_even_when_the_field_greens_up():
    dry = _spell("driest", -1.9, 20, "2026-07-25", "2026-06-15", "2026-07-31")
    got = _earlier(dry, date(2026, 9, 5), 90)
    assert [(e["stage"], e["state"], e["points"]) for e in got] == [("middle", "stays", 1)], got


def test_crops_differ_in_what_hurts_them():
    w = lambda c, st, side: CS.weight(c, st, side, True, PANEL, HIST)["w"]  # noqa: E731
    assert w("corn", "middle", "dry") == 2 and w("corn", "planting", "wet") == 1
    assert w("rice", "middle", "wet") <= 1
    assert all(CS.table(c, PANEL, HIST) for c in ("corn", "wheat", "rice", "soybeans", "potatoes"))


def test_late_rain_never_quotes_a_yield_loss():
    ref = {"link": {"linked": True, "low_n": 8, "below": 7, "mean_pct": -9, "min_pct": -20, "max_pct": 1, "years": [1984, 2024], "q": .01}}
    run = lambda d: CE.effect("wheat", ref, None, 10, None, None, d, None, [], {}, None)["harvest"]["fits"]  # noqa: E731
    assert run({"side": "wet", "stage_label": "harvest"}) == "no"
    assert run({"side": "wet", "stage_label": "planting"}) == "if_weak" and run({"side": "dry", "stage_label": "flowering"}) == "yes"


def _sig(**kw):
    none = {"basis": "no_data"}
    base = {"vhi": {**none, "value": None}, "rain": dict(none), "soil": dict(none), "heat": dict(none), "forecast": {}, "enso": None}
    return {**base, **kw}


def test_a_harvest_across_new_year_keeps_its_year():
    cal = {"plant": [6, 7], "harvest": [11, 12, 1]}
    assert [CE.harvest_year(cal, date(y, m, 15)) for y, m in ((2026, 10), (2026, 11), (2027, 1), (2027, 2))] == [2026, 2026, 2026, 2027]


def test_the_side_that_sets_the_points_sets_the_words():
    early = {"side": "dry", "stage": "planting", "stage_label": "planting", "state": "still weak", "points": 1, "mm": 5, "normal_mm": 90,
             "to": "2026-11-01", "tested": None, "say": None, "lift": True}
    rain = {"basis": "observed", "spi_30d": 1.6, "mm_30d": 200, "normal_mm_30d": 90, "pct_of_normal": 120, "mm": 200, "normal_mm": 170, "window": "since Nov 2026"}
    sig = _sig(rain=rain, sens={"dry": 1, "wet": 1}, earlier=[early], forecast={"dry": {"fired": True}})
    fam, modelled = B.score("growing", sig, "corn")
    assert fam == {"rain": 1} and modelled and B.direction("growing", sig, fam, "corn") == "dry"
    assert "too wet during" not in B.reason("corn", "growing", sig, fam, "warning", None, modelled).lower()
    early["lift"] = False      # the evidence for that earlier event is too thin for a forecast to raise it
    assert B.score("growing", sig, "corn")[1] is False


def test_a_dry_forecast_never_lifts_a_frost():
    sig = _sig(cold_nights={"points": 1}, sens={"cold": 1, "dry": 1}, forecast={"dry": {"fired": True}})
    assert B.score("growing", sig, "wheat") == ({"cold": 1}, False)


def test_winter_rest_does_not_claim_that_earlier_rain_counts():
    e = {"side": "dry", "stage_label": "planting", "state": "stays", "mm": 5, "normal_mm": 90, "to": "2026-11-01"}
    assert "cannot make that up later" in B.earlier_text(e) and "not scored" in B.earlier_text(e, False) and "make that up" not in B.earlier_text(e, False)


def test_new_temperature_cells_are_filled_over_several_runs(tmp=None):
    import tempfile
    import _sat_regions as SR
    import refresh_crop_temps as R
    keep = R.OUT, R.KEEP_DAYS, R.MAX_DAYS, R.read_day, SR.rows, R.cell
    try:
        with tempfile.TemporaryDirectory() as d:
            R.OUT, R.KEEP_DAYS, R.MAX_DAYS, R.cell = Path(d) / "t.json", 10, 4, lambda la, lo: (la, lo)
            R.read_day = lambda day, cells: [[1] * len(cells), [0] * len(cells)]
            SR.rows = lambda: [{"lat": 1, "lon": 1}]
            for _ in range(3):
                assert R.main() == 0
            SR.rows = lambda: [{"lat": 1, "lon": 1}, {"lat": 2, "lon": 2}]
            left = []
            for _ in range(4):
                assert R.main() == 0
                doc = json.loads(R.OUT.read_text())
                left.append(sum(v[0][1] is None for v in doc["days"].values()))
            assert left == [6, 2, 0, 0] and "fill" not in doc["_meta"], left
            R.OUT.write_text('{"_meta": {}, "data": {}}')      # the stub a crashed first run leaves
            assert R.main() == 0 and len(json.loads(R.OUT.read_text())["days"]) == 4
            R.OUT.write_text(json.dumps(doc))

            def down(*_a):
                raise OSError("no network")
            first = min(doc["days"])
            short = {**doc, "days": {k: v for k, v in doc["days"].items() if k != first}}
            R.OUT.write_text(json.dumps(short))
            R.read_day = down
            assert R.main() == 1 and json.loads(R.OUT.read_text()) == short
    finally:
        R.OUT, R.KEEP_DAYS, R.MAX_DAYS, R.read_day, SR.rows, R.cell = keep


def test_an_unread_pentad_keeps_the_dry_month_beside_it():
    doc = json.loads((ROOT / "data" / "sat_rain.json").read_text())["data"]["regions"]
    holes = [s for r in doc.values() for s in r.get("stages") or [] if s.get("missing_pentads")]
    assert all("normal_mm" in s and "mm" not in s for s in holes)


def test_a_passage_only_counts_for_crops_that_sail_through_it():
    flows = {"panama": {"exposed": [{"iso": "JPN", "commodity": "maize", "share_of_imports_pct": 60}]}}
    watch = {"panama": {"name": "Panama Canal", "status": "low", "yoy": {"dry_bulk_pct": -40}}}
    assert CE.routes("USA", "corn", {"JPN"}, flows, watch)[0]["buyers"] == [{"iso": "JPN", "share_pct": 60}]
    assert CE.routes("ZAF", "corn", {"JPN"}, flows, watch) == [] and CE.routes("USA", "coffee", {"JPN"}, flows, watch) == []


def test_exposure_is_tonnes_times_flagged_area():
    cc = {"BRA": [{"crop": "soybeans", "level": "warning", "effect": {"flagged_share_pct": 50}}],
          "ARG": [{"crop": "soybeans", "level": "none", "effect": {"flagged_share_pct": 90}}]}
    imp = {"EGY": {"soybeans": {"t": 1e6, "year": 2024, "partners": [{"iso": "BRA", "t": 4e5, "share_pct": 40}, {"iso": "ARG", "t": 6e5, "share_pct": 60}]}},
           "MLT": {"soybeans": {"t": 1e5, "year": 2024, "partners": [{"iso": "BRA", "t": 1e5, "share_pct": 100}]}}}
    got, unknown = CE.exposed(cc, imp)
    assert unknown == []
    assert [(x["iso"], x["exposed_t"], x["exposed_pct"]) for x in got] == [("EGY", 200000, 20.0)], got


def test_published_file_agrees_with_itself():
    d = json.loads((ROOT / "data/crop_signals.json").read_text())["data"]
    ids = [r["id"] for r in d["regions"]]
    assert len(ids) == len(set(ids)) and set(d["meaning"]) >= {"watch", "warning", "alert"}
    for r in d["regions"]:
        assert r["level"] in ("none", "watch", "warning", "alert", "no_data"), r["id"]
        assert r["level"] == "none" or r["reason"], r["id"]
    for x in d["exposed"]:
        assert 0 < x["exposed_pct"] <= 100 and x["exposed_t"] <= x["imports_t"], x["iso"]


def test_modules_check_themselves():
    for m in ("_crop_stress.py", "_crop_disruption.py"):
        subprocess.run([sys.executable, str(ROOT / "scripts" / m)], check=True, cwd=ROOT / "scripts", stdout=subprocess.DEVNULL)


if __name__ == "__main__":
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
