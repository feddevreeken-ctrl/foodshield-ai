#!/usr/bin/env python3
"""build_perennial_water.py - hand-run once (and when year-round regions are added): data/ref/perennial_water.json.gz.

Monthly rain since January 1981 and the usual reference water use at every year-round crop region. After that the scheduled run
adds new months by itself (_perennial_stress.update_store).
  rain  CHIRPS v3.0 monthly (UC Santa Barbara), averaged on the server of the IRI Data Library to the site's 2.5-degree cells:
        https://iridl.ldeo.columbia.edu/SOURCES/.UCSB/.CHIRPS/.v3p0/.monthly/.global/.precipitation/T/(Jan 1981)/(Dec 1983)/RANGEEDGES/
        Y/-40/60/RANGEEDGES/X/2.5/boxAverage/Y/2.5/boxAverage/data.nc   (three years a file, about 0.7 MB, saved as r_1981.nc ...)
  need  NASA POWER climatology 1991-2020, T2M and ALLSKY_SFC_SW_DWN per half degree: {"lat,lon": [[12 x C], [12 x MJ/m2/day]]}
  irrigated  share of the sugarcane that is irrigated: MIRCA2000 v1.1, from irrigated_share.json (build_irrigated_share.py). The other
        year-round crops are not used: MIRCA2000 has no class of its own for them.
Usage: python3 scripts/build_perennial_water.py <folder with r_*.nc> <power.json> <irrigated_share.json>
"""
import glob
import json
import sys
from pathlib import Path

import numpy as np
from scipy.io import netcdf_file

sys.path.insert(0, str(Path(__file__).resolve().parent))
import _crop_regions as CR  # noqa: E402
import _perennial_stress as PS  # noqa: E402
import refresh_ew_weather as EW  # noqa: E402
from refresh_sat_rain import cell_center, cell_of  # noqa: E402

folder, power, irrigated = sys.argv[1], json.load(open(sys.argv[2])), json.load(open(sys.argv[3]))["share"]
irrigated_src = "MIRCA2000 v1.1, share of sugarcane area irrigated about 2000, https://doi.org/10.5281/zenodo.7422506"
FROST = PS._read("perennial_calendar.json")["cold"]
seen_cold = {r["id"]: r["frost_years"] for r in CR.SOURCING_ROWS if r.get("frost_years")}
grid = {}
for f in sorted(glob.glob(f"{folder}/r_*.nc")):
    v = netcdf_file(f, mmap=False).variables
    lat, lon, rain = np.array(v["Y"][:], float), np.array(v["X"][:], float), np.array(v["precipitation"][:], float)
    for i, t in enumerate(v["T"][:]):
        grid[1960 * 12 + int(np.floor(t))] = np.where((rain[i] < 0) | (rain[i] > 5000), np.nan, rain[i])
months = sorted(grid)
if months != list(range(PS.FIRST, months[-1] + 1)):
    raise SystemExit("[FAIL] the monthly rain has gaps")
regions, series, off = {}, {}, []
for rid, iso, crop, _area, la, lo, *_ in [*EW.EW_POINTS, *CR.REGIONS]:
    if crop not in PS.CROPS or rid in regions:
        continue
    k = cell_of(la, lo)
    if str(k) not in series:
        a, b = cell_center(k)
        i, j = int(abs(lat - a).argmin()), int(abs(lon - b).argmin())
        if abs(lat[i] - a) > 0.1 or abs(lon[j] - b) > 0.1:
            raise SystemExit(f"[FAIL] {rid}: rain grid does not match ({lat[i]}, {lon[j]}) vs ({a}, {b})")
        v = [grid[m][i, j] for m in months]
        series[str(k)] = [None if np.isnan(x) else round(float(x)) for x in v]
    if all(x is None for x in series[str(k)]):
        off.append(rid)
    p = power.get(f"{round(la * 2) / 2},{round(lo * 2) / 2}")
    if not p:
        raise SystemExit(f"[FAIL] {rid}: no POWER climatology")
    regions[rid] = {"cell": k, "et0": [round(PS.et0(t, s), 2) for t, s in zip(*p)]}
    if crop in FROST:
        regions[rid]["t_cell"] = [int((la + 90) * 2), int(((lo + 360) % 360) * 2)]
    if crop in PS.BLOOM_CROPS:
        regions[rid].update(bloom=crop, south=la < 0)
    if rid in seen_cold:
        regions[rid]["frost_years"] = seen_cold[rid]
    if crop == "sugarcane" and rid in irrigated:
        regions[rid]["irrigated"] = irrigated[rid]
old = PS._read("perennial_water.json.gz", {"none": 1})
PS.save_store({"_meta": {"rain": "CHIRPS v3.0 monthly, 2.5-degree cell mean, mm, from January 1981", "rain_url": "https://data.chc.ucsb.edu/products/CHIRPS/v3.0/",
                         "need": "NASA POWER climatology 1991-2020, Hargreaves-Samani radiation form, mm a day", "need_url": "https://power.larc.nasa.gov/", "irrigated": irrigated_src, "built": "2026-12-26"},
               "regions": regions, "rain": series, "cold": old.get("cold") or {}, "bloom": old.get("bloom") or {}, "unusual_flood": old.get("unusual_flood") or {}, "long_flood": old.get("long_flood") or {}})
print(f"[OK] {len(regions)} regions, {len(series)} cells, {len(months)} months to {PS.mon(months[-1])}; no rain at {off}")
