#!/usr/bin/env python3
"""refresh_sst_anomaly.py -- the observed sea-surface temperature anomaly field.

Feeds the El Nino map. Until now the Pacific on that map was blank slate with
a dashed Nino 3.4 box drawn on it: the page described an ocean anomaly without
ever showing one. This collector fetches NOAA's OISST v2.1 daily anomaly
through the CoastWatch ERDDAP griddap endpoint, averages the last seven
available days (the same convention as CPC's weekly SST anomaly map), thins
the 0.25-degree field to a 2-degree grid, and ships it as one integer array
the page can paint on a canvas. No raster is generated here, so the palette
stays in the page where it can be validated, and every cell keeps a number.

Two ERDDAP datasets carry the product. The near-real-time one runs about a day
behind today and is preliminary; the final one is released roughly two weeks
later. The collector prefers NRT for currency and records which one it used
and the exact time window, so the plate can say "preliminary" when it is.

Honesty notes carried in the payload:
  * OISST anomalies are relative to OISST's own 1971-2000 daily climatology.
    CPC's ONI and weekly Nino 3.4 use ERSST and a 1991-2020 base, so a box
    mean computed from this grid will NOT equal CPC's number. The grid is for
    the picture; the indices remain the instrument. A grid box mean is still
    computed and shipped, labelled as a cross-check, never as the index.
  * A 2-degree thinning takes one 0.25-degree cell in eight, not an average.
    Fine structure along the Peruvian coast is therefore under-sampled; the
    payload says so.
"""
from __future__ import annotations

import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _common import NoAnswer, confirm_unchanged, http_get, newer_seen, step_budget_s, stored, write_json  # noqa: E402

ERDDAP = "https://coastwatch.pfeg.noaa.gov/erddap/griddap"
DATASETS = (("ncdcOisst21NrtAgg_LonPM180", "OISST v2.1 near-real-time (preliminary)"),
            ("ncdcOisst21Agg_LonPM180", "OISST v2.1 final"))
# 2026-12-15: CoastWatch answered the CI runner with 403 (it answers a desktop fine). A plain, polite UA, and a
# fallback to the same product at its source: NCEI's daily OISST v2.1 files, subset server-side through NCEI's
# THREDDS OPeNDAP (ASCII, no netCDF library needed). Same 0.25-degree grid, same anom variable and 1971-2000 base,
# same one-cell-in-eight sampling (lat index 20:8:700 = 84.875S..85.125N, lon index 0:8:1432 = the ERDDAP
# -179.875..178.125 columns after wrapping 0..360 to -180..180). Probed 2026-12-15: no other public ERDDAP serves
# ncdcOisst21*Agg (upwell.pfeg 302-redirects to CoastWatch; NCEI, PacIOOS, NEFSC, PolarWatch, APDRC return 404),
# and PSL's sst.day.anom files use a 1991-2020 base, so they are not the same numbers and are not used.
UA = {"User-Agent": "Mozilla/5.0 (compatible; FoodShield-AI open-data refresh; +https://www.foodshield.nl)"}
NCEI_LIST = "https://www.ncei.noaa.gov/data/sea-surface-temperature-optimum-interpolation/v2.1/access/avhrr"
NCEI_DODS = "https://www.ncei.noaa.gov/thredds/dodsC/OisstBase/NetCDF/V2.1/AVHRR"
NCEI_SUBSET = "anom%5B0%5D%5B0%5D%5B20:8:700%5D%5B0:8:1432%5D,lat%5B20:8:700%5D,lon%5B0:8:1432%5D"
# Which host served each dataset in this process ({dataset: "coastwatch-erddap" | "ncei-thredds"}) and why a
# fallback was taken; refresh_sst_months/weeks write it into _meta.served_by.
SERVED: dict = {}
ERDDAP_ERRORS: list = []
_ERDDAP_DOWN = False   # after one refusal, later calls in this process go straight to NCEI (no repeated 403s)
_ERDDAP_FAULT = False  # it answered with something unusable (never a missed answer, _common.NoAnswer)
_NCEI_INDEX: dict = {}
_NCEI_TEXT: dict = {}   # day files already read in this run: a second try, or the monthly step, goes on from them


def served_meta() -> dict:
    errs = ERDDAP_ERRORS[:3] or (["an ERDDAP request was cut off by the step time cap"] if _ERDDAP_DOWN else [])
    return {"hosts": dict(SERVED), "erddap_errors": errs}


def _erddap_json(path: str, timeout: int) -> dict:
    """One short try. The host is marked down BEFORE the request and cleared after an answer: the step alarm raises a
    BaseException that no `except Exception` sees, so a flag set only on failure stayed False when the alarm struck
    inside the request, and the next SST step sat through the same wait (2026-12-21: both steps lost at 300 s)."""
    global _ERDDAP_DOWN
    _ERDDAP_DOWN = True
    j = http_get(f"{ERDDAP}/{path}", timeout=timeout, headers=UA, retries=1).json()
    _ERDDAP_DOWN = False
    return j


def _erddap_failed(e: Exception) -> None:
    global _ERDDAP_DOWN, _ERDDAP_FAULT
    _ERDDAP_DOWN = True
    _ERDDAP_FAULT = _ERDDAP_FAULT or not isinstance(e, NoAnswer)
    ERDDAP_ERRORS.append(f"{type(e).__name__}: {str(e)[:200]}")
    print(f"[WARN] CoastWatch ERDDAP unavailable ({type(e).__name__}); using NCEI THREDDS for OISST")


def _ncei_index(yyyymm: str, deadline: float | None = None) -> dict:
    """{date: {"final": fname|None, "prelim": fname|None}} from NCEI's directory listing for one month."""
    if yyyymm not in _NCEI_INDEX:
        try:
            html = http_get(f"{NCEI_LIST}/{yyyymm}/", timeout=25, headers=UA, retries=4, deadline=deadline).text
        except RuntimeError as e:
            if "404 Client Error" in str(e):   # a month not started yet (the status line, not a 404 inside a URL)
                _NCEI_INDEX[yyyymm] = {}
                return {}
            raise
        out: dict = {}
        for name, ymd, pre in set(re.findall(r"(oisst-avhrr-v02r01\.(\d{8})(_preliminary)?\.nc)", html)):
            d = date(int(ymd[:4]), int(ymd[4:6]), int(ymd[6:]))
            out.setdefault(d, {"final": None, "prelim": None})["prelim" if pre else "final"] = name
        _NCEI_INDEX[yyyymm] = out
    return _NCEI_INDEX[yyyymm]


def _ncei_file(ds: str, d: date, deadline: float | None = None) -> str | None:
    f = _ncei_index(f"{d.year}{d.month:02d}", deadline).get(d) or {}
    if ds.startswith("ncdcOisst21Nrt"):
        return f.get("final") or f.get("prelim")   # the final file is the same field, checked; NRT takes either
    return f.get("final")


def _ncei_last(ds: str, deadline: float | None = None) -> datetime:
    today = datetime.now(timezone.utc).date()
    y, m = today.year, today.month
    for _ in range(3):
        days = [d for d in _ncei_index(f"{y}{m:02d}", deadline) if _ncei_file(ds, d, deadline)]
        if days:
            d = max(days)
            return datetime(d.year, d.month, d.day, 12, tzinfo=timezone.utc)
        y, m = (y - 1, 12) if m == 1 else (y, m - 1)
    raise RuntimeError(f"NCEI lists no {ds} file in the last three months")


def _ncei_day(fname: str, d: date, deadline: float | None = None) -> list:
    url = f"{NCEI_DODS}/{d.year}{d.month:02d}/{fname}.ascii?{NCEI_SUBSET}"
    # A day answers in about 1 s, but a connection sometimes stalls without a byte: drop it soon and ask again.
    txt = _NCEI_TEXT.get(fname) or http_get(url, timeout=25, headers=UA, retries=4, deadline=deadline).text
    body = txt.split("---------------------------------------------", 1)[-1]
    vals, lats, lons, in_anom = [], None, None, False
    for line in body.splitlines():
        line = line.strip()
        if line.startswith("anom.anom["):   # header; the rows follow as "[t][z][lat], v, v, ..."
            in_anom = True
        elif line.startswith("anom."):      # the grid's map vectors repeat the lat/lon read below
            in_anom = False
        elif in_anom and line.startswith("["):
            vals.append([int(v) for v in line.split(",")[1:]])
        elif lats is None and line.startswith("lat["):
            lats = "next"
        elif lats == "next":
            lats = [float(v) for v in line.split(",")]
        elif lons is None and line.startswith("lon["):
            lons = "next"
        elif lons == "next":
            lons = [float(v) for v in line.split(",")]
    if not isinstance(lats, list) or not isinstance(lons, list) or len(vals) != len(lats) \
            or any(len(r) != len(lons) for r in vals):
        raise RuntimeError(f"NCEI {fname}: unexpected OPeNDAP ASCII layout ({len(vals)} rows)")
    _NCEI_TEXT[fname] = txt
    t = f"{d.isoformat()}T12:00:00Z"
    lons = [round(x - 360.0, 3) if x > 180.0 else x for x in lons]
    return [{"time": t, "zlev": 0.0, "latitude": la, "longitude": lo,
             "anom": None if v == -999 else round(v * 0.01, 2)}
            for la, row in zip(lats, vals) for lo, v in zip(lons, row)]


def _ncei_fetch(ds: str, t0: datetime, t1: datetime, deadline: float | None = None) -> list:
    """Daily fields t0..t1 from NCEI, four days at a time. deadline = time.monotonic() value after which no new day is
    started. Raises when fewer than min(days asked, DAYS) - 1 days were read: a short week is not a week."""
    days, d = [], t0.date()
    while d <= t1.date():
        f = _ncei_file(ds, d, deadline)
        if f:
            days.append((f, d))
        d += timedelta(days=1)
    asked = (t1.date() - t0.date()).days + 1
    need = max(1, min(asked, DAYS) - 1)

    def one(fd):
        if deadline is not None and time.monotonic() > deadline:
            raise NoAnswer("NCEI deadline reached")
        return _ncei_day(*fd, deadline)
    rows, got = [], 0
    if days:
        with ThreadPoolExecutor(4) as ex:
            for part in ex.map(one, days):
                rows.extend(part)
                got += 1
    if got < need:
        raise RuntimeError(f"NCEI {ds}: {got} of {asked} days {t0.date()}..{t1.date()} read, need at least {need}")
    return rows


STEP = 8                 # 0.25 deg * 8 = 2 deg
# Full Web Mercator extent (Leaflet clips at 85.05 degrees): the first grid
# centre at or above -85 is -84.875, so the 2 degree samples run to 84.875
# and the top cell edge sits past the map edge. Cells under sea ice are kept;
# OISST sets the surface there to the freezing point, so their anomaly is small.
LAT0, LAT1 = -85.0, 85.0
LON0, LON1 = -180.0, 178.0
DAYS = 7

# Nino boxes, for the cross-check only (lat_s, lat_n, lon_w, lon_e).
BOXES = {"nino12": (-10, 0, -90, -80), "nino3": (-5, 5, -150, -90),
         "nino34": (-5, 5, -170, -120), "nino4": (-5, 5, 160, -150)}


def _last_time(ds: str, deadline: float | None = None) -> datetime:
    if not _ERDDAP_DOWN:
        try:
            j = _erddap_json(f"{ds}.json?time%5B(last)%5D", timeout=30)
            t = j["table"]["rows"][0][0]
            return datetime.fromisoformat(t.replace("Z", "+00:00"))
        except Exception as e:  # noqa: BLE001
            _erddap_failed(e)
    return _ncei_last(ds, deadline)


def _fetch(ds: str, t0: datetime, t1: datetime, deadline: float | None = None, erddap_wait: int = 120) -> list:
    if not _ERDDAP_DOWN:
        q = (f"anom%5B({t0.strftime('%Y-%m-%dT%H:%M:%SZ')}):1:({t1.strftime('%Y-%m-%dT%H:%M:%SZ')})%5D"
             f"%5B(0.0)%5D%5B({LAT0}):{STEP}:({LAT1})%5D%5B({LON0}):{STEP}:({LON1})%5D")
        try:
            j = _erddap_json(f"{ds}.json?{q}", timeout=erddap_wait)   # a 30-day field takes about 80 s to start
            cols = j["table"]["columnNames"]
            SERVED[ds] = "coastwatch-erddap"
            return [dict(zip(cols, r)) for r in j["table"]["rows"]]
        except Exception as e:  # noqa: BLE001
            _erddap_failed(e)
    rows = _ncei_fetch(ds, t0, t1, deadline)
    SERVED[ds] = "ncei-thredds"
    return rows


def _same_as_stored(ds: str, t1: datetime) -> dict | None:
    """Our stored file when it is the full week ending on the newest day this dataset has, else None."""
    env = stored("sst_anomaly.json")
    d = (env or {}).get("data") or {}
    whole = d.get("days_averaged") == DAYS and d.get("anom") and d.get("dataset") == ds
    return env if whole and d.get("time_end") == t1.date().isoformat() else None


def build() -> dict | None:
    """The payload, or None when the stored file is already the week ending on the newest day (it is then confirmed)."""
    deadline = time.monotonic() + step_budget_s(270, time.time())
    errors, silent, ahead = [], True, None
    for ds, label in DATASETS:
        try:
            t1 = _last_time(ds, deadline)
            age = (datetime.now(timezone.utc) - t1).days
            if age > 40:
                raise RuntimeError(f"newest time {t1.date()} is {age} days old -- frozen feed")
            if env := _same_as_stored(ds, t1):
                if ahead:
                    raise RuntimeError(f"same week as our copy, but {ahead} lists a newer day we could not read")
                confirm_unchanged("sst_anomaly.json", env)
                return None
            if t1.date().isoformat() > str((((stored("sst_anomaly.json") or {}).get("data")) or {}).get("time_end") or "9999"):
                newer_seen("sst_anomaly.json")
                ahead = ds
            t0 = t1 - timedelta(days=DAYS - 1)
            rows = _fetch(ds, t0, t1, deadline, erddap_wait=60)   # leaves NCEI most of the step when CoastWatch stalls
            if len(rows) < 1000:
                raise RuntimeError(f"only {len(rows)} cells returned")
            got = len({r["time"][:10] for r in rows})
            if got < DAYS - 1:   # a week averaged from fewer than 6 days is not the week the page says it is
                raise RuntimeError(f"only {got} of {DAYS} days returned")
            break
        except Exception as e:  # noqa: BLE001
            errors.append(f"{ds}: {type(e).__name__}: {e}")
            silent = silent and isinstance(e, NoAnswer)
            rows = None
    if not rows:
        raise (NoAnswer if silent and not _ERDDAP_FAULT else RuntimeError)("no OISST dataset reachable -- " + " | ".join(errors))

    lats = sorted({r["latitude"] for r in rows})
    lons = sorted({r["longitude"] for r in rows})
    li = {v: i for i, v in enumerate(lats)}
    lo = {v: i for i, v in enumerate(lons)}
    acc = [[0.0, 0] for _ in range(len(lats) * len(lons))]
    days = set()
    for r in rows:
        v = r.get("anom")
        days.add(r["time"])
        if v is None:
            continue
        k = li[r["latitude"]] * len(lons) + lo[r["longitude"]]
        acc[k][0] += float(v)
        acc[k][1] += 1
    grid = [int(round(10 * s / n)) if n else None for s, n in acc]

    def box_mean(b):
        s, n = 0.0, 0
        lat_s, lat_n, lon_w, lon_e = b
        for i, la in enumerate(lats):
            if not (lat_s <= la <= lat_n):
                continue
            for j, ln in enumerate(lons):
                inside = (lon_w <= ln <= lon_e) if lon_w < lon_e else (ln >= lon_w or ln <= lon_e)
                if not inside:
                    continue
                g = grid[i * len(lons) + j]
                if g is not None:
                    s += g / 10.0
                    n += 1
        return round(s / n, 2) if n else None

    vals = [g for g in grid if g is not None]
    return {
        "dataset": ds, "product": label,
        "source_url": f"{ERDDAP}/{ds}.html" if SERVED.get(ds) != "ncei-thredds" else f"{NCEI_LIST}/",
        "time_start": t0.date().isoformat(), "time_end": t1.date().isoformat(),
        "days_averaged": len(days),
        "preliminary": ds.startswith("ncdcOisst21Nrt"),
        "lat0": lats[0], "lon0": lons[0], "step_deg": STEP * 0.25,
        "nlat": len(lats), "nlon": len(lons),
        "encoding": "row-major from the southern edge, tenths of a degree C, null over land (ice-covered sea keeps a value)",
        "anom": grid,
        "range_c": [min(vals) / 10.0, max(vals) / 10.0],
        "box_means_c": {k: box_mean(b) for k, b in BOXES.items()},
        "box_note": ("Means of this 2-degree OISST grid over the Nino boxes, for a cross-check "
                     "of the picture against the indices only. They are NOT the ONI (ERSST, "
                     "centred 30-year bases) or CPC's weekly values (weekly OISST, 1991-2020 "
                     "base); this field uses OISST's 1971-2000 daily climatology."),
        "sampling_note": ("One 0.25-degree cell in eight in each direction, not an area "
                          "average; coastal structure off Peru is under-sampled. Rows run "
                          "from 84.875 S to 84.875 N, the Web Mercator extent; ice-covered "
                          "cells are kept, with the surface set to the freezing point by OISST."),
    }


def main() -> int:
    payload = build()
    if payload is None:
        return 0
    via = "NCEI THREDDS" if SERVED.get(payload["dataset"]) == "ncei-thredds" else "CoastWatch ERDDAP"
    write_json("sst_anomaly.json", payload, source=f"NOAA NCEI OISST v2.1 via {via}", meta={"served_by": served_meta()},
               notes=("Seven-day mean sea-surface temperature anomaly on a 2-degree grid, "
                      "84.9S-84.9N (the Web Mercator extent), for the El Nino map. Anomaly base is OISST's 1971-2000 "
                      "climatology; do not read box means as the ONI."),
               status="preliminary" if payload["preliminary"] else "ok")
    print(f"[OK] OISST anomaly {payload['time_start']}..{payload['time_end']} "
          f"({payload['product']}) | {payload['nlat']}x{payload['nlon']} cells | "
          f"range {payload['range_c'][0]:+.1f}..{payload['range_c'][1]:+.1f} C | "
          f"box means {payload['box_means_c']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
