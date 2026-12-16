#!/usr/bin/env python3
"""Hand-run builder (numpy): each early-warning row's share of its country's harvested area of the crop.

For every refresh_ew_weather.EW_POINTS row and scripts/_crop_regions.REGIONS row: harvested area of the crop (MIRCA2000 v1.1, irrigated + rainfed, 5 arc-
minutes, around the year 2000) inside the row's 2-degree box (the same box early_warning.json gives as geo.bbox),
divided by the country's total harvested area of that crop. Cells count for the country through MIRCA's own unit-code
grid (UN numeric code = unit // 1000). This is an AREA share from a published grid, not a production share: yields
inside the box can differ from the national mean, and the grid describes about 2000.

Source: Portmann, Siebert and Doell (2010), MIRCA2000, Global Biogeochemical Cycles 24, GB1011,
doi:10.1029/2008GB003435; files from Zenodo 10.5281/zenodo.7422506 (CC-BY 4.0), cached in $FOODSHIELD_CACHE as for build_crop_area.py.
Output: data/ref/ew_area_share.json (committed; read by build_early_warning.py; CI never rebuilds it).
Run: python3 scripts/build_ew_area_share.py   (again whenever EW_POINTS gains a row)
"""
import gzip
import json
import os
import zipfile
from datetime import date

import numpy as np

from refresh_ew_weather import EW_POINTS
import _crop_regions as CR

# build_crop_area.py runs its main() on import (it would rewrite data/ref/crop_area_2p5.json.gz), so its reader is
# repeated here rather than imported.
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.environ.get("FOODSHIELD_CACHE", os.path.expanduser("~/.cache/foodshield"))


def asc(z, name):
    raw = z.read(name)
    txt = gzip.decompress(raw).decode() if raw[:2] == b"\x1f\x8b" else raw.decode()
    return np.array([l.split() for l in txt.split("\n")[6:6 + 2160] if l.strip()], dtype=float)

# MIRCA2000 crop classes (Portmann et al. 2010, table 1)
CLASS = {"wheat": 1, "corn": 2, "rice": 3, "barley": 4, "millet": 6, "sorghum": 7, "soybeans": 8, "potatoes": 10,
         "cassava": 11, "sugarcane": 12, "palm_oil": 14, "groundnuts": 16, "cotton": 21, "cocoa": 22, "coffee": 23}
# tea has no class of its own in MIRCA2000 (it sits in "others perennial"), so tea rows get no share
# ISO3 -> UN numeric (M49) for the rows' countries
UN = {"USA": 840, "BRA": 76, "ARG": 32, "UKR": 804, "RUS": 643, "FRA": 250, "ROU": 642, "IND": 356, "THA": 764,
      "VNM": 704, "IDN": 360, "MYS": 458, "AUS": 36, "ZAF": 710, "ZWE": 716, "ZMB": 894, "MWI": 454, "MOZ": 508,
      "KEN": 404, "TZA": 834, "ETH": 231, "NGA": 566, "CHN": 156, "MAR": 504, "COL": 170, "CIV": 384, "GHA": 288,
      "PAK": 586, "SEN": 686, "NER": 562,
      # 2026-12-15: countries of scripts/_crop_regions.py
      "PRY": 600, "URY": 858, "BOL": 68, "MEX": 484, "GTM": 320, "HND": 340, "NIC": 558, "ECU": 218, "PER": 604,
      "POL": 616, "TUR": 792, "EGY": 818, "IRN": 364, "KAZ": 398, "BGD": 50, "NPL": 524, "LKA": 144, "PHL": 608,
      "AGO": 24, "SDN": 736, "MLI": 466, "BFA": 854, "TCD": 148, "CMR": 120, "SLE": 694, "COD": 180, "MMR": 104,
      "KHM": 116, "UGA": 800, "SSD": 728, "SOM": 706, "AFG": 4, "SYR": 760, "YEM": 887, "MDG": 450, "HTI": 332,
      "CAN": 124, "DEU": 276, "ESP": 724}
OUT = os.path.join(ROOT, "data", "ref", "ew_area_share.json")
SOURCE = ("MIRCA2000 v1.1 harvested area around 2000, irrigated + rainfed (Portmann, Siebert and Doell 2010, "
          "doi:10.1029/2008GB003435): share of the country's harvested area of the crop inside the 2-degree box "
          "around the point. Area, not production.")


def main():
    zh = zipfile.ZipFile(os.path.join(CACHE, "mirca_harv.zip"))
    zu = zipfile.ZipFile(os.path.join(CACHE, "mirca_unit.zip"))
    un = np.where((u := asc(zu, "unit_code_grid/unit_code.asc.gz")) > 0, u, 0).astype(np.int64) // 1000
    lat = 90 - (np.arange(2160) + 0.5) / 12.0
    lon = -180 + (np.arange(4320) + 0.5) / 12.0
    cache = {}

    def area(cls):
        if cls not in cache:
            a = sum(asc(zh, f"harvested_area_grids/ANNUAL_AREA_HARVESTED_{k}_CROP{cls}_HA.ASC.gz") for k in ("IRC", "RFC"))
            cache[cls] = np.where(a > 0, a, 0)
        return cache[cls]

    rows = {}
    pts = list(EW_POINTS) + [t[:6] for t in CR.REGIONS]
    for pid, iso, crop, _area, la, lo in pts:
        if crop not in CLASS or iso not in UN:
            print(f"  {pid:16s} no MIRCA class or UN code; no share")
            continue
        a = area(CLASS[crop])
        nat = un == UN[iso]
        tot = float(a[nat].sum())
        ri = (lat >= la - 1) & (lat <= la + 1)
        cj = (lon >= lo - 1) & (lon <= lo + 1)
        box = float((a[np.ix_(ri, cj)] * nat[np.ix_(ri, cj)]).sum())
        rows[pid] = {"share": round(box / tot, 3) if tot > 0 else None, "area_ha_box": round(box),
                     "area_ha_country": round(tot), "mirca_class": CLASS[crop]}
        print(f"  {pid:16s} {rows[pid]['share']}  box {box:,.0f} ha of {tot:,.0f} ha")
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w") as fh:
        json.dump({"built": date.today().isoformat(), "source": SOURCE, "basis": "harvested area, about 2000",
                   "rows": rows}, fh, indent=1)
    print(f"[OK] {OUT}: {len(rows)} rows")


if __name__ == "__main__":
    main()
