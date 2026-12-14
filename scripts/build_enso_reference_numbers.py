#!/usr/bin/env python3
"""Refresh the machine-fetchable numbers inside the two curated El Niño text files (no network; runs before the outlook).

data/enso_econ.json and data/enso_regions.json are literature and analysis transcribed by hand, with a review window
(pipeline_dag.CURATED). Most of their numbers are historical or quoted from a dated publication and stay as written.
Three kinds of number in them are published as data that this repo already collects, and are refreshed here every run:

  enso_econ ffpi.series[].nominal   annual mean of FAO's monthly nominal Food Price Index for each El Niño peak year,
                                    from FAO's CSV (data/fao_ffpi.json annual_nominal). The real index is not in that
                                    CSV and stays transcribed.
  enso_econ local.cases (FAO sugar  a closing sentence with the newest month of the FAO Food Price Index, the sugar
  and vegetable oil case)           and vegetable oil sub-indices and their month-on-month change (data/fao_ffpi.json).
                                    The dated FAO commentary before it is narrative and stays dated.
  enso_regions regions[].quantified a closing sentence with the observed rain of the last two complete months over the
                                    region's crop belt: CPC gauges, CHIRPS where gauges are sparse (data/rain_months.json),
                                    weighted by MIRCA2000 crop area (data/ref/crop_area_2p5.json.gz), median and coverage.

Each auto sentence starts with a fixed marker and is replaced whole on the next run. _meta.generated_at (the date a
person last reviewed the prose, which the review window reads) is never touched; _meta.numbers_refreshed_at is.
"""
from __future__ import annotations

import gzip
import json
import re
from datetime import datetime, timezone

from _common import DATA_DIR, _stamp_kept, load_input
import _inplace

FFPI_MARK = " Latest FAO index data (refreshed automatically"
RAIN_MARK = " Measured rain (refreshed automatically"
MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
FFPI_MAX_LAG_MONTHS = 3   # FAO publishes the index early each month for the month before; older than this is not "latest"
CROP_WORD = {"maize": "maize", "wheat": "wheat", "rice": "rice", "soy": "soy", "sorghum": "sorghum", "millet": "millet",
             "oil_palm": "oil palm", "pulses": "beans and pulses"}


def _env(name):
    p = DATA_DIR / name
    if not p.exists():
        return {}, {}
    env = json.loads(p.read_text())
    return env.get("data", env) or {}, env.get("_meta") or {}


def _month_label(tok):
    y, m = tok.split("-")[:2]
    return f"{MON[int(m) - 1]} {y}"


def _month_index(tok):
    y, m = str(tok).split("-")[:2]
    return int(y) * 12 + int(m) - 1


def _strip(text, mark):
    i = text.find(mark)
    return text[:i] if i >= 0 else text


def refresh_econ(ffpi, ffpi_meta, now) -> dict:
    path = DATA_DIR / "enso_econ.json"
    doc, style = _inplace.load(path)
    d, out = doc["data"], {"ffpi_years": 0, "ffpi_case": False}
    annual = ffpi.get("annual_nominal") or {}
    collected = str(ffpi_meta.get("generated_at") or "")[:10]
    for row in (d.get("ffpi") or {}).get("series") or []:
        a = annual.get(str(row.get("year")))
        if a and a.get("months") == 12:
            row["nominal"] = a["fpi"]
            out["ffpi_years"] += 1
    if out["ffpi_years"]:
        d["ffpi"]["nominal_source"] = (f"Nominal values: annual mean of FAO's monthly nominal index, computed from FAO's Food Price Index "
                                       f"CSV (collected {collected}) every cron run, so FAO revisions carry through. Real values: "
                                       f"transcribed from FAO's real-index table, which is not in that CSV.")
    s = ffpi.get("series") or []
    case = next((c for c in (d.get("local") or {}).get("cases") or [] if "sugar" in str(c.get("place", "")).lower()), None)
    if case and s and isinstance(s[-1].get("fpi"), (int, float)):
        b = s[-1]
        lag = _month_index(now[:7]) - _month_index(b["month"])
        if lag > FFPI_MAX_LAG_MONTHS:
            raise RuntimeError(f"fao_ffpi.json latest month {b['month']} is {lag} months old")
        # month on month only against the month directly before; a gap in the series gives no change, not a wrong one
        a = s[-2] if len(s) >= 2 and _month_index(b["month"]) - _month_index(s[-2].get("month", "0-1")) == 1 else {}
        pct = lambda k: (b[k] - a[k]) / a[k] * 100 if isinstance(a.get(k), (int, float)) and a[k] and isinstance(b.get(k), (int, float)) else None
        mom = f" ({pct('fpi'):+.1f}% month on month)" if pct("fpi") is not None else " (previous month not in the series, no change shown)"
        bits = [f"{_month_label(b['month'])} Food Price Index {b['fpi']:.1f} points{mom}"]
        if pct("sugar") is not None:
            bits.append(f"sugar index {b['sugar']:.1f} ({pct('sugar'):+.1f}%)")
        if pct("oils") is not None:
            bits.append(f"vegetable oil index {b['oils']:.1f} ({pct('oils'):+.1f}%)")
        case["note"] = (_strip(case.get("note", ""), FFPI_MARK) + FFPI_MARK +
                        f" from FAO's Food Price Index CSV, collected {collected}): " + "; ".join(bits) +
                        ". Observed index levels only; FAO's own reasons for the change are in the dated releases above.")
        out["ffpi_case"] = True
    m = doc["_meta"]
    m.pop("kept_last_good", None)
    m["numbers_refreshed_at"] = now
    m["numbers_refreshed"] = ("ffpi.series[].nominal and the closing 'Latest FAO index data' sentence of the sugar and vegetable "
                              "oil case, by scripts/build_enso_reference_numbers.py every cron run; everything else is curated "
                              "and dated by generated_at")
    _inplace.save(path, doc, style)
    return out


def _belt_weights(region):
    tot = sum(c["ha"] for c in region["crops"].values()) or 1
    w = {}
    for c in region["crops"].values():
        sh = c["ha"] / tot
        for idx, wt in c["cells"]:
            w[idx] = w.get(idx, 0.0) + wt * sh
    return w


def _month_reading(month, w):
    """Crop-area-weighted median percent anomaly of one month and the crop-area share with a reading."""
    cpc = (month.get("cpc") or {}).get("anom") or []
    fill = month.get("fill") or {}
    fmap = dict(zip(fill.get("cells") or [], fill.get("anom") or []))
    vals, cover = [], 0.0
    for idx, wt in w.items():
        v = cpc[idx] if idx < len(cpc) else None
        if v is None:
            v = fmap.get(idx)
        if v is None:
            continue
        vals.append((v, wt))
        cover += wt
    if not vals:
        return None, 0.0
    vals.sort()
    cum = 0.0
    for v, wt in vals:
        cum += wt
        if cum >= cover / 2:
            return v, cover
    return vals[-1][0], cover


def refresh_regions(rain, rain_meta, now) -> dict:
    path = DATA_DIR / "enso_regions.json"
    doc, style = _inplace.load(path)
    crop = json.loads(gzip.open(DATA_DIR / "ref" / "crop_area_2p5.json.gz").read())["regions"]
    months = (rain.get("months") or [])[-2:]
    collected = str(rain_meta.get("generated_at") or "")[:10]
    n = 0
    for r in doc["data"]["regions"]:
        q = _strip(r.get("quantified") or "", RAIN_MARK)
        c = crop.get(r.get("id"))
        if not c or not months:
            r["quantified"] = q
            continue
        w = _belt_weights(c)
        parts = []
        for mo in months:
            v, cover = _month_reading(mo, w)
            season = r.get("rain_season_months")
            off = season and int(mo["month"][5:7]) not in season
            lab = _month_label(mo["month"])
            if v is None or cover < 0.5:
                parts.append(f"{lab} too few readings ({cover:.0%} of the crop area)")
            else:
                parts.append(f"{lab} {v:+d}% against 1991-2020 ({cover:.0%} of the crop area read{', outside the main rain season' if off else ''})")
        crops = ", ".join(CROP_WORD.get(k, k) for k in c["crops"])
        r["quantified"] = (q + RAIN_MARK + f" from NOAA CPC gauges, with CHIRPS where gauges are sparse, collected {collected}; "
                           f"crop-area-weighted median over the {crops} belt): " + "; ".join(parts) + ".")
        n += 1
    m = doc["_meta"]
    m.pop("kept_last_good", None)
    m["numbers_refreshed_at"] = now
    m["numbers_refreshed"] = ("the closing 'Measured rain' sentence of each region's `quantified`, by "
                              "scripts/build_enso_reference_numbers.py every cron run; everything before it is curated and "
                              "dated by generated_at")
    _inplace.save(path, doc, style)
    return {"regions_with_measured_rain": n, "months": [mo["month"] for mo in months]}


def _input(name):
    """(data, meta, problem) for an input; problem when it is missing, unreadable, kept from an earlier run or empty."""
    data, meta, problem = load_input(name)
    if problem is None and not data:
        problem = "empty"
    if problem == "kept_last_good":
        problem = f"kept_last_good ({((meta.get('kept_last_good') or {}).get('reason') or '')[:120]})"
    return (data if isinstance(data, dict) else {}), meta, problem


def main():
    """Refresh each file whose input is healthy. A missing, kept or empty input (or an FFPI month too old) leaves that
    file's numbers as they were, marks it _meta.kept_last_good and fails the step (raise), instead of printing
    "skipped" and reporting success. Returns None: safe_run reads a truthy int (True included) as failure."""
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    failed = {}
    for out, name, fn in (("enso_econ.json", "fao_ffpi.json", refresh_econ), ("enso_regions.json", "rain_months.json", refresh_regions)):
        data, meta, problem = _input(name)
        if problem:
            failed[out] = f"{name} {problem}"
            continue
        try:
            print(f"[OK] {out} {fn(data, meta, now)}")
        except RuntimeError as e:
            failed[out] = str(e)
    for out, why in failed.items():
        _stamp_kept(out, why)
    if failed:
        raise RuntimeError("; ".join(f"{k}: {v}" for k, v in failed.items()) + "; keeping the last good numbers")


if __name__ == "__main__":
    main()
