"""Hand-run (once a year, when a new harvest year is in the statistics): fit and test the chance of a poor harvest.

Usage: python3 scripts/build_harvest_chance.py <folder with yields.csv and map.csv>
yields.csv holds official harvest yields per state or province (iso, admin1_code, crop, season, harvest_year, yield_t_ha), map.csv the
growing region each belongs to. A harvest is poor when its yield ends more than 10% below the region's own running trend (the year
itself left out). Every tested year is predicted by a model that never saw it: blocks of six years with a free year on each side,
and, stricter, 2013-2024 from earlier years only, with the crops also chosen on earlier years only. A chance is shown only for
crops whose skill and whose flags both beat the usual rate in 95% of resampled histories, and not in countries without skill.
Output: data/ref/harvest_chance.json.gz, read by build_crop_signals.py. The page never fetches it."""
import collections
import csv
import gzip
import json
import math
import sys
from datetime import date, timedelta
from pathlib import Path

import numpy as np

import _crop_stress as CS
import _harvest_chance as H
import build_crop_signals as BCS
import refresh_ew_weather as EW
from _common import DATA_DIR

OUT = DATA_DIR / "ref" / "harvest_chance.json.gz"
POOR, FIRST, LAST, SPLIT = -10, 1983, 2024, 2012
PULL = 40
MIN_ROWS, MIN_FLAGS, FLAG = 300, 20, 0.36   # rows of the 1- and 2-month tests together


def off_trend(years, values):
    """Percent off a running trend: local linear on log yield, tricube over 11 years, the year itself left out."""
    y, v, out = np.array(years, float), np.log(values), []
    for i in range(len(y)):
        w = np.clip(1 - (abs(y - y[i]) / 12) ** 3, 0, 1) ** 3
        w[i] = 0
        if (w > 0).sum() < 8:
            out.append(None)
            continue
        a = np.c_[np.ones(len(y)), y - y[i]] * np.sqrt(w)[:, None]
        b = np.linalg.lstsq(a, v * np.sqrt(w), rcond=None)[0]
        out.append(100 * (math.exp(v[i] - b[0]) - 1))
    return out


def drop_copies(raw):
    """Where two places carry the same yield in ten or more years and in 40% of the years they share, one is a copy (Warrap in South
    Sudan holds South Kordofan's figures). The same years are taken out of the shorter record. Returns [(copy, original, years)]."""
    by, found = collections.defaultdict(list), []
    for k in sorted(raw):
        by[k[2]].append(k)
    for ks in by.values():
        for i, a in enumerate(ks):
            for b in ks[i + 1:]:
                both = raw[a].keys() & raw[b].keys()
                same = [y for y in both if raw[a][y] == raw[b][y]]
                if len(same) >= 10 and len(same) >= 0.4 * len(both):
                    short, long = sorted((a, b), key=lambda k: len(raw[k]))
                    found.append((short, long, sorted(same)))
    for short, _long, same in found:
        for y in same:
            raw[short].pop(y, None)
    return found


def yields(folder, upto=LAST):
    """{region: {year: % off trend}}; `upto` leaves later harvests out of the trend as well."""
    raw, area, out, seen = collections.defaultdict(dict), {}, {}, set()
    with open(folder / "yields.csv", newline="") as fh:
        for r in csv.DictReader(fh):
            v, key, y = float(r["yield_t_ha"] or 0), (r["iso"], r["admin1_code"], r["crop"], r["season"]), int(r["harvest_year"])
            if v > 0 and y <= upto:
                raw[key][y], area[key, y] = v, r["area_ha"]
    for key, d in raw.items():   # the same yield on the same area a year later is last year's figure carried forward, not a harvest
        for y in [y for y in d if d.get(y - 1) == d[y] and area[key, y] and area[key, y] == area.get((key, y - 1))]:   # listed first, then deleted
            del d[y]
    with open(folder / "map.csv", newline="") as fh:
        mapped = list(csv.DictReader(fh))
    drop_copies({k: raw[k] for k in {(m["iso"], m["admin1_code"], m["crop"], m["season"]) for m in mapped} if k in raw})
    for m in mapped:
        key = (m["iso"], m["admin1_code"], m["crop"], m["season"])
        d = raw.get(key) or {}
        if len(d) < 15 or key in seen:   # two regions in one province share one record: it is counted once
            continue
        seen.add(key)
        ys = sorted(d)
        # a harvest far above trend is a good one: leaving it out made poor harvests look more usual than they were
        out[m["region_id"]] = {y: min(a, 150.0) for y, a in zip(ys, off_trend(ys, [d[y] for y in ys])) if a is not None and FIRST <= y <= LAST}
    return out


def sensitive(cal):
    return {m for m in range(1, 13) if CS.stage_of(cal, m, EW._months_between) in ("middle", "filling")}


def rows_for(lead, regs, ys, cals, series, key_of, upto=2020):
    out, cache = [], {}
    for r in regs:
        crop = "corn" if r["crop"] == "maize" else r["crop"]
        cal, k = BCS.calendar(cals, r["iso"], crop, r["lat"], r["lon"], r["id"]), key_of(r)
        if r["id"] not in ys or not cal or cal["perennial"] or not k:
            continue
        if k not in cache:
            cache[k] = H.anomalies(series[k]["rows"], upto)
        sens = sensitive(cal)
        for y, v in ys[r["id"]].items():
            ms = H.months(cal, y, lead)
            x = H.reading(cache[k], ms, sens) if ms and ms[0][0] >= 1982 else None
            if x:
                out.append((x[0], x[1], v, y, crop, r["id"], r["iso"]))
    return [np.array([d[i] for d in out]) for i in range(7)]


def usual_chance(y, crop, reg, tr):
    """The usual share of poor harvests per region, pulled to its crop by 40 seasons, and per crop, pulled to all. A place has about 30
    seasons on file, too few to stand alone: with a pull of 10 seasons its own share foretold later harvests worse (1983-2012 test)."""
    m = y[tr].mean()
    c = {k: (y[tr & (crop == k)].sum() + 20 * m) / ((tr & (crop == k)).sum() + 20) for k in set(crop)}
    r = {k: (y[tr & (reg == k)].sum() + PULL * c[crop[reg == k][0]]) / ((tr & (reg == k)).sum() + PULL) for k in set(reg)}
    return r, c


def predict(d, te, tr):
    f, t, v, _yr, crop, reg, _iso = d
    y = v < POOR
    r, _c = usual_chance(y, crop, reg, tr)
    u = np.array([r[k] for k in reg])
    p = H.prob(H.fit(H.design(f[tr], u[tr]), y[tr].astype(float)), H.design(f[te], u[te]))
    like, at = p.copy(), np.where(te)[0]
    for k in set(crop[te]):
        b = np.where(tr & (crop == k))[0]
        if len(b) >= 120:
            for i in np.where(crop[te] == k)[0]:
                like[i] = H.like_chance(y[b][H.nearest(t[at[i]], t[b])], y[b].mean())
    return H.blend(p, like), y[te], u[te], d[3][te], crop[te], d[6][te], v[te].astype(float), f[te][:, 1].astype(float)


def test(d, first, last):
    """Blocks of six years, a free year on each side."""
    yr, parts = d[3], []
    for a in range(first, last + 1, 6):
        te = (yr >= a) & (yr < a + 6) & (yr <= last)
        if te.any():
            parts.append(predict(d, te, (yr <= last) & ((yr < a - 1) | (yr > a + 6))))
    return [np.concatenate(x) for x in zip(*parts)]


def past_test(rows, folder, first, last):
    """Four years at a time from earlier years only: the model, the usual weeks, the trend and the usual chance all stop two years before."""
    parts, full = [], yields(folder)
    for a in range(first, last + 1, 4):
        old, new = rows(yields(folder, a - 2), a - 2), rows(full, a - 2)
        j = (new[3] >= a) & (new[3] < a + 4) & (new[3] <= last)
        d = [np.concatenate([o, x[j]]) for o, x in zip(old, new)]
        te = np.arange(len(d[2])) >= len(old[2])
        parts.append(predict(d, te, ~te))
    return [np.concatenate(x) for x in zip(*parts)]


def skill(m, y, u):
    return 1 - ((m - y) ** 2).mean() / ((u - y) ** 2).mean()


def crops_that_work(res, draws=400):
    """{crop: record}; works = skill and the gain of its flags are both above zero in 97.5% of resampled years."""
    m, y, u, yr, crop = res[:5]
    flag = (m >= FLAG) & (m - u >= H.CLEAR)
    rng, ys = np.random.default_rng(1), np.unique(yr)
    at, out = {a: np.where(yr == a)[0] for a in ys}, {}
    boots = [np.concatenate([at[a] for a in rng.choice(ys, len(ys))]) for _ in range(draws)]
    for k in sorted(set(crop)):
        j, w = crop == k, (crop == k) & flag
        ok = j.sum() >= MIN_ROWS and w.sum() >= MIN_FLAGS
        if ok:
            s, g = [], []
            for b in boots:
                q = b[j[b]]
                z = q[flag[q]]
                s.append(skill(m[q], y[q], u[q]) if len(q) else 0)
                g.append(y[z].mean() - u[z].mean() if len(z) > 4 else 0)
            ok = np.percentile(s, 2.5) > 0 and np.percentile(g, 2.5) > 0
        out[str(k)] = {"seasons": int(j.sum() / 2), "flags": int(round(w.sum() / 2)), "right_pct": pct(y[w]), "usual_pct": pct(u[w]) if w.any() else pct(y[j]), "works": bool(ok)}
    return out


def pct(x):
    return round(100 * float(np.mean(x))) if len(x) else None


def flags(res, keep, lead):
    m, y, u, _yr, crop, iso, off, plants = res
    j = np.isin(crop, keep[0]) & ~np.isin(iso, keep[1])
    lv = np.array([H.level(p, q, lead) for p, q in zip(m, u)])
    w = j & np.isin(lv, ("warning", "alert"))
    return {"seasons": int(j.sum()), "usual_pct": pct(y[j]), "right_pct": pct(y[w]), "flags_usual_pct": pct(u[w]), "caught_pct": round(100 * float((w & y).sum() / y[j].sum())),
            "by_loss": [{"from_pct": a, "to_pct": b, "poor": int(q.sum()), "flag_pct": pct(w[q]), "watch_pct": pct(lv[q] == "watch")}
                        for a, b, q in ((a, b, j & (off < -a) & (off >= -b)) for a, b in ((10, 20), (20, 30), (30, 50), (50, 100), (20, 100)))],
            "missed_green_pct": pct(plants[j & y & (lv == "none")] >= 0),   # no level at all, and plant health of the last three months at or above usual
            "levels": {k: {"poor_pct": pct(y[j & (lv == k)]), "said_pct": pct(m[j & (lv == k)]), "seasons": int((j & (lv == k)).sum())} for k in ("none", "watch", "warning", "alert")}}


def chosen(res12):
    """(crops that work, countries without skill) from the 1- and 2-month tests together."""
    both = [np.concatenate(x) for x in zip(*res12)]
    m, y, u, _yr, crop, iso = both[:6]
    by, out = crops_that_work(both), []
    shown = np.isin(crop, [k for k, v in by.items() if v["works"]])   # only crops the page flags
    for k in sorted(set(iso)):   # out: no skill on enough rows, or 8 flags or more per test that did not beat the usual rate
        j = iso == k
        w = j & shown & (m >= FLAG) & (m - u >= H.CLEAR)
        if j.sum() >= MIN_ROWS and skill(m[j], y[j], u[j]) <= 0 or w.sum() >= 16 and y[w].mean() <= u[w].mean():
            out.append(str(k))
    return by, ([k for k, v in by.items() if v["works"]], out)


def main():
    folder = Path(sys.argv[1])
    data = lambda n: json.loads((DATA_DIR / n).read_text())   # noqa: E731
    cals, veg, sig = data("crop_calendars.json")["data"], data("sat_vegetation.json")["data"], data("crop_signals.json")["data"]
    with gzip.open(DATA_DIR / "ref" / "sat_vhp_history.json.gz", "rt") as fh:
        series = json.load(fh)["series"]
    copies = BCS.SV.copies_for(veg, series)
    regs, ys = sig["regions"], yields(folder)
    key = lambda r: BCS.chance_series(veg, r["id"], r["iso"], copies, series)   # noqa: E731
    d = {n: rows_for(n, regs, ys, cals, series, key) for n in H.LEADS}
    res = {n: test(d[n], FIRST, LAST) for n in H.LEADS}
    by, keep = chosen([res[1], res[2]])
    old = yields(folder, SPLIT)
    _by, keep12 = chosen([test(rows_for(n, regs, old, cals, series, key, SPLIT), FIRST, SPLIT) for n in (1, 2)])
    past = {n: flags(past_test(lambda y, upto: rows_for(n, regs, y, cals, series, key, upto), folder, SPLIT + 1, LAST), keep12, n) for n in H.LEADS}   # noqa: B023
    every = flags(res[1], (sorted(by), []), 1)   # no choice of crops or countries at all
    rec = {n: flags(res[n], keep, n) for n in H.LEADS}
    f, t, v, yr, crop, reg, iso = d[1]
    r_usual, c_usual = usual_chance(v < POOR, crop, reg, np.ones(len(v), bool))
    name = {r["id"]: (r["place"] or r["area"], r["iso"]) for r in regs}
    ids = sorted({str(k) for n in H.LEADS for k in d[n][5]})
    models, lib = {}, {}
    for n in H.LEADS:
        f, t, v, yr, crop, reg, iso = d[n]
        u = np.array([r_usual.get(k, c_usual.get(c)) for k, c in zip(reg, crop)])
        m = H.fit(H.design(f, u), (v < POOR).astype(float))
        models[str(n)] = {k: [round(float(x), 6) for x in a] for k, a in m.items()}
        lib[str(n)] = {c: {"t": [[int(round(100 * z)) for z in x] for x in t[crop == c]], "y": [round(float(x), 1) for x in v[crop == c]],
                           "yr": [int(x) for x in yr[crop == c]], "r": [ids.index(k) for k in reg[crop == c]]} for c in keep[0]}
    out = {"_meta": {"hand_run": True, "built": date.today().isoformat(), "next_review_due": (date.today() + timedelta(days=365)).isoformat(), "source": "NOAA STAR vegetation health against official state and province yields "
                     "(USDA NASS, Eurostat, IBGE, Statistics Canada, HarvestStat Africa, CY-Bench)", "poor": "yield more than 10% below the region's own trend"},
           "poor_below_pct": POOR, "years": [FIRST, LAST], "regions": len(set(d[1][5])), "record": {str(n): rec[n] for n in H.LEADS}, "every_crop": every, "past_only": {"years": [SPLIT + 1, LAST], "crops": keep12[0], **{str(n): past[n] for n in H.LEADS}},
           "by_crop": {k: {**x, "usual": round(float(c_usual[k]), 4)} for k, x in by.items()}, "no_skill_countries": keep[1], "usual": {str(k): round(float(x), 4) for k, x in r_usual.items()},
           "tested_here": sorted({f"{i}|{c}" for i, c in zip(d[1][6], d[1][4])}), "places": [name[i] for i in ids], "models": models, "library": lib}
    if not 5 <= len(keep[0]) <= len(by) or rec[1]["right_pct"] <= rec[1]["flags_usual_pct"] or past[1]["right_pct"] <= past[1]["flags_usual_pct"]:
        sys.exit("[ERR] the test shows no skill worth printing, nothing written")
    tmp = OUT.with_suffix(".tmp")
    tmp.write_bytes(gzip.compress(json.dumps(out, separators=(",", ":"), ensure_ascii=False).encode(), mtime=0))
    tmp.replace(OUT)
    print("[OK] harvest_chance:", len(set(d[1][5])), "regions; works:", keep[0], "; no skill in:", keep[1], "; 2012 choice:", keep12, "\nevery crop", every)
    for n in H.LEADS:
        print(n, "blocks", rec[n], "\n  past", past[n])


if __name__ == "__main__":
    main()
