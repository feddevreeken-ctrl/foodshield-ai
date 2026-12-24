#!/usr/bin/env python3
"""build_crop_effects.py - does a weak season in the satellite record mean a weak harvest? (data/ref/crop_effects.json)

For every country and crop with watched regions:
  link     the season index (scripts/_crop_effect.py) of every harvest year since 1982 against the national yield (FAOSTAT,
           official figures only), as per cent off its nine-year moving average. In the fifth of seasons with the weakest
           vegetation: how many ended below trend, the mean and the range. p_chance = how often a random fifth does as
           badly (5,000 draws, fixed seed). Benjamini-Hochberg over all pairs, q <= 0.10: linked. Otherwise the page says
           that no link is proven and gives no yield figure.
  cut      the same counts with the season known only up to a given month, and the index below which it was in that fifth.
  output   production (FAOSTAT, mean of the last three years) and its share of the world.
  buyers   who bought it, and how much of their imports that was (FAOSTAT trade matrix, data/tm/*.json).
It describes past seasons. It is not a yield forecast. Run monthly by .github/workflows/rebuild-models.yml.
"""
from __future__ import annotations

import gzip
import json
import sys
from datetime import date, datetime, timezone

import numpy as np

import _crop_effect as CE
import _crop_regions as CR
import build_crop_signals as BCS
import build_enso_model as M
import refresh_ew_weather as EW
from _common import DATA_DIR

OUT = DATA_DIR / "ref" / "crop_effects.json"
ITEMS = {**M.ITEMS, "Potatoes": "potatoes", "Sunflower seed": "sunflower", "Rape or colza seed": "rapeseed", "Sugar beet": "sugar_beet",
         "Rye": "rye", "Oats": "oats", "Peas, dry": "peas", "Chick peas, dry": "chickpeas", "Lentils, dry": "lentils",
         "Cow peas, dry": "cowpeas", "Yams": "yams", "Sweet potatoes": "sweet_potatoes", "Bananas": "bananas",
         "Plantains and cooking bananas": "plantains"}
TRADE = CE.TRADE
MIN_SEASONS, DRAWS, Q_CUT = 20, 5000, 0.10


def low_fifth(idx, anom, rng):
    """Counts for the fifth of seasons with the lowest index: dict or None under MIN_SEASONS."""
    n = len(idx)
    if n < MIN_SEASONS:
        return None
    idx, anom = np.array(idx), np.array(anom)
    k = max(4, round(n / 5))
    low = np.argsort(idx, kind="stable")[:k]
    a = anom[low]
    draws = anom[np.argpartition(rng.random((DRAWS, n)), k, axis=1)[:, :k]].mean(axis=1)
    return {"n": n, "low_n": k, "below": int((a < 0).sum()), "mean_pct": round(float(a.mean()), 1), "min_pct": round(float(a.min()), 1),
            "max_pct": round(float(a.max()), 1), "p_chance": round(float((draws <= a.mean()).mean()), 4),
            "threshold": round(float(idx[low].max()), 1)}


def bh(ps):
    """Benjamini-Hochberg q per key."""
    order, q, last = sorted(ps, key=ps.get), {}, 1.0
    for rank in range(len(order), 0, -1):
        key = order[rank - 1]
        last = min(last, ps[key] * len(order) / rank)
        q[key] = round(last, 4)
    return q


def buyers(iso, crop, cache):
    if crop not in TRADE:
        return None
    prod, covers = TRADE[crop]

    def tm(i):
        if i not in cache:
            try:
                cache[i] = json.loads((DATA_DIR / "tm" / f"{i}.json").read_text())["data"]
            except (OSError, ValueError, KeyError):
                cache[i] = {}
        return cache[i]
    e = (tm(iso).get("exp") or {}).get(prod)
    if not e or not e.get("t"):
        return None
    top = []
    for p in e.get("partners") or []:
        total = ((tm(p["iso"]).get("imp") or {}).get(prod) or {}).get("t")
        top.append({"iso": p["iso"], "t": p["t"], "share_pct": p.get("share_pct"),
                    "need_pct": round(min(100.0, 100 * p["t"] / total), 1) if total else None})
    return {"year": e.get("year"), "t": e["t"], "covers": covers, "top": top[:5]}


def sellers(iso, crop):
    """What the country buys of the same product, latest FAOSTAT trade-matrix year: total and its main sellers."""
    if crop not in TRADE:
        return None
    try:
        m = (json.loads((DATA_DIR / "tm" / f"{iso}.json").read_text())["data"].get("imp") or {}).get(TRADE[crop][0])
    except (OSError, ValueError, KeyError):
        return None
    if not m or not m.get("t"):
        return None
    return {"year": m.get("year"), "t": m["t"], "top": [{"iso": p["iso"], "t": p["t"], "share_pct": p.get("share_pct")} for p in (m.get("partners") or [])[:3]]}


def main() -> int:
    cals = json.loads((DATA_DIR / "crop_calendars.json").read_text())["data"]
    veg = json.loads((DATA_DIR / "sat_vegetation.json").read_text())["data"]
    with gzip.open(DATA_DIR / "ref" / "sat_vhp_history.json.gz", "rt", encoding="utf-8") as fh:
        hist = json.load(fh)["series"]
    copies = BCS.SV.copies_for(veg, hist)
    shares = {**json.loads((DATA_DIR / "ref" / "ew_area_share.json").read_text())["rows"], **{r["id"]: r for r in CR.PLACED_ROWS}}
    us = CR.us_shares()
    fao = M.load_faostat(ITEMS)
    world: dict = {}
    for iso, crops in fao.items():
        if len(iso) == 3 and iso != "WLD":
            for crop, ys in crops.items():
                for y, v in ys.items():
                    if v.get("prod"):
                        world.setdefault(crop, {}).setdefault(y, {})[iso] = v["prod"]
    pairs: dict = {}
    seen = set()
    for t in [*EW.EW_POINTS, *CR.REGIONS]:
        if t[0] not in seen:
            seen.add(t[0])
            pairs.setdefault((t[1], t[2]), []).append(t)
    months_cache, tm_cache, rows, ps = {}, {}, {}, {}
    this_year = date.today().year
    for (iso, crop), regs in sorted(pairs.items()):
        row: dict = {}
        ys = (fao.get(iso) or {}).get(crop) or {}
        last = sorted(y for y, v in ys.items() if v.get("prod"))[-3:]
        if last:
            row["output"] = {"t": round(sum(ys[y]["prod"] for y in last) / len(last)), "years": [last[0], last[-1]],
                             "world_pct": round(100 * float(np.mean([ys[y]["prod"] / sum(world[crop][y].values()) for y in last])), 2)}
        row["buyers"] = buyers(iso, crop, tm_cache)
        row["sellers"] = sellers(iso, crop)
        # the region with the most area sets the calendar; every region of that calendar feeds the index
        def share(rid):
            return (us.get(rid) or shares.get(rid) or {}).get("share") or 0.01
        regs = sorted(regs, key=lambda t: -share(t[0]))
        cal = BCS.calendar(cals, iso, crop, regs[0][4], regs[0][5], regs[0][0])
        if cal:
            series, used = [], set()
            for t in regs:
                c2 = BCS.calendar(cals, iso, crop, t[4], t[5], t[0])
                key = ((veg.get("regions") or {}).get(t[0]) or {}).get("series_key")
                if not key or key in copies or key.endswith(":0") or key in used or not (hist.get(key) or {}).get("rows") \
                        or (c2 or {}).get("plant") != cal.get("plant"):
                    continue
                used.add(key)
                if key not in months_cache:
                    months_cache[key] = CE.by_month(hist[key]["rows"])
                series.append((months_cache[key], share(t[0])))
                row.setdefault("series", []).append([key, round(share(t[0]), 4)])
            months = CE.grow_months(cal, EW._months_between)
            h1 = 12 if cal.get("perennial") else cal["harvest"][0]
            off = [y for y in sorted(ys) if ys[y].get("official") and ys[y].get("yield")]
            ay, aa = M.detrend(off, [ys[y]["yield"] for y in off]) if len(off) >= MIN_SEASONS else ([], [])
            anom = {y: 100 * (float(np.exp(a)) - 1) for y, a in zip(ay, aa) if 1982 <= y < this_year}

            def fit(upto):
                got = [(CE.season_index(series, months, h1, y, upto), a) for y, a in anom.items()]
                got = [g for g in got if g[0] is not None]
                return low_fifth([g[0] for g in got], [g[1] for g in got], np.random.default_rng(1982))
            full = fit(None) if series and anom else None
            row["months"], row["harvest_first"], row["perennial"] = months, h1, bool(cal.get("perennial"))
            if full:
                row["link"] = {**full, "years": [min(anom), max(anom)], "regions": len(series)}
                row["cut"] = {str(m): c for m in months[:-1] if (c := fit(m))}
                ps[(iso, crop)] = full["p_chance"]
            else:
                row["no_link"] = ("no province vegetation series yet" if not series else
                                  f"under {MIN_SEASONS} seasons with an official yield and a satellite reading")
        rows[f"{iso}|{crop}"] = row
    for k, q in bh(ps).items():
        lk = rows["|".join(k)]["link"]
        lk["q"], lk["linked"] = q, bool(q <= Q_CUT and lk["mean_pct"] < 0)
    if len(ps) < 50:
        print(f"[FAIL] only {len(ps)} pairs could be tested; {OUT.name} left as it was")
        return 1
    tmp = OUT.with_suffix(".json.tmp")
    tmp.write_text(json.dumps({"_meta": {"generated_at": datetime.now(timezone.utc).isoformat(), "method": __doc__.strip(),
                                         "sources": ["NOAA STAR Vegetation Health", "FAOSTAT QCL (yield, production)", "FAOSTAT Detailed Trade Matrix"],
                                         "tested": len(ps), "linked": sum(rows["|".join(k)]["link"]["linked"] for k in ps)}, "rows": rows},
                              ensure_ascii=False, separators=(",", ":")))
    tmp.replace(OUT)
    good = sorted((k for k in ps if rows["|".join(k)]["link"]["linked"]), key=lambda k: rows["|".join(k)]["link"]["mean_pct"])
    print(f"[OK] {OUT.name}: {len(rows)} pairs, {len(ps)} tested, {len(good)} linked")
    for k in good[:40]:
        x = rows["|".join(k)]["link"]
        print(f"  {k[0]} {k[1]}: {x['below']} of {x['low_n']} below trend, mean {x['mean_pct']}% ({x['min_pct']} to {x['max_pct']}), p {x['p_chance']}, n {x['n']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
