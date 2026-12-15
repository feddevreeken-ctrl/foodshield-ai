"""
refresh_crop_stress.py - heat-day and dry-spell outlook for in-season crops at El Nino-exposed growing areas.

What sourcing-risk tools (Nala, Finches) put first is "is the weather about to hurt the crop at its sensitive stage".
This collector answers that for a short list of growing areas, honestly labelled as a MODELLED forecast:

  * Forecast: ECMWF extended-range ensemble (EC46), 51 members, 46 days, daily Tmax and precipitation, through
    Open-Meteo's seasonal API (https://open-meteo.com/en/docs/seasonal-forecast-api; no key; free tier is
    non-commercial, attribution "Weather data by Open-Meteo.com", ECMWF data CC-BY-4.0).
  * History: ERA5 1991-2020 at the same point, same calendar days, through Open-Meteo's archive API. Cached in
    data/ref/crop_stress_clim.json.gz so the cron does not re-download 30 years every six hours.
  * Season: only forecast days between the first planting month and the first harvest month of the USDA/FAO-GIEWS
    calendar in data/crop_calendars.json count ("in season"). The calendar gives months, not growth stages, so the
    page says "in season", never "flowering".
  * Heat thresholds (daily Tmax), all from Hatfield & Prueger 2015, Weather and Climate Extremes 10:4-10,
    doi:10.1016/j.wace.2015.08.001: maize pollen viability decreases above 35 C; soybean seed set falls from 30 to
    35 C with complete sterility above 35 C; rice and sorghum pollen viability and fertility are first reduced above
    33 C. That paper gives no wheat value, so wheat gets the dry-spell measure only.
  * Dry spell: each member's in-season rain total against the 1991-2020 totals for the same days; the share of
    members below the 1991-2020 20th percentile (20% by construction in a normal year).

Raw model output: EC46 is not calibrated against its own hindcasts here, and a single grid point is not a regional
average. Both are stated in _meta and on the page.

Output: data/crop_stress.json
"""
from __future__ import annotations

import gzip
import json
import os
import time
from datetime import date, timedelta

import numpy as np

from _common import DATA_DIR, http_get, keep_last_good, write_json

FORECAST_URL = "https://seasonal-api.open-meteo.com/v1/seasonal"
ARCHIVE_URL = "https://archive-api.open-meteo.com/v1/archive"
CLIM_PATH = DATA_DIR / "ref" / "crop_stress_clim.json.gz"
CLIM_YEARS = (1991, 2020)
OUT = "crop_stress.json"

# Daily Tmax at or above which the crop's sensitive stage is harmed (Hatfield & Prueger 2015; see the docstring).
HEAT_C = {"corn": 35.0, "soybeans": 35.0, "rice": 33.0, "sorghum": 33.0}

# One point inside each main growing area (a grid point, not an area average). Areas are those FEWS NET, CPC or the
# crop fit name for this El Nino; coordinates sit inside the area named.
POINTS = [
    ("ZAF", "corn", "Free State and North West maize belt", -27.3, 26.6),
    ("ZAF", "sorghum", "Free State and North West", -27.3, 26.6),
    ("ZWE", "corn", "Mashonaland West", -17.4, 30.2),
    ("ZWE", "sorghum", "Masvingo", -20.1, 30.8),
    ("ZMB", "corn", "Central Province", -14.5, 28.5),
    ("MWI", "corn", "Southern Region", -15.6, 35.0),
    ("MOZ", "corn", "Manica and Sofala", -19.2, 33.5),
    ("BRA", "soybeans", "Mato Grosso", -12.5, -55.7),
    ("BRA", "soybeans", "Rio Grande do Sul", -28.3, -53.5),
    ("BRA", "rice", "Rio Grande do Sul", -30.0, -54.0),
    ("ARG", "corn", "northern Buenos Aires and southern Santa Fe", -33.9, -60.6),
    ("ARG", "soybeans", "southern Cordoba and Santa Fe", -33.0, -62.5),
    ("AUS", "sorghum", "Darling Downs, Queensland", -27.6, 151.5),
    ("IDN", "rice", "East Java", -7.5, 111.5),
    ("VNM", "rice", "Mekong Delta", 10.0, 105.6),
    ("MAR", "wheat", "Chaouia", 33.0, -7.6),
    ("IND", "wheat", "Punjab", 30.4, 75.8),
]


def in_season(cal: dict, d: date) -> bool:
    """Between the first planting month and the first harvest month (both inclusive), wrapping the year end."""
    plant, harvest = cal.get("plant") or [], cal.get("harvest") or []
    if not plant or not harvest:
        return False
    a, b, m = plant[0], harvest[0], d.month
    return a <= m <= b if a <= b else (m >= a or m <= b)


def fetch_forecast() -> tuple[list[str], list[dict]]:
    lat = ",".join(str(p[3]) for p in POINTS)
    lon = ",".join(str(p[4]) for p in POINTS)
    r = http_get(FORECAST_URL, params={"latitude": lat, "longitude": lon, "models": "ecmwf_ec46", "forecast_days": 46,
                                       "daily": "temperature_2m_max,precipitation_sum"}, timeout=90)
    body = r.json()
    body = body if isinstance(body, list) else [body]
    if len(body) != len(POINTS):
        raise RuntimeError(f"forecast returned {len(body)} points for {len(POINTS)} requested")
    out = []
    for b in body:
        dl = b.get("daily") or {}
        t = [dl[k] for k in sorted(dl) if k.startswith("temperature_2m_max")]
        p = [dl[k] for k in sorted(dl) if k.startswith("precipitation_sum")]
        if len(t) < 30 or len(p) < 30 or not dl.get("time"):
            raise RuntimeError(f"forecast point has {len(t)} Tmax and {len(p)} rain members; feed shape changed")
        tt = np.array(t, dtype=float)
        rr = np.array(p, dtype=float)
        if np.isnan(tt).mean() > 0.2 or np.isnan(rr).mean() > 0.2:
            raise RuntimeError("forecast Tmax or rain more than 20% missing")
        out.append({"time": dl["time"], "tmax": tt, "rain": rr})
    return out[0]["time"], out


def load_clim(max_new: int | None = None) -> dict:
    """'lat,lon' -> {'time', 'tmax', 'rain'} for 1991-2020, downloaded once per new point and cached.
    max_new caps new downloads per run (about 200 s each with the rate-limit pauses) so a cron step stays inside its
    timeout; points still missing come back as status 'no_history' and are fetched on later runs."""
    clim = {}
    if CLIM_PATH.exists():
        try:
            with gzip.open(CLIM_PATH, "rt", encoding="utf-8") as fh:
                clim = json.load(fh)
        except (OSError, ValueError) as e:   # a write cut short by the step alarm: refetch rather than fail every run
            print(f"[WARN] crop_stress history cache unreadable ({e}); downloading again")
            clim = {}
    missing = sorted({f"{p[3]},{p[4]}" for p in POINTS} - set(clim))
    if max_new is not None:
        missing = missing[:max_new]
    for n, key in enumerate(missing):
        if n:
            time.sleep(70)   # a 30-year pull is heavy against Open-Meteo's per-minute allowance; one-time cost per point
        la, lo = key.split(",")
        dl = {"time": [], "temperature_2m_max": [], "precipitation_sum": []}
        for k, y0 in enumerate(range(CLIM_YEARS[0], CLIM_YEARS[1] + 1, 10)):   # 10-year chunks stay under the per-minute weight
            if k:
                time.sleep(65)
            r = http_get(ARCHIVE_URL, params={"latitude": la, "longitude": lo, "start_date": f"{y0}-01-01",
                                              "end_date": f"{min(y0 + 9, CLIM_YEARS[1])}-12-31",
                                              "daily": "temperature_2m_max,precipitation_sum"}, timeout=120, backoff=30)
            part = r.json().get("daily") or {}
            if not (len(part.get("time") or []) == len(part.get("temperature_2m_max") or []) == len(part.get("precipitation_sum") or [])):
                raise RuntimeError(f"ERA5 chunk {y0} for {key} has misaligned arrays")
            for f in dl:
                dl[f] += part.get(f) or []
        if len(dl["time"]) < 10900:   # 1991-2020 is 10958 days
            raise RuntimeError(f"ERA5 archive returned {len(dl['time'])} days for {key}")
        clim[key] = {"time": dl["time"], "tmax": dl["temperature_2m_max"], "rain": dl["precipitation_sum"]}
        CLIM_PATH.parent.mkdir(parents=True, exist_ok=True)   # saved per point, so a rate-limited run keeps its progress
        tmp = CLIM_PATH.with_suffix(".tmp")
        with gzip.open(tmp, "wt", encoding="utf-8") as fh:
            json.dump(clim, fh, separators=(",", ":"))
        os.replace(tmp, CLIM_PATH)
    return clim


def clim_years(c: dict, days: list[date]) -> tuple[np.ndarray, np.ndarray]:
    """Per year 1991-2020: rain total and Tmax series over the same calendar days (29 Feb skipped). A window that
    runs past 31 Dec continues into the following year of the record."""
    idx = {t: i for i, t in enumerate(c["time"])}
    md = [(d.month, d.day) for d in days if not (d.month == 2 and d.day == 29)]
    start = md[0]
    rain, tmax = [], []
    for y in range(CLIM_YEARS[0], CLIM_YEARS[1] + 1):
        rows = []
        for m, d in md:
            i = idx.get(f"{y + (1 if (m, d) < start else 0):04d}-{m:02d}-{d:02d}")
            if i is None:
                rows = []
                break
            rows.append(i)
        if not rows:
            continue
        tv = [c["tmax"][i] for i in rows]
        rv = [c["rain"][i] for i in rows]
        if any(v is None for v in tv + rv):
            continue
        tmax.append(tv)
        rain.append(sum(rv))
    return np.array(rain, dtype=float), np.array(tmax, dtype=float)


def season_start(cal: dict, today: date) -> date | None:
    """First day of the current season's first planting month, if the crop is in season today."""
    plant = cal.get("plant") or []
    if not plant or not in_season(cal, today):
        return None
    y = today.year if plant[0] <= today.month else today.year - 1
    return date(y, plant[0], 1)


def _observed_from(dl: dict, start: date, where: str) -> dict | None:
    """Season-to-date series from `start` out of an ERA5 daily block (which may begin earlier). None when too short."""
    t, tx, pr = dl.get("time") or [], dl.get("temperature_2m_max") or [], dl.get("precipitation_sum") or []
    if not (len(t) == len(tx) == len(pr)):
        raise RuntimeError(f"ERA5 season-to-date arrays misaligned at {where}")
    i0 = next((i for i, x in enumerate(t) if x >= start.isoformat()), len(t))
    t, tx, pr = t[i0:], tx[i0:], pr[i0:]
    while t and (tx[-1] is None or pr[-1] is None):   # trailing days not yet in ERA5
        t, tx, pr = t[:-1], tx[:-1], pr[:-1]
    if len(t) < 14 or any(v is None for v in tx + pr):
        return None
    return {"time": t, "tmax": tx, "rain": pr}


def fetch_observed(lat: float, lon: float, start: date, end: date) -> dict | None:
    """ERA5 daily Tmax and rain from season start to `end` (ERA5 runs about five days behind). None when too short."""
    if (end - start).days < 14:
        return None
    r = http_get(ARCHIVE_URL, params={"latitude": lat, "longitude": lon, "start_date": start.isoformat(),
                                      "end_date": end.isoformat(), "daily": "temperature_2m_max,precipitation_sum"},
                 timeout=60, backoff=30)
    return _observed_from(r.json().get("daily") or {}, start, f"{lat},{lon}")


OBS_CHUNK = 10        # points per batched ERA5 request (Open-Meteo takes comma-separated latitude/longitude lists)


def fetch_observed_batch(wants: list[tuple[float, float, date]], end: date, deadline: float) -> dict:
    """{(lat, lon, start): series dict, None (too short) or an Exception} for every wanted point, from batched ERA5
    requests: one per OBS_CHUNK distinct points, each from the earliest start among them, sliced per point after.
    2026-12-15: replaces one request per point (17 requests with 2 s pauses; under Open-Meteo 429s each retried
    point cost 30 s or more, and the 15 Dec run hit the step's 420 s cap). Past `deadline` (time.monotonic())
    the points not yet fetched get a TimeoutError instead of a request."""
    out: dict = {}
    pts = sorted({(la, lo) for la, lo, _ in wants})
    first = {}
    for la, lo, st in wants:
        first[(la, lo)] = min(st, first.get((la, lo), st))
    waited_429 = False
    for k in range(0, len(pts), OBS_CHUNK):
        chunk = pts[k:k + OBS_CHUNK]
        mine = [w for w in wants if (w[0], w[1]) in chunk]
        start = min(first[p] for p in chunk)
        left = deadline - time.monotonic()
        try:
            if left < 20:
                raise TimeoutError("season-to-date time budget spent; next run")
            if (end - start).days < 14:
                for w in mine:
                    out[w] = None
                continue
            while True:
                try:
                    r = http_get(ARCHIVE_URL, params={"latitude": ",".join(str(p[0]) for p in chunk),
                                                      "longitude": ",".join(str(p[1]) for p in chunk),
                                                      "start_date": start.isoformat(), "end_date": end.isoformat(),
                                                      "daily": "temperature_2m_max,precipitation_sum"},
                                 timeout=min(90, max(10, left - 5)), retries=2, backoff=20)
                    break
                except RuntimeError as e:
                    left = deadline - time.monotonic()
                    if "429 Client Error" in str(e) and not waited_429 and left > 60 + 30:
                        waited_429 = True   # quota hit: one explicit 60 s wait, then the same chunk again
                        print("[WARN] crop_stress: Open-Meteo 429, waiting 60 s once")
                        time.sleep(60)
                        left = deadline - time.monotonic()
                        continue
                    raise
            body = r.json()
            body = body if isinstance(body, list) else [body]
            if len(body) != len(chunk):
                raise RuntimeError(f"ERA5 returned {len(body)} points for {len(chunk)} requested")
            blocks = {p: (b.get("daily") or {}) for p, b in zip(chunk, body)}
            for w in mine:
                try:
                    out[w] = None if (end - w[2]).days < 14 else _observed_from(blocks[(w[0], w[1])], w[2],
                                                                                 f"{w[0]},{w[1]}")
                except Exception as e:  # noqa: BLE001
                    out[w] = e
        except Exception as e:  # noqa: BLE001 - recorded per point; the forecast still stands
            for w in mine:
                out[w] = e
        if k + OBS_CHUNK < len(pts):
            time.sleep(2)
    return out


def observed_result(crop: str, obs: dict, c: dict) -> dict | None:
    """Season so far against the same calendar days of 1991-2020: rain total and hot days, with their rank."""
    days = [date.fromisoformat(t) for t in obs["time"]]
    crain, ctmax = clim_years(c, days)
    if len(crain) < 25:
        return None
    keep = [i for i, d in enumerate(days) if not (d.month == 2 and d.day == 29)]
    rain = float(sum(obs["rain"][i] for i in keep))
    out = {"from": obs["time"][0], "to": obs["time"][-1], "days": len(keep), "rain_mm": round(rain, 1),
           "history_rain_mm": {"p20": round(float(np.percentile(crain, 20)), 1), "p50": round(float(np.median(crain)), 1),
                               "p80": round(float(np.percentile(crain, 80)), 1), "years": int(len(crain))},
           "share_years_drier": round(float(np.mean(crain < rain)), 3)}
    thr = HEAT_C.get(crop)
    if thr is not None:
        hd = int(sum(obs["tmax"][i] >= thr for i in keep))
        ch = (ctmax >= thr).sum(axis=1)
        out["heat"] = {"threshold_c": thr, "days": hd, "history_mean": round(float(ch.mean()), 1),
                       "share_years_hotter": round(float(np.mean(ch > hd)), 3)}
    return out


def point_result(pt, cal, times, fc, c) -> dict:
    iso, crop, area, lat, lon = pt
    days = [date.fromisoformat(t) for t in times]
    rain_ok = ~np.isnan(fc["rain"]).all(axis=0) & (np.isnan(fc["rain"]).mean(axis=0) < 0.5)   # days with rain for most runs
    sel = [i for i, d in enumerate(days) if in_season(cal, d) and rain_ok[i]]
    base = {"iso": iso, "crop": crop, "area": area, "lat": lat, "lon": lon,
            "calendar": {"plant": cal.get("plant"), "harvest": cal.get("harvest"), "source": cal.get("source")}}
    if len(sel) < 7:
        return dict(base, status="out_of_season", window=None, note="Fewer than seven forecast days fall in the crop's season.")
    wdays = [days[i] for i in sel]
    t = fc["tmax"][:, sel]
    r = fc["rain"][:, sel]
    keep = ~np.isnan(r).any(axis=1)        # a member with a missing rain day is dropped, not read as 0 mm
    t, r = t[keep], r[keep]
    if t.shape[0] < 30:
        return dict(base, status="no_forecast", window=None, note="Fewer than 30 forecast members with complete rain.")
    crain, ctmax = clim_years(c, wdays)
    if len(crain) < 25:
        return dict(base, status="no_history", window=None, note="Fewer than 25 years of ERA5 history for these days.")
    rain_tot = r.sum(axis=1)
    p20 = float(np.percentile(crain, 20))
    out = dict(base, status="ok", window={"from": wdays[0].isoformat(), "to": wdays[-1].isoformat(), "days": len(sel)},
               members=int(t.shape[0]))
    out["dry"] = {
        "forecast_rain_mm": {"p10": round(float(np.percentile(rain_tot, 10)), 1), "p50": round(float(np.median(rain_tot)), 1),
                             "p90": round(float(np.percentile(rain_tot, 90)), 1)},
        "history_rain_mm": {"p20": round(p20, 1), "p50": round(float(np.median(crain)), 1), "years": int(len(crain))},
        "share_members_below_history_p20": round(float(np.mean(rain_tot < p20)), 3),
        "normal_share": 0.2,
    }
    p80 = float(np.percentile(crain, 80))   # waterlogging / excess rain: the wettest fifth of 1991-2020
    out["wet"] = {"history_rain_mm_p80": round(p80, 1),
                  "share_members_above_history_p80": round(float(np.mean(rain_tot > p80)), 3), "normal_share": 0.2}
    # Raw EC46 and ERA5 grid points can sit on different temperature climates (coast, terrain, the reanalysis's own
    # cool bias in the tropics). Over 45 days El Nino moves mean Tmax by about a degree, so a gap beyond 2 degrees is
    # read as model-versus-history bias and the heat count is not used.
    tbias = float(np.nanmean(t) - np.nanmean(ctmax))
    thr = HEAT_C.get(crop)
    if thr is not None and abs(tbias) > 2.0:
        out["heat_withheld"] = {"model_minus_history_c": round(tbias, 1), "threshold_c": thr}
        thr = None
    if thr is not None:
        hd = np.nansum(t >= thr, axis=1)
        ch = (ctmax >= thr).sum(axis=1)
        c90 = float(np.percentile(ch, 90))
        # 2026-12-14 audit: where the hottest tenth of 1991-2020 had zero days at or above the threshold
        # (p90 = 0), "more days than p90" means any single day, so one hot day in one run counted as extra
        # heat (Malawi maize 31%). The comparison is undefined there: record it as degenerate and do not
        # publish a share. Days count at or above (>=) the threshold, as everywhere in this file; a run
        # counts as "above" when it has MORE days than p90 (>), which is what makes 10% the normal share.
        if c90 < 1:
            out["heat_status"] = "degenerate"
            out["heat_degenerate"] = {
                "threshold_c": thr, "history_days": {"mean": round(float(ch.mean()), 1), "p90": c90, "years": int(len(ch))},
                "forecast_days": {"p50": float(np.median(hd)), "p90": int(np.percentile(hd, 90))},
                "note": "1991-2020 p90 is below 1 day at or above the threshold; extra-heat share not computed.",
            }
            return out
        out["heat_status"] = "ok"
        out["heat"] = {
            "threshold_c": thr,
            "forecast_days": {"p10": int(np.percentile(hd, 10)), "p50": float(np.median(hd)), "p90": int(np.percentile(hd, 90))},
            "history_days": {"mean": round(float(ch.mean()), 1), "p90": c90, "years": int(len(ch))},
            "share_members_above_history_p90": round(float(np.mean(hd > c90)), 3),
            "model_minus_history_c": round(tbias, 1),
        }
    return out


# 2026-12-15: a monotonic budget inside run_all's 420 s cap. The season-to-date ERA5 requests stop at
# OBS_DEADLINE_S from the start of main(), so the file is always written (points past it carry observed_error)
# instead of the step being killed and the whole forecast kept stale.
OBS_DEADLINE_S = 300


def main(max_new: int | None = 1) -> int:
    t0 = time.monotonic()
    try:
        times, fc = fetch_forecast()
        clim = load_clim(max_new)
    except Exception as e:  # noqa: BLE001 - any upstream failure keeps the last good file and says why
        keep_last_good(OUT, f"Open-Meteo request failed: {type(e).__name__}: {str(e)[:160]}")
    cals = json.loads((DATA_DIR / "crop_calendars.json").read_text())["data"]
    today = date.today()
    wants = []
    for pt in POINTS:
        cal = (cals.get(pt[0]) or {}).get(pt[1])
        st = season_start(cal, today) if cal and clim.get(f"{pt[3]},{pt[4]}") is not None else None
        if st is not None:
            wants.append((pt[3], pt[4], st))
    observed = fetch_observed_batch(wants, today - timedelta(days=5), t0 + OBS_DEADLINE_S) if wants else {}
    points = []
    for pt, f in zip(POINTS, fc):
        cal = (cals.get(pt[0]) or {}).get(pt[1])
        if not cal:
            points.append({"iso": pt[0], "crop": pt[1], "area": pt[2], "status": "no_calendar"})
            continue
        c = clim.get(f"{pt[3]},{pt[4]}")
        if c is None:
            points.append({"iso": pt[0], "crop": pt[1], "area": pt[2], "lat": pt[3], "lon": pt[4], "status": "no_history",
                           "note": "ERA5 history for this point is still being downloaded (a few points per run)."})
            continue
        res = point_result(pt, cal, times, f, c)
        start = season_start(cal, today)
        if start is not None:
            try:
                obs = observed.get((pt[3], pt[4], start))
                if isinstance(obs, Exception):
                    raise obs
                so = observed_result(pt[1], obs, c) if obs else None
                if so:
                    res["observed"] = so
            except Exception as e:  # noqa: BLE001 - the forecast still stands; the gap is recorded on the point
                res["observed_error"] = f"{type(e).__name__}: {str(e)[:120]}"
                print(f"  [WARN] season-to-date ERA5 for {pt[0]} {pt[1]}: {res['observed_error']}")
        points.append(res)
    ok = [p for p in points if p.get("status") == "ok"]
    tally: dict[str, int] = {}
    for p in points:
        tally[p["status"]] = tally.get(p["status"], 0) + 1
        if p["status"] not in ("ok", "out_of_season"):
            print(f"  [WARN] {p['iso']} {p['crop']} {p['area']}: {p['status']}")
    if tally.get("no_calendar", 0) > 2:
        keep_last_good(OUT, f"{tally['no_calendar']} points lost their crop calendar; calendar keys may have changed")
    if not ok and set(tally) != {"out_of_season"}:
        keep_last_good(OUT, f"no point produced a forecast ({tally})")
    write_json(OUT, {"issued": times[0], "horizon_to": times[-1], "points": points, "status_counts": tally}, status="ok",
               source=("ECMWF EC46 extended-range ensemble via Open-Meteo seasonal API (51 members, 46 days); ERA5 "
                       "1991-2020 via Open-Meteo archive API; crop calendars data/crop_calendars.json; heat thresholds "
                       "Hatfield & Prueger 2015, Weather and Climate Extremes 10:4-10"),
               notes=("MODELLED. Raw ensemble, not calibrated against EC46 hindcasts; one grid point per growing area, "
                      "not an area average. 'In season' = between first planting and first harvest month; the "
                      "calendar has no growth stages. Weather data by Open-Meteo.com (CC-BY-4.0)."))
    print(f"[OK] crop_stress: {len(ok)} of {len(points)} points in season, forecast {times[0]} to {times[-1]}")
    for p in ok:
        h = p.get("heat") or {}
        print(f"  {p['iso']} {p['crop']:<9} {p['window']['days']:>2}d  dry {p['dry']['share_members_below_history_p20']:.0%}"
              + (f"  heat>={h['threshold_c']:.0f}C p50 {h['forecast_days']['p50']} vs hist mean {h['history_days']['mean']}"
                 f" (>p90 {h['share_members_above_history_p90']:.0%})" if h else ""))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(max_new=None))   # by hand: fetch all missing history in one go
