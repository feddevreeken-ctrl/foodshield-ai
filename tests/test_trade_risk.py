#!/usr/bin/env python3
"""Trade at risk: who is listed for a harvest in trouble, how the share of use is worked out, and that the published file agrees with its sources."""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import build_trade_risk as T  # noqa: E402

REG = [{"id": "ZAF-a-maize", "iso": "ZAF", "crop": "maize", "level": "warning", "share_of_national": 40},
       {"id": "ZAF-b-maize", "iso": "ZAF", "crop": "maize", "level": "watch", "share_of_national": 20},
       {"id": "MWI-a-maize", "iso": "MWI", "crop": "maize", "level": "alert", "share_of_national": 50}]
TRADE = {"maize": {"world_t": 1e8, "year": 2024, "top_exporters": [{"iso": "ZAF", "t": 2e6}]}}
buy = lambda t, share, **k: {"imp": {"maize": {"t": 100 * t / share, **k, "partners": [{"iso": "ZAF", "t": t, "share_pct": share, "basis": "reported"}]}}}  # noqa: E731
MATRIX = {"BWA": buy(200000, 99), "FRA": buy(500, 40), "KEN": buy(9000, 5), "ETH": buy(20000, 94), "SDN": buy(20000, 90),
          "LBY": buy(50000, 98, mix_incomplete=["RUS"]), "NAM": buy(50000, 100)}
PSD = {"BWA": {"corn": {"consumption_kt": 300, "imports_kt": 270}}, "ETH": {"corn": {"consumption_kt": 9000, "imports_kt": 10}}, "NAM": {"corn": {"consumption_kt": 400, "imports_kt": 200}}}


def test_build():
    rows, home = T.build(REG, TRADE, MATRIX, PSD)
    assert [r["iso"] for r in rows] == ["ZAF"] and [r["iso"] for r in home] == ["MWI"], "a harvest that is not exported stays at home"
    z = rows[0]
    assert (z["level"], z["area_pct"], z["world_pct"], z["regions"]) == ("warning", 40, 2.0, 2), "only the flagged regions count"
    got = {b["iso"]: b["use_pct"] for b in z["buyers"]}
    assert got == {"BWA": 89, "SDN": None}, "small, minor and hardly importing buyers are left out, as are rows with a missing large seller or under half of the imports; no USDA row means no share of use"


def test_lean():
    assert [(x["iso"], x["from"], x["use_pct"]) for x in T.lean("maize", "corn", MATRIX, PSD)] == [("BWA", "ZAF", 89)]


def test_published():
    load = lambda n: json.loads((ROOT / "data" / n).read_text())["data"]  # noqa: E731
    d, level = load("trade_risk.json"), {r["id"]: r["level"] for r in load("crop_signals.json")["regions"]}
    for s in d["sellers"] + d["at_home"]:
        assert all(level[i] in ("warning", "alert") for i in s["flagged"]), f"{s['iso']} {s['key']}: a flagged region is no longer at that level; rebuild"
        assert s["area_pct"] is None or 0 <= s["area_pct"] <= 100
    for s in d["sellers"]:
        for b in s["buyers"]:
            p = next(q for q in load(f"tm/{b['iso']}.json")["imp"][s["key"]]["partners"] if q["iso"] == s["iso"])
            assert abs(p["share_pct"] - b["share_pct"]) <= 0.5 and (b["use_pct"] is None or b["use_pct"] <= b["share_pct"])


for name, fn in list(globals().items()):
    if name.startswith("test_") and callable(fn):
        fn()
print("trade risk: ok")
