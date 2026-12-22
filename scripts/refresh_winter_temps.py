"""
refresh_winter_temps.py - mean monthly air temperature 1991-2020 at the autumn-sown crop regions
(data/ref/winter_temps.json), which decides in which winter months the crop is growing and in which it is dormant.

Source: NASA POWER climatology point API (T2M, MERRA-2, reanalysis; no key), one call per point. A 1991-2020 normal does
not change, so only points without a value are asked for: a run with no new region makes no request.

Rule (refresh_ew_weather.calendar_for): a month between sowing and harvest whose 1991-2020 mean is below 5 C is dormant.
5 C is the growth threshold of the ETCCDI growing season length index (daily mean temperature above 5 C;
http://etccdi.pacificclimate.org/list_27_indices.shtml). Applying it to a monthly normal is FoodShield's step.
"""
from __future__ import annotations

import json
import os
import time
from datetime import datetime, timezone

from _common import DATA_DIR, http_get
import refresh_ew_weather as EW

OUT = "ref/winter_temps.json"
URL = "https://power.larc.nasa.gov/api/temporal/climatology/point"
MONTHS = "JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split()
MAX_NEW = 150          # points per run (about 2-4 s each)
BUDGET_S = 500


def points() -> list[tuple[float, float]]:
    """Every autumn-sown cereal or rapeseed region at 34N or further north."""
    import _crop_regions as CR
    cals = json.loads((DATA_DIR / "crop_calendars.json").read_text())["data"]
    rows = [tuple(p[:6]) for p in EW.EW_POINTS] + [tuple(t[:6]) for t in CR.REGIONS]
    return sorted({(la, lo) for _i, iso, crop, _a, la, lo in rows
                   if EW.is_winter_crop(crop, CR.REGION_CALS.get(_i) or (cals.get(iso) or {}).get(crop) or {}, la)})


def fetch(la: float, lo: float, deadline: float | None = None) -> list[float]:
    r = http_get(URL, params={"parameters": "T2M", "community": "AG", "latitude": la, "longitude": lo, "start": 1991,
                              "end": 2020, "format": "JSON"}, timeout=60, deadline=deadline)
    t = ((r.json().get("properties") or {}).get("parameter") or {}).get("T2M") or {}
    out = [t.get(m) for m in MONTHS]
    if any(not isinstance(v, (int, float)) or v <= -90 for v in out):
        raise ValueError(f"POWER has no full T2M climatology at {la},{lo}")
    return out


def main() -> int:
    path = DATA_DIR / OUT
    try:
        doc = json.loads(path.read_text())
    except FileNotFoundError:
        doc = {"data": {}}
    todo = [p for p in points() if f"{p[0]},{p[1]}" not in doc["data"]]
    before = (doc.get("_meta") or {}).get("failed") or {}
    todo.sort(key=lambda p: f"{p[0]},{p[1]}" in before)   # points that failed last run go last, so they never block the rest
    failed, t0 = {}, time.monotonic()
    for la, lo in todo[:MAX_NEW]:
        if time.monotonic() - t0 > BUDGET_S or len(failed) >= 5:
            break
        try:
            doc["data"][f"{la},{lo}"] = fetch(la, lo, t0 + BUDGET_S)
        except Exception as e:  # noqa: BLE001 - named below; the point keeps the Dec-Feb fallback until a later run
            failed[f"{la},{lo}"] = f"{type(e).__name__}: {str(e)[:120]}"
    if todo:
        doc["_meta"] = ({"source": "NASA POWER climatology (T2M, MERRA-2 reanalysis), monthly means 1991-2020, C, Jan-Dec",
                    "url": URL, "rule": "months under 5 C are dormant for autumn-sown crops (ETCCDI growing-season threshold)",
                    "generated_at": datetime.now(timezone.utc).isoformat(), "failed": failed})
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(doc, separators=(",", ":")))
        os.replace(tmp, path)
    left = sum(f"{a},{b}" not in doc["data"] for a, b in todo)
    print(f"[{'WARN' if left else 'OK'}] winter_temps: {len(doc['data'])} points on file, {left} still missing"
          + (f" (Dec-Feb rule used there); failed {failed}" if left else ""))
    if todo and left == len(todo):
        raise RuntimeError(f"no winter temperature read: {list(failed.values())[:2]}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
