#!/usr/bin/env python3
"""build_perennial_test.py - hand-run: did a water shortage in the months that set the harvest mean a poor harvest?
Writes data/ref/perennial_test.json (read by _perennial_stress.py).

PLAN, WRITTEN BEFORE THE FIRST RUN (26 Dec 2026)
  yield     FAOSTAT national yield, official figures only (flag A), per cent off its nine-year moving average. Poor = 10% or more below.
  reading   for each watched region the shortage of _perennial_stress over the lag of its crop, for the harvest FAOSTAT books in that
            year; its step by the same lines as the live rule (WATCH, MONITOR). A country counts as Monitor when regions with at least
            half of the watched crop area are at Monitor, as Watch or worse when half are at Watch or Monitor.
  lags      only those in perennial_calendar.json, taken from the literature. No other lag is tried. Oil palm has three; the first
            (4 to 10 months, the strongest in the CIRAD model) decides, the other two are reported.
  left out  regions where local rain is not scored (irrigated), and coffee and sugarcane in countries without cited harvest months.
  choose    on harvests to 2012. A crop is supported when Monitor has 20 or more cases, its poor rate is at least 1.5 times the usual
            rate of the same countries and the 90% range of the difference (years drawn 2,000 times, all countries together) is above 0.
  check     once, on 2013-2024: 10 or more cases and a poor rate above usual. Both must hold. Otherwise the crop stops at Monitor.
Usage: FOODSHIELD_CACHE=<folder with faostat_qcl.zip> python3 scripts/build_perennial_test.py
"""
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import _crop_regions as CR  # noqa: E402
import _perennial_stress as PS  # noqa: E402
import build_crop_effects as B  # noqa: E402
import build_enso_model as M  # noqa: E402
import refresh_ew_weather as EW  # noqa: E402

YEARS, SPLIT, POOR, DRAWS, MAIN_WEIGHT = range(1983, 2025), 2012, -10.0, 2000, 0.8   # ICCO: the mid-crop is 15-20% of the African harvest


def targets(rules, cal, y):
    """[(first deciding month, last deciding month, weight)] for the harvest FAOSTAT books in year y."""
    lo, hi = rules["lag"]
    main, mid = cal.get("main") or [], cal.get("mid") or []

    def months(run, start):
        return [start * 12 + run[0] - 1 + i for i in range(len(run))]
    if main:
        start = y - 1 if main[0] > main[-1] and cal["faostat_year"] == "end" else y
        first = months(main, start)
        if PS.seasonal(rules, cal):
            return [(first[0] - hi, first[0] - lo, 1.0)]
        out = [(t - hi, t - lo, (MAIN_WEIGHT if mid else 1.0) / len(first)) for t in first]
        second = months(mid, y - 1 if mid[0] > mid[-1] else y) if mid else []
        return out + [(t - hi, t - lo, (1 - MAIN_WEIGHT) / len(second)) for t in second]
    return [(y * 12 + m - hi, y * 12 + m - lo, 1 / 12) for m in range(12)]


def season_reading(miss, need, rules, cal):
    """{year: step} of one region."""
    def total(v, y):
        s = [(PS._sum(v, a, b), w) for a, b, w in targets(rules, cal, y)]
        return None if any(x is None for x, _w in s) else sum(x * w for x, w in s)
    got = {y: (d, total(need, y)) for y in YEARS if (d := total(miss, y)) is not None}
    past = sorted(got[y][0] for y in PS.BASE if y in got)
    if len(past) < 25:
        return {}
    usual = past[len(past) // 2]
    return {y: PS.step({"rank": (sum(x > d for x in past) + 0.5 * sum(x == d for x in past)) / len(past), "extra": (d - usual) / n if n else 0}) for y, (d, n) in got.items()}


def country_rows(crop, refs, fao, us, shares, lag=None, soil=None):
    """[(iso, year, yield anomaly %, share of area at Watch or worse, at Monitor)]"""
    doc, store = refs["calendar"], refs["water"]
    if soil:
        doc = {**doc, "soil_mm_per_m": soil}
    by, seen, rows = {}, set(), []
    for t in [*EW.EW_POINTS, *CR.REGIONS]:
        if t[2] == crop and t[0] not in seen and t[0] in store["regions"]:
            seen.add(t[0])
            by.setdefault(t[1], []).append(t)
    for iso, regs in sorted(by.items()):
        ys = (fao.get(iso) or {}).get(crop) or {}
        off = [y for y in sorted(ys) if ys[y].get("official") and ys[y].get("yield")]
        if len(off) < 15:
            continue
        an = dict(zip(*M.detrend(off, [ys[y]["yield"] for y in off])))
        tot, watch, monitor = {}, {}, {}
        for rid, _i, _c, _a, la, *_ in regs:
            cal = PS.entry(doc, crop, iso, rid, la)
            rules = PS.crop_rules(doc, crop, cal)
            if lag:
                rules["lag"] = rules[lag]
            if rules["lag_from"] == "harvest_start" and not cal.get("main"):
                continue
            row = store["regions"][rid]
            miss, need = PS.shortage(store["rain"][str(row["cell"])], row["et0"], rules)
            if PS.watered(doc, crop, iso, row.get("irrigated"), PS.normal_share_missed(miss, need), rid):
                continue
            x = us.get(rid) or shares.get(rid) or {}
            w = x.get("weight") or x.get("share") or 0.01
            for y, s in season_reading(miss, need, rules, cal).items():
                tot[y] = tot.get(y, 0) + w
                watch[y] = watch.get(y, 0) + w * (s >= 1)
                monitor[y] = monitor.get(y, 0) + w * (s >= 2)
        rows += [(iso, y, 100 * (float(np.exp(an[y])) - 1), watch[y] / tot[y], monitor[y] / tot[y]) for y in YEARS if y in an and y in tot]
    return rows


def score(rows, pick, a, b, rng):
    rows = [r for r in rows if a <= r[1] <= b]
    hit = [r for r in rows if pick(r)]
    if not hit:
        return {"cases": 0, "seasons": len(rows)}
    usual = {i: np.mean([r[2] <= POOR for r in rows if r[0] == i]) for i in {r[0] for r in rows}}
    years = sorted({r[1] for r in rows})
    per = {y: ([r[2] <= POOR for r in hit if r[1] == y], [usual[r[0]] for r in hit if r[1] == y]) for y in years}
    diff = []
    for d in rng.integers(0, len(years), (DRAWS, len(years))):
        n = sum(len(per[years[i]][0]) for i in d)
        if n:
            diff.append(100 * sum(sum(per[years[i]][0]) - sum(per[years[i]][1]) for i in d) / n)
    lo, hi = np.percentile(diff, [5, 95])
    return {"cases": len(hit), "seasons": len(rows), "years_hit": len({r[1] for r in hit}), "poor_pct": round(100 * np.mean([r[2] <= POOR for r in hit])),
            "usual_pct": round(100 * np.mean([usual[r[0]] for r in hit])), "diff_90": [round(float(lo)), round(float(hi))],
            "mean_yield_pct": round(float(np.mean([r[2] for r in hit])), 1), "other_mean_pct": round(float(np.mean([r[2] for r in rows if not pick(r)] or [0])), 1)}


def main():
    refs = PS.load()
    fao, us = M.load_faostat(B.ITEMS), CR.us_shares()
    shares = {**json.loads((PS.REF / "ew_area_share.json").read_text())["rows"], **{r["id"]: r for r in CR.PLACED_ROWS}}
    rng = np.random.default_rng(1)
    monitor, watch = (lambda r: r[4] >= 0.5), (lambda r: r[3] >= 0.5)
    rows, supported = {}, []
    variants = [(c, "lag", None) for c in PS.CROPS] + [("palm_oil", "lag2", None), ("palm_oil", "lag3", None)] + [(c, "lag", s) for c in PS.CROPS for s in (80, 180)]
    for crop, lag, soil in variants:
        r = country_rows(crop, refs, fao, us, shares, None if lag == "lag" else lag, soil)
        res = {f"{n}_{p}": score(r, f, a, b, rng) for n, f in (("monitor", monitor), ("watch", watch)) for p, a, b in (("to_2012", 1983, SPLIT), ("from_2013", SPLIT + 1, 2024))}
        res["countries"] = sorted({x[0] for x in r})
        key = crop + ("" if lag == "lag" else f" {lag}") + (f" soil {soil}" if soil else "")
        x, y = res["monitor_to_2012"], res["monitor_from_2013"]
        if key == crop and x["cases"] >= 20 and x["poor_pct"] >= 1.5 * x["usual_pct"] and x["diff_90"][0] > 0 and y["cases"] >= 10 and y["poor_pct"] > y["usual_pct"]:
            supported.append(crop)
        rows[key] = res
        print(key, len(res["countries"]), "\n   monitor", x, "\n          ", y, "\n   watch  ", res["watch_to_2012"], "\n          ", res["watch_from_2013"])
    (PS.REF / "perennial_test.json").write_text(json.dumps({"built": "2026-12-26", "method": __doc__.split("Usage")[0].strip(), "source": "FAOSTAT national yields; CHIRPS v3 rain; NASA POWER",
                                                          "source_url": "https://www.fao.org/faostat/en/#data/QCL", "supported": supported, "rows": rows}, indent=1))
    print("supported:", supported)


if __name__ == "__main__":
    main()
