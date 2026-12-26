#!/usr/bin/env python3
"""A harvest gets an El Niño figure only if its effect beat 'no effect' on winters it was not fitted on."""
import json
import math
import os
import random
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts"))
import build_enso_outlook as O  # noqa: E402
import build_enso_portfolio_hindcast as P  # noqa: E402


def load(name):
    return json.load(open(os.path.join(ROOT, "data", name), encoding="utf-8"))["data"]


def test_sign_flip_p_is_exact():
    assert P.sign_flip_p([1, 1, 1]) == 1 / 8 and P.sign_flip_p([-1, -1, -1]) == 1.0
    assert P.sign_flip_p([1.0] * 7) == 1 / 128


def test_shrink_goes_to_zero_with_noise():
    assert P.shrink_factor(0.01, 0.02, 0.1) == 0.0                      # slopes no wider than their own noise
    assert P.shrink_factor(0.05, 0.01, 0.1) > P.shrink_factor(0.05, 0.01, 0.4) > 0


def test_a_real_effect_passes_and_noise_does_not():
    """Positive and negative control: the bar can be cleared, so 'none passes' is a finding and not a broken test."""
    rnd = random.Random(7)
    oni = P.M.load_oni()
    real = P.M.load_calendars()["ZAF"]["corn"]
    shift = P.M.shift_for(real)
    panel, cal = {}, {}
    for iso, eff in (("AAA", -0.25), ("BBB", 0.0), ("CCC", 0.0), ("DDD", 0.0)):
        cal[iso] = {"corn": real}
        panel[iso] = {"corn": {y: {"yield": 3000 * math.exp(0.01 * (y - 1961) + eff * max(oni.get(y + shift, 0), 0) + rnd.gauss(0, 0.05)),
                                   "prod": 1e6} for y in range(1961, 2025)}}
    shown = {(i, "corn") for i in panel}
    r = P.size_test(oni, cal, panel, shown, {})
    assert r["passing"] == ["AAA/corn"], {k: (v["p"], v["q"]) for k, v in r["pairs"].items()}
    assert r["pairs"]["AAA/corn"]["below_trend"]["el_nino_below"] >= 7


def test_only_a_passing_pair_is_a_headline():
    base = {"winters": 7, "error_log_pts": 1, "error_no_effect_log_pts": 2, "q": 0.05,
            "below_trend": {"el_nino_below": 8, "el_nino_harvests": 9, "other_below": 11, "other_harvests": 42}}
    s = {"pairs": {"A/corn": dict(base, passes=True), "B/corn": dict(base, passes=False)}}
    assert O.model_quality("A/corn", "shown", s)["headline"] is True
    b = O.model_quality("B/corn", "shown", s)
    assert b["headline"] is False and "8 of 9 harvests were below trend" in b["reason"]
    assert O.model_quality("A/corn", "shown", {})["headline"] is False   # no test on file: no figure


def test_files_follow_the_rule():
    st, out, dist, repl = (load(f"enso_{n}.json") for n in ("portfolio_hindcast", "outlook", "distribution", "replacement"))
    ok = {f"{r['iso']}/{r['crop']}" for r in out["rows_all"] if r["headline"]}
    assert ok == set(out["pairs_with_a_figure"]) <= set(st["size_test"]["passing"])
    assert set(dist["total"]["pairs"]) <= ok and bool(dist["total"]["pairs"]) == bool(dist["total"]["change_kt"])
    assert {f"{w['iso']}/{w['crop']}" for w in out["who_pays"]} <= ok and {f"{p['iso']}/{p['crop']}" for p in repl["pairs"]} <= ok
    for r in out["rows_all"]:
        if r["status"] == "shown":
            b = r["past_el_nino"]
            assert b["el_nino_harvests"] == len(b["years_below"]) + len(b["years_not_below"]) and b["el_nino_below"] == len(b["years_below"])


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn(); print("ok", name)
