#!/usr/bin/env python3
"""refresh_sat_fires.py -- NASA FIRMS VIIRS active-fire detections in boxes around the crop regions, last 7 days.

Source: NASA FIRMS (LANCE) near-real-time VIIRS 375 m active fires, the keyless global 7-day CSVs:
    https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-20-viirs-c2/csv/J1_VIIRS_C2_Global_7d.csv   (headline)
    https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-21-viirs-c2/csv/J2_VIIRS_C2_Global_7d.csv   (fallback)
(about 28 MB each, about 350,000 rows). 2026-12-14: only the headline file is read; NOAA-21, then Suomi-NPP (empty
since late 2026), are read only when the file before failed, so a run downloads one 28 MB file, not three. data/nasa_firms.json is the retired MAP_KEY feed and is left alone.

Counted: detections with confidence nominal or high (low dropped) whose position lies in a box of +/-1 degree of
latitude and longitude around the region's point (about 220 x 220 km at the equator, less east-west toward the
poles). APPROXIMATE: a box, not a cropland mask, so it also counts forest, savanna, gas flares and towns inside it.
Detections from the two satellites overlap (same fires seen twice); they are never added together. Headline count =
NOAA-20, else NOAA-21 (else Suomi-NPP) when the files before fail (the record says which).

Baseline: FIRMS has no keyless archive. This feed keeps its own daily counts per region and satellite in
data/ref/sat_fires_daily.json.gz (each day the largest count any run saw; a rolling file loses its oldest hours).
"prev_7d" (the seven days before the file's window) appears once those days are stored, "last_year_7d" (same dates a
year earlier) after a year; until then they are null and the record says why.

Output: data/sat_fires.json {"regions": {row id: record}, "countries": {ISO3: record}}.
"""
from __future__ import annotations

import csv
import gzip
import io
import json
import os
import sys
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _common import DATA_DIR, http_get, keep_last_good, write_json  # noqa: E402
import _sat_regions as R  # noqa: E402

OUT = "sat_fires.json"
BASE = "https://firms.modaps.eosdis.nasa.gov/data/active_fire/"
FILES = {"N20": BASE + "noaa-20-viirs-c2/csv/J1_VIIRS_C2_Global_7d.csv",
         "N21": BASE + "noaa-21-viirs-c2/csv/J2_VIIRS_C2_Global_7d.csv",
         "NPP": BASE + "suomi-npp-viirs-c2/csv/SUOMI_VIIRS_C2_Global_7d.csv"}
SAT_NAME = {"N20": "NOAA-20 VIIRS", "N21": "NOAA-21 VIIRS", "NPP": "Suomi NPP VIIRS"}
HALF = 1.0
KEEP_DAYS = 400
CACHE = DATA_DIR / "ref" / "sat_fires_daily.json.gz"
OK_CONF = {"n", "h", "nominal", "high"}


def boxes(rows):
    """[(row, s, n, w, e)] and a 1-degree grid index {(lat floor, lon floor): [row index]}."""
    out, grid = [], {}
    for i, r in enumerate(rows):
        s, n, w, e = r["lat"] - HALF, r["lat"] + HALF, r["lon"] - HALF, r["lon"] + HALF
        out.append((r, s, n, w, e))
        for a in range(int(s // 1), int(n // 1) + 1):
            for b in range(int(w // 1), int(e // 1) + 1):
                grid.setdefault((a, b), []).append(i)
    return out, grid


def count(text: str, bx, grid):
    """Per row index: {date: n}, high-confidence total; per ISO3 the unique detections in any of its boxes; dates."""
    per = [dict() for _ in bx]
    high = [0] * len(bx)
    per_iso, dates, n_rows = {}, set(), 0
    rd = csv.DictReader(io.StringIO(text))
    need = {"latitude", "longitude", "acq_date", "confidence"}
    if not need <= set(rd.fieldnames or []):
        raise RuntimeError(f"FIRMS CSV columns changed: {rd.fieldnames}")
    for row in rd:
        n_rows += 1
        d = row["acq_date"]
        dates.add(d)
        conf = (row["confidence"] or "").strip().lower()
        if conf not in OK_CONF:
            continue
        la, lo = float(row["latitude"]), float(row["longitude"])
        hit_iso = set()
        for i in grid.get((int(la // 1), int(lo // 1)), ()):
            r, s, n, w, e = bx[i]
            if s <= la <= n and w <= lo <= e:
                per[i][d] = per[i].get(d, 0) + 1
                if conf in ("h", "high"):
                    high[i] += 1
                hit_iso.add(r["iso"])
        for iso in hit_iso:
            per_iso.setdefault(iso, {})
            per_iso[iso][d] = per_iso[iso].get(d, 0) + 1
    return per, high, per_iso, sorted(dates), n_rows


def load_cache() -> tuple[dict, str | None]:
    """-> (cache, note). A missing cache starts empty. An unreadable one is renamed to <name>.corrupt (kept for
    inspection, never silently overwritten) and the run starts a fresh history; note says so for the output."""
    if not CACHE.exists():
        return {}, None
    try:
        with gzip.open(CACHE, "rt", encoding="utf-8") as fh:
            c = json.load(fh)
        if not isinstance(c, dict):
            raise ValueError(f"cache is a {type(c).__name__}, not a dict")
        return c, None
    except (OSError, ValueError, EOFError) as e:
        bad = CACHE.with_name(CACHE.name + ".corrupt")
        os.replace(CACHE, bad)
        note = f"stored daily history unreadable ({type(e).__name__}: {str(e)[:120]}); moved to {bad.name}, history restarts"
        print(f"[WARN] sat_fires: {note}")
        return {}, note


def history_start(c: dict, sat: str) -> str | None:
    """First date stored for this satellite (after pruning): the real start of the comparison history."""
    ds = [d for h in (c.get(sat) or {}).values() for d in h]
    return min(ds) if ds else None


def save_cache(c: dict, today: date) -> None:
    cut = (today - timedelta(days=KEEP_DAYS)).isoformat()
    for sat in c.values():
        for key in sat:
            sat[key] = {d: n for d, n in sat[key].items() if d >= cut}
    tmp = CACHE.with_suffix(".tmp")
    with open(tmp, "wb") as raw, gzip.GzipFile(fileobj=raw, mode="wb", mtime=0) as gz:   # mtime 0: unchanged data, unchanged bytes
        gz.write(json.dumps(c, separators=(",", ":"), sort_keys=True).encode())
    os.replace(tmp, CACHE)


def window_sum(hist: dict, days: list[str]):
    """Sum over days, None unless every day is stored."""
    if not days or any(d not in hist for d in days):
        return None
    return sum(hist[d] for d in days)


def main() -> None:
    today = date.today()
    rows = R.rows()
    bx, grid = boxes(rows)
    res, errs = {}, {}
    for sat, url in FILES.items():   # headline N20; N21, then NPP, are read only when the one before failed
        if res:
            break
        try:
            r = http_get(url, timeout=180, headers={"Accept": "text/csv"}, retries=3)
            res[sat] = count(r.text, bx, grid) + (url,)
            if res[sat][4] == 0:
                errs[sat] = "file has a header and no rows"
                del res[sat]
        except Exception as e:  # noqa: BLE001
            errs[sat] = f"{type(e).__name__}: {str(e)[:150]}"
    head = next(iter(res), None)
    if head is None:
        keep_last_good(OUT, f"no FIRMS VIIRS file read: {errs}")
    dates = res[head][3]
    if not dates or (today - date.fromisoformat(dates[-1])).days > 3:
        keep_last_good(OUT, f"FIRMS newest detection date {dates[-1] if dates else None}: feed looks frozen")

    cache, cache_note = load_cache()
    for sat, (per, high, per_iso, ds, n_rows, url) in res.items():
        cs = cache.setdefault(sat, {})
        for (r, *_), byday in zip(bx, per):
            h = cs.setdefault(r["id"], {})
            for d in ds:   # every date in the file, zero where no detection
                h[d] = max(h.get(d, 0), byday.get(d, 0))
        for iso in {r["iso"] for r in rows}:
            h = cs.setdefault("iso:" + iso, {})
            for d in ds:
                h[d] = max(h.get(d, 0), per_iso.get(iso, {}).get(d, 0))
    save_cache(cache, today)

    d1 = date.fromisoformat(dates[-1])
    # comparisons on whole UTC days from the stored history: the file's newest date is still filling
    cur = [(d1 - timedelta(days=i)).isoformat() for i in range(7, 0, -1)]
    prev = [(d1 - timedelta(days=i)).isoformat() for i in range(14, 7, -1)]
    ly = [(date.fromisoformat(d) - timedelta(days=364)).isoformat() for d in cur]
    why = ("no keyless FIRMS archive; this feed stores its own daily counts from "
           f"{history_start(cache, head) or dates[0]}, so the prior-week "
           "comparison appears once those seven days are stored and the same-dates-last-year one after a year")

    def rec_for(key, cnt, hi, extra):
        hist = cache[head].get(key, {})
        c7, p7, l7 = window_sum(hist, cur), window_sum(hist, prev), window_sum(hist, ly)
        out = dict(extra, count_7d=cnt, satellite=SAT_NAME[head], window={"from": dates[0], "to": dates[-1]},
                   to=dates[-1], as_of=dates[-1],
                   days_7={"from": cur[0], "to": cur[-1], "count": c7},
                   prev_7d=p7, last_year_7d=l7,
                   change_vs_prev_pct=(round(100 * (c7 - p7) / p7) if p7 and c7 is not None else None),
                   label="observed (satellite)", approximate=True)
        if hi is not None:
            out["count_7d_high_conf"] = hi
        if p7 is None or l7 is None:
            out["baseline_note"] = why
        for sat in res:
            if sat != head:
                out[f"count_7d_{sat.lower()}"] = sum(cache[sat].get(key, {}).get(d, 0) for d in res[sat][3])
        return out

    per, high, per_iso, ds, n_rows, url = res[head]
    regions = {}
    for k, ((r, s, n, w, e), byday) in enumerate(zip(bx, per)):
        regions[r["id"]] = rec_for(r["id"], sum(byday.values()), high[k], {
            "id": r["id"], "iso": r["iso"], "crop": r["crop"], "area": r["area"], "lat": r["lat"], "lon": r["lon"],
            "box": {"s": s, "n": n, "w": w, "e": e}, "by_day": dict(sorted(byday.items())), "source_url": url})
    countries = {}
    for iso in sorted({r["iso"] for r in rows}):
        byday = per_iso.get(iso, {})
        countries[iso] = rec_for("iso:" + iso, sum(byday.values()), None, {
            "iso": iso, "boxes": [r["id"] for r in rows if r["iso"] == iso],
            "note": "unique detections inside this country's region boxes only, not the whole country",
            "source_url": url})
    write_json(OUT, {
        "regions": regions, "countries": countries,
        "files": {sat: {"url": FILES[sat], "rows": res[sat][4], "dates": [res[sat][3][0], res[sat][3][-1]]}
                  for sat in res},
        "files_failed": errs,
        **({"cache_note": cache_note} if cache_note else {}),
        "label": "observed (satellite)", "approximate": True, "as_of": dates[-1],
        "schema": {
            "regions": "row id (scripts/_sat_regions.rows()) -> record",
            "countries": "ISO3 -> unique detections across that country's region boxes",
            "record": "count_7d (headline satellite, confidence nominal+high, whole 7-day file), days_7 {from, to, count}, count_7d_high_conf, count_7d_<sat> "
                      "(other satellites, never summed with the headline), by_day, box {s,n,w,e}, window {from,to}, "
                      "prev_7d, last_year_7d, change_vs_prev_pct (null until stored history covers them), "
                      "baseline_note, satellite, to/as_of, source_url, approximate",
        },
        "notes": [
            "NASA FIRMS VIIRS 375 m active-fire detections, near real time, last seven days; nominal and high "
            "confidence only.",
            "APPROXIMATE: counted in a box of plus/minus one degree around each region's point, not on a cropland "
            "map, so the box also holds forest, grassland, flares and towns.",
            f"Headline satellite {SAT_NAME[head]}; the other satellites see many of the same fires and are shown "
            "apart, never added.",
            "count_7d is the whole 7-day file (the last 7 x 24 hours, so its first and last UTC dates are partial). "
            "The comparisons use whole UTC days from stored history: days_7 (the seven days before the newest date) "
            "against prev_7d (the seven before those) and last_year_7d (the same days 52 weeks earlier).",
            "Baseline: " + why + ".",
        ],
    }, source="NASA FIRMS (LANCE) VIIRS C2 active fires, global 7-day CSVs (keyless)",
        notes="Observed fire detections in boxes around crop regions; approximate; context only", status="ok")
    print(f"[sat_fires] headline {head}: {n_rows} rows, dates {dates[0]}..{dates[-1]}; failed: {errs or 'none'}")


if __name__ == "__main__":
    main()
