"""
refresh_edo_drought.py - Copernicus European Drought Observatory, Combined Drought Indicator (CDI) at the European crop
regions (data/edo_drought.json). Keyless.

Source: JRC EDO download folder, one zip per year of ten-day GeoTIFFs (version 4.1.1, 1/24 degree, WGS84):
  https://drought.emergency.copernicus.eu/data/Drought_Observatories_datasets/EDO_Combined_Drought_Indicator/ver4-1-1/
Licence CC BY 4.0, "(c) European Union, Joint Research Centre". Factsheet (classes below are its own):
  https://drought.emergency.copernicus.eu/data/factsheets/factsheet_combinedDroughtIndicator_v4.pdf

The index mixes rain (SPI), modelled soil moisture (LISFLOOD) and satellite greenness (FAPAR), so it is labelled
"modelled" and build_crop_signals.py never lets it set a level: it can only agree with an observed dry reading.

Per region: the 1 x 1 degree box round the point. share_warning_pct = share of the box's mapped cells at Warning or Alert;
class = the most common class there. Fewer than 20 mapped cells (sea, snow or land the index masks): no reading, named.
"""
from __future__ import annotations

import io
import re
import zipfile
from collections import Counter
from datetime import date

from _common import http_get, keep_last_good, write_json

OUT = "edo_drought.json"
BASE = ("https://drought.emergency.copernicus.eu/data/Drought_Observatories_datasets/"
        "EDO_Combined_Drought_Indicator/ver4-1-1/")
CLASSES = {0: "No drought", 1: "Watch", 2: "Warning", 3: "Alert", 4: "Recovery",
           5: "Temporary soil moisture recovery", 6: "Temporary vegetation recovery"}
NO_DATA = 8        # the _FillValue of the NetCDF twin of each zip: sea, or cells the index does not map
HALF_BOX = 0.5
MIN_CELLS = 20
KEEP = 9          # ten-day maps kept per region (three months)
BBOX = (-25.0, 22.0, 51.0, 72.0)   # west, south, east, north, checked against each file


def newest_zips(html: str) -> list[str]:
    """Year zips, newest period last."""
    return sorted(set(re.findall(r"cdinx_m_edo_\d{8}_\d{8}_t\.zip", html)))


def map_date(name: str) -> str | None:
    m = re.search(r"cdinx_m_edo_(\d{4})(\d{2})(\d{2})_t_", name)
    return "-".join(m.groups()) if m else None


def read_tif(raw: bytes):
    """(uint8 array, west, north, step). The corner and cell size come from the file's own GeoTIFF tags."""
    import numpy as np
    from PIL import Image
    im = Image.open(io.BytesIO(raw))
    tag = im.tag_v2
    step, tie = tag[33550][0], tag[33922]
    west, north = tie[3], tie[4]
    w, h = im.size
    if abs(west - BBOX[0]) > 0.1 or abs(north - BBOX[3]) > 0.1 or abs(west + w * step - BBOX[2]) > 0.1 or abs(north - h * step - BBOX[1]) > 0.1:
        raise ValueError(f"EDO grid moved: corner {west},{north}, step {step}, size {w}x{h}")
    a = np.array(im)
    extra = set(np.unique(a).tolist()) - set(CLASSES) - {NO_DATA}
    if extra:
        raise ValueError(f"EDO map has classes the factsheet does not list: {sorted(extra)}")
    return a, west, north, step


def box(grid, la: float, lo: float) -> dict | None:
    a, west, north, step = grid
    r0, r1 = int((north - la - HALF_BOX) / step), int((north - la + HALF_BOX) / step)
    c0, c1 = int((lo - HALF_BOX - west) / step), int((lo + HALF_BOX - west) / step)
    if r0 < 0 or c0 < 0 or r1 > a.shape[0] or c1 > a.shape[1]:
        return None
    n = Counter(int(v) for v in a[r0:r1, c0:c1].ravel() if int(v) in CLASSES)
    tot = sum(n.values())
    if tot < MIN_CELLS:
        return None
    return {"class": n.most_common(1)[0][0], "cells": tot,
            "share_warning_pct": round(100 * (n[2] + n[3]) / tot), "share_any_pct": round(100 * (n[1] + n[2] + n[3]) / tot)}


def main() -> int:
    from build_crop_signals import EDO_ISO
    import _sat_regions as R
    rows = [r for r in R.rows() if r["iso"] in EDO_ISO]
    zips = newest_zips(http_get(BASE, timeout=60).text)
    if not zips:
        keep_last_good(OUT, "EDO folder lists no Combined Drought Indicator zip")
    maps = {}
    for name in reversed(zips[-2:]):          # January: the new year's file may hold only a few maps
        z = zipfile.ZipFile(io.BytesIO(http_get(BASE + name, timeout=180).content))
        for n in sorted(z.namelist()):   # README: "_pNN" is provisional, "_zNN" final; a final file sorts later and wins
            if n.endswith(".tif") and map_date(n):
                maps[map_date(n)] = (z, n)
        if len(maps) >= KEEP:
            break
    days = sorted(maps)[-KEEP:]
    if not days:
        keep_last_good(OUT, "EDO zip holds no dated map")
    grids = {d: read_tif(maps[d][0].read(maps[d][1])) for d in days}
    regions, none = {}, {}
    for r in rows:
        got = {d: box(grids[d], r["lat"], r["lon"]) for d in days}
        seen = [d for d in days if got[d]]
        if not seen:
            none[r["id"]] = "the index maps no cell round this point (outside its area, or masked)"
            continue
        b = got[seen[-1]]
        regions[r["id"]] = {"iso": r["iso"], "crop": r["crop"], "area": r["area"], "lat": r["lat"], "lon": r["lon"],
                            "as_of": seen[-1], "label": CLASSES[b["class"]], **b,
                            "history": [[d, got[d]["share_warning_pct"]] for d in seen]}
    newest = days[-1]
    fresh = sum(r["as_of"] == newest for r in regions.values())
    if fresh < 0.8 * len(rows):      # 174 of 174 on 2026-12-22: a patchy map or an unread grid must not pass as whole
        keep_last_good(OUT, f"only {fresh} of {len(rows)} European regions have a reading on the {newest} EDO map")
    write_json(OUT, {"as_of": newest, "regions": regions, "regions_no_data": none, "classes": CLASSES},
               source="Copernicus European Drought Observatory, Combined Drought Indicator v4.1.1 ((c) European Union, JRC; CC BY 4.0)",
               notes=(f"Ten-day map starting {newest}. Share of mapped cells at Warning or Alert in a 1-degree box round each region. "
                      "Combined index (rain, modelled soil moisture, satellite greenness): labelled modelled, never sets a level."),
               status="ok", meta={"url": BASE, "file": maps[newest][1], "provisional": bool(re.search(r"_p\d+\.tif$", maps[newest][1])), "as_of": newest,
                                  "age_days": (date.today() - date.fromisoformat(newest)).days})
    print(f"[OK] edo_drought: {len(regions)} regions, map {newest}, {len(none)} without a mapped cell")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
