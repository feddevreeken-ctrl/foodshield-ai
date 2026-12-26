#!/usr/bin/env python3
"""build_crop_stress_history.py - what a wet, dry or hot stage did to each crop's yield in the past, and whether the
damage stayed (data/ref/crop_stress_history.json).

For every country and crop we watch, per harvest year:
  yield   FAOSTAT national yield, official figures only, per cent off its nine-year moving average.
  rain    NOAA PREC/L gauge rain (2.5 degrees, monthly) at the watched regions, weighted by crop area, ranked against the
          same months of the other years. 1961 on.
  heat    NOAA temperature condition index (TCI; low = hot for the place and week), same regions and weights. 1982 on.
Stage windows come from the crop calendar in whole months:
  planting = planting months; early = the two months after; middle = the third and second month before harvest starts;
  filling = the month before harvest; harvest = harvest months. Tree and ratoon crops: the twelve months before harvest in
  quarters (q4 = 12 to 10 months before ... q1 = 3 to 1 months before) and the year before that (lag year).
All countries of a crop are pooled. Test: mean standardised yield in the wettest (driest, hottest) fifth of seasons, and in the wettest and driest 7%, against
2,000 draws that shuffle the years for all countries at once, so neighbours that share weather are not counted as
independent. Benjamini-Hochberg over every crop, stage and side.
Memory: the same seasons split by vegetation (NOAA VHI) later in the season, at or above its median, or below. If yields
were normal whenever vegetation came back, the damage is one that heals.
Whole-country yields hide local losses, and irrigated or replanted fields are not separated. Evidence for the scoring
rules, not a forecast. Hand-run or monthly (numpy, scipy).
"""
from __future__ import annotations

import gzip
import json
import sys
from datetime import date, datetime, timezone

import numpy as np

import _crop_effect as CE
import _crop_regions as CR
import build_crop_effects as B
import build_crop_signals as BCS
import build_enso_model as M
import refresh_ew_weather as EW
from _common import DATA_DIR
from build_sst_composites import load_precl
from refresh_sat_rain import cell_of

OUT = DATA_DIR / "ref" / "crop_stress_history.json"
Y0, DRAWS, HUMID = 1961, 2000, 2.0
MIN_PAIRS, MIN_CASES = 3, 20
# side -> (reading, lowest rank, highest rank). "very" = the 1 in 14 the live rule flags (30-day SPI beyond 1.5)
SIDES = {"wet": ("rain", 0.8, 1), "dry": ("rain", 0, 0.2), "hot": ("heat", 0, 0.2), "very wet": ("rain", 0.93, 1), "very dry": ("rain", 0, 0.07)}


def back(m, k):
    return (m - 1 - k) % 12 + 1


def windows(cal):
    """{stage: [(month, years before the harvest year)]}"""
    h = 1 if cal.get("perennial") or not cal.get("plant") else cal["harvest"][0]
    if cal.get("perennial") or not cal.get("plant"):
        h = (cal.get("harvest") or [1])[0]

        def rel(k):
            return back(h, k), (0 if h - k >= 1 else 1 if h - k >= -11 else 2)
        return {"q4": [rel(k) for k in (12, 11, 10)], "q3": [rel(k) for k in (9, 8, 7)], "q2": [rel(k) for k in (6, 5, 4)],
                "q1": [rel(k) for k in (3, 2, 1)], "lag year": [rel(k) for k in range(13, 25)] if h > 1 else [rel(k) for k in range(13, 24)]}
    dorm = set(cal.get("dormant") or [])

    def yr(m):
        return m, (0 if m <= h else 1)
    pl, out = cal["plant"], {}
    out["planting"] = [yr(m) for m in pl]
    mid = [m for m in EW._months_between(pl[-1], h)[1:-1]]
    live = [m for m in mid if m not in dorm]
    out["early"] = [yr(m) for m in live[:2]]
    out["middle"] = [yr(back(h, k)) for k in (3, 2) if back(h, k) in live]
    out["filling"] = [yr(back(h, 1))] if back(h, 1) in live else []
    out["harvest"] = [(m, 0 if m >= h else -1) for m in cal["harvest"]]
    return {k: v for k, v in out.items() if v}


def ranks(x):
    """Rank 0-1 along years, NaN kept."""
    r = np.full(x.shape, np.nan)
    ok = ~np.isnan(x)
    if ok.sum() >= 20:
        r[ok] = (np.argsort(np.argsort(x[ok], kind="stable"), kind="stable") + 0.5) / ok.sum()
    return r


def main() -> int:
    cals = json.loads((DATA_DIR / "crop_calendars.json").read_text())["data"]
    veg = json.loads((DATA_DIR / "sat_vegetation.json").read_text())["data"]
    with gzip.open(DATA_DIR / "ref" / "sat_vhp_history.json.gz", "rt", encoding="utf-8") as fh:
        hist = json.load(fh)["series"]
    copies = BCS.SV.copies_for(veg, hist)
    shares = {**json.loads((DATA_DIR / "ref" / "ew_area_share.json").read_text())["rows"], **{r["id"]: r for r in CR.PLACED_ROWS}}
    us, fao = CR.us_shares(), M.load_faostat(B.ITEMS)
    rain, _la, _lo = load_precl()
    years = np.arange(Y0, date.today().year)
    pairs = {}
    seen = set()
    for t in [*EW.EW_POINTS, *CR.REGIONS]:
        if t[0] not in seen:
            seen.add(t[0])
            pairs.setdefault((t[2], t[1]), []).append(t)
    vcache = {}

    def vmonth(key, col):
        if (key, col) not in vcache:
            out = {}
            for r in hist[key]["rows"]:
                if r[col] is not None:
                    out.setdefault((r[0], CE._month(r[0], r[1])), []).append(r[col])
            vcache[(key, col)] = {k: sum(v) / len(v) for k, v in out.items()}
        return vcache[(key, col)]

    def series(get, regs, win):
        """Weighted mean of the regions' own year ranks over the window."""
        tot, wt = np.zeros(len(years)), np.zeros(len(years))
        for rid, w in regs:
            x = np.array([np.mean([get(rid, y - back_, m) for m, back_ in win]) for y in years], dtype=float)
            r = ranks(x)
            ok = ~np.isnan(r)
            tot[ok] += w * r[ok]
            wt[ok] += w
        full = sum(w for _r, w in regs)
        return ranks(np.where(wt >= 0.5 * full, tot / np.where(wt > 0, wt, 1), np.nan)) if full else np.full(len(years), np.nan)

    crops = {}
    for (crop, iso), regs in sorted(pairs.items()):
        def share(rid):
            x = us.get(rid) or shares.get(rid) or {}
            return x.get("weight") or x.get("share") or 0.01
        regs = sorted(regs, key=lambda t: -share(t[0]))
        cal = BCS.calendar(cals, iso, crop, regs[0][4], regs[0][5], regs[0][0])
        ys = (fao.get(iso) or {}).get(crop) or {}
        off = [y for y in sorted(ys) if ys[y].get("official") and ys[y].get("yield")]
        if not cal or len(off) < 20:
            continue
        ay, aa = M.detrend(off, [ys[y]["yield"] for y in off])
        an = dict(zip(ay, 100 * (np.exp(np.array(aa)) - 1)))
        anom = np.array([an.get(int(y), np.nan) for y in years])
        if np.isfinite(anom).sum() < 20:
            continue
        same = [t for t in regs if (BCS.calendar(cals, iso, crop, t[4], t[5], t[0]) or {}).get("plant") == cal.get("plant")]
        cells, vkeys = {}, {}
        for t in same:
            k = cell_of(t[4], t[5])
            cells[k] = cells.get(k, 0) + share(t[0])
            key = ((veg.get("regions") or {}).get(t[0]) or {}).get("series_key")
            if key and key not in copies and not key.endswith(":0") and (hist.get(key) or {}).get("rows"):
                vkeys[key] = vkeys.get(key, 0) + share(t[0])
        nan = float("nan")

        def grain(k, y, m):
            f = rain.get((int(y), m))
            return nan if f is None else f[k // 144, k % 144]
        sd = np.nanstd(anom)
        row = {"z": anom / sd, "pct": anom, "win": {}}
        wins = windows(cal)
        late = [m for k in (("middle", "filling") if "planting" in wins else ("q1",)) for m in wins.get(k, [])]
        row["vhi_late"] = series(lambda k, y, m: vmonth(k, 4).get((int(y), m), nan), list(vkeys.items()), late) if vkeys and late else np.full(len(years), nan)
        for st, win in wins.items():
            rr = series(grain, list(cells.items()), win)
            base = [np.mean([grain(k, y, m) for y in range(1991, 2021)]) for k in cells for m, _b in win]
            row["win"][st] = {"rain": rr, "humid": bool(np.nanmean(base) >= HUMID),
                              "heat": series(lambda k, y, m: vmonth(k, 3).get((int(y), m), nan), list(vkeys.items()), win) if vkeys else np.full(len(years), nan)}
        crops.setdefault(crop, {})[iso] = row

    rng = np.random.default_rng(1961)
    perms = np.array([rng.permutation(len(years)) for _ in range(DRAWS)])
    rows, ps = [], {}
    for crop, cs in crops.items():
        isos = sorted(cs)
        for st in sorted({s for i in isos for s in cs[i]["win"]}):
            have = [i for i in isos if st in cs[i]["win"]]
            for grp in ("all", "humid", "dry climate"):
                use = [i for i in have if grp == "all" or cs[i]["win"][st]["humid"] == (grp == "humid")]
                if len(use) < MIN_PAIRS or (grp != "all" and len(use) == len(have)):
                    continue
                z, pct, late = (np.array([cs[i][k] for i in use]) for k in ("z", "pct", "vhi_late"))
                for side, (var, lo, hi) in SIDES.items():
                    x = np.array([cs[i]["win"][st][var] for i in use])
                    mask = (x >= lo) & (x <= hi)
                    ok = mask & np.isfinite(z)
                    if ok.sum() < MIN_CASES:
                        continue
                    stat = z[ok].mean()
                    # per draw: the masked seasons read the yields of the shuffled years (year x year sums, then one lookup)
                    m, valid = mask.astype(float), np.isfinite(z).astype(float)
                    tot, cnt = m.T @ np.nan_to_num(z), m.T @ valid
                    t = np.arange(len(years))
                    null = tot[t, perms].sum(axis=1) / np.maximum(cnt[t, perms].sum(axis=1), 1)
                    r = {"crop": crop, "stage": st, "climate": grp, "side": side, "countries": len(use), "cases": int(ok.sum()),
                         "mean_pct": round(float(pct[ok].mean()), 1), "below_trend_pct": round(100 * float((pct[ok] < 0).mean())),
                         "loss5_pct": round(100 * float((pct[ok] < -5).mean())), "loss5_other_pct": round(100 * float((pct[~mask & np.isfinite(z)] < -5).mean())),
                         "z": round(float(stat), 3), "p": round(float((null <= stat).mean()), 4)}
                    if st in ("planting", "early", "q4", "q3", "q2"):
                        for nm, m2 in (("vegetation_back", late >= 0.5), ("vegetation_weak", late < 0.5)):
                            k2 = ok & m2
                            if k2.sum() >= 10:
                                r[nm] = {"cases": int(k2.sum()), "mean_pct": round(float(pct[k2].mean()), 1), "loss5_pct": round(100 * float((pct[k2] < -5).mean()))}
                    ps[len(rows)] = r["p"]
                    rows.append(r)
    q = B.bh(ps)
    for k, r in enumerate(rows):
        r["q"], r["harmful"] = q[k], bool(q[k] <= 0.10 and r["mean_pct"] < 0)
    OUT.write_text(json.dumps({"_meta": {"generated_at": datetime.now(timezone.utc).isoformat(), "method": __doc__.strip(), "tests": len(rows),
                                         "harmful": sum(r["harmful"] for r in rows)}, "rows": rows}, ensure_ascii=False, indent=0))
    print(f"[OK] {OUT.name}: {len(crops)} crops, {len(rows)} tests, {sum(r['harmful'] for r in rows)} harmful")
    for r in rows:
        if r["harmful"] or ("wet" in r["side"] and r["stage"] in ("planting", "early") and r["climate"] == "all"):
            print(("* " if r["harmful"] else "  ") + f"{r['crop']:14}{r['stage']:9}{r['side']:9}{r['climate']:12} n{r['cases']:4} mean {r['mean_pct']:6} loss>5%: {r['loss5_pct']} vs {r['loss5_other_pct']}  q {r['q']:.3f}",
                  "back", (r.get("vegetation_back") or {}).get("mean_pct"), "weak", (r.get("vegetation_weak") or {}).get("mean_pct"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
