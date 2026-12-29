#!/usr/bin/env python3
"""
refresh_shipping_gauges.py — the measured water behind the El Nino shipping lanes.

Every lane on the Shipping lens used to carry a hand-typed "Now" reading scraped
out of curated prose. This collects the gauges themselves, each from the agency
that owns it, with no key:

  Panama   Gatún Lake level, daily since 1965, and the Canal's 60-day projection
           with its estimated maximum drafts (Panama Canal Authority CSVs)
  Mississippi  St. Louis stage, observed and the NWS forecast (NOAA NWPS, EADM7)
               plus the weekly St. Louis barge rate and the ocean-going grain
               ships loaded at the US Gulf each week (USDA AgTransport, Socrata)
  Rhine    Kaub gauge, 30 days of readings and the station's own reference
           levels (German waterways agency, PEGELONLINE)
  Paraná   Rosario daily height (Argentina INA, series 34)
  Amazon   Manaus / Rio Negro level (Brazil ANA telemetry, station 14990000)

Each gauge is independent: one that fails is recorded under `unavailable` and
the others still publish. Nothing is back-filled from a previous run.

What the Gatún record adds is a climatology: for today's day of year, the
1966-2025 median and 10th/90th percentiles, and the same calendar path in the
El Nino years 1997-98, 2015-16 and 2023-24, so this year's lake can be read
against both normal and the events that forced slot and draft cuts.

The dry-season outlook (gatun.outlook) is this site's model, not the Canal's:
for every year since 1965, the lake on today's calendar day and the El Nino part
of the following December-February ONI, fitted by least squares to the lowest
level the lake reached between 1 January and 15 June. It is scored leave-one-out
against the historical average (with each winter's actual ONI known, so skill in
real time is lower), driven by NOAA CPC's December-February forecast, and
published with its range. CPC forecasts RONI; the fit is on ONI. The forecast is
moved to ONI by the June-August ONI-RONI gap plus how that gap changed from
June-August to December-February in one past El Nino, drawn at random per draw
(data/enso_strengths.json oni_roni_gap, from refresh_cpc_roni_outlook.py), never
by the June-August gap alone. It adds no number the record does not support:
every input is a file in data/ or the Canal's own history. Draws past the
strongest winter in the fit are counted (share_beyond_fit): there the line is
extrapolated.
"""
from __future__ import annotations

import csv
import io
import json
import math
import random
import re
import statistics
import sys
from datetime import date, datetime, timedelta, timezone
from html import unescape
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _common import http_get, write_json  # noqa: E402

# The Canal server answers 406 to a request without a plain Accept header.
UA = {"User-Agent": "Mozilla/5.0 (FoodShield AI; public food-security dashboard)", "Accept": "*/*"}
GATUN_HIST = "https://evtms-rpts.pancanal.com/eng/h2o/Download_Gatun_Lake_Water_Level_History.csv"
GATUN_PROJ = "https://evtms-rpts.pancanal.com/eng/h2o/Gatun_Water_Level_Projection.csv"
NWPS_OBS = "https://api.water.noaa.gov/nwps/v1/gauges/eadm7/stageflow/observed"
NWPS_FC = "https://api.water.noaa.gov/nwps/v1/gauges/eadm7/stageflow/forecast"
BARGE = "https://agtransport.usda.gov/resource/deqi-uken.json"
VESSELS = "https://agtransport.usda.gov/resource/uiht-9xts.json"
KAUB = "https://www.pegelonline.wsv.de/webservices/rest-api/v2/stations/KAUB/W"
INA = "https://alerta.ina.gob.ar/a5/obs/puntual/series/34/observaciones"
ANA = "https://telemetriaws1.ana.gov.br/ServiceANA.asmx/DadosHidrometeorologicos"
ACP_LIST = "https://pancanal.com/en/maritime-services/advisory-to-shipping/"
ANALOGS = (1997, 2015, 2023)   # El Nino onset years whose dry season forced Panama restrictions


def get(url: str, **params):
    return http_get(url, timeout=60, headers=UA, retries=2, params=params or None)


def _same_day(d: date, year: int) -> date:
    try:
        return d.replace(year=year)
    except ValueError:            # 29 Feb in a non-leap year
        return d.replace(year=year, day=28)


def gatun(today: date) -> dict:
    rows = []
    for r in csv.DictReader(io.StringIO(get(GATUN_HIST).text)):
        try:
            rows.append((date.fromisoformat(r["DATE_LOG"].strip()), float(r["GATUN_LAKE_LEVEL(FEET)"])))
        except (KeyError, ValueError):
            continue
    if len(rows) < 10000:
        raise RuntimeError(f"Gatún history parse got {len(rows)} rows")
    rows.sort()
    by = dict(rows)
    last_day, last_ft = rows[-1]
    if (today - last_day).days > 10:
        raise RuntimeError(f"Gatún history ends {last_day}: frozen feed")

    def clim(d: date) -> dict | None:
        vals = [by[x] for y in range(1966, 2026) if (x := _same_day(d, y)) in by]
        if len(vals) < 30:
            return None
        q = statistics.quantiles(vals, n=10)
        return {"p10": round(q[0], 2), "p50": round(statistics.median(vals), 2), "p90": round(q[-1], 2), "n_years": len(vals)}

    # A Jun-to-May window around this event's dry season, sampled weekly.
    start = date(last_day.year if last_day.month >= 6 else last_day.year - 1, 6, 1)
    days = [start + timedelta(days=7 * i) for i in range(52)]
    band = [dict(day=d.isoformat()[5:], **(clim(d) or {})) for d in days]
    this = [{"date": d.isoformat(), "ft": by[d]} for d in days if d in by]
    if not this or this[-1]["date"] != last_day.isoformat():
        this.append({"date": last_day.isoformat(), "ft": last_ft})
    analogs = {}
    for y in ANALOGS:
        pts = []
        for d in days:
            x = _same_day(d, y + (d.year - start.year))
            if x in by:
                pts.append({"day": d.isoformat()[5:], "ft": by[x]})
        analogs[f"{y}-{str(y + 1)[2:]}"] = pts
    # The true low of each analog year from the DAILY record over the same
    # Jun-May window, with its date: the weekly samples above miss the bottom,
    # and the month matters (2023's low came in the wet season, July).
    analog_min = {}
    for y in ANALOGS:
        lo = date(y, 6, 1)
        window = [(d, v) for d, v in rows if lo <= d < lo + timedelta(days=366)]
        if window:
            d_min, v_min = min(window, key=lambda t: t[1])
            analog_min[f"{y}-{str(y + 1)[2:]}"] = {"ft": v_min, "date": d_min.isoformat()}

    proj = []
    lines = [ln for ln in get(GATUN_PROJ).text.splitlines() if ln.strip()]
    hdr = next((i for i, ln in enumerate(lines) if ln.lower().startswith("projected_date")), None)
    if hdr is not None:
        for r in csv.DictReader(io.StringIO("\n".join(lines[hdr:])), skipinitialspace=True):
            r = {k.strip(): (v or "").strip() for k, v in r.items() if k}
            try:
                proj.append({"date": datetime.strptime(r["projected_date"], "%m/%d/%Y").date().isoformat(),
                             "ft": float(r["projected_gatun_water_level"]),
                             "neopanamax_draft_ft": float(r["max_neopanamax_draft_ft"])})
            except (KeyError, ValueError):
                continue
        proj.sort(key=lambda p: p["date"])
    now_clim = clim(last_day) or {}
    try:
        outlook = gatun_outlook(rows, last_day, last_ft)
    except Exception as e:  # noqa: BLE001 -- the model must never cost the reading
        outlook = None
        print(f"  gatun outlook skipped: {type(e).__name__}: {e}")
    return {
        "name": "Gatún Lake", "unit": "ft", "source": "Panama Canal Authority", "url": GATUN_HIST,
        "latest": {"date": last_day.isoformat(), "value": last_ft},
        "climatology_today": now_clim,
        "vs_median_ft": round(last_ft - now_clim["p50"], 2) if now_clim else None,
        "window_start": start.isoformat(), "band": band, "this_year": this, "analogs": analogs, "analog_min": analog_min,
        "projection": proj, "projection_url": GATUN_PROJ,
        "projection_note": "ACP's own estimate; official drafts are set only by Advisories to Shipping.",
        "outlook": outlook, "monthly_2019": lake_monthly(rows),
    }


DATA = Path(__file__).resolve().parent.parent / "data"


def _read(name: str) -> dict:
    try:
        d = json.loads((DATA / name).read_text())
        return d.get("data", d) if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def _solve(A: list[list[float]], b: list[float]) -> list[float]:
    """Gaussian elimination for the small normal equations below."""
    n = len(b)
    M = [row[:] + [b[i]] for i, row in enumerate(A)]
    for c in range(n):
        p = max(range(c, n), key=lambda r: abs(M[r][c]))
        M[c], M[p] = M[p], M[c]
        for r in range(n):
            if r != c:
                f = M[r][c] / M[c][c]
                M[r] = [x - f * y for x, y in zip(M[r], M[c])]
    return [M[i][n] / M[i][i] for i in range(n)]


def _inv(A: list[list[float]]) -> list[list[float]]:
    n = len(A)
    cols = [_solve(A, [1.0 if i == j else 0.0 for i in range(n)]) for j in range(n)]
    return [[cols[j][i] for j in range(n)] for i in range(n)]


def _ols(X: list[list[float]], y: list[float]):
    k = len(X[0])
    XtX = [[sum(r[i] * r[j] for r in X) for j in range(k)] for i in range(k)]
    Xty = [sum(r[i] * v for r, v in zip(X, y)) for i in range(k)]
    b = _solve(XtX, Xty)
    res = [v - sum(bi * xi for bi, xi in zip(b, r)) for r, v in zip(X, y)]
    s2 = sum(e * e for e in res) / (len(y) - k)
    inv = _inv(XtX)
    return b, [[s2 * inv[i][j] for j in range(k)] for i in range(k)], math.sqrt(s2), res


def _chol(C: list[list[float]]) -> list[list[float]]:
    n = len(C)
    Lm = [[0.0] * n for _ in range(n)]
    for i in range(n):
        for j in range(i + 1):
            t = C[i][j] - sum(Lm[i][k] * Lm[j][k] for k in range(j))
            Lm[i][j] = math.sqrt(max(t, 1e-12)) if i == j else t / Lm[j][j]
    return Lm


def gatun_outlook(rows: list[tuple[date, float]], last_day: date, last_ft: float) -> dict | None:
    """How low the lake may go next dry season, from its own record and the winter ENSO forecast."""
    if not (8 <= last_day.month <= 12):
        return None   # the fit is made before the dry season, not during it
    by = dict(rows)
    djf = {h["year"]: h["anom"] for h in _read("enso.json").get("history", []) if isinstance(h.get("anom"), (int, float))}
    pts = []
    for y in range(1965, last_day.year):
        d0 = _same_day(last_day, y)
        season = [v for d, v in rows if date(y + 1, 1, 1) <= d <= date(y + 1, 6, 15)]
        if d0 in by and len(season) >= 150 and (y + 1) in djf:
            pts.append({"season": y + 1, "level_then": by[d0], "oni_djf": djf[y + 1], "low": min(season)})
    if len(pts) < 40:
        return None
    X = [[1.0, p["level_then"], max(p["oni_djf"], 0.0)] for p in pts]
    Y = [p["low"] for p in pts]
    b, cov, sd, res = _ols(X, Y)
    # Leave-one-out: the fit against the historical average, each season predicted without itself.
    loo, loo_clim = [], []
    for i in range(len(pts)):
        Xi, Yi = X[:i] + X[i + 1:], Y[:i] + Y[i + 1:]
        bi, _, _, _ = _ols(Xi, Yi)
        loo.append(Y[i] - sum(a * c for a, c in zip(bi, X[i])))
        loo_clim.append(Y[i] - sum(Yi) / len(Yi))
    rmse = lambda e: math.sqrt(sum(x * x for x in e) / len(e))
    # Model contest (audit 2026-10-01): does the El Nino term earn its place over the lake level alone?
    # Same leave-one-out harness for every variant; El Nino winters (DJF ONI >= 1.0) scored separately.
    def _loo(cols):
        Xc = [[1.0] + [c(p) for c in cols] for p in pts]
        err = []
        for i in range(len(pts)):
            bi, _, _, _ = _ols(Xc[:i] + Xc[i + 1:], Y[:i] + Y[i + 1:])
            err.append(Y[i] - sum(a * c for a, c in zip(bi, Xc[i])))
        return err
    lvl, nin = (lambda p: p["level_then"]), (lambda p: max(p["oni_djf"], 0.0))
    variants = {"average": loo_clim, "lake_level_only": _loo([lvl]), "el_nino_only": _loo([nin]), "lake_level_plus_el_nino": loo}
    hot = [i for i, p in enumerate(pts) if p["oni_djf"] >= 1.0]
    contest = {k: {"loo_rmse_ft": round(rmse(e), 2), "loo_rmse_el_nino_winters_ft": round(rmse([e[i] for i in hot]), 2) if hot else None}
               for k, e in variants.items()}
    contest["_el_nino_winters"] = len(hot)
    contest["_note"] = "leave-one-out, each winter's actual December-February ONI known; real-time skill is lower for the El Nino variants"
    for p, e in zip(pts, res):
        p["fit"] = round(p["low"] - e, 2)
    recent = [e for p, e in zip(pts, res) if p["season"] >= 2017]
    # The driver: CPC's December-February forecast, on RONI. The fit is on ONI, and the ONI-RONI
    # gap moves between June-August and December-February, so the conversion is a range
    # (roni_outlook[].oni_equiv) and each draw below takes one past El Nino's gap change.
    st = _read("enso_strengths.json")
    ro = next((r for r in st.get("roni_outlook", []) if r.get("season") == "DJF"), None)
    og = st.get("oni_roni_gap") or {}
    dl = [d["delta"] for d in (og.get("deltas") or {}).get("DJF", []) if isinstance(d.get("delta"), (int, float))]
    eq = (ro or {}).get("oni_equiv") or {}
    scen = []
    latest = _read("enso.json").get("latest", {})
    if isinstance(latest.get("anom"), (int, float)):
        scen.append({"key": "today", "label": f"ONI stays at today's {latest['anom']:+.1f}", "oni": latest["anom"]})
    fc = None
    if ro and dl and isinstance(og.get("jja_gap"), (int, float)) and all(k in eq for k in ("median", "lo", "hi", "median_lo", "median_hi")):
        fc = {"median": eq["median"], "lo": eq["lo"], "hi": eq["hi"], "median_lo": eq["median_lo"], "median_hi": eq["median_hi"],
              "roni_median": ro["median"], "roni_p05": ro["p05"], "roni_p95": ro["p95"],
              "jja_gap": og["jja_gap"], "jja_window": og.get("jja_window"),
              "delta_djf_min": min(dl), "delta_djf_median": round(statistics.median(dl), 3), "delta_djf_max": max(dl),
              "delta_events": len(dl),
              "gap_method": ("RONI moved to ONI by the June-August gap plus one past El Niño's change in the gap from "
                             "June-August to December-February, drawn at random for each draw."),
              "issued": ro.get("issued"), "label": ro.get("label")}
        scen.append({"key": "cpc", "label": (f"CPC's median for {ro.get('label', 'DJF')}, RONI {ro['median']:+.2f} "
                                             f"(about ONI {eq['median_lo']:+.1f} to {eq['median_hi']:+.1f})"),
                     "oni": eq["median"], "oni_lo": eq["median_lo"], "oni_hi": eq["median_hi"]})
    elif ro:
        print("  gatun outlook: no season-matched ONI equivalent of CPC's December-February RONI "
              "(oni_roni_gap missing), so no forecast range this run")
    for sc in scen:
        sc["low"] = round(b[0] + b[1] * last_ft + b[2] * max(sc["oni"], 0.0), 2)
        sc["oni"] = round(sc["oni"], 2)
    record = min(pts, key=lambda p: p["low"])
    # The strongest winter the line was fitted on; a driver above it is an extrapolation.
    fit_max = max(pts, key=lambda p: p["oni_djf"])
    dist = None
    if fc:
        # Monte Carlo over the coefficients, the residual, CPC's forecast spread on RONI (5th-95th
        # percentile as +-1.645 sd) and the gap change (bootstrap over past El Ninos).
        rng, Lc = random.Random(20260927), _chol(cov)
        mu, sdo = fc["roni_median"], (fc["roni_p95"] - fc["roni_p05"]) / 3.29
        draws, beyond = [], 0
        for _ in range(20000):
            z = [rng.gauss(0, 1) for _ in range(3)]
            bb = [b[i] + sum(Lc[i][k] * z[k] for k in range(3)) for i in range(3)]
            o = rng.gauss(mu, sdo) + fc["jja_gap"] + rng.choice(dl)
            beyond += o > fit_max["oni_djf"]
            draws.append(bb[0] + bb[1] * last_ft + bb[2] * max(o, 0.0) + rng.gauss(0, sd))
        draws.sort()
        q = lambda f: round(draws[int(f * (len(draws) - 1))], 2)
        dist = {"p05": q(.05), "p10": q(.10), "p50": q(.50), "p90": q(.90), "p95": q(.95),
                "p_below_record": round(sum(1 for v in draws if v < record["low"]) / len(draws), 3),
                "record_ft": record["low"], "record_season": record["season"],
                "share_beyond_fit": round(beyond / len(draws), 3)}
    # The last El Nino's slot cuts, each read against the lake level on its date.
    lanes = _read("enso_lanes.json").get("lanes", [])
    pan = next((ln for ln in lanes if ln.get("id") == "panama"), {})
    ladder = []
    for st in ((pan.get("precedent_2023") or {}).get("steps") or []):
        try:
            d = date.fromisoformat(st["date"])
        except (KeyError, ValueError):
            continue
        if d in by:
            ladder.append({"date": st["date"], "slots": st.get("total"), "lake_ft": by[d]})
    return {
        "method": "Least squares on the Canal's daily record: lowest level 1 Jan-15 Jun against the level on "
                  f"{last_day.strftime('%d %b')} the previous year and max(0, December-February ONI).",
        "n_seasons": len(pts), "first_season": pts[0]["season"], "last_season": pts[-1]["season"],
        "coef": {"intercept": round(b[0], 3), "level_then": round(b[1], 3), "el_nino_oni": round(b[2], 3)},
        "se": {"level_then": round(math.sqrt(cov[1][1]), 3), "el_nino_oni": round(math.sqrt(cov[2][2]), 3)},
        "resid_sd_ft": round(sd, 2), "loo_rmse_ft": round(rmse(loo), 2), "loo_rmse_average_ft": round(rmse(loo_clim), 2),
        "loo_note": "leave-one-out with each winter's actual ONI known, so real-time skill is lower",
        "contest": contest,
        "fit_max_oni": fit_max["oni_djf"], "fit_max_season": fit_max["season"],
        "recent_mean_resid_ft": round(sum(recent) / len(recent), 2) if recent else None, "recent_from": 2017,
        "level_now": last_ft, "level_date": last_day.isoformat(), "forecast": fc, "scenarios": scen,
        "distribution": dist, "points": pts, "ladder_2023": ladder,
    }


def lake_monthly(rows: list[tuple[date, float]], since: int = 2019) -> list[dict]:
    """Monthly mean lake level, for reading the canal's transits against the water behind them."""
    acc: dict[str, list[float]] = {}
    for d, v in rows:
        if d.year >= since:
            acc.setdefault(d.strftime("%Y-%m"), []).append(v)
    return [{"month": m, "ft": round(sum(v) / len(v), 2)} for m, v in sorted(acc.items())]


def stlouis() -> dict:
    def series(url):
        j = get(url).json()
        return j, [{"t": p["validTime"], "ft": p["primary"], "kcfs": p.get("secondary")}
                   for p in j.get("data", []) if isinstance(p.get("primary"), (int, float)) and p["primary"] > -900]
    _, obs = series(NWPS_OBS)
    fj, fc = series(NWPS_FC)
    if not obs:
        raise RuntimeError("St. Louis observed series empty")
    daily = {}
    for p in obs:                      # last reading of each day
        daily[p["t"][:10]] = p
    fmin = min(fc, key=lambda p: p["ft"]) if fc else None
    fmax = max(fc, key=lambda p: p["ft"]) if fc else None
    return {
        "name": "Mississippi at St. Louis", "unit": "ft", "source": "NOAA National Water Prediction Service (EADM7)",
        "url": "https://water.noaa.gov/gauges/eadm7",
        "latest": {"date": obs[-1]["t"], "value": obs[-1]["ft"], "kcfs": obs[-1].get("kcfs")},
        "observed_30d": [{"date": k, "ft": v["ft"]} for k, v in sorted(daily.items())][-30:],
        "forecast": [{"t": p["t"], "ft": p["ft"]} for p in fc],
        "forecast_issued": fj.get("issuedTime"),
        "forecast_min": {"t": fmin["t"], "ft": fmin["ft"], "is_last_point": fmin is fc[-1]} if fmin else None,
        "forecast_max": {"t": fmax["t"], "ft": fmax["ft"]} if fmax else None,
    }


def barge() -> dict:
    rows = get(BARGE, **{"location": "St. Louis", "$order": "date DESC", "$limit": "60"}).json()
    # `rate` is a text column: sort it as a number or "999" outranks "2653".
    peak = get(BARGE, **{"location": "St. Louis", "$select": "date,rate", "$where": "rate IS NOT NULL",
                         "$order": "rate::number DESC", "$limit": "1"}).json()
    pts = [{"date": r["date"][:10], "pct_tariff": round(float(r["rate"]), 1)} for r in rows if r.get("rate")]
    if not pts:
        raise RuntimeError("barge rate series empty")
    return {
        "name": "St. Louis downbound grain barge rate", "unit": "% of 1976 benchmark tariff",
        "source": "USDA AMS AgTransport", "url": "https://agtransport.usda.gov/Barge/Downbound-Grain-Barge-Rates/deqi-uken",
        "latest": {"date": pts[0]["date"], "value": pts[0]["pct_tariff"]},
        "weekly_52": list(reversed(pts[:52])),
        "record": {"date": peak[0]["date"][:10], "value": round(float(peak[0]["rate"]), 1)} if peak else None,
    }


def gulf_loadings(today: date) -> dict:
    """Grain ships loaded at the US Gulf in the past 7 days, weekly (USDA GTR).

    The river is only half of the Mississippi chain: what low water costs shows
    up at the Gulf elevators as fewer ships loaded. The same week in the five
    previous years is the baseline, because loadings are strongly seasonal."""
    rows = get(VESSELS, **{"port": "Gulf", "$select": "date,week,year,loaded_7_days,due_10_days",
                           "$where": "loaded_7_days IS NOT NULL", "$order": "date DESC", "$limit": "400"}).json()
    pts = [{"date": r["date"][:10], "week": int(r["week"]), "year": int(r["year"]),
            "loaded": int(float(r["loaded_7_days"])),
            "due": int(float(r["due_10_days"])) if r.get("due_10_days") else None} for r in rows]
    if not pts:
        raise RuntimeError("Gulf vessel loading series empty")
    last = pts[0]
    age = (today - date.fromisoformat(last["date"])).days
    if age > 35:
        raise RuntimeError(f"Gulf vessel loadings last reported {last['date']}, {age} days ago: stale")
    prior = [p["loaded"] for p in pts
             if last["year"] - 5 <= p["year"] < last["year"] and abs(p["week"] - last["week"]) <= 1]
    # The mean is kept, but a single disrupted season drags it down (Hurricane
    # Ida shut Gulf elevators in weeks 35-37 of 2021), so the median is the
    # baseline to read against.
    return {
        "name": "Grain ships loaded at the US Gulf, past 7 days", "unit": "ocean-going vessels",
        "source": "USDA AMS Grain Transportation Report, via AgTransport",
        "url": "https://agtransport.usda.gov/d/uiht-9xts",
        "latest": {"date": last["date"], "value": last["loaded"], "due_10_days": last["due"]},
        "same_week_5y": {"mean": round(statistics.mean(prior), 1), "median": round(statistics.median(prior), 1),
                         "n": len(prior), "years": f"{last['year'] - 5}-{last['year'] - 1}",
                         "window_label": f"weeks {last['week'] - 1}–{last['week'] + 1}, {last['year'] - 5}–{last['year'] - 1}"}
                        if len(prior) >= 5 else None,
        "weekly_52": [{"date": p["date"], "value": p["loaded"]} for p in reversed(pts[:52])],
    }


def kaub() -> dict:
    meta = get(KAUB + ".json", includeCurrentMeasurement="true", includeCharacteristicValues="true").json()
    meas = get(KAUB + "/measurements.json", start="P30D").json()
    daily = {}
    for m in meas:
        daily.setdefault(m["timestamp"][:10], []).append(m["value"])
    cur = meta.get("currentMeasurement") or {}
    if not isinstance(cur.get("value"), (int, float)):
        raise RuntimeError("Kaub current reading missing")
    ref = {}
    for c in meta.get("characteristicValues", []):
        if c.get("shortname") in ("NW", "GlW", "MNW", "MW"):
            ref[c["shortname"]] = {"value": c.get("value"), "label": c.get("longname"),
                                   "from": (c.get("timespanStart") or "")[:10], "to": (c.get("timespanEnd") or "")[:10],
                                   "occurred": (c.get("occurences") or [None])[0]}
    return {
        "name": "Rhine at Kaub", "unit": "cm", "source": "German Federal Waterways and Shipping Administration (PEGELONLINE)",
        "url": "https://www.pegelonline.wsv.de/gast/stammdaten?pegelnr=2335",
        "latest": {"date": cur.get("timestamp"), "value": cur["value"], "state": cur.get("stateMnwMhw")},
        "daily_30d": [{"date": d, "cm": round(statistics.mean(v))} for d, v in sorted(daily.items())],
        "reference": ref,
    }


def rosario(today: date) -> dict:
    j = get(INA, timestart=(today - timedelta(days=45)).isoformat(), timeend=(today + timedelta(days=1)).isoformat()).json()
    pts = sorted(({"date": o["timestart"][:10], "m": o["valor"]} for o in j if isinstance(o.get("valor"), (int, float))),
                 key=lambda p: p["date"])
    if not pts:
        raise RuntimeError("Rosario series empty")
    return {
        "name": "Paraná at Rosario", "unit": "m",
        "source": "Instituto Nacional del Agua (INA), series 34; gauge operated by Prefectura Naval Argentina",
        "url": "https://alerta.ina.gob.ar/a5/obs/puntual/series/?estacion_id=34&var_id=2&proc_id=1",
        "latest": {"date": pts[-1]["date"], "value": pts[-1]["m"]}, "daily_45d": pts,
    }


def manaus(today: date) -> dict:
    xml = get(ANA, codEstacao="14990000", dataInicio=(today - timedelta(days=30)).strftime("%d/%m/%Y"),
              dataFim=today.strftime("%d/%m/%Y")).text
    pts = {}
    for block in re.findall(r"<DadosHidrometereologicos[^>]*>(.*?)</DadosHidrometereologicos>", xml, flags=re.S):
        t = re.search(r"<DataHora>([^<]+)</DataHora>", block)
        n = re.search(r"<Nivel>([^<]+)</Nivel>", block)
        if t and n and n.group(1).strip():
            try:
                pts.setdefault(t.group(1).strip()[:10], float(n.group(1).strip()) / 100)
            except ValueError:
                pass
    if not pts:
        raise RuntimeError("Manaus series empty")
    series = sorted(({"date": d, "m": round(v, 2)} for d, v in pts.items()), key=lambda p: p["date"])
    return {
        "name": "Rio Negro at Manaus", "unit": "m", "source": "Agência Nacional de Águas (ANA) telemetry, station 14990000",
        "url": "https://www.snirh.gov.br/hidrotelemetria/",
        "latest": {"date": series[-1]["date"], "value": series[-1]["m"]}, "daily_30d": series,
    }


def _advisory_rows(html: str) -> list[tuple[str, str, str]]:
    """(pdf url, advisory id, title) for each advisory on the Canal's list. Since 28 Dec 2026 it is a table; before
    that it was a list of cards, still read in case the page goes back."""
    out = []
    for tr in re.findall(r"<tr\b[^>]*>(.*?)</tr>", html, re.S | re.I):
        cells = [re.sub(r"<[^>]+>", " ", c).strip() for c in re.findall(r"<td\b[^>]*>(.*?)</td>", tr, re.S | re.I)]
        pdf = re.search(r'href="([^"]+\.pdf)"', tr, re.I)
        if pdf and len(cells) >= 3 and re.fullmatch(r"A-\d+-\d{4}", cells[0]):
            out.append((pdf.group(1), cells[0], cells[2]))
    return out or re.findall(r'<a href="([^"]+\.pdf)"[^>]*>.*?<h3>(A-\d+-\d{4})</h3><div class="d_des">(.*?)</div>', html, re.S | re.I)


def acp_advisories(today: date) -> dict:
    """Newest Advisories to Shipping listed by the Panama Canal Authority this year (or last, in January).

    Headers only: the page lists number, title and PDF link, never a date. The El Niño shipping plate compares the
    newest number with the advisory a person last read (data/enso_lanes.json live_2026.latest_advisory) and says so
    when a newer one is out, so a stale curated module cannot pass as current.
    """
    html = get(ACP_LIST).text
    rows = []
    for url, ident, title in _advisory_rows(html):
        m = re.match(r"A-(\d+)-(\d{4})$", ident)
        # 2026-10-05 audit: last year's advisories count too, or the first January run finds none and the gauge goes
        # partial until the Canal issues A-1 of the new year. Newest = latest year, then highest number.
        if m and int(m.group(2)) in (today.year, today.year - 1):
            rows.append({"id": ident, "number": int(m.group(1)), "year": int(m.group(2)),
                         "title": re.sub(r"\s+", " ", unescape(title).replace("\u2013", "-")).strip(), "url": url})
    if not rows:
        raise RuntimeError("ACP advisory listing parsed no advisories for this year or last")
    rows.sort(key=lambda r: (-r["year"], -r["number"]))
    # Operational fields for the newest two only. Failure here must never lose the listing.
    for r in rows[:2]:
        try:
            r["extracted"] = extract_advisory(r, rows[0]["number"])
        except Exception as e:  # noqa: BLE001
            r["extracted"] = {"status": "extraction failed", "reason": f"{type(e).__name__}: {e}", "fields": {}}
    return {"year": today.year, "latest": rows[0], "recent": rows[:5], "source": ACP_LIST}


# ---- Advisory interpretation -------------------------------------------------------------------------------
# Reads the operational fields out of the advisory text. Every field keeps the sentence it came from, so a person
# can check it in seconds. Status is always "automated extraction, pending review": nothing here reaches the
# curated data/enso_lanes.json live_2026 block, which a person still updates by hand.
ACP_FEED = "https://pancanal.com/en/feed/"
_MONTHS = {m: i for i, m in enumerate(["January", "February", "March", "April", "May", "June", "July", "August",
                                        "September", "October", "November", "December"], 1)}
_WORDNUM = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9,
            "ten": 10, "eleven": 11, "twelve": 12}
_DATE = r"((?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+20\d\d)"


def _iso(text: str) -> str | None:
    m = re.match(r"([A-Za-z]+)\s+(\d{1,2}),\s+(\d{4})$", text.strip())
    mon = m.group(1).title() if m else ""
    return f"{m.group(3)}-{_MONTHS[mon]:02d}-{int(m.group(2)):02d}" if mon in _MONTHS else None


def _num(tok: str) -> int | None:
    tok = tok.lower()
    return _WORDNUM.get(tok) or (int(tok) if tok.isdigit() else None)


def _sentences(text: str) -> list[str]:
    flat = re.sub(r"\s+", " ", text)
    return [x.strip() for x in re.split(r"(?<=[.;])\s+(?=[A-Z0-9])", flat) if x.strip()]


def _advisory_pdf_text(url: str) -> str | None:
    """PDF text through pypdf when it is installed (CI may not have it); None otherwise."""
    try:
        import pypdf  # noqa: PLC0415
    except ImportError:
        return None
    r = get(url)
    r.raise_for_status()
    rd = pypdf.PdfReader(io.BytesIO(r.content))
    return "\n".join((pg.extract_text() or "") for pg in rd.pages)


def _advisory_news_text(adv: dict) -> tuple[str, str, str, str] | None:
    """Fallback: the ACP news item that reports the same advisory, found in ACP's own news feed. Sure match: the
    advisory number appears in the item. Otherwise a weak match: the NEWEST item that shares at least half of the
    advisory subject's longer words, labelled as such. Only used for the newest advisory."""
    import html as _html  # noqa: PLC0415
    from email.utils import parsedate_to_datetime  # noqa: PLC0415
    xml = get(ACP_FEED).text
    words = {w for w in re.findall(r"[a-z]{5,}", adv["title"].lower())}
    hits = []
    for it in re.findall(r"<item>(.*?)</item>", xml, re.S):
        cm = re.search(r"<content:encoded>(.*?)</content:encoded>", it, re.S)
        body = _html.unescape(re.sub(r"<[^>]+>", " ", cm.group(1))) if cm else ""
        title = _html.unescape(re.search(r"<title>(.*?)</title>", it, re.S).group(1))
        link = re.sub(r"\?utm_.*$", "", _html.unescape(re.search(r"<link>(.*?)</link>", it).group(1)))
        pub = re.search(r"<pubDate>(.*?)</pubDate>", it)
        try:
            when = parsedate_to_datetime(pub.group(1)) if pub else None
        except (TypeError, ValueError):
            when = None
        shared = len(words & set(re.findall(r"[a-z]{5,}", (title + " " + body).lower())))
        body = re.sub(r"\s+", " ", body).strip()
        if adv["id"] in body:
            return body, link, pub.group(1) if pub else "", "advisory number found in the item"
        if words and shared / len(words) >= 0.5 and when:
            hits.append((when, body, link, pub.group(1), f"weak match: {shared} of {len(words)} subject words, newest such item"))
    if hits:
        h = max(hits, key=lambda x: x[0])
        return h[1], h[2], h[3], h[4]
    return None


def extract_advisory(adv: dict, max_no: int = 0) -> dict:
    text, method, src = None, None, adv["url"]
    pub, pdf_error = "", "pypdf not installed"
    try:
        text = _advisory_pdf_text(adv["url"])
        method = "ACP advisory PDF (pypdf)"
        if text is not None and len(text.strip()) < 200:
            pdf_error = f"PDF gave {len(text.strip())} characters of text"
    except Exception as e:  # noqa: BLE001 -- recorded in the method line below; the news item is the fallback
        pdf_error = f"{type(e).__name__}: {str(e)[:160]}"
        print(f"  WARN pdf read failed for {adv['id']}: {pdf_error}")
    if not text or len(text.strip()) < 200:
        news = _advisory_news_text(adv) if adv.get("number") == max_no else None
        if not news:
            return {"status": "text unavailable", "reason": f"PDF not read ({pdf_error}) and no ACP news item matched",
                    "fields": {}}
        text, src, pub, how = news
        method = f"ACP news item (fallback, PDF text not read: {pdf_error}; {how})"
    return {"status": "automated extraction, pending review", "method": method, "source_url": src,
            "fields": parse_advisory_text(text, adv["id"], pub)}


# Draft limit in either order: "14.94 m (49.0 feet)" (the advisory PDFs) or "49 feet (14.94 meters)" (the news items).
_DRAFT_M_FT = re.compile(r"(\d{2}\.\d{1,2})\s*m(?:etres|eters)?\s*\((\d{2}(?:\.\d)?)\s*(?:feet|ft)")
_DRAFT_FT_M = re.compile(r"(\d{2}(?:\.\d)?)\s*(?:feet|ft)\.?\s*\((\d{2}\.\d{1,2})\s*m(?:etres|eters)?\b")
_MONTH = r"(?:January|February|March|April|May|June|July|August|September|October|November|December)"
_DRAFT_START = re.compile(r"\b(?:effective|beginning|starting)\s+(immediately|" + _MONTH + r"\s+\d{1,2}(?:,\s+20\d\d)?)", re.I)


def _start_date(token: str, advisory_date: str | None) -> tuple[str | None, str | None]:
    """'December 27, 2026' -> 2026-12-27. A date with no year (the news items: 'beginning December 27') takes the
    advisory's year, or the next year when that month is earlier than the advisory's month. Returns (iso, note)."""
    if re.search(r",\s*20\d\d$", token):
        return _iso(token), None
    m = re.match(r"([A-Za-z]+)\s+(\d{1,2})$", token.strip())
    if not m or not advisory_date or m.group(1).title() not in _MONTHS:
        return None, None
    year, adv_month = int(advisory_date[:4]), int(advisory_date[5:7])
    if _MONTHS[m.group(1).title()] < adv_month:
        year += 1
    return _iso(f"{m.group(1)} {m.group(2)}, {year}"), "the text gives no year; taken from the advisory date"


def parse_advisory_text(text: str, adv_id: str, pub: str = "") -> dict:
    """Operational fields from an advisory's text (PDF or news item), each with the sentence it came from."""
    flat = re.sub(r"\s+", " ", text)
    sents = _sentences(text)
    fields: dict = {}

    def put(key, value, snippet, **extra):
        fields[key] = {"value": value, "snippet": snippet[:320], **extra}

    def around(src, m, before=130, after=90):
        """The text around a match, cut at word boundaries, so a reader can find the field in the advisory."""
        a, b = max(0, m.start() - before), min(len(src), m.end() + after)
        if a > 0 and " " in src[a:m.start()]:
            a = src.index(" ", a) + 1
        if b < len(src) and " " in src[m.end():b]:
            b = src.rindex(" ", m.end(), b)
        return ("... " if a > 0 else "") + src[a:b].strip() + (" ..." if b < len(src) else "")

    # Advisory date: the PDF dates itself; the news item only has its publication day.
    m = re.search(r"Advisory to Shipping No\. [A-Z]-\d+-\d{4}\s+" + _DATE, flat, re.I)
    if m and _iso(m.group(1)):
        put("advisory_date", _iso(m.group(1)), m.group(0))
    elif pub:
        try:
            put("advisory_date", datetime.strptime(pub[:16], "%a, %d %b %Y").date().isoformat(), "news item pubDate: " + pub,
                note="publication day of the ACP news item; the advisory itself is dated the same day or earlier")
        except ValueError:
            pass
    # New draft: a sentence about the draft limit that gives metres and feet, in either order.
    for sn in sents:
        if not re.search(r"maximum (?:authori[sz]ed|allowable)? ?draft", sn, re.I):
            continue
        # The new limit is the last figure in the sentence ("from 48 feet (14.63 meters) to 49 feet (14.94 meters)").
        hits = [(m, False) for m in _DRAFT_M_FT.finditer(sn)] + [(m, True) for m in _DRAFT_FT_M.finditer(sn)]
        if not hits:
            continue
        d, ft_first = max(hits, key=lambda h: h[0].start())
        ft, metres = (float(d.group(1)), float(d.group(2))) if ft_first else (float(d.group(2)), float(d.group(1)))
        snip = around(sn, d, 160, 40)
        put("draft_ft", ft, snip)
        put("draft_m", metres, snip)
        e = _DRAFT_START.search(sn)
        if e and e.group(1) == "immediately":
            put("draft_effective", "immediately", around(sn, e, 20, 60))
        elif e:
            when, note = _start_date(e.group(1).title() if e.group(1)[0].islower() else e.group(1), (fields.get("advisory_date") or {}).get("value"))
            if when:
                put("draft_effective", when, around(sn, e, 20, 60), **({"note": note} if note else {}))
        if re.search(r"until further notice", sn, re.I):
            put("draft_until", "further notice", snip)
        if re.search(r"remain(?:s)? in effect|postpon", sn, re.I):
            put("draft_kind", "unchanged or postponed, not a new limit", snip)
        break
    # Daily capacity and first booking date.
    m = re.search(r"from (\w+) to (\w+) (?:daily )?slots", flat) or re.search(r"increase to (\w+) the number of daily", flat, re.I)
    if m:
        n = _num(m.group(m.lastindex if m.lastindex == 2 and _num(m.group(2)) else 1))
        if n:
            put("neopanamax_slots", n, around(flat, m, 120, 60))
    m = (re.search(r"total (?:daily )?capacity to (\d{2}) (?:transit )?slots", flat) or re.search(r"total of (\d{2}) daily slots", flat)
         or re.search(r"total daily capacity will increase to (\d{2}) (?:transit )?slots", flat))
    if m:
        put("total_slots", int(m.group(1)), around(flat, m, 120, 60))
    # An advisory can name several booking dates (one per booking period): the earliest is when the change starts.
    starts = [x for x in re.finditer(r"booking dates beginning " + _DATE, flat) if _iso(x.group(1))]
    m = min(starts, key=lambda x: _iso(x.group(1))) if starts else re.search(r"slots[^.]{0,80}beginning " + _DATE, flat)
    if m and _iso(m.group(1)):
        put("first_booking_date", _iso(m.group(1)), around(flat, m, 120, 40))
    m = re.search(r"effective (?:on )?" + _DATE, flat)
    if m and _iso(m.group(1)):
        put("rules_effective_date", _iso(m.group(1)), around(flat, m, 40, 90),
            note="date the booking rules take effect; a draft limit can differ, see draft_effective")
    if "draft_effective" in fields and fields["draft_effective"]["value"] == "immediately" and "advisory_date" in fields:
        put("draft_effective_date", fields["advisory_date"]["value"], fields["draft_effective"]["snippet"],
            note="'effective immediately' read as the advisory date")
    # Supersedes: only what the text says about an earlier advisory or a scheduled step it replaces.
    for sn in sents:
        o = [x for x in re.findall(r"A-\d+-\d{4}", sn) if x != adv_id]
        if o and re.search(r"supersed|replac|postpone|cancel|amend|as announced|modif", sn, re.I):
            put("supersedes", o[0], sn)
            break
    else:
        fields["supersedes"] = {"value": None, "snippet": "", "note": "the text names no earlier advisory it replaces"}
    return fields


def main() -> int:
    today = datetime.now(timezone.utc).date()
    gauges, unavailable = {}, []
    advisories = None
    try:
        advisories = acp_advisories(today)
        print(f"  ok   acp advisories: {advisories['latest']['id']}")
    except Exception as e:  # noqa: BLE001 -- the gauges stand without it
        unavailable.append({"key": "acp_advisories", "reason": f"{type(e).__name__}: {e}"})
        print(f"  FAIL acp_advisories: {e}")
    for key, fn in (("gatun", lambda: gatun(today)), ("stlouis", stlouis), ("barge_stlouis", barge),
                    ("gulf_loadings", lambda: gulf_loadings(today)),
                    ("kaub", kaub), ("rosario", lambda: rosario(today)), ("manaus", lambda: manaus(today))):
        try:
            gauges[key] = fn()
            print(f"  ok   {key}: {gauges[key]['latest']}")
        except Exception as e:  # noqa: BLE001 -- one agency down must not blank the rest
            unavailable.append({"key": key, "reason": f"{type(e).__name__}: {e}"})
            print(f"  FAIL {key}: {e}")
    if not gauges:
        raise RuntimeError("no gauge reachable -- keeping the previous file")
    write_json("enso_gauges.json", {"gauges": gauges, "unavailable": unavailable, "acp_advisories": advisories},
               source="Panama Canal Authority; NOAA NWPS; USDA AMS AgTransport; WSV PEGELONLINE; INA Argentina; ANA Brazil",
               notes="Measured water levels behind the El Niño shipping lanes, each from the agency that owns the gauge.",
               status="ok" if not unavailable else "partial")
    return 0


if __name__ == "__main__":
    sys.exit(main())
