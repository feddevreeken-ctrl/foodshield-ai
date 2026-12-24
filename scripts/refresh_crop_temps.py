#!/usr/bin/env python3
"""refresh_crop_temps.py - daily maximum and minimum temperature at every crop region (data/ref/crop_temp_days.json).

Source: NOAA CPC Global Unified Temperature, 0.5 degree, public and keyless, about one day old. The year file is an
uncompressed grid of fixed-size days, so a run reads only the days it lacks (2 MB each) with HTTP range requests.
One line per day, newest last, KEEP_DAYS kept: a season can be looked back on from planting. Values are tenths of a degree;
null = no reading. A day that fails to download stays missing and is tried again in the next run; it is never filled in.
How often a day that hot or cold is usual there: data/ref/temp_day_counts.json.gz (build_temp_day_counts.py, 2016-2025).
"""
from __future__ import annotations

import json
import os
import sys
import time
from datetime import date, datetime, timedelta, timezone
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import numpy as np

from _common import DATA_DIR
from build_temp_day_counts import BASE, DAY, NX, NY, cell

OUT = DATA_DIR / "ref" / "crop_temp_days.json"
KEEP_DAYS = 300
MAX_DAYS = int(os.environ.get("FOODSHIELD_TEMP_MAX_DAYS", "12"))
BUDGET_S = int(os.environ.get("FOODSHIELD_TEMP_BUDGET", "150"))
GRID = NY * NX * 4
MIN_OK = 0.8          # share of our cells that need a reading before a day is kept
STALE_DAYS = 10


def read_day(d, cells):
    """[max list, min list] in tenths of a degree for one day, or None when NOAA has not filled it yet."""
    start = (d - date(d.year, 1, 1)).days * DAY
    out = []
    for var in (0, 2):
        a = start + var * GRID
        with urlopen(Request(f"{BASE}{d.year}", headers={"Range": f"bytes={a}-{a + GRID - 1}"}), timeout=60) as r:
            if r.status != 206:
                raise RuntimeError(f"HTTP {r.status} instead of a partial answer")
            raw = r.read()
        if len(raw) != GRID:
            raise RuntimeError(f"{len(raw)} bytes instead of {GRID}")
        g = np.frombuffer(raw, "<f4").reshape(NY, NX)
        out.append([round(float(g[i, j]) * 10) if -90 < g[i, j] < 70 else None for i, j in cells])
    ok = sum(v is not None for v in out[0]) / len(cells)
    return out if ok >= MIN_OK else None


def save(cells, days, fill=None):
    keep = sorted(days)[-KEEP_DAYS:]
    head = json.dumps({"generated_at": datetime.now(timezone.utc).isoformat(), "source": "NOAA CPC Global Unified Temperature, 0.5 degree",
                       "url": BASE.rsplit("/", 1)[0] + "/", "unit": "0.1 degC", "newest": keep[-1], "cells": [list(c) for c in cells], **({"fill": fill} if fill else {})})
    body = ",\n".join(f'"{d}":{json.dumps(days[d], separators=(",", ":"))}' for d in keep)
    tmp = OUT.with_suffix(".json.tmp")
    tmp.write_text(f'{{"_meta":{head},\n"days":{{\n{body}\n}}}}\n')
    tmp.replace(OUT)


def main() -> int:
    import _sat_regions as SR
    cells = sorted({cell(r["lat"], r["lon"]) for r in SR.rows()})
    days, fill = {}, None      # fill: cells added later whose older days are still to be read, from "below" back
    try:
        old = json.loads(OUT.read_text())
        at = {tuple(c): i for i, c in enumerate(old["_meta"]["cells"])}
        old["days"]
    except FileNotFoundError:
        old = None
    except (OSError, ValueError, KeyError) as e:      # a stub or broken file: start again instead of failing every run
        print(f"[WARN] crop_temps: file on disk unreadable ({type(e).__name__}); reading the days again")
        old = None
    if old:
        pick = [at.get(c) for c in cells]
        days = {d: [[None if i is None else col[i] for i in pick] for col in v] for d, v in old["days"].items()}
        new = [list(c) for c, i in zip(cells, pick) if i is None]
        fill = old["_meta"].get("fill")
        if new:
            fill = {"cells": new + (fill or {}).get("cells", []), "below": "9999"}
    today, t0, failed, got = datetime.now(timezone.utc).date(), time.monotonic(), [], 0
    for back in range(1, KEEP_DAYS + 1):
        d = today - timedelta(back)
        k = d.isoformat()
        again = k in days
        if again and not (fill and k < fill["below"]):
            continue
        if got >= MAX_DAYS or time.monotonic() - t0 > BUDGET_S or len(failed) >= 3:
            break
        try:
            row = read_day(d, cells)
        except HTTPError as e:
            if e.code == 404 and d.year < today.year:
                break    # last year's plain file has been packed; the days on file stay
            failed.append(f"{k}: HTTP {e.code}")
            continue
        except Exception as e:  # noqa: BLE001 - one day; reported, retried next run
            failed.append(f"{k}: {type(e).__name__} {str(e)[:80]}")
            continue
        if row:
            days[k], got = row, got + 1
            if again:
                fill["below"] = k
    else:
        fill = None      # every day on file has been read for the added cells
    if failed:
        print(f"[WARN] crop_temps: {failed}")
    if not days:
        print("[FAIL] crop_temps: no day could be read; nothing written")
        return 1
    if got:
        save(cells, days, fill)
    if failed and not got:
        print(f"[FAIL] crop_temps: none of {len(failed)} days could be read; the file on disk stays")
        return 1
    age = (today - date.fromisoformat(max(days))).days
    print(f"[{'OK' if age <= STALE_DAYS else 'WARN'}] crop_temps: {got} days read, {len(days)} on file, newest {max(days)} ({age} days old), {len(cells)} cells")
    return 0 if age <= STALE_DAYS else 1


if __name__ == "__main__":
    sys.exit(main())
