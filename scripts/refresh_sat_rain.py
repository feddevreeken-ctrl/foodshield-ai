#!/usr/bin/env python3
"""refresh_sat_rain.py -- CHIRPS satellite rain at the crop regions: last 30 days, last 90 days and season to date,
against the 1991-2020 normal of the same product.

Source: CHIRPS v3.0 (Climate Hazards Center, UC Santa Barbara; infrared satellite estimates blended with station
reports, 0.05 degree), read from CHC's Early Estimates, keyless:
    https://data.chc.ucsb.edu/products/Early_Estimates/v3/Recent_Rainfall/observed/moving_NNpentad/global/tifs/archive/
        Total_NNPentAccum_<year>_p<pentad>.tif     (uncompressed float32 GeoTIFF, 7200 x 2400, 180W 60N)
Only the pixels of the cells needed are read, with multi-range HTTP requests (about 10 KB a cell), not the 66 MB file.

Area: the 2.5-degree cell (refresh_rain_anomaly.py's grid) holding the region's point; the value is the mean of
CHIRPS's 0.05-degree land pixels in it (up to 2,500; a cell missing any of them is left out). The cell is the area
the 1991-2020 normal exists for: data/ref/chirps3_rain_normal_1991_2020.json.gz (built by chirps_rain_fill.py from
CHIRPS v3.0 final pentads, mean rate per pentad of the year and cell).

Windows (CHIRPS is a pentad product: days 1-5, 6-10, 11-15, 16-20, 21-25, 26-end of each month):
  * d30: the newest six pentads (28 to 31 days), CHC's moving 6-pentad total; percentile from the cell's 1991-2020
    gamma fit of the same six pentads (data/ref/chirps3_spi_params_1991_2020.json.gz via scripts/spi.py).
  * d90: the newest 18 pentads, CHC's moving 18-pentad total. No 1991-2020 fit for this length: no percentile.
  * season: from the first pentad of the crop's planting month (calendar as refresh_ew_weather.calendar_for /
    season_for, the early-warning table's own) to the newest pentad, the sum of CHC's single-pentad totals as posted
    two days after each pentad (CHIRPS preliminary for those pentads; CHIRPS final, released about three weeks after
    each month, is not swapped in). Those single-pentad cell values are cached in data/ref/sat_rain_pentads.json.gz,
    so a run reads only the pentads it has not seen. Null when the crop is not in season. No percentile (no fit for
    arbitrary season lengths); season_pct stays null.
  * anom_pct = 100 * (mm - normal) / normal; null where the normal is under 0.5 mm a day (as the rain map).

Output: data/sat_rain.json {"regions": {row id: record}}; run in the 6-hourly refresh, a no-op beyond the newest
listing when no new pentad is out (CHC posts one every five days).
"""
from __future__ import annotations

import array
import gzip
import json
import os
import re
import sys
import time
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _common import DATA_DIR, http_get, keep_last_good, newer_seen, stored, write_json  # noqa: E402
import _sat_regions as R  # noqa: E402
import chirps_rain_fill as F  # noqa: E402
import spi as SPI  # noqa: E402
import _sat_interpret as I  # noqa: E402

OUT = "sat_rain.json"
CACHE = DATA_DIR / "ref" / "sat_rain_pentads.json.gz"
ARID_MM_DAY = 0.5
# 2026-12-15: a single-pentad read of the 54 cells takes about 20-25 s (17 sequential multi-range requests). The old
# 400 s budget with a 200 s reserve per read let a run read about 8 pentads; a backfill of 60 took 8 runs (2 days).
# Now 540 s (step cap 600 in run_all.STEP_TIMEOUTS) with a 75 s reserve (one read plus a 5 + 25 s back-off), up to
# 20 pentads a run, still one file at a time with a 2 s pause between files (CHC answers bursts with 429).
BUDGET_S = int(os.environ.get("FOODSHIELD_SAT_RAIN_BUDGET", "540"))  # reads stop after this; pentads not yet cached leave season totals null this run
READ_RESERVE_S = 75
WHOLE_FILE_REQS = 10     # 2026-12-22: a file that needs more range requests than this is read whole (F._tif_cells: 10
                         # requests). 407 cells had grown to ~100 requests a file and CHC answered 429 for days.
RANGES_PER_REQ = 200     # byte ranges per multi-range request (keeps the Range header under ~6 KB)
MAX_NEW_PENTADS = int(os.environ.get("FOODSHIELD_SAT_RAIN_MAX_PENTADS", "20"))   # single pentads read per run
KEEP_PENTADS = 80        # cache length (the longest season is under a year)


def cell_of(lat: float, lon: float) -> int:
    r = int((lat - (F.LAT0 - F.STEP / 2)) // F.STEP)
    c = int((lon - (F.LON0 - F.STEP / 2)) // F.STEP) % F.NLON
    return r * F.NLON + c


def cell_center(k: int) -> tuple[float, float]:
    return F.LAT0 + F.STEP * (k // F.NLON), F.LON0 + F.STEP * (k % F.NLON)


def _multipart(body: bytes, ctype: str) -> dict:
    """{start offset: bytes} from a multipart/byteranges body."""
    m = re.search(r'boundary="?([^";]+)"?', ctype)
    if not m:
        raise RuntimeError(f"multipart reply without boundary ({ctype})")
    out = {}
    for part in body.split(b"--" + m.group(1).encode())[1:]:
        if part.startswith(b"--"):
            break
        head, _, data = part.partition(b"\r\n\r\n")
        cr = re.search(rb"Content-Range:\s*bytes (\d+)-(\d+)/", head, re.I)
        if cr:
            a, b = int(cr.group(1)), int(cr.group(2))
            out[a] = data[:b - a + 1]
    return out


def read_cells(url: str, cells: list[int]) -> dict:
    """{cell: (sum of non-NaN pixels in mm, how many)} for the given output cells of one Early Estimates total."""
    t = F._tif_tags(url)
    if (t.get(256), t.get(257), t.get(258), t.get(259)) != ((F.W,), (F.H,), (32,), (1,)) or t.get(33922, ())[3:5] != (-180.0, 60.0):
        raise RuntimeError(f"{url}: not the 7200x2400 float32 uncompressed 180W/60N grid")
    offs = t[273]
    if any(offs[i] != offs[0] + i * F.ROW_BYTES for i in range(0, F.NROWS, 50)):
        raise RuntimeError(f"{url}: rows are not stored one after another")
    runs = {}    # image row -> sorted output columns needed on it
    for k in sorted(cells):
        r, c = divmod(k, F.NLON)
        if r >= F.NBAND:
            continue
        top = F.NROWS - F.PX * (r + 1)
        for i in range(top, top + F.PX):
            runs.setdefault(i, []).append((c, k))
    spans = []   # (byte a, byte b, [(cell, column)]): neighbouring cells on one image row share one range
    for i, cs in sorted(runs.items()):
        cs.sort()
        grp = [cs[0]]
        for ck in cs[1:]:
            if ck[0] == grp[-1][0] + 1:
                grp.append(ck)
                continue
            spans.append(_span(offs[0], i, grp))
            grp = [ck]
        spans.append(_span(offs[0], i, grp))
    if len(spans) > WHOLE_FILE_REQS * RANGES_PER_REQ:
        sums, n = F._tif_cells(url)
        return {k: (sums[k], n[k]) for k in cells if k // F.NLON < F.NBAND}
    got = {}
    for j in range(0, len(spans), RANGES_PER_REQ):
        chunk = spans[j:j + RANGES_PER_REQ]
        left = F._deadline[0] - time.monotonic()
        if left < 10:
            raise RuntimeError("CHIRPS read budget spent")
        rng = ",".join(f"{a}-{b}" for a, b, _ in chunk)
        # CHC answers 429 to bursts: few, sequential requests and a patient back-off
        r = http_get(url, timeout=min(60, left), headers=dict(F.UA, Range=f"bytes={rng}", Accept="*/*"),
                     retries=3, backoff=5, max_wait_429=min(45, left), deadline=F._deadline[0])
        if r.status_code != 206:
            raise RuntimeError(f"{url}: server ignored the Range request ({r.status_code})")
        ct = r.headers.get("Content-Type", "")
        if ct.startswith("multipart/byteranges"):
            got.update(_multipart(r.content, ct))
        else:
            got[chunk[0][0]] = r.content
    out = {}
    for a, b, ks in spans:
        raw = got.get(a)
        if raw is None or len(raw) != b - a + 1:
            raise RuntimeError(f"{url}: bytes {a}-{b} missing from the reply")
        f = array.array("f")
        f.frombytes(raw)
        if sys.byteorder != "little":
            f.byteswap()
        for j, (c, k) in enumerate(ks):
            v = [x for x in f[j * F.PX:(j + 1) * F.PX] if x == x]
            sm, n = out.get(k, (0.0, 0))
            out[k] = (sm + sum(v), n + len(v))
    return out


def _span(off0: int, i: int, grp: list) -> tuple[int, int, list]:
    a = off0 + i * F.ROW_BYTES + grp[0][0] * F.PX * 4
    return a, a + len(grp) * F.PX * 4 - 1, grp


def window_normal(c: dict, idx: int, window: list[tuple[int, int]]) -> float:
    """1991-2020 normal mm over the pentads of `window` for cache index idx."""
    return sum(c["rate"][q - 1][idx] / 1000 * ((F.pentad_dates(y, q)[1] - F.pentad_dates(y, q)[0]).days + 1)
               for y, q in window)


def pentad_of(d: date) -> tuple[int, int]:
    return d.year, (d.month - 1) * 6 + min((d.day - 1) // 5, 5) + 1


def load_cache() -> tuple[dict, str | None]:
    """-> (cache, note). A missing cache starts empty. An unreadable one is renamed to <name>.corrupt (kept for
    inspection, never silently overwritten) and the run starts a fresh cache; note says so for the output."""
    if not CACHE.exists():
        return {"pentads": {}}, None
    try:
        with gzip.open(CACHE, "rt", encoding="utf-8") as fh:
            c = json.load(fh)
        if not isinstance(c, dict) or not isinstance(c.get("pentads", {}), dict):
            raise ValueError("cache is not a dict with a pentads dict")
        c.setdefault("pentads", {})
        return c, None
    except (OSError, ValueError, EOFError) as e:
        bad = CACHE.with_name(CACHE.name + ".corrupt")
        os.replace(CACHE, bad)
        note = f"stored pentad cache unreadable ({type(e).__name__}: {str(e)[:120]}); moved to {bad.name}, cache restarts"
        print(f"[WARN] sat_rain: {note}")
        return {"pentads": {}}, note


def save_cache(c: dict) -> None:
    keys = sorted(c["pentads"], key=lambda s: tuple(map(int, s.split("_"))))
    for k in keys[:-KEEP_PENTADS]:
        del c["pentads"][k]
    tmp = CACHE.with_suffix(".tmp")
    with open(tmp, "wb") as raw, gzip.GzipFile(fileobj=raw, mode="wb", mtime=0) as gz:   # mtime 0: unchanged data, unchanged bytes
        gz.write(json.dumps(c, separators=(",", ":"), sort_keys=True).encode())
    os.replace(tmp, CACHE)


def block(mm, norm, ndays, window, **kw):
    pct_anom = None if norm is None or norm / ndays < ARID_MM_DAY else round(100 * (mm - norm) / norm)
    a, b = F.pentad_dates(*window[0])[0], F.pentad_dates(*window[-1])[1]
    return dict({"from": a.isoformat(), "to": b.isoformat(), "days": ndays, "pentads": len(window),
                 "mm": round(mm, 1), "normal_mm": None if norm is None else round(norm, 1), "anom_pct": pct_anom}, **kw)


def main() -> None:
    import refresh_ew_weather as EW   # calendar and season rules of the early-warning table
    F._deadline[0] = time.monotonic() + BUDGET_S
    today = date.today()
    rows = R.rows()
    try:
        y, p = F._newest()
    except Exception as e:  # noqa: BLE001
        keep_last_good(OUT, f"CHC Early Estimates listing failed: {type(e).__name__}: {e}", e)
    end = F.pentad_dates(y, p)[1]
    if str((((stored(OUT) or {}).get("data") or {}).get("newest_pentad") or {}).get("end") or "9") < end.isoformat():
        newer_seen(OUT)          # the listing shows five newer days: a failed read below is a real gap
    if (today - end).days > F.MAX_AGE:
        keep_last_good(OUT, f"newest CHIRPS pentad ends {end}, {(today - end).days} days ago -- frozen feed")
    norm = F._cache()
    idx = {k: i for i, k in enumerate(norm["cells"])}
    cell = {}
    for r in rows:
        k = cell_of(r["lat"], r["lon"])
        cell[r["id"]] = k if k in idx else None
    cells = sorted({k for k in cell.values() if k is not None})
    full = lambda k, s: s[1] == norm["npix"][idx[k]]  # noqa: E731

    # d30 and d90: CHC's moving totals ending at the newest pentad
    pc, cache_note = load_cache()
    moving, moving_err, causes = {}, {}, []
    for n in (6, 18):   # cached per newest pentad: a run with no new pentad reads nothing
        key = f"m{n}_{y}_{p}"
        hit = pc.setdefault("moving", {}).get(key) or {}
        lack = [k for k in cells if str(k) not in hit]
        if hit:   # 2026-12-22: cells already read stay in use when the read for newly added cells fails
            moving[n] = {int(k): tuple(v) for k, v in hit.items()}
        if not lack:
            continue
        try:
            moving[n] = {**moving.get(n, {}), **read_cells(F.EE_TIF.format(n=n, y=y, p=p), lack)}
            pc["moving"] = {kk: vv for kk, vv in pc["moving"].items() if not kk.startswith(f"m{n}_")}
            pc["moving"][key] = {str(k): [round(v[0], 3), v[1]] for k, v in moving[n].items()}
            save_cache(pc)
        except Exception as e:  # noqa: BLE001
            moving_err[n] = f"CHIRPS {n}-pentad total not read: {type(e).__name__}: {str(e)[:150]}"
            causes.append(e)
            print(f"[WARN] {moving_err[n]}")
    if 6 not in moving:
        keep_last_good(OUT, "CHIRPS newest 6-pentad total could not be read", *causes)
    fin = F._final_through(y, p, F._back(y, p, 6))

    # season pentads: single-pentad totals, cached
    cals = json.loads((DATA_DIR / "crop_calendars.json").read_text())["data"]
    seasons = {}
    for r in rows:
        cal = EW.live(EW.calendar_for(cals, r["iso"], r["crop"], rid=r["id"]), today)
        s = EW.season_for(cal, today) if cal else None
        seasons[r["id"]] = (cal, s)
    need = set()
    for r in rows:
        cal, s = seasons[r["id"]]
        if not (s and s["in_season"]) and cal:      # the season that just closed is read too: it says how the harvest ended
            s = last_season(cal, today, EW)
        if s and s["in_season"] and cell[r["id"]] is not None and s["start"] <= end:
            need.update(_pentads(pentad_of(s["start"]), (y, p)))
    need.update(F._back(y, p, 9))   # every cell: the 30-day SPI three pentads back, for the trend
    todo = sorted(q for q in need if any(str(k) not in pc["pentads"].get(f"{q[0]}_{q[1]}", {}) for k in cells))
    print(f"[sat_rain] newest pentad {y} p{p} (ends {end}); {len(cells)} cells; {len(todo)} single pentads to read")

    def fetch(q):
        # only the cells this pentad lacks: new regions add cells, and re-reading every cached cell of an old
        # pentad for them would multiply the per-pentad cost (2026-12-16: 208 -> 328 cells)
        have_q = pc["pentads"].get(f"{q[0]}_{q[1]}", {})
        return q, read_cells(F.EE_TIF.format(n=1, y=q[0], p=q[1]), [k for k in cells if str(k) not in have_q])
    missing = []
    for n_read, q in enumerate(reversed(todo)):   # newest first; one file at a time (CHC rate-limits bursts)
        if F._deadline[0] - time.monotonic() < READ_RESERVE_S or n_read >= MAX_NEW_PENTADS:
            missing.append(f"{len(todo) - n_read} left for later runs: read budget spent")
            break
        try:
            q, got = fetch(q)
            old = pc["pentads"].setdefault(f"{q[0]}_{q[1]}", {})
            # only full-coverage cells are stored: a partial pixel read stays unstored so a later run retries it
            # (a stored None would count as read and never be fetched again)
            part = [k for k, s in got.items() if not (s[1] and full(k, s))]
            old.update({str(k): round(s[0] / s[1], 3) for k, s in got.items() if s[1] and full(k, s)})
            if part:
                missing.append(f"{q[0]} p{q[1]}: {len(part)} cells with partial pixel coverage, retried next run")
            save_cache(pc)   # per pentad: a step alarm keeps the progress
            time.sleep(2)
        except Exception as e:  # noqa: BLE001
            missing.append(str(e)[-120:])
    save_cache(pc)

    regions = {}
    for r in rows:
        k = cell[r["id"]]
        rec = {"id": r["id"], "iso": r["iso"], "crop": r["crop"], "area": r["area"], "lat": r["lat"], "lon": r["lon"],
               "label": "observed (satellite and gauge)", "to": end.isoformat(), "as_of": end.isoformat()}
        if k is None:
            rec["note"] = "the 2.5-degree cell holding this point has no CHIRPS land normal; no reading"
            regions[r["id"]] = rec
            continue
        i = idx[k]
        la, lo = cell_center(k)
        rec["cell"] = {"index": k, "center_lat": la, "center_lon": lo, "size_deg": F.STEP, "land_pixels": norm["npix"][i]}
        for n, key in ((6, "d30"), (18, "d90")):
            s = (moving.get(n) or {}).get(k)
            if not s or not full(k, s):
                rec[key] = None
                rec[f"{key}_error"] = moving_err.get(n) or ("cell not read" if not s else
                                                            f"partial pixel coverage ({s[1]} of {norm['npix'][i]} land pixels)")
                continue
            w = F._back(y, p, n)
            nd = sum((F.pentad_dates(*x)[1] - F.pentad_dates(*x)[0]).days + 1 for x in w)
            mm = s[0] / s[1]
            b = block(mm, window_normal(norm, i, w), nd, w)
            if n == 6:
                try:
                    fits, m = SPI.chirps_fits((F.LAT0, F.LON0, F.STEP, F.NLAT, F.NLON), "p6", p - 1)
                    if k in fits:
                        z = SPI.spi_chirps(mm, nd, fits[k], m["zero_mm"], m["n_years"])
                        b["spi"] = round(z, 2)
                        b["pct"] = round(100 * SPI._ND.cdf(z), 1)
                        hist_spi = pc.setdefault("spi_hist", {}).setdefault(str(k), {})
                        hist_spi[f"{y}_{p}"] = b["spi"]
                        b["spi_3p_earlier"] = _spi_earlier(pc, norm, k, y, p, m)
                except (OSError, ValueError, KeyError) as e:
                    print(f"[WARN] SPI not read: {e}")
                    b["spi_error"] = f"{type(e).__name__}: {str(e)[:150]}"
            rec[key] = b
        cal, s = seasons[r["id"]]
        rec["season"] = None
        if not cal:
            rec["season_note"] = "no crop calendar for this crop and country"
        elif not s or not s["in_season"]:
            rec["season_note"] = (f"not in season; next season starts {s['start'].isoformat()}" if s
                                  else "no season found in the calendar")
        elif s["start"] > end:
            rec["season_note"] = "season began after the newest CHIRPS pentad"
        else:
            w = _pentads(pentad_of(s["start"]), (y, p))
            vals = [(pc["pentads"].get(f"{a}_{b}") or {}).get(str(k)) for a, b in w]
            if any(v is None for v in vals):
                rec["season_note"] = f"{sum(v is None for v in vals)} of {len(w)} season pentads not read yet"
            else:
                nd = (end - F.pentad_dates(*w[0])[0]).days + 1
                rec["season"] = block(sum(vals), window_normal(norm, i, w), nd, w,
                                      season_start=s["start"].isoformat(), calendar_source=cal.get("source"),
                                      built_from="CHC single-pentad totals as posted (CHIRPS preliminary)")
        if s and s["in_season"] and s["start"] <= end:
            rec["stages"] = stage_history(pc, norm, i, k, s, (y, p))
        elif cal and (old := last_season(cal, today, EW)):      # the season just closed: its rain is still needed to say how it ended
            rec["last_season"] = [{q: st.get(q) for q in ("stage", "to", "driest")} for st in stage_history(pc, norm, i, k, old, (y, p))]
        rec["d30_anom_pct"] = (rec.get("d30") or {}).get("anom_pct")
        rec["d30_pct"] = (rec.get("d30") or {}).get("pct")
        rec["d90_anom_pct"] = (rec.get("d90") or {}).get("anom_pct")
        rec["season_anom_pct"] = (rec.get("season") or {}).get("anom_pct")
        rec["season_pct"] = None
        sea = rec.get("season") or {}
        rec["season_pct_of_normal"] = (round(100 * sea["mm"] / sea["normal_mm"]) if sea.get("normal_mm")
                                       and sea["normal_mm"] / sea["days"] >= ARID_MM_DAY else None)
        d30 = rec.get("d30") or {}
        rec["spi_30d"] = d30.get("spi")
        rec["data_date"] = end.isoformat()
        sc = I.spi_class(rec["spi_30d"])
        prev = d30.get("spi_3p_earlier")
        rec["spi_change_3p"] = round(rec["spi_30d"] - prev, 2) if sc and prev is not None else None
        rec["trend"] = I.spi_trend(rec["spi_change_3p"])
        rec["stage"] = I.stage_for(r["iso"], r["crop"], r["lat"], today, r["lon"], r["id"])
        if sc:
            rec.update(sc)
            rec["meaning"] = I.meaning_spi(r["area"], r["crop"], rec["stage"], sc, rec["season_pct_of_normal"])
        else:
            rec.update({"class": None, "class_label": "no reading", "colour": None,
                        "meaning": (f"No 30-day SPI for {r['area']}: the 1991-2020 CHIRPS fit has no parameters for this "
                                    "cell and window (usually a dry-season month with too few rainy years)"
                                    if not rec.get("d30_error") else f"No 30-day CHIRPS reading for {r['area']} this run")
                        + (f"; last 30 days {rec['d30']['mm']:g} mm against a {rec['d30']['normal_mm']:g} mm normal."
                           if (rec.get("d30") or {}).get("normal_mm") is not None else ".")})
        rec["source_url"] = F.EE_TIF.format(n=6, y=y, p=p)
        regions[r["id"]] = rec
    for kk, h in (pc.get("spi_hist") or {}).items():   # keep a year of 30-day SPI per cell
        for key in sorted(h, key=lambda t: tuple(map(int, t.split("_"))))[:-73]:
            del h[key]
    save_cache(pc)
    if missing:
        print(f"[WARN] {len(missing)} single pentads not read: {missing[:3]}")
    write_json(OUT, {
        "regions": regions,
        "newest_pentad": {"year": y, "pentad": p, "end": end.isoformat()},
        "final_through": fin,
        **({"pentads_missing": missing} if missing else {}),
        **({"moving_errors": {f"{n * 5}d": e for n, e in moving_err.items()}} if moving_err else {}),
        **({"cache_note": cache_note} if cache_note else {}),
        "label": "observed (satellite and gauge)",
        "as_of": end.isoformat(),
        "data_date": end.isoformat(),
        "classes": I.RULES["spi"],
        "schema": {
            "regions": "row id (scripts/_sat_regions.rows()) -> record",
            "record": "cell {index, center_lat, center_lon, size_deg, land_pixels}; d30 / d90 / season blocks "
                      "{from, to, days, pentads, mm, normal_mm, anom_pct (null under 0.5 mm a day normal)}, d30 also "
                      "spi and pct (percentile of 1991-2020); flat copies d30_anom_pct, d30_pct, d90_anom_pct, "
                      "season_anom_pct, season_pct (always null: no fit for season lengths); to/as_of = newest "
                      "pentad end; stages = this season's stages so far (stage_history), each with mm, normal_mm and the "
                      "wettest and driest 30 days in it",
        },
        "notes": [
            "CHIRPS v3.0: satellite infrared rain estimates blended with station reports, Climate Hazards Center, "
            "UC Santa Barbara.",
            "Each value is the mean over the 2.5-degree cell (about 275 km) holding the region's point, land pixels "
            "only: the cell the 1991-2020 CHIRPS normal is kept for.",
            f"Newest pentad ends {end.isoformat()}; CHIRPS final runs to {fin or 'an earlier date'}, later pentads "
            "are preliminary (fewer stations, revised about three weeks after the month).",
            "Season to date runs from the first pentad of the crop's planting month and sums CHC's single-pentad "
            "totals as first posted (preliminary).",
            "The 30-day percentile comes from the cell's own 1991-2020 gamma fit of the same six pentads; the 90-day "
            "and season totals have no fitted percentile, only the change from the 1991-2020 mean.",
        ],
    }, source=f"CHIRPS v3.0 via CHC Early Estimates ({F.EE}/), normal: CHIRPS v3.0 final pentads 1991-2020",
        notes="Observed rain (satellite and gauge) against the 1991-2020 normal of the same product",
        status="partial" if moving_err else "ok")   # some regions have no 30- or 90-day reading: never call that healthy


def _spi_earlier(pc: dict, norm: dict, k: int, y: int, p: int, m: dict):
    """30-day SPI of the six pentads ending three pentads before (y, p) for cell k: the stored value when an earlier
    run computed it, else rebuilt from cached single-pentad totals; None when neither is there."""
    w = F._back(y, p, 9)
    y0, p0 = w[5]
    hit = ((pc.get("spi_hist") or {}).get(str(k)) or {}).get(f"{y0}_{p0}")
    if hit is not None:
        return hit
    vals = [(pc["pentads"].get(f"{a}_{b}") or {}).get(str(k)) for a, b in w[:6]]
    if any(v is None for v in vals):
        return None
    fits, _ = SPI.chirps_fits((F.LAT0, F.LON0, F.STEP, F.NLAT, F.NLON), "p6", p0 - 1)
    if k not in fits:
        return None
    nd = sum((F.pentad_dates(*x)[1] - F.pentad_dates(*x)[0]).days + 1 for x in w[:6])
    return round(SPI.spi_chirps(sum(vals), nd, fits[k], m["zero_mm"], m["n_years"]), 2)


def last_season(cal: dict, today: date, EW) -> dict | None:
    """The season that ended last, up to nine months ago; None for year-round crops."""
    return next((s for n in range(1, 10) if (s := EW.season_for(cal, today - timedelta(days=30 * n))) and s["in_season"] and s["end"] < today), None)


def stage_history(pc: dict, norm: dict, i: int, k: int, season: dict, newest: tuple[int, int]) -> list[dict]:
    """What the rain did in every stage of this season so far: total against normal, and the wettest and driest 30 days
    that ended in the stage (SPI of six pentads against the cell's own 1991-2020 fit of those same pentads). This is how
    a drowned planting stays visible after the rain has stopped. A stage with an unread pentad says how many are missing."""
    out = []
    for st in season["stages"]:
        a, b = pentad_of(st["from"]), min(pentad_of(st["to"]), newest)
        if a > newest:
            break
        w = _pentads(a, b)
        get = lambda q: (pc["pentads"].get(f"{q[0]}_{q[1]}") or {}).get(str(k))  # noqa: E731
        vals = [get(q) for q in w]
        rec = {"stage": st["stage"], "from": st["from"].isoformat(), "to": F.pentad_dates(*b)[1].isoformat(), "ended": st["to"] <= F.pentad_dates(*newest)[1]}
        out.append(rec)
        rec["normal_mm"] = round(window_normal(norm, i, w))
        if any(v is None for v in vals):
            rec["missing_pentads"] = sum(v is None for v in vals)      # no total, but the 30-day windows that were read still count
        else:
            rec["mm"] = round(sum(vals))
        spis = []
        for q in w:
            six = F._back(*q, 6)
            v6 = [get(x) for x in six]
            if six[0] < a and len(w) >= 6 or any(v is None for v in v6):
                continue        # only 30 days that lie in the stage; a stage shorter than that takes the 30 days up to its end
            fits, m = SPI.chirps_fits((F.LAT0, F.LON0, F.STEP, F.NLAT, F.NLON), "p6", q[1] - 1)
            if k in fits:
                nd = sum((F.pentad_dates(*x)[1] - F.pentad_dates(*x)[0]).days + 1 for x in six)
                spis.append((round(SPI.spi_chirps(sum(v6), nd, fits[k], m["zero_mm"], m["n_years"]), 2), round(sum(v6)),
                             round(window_normal(norm, i, six)), F.pentad_dates(*q)[1].isoformat()))
        for key, pick in (("wettest", max), ("driest", min)):
            if spis:
                z, mm, nm, d = pick(spis)
                rec[key] = {"spi": z, "mm": mm, "normal_mm": nm, "to": d}
    return out


def _pentads(a: tuple[int, int], b: tuple[int, int]) -> list[tuple[int, int]]:
    out, (y, p) = [], a
    while (y, p) <= b:
        out.append((y, p))
        y, p = (y, p + 1) if p < 72 else (y + 1, 1)
    return out


if __name__ == "__main__":
    main()
