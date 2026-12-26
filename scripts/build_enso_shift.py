#!/usr/bin/env python3
"""Hand-run, after build_ladder_cases.py and before build_ladder_record.py: does El Nino add to the chance of a poor harvest, where,
and how much (data/ref/enso_shift.json).

A group is used only when poor harvests were at least 1.5 times as common in El Nino seasons as in seasons without one, in 1983-2012
and again in 2013-2024, with five or more El Nino harvest years in the first period. The size of the shift is fitted on all years for
the live run; the replay uses shifts that never saw the season they are applied to (see held_out).
"""
import gzip
import json
from datetime import date

import numpy as np

import _enso_shift as E
import build_crop_signals as BCS
from _common import DATA_DIR

REF = DATA_DIR / "ref"
MONTHS = ("DJF", "JFM", "FMA", "MAM", "AMJ", "MJJ", "JJA", "JAS", "ASO", "SON", "OND", "NDJ")
SPLIT, RATIO, MIN_YEARS, RIDGE = 2012, 1.5, 5, 4.0
LOOK = 3                      # the screen reads each season three months before its harvest


def oni_file():
    with gzip.open(REF / "cpc_oni_ascii.txt.gz", "rt") as fh:
        rows = [x.split() for x in fh.read().splitlines()[1:] if x.strip()]
    return {(int(r[1]), MONTHS.index(r[0]) + 1): float(r[3]) for r in rows}


def seasons(rows):
    """[(row, group, {months before harvest: ONI state})] of every past season in a group."""
    regs = {r["id"]: r for r in json.loads((DATA_DIR / "crop_signals.json").read_text())["data"]["regions"]}
    cals, oni, cal_of, out = json.loads((DATA_DIR / "crop_calendars.json").read_text())["data"], oni_file(), {}, []
    for r in rows:
        reg = regs.get(r[0])
        g = reg and E.group(r[3], r[1], reg["lat"])
        if not g:
            continue
        if r[0] not in cal_of:
            cal_of[r[0]] = BCS.calendar(cals, r[3], "corn" if r[1] == "maize" else r[1], reg["lat"], reg["lon"], r[0])
        h = cal_of[r[0]]["harvest"][0]
        at = {n: divmod(r[2] * 12 + h - 1 - n, 12) for n in range(7)}
        out.append((r, g, {n: E.state(E.known(oni, y, m + 1)) for n, (y, m) in at.items()}))
    return out


def fit(cases):
    """The log-odds step that best turns the chances into what followed; pulled to 0. cases: [(chance, poor, weight)]."""
    if not cases:
        return 0.0
    p, y, w = (np.array(x, float) for x in zip(*cases))
    z, b = np.log(np.clip(p, .01, .97) / (1 - np.clip(p, .01, .97))), 0.0
    for _ in range(30):
        q = 1 / (1 + np.exp(-(z + b)))
        b += (np.sum(w * (y - q)) - RIDGE * b) / (np.sum(w * q * (1 - q)) + RIDGE)
    return float(b)


def shift(got, g, s, use, late=False):
    """One shift for a group and a strength, over the readings 1 to 4 months before harvest of the seasons use(year) keeps. A season counts once."""
    c = []
    for r, k, st in got:
        if k == g and use(r[2]):
            hit = [(r[10][n][0] / 1000, r[7] < -10) for n in range(1, 5) if st[n] == s and r[10][n]]
            c += [(p, y, 1 / len(hit)) for p, y in hit]
    return fit(c)


def share(got, g, want, a, b, lead=LOOK):
    x = [(r[7] < -10, r[2]) for r, k, st in got if k == g and a <= r[2] <= b and st[lead] == want]
    return {"harvests": len(x), "years": len({y for _p, y in x}), "poor_pct": round(100 * sum(p for p, _y in x) / len(x)) if x else None}


def chosen(got, g, s, use):
    """Does the effect show in the seasons use(year) keeps? The replay asks this without the season it scores, so a harvest never picks the rule it is judged by."""
    def rate(want):
        x = [(r[7] < -10, r[2]) for r, k, st in got if k == g and use(r[2]) and st[LOOK] == want]
        return (sum(p for p, _y in x) / len(x) if x else 0), len({y for _p, y in x})
    (poor, years), (base, _n) = rate(s), rate(None)
    return years >= MIN_YEARS and base > 0 and poor >= RATIO * base


def held_out(got):
    """{(region, crop, harvest year): {months before harvest: shift}}: to 2012 from other years (blocks of three, a free year on each side), later from the years to 2012."""
    out, memo = {}, {}
    for r, g, st in got:
        y, d = r[2], {}
        block = (y - 1983) // 3 if y <= SPLIT else "late"
        for n, s in st.items():
            if not s:
                continue
            if (g, s, block) not in memo:
                a = 1983 + 3 * block if block != "late" else None
                use = (lambda t: t <= SPLIT) if a is None else lambda t, a=a: t <= SPLIT and (t < a - 1 or t > a + 3)
                memo[g, s, block] = shift(got, g, s, use) if chosen(got, g, s, use) else 0
            if memo[g, s, block]:
                d[n] = memo[g, s, block]
        if d:
            out[r[0], r[1], y] = d
    return out


def screen(got):
    out = {}
    for g in E.GROUPS:
        out[g] = {"name": E.GROUPS[g]["name"], "without": {"1983-2012": share(got, g, None, 1983, SPLIT), "2013-2024": share(got, g, None, SPLIT + 1, 2024)}}
        for s in ("weak", "strong"):
            rec = {"1983-2012": share(got, g, s, 1983, SPLIT), "2013-2024": share(got, g, s, SPLIT + 1, 2024)}
            base = out[g]["without"]
            ok = rec["1983-2012"]["years"] >= MIN_YEARS and all(rec[e]["poor_pct"] is not None and base[e]["poor_pct"] is not None and rec[e]["poor_pct"] >= RATIO * base[e]["poor_pct"] for e in rec)
            both, none = share(got, g, s, 1983, 2024), share(got, g, None, 1983, 2024)
            out[g][s] = {"used": bool(ok), "shift": round(shift(got, g, s, lambda y: True), 3), "eras": rec,
                         "record": {"poor_pct": both["poor_pct"], "harvests": both["harvests"], "years": both["years"], "without_pct": none["poor_pct"]}, "crops": by_crop(got, g, s)}
    return out


def by_crop(got, g, s):
    """The record of each crop on its own in El Nino seasons and in seasons without one. It is no test, the numbers are small; it decides
    whether an El Nino alone may give a Warning for that crop (_enso_shift.own)."""
    out = {}
    for crop in sorted({r[1] for r, k, _st in got if k == g}):
        x = {w: [(r[7] < -10, r[2]) for r, k, st in got if k == g and r[1] == crop and 1983 <= r[2] <= 2024 and st[LOOK] == w] for w in (s, None)}
        if x[s] and x[None]:
            out[crop] = {"poor": sum(p for p, _y in x[s]), "harvests": len(x[s]), "years": len({y for _p, y in x[s]}), "poor_without": sum(p for p, _y in x[None]), "harvests_without": len(x[None])}
    return out


def main():
    with gzip.open(REF / "ladder_cases.json.gz", "rt") as fh:
        got = seasons(json.load(fh)["rows"])
    groups = screen(got)
    out = {"_meta": {"hand_run": True, "built": date.today().isoformat(), "next_review_due": date.today().replace(year=date.today().year + 1, day=min(date.today().day, 28)).isoformat(),
                     "source": "ONI: NOAA CPC. Yields and chances: ladder_cases.json.gz", "test": f"used where poor harvests were {RATIO} times as common as without El Nino in 1983-{SPLIT} and in {SPLIT + 1}-2024, "
                     f"with {MIN_YEARS} or more El Nino harvest years to {SPLIT}; read {LOOK} months before harvest"}, "groups": groups}
    (REF / "enso_shift.json").write_text(json.dumps(out, indent=1, ensure_ascii=False) + "\n")
    for g, x in groups.items():
        print(g, "none", [v["poor_pct"] for v in x["without"].values()], *[(s, "USED" if x[s]["used"] else "no", x[s]["shift"], [(v["poor_pct"], v["years"]) for v in x[s]["eras"].values()]) for s in ("weak", "strong")])


if __name__ == "__main__":
    main()
