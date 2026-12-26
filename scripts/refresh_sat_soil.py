#!/usr/bin/env python3
"""refresh_sat_soil.py - soil water at every crop region against the same time of year since 1995 (data/sat_soil.json).

Source: NOAA CPC global daily soil moisture, 0.5 degree, keyless, one day old: a water balance of the top 1.6 m fed by measured rain and
temperature, so modelled. Usual: the same product's monthly means of 1995-2025 at the same cells (data/ref/soil_usual.json.gz,
build_soil_usual.py), drawn between the two months around the date. Not further back: farming and climate were different.

  driest    drier than at this time in every year since 1995
  dry       drier than in 9 of 10 of those years
  wet       wetter than in 9 of 10 of those years (shown, never counted: no more poor harvests than usual came after it)
A dry class also needs 5% less water than usual, so soils that are always full are not marked for a millimetre.
A reading, not a crop level: beside the tested chance it added nothing in 2013-2024 (_meta.record, build_soil_usual.py).

NASA's SMAP record was tried first and left out: from September 2026 a third of all regions read as the driest since 2015, also where
rain was normal and ERA5 saw nothing, so its newest months cannot be set against its own past.
"""
from __future__ import annotations

import gzip
import io
import json
from datetime import date, timedelta

import numpy as np
from PIL import Image

from _common import DATA_DIR, NoAnswer, http_get, keep_last_good, write_json
import _sat_regions as R

BASE = "https://ftp.cpc.ncep.noaa.gov/wd51yf/global_daily/GeoTIFF/w."
USUAL = DATA_DIR / "ref" / "soil_usual.json.gz"
OUT = "sat_soil.json"
MAX_AGE, MIN_OFF, MAX_ODD = 10, -5, 0.45


def cell(lat, lon):
    """(row, column) in the 0.5-degree grid that starts at 90N, 0E."""
    return int((90 - lat) * 2), int((lon % 360) * 2)


def pick(grid, place):
    """The cell's value; on a coast the mean of the land cells around it."""
    i, j = place
    if np.isfinite(grid[i, j]):
        return float(grid[i, j])
    near = [grid[x, y % 720] for x in range(max(0, i - 1), min(len(grid), i + 2)) for y in range(j - 1, j + 2) if np.isfinite(grid[x, y % 720])]
    return float(np.mean(near)) if near else float("nan")


def clean(a):
    a = np.asarray(a, float)
    return np.where((a >= 0) & (a < 2000), a, np.nan)


def around(day):
    """The two months whose middles lie around the day, and the weight of the second."""
    this = date(day.year, day.month, 15)
    a = this if day >= this else (this.replace(day=1) - timedelta(days=1)).replace(day=15)
    b = (a.replace(day=28) + timedelta(days=5)).replace(day=15)
    return a.month, b.month, (day - a).days / (b - a).days


def judge(now, past, least=20):
    past = [p for p in past if np.isfinite(p)]
    if not np.isfinite(now) or len(past) < least:
        return None
    usual, drier = float(np.median(past)), sum(p <= now for p in past)
    off = 100 * (now - usual) / max(usual, 1)
    kind = "usual"
    if off <= MIN_OFF and drier <= 0.1 * len(past):
        kind = "driest" if drier == 0 else "dry"
    elif off > 0 and drier >= 0.9 * len(past):
        kind = "wet"
    return {"mm": round(now), "usual_mm": round(usual), "off_pct": round(off), "drier_years": drier, "years": len(past), "class": kind}


def usual_years(past, day, first):
    """The soil at this time of year in each past year. From mid December to mid January the second month belongs to the next year, so the
    last year of the record has no pair and is left out."""
    a, b, w = around(day)
    out = []
    for n, p in enumerate(past):
        q = p if b > a else past[n + 1] if n + 1 < len(past) else None
        if q and p[a - 1] is not None and q[b - 1] is not None and first + n < day.year:
            out.append((1 - w) * p[a - 1] + w * q[b - 1])
    return out


def newest():
    """(day, grid) of the newest map. Only "not posted yet" (404) goes back a day; any other failure is a failure."""
    for back in range(1, MAX_AGE + 1):
        day = date.today() - timedelta(days=back)
        try:
            body = http_get(f"{BASE}{day:%Y%m%d}.tif", retries=2, timeout=60).content
        except NoAnswer:
            raise
        except RuntimeError as e:
            if "404" not in str(e):
                raise
            continue
        a = np.asarray(Image.open(io.BytesIO(body)), float)
        if a.shape != (302, 722):
            raise RuntimeError(f"grid is {a.shape}")
        return day, clean(a)[1:301, 1:721]      # the file has one spare cell on every side
    raise RuntimeError(f"no soil map in the last {MAX_AGE} days")


def main():
    ref = json.loads(gzip.open(USUAL, "rt").read())
    try:
        day, grid = newest()
    except Exception as e:  # noqa: BLE001
        keep_last_good(OUT, f"NOAA CPC soil moisture: {e}", e)
        raise
    try:
        had = json.loads((DATA_DIR / OUT).read_text())["data"]["date"]
    except (OSError, KeyError, ValueError, TypeError):
        had = ""
    if day.isoformat() < had:
        keep_last_good(OUT, f"the server's newest map ({day}) is older than ours ({had})")
    first = ref["years"][0]
    out, regs = {}, R.rows()
    for r in regs:
        place = cell(r["lat"], r["lon"])
        past = ref["cells"].get(f"{place[0]},{place[1]}")
        if not past:
            continue      # a region added after the normals were built has no usual yet
        x = judge(pick(grid, place), usual_years(past, day, first))
        if x:
            out[r["id"]] = x
    odd = max(sum(x["class"] in k for x in out.values()) for k in (("driest", "dry"), ("wet",)))
    if odd > MAX_ODD * len(out):
        keep_last_good(OUT, f"{odd} of {len(out)} regions read as extreme on one side: a changed unit or a broken map")
    if len(out) < 0.9 * len(regs):
        keep_last_good(OUT, f"only {len(out)} of {len(regs)} regions read")
    write_json(OUT, {"date": day.isoformat(), "years": [first, day.year - 1], "record": ref["record"], "regions": out},
               source="NOAA CPC global daily soil moisture, 0.5 degree",
               notes="Modelled: a water balance of the top 1.6 m from measured rain and temperature. Set against the same time of year since 1995.", compact=True)
    print(f"[OK] sat_soil: {day}, {len(out)} of {len(regs)} regions:", {k: sum(x["class"] == k for x in out.values()) for k in ("driest", "dry", "usual", "wet")})


if __name__ == "__main__":
    main()
