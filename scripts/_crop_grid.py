"""_crop_grid.py - hand-run helpers: harvested crop area about 2020 per admin-1 unit.

Area: CROPGRIDS v1.08 (Tang et al. 2024, Scientific Data 11:413, doi:10.1038/s41597-024-03247-7, CC BY 4.0): harvested
area of 173 crops, 0.05 degree, about 2020, scaled by its authors to FAOSTAT country totals.
Units: Natural Earth 1:10m admin-1 (public domain).
Files in $FOODSHIELD_CACHE: cropgrids/CROPGRIDSv1.08_<crop>.nc (from doi:10.6084/m9.figshare.22491997) and
ne/ne_10m_admin_1.geojson. The unit raster and its table are kept there as cropgrids/units_005.*.
"""
from __future__ import annotations

import json
import os
from functools import lru_cache

import numpy as np

CACHE = os.environ.get("FOODSHIELD_CACHE", os.path.expanduser("~/.cache/foodshield"))
NE = os.path.join(CACHE, "ne", "ne_10m_admin_1.geojson")
RASTER = os.path.join(CACHE, "cropgrids", "units_005.npz")
TABLE = os.path.join(CACHE, "cropgrids", "units_005.json")
SOURCE = ("CROPGRIDS v1.08 harvested area about 2020 (Tang et al. 2024, doi:10.1038/s41597-024-03247-7, CC BY 4.0), "
          "inside the admin-1 unit (Natural Earth 1:10m). Area, not production.")
# our crop -> CROPGRIDS name (the crop names of Monfreda et al. 2008)
NAME = {"corn": "maize", "soybeans": "soybean", "potatoes": "potato", "palm_oil": "oilpalm", "groundnuts": "groundnut",
        "beans": "bean", "sugar_beet": "sugarbeet", "peas": "pea", "chickpeas": "chickpea", "lentils": "lentil",
        "cowpeas": "cowpea", "yams": "yam", "sweet_potatoes": "sweetpotato", "bananas": "banana", "plantains": "plantain"}
# Natural Earth country codes that differ from ISO3, and parts counted with the country FAOSTAT reports them in
ISO = {"SDS": "SSD", "SOL": "SOM", "PSX": "PSE", "CYN": "CYP", "KOS": "XKX", "SAH": "ESH"}
NY, NX = 3600, 7200


def _build_units():
    """Rasterise Natural Earth once and keep the unit table beside it: the geometries take over a gigabyte of memory."""
    import shapely
    from shapely.geometry import shape
    keep = ("adm0_a3", "name", "name_en", "name_alt", "gn_name", "woe_name", "region")
    u, table = np.zeros((NY, NX), np.uint16), []
    lat, lon = 90 - (np.arange(NY) + 0.5) / 20, -180 + (np.arange(NX) + 0.5) / 20
    for f in json.load(open(NE))["features"]:
        if not f.get("geometry"):
            continue
        table.append({k: f["properties"].get(k) for k in keep})
        g = shape(f["geometry"])
        w, s, e, t = g.bounds
        i, j = np.nonzero((lat >= s) & (lat <= t))[0], np.nonzero((lon >= w) & (lon <= e))[0]
        if not len(i) or not len(j):
            continue
        shapely.prepare(g)
        x, y = np.meshgrid(lon[j], lat[i])
        m = shapely.contains_xy(g, x, y)
        box = u[i[0]:i[-1] + 1, j[0]:j[-1] + 1]
        box[m & (box == 0)] = len(table)
    os.makedirs(os.path.dirname(RASTER), exist_ok=True)
    np.savez_compressed(RASTER, u=u)
    with open(TABLE, "w") as fh:
        json.dump(table, fh)


@lru_cache(maxsize=1)
def features():
    """[(iso3, properties)] of every admin-1 unit; the list index + 1 is the raster value."""
    if not (os.path.exists(TABLE) and os.path.exists(RASTER)):
        _build_units()
    with open(TABLE) as fh:
        return [(ISO.get(p["adm0_a3"], p["adm0_a3"]), p) for p in json.load(fh)]


@lru_cache(maxsize=1)
def raster():
    """Unit index + 1 per 0.05-degree cell (row 0 at 90N), 0 where no unit holds the cell centre."""
    features()
    with np.load(RASTER) as z:
        return z["u"]


@lru_cache(maxsize=1)
def _cells():
    """Flat cell numbers sorted by unit, and where each unit starts: a unit's cells without a scan of the whole grid."""
    u = raster().ravel()
    at = np.flatnonzero(u)
    at = at[np.argsort(u[at], kind="stable")]
    return at, np.searchsorted(u[at], np.arange(len(features()) + 2))


def cells(units):
    """(row, column) of every cell of the given raster values."""
    at, start = _cells()
    c = np.concatenate([at[start[n]:start[n + 1]] for n in units])
    return c // NX, c % NX


def area(crop):
    """Harvested hectares per cell (row 0 at 90N), or None when the crop's file is not in the cache."""
    import h5py
    path = os.path.join(CACHE, "cropgrids", f"CROPGRIDSv1.08_{NAME.get(crop, crop)}.nc")
    if not os.path.exists(path):
        return None
    with h5py.File(path) as f:
        a = f["harvarea"][...].astype(np.float32)
        a = a if a.shape == (NY, NX) else a.T
        lat = f["lat"][...] if "lat" in f else None
    if lat is not None and lat[0] < lat[-1]:
        a = a[::-1]
    a[~((a > 0) & (a < 1e6))] = 0   # ocean is -1; NaN fails both tests
    return a


def unit_area(a):
    """Hectares per unit index (0 = outside every unit)."""
    return np.bincount(raster().ravel(), weights=a.ravel(), minlength=len(features()) + 1)
