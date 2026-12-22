"""
build_early_warning_skill.py - hand-run back-test for the early-warning table. Writes data/ref/early_warning_skill.json,
which scripts/build_early_warning.py reads on every cron run.

Question tested: in past seasons, when the weather at the row's grid point was in the driest fifth (or hottest fifth)
of the record during the crop's mid-season (flowering and grain fill), did the country's yield come in below trend?

  Weather: NASA POWER daily PRECTOTCORR and T2M_MAX at the row's point, 1981-2024 (one request per point).
  Window: the mid-season, flowering and grain-fill months of refresh_ew_weather.season_for() for the season whose
          harvest falls in year Y.
  Yield: FAOSTAT QCL national yield, year = harvest year, detrended exactly as build_enso_model.py does
         (log yield minus a 9-year centred moving average). Below trend = anomaly < 0.
  Flag: the driest fifth of years in the window (rain total), or the fifth with most days at or above the crop's heat
        limit (only when that fifth has at least one such day).

This tests the indicator with perfect knowledge of the weather, not the 46-day forecast's skill, and compares one grid
point with a national yield. Needs build_enso_model's FAOSTAT cache (34 MB). Run by hand:
    python scripts/build_early_warning_skill.py
"""
from __future__ import annotations

import gzip
import json
import time
import math
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import numpy as np

import build_enso_model as bem
from refresh_ew_weather import EW_POINTS, HEAT_C, POWER_URL, calendar_for, season_for
from _common import DATA_DIR, http_get

OUT = DATA_DIR / "ref" / "early_warning_skill.json"
CACHE = Path("/tmp/foodshield-ew-skill-power.json.gz")
YEARS = (1982, 2020)   # POWER after 2020 (GEOS-IT) drifts at some points; see refresh_ew_weather.py
CRIT = {"mid-season", "flowering", "grain fill"}


def power_long(points) -> dict:
    c = {}
    if CACHE.exists():
        c = json.load(gzip.open(CACHE, "rt"))
    for p in points:
        k = f"{p[4]},{p[5]}"
        if k in c:
            continue
        r = http_get(POWER_URL, params={"parameters": "PRECTOTCORR,T2M_MAX", "community": "AG", "latitude": p[4],
                                        "longitude": p[5], "start": "19810101", "end": "20241231", "format": "JSON"}, timeout=180)
        par = r.json()["properties"]["parameter"]
        c[k] = {d: (par["PRECTOTCORR"][d], par["T2M_MAX"][d]) for d in par["PRECTOTCORR"]}
        json.dump(c, gzip.open(CACHE, "wt"))
        time.sleep(1)
    return c


def window_days(cal, y: int) -> list[date]:
    s = season_for(cal, date(y, cal["harvest"][-1], 1))
    if not s:
        return []
    out = []
    for st in s["stages"]:
        if st["stage"] in CRIT:
            d = st["from"]
            while d <= st["to"]:
                out.append(d)
                d += timedelta(days=1)
    return out


def main() -> int:
    cals = json.loads((DATA_DIR / "crop_calendars.json").read_text())["data"]
    panel = bem.load_faostat()
    wx = power_long(EW_POINTS)
    rows = {}
    for pid, iso, crop, area, lat, lon in EW_POINTS:
        cal = calendar_for(cals, iso, crop, lat, lon, pid)
        series = (panel.get(iso) or {}).get(crop) or {}
        if not cal or cal.get("perennial") or not series:
            rows[pid] = {"status": "not back-tested",
                         "why": "no FAOSTAT yield series for this crop" if not series else "no season window (perennial or no calendar)"}
            continue
        yrs = sorted(y for y in series if "yield" in series[y])
        ay, aa = bem.detrend(yrs, [series[y]["yield"] for y in yrs])
        anom = dict(zip(ay, aa))
        w = wx[f"{lat},{lon}"]
        rec = []
        for y in range(YEARS[0], YEARS[1] + 1):
            days = window_days(cal, y)
            if not days or y not in anom:
                continue
            vals = [w.get(d.strftime("%Y%m%d")) for d in days]
            if any(v is None or v[0] <= -999 or v[1] <= -999 for v in vals):
                continue
            thr = HEAT_C.get(crop)
            rec.append((y, sum(v[0] for v in vals), sum(v[1] >= thr for v in vals) if thr else None, anom[y]))
        if len(rec) < 20:
            rows[pid] = {"status": "not back-tested", "why": f"only {len(rec)} seasons with both weather and yield"}
            continue
        below = [a < 0 for *_, a in rec]
        base = float(np.mean(below))
        rain = np.array([r[1] for r in rec])
        q20 = np.percentile(rain, 20)
        dry = [r for r in rec if r[1] <= q20]
        out = {"status": "ok", "years": f"{rec[0][0]}-{rec[-1][0]}", "n_seasons": len(rec), "base_rate_below_trend": round(base, 2),
               "dry": {"flagged": len(dry), "below_trend": sum(r[3] < 0 for r in dry),
                       "mean_yield_anomaly_pct": round(float(np.mean([np.expm1(r[3]) for r in dry])) * 100, 1),
                       "years": [r[0] for r in dry]}}
        if HEAT_C.get(crop):
            hd = np.array([r[2] for r in rec])
            q80 = np.percentile(hd, 80)
            hot = [r for r in rec if r[2] >= q80 and r[2] >= 1]
            if hot and len(hot) <= len(rec) // 3:
                out["heat"] = {"flagged": len(hot), "below_trend": sum(r[3] < 0 for r in hot),
                               "mean_yield_anomaly_pct": round(float(np.mean([np.expm1(r[3]) for r in hot])) * 100, 1),
                               "years": [r[0] for r in hot]}
        d = out["dry"]
        n, k = d["flagged"], d["below_trend"]
        d["p_chance"] = round(sum(math.comb(n, j) * base ** j * (1 - base) ** (n - j) for j in range(k, n + 1)), 3)
        out["text"] = (f"In the {n} driest mid-season windows at this point ({out['years']}), national yield came in "
                       f"below trend {k} times, against {round(base * 100)}% of all {len(rec)} seasons (mean "
                       f"{d['mean_yield_anomaly_pct']:+.1f}% vs trend; {k} or more by chance: " + (f"p = {d['p_chance']:.2f}" if d['p_chance'] >= 0.005 else "p < 0.01") + "). Driest fifth of mid-season rain, weather known; not a test of the forecast.")
        rows[pid] = out
    OUT.write_text(json.dumps({
        "_meta": {"generated_at": datetime.now(timezone.utc).isoformat(), "reference": True,
                  "source": "NASA POWER daily point (PRECTOTCORR, T2M_MAX) 1981-2024; FAOSTAT QCL yields, detrended as build_enso_model.py",
                  "notes": __doc__.split("Run by hand")[0].strip(), "review_days": 365,
                  "reviewed_at": date.today().isoformat(), "next_review_due": (date.today() + timedelta(days=365)).isoformat()},
        "rows": rows}, indent=1))
    ok = [k for k, v in rows.items() if v["status"] == "ok"]
    print(f"[OK] skill: {len(ok)} of {len(rows)} rows back-tested")
    for k in ok:
        print(" ", k, rows[k]["text"])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
