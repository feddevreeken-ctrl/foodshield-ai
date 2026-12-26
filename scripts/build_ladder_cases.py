#!/usr/bin/env python3
"""Hand-run, after build_harvest_chance.py and before build_ladder_record.py: the readings of every past season with an official yield,
as they stood 0 to 4 months before harvest (data/ref/ladder_cases.json.gz).

Usage: build_ladder_cases.py <folder with yields.csv and map.csv> <NOAA PREC/L monthly file (.nc)> <folder with NASA POWER months>
The last folder holds <lat>_<lon>.npz with tmax and tmin (monthly means, C, from January 1981); a place without a file has no heat
reading and a water need of 4 mm a day. Chances are those of the test in build_harvest_chance.py: a season is judged by a model
that never saw it (blocks of six years), and for 2013 on also by one that only saw earlier years.
"""
import gzip
import json
import sys
from datetime import date, timedelta
from pathlib import Path

import h5py
import numpy as np

import _crop_ladder as CL
import _crop_stress as CS
import _harvest_chance as H
import build_crop_signals as BCS
import build_harvest_chance as B
import refresh_ew_weather as EW
from _common import DATA_DIR

REF, CLIP = DATA_DIR / "ref", 3
GROUP = {**dict.fromkeys(("wheat", "barley", "oats", "rye", "rapeseed", "peas", "lentils"), "cool"), **dict.fromkeys(("sorghum", "millet", "cowpeas", "groundnuts"), "dryland")}
COLUMNS = ["region", "crop", "harvest", "iso", "group", "humid", "irrigated_pct", "yield_off_trend_pct", "chance_proven", "country_no_skill", "reads"]


def z_months(v, first_year, root=False):
    """Monthly values from January of first_year against the same calendar month up to 2020."""
    v = np.sqrt(np.maximum(v, 0)) if root else v
    out = np.full(len(v), np.nan)
    for m in range(12):
        x = v[m::12]
        base = x[:max(0, 2021 - first_year)]
        sd = np.nanstd(base)
        out[m::12] = (x - np.nanmean(base)) / sd if sd > 1e-6 else np.nan
    return np.clip(out, -CLIP, CLIP)


class Weather:
    """Rain from January 1979 and temperature from January 1981 at the regions' places."""
    def __init__(self, nc, power):
        with h5py.File(nc) as f:
            p, self.lat, self.lon = np.array(f["precip"], "f4")[12 * (1979 - 1948):], np.array(f["lat"]), np.array(f["lon"])
        p[~((p >= 0) & (p < 1000))] = np.nan
        self.p, self.power, self.got = p, Path(power), {}

    def at(self, la, lo):
        if (la, lo) not in self.got:
            rain = self.p[:, abs(self.lat - la).argmin(), abs((self.lon - lo + 180) % 360 - 180).argmin()]
            days = np.array([31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31])[np.arange(len(rain)) % 12]
            usual = np.array([np.nanmean((rain * days)[144 + m:504:12]) for m in range(12)])      # 1991-2020
            need, hot, f = np.full(len(rain), 120.0), None, self.power / f"{la}_{lo}.npz"
            if f.exists():
                a, b = (np.where(np.load(f)[k] < -90, np.nan, np.load(f)[k]) for k in ("tmax", "tmin"))
                hot = z_months(a, 1981)
                for t in range(24, min(len(rain), len(a) + 24)):
                    if np.isfinite(a[t - 24]) and np.isfinite(b[t - 24]):
                        need[t] = CL.et0(a[t - 24], b[t - 24], la, t % 12 + 1) * days[t]
            self.got[la, lo] = z_months(rain, 1979, True), rain * days, usual, need, hot
        return self.got[la, lo]


def ranks(rows):
    """{(year, month): (rank of the month's newest week among the same week of all other years)}"""
    by, out = {}, {}
    rows = [r for r in rows if r[4] is not None]
    for r in rows:
        by.setdefault(r[1], []).append((r[0], r[4]))
    for r in rows:
        past = [v for y, v in by[r[1]] if y != r[0]]
        if len(past) >= 20:
            d = date(r[0], 1, 1) + timedelta(days=7 * r[1] - 1)
            out[d.year, d.month] = 100 * sum(v < r[4] for v in past) / len(past)
    return out


def readings(r, crop, cal, ms, lead, wx, rank):
    """[rank, dry points now, worst dry points of the key months so far, hot] of one season at one lead."""
    z, mm, usual, need, hot = wx
    now = key = 0
    for n, (y, m) in enumerate(ms):
        t = 12 * (y - 1979) + m - 1
        if not 0 <= t < len(z):
            continue
        st, left = CS.stage_of(cal, m, EW._months_between) or "early", lead + len(ms) - 1 - n
        now = 0 if usual[m - 1] < 15 or not np.isfinite(z[t]) else CL.dry_points(float(z[t]), float(mm[t]), CL.KC.get(st, 0.8) * need[t])
        key = max(key, now) if CL.in_key(crop, left, n) else key
    h = [hot[12 * (y - 1981) + m - 1] for y, m in ms[-3:] if hot is not None and 0 <= 12 * (y - 1981) + m - 1 < len(hot)]
    p = rank.get(ms[-1])
    return [None if p is None else round(p), now, max(now, key), int(bool(h) and np.isfinite(h).any() and np.nanmean(h) >= 1.5)]


def main():
    folder, wx = Path(sys.argv[1]), Weather(*sys.argv[2:4])
    data = lambda n: json.loads((DATA_DIR / n).read_text())   # noqa: E731
    cals, veg, regs, share = data("crop_calendars.json")["data"], data("sat_vegetation.json")["data"], data("crop_signals.json")["data"]["regions"], data("ref/irrigated_share.json")
    with gzip.open(REF / "sat_vhp_history.json.gz", "rt") as fh:
        series = json.load(fh)["series"]
    with gzip.open(REF / "harvest_chance.json.gz", "rt") as fh:
        ref = json.load(fh)
    copies, reg = BCS.SV.copies_for(veg, series), {r["id"]: r for r in regs}
    key = lambda r: BCS.chance_series(veg, r["id"], r["iso"], copies, series)   # noqa: E731
    works, humid, rank, cal_of, out = {k for k, v in ref["by_crop"].items() if v["works"]}, set(share["humid"]), {}, {}, {}
    for lead in H.LEADS:
        d = B.rows_for(lead, regs, B.yields(folder), cals, series, key)
        yr, res = d[3], B.test(d, B.FIRST, B.LAST)
        ids = np.concatenate([np.where((yr >= a) & (yr < a + 6) & (yr <= B.LAST))[0] for a in range(B.FIRST, B.LAST + 1, 6)])
        rows = lambda y, upto: B.rows_for(lead, regs, y, cals, series, key, upto)   # noqa: B023, E731
        past, pr = {}, B.past_test(rows, folder, B.SPLIT + 1, B.LAST)
        new = [rows(B.yields(folder), a - 2) for a in range(B.SPLIT + 1, B.LAST + 1, 4)]
        who = np.concatenate([n[5][(n[3] >= a) & (n[3] < a + 4) & (n[3] <= B.LAST)] for n, a in zip(new, range(B.SPLIT + 1, B.LAST + 1, 4))])
        for k, y, p, u in zip(who, pr[3], pr[0], pr[2]):
            past[k, int(y)] = [round(1000 * float(p)), round(1000 * float(u))]
        for n, i in enumerate(ids):
            k, y = str(d[5][i]), int(yr[i])
            r, crop = reg[k], str(d[4][i])
            if k not in cal_of:
                cal_of[k] = BCS.calendar(cals, r["iso"], crop, r["lat"], r["lon"], k)
                rank.setdefault(key(r), ranks(series[key(r)]["rows"]))
            q = out.setdefault((k, crop, y), [k, crop, y, r["iso"], GROUP.get(crop, "warm"), int(k in humid), round(100 * (share["share"].get(k) or 0)), round(float(d[2][i]), 1),
                                              int(crop in works and r["iso"] not in ref["no_skill_countries"]), int(r["iso"] in ref["no_skill_countries"]), [None] * 5])
            q[10][lead] = [round(1000 * float(res[0][n])), round(1000 * float(res[2][n])), *past.get((k, y), [None, None]),
                           *readings(r, crop, cal_of[k], H.months(cal_of[k], y, lead), lead, wx.at(r["lat"], r["lon"]), rank[key(r)]), int(d[0][i][1] >= 0)]
        print(lead, len(ids), "seasons", len(past), "judged from earlier years", flush=True)
    body = {"_meta": {"hand_run": True, "next_review_due": date.today().replace(year=date.today().year + 1, day=min(date.today().day, 28)).isoformat(), "columns": COLUMNS,
                      "reads": "0 to 4 months before the harvest starts: chance and usual chance (per mille; tested in six-year blocks), the same judged from earlier years only (2013 on), rank of "
                               "plant health for the week, dry points of the month, worst dry points of the key months so far, hot (0/1), plant health of the last three months at or above usual (0/1)",
                      "source": "Yields: official state and province statistics as in build_harvest_chance.py. Plants: NOAA STAR VHI. Rain: NOAA PREC/L, 2.5 degrees. Heat and water need: NASA POWER "
                                "(Hargreaves; 4 mm a day where not read). Irrigation: MIRCA2000."}, "rows": [out[k] for k in sorted(out)]}
    (REF / "ladder_cases.json.gz").write_bytes(gzip.compress(json.dumps(body, separators=(",", ":")).encode(), 9, mtime=0))
    print("[OK] ladder_cases:", len(out), "seasons")


if __name__ == "__main__":
    main()
