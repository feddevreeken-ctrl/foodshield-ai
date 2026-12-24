#!/usr/bin/env python3
"""Hand-run: how many days a month usually pass a temperature limit at our crop regions (data/ref/temp_day_counts.json.gz).

Source: NOAA CPC Global Unified Temperature, daily maximum and minimum, 0.5 degree, 2016-2025 (public, no key), streamed
one year at a time (186 MB each, nothing kept but the counts). Per 0.5-degree cell and calendar month: the number of days
in the ten years with a maximum of at least each limit in HOT, and with a minimum of at most each limit in COLD.
refresh_crop_temps.py sets this year's days against it. The counts of every land cell stay in ~/.cache/foodshield/cpc_temp,
so `export` for new regions needs no download.

Usage: build_temp_day_counts.py year YYYY [YYYY ...] | export
"""
from __future__ import annotations

import gzip
import json
import os
import sys
import zlib
from datetime import date, timedelta
from urllib.request import urlopen

import numpy as np

BASE = "https://ftp.cpc.ncep.noaa.gov/precip/PEOPLE/wd52ws/global_temp/CPC_GLOBAL_T_V0.x_0.5deg.lnx."
CACHE = os.path.expanduser("~/.cache/foodshield/cpc_temp")
HOT, COLD = list(range(24, 47)), list(range(-24, 17, 2))
YEARS = range(2016, 2026)
NY, NX = 360, 720
DAY = 4 * NY * NX * 4   # tmax, nmax, tmin, nmin as little-endian float32, row 0 at 89.75S


def cell(lat, lon):
    return int((lat + 90) * 2), int(((lon + 360) % 360) * 2)


def year(y):
    hot, cold = np.zeros((12, len(HOT), NY, NX), np.uint8), np.zeros((12, len(COLD), NY, NX), np.uint8)
    n = np.zeros((12, NY, NX), np.uint8)
    z, buf, d = zlib.decompressobj(31), bytearray(), date(y, 1, 1)
    with urlopen(f"{BASE}{y}.gz", timeout=120) as r:
        while chunk := r.read(1 << 20):
            buf += z.decompress(chunk)
            while len(buf) >= DAY:
                a = np.frombuffer(bytes(buf[:DAY]), "<f4").reshape(4, NY, NX)
                del buf[:DAY]
                ok, m = (a[0] > -90) & (a[2] > -90), d.month - 1
                n[m] += ok
                for i, t in enumerate(HOT):
                    hot[m, i] += ok & (a[0] >= t)
                for i, t in enumerate(COLD):
                    cold[m, i] += ok & (a[2] <= t)
                d += timedelta(1)
    if d != date(y + 1, 1, 1):
        raise SystemExit(f"[FAIL] {y}: file ends {d}")
    os.makedirs(CACHE, exist_ok=True)
    np.savez_compressed(os.path.join(CACHE, f"counts_{y}.npz"), hot=hot, cold=cold, n=n)
    print(f"[OK] {y}", flush=True)


def export():
    from _common import DATA_DIR
    import _sat_regions as SR
    cells = sorted({cell(r["lat"], r["lon"]) for r in SR.rows()})
    i, j = np.array(cells).T
    hot = cold = n = 0
    for y in YEARS:
        with np.load(os.path.join(CACHE, f"counts_{y}.npz")) as z:
            hot, cold, n = (a + z[k][..., i, j].astype(int) for a, k in ((hot, "hot"), (cold, "cold"), (n, "n")))
    rows = {f"{a},{b}": {"n": n[:, k].tolist(), "hot": hot[:, :, k].tolist(), "cold": cold[:, :, k].tolist()}
            for k, (a, b) in enumerate(cells) if n[:, k].min() >= 200}
    out = DATA_DIR / "ref" / "temp_day_counts.json.gz"
    with gzip.GzipFile(out, "wb", mtime=0) as fh:
        fh.write(json.dumps({"source": "NOAA CPC Global Unified Temperature, 0.5 degree", "url": BASE.rsplit("/", 1)[0] + "/",
                             "years": [YEARS[0], YEARS[-1]], "hot": HOT, "cold": COLD, "cells": rows}, separators=(",", ":")).encode())
    print(f"[OK] {out.name}: {len(rows)} of {len(cells)} cells, {out.stat().st_size // 1024} KB")


if __name__ == "__main__":
    if sys.argv[1:2] == ["export"]:
        export()
    elif sys.argv[1:2] == ["year"] and len(sys.argv) > 2:
        for arg in sys.argv[2:]:
            year(int(arg))
    else:
        raise SystemExit(__doc__)
