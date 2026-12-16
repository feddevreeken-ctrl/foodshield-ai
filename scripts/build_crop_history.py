#!/usr/bin/env python3
"""build_crop_history.py -- the season so far at each crop region, for the region view's sparklines (2026-12-16).

No network. Reads only the histories the satellite collectors already keep:
  * VHI: data/ref/sat_vhp_history.json.gz (refresh_sat_vegetation.py, NOAA STAR weekly cropland VHI per series).
    Per region, the series sat_vegetation.json matched to it (province, or the country cropland series where no
    province series is in yet; the record says which). The last WEEKS weeks to the newest posted week, each with the
    1991-2020 median and 20th / 80th percentiles of the same NOAA week number (at least 10 years, else null).
  * Rain: data/ref/sat_rain_pentads.json.gz (refresh_sat_rain.py, CHIRPS single-pentad cell means as first posted).
    Per region, its 2.5-degree CHIRPS cell (sat_rain.json). For each of the last PENTADS pentads to the newest, the
    30-day (six-pentad) total ending there, and the 1991-2020 normal of the same six pentads
    (data/ref/chirps3_rain_normal_1991_2020.json.gz). A total is null when any of its six pentads is not in the cache:
    a gap, never filled.
Soil and heat keep no history (refresh_ew_weather.py stores only the newest reading), so they are not here.

Output: data/crop_history.json {"vhi": {series key: block}, "rain": {cell: block},
  "regions": {region id: {"vhi": series key | null, "rain": cell (string) | null, "rain_note": why there is none}}}.
A series or cell shared by several regions is written once. A rain block needs MIN_RAIN_POINTS real 30-day totals
(cells added recently have only the newest pentads cached); below that it is left out and the region says why.
A stale or kept-last-good input keeps the last good file rather than writing blanks over it.
"""
from __future__ import annotations

import gzip
import json
import statistics
import sys
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _common import DATA_DIR, keep_last_good, load_input, write_json  # noqa: E402
import chirps_rain_fill as F  # noqa: E402
import refresh_sat_rain as SR  # noqa: E402
import refresh_sat_vegetation as SV  # noqa: E402

OUT = "crop_history.json"
WEEKS = 36       # about eight months: a full season for most crops
PENTADS = 36     # six months of 30-day rain totals
MIN_YEARS = 10   # same-week years needed for a VHI normal
MIN_RAIN_POINTS = 6   # real 30-day totals needed before a rain line is drawn


def _gz(path: Path) -> dict:
    with gzip.open(path, "rt", encoding="utf-8") as fh:
        return json.load(fh)


def _pct(xs: list[float], q: float) -> float:
    xs = sorted(xs)
    k = (len(xs) - 1) * q
    lo, hi = int(k), min(int(k) + 1, len(xs) - 1)
    return xs[lo] + (xs[hi] - xs[lo]) * (k - lo)


def vhi_block(series: dict, key: str) -> dict | None:
    rows = series.get("rows") or []
    while rows and rows[-1][4] is None:   # weeks NOAA has not posted yet
        rows = rows[:-1]
    if not rows:
        return None
    by_week: dict[int, list[float]] = {}
    for y, w, _vci, _tci, vhi in rows:
        if vhi is not None and 1991 <= y <= 2020:
            by_week.setdefault(w, []).append(vhi)
    pts = []
    for y, w, _vci, _tci, vhi in rows[-WEEKS:]:
        h = by_week.get(w) or []
        ok = len(h) >= MIN_YEARS
        pts.append([SV.week_dates(y, w)[1].isoformat(), None if vhi is None else round(vhi, 1),
                    round(statistics.median(h), 1) if ok else None,
                    round(_pct(h, 0.2), 1) if ok else None, round(_pct(h, 0.8), 1) if ok else None])
    return {"series_key": key, "scope": "country" if key.endswith(":0") else "province", "mask": series.get("mask"),
            "fields": ["week_end", "vhi", "normal_p50", "normal_p20", "normal_p80"], "points": pts,
            "normal": "same NOAA week, 1991-2020", "source": "NOAA STAR Vegetation Health (cropland)", "basis": "observed"}


def rain_block(cell: int, pc: dict, norm: dict, nidx: dict, newest: tuple[int, int]) -> dict | None:
    if cell not in nidx:
        return None
    i = nidx[cell]
    ends = SR._pentads(F._back(*newest, PENTADS)[0], newest)
    pts, have = [], 0
    for y, p in ends:
        w = F._back(y, p, 6)
        vals = [(pc.get(f"{a}_{b}") or {}).get(str(cell)) for a, b in w]
        mm = None if any(v is None for v in vals) else round(sum(vals), 1)
        have += mm is not None
        pts.append([F.pentad_dates(y, p)[1].isoformat(), mm, round(SR.window_normal(norm, i, w), 1)])
    if not have:
        return None
    # 2026-12-16 (owner: "rain line missing"): under MIN_RAIN_POINTS totals the block is kept as "sparse" and the
    # page draws the totals it has as dots, with the date the history starts, not a line
    sparse = have < MIN_RAIN_POINTS
    return {"cell": cell, "sparse": sparse, "have": have,
            "building_since": next((pt[0] for pt in pts if pt[1] is not None), None), "fields": ["pentad_end", "mm_30d", "normal_mm_30d"], "points": pts,
            "normal": "same six pentads, CHIRPS v3 final 1991-2020 mean", "source": "CHIRPS v3 (satellite and gauge)",
            "built_from": "CHC single-pentad totals as first posted (preliminary)", "basis": "observed"}


def main() -> int:
    veg, _vm, vp = load_input("sat_vegetation.json", 14)
    rain, _rm, rp = load_input("sat_rain.json", 14)
    sig, _sm, sp = load_input("crop_signals.json", 21)
    if sp or not isinstance(sig, dict):
        keep_last_good(OUT, f"crop_signals.json {sp or 'unreadable'}: no region list")
    if vp or rp:   # never write blanks over a good history because an input is stale or was kept
        keep_last_good(OUT, f"input not current: sat_vegetation.json {vp or 'ok'}, sat_rain.json {rp or 'ok'}")
    problems = {}
    bad = (OSError, EOFError, ValueError, KeyError, RuntimeError)
    try:
        vcache = _gz(DATA_DIR / "ref" / "sat_vhp_history.json.gz").get("series", {})
    except bad as e:
        problems["sat_vhp_history"] = f"unreadable: {type(e).__name__}"
        vcache = {}
    try:
        pc = _gz(SR.CACHE).get("pentads", {})
        norm = F._cache()
    except bad as e:
        problems["sat_rain_pentads"] = f"unreadable: {type(e).__name__}"
        pc, norm = {}, None
    if not vcache or not pc:
        keep_last_good(OUT, f"a history cache is empty or unreadable (VHI series {len(vcache)}, rain pentads {len(pc)}; {problems})")
    vreg = (veg or {}).get("regions") or {}
    rreg = (rain or {}).get("regions") or {}
    nb = (rain or {}).get("newest_pentad") or {}
    newest = (nb["year"], nb["pentad"]) if nb.get("year") and nb.get("pentad") else None
    nidx = {k: i for i, k in enumerate(norm["cells"])} if norm else {}

    out, vser, rser, n_v, n_r, sparse = {}, {}, {}, 0, 0, 0
    for r in sig.get("regions") or []:
        rid, iso = r["id"], r["iso"]
        key = (vreg.get(rid) or {}).get("series_key") or f"{iso}:0"
        if key not in vser and key in vcache:
            vser[key] = vhi_block(vcache[key], key)
        cell = ((rreg.get(rid) or {}).get("cell") or {}).get("index")
        ck = None if cell is None else str(cell)
        if ck is not None and ck not in rser:
            rser[ck] = rain_block(cell, pc, norm, nidx, newest) if (norm and newest) else None
        v, rb = vser.get(key), rser.get(ck) if ck is not None else None
        n_v += v is not None
        n_r += rb is not None and not rb.get("sparse")
        note = None
        if rb is not None and rb.get("sparse"):
            note = f"history building: {rb['have']} complete 30-day totals cached since {rb['building_since']}"
            sparse += 1
        elif rb is None:
            note = ("no CHIRPS cell for this region" if ck is None else
                    f"fewer than {MIN_RAIN_POINTS} complete 30-day totals cached for this cell yet (cell added recently)")
            sparse += ck is not None
        out[rid] = {"vhi": key if v else None, "rain": ck if rb else None, **({"rain_note": note} if note else {})}
    if not n_v and not n_r:
        keep_last_good(OUT, "no region has a VHI or rain history")
    if sparse:
        problems["rain_history_short"] = f"{sparse} regions: their CHIRPS cell has under {MIN_RAIN_POINTS} complete 30-day totals cached"
    write_json(OUT, {"vhi": {k: v for k, v in vser.items() if v}, "rain": {k: v for k, v in rser.items() if v}, "regions": out, "as_of": max(filter(None, [(veg or {}).get("data_date"), (rain or {}).get("as_of")]), default=None),
                     "built": date.today().isoformat(),
                     "notes": ["Weekly VHI and 30-day CHIRPS rain to the newest reading, each against its 1991-2020 normal.",
                               "A null value is a gap: the week or a pentad was not read; nothing is filled in.",
                               "Soil and heat (ERA5) keep no history; the region view shows their newest reading only."]},
               source="NOAA STAR Vegetation Health weekly cropland VHI (data/ref/sat_vhp_history.json.gz); CHIRPS v3 "
                      "single-pentad cell means (data/ref/sat_rain_pentads.json.gz) against CHIRPS v3 1991-2020",
               notes="Observed histories the satellite collectors already cache; no network", compact=True,
               status="partial" if problems else "ok", meta={"input_problems": problems})
    print(f"[OK] crop_history: {len(out)} regions, {n_v} with VHI history, {n_r} with a rain line, {sparse} rain too short")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
