"""Tests for scripts/_crop_condition.py (no network): the risk score's "Crop condition now" term reads the
crop_signals.json regions the reports show, weighted by each region's national area share (in percent)."""
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import _crop_condition as cc  # noqa: E402

NOW = datetime(2026, 12, 20, tzinfo=timezone.utc)


def reg(rid, crop, level, share, stage="growing", pct=None, scope="province", as_of="2026-12-16", iso="BRA"):
    vhi = {"pct": pct, "as_of": as_of, "basis_scope": scope} if pct is not None else {}
    return {"id": rid, "iso": iso, "country": "Brazil", "crop": crop, "crop_label": crop, "place": rid, "level": level,
            "share_of_national": share, "share_basis": "harvested area, CROPGRIDS v1.08 (about 2020)", "stage": stage,
            "signals": {"vhi": vhi}}


def run(regions, problem=None):
    real = cc.load_input
    cc.load_input = lambda name, *a, **k: ({"as_of_date": "2026-12-20", "regions": regions}, {}, problem)
    try:
        return cc.compute(now=NOW)
    finally:
        cc.load_input = real


def main():
    fails = []
    out, _ = run([
        reg("a", "maize", "alert", 30.0),            # 100 points, weight 30
        reg("b", "maize", "none", 0.8),              # 0.8 percent, not 80 percent
        reg("c", "wheat", "watch", 10.0, stage="off season", pct=1.0),   # off season: no satellite term
        reg("d", "coffee", "alert", 50.0),           # non-food: left out
        reg("e", "rice", "no_data", 20.0),           # no reading: left out
        reg("f", "rice", "none", 20.0, pct=10.0),    # sat 80
        reg("g", "soybeans", "none", 5.0, pct=0.0, scope="national"),   # national VHI: not the region's own
    ])
    b = out.get("BRA")
    if not b:
        fails.append("BRA missing")
    else:
        maize = 100 * 30.0 / 30.8
        ew = (maize + 100 / 4 + 0 + 0) / 4
        want = round(0.75 * ew + 0.25 * 80.0, 1)
        if b["value"] != want:
            fails.append(f"value {b['value']} != {want} (area-weighted levels, percent shares, crops equal)")
        sp = b["sub_provenance"]
        if sp["n_crops"] != 4 or sp["n_rows"] != 5 or sp["sat_component"] != 80.0:
            fails.append(f"coffee and no_data left out, only in-season province VHI scored: {sp}")
    out, summ = run([reg("a", "maize", "alert", 30.0)], problem="stale")
    if out or "stale" not in summ["status"]:
        fails.append(f"a stale crop_signals.json must leave every country out: {summ}")
    out, _ = run([reg("a", "maize", "warning", None), reg("b", "maize", "none", 40.0)])
    if out["BRA"]["quality_flag"] != "partial" or out["BRA"]["value"] != round(100 * 3 / 4 / 2, 1):
        fails.append(f"a missing share gives equal weights and a partial flag: {out['BRA']['value']}")
    done = {**reg("a", "maize", "season_result", 40.0, stage="harvest"), "result": "warning"}
    if run([done])[0]["BRA"]["value"] != 75.0 or run([{**done, "stage": "off season"}])[0]["BRA"]["value"] != 0.0:
        fails.append("a harvest under way counts with its result, a harvest that is over does not")
    for x in fails:
        print("FAIL", x)
    print("PASS - crop condition" if not fails else f"{len(fails)} failure(s)")
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
