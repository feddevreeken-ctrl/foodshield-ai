#!/usr/bin/env python3
"""Hand-run (numpy, h5py, shapely; no network): what the GGCMI Phase 3 crop calendar says at our crop regions.

Source: Jaegermeyr et al. 2021, "GGCMI Phase 3 crop calendar" v1.01, doi:10.5281/zenodo.5062513, CC BY 4.0. One planting
and one maturity day per 0.5-degree cell, crop and water supply, compiled from MIRCA2000, SAGE, RiceAtlas, national
statistics and others.

Every seasonal region: the nearest GGCMI cell (up to one degree away) against the region's own calendar, in months
-> data/ref/ggcmi_check.json, a worklist for the calendars. The page does not read it.

A single day becomes a window: the months touched by 15 days either side of it. Harvest starts at maturity and runs 30
days (FoodShield rule). Water supply: the one with more MIRCA2000 area in the province.

Usage: build_ggcmi_calendar.py check GGCMI_DIR
"""
from __future__ import annotations

import json
import os
import sys
from datetime import date, timedelta

import h5py
import numpy as np

import _sat_regions as SR
import refresh_ew_weather as EW

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DOI = "https://doi.org/10.5281/zenodo.5062513"
FILES = {"corn": ["mai"], "wheat": ["wwh", "swh"], "rice": ["ri1", "ri2"], "soybeans": ["soy"], "barley": ["bar"],
         "sorghum": ["sor"], "millet": ["mil"], "groundnuts": ["nut"], "potatoes": ["pot"], "beans": ["bea"],
         "cotton": ["cot"], "rapeseed": ["rap"], "sugar_beet": ["sgb"], "sunflower": ["sun"], "rye": ["rye"], "peas": ["pea"]}
_GRID = {}


def grid(folder, key):
    if key not in _GRID:
        with h5py.File(os.path.join(folder, f"{key}_ggcmi_crop_calendar_phase3_v1.01.nc4")) as f:
            _GRID[key] = {v: f[v][...] for v in ("lat", "lon", "planting_day", "maturity_day")}
    return _GRID[key]


def month(day):
    return (date(2001, 1, 1) + timedelta(days=int(round(day)) - 1)).month


def window(day, before, after):
    """Months touched by [day - before, day + after], in order."""
    out = []
    for k in range(-before, after + 1):
        m = month((day + k - 1) % 365 + 1)
        if not out or out[-1] != m:
            out.append(m)
    return out


def middle_day(days, weights):
    """Weighted median on the circle of the year: the day with the smallest weighted distance to all others."""
    uniq = np.unique(days)
    d = np.abs(uniq[:, None] - days[None, :])
    return float(uniq[int((np.minimum(d, 365 - d) * weights).sum(axis=1).argmin())])


def at(g, la, lo):
    """(planting day, maturity day) of the nearest filled cell within two cells, or None."""
    i, j = int(np.abs(g["lat"] - la).argmin()), int(np.abs(g["lon"] - lo).argmin())
    best = None
    for a in range(max(0, i - 2), min(360, i + 3)):
        for b in range(max(0, j - 2), min(720, j + 3)):
            p, m = float(g["planting_day"][a, b]), float(g["maturity_day"][a, b])
            if 0 < p <= 366 and 0 < m <= 366:
                q = ((g["lat"][a] - la) ** 2 + (g["lon"][b] - lo) ** 2, p, m)
                best = q if best is None or q < best else best
    return best and best[1:]


def gap(m, months):
    return min(min((m - s) % 12, (s - m) % 12) for s in months)


def compare(folder, crop, cal, la, lo):
    """The GGCMI variant closest to our calendar: {"variant", "plant", "mature", "gap"} or None (no cell near)."""
    best = None
    for key in FILES.get(crop, []):
        for water in ("rf", "ir"):
            x = at(grid(folder, f"{key}_{water}"), la, lo)
            if x:
                p, m = month(x[0]), month(x[1])
                gp, gm = gap(p, cal["plant"]), gap(m, cal["harvest"])
                q = (max(gp, gm), gp + gm, f"{key}_{water}", p, m)
                best = q if best is None or q < best else best
    return best and {"variant": best[2], "plant": best[3], "mature": best[4], "gap": best[0]}


def check(folder):
    cals = json.load(open(os.path.join(ROOT, "data", "crop_calendars.json")))["data"]
    rows = {}
    for r in SR.rows():
        cal = EW.calendar_for(cals, r["iso"], r["crop"], r["lat"], r["lon"], r["id"])
        if not cal or cal.get("perennial") or not cal.get("plant"):
            continue
        x = compare(folder, r["crop"], cal, r["lat"], r["lon"])
        rows[r["id"]] = x or {"gap": None}
    out = os.path.join(ROOT, "data", "ref", "ggcmi_check.json")
    with open(out, "w") as fh:
        json.dump({"built": date.today().isoformat(), "source": "GGCMI Phase 3 crop calendar v1.01 (Jaegermeyr et al. 2021), CC BY 4.0",
                   "url": DOI, "method": __doc__.split("Usage:")[0].strip(), "rows": rows}, fh, indent=0, sort_keys=True)
    far = {k: v for k, v in rows.items() if (v["gap"] or 0) >= 2}
    print(f"[OK] {out}: {len(rows)} seasonal regions, {len(far)} two months or more from GGCMI, "
          f"{sum(v['gap'] is None for v in rows.values())} without a cell")


def province_calendar(folder, crop, la, lo, areas):
    """Calendar dict for the crop cells given as (lat, lon, rainfed ha, irrigated ha) arrays, or (None, reason)."""
    ys, xs, rf, ir = areas
    water, w = ("ir", ir) if ir.sum() > rf.sum() else ("rf", rf)
    got = []
    for key in FILES[crop][:1] if crop == "rice" else FILES[crop]:
        g = grid(folder, f"{key}_{water}")
        i = np.clip(((90 - ys) * 2).astype(int), 0, 359) if g["lat"][0] > 0 else np.clip(((ys + 90) * 2).astype(int), 0, 359)
        j = np.clip(((xs + 180) * 2).astype(int), 0, 719)
        p, m = g["planting_day"][i, j], g["maturity_day"][i, j]
        ok = (p > 0) & (p <= 366) & (m > 0) & (m <= 366) & (w > 0)
        if ok.sum() == 0 or w[ok].sum() < 0.5 * w.sum():
            return None, "GGCMI covers under half of the crop area of the main province"
        got.append((key, middle_day(p[ok], w[ok]), middle_day(m[ok], w[ok]), int(ok.sum())))
    if len(got) == 2 and (gap(month(got[0][1]), [month(got[1][1])]) > 1 or gap(month(got[0][2]), [month(got[1][2])]) > 1):
        return None, "GGCMI has different winter and spring wheat seasons here and no map of which is grown"
    key, p, m, n = got[0]
    plant, harvest = window(p, 15, 15), window(m, 0, 30)
    if set(plant) & set(harvest):
        return None, "planting and harvest months overlap"
    return {"plant": plant, "harvest": harvest, "day_plant": round(p), "day_mature": round(m), "variant": f"{key}_{water}", "cells": n}, None


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "check":
        check(sys.argv[2])
    else:
        raise SystemExit(__doc__)
