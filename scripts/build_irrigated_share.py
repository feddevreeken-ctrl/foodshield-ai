#!/usr/bin/env python3
"""Hand-run: how much of each region's crop is irrigated (data/ref/irrigated_share.json), read by build_crop_signals.py.

Source: MIRCA2000 v1.1 harvested area per crop, irrigated and rainfed, 5 arc-minutes, about the year 2000 (Portmann, Siebert and
Doell 2010; Zenodo 10.5281/zenodo.7422506, CC-BY 4.0), the same file build_crop_area.py reads. Per region: the share in the 13 x 13
cells (about 1 degree) round its point; null under 50 ha of the crop. Crops MIRCA does not list use its "others, annual" class.
Usage: build_irrigated_share.py <NOAA PREC/L 2.5 degree monthly file (.nc)>. From that file: "humid", the regions with 1,000 mm of rain
or more in a normal year (1991-2020), where weak plants alone said nothing about the harvest (_crop_ladder.py).
"""
import gzip
import json
import os
import sys
import zipfile
from pathlib import Path

import h5py
import numpy as np

from _common import DATA_DIR

ZIP = Path(os.environ.get("FOODSHIELD_CACHE", os.path.expanduser("~/.cache/foodshield"))) / "mirca_harv.zip"
CLASS = {"wheat": 1, "maize": 2, "rice": 3, "barley": 4, "rye": 5, "millet": 6, "sorghum": 7, "soybeans": 8, "sunflower": 9, "potatoes": 10,
         "cassava": 11, "sugarcane": 12, "sugar_beet": 13, "palm_oil": 14, "rapeseed": 15, "groundnuts": 16, "beans": 17, "peas": 17,
         "chickpeas": 17, "lentils": 17, "cowpeas": 17, "cotton": 21, "cocoa": 22, "coffee": 23}
OTHER, REACH, MIN_HA = 26, 6, 50
HUMID_MM = 1000


def grid(z, kind, cls):
    name = f"harvested_area_grids/ANNUAL_AREA_HARVESTED_{kind}_CROP{cls}_HA.ASC.gz"
    body = gzip.decompress(z.read(next(n for n in z.namelist() if n.lower() == name.lower()))).split(b"\n", 6)[6]
    return np.maximum(np.fromstring(body, sep=" ", dtype="f4").reshape(2160, 4320), 0)


def humid(regions, path):
    with h5py.File(path) as f:
        rain, lat, lon = np.array(f["precip"], "f4"), np.array(f["lat"]), np.array(f["lon"])
    rain[~((rain >= 0) & (rain < 1000))] = np.nan
    first = 12 * (1991 - 1948)                      # the file starts in January 1948, mm a day
    year = np.nanmean(rain[first:first + 360], 0) * 365
    return sorted(r["id"] for r in regions if year[abs(lat - r["lat"]).argmin(), abs((lon - r["lon"] + 180) % 360 - 180).argmin()] >= HUMID_MM)


def main():
    regions = json.loads((DATA_DIR / "crop_signals.json").read_text())["data"]["regions"]
    out = {}
    with zipfile.ZipFile(ZIP) as z:
        for cls in sorted({*CLASS.values(), OTHER}):
            rows = [r for r in regions if CLASS.get(r["crop"], OTHER) == cls]
            if not rows:
                continue
            wet, dry = grid(z, "IRC", cls), grid(z, "RFC", cls)
            for r in rows:
                i, j = int((90 - r["lat"]) * 12), int((r["lon"] + 180) * 12)
                box = np.s_[max(i - REACH, 0):i + REACH + 1, max(j - REACH, 0):j + REACH + 1]
                a, b = float(wet[box].sum()), float(dry[box].sum())
                out[r["id"]] = round(a / (a + b), 3) if a + b >= MIN_HA else None
    (DATA_DIR / "ref" / "irrigated_share.json").write_text(json.dumps({
        "source": "MIRCA2000 v1.1 (Portmann, Siebert and Doell 2010), harvested area about 2000", "url": "https://doi.org/10.5281/zenodo.7422506",
        "humid_source": "NOAA PREC/L monthly rain, 2.5 degrees, 1991-2020", "humid": humid(regions, sys.argv[1]),
        "hand_run": True, "share": dict(sorted(out.items()))}, indent=0) + "\n")
    print(f"[OK] irrigated_share: {len(out)} regions, {sum((v or 0) >= 0.75 for v in out.values())} at 75% or more")


if __name__ == "__main__":
    main()
