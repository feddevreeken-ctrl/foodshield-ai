"""The chance of a poor harvest from one reading with a long record: weekly satellite plant health (NOAA STAR, since 1982).

One module for the test (build_harvest_chance.py) and the live run (build_crop_signals.py), so both read a season the same way.
A reading is the newest week of a month, in standard deviations from the usual week, for three series: plant health (VHI) and its
two halves, greenness (VCI) and heat stress (TCI). A season is the list of months from planting to the newest reading.
Rain is left out on purpose: the long rain record (NOAA PREC/L) and the live rain (CHIRPS) do not agree well enough to train on
one and read the other, and on top of plant health rain added almost nothing (2026-12-25 test).
"""
import math
from datetime import date, timedelta

import numpy as np

import _enso_shift

LEADS = range(0, 5)          # months from the newest reading to the month the harvest starts; no chance is given further ahead
CLIP = 3.5
N_LIKE, SPAN = 40, 5         # look-alikes: the 40 nearest past seasons on the last five months
LEVELS = (("alert", 0.50), ("warning", 0.36), ("watch", 0.28))   # set before the test; what followed each is in the record
CLEAR = 0.10                 # a Warning or Alert must also stand this far above the region's own usual chance
ALERT_LEAD = 2               # further ahead Alert promised more than it kept, so the level stops at Warning
SERIES = (4, 2, 3)           # columns of a NOAA row [year, week, VCI, TCI, VHI]: VHI, VCI, TCI


def anomalies(rows, upto=2020):
    """{(year, month): [VHI, VCI, TCI] of its newest week} against the same week in all years to `upto` (20+ years needed)."""
    out = {}
    for n, col in enumerate(SERIES):
        base = {}
        for r in rows:
            if r[col] is not None and r[0] <= upto:
                base.setdefault(r[1], []).append(r[col])
        usual = {w: (float(np.mean(v)), max(float(np.std(v)), 1.0)) for w, v in base.items() if len(v) >= 20}
        for r in rows:
            if r[col] is not None and r[1] in usual:
                d = date(r[0], 1, 1) + timedelta(days=7 * r[1] - 1)
                out.setdefault((d.year, d.month), [None] * 3)[n] = (r[col] - usual[r[1]][0]) / usual[r[1]][1]
    return out


def months(cal, year, lead):
    """The months of the season that is harvested in `year`, from planting to `lead` months before the harvest starts."""
    h, p = cal["harvest"][0], cal["plant"][0]
    n = ((h - p) % 12 or 12) - lead + 1
    end = year * 12 + h - 1 - lead
    return [((end - i) // 12, (end - i) % 12 + 1) for i in range(n - 1, -1, -1)] if n >= 2 else []


def reading(z, ms, sensitive):
    """(12 readings, the last months of plant health) of one season, or None without a newest reading."""
    s = [[(z.get(q) or [None] * 3)[k] for q in ms] for k in range(3)]
    if not ms or any(x[-1] is None for x in s):
        return None
    crit = [m in sensitive for _y, m in ms]
    f = [v for x in s for v in (_mean(x[-1:]), _mean(x[-3:]), _mean(x), _mean([a for a, c in zip(x, crit) if c]))]
    t = [0.0 if x is None else x for x in ([None] * SPAN + s[0])[-SPAN:]]
    return np.clip(np.array(f, float), -CLIP, CLIP), np.clip(np.array(t, float), -CLIP, CLIP)


def _mean(v):
    v = [x for x in v if x is not None]
    return sum(v) / len(v) if v else 0.0


def design(f, usual):
    """The model's columns: plant health with its squares below and above usual, its two halves, and the usual chance."""
    f, u = np.atleast_2d(f), np.atleast_1d(np.asarray(usual, float))
    v, c, t = f[:, :4], f[:, 4:8], f[:, 8:]
    return np.hstack([v, np.minimum(v, 0) ** 2, np.maximum(v, 0) ** 2, np.log(u / (1 - u)).reshape(-1, 1), c, t, np.minimum(t, 0) ** 2])


def fit(x, y, ridge=40.0):
    """Ridge logistic regression on standardised columns; returns a dict that prob() reads."""
    mu, sd = x.mean(0), x.std(0)
    sd[sd < 1e-6] = 1.0   # a column that never moves (no sensitive stage yet) adds nothing
    z = np.hstack([np.ones((len(x), 1)), (x - mu) / sd])
    b, pen = np.zeros(z.shape[1]), np.eye(z.shape[1]) * ridge
    pen[0, 0] = 0
    for _ in range(40):
        p = 1 / (1 + np.exp(-z @ b))
        step = np.linalg.solve(z.T @ (z * (p * (1 - p))[:, None]) + pen, z.T @ (y - p) - pen @ b)
        b += step
        if abs(step).max() < 1e-7:
            break
    else:
        raise ArithmeticError("the chance model did not settle")
    return {"b": b, "mu": mu, "sd": sd}


def prob(m, x):
    p = 1 / (1 + np.exp(-(m["b"][0] + ((x - np.asarray(m["mu"])) / np.asarray(m["sd"])) @ np.asarray(m["b"][1:]))))
    return np.clip(p, 0.01, 0.97)


def blend(p, like):
    """Model twice, look-alikes once, on the log-odds scale (weights set before the test, not tuned)."""
    lo = lambda q: np.log(q / (1 - q))   # noqa: E731
    return 1 / (1 + np.exp(-(2 * lo(p) + lo(like)) / 3))


def nearest(q, lib, k=N_LIKE):
    """Indexes of the k library rows closest to q, nearest first."""
    d = ((lib - q) ** 2).sum(1)
    i = np.argpartition(d, min(k, len(d) - 1))[:k]
    return i[np.argsort(d[i], kind="stable")]


def like_chance(poor, usual):
    """Share of poor harvests among the look-alikes, pulled a little to the crop's usual share."""
    return (sum(poor) + 6 * usual) / (len(poor) + 6)


def level(p, usual, lead=0, here=True):
    lv = next((n for n, t in LEVELS if p >= t), "none")
    if lv in ("alert", "warning") and p - usual < CLEAR:   # a place where poor harvests are common is not news by itself
        return "watch"
    return "warning" if lv == "alert" and (lead > ALERT_LEAD or not here) else lv   # an Alert needs a record in the country itself


def round5(p):
    v = int(5 * math.floor(100 * p / 5 + 0.5))
    return 45 if v == 50 and p < 0.5 else v   # 50% on the page means an even chance: 49% must not read as one


def live_season(cal, today, z):
    """(harvest year, lead of the newest reading, months to harvest) of the season in the field, or the reason there is none."""
    h, p, hv = cal["harvest"][0], cal["plant"][0], cal["harvest"]
    under_way = today.month in hv
    left = 0 if under_way else (h - today.month) % 12
    if not under_way and left > ((h - p) % 12 or 12):
        return "off_season"
    first = today.year * 12 + today.month - 1 + left if not under_way else today.year * 12 + today.month - 1 - (today.month - h) % 12
    newest = max((y * 12 + m - 1 for (y, m), v in z.items() if None not in v and y * 12 + m - 1 <= min(first, today.year * 12 + today.month - 1)), default=None)
    if newest is None or today.year * 12 + today.month - 1 - max(newest, 0) > 1 and newest != first:
        return "no_reading"
    return "too_early" if first - newest not in LEADS else (first // 12, first - newest, left)


def _judge(ref, z, cal, sensitive, year, lead, crop, rid, nino=None):
    """(chance, its two parts, look-alikes, their library, last month read) of one season `lead` months before harvest, or None."""
    ms = months(cal, year, lead)
    x = reading(z, ms, sensitive)
    if x is None:
        return None
    c = ref["by_crop"][crop]
    m, lib = ref["models"][str(lead)], ref["library"][str(lead)][crop]
    i = nearest(x[1], np.asarray(lib["t"], float) / 100)
    poor = [lib["y"][j] < ref["poor_below_pct"] for j in i]
    parts = float(prob(m, design(x[0], ref["usual"].get(rid) or c["usual"]))[0]), float(like_chance(poor, c["usual"]))
    p = float(blend(*parts))
    return _enso_shift.move(p, nino(*ms[-1])) if nino else p, parts, i, poor, lib, ms[-1], p


def season_reads(ref, z, cal, sensitive, year, lead, crop, rid, nino=None):
    """[(chance, usual chance[, chance from the plants alone where El Nino counts]) or None] of one season from 4 months before harvest to `lead`, oldest first: the chance as it stood
    at each month's newest week, from the same weekly series, so no stored log is needed. nino(year, month) = what El Nino adds then
    (_enso_shift.py), 0 where it is off or proved nothing."""
    usual = ref["usual"].get(rid) or ref["by_crop"][crop]["usual"]
    got = [_judge(ref, z, cal, sensitive, year, n, crop, rid, nino) for n in range(LEADS[-1], lead - 1, -1)]
    return [g and (g[0], usual, *([g[6]] if nino and nino(*g[5]) else [])) for g in got]


def closed_year(cal, today):
    """The year of the newest harvest that has started."""
    return today.year - (today.month < cal["harvest"][0])


def chance(ref, z, cal, sensitive, today, iso, crop, rid, nino=None):
    """The chance block of one region for data/crop_signals.json (see build_harvest_chance.py for the test behind it)."""
    no = lambda why: {"tested": False, "why": why}   # noqa: E731
    if cal.get("perennial") or not cal.get("plant") or not cal.get("harvest"):
        return no("year_round")
    c = ref["by_crop"].get(crop)
    if c is None:
        return no("no_record")
    if not c["works"]:
        return no("no_skill_crop")
    if iso in ref["no_skill_countries"]:
        return no("no_skill_country")
    s = live_season(cal, today, z)
    if isinstance(s, str):
        return {**no(s), "here": f"{iso}|{crop}" in ref["tested_here"]}
    year, lead, left = s
    got = _judge(ref, z, cal, sensitive, year, lead, crop, rid, nino)
    if got is None:
        return no("no_reading")
    p, parts, i, poor, lib, x_end, _plants = got
    own, here = ref["usual"].get(rid), f"{iso}|{crop}" in ref["tested_here"]
    usual = own or c["usual"]
    top = [{"year": lib["yr"][j], **dict(zip(("place", "iso"), ref["places"][lib["r"][j]])), "yield_pct": round(lib["y"][j])} for j in i[:5]]
    return {"tested": True, "p": round(p, 3), "pct": round5(p), "usual_pct": round5(usual), "usual_basis": "region" if own else "crop", "months": left, "lead": lead, "year": year, "read_to": f"{x_end[0]}-{x_end[1]:02d}",
            "without_nino_pct": round5(float(blend(*parts))) if nino and nino(*x_end) else None, "here": here, "like": {"n": len(poor), "poor": int(sum(poor)), "usual_pct": round5(c["usual"]), "top": top},
            "parts": {"model_pct": round5(parts[0]), "model_weight": 2, "like_pct": round5(parts[1]), "like_weight": 1}}
