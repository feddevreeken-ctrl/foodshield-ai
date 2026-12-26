#!/usr/bin/env python3
"""Supplier concentration in the risk score is about a staple grain, and only where the shares are a real measurement."""
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts"))
from build_countries_dataset import STAPLES, staple_supplier_conc  # noqa: E402
from validate_fdrs import weak_component_caveat  # noqa: E402

BY = {"by_cereal": {"wheat": {"imports_kt": 90, "supply_kt": 100}, "maize": {"imports_kt": 100, "supply_kt": 1000},
                    "rice": {"imports_kt": 50, "supply_kt": 100}}}
KCAL = {"wheat_kcal": 300, "maize_kcal": 900, "rice_kcal": 100}
TM = {"imp": {"AAA": {"palmoil": {"t": 999, "y": 2024, "p": [["MYS", 999, 0]]},
                      "wheat": {"t": 100, "y": 2024, "p": [["CAN", 60, 0], ["ARG", 20, 0], ["AUS", 20, 0]]},
                      "maize": {"t": 100, "y": 2024, "p": [["TZA", 100, 0]]}}}}


def test_picks_the_staple_with_most_calories_from_abroad():
    r = staple_supplier_conc("AAA", BY, KCAL, TM, {})     # wheat 270 kcal from abroad, maize 90, although more maize is eaten
    assert r["staple"] == "wheat" and abs(r["hhi"] - 0.44) < 1e-9 and r["top_supplier"] == "CAN", r


def test_newer_own_filing_wins():
    ct = {"AAA": {"wheat": {"year": 2025, "top_suppliers": [{"iso3": "RUS", "share_pct": 50}, {"iso3": "CAN", "share_pct": 30}]}}}
    r = staple_supplier_conc("AAA", BY, KCAL, TM, ct)
    assert r["year"] == 2025 and abs(r["hhi"] - 0.34) < 1e-9, r          # no scaling up of the 20% that is not named


def test_silent_exporter_is_not_a_measurement():
    tm = {"imp": {"AAA": {"wheat": {"t": 100, "y": 2024, "p": [["ROU", 90, 1], ["UKR", 10, 1]], "x": ["RUS"]}}}}
    assert staple_supplier_conc("AAA", BY, KCAL, tm, {}) is None
    palm = {"quality_flag": "sourced", "_supplier_basis": "palm_oil", "value": [90, 10]}
    assert staple_supplier_conc("AAA", BY, KCAL, tm, {}, palm, {"value": ["MYS", "IDN"]}) is None
    own = dict(palm, _supplier_basis="wheat", value=[40, 30], as_of="2024", source="UN Comtrade")
    r = staple_supplier_conc("AAA", BY, KCAL, tm, {}, own, {"value": ["ROU", "RUS"]})
    assert r["top_supplier"] == "ROU" and abs(r["hhi"] - 0.25) < 1e-9, r


def test_published_score_uses_a_staple():
    """In countries.json, once built with this rule, no measured supplier part may rest on coffee, fertilizer, beef or palm oil."""
    rows = json.load(open(os.path.join(ROOT, "data", "countries.json"), encoding="utf-8"))["data"]["countries"]
    sub = [(k, (r.get("supplier_conc") or {}).get("sub_provenance") or {}) for k, r in rows.items()
           if (r.get("supplier_conc") or {}).get("quality_flag") == "sourced"]
    if not any("picked_by" in s for _, s in sub):
        print("  (countries.json not rebuilt yet: skipped)")
        return
    assert not [k for k, s in sub if s.get("supplier_basis") not in STAPLES]


def test_caveat_follows_the_numbers():
    row = {"name": "economic-access", "weight": 0.12, "n": 56}
    assert "economic-access (weight 0.12, rho +0.16, n 56)" in weak_component_caveat([dict(row, rho_vs_ipc_pct=0.1594)])
    assert "economic-access" not in weak_component_caveat([dict(row, rho_vs_ipc_pct=0.45)])


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn(); print("ok", name)
