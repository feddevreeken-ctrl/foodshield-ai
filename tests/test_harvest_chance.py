"""The chance of a poor harvest: reading a season, picking the live season, the level, and what happens without the file."""
import gzip
import json
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import _harvest_chance as H  # noqa: E402
import build_crop_signals as B  # noqa: E402

CAL = {"plant": [4, 5], "harvest": [9, 10], "perennial": False}
z = {(2026, m): [-1.0, -1.0, -1.0] for m in range(4, 9)}

assert H.months(CAL, 2026, 1) == [(2026, m) for m in range(4, 9)]
assert H.months({"plant": [10], "harvest": [6]}, 2026, 2)[0] == (2025, 10) and H.months({"plant": [10], "harvest": [6]}, 2026, 2)[-1] == (2026, 4)
assert H.reading({(2026, 7): [1.0, None, 1.0]}, [(2026, 7)], {7}) is None, "a missing half is no reading, not a usual one"
assert H.live_season(CAL, date(2026, 8, 20), z) == (2026, 1, 1)
assert H.live_season(CAL, date(2026, 10, 20), {**z, (2026, 9): [0, 0, 0], (2026, 10): [3, 3, 3]}) == (2026, 0, 0), "the reading stops at harvest start"
assert H.live_season(CAL, date(2026, 12, 20), z) == "off_season"
assert H.live_season(CAL, date(2026, 4, 20), {(2026, 4): [0, 0, 0]}) == "too_early"
assert H.live_season(CAL, date(2026, 8, 20), {(2026, 5): [0, 0, 0]}) == "no_reading", "a reading months old gives no chance"

assert [H.level(p, 0.2) for p in (0.2, 0.3, 0.4, 0.6)] == ["none", "watch", "warning", "alert"]
assert H.level(0.6, 0.55) == "watch", "a place where poor harvests are common is not a flag by itself"
assert H.level(0.6, 0.2, lead=3) == "warning" and H.level(0.6, 0.2, here=False) == "warning"
assert [H.round5(p) for p in (0.02, 0.424, 0.426, 0.493, 0.5)] == [0, 40, 45, 45, 50]

no = {"tested": False, "why": "year_round"}
assert B.public_level("alert", no) == "warning" and B.public_level("watch", no) == "watch" and B.public_level("no_data", no) == "no_data"
assert B.public_level("alert", {"tested": False, "why": "too_early"}) == "watch"
skill = {"tested": False, "why": "no_skill_crop"}
assert B.public_level("warning", skill, True) == "watch" and B.public_level("warning", skill, False) == "warning", "Watch only where both tests show no skill"
assert B.public_level("warning", {"tested": False, "why": "year_round"}, True) == "warning"
assert B.public_level("warning", {"tested": True, "level": "none"}) == "watch" and B.public_level("watch", {"tested": True, "level": "none"}) == "none"
assert B.public_level("alert", None) == "warning", "without the model file no level claims an even chance"

ref = json.load(gzip.open(ROOT / "data/ref/harvest_chance.json.gz", "rt"))
assert all(min(m["sd"]) > 0 for m in ref["models"].values())
for n in ("1", "2"):
    r, p = ref["record"][n], ref["past_only"][n]
    assert r["right_pct"] > r["flags_usual_pct"] + 10 and p["right_pct"] > p["flags_usual_pct"] + 10, "flags must beat the usual rate"
got = H.chance(ref, z, CAL, {7, 8}, date(2026, 8, 20), "USA", "corn", "usa-corn")
assert got["tested"] and 0 < got["p"] < 1 and got["like"]["n"] == 40 and len(got["like"]["top"]) == 5
good = H.chance(ref, {k: [1.0] * 3 for k in z}, CAL, {7, 8}, date(2026, 8, 20), "USA", "corn", "usa-corn")
assert good["p"] < got["p"], "healthier plants, lower chance"
assert H.chance(ref, z, CAL, {7}, date(2026, 8, 20), "IND", "corn", "x")["why"] == "no_skill_country"
assert H.chance(ref, z, {**CAL, "perennial": True}, {7}, date(2026, 8, 20), "IDN", "oil_palm", "x")["why"] == "year_round"

page = json.loads((ROOT / "data/crop_signals.json").read_text())["data"]
for r in page["regions"]:
    c = r["chance"]
    assert c and (c["tested"] or c["why"]), r["id"]
    if c["tested"]:
        assert r["signals"]["vhi"]["basis"] == "observed" and c["as_of"][:7] <= c["read_to"] and (c["here"] or r["level"] != "alert"), r["id"]
    assert r["level"] != "alert" or c["tested"] and c["pct"] >= 50, r["id"] + ": Alert without a tested chance"
print("ok")
