#!/usr/bin/env python3
"""build_soil_usual.py FILE.nc - usual soil water at the crop regions and what dry soil meant (data/ref/soil_usual.json.gz).

By hand, once a year or when crop regions are added. FILE.nc: https://downloads.psl.noaa.gov/Datasets/cpcsoil/soilw.mon.mean.v2.nc
(244 MB, NetCDF-4, so h5py is needed here and nowhere else). It starts in 1948; only 1995 on is used.
record: rainfed harvests of 1995-2024 with a yield record, by the soil of the month before harvest. 2013-2024 is set against the soil
of 1995-2012 only, so nothing later than the harvest is used there.
"""
from __future__ import annotations

import gzip
import json
import sys
from datetime import date

import numpy as np

import _crop_ladder as CL
import _sat_regions as R
import build_crop_signals as BCS
import refresh_sat_soil as S
from _common import DATA_DIR

FIRST, LAST = 1995, 2025


def main(path):
    import h5py
    with h5py.File(path) as f:
        grids = f["soilw"][(FIRST - 1948) * 12:(LAST + 1 - 1948) * 12]
    regs = {r["id"]: r for r in R.rows()}
    places = sorted({S.cell(r["lat"], r["lon"]) for r in regs.values()})
    soil = np.array([[S.pick(g, p) for p in places] for g in map(S.clean, grids)])      # month, cell
    at = {p: n for n, p in enumerate(places)}
    cells = {f"{i},{j}": [[None if np.isnan(v) else round(float(v), 1) for v in year] for year in soil[:, at[i, j]].reshape(-1, 12)] for i, j in places if np.isfinite(soil[:, at[i, j]]).all()}
    cals, got = json.loads((DATA_DIR / "crop_calendars.json").read_text())["data"], {(1995, 2012): [], (2013, 2024): []}
    for r in json.loads(gzip.open(DATA_DIR / "ref" / "ladder_cases.json.gz", "rt").read())["rows"]:
        g = regs.get(r[0])
        if not g or not FIRST < r[2] <= 2024 or r[6] >= 100 * CL.IRRIGATED:
            continue
        cal = BCS.calendar(cals, g["iso"], g["crop"], g["lat"], g["lon"], r[0])
        if not cal or cal.get("perennial"):
            continue
        m = (cal["harvest"][0] - 2) % 12 + 1
        y, late = r[2] - (m > cal["harvest"][0]), r[2] >= 2013
        col = soil[m - 1::12, at[S.cell(g["lat"], g["lon"])]]
        past = [v for n, v in enumerate(col) if FIRST + n != y and (not late or FIRST + n <= 2012)]
        x = S.judge(col[y - FIRST], past, 15)
        if x:
            got[(2013, 2024) if late else (1995, 2012)].append((x["class"], r[7] < -10))
    pct = lambda q: {"harvests": len(q), "poor_pct": round(100 * float(np.mean(q)))} if q else None   # noqa: E731
    record = [{"years": list(k), "usual_pct": pct([p for _, p in v])["poor_pct"], "dry": pct([p for c, p in v if c in ("driest", "dry")]), "wet": pct([p for c, p in v if c == "wet"])} for k, v in got.items()]
    head = {"hand_run": True, "built": date.today().isoformat(), "next_review_due": date.today().replace(year=date.today().year + 1).isoformat(), "source": "NOAA CPC monthly soil moisture v2, via NOAA PSL; unit mm"}
    with gzip.open(S.USUAL, "wt") as out:
        json.dump({"_meta": head, "years": [FIRST, LAST], "record": record, "cells": cells}, out, separators=(",", ":"))
    print(len(cells), "of", len(places), "cells;", record)


if __name__ == "__main__":
    main(sys.argv[1])
