#!/usr/bin/env python3
"""Hand-run: what followed each step of the level in past harvests (data/ref/ladder_record.json).

Reads data/ref/ladder_cases.json.gz (one row per region, crop and harvest of 1983-2024, with the readings as they stood 0 to 4
months before harvest) and walks every season through scripts/_crop_ladder.py, the same functions the live run uses.
Poor = a yield more than 10% below the region's own trend. Steps were chosen on 1983-2012. 2013-2024 was looked at before the
court wrote the rule, so it is a check, not a clean test. "range" is the middle 90% when whole years are drawn again 1,000 times.
"""
import gzip
import json
from datetime import date, timedelta

import numpy as np

import _crop_ladder as CL
import _enso_shift as E
import build_enso_shift as BE
from _common import DATA_DIR

REF = DATA_DIR / "ref"
LEAD = 1                      # the page quotes the level as it stood one month before harvest
ERAS = {"1983-2012": (1983, 2012), "2013-2024": (2013, 2024)}
BANDS = {"usual under 18%": (0, 0.18), "usual 18-28%": (0.18, 0.28), "usual 28% or more": (0.28, 1.1)}


OWN, _own = set(), {}          # (region, crop, harvest year, months before harvest) where the crop itself has an El Nino record, filled by read_nino()
SHIFT = {}                    # {(region, crop, harvest year): {months before harvest: what El Nino adds}}, filled by read_nino()


def step_of(row, lead, late, route, bare=False):
    """The step of one past season `lead` months before harvest, by the live rule; None where it was not read."""
    crop, humid, irr, no_skill, reads = row[1], row[5], row[6], row[9], row[10]
    seen = reads[lead:][::-1]
    if not seen or seen[-1] is None:
        return None
    crop = "corn" if crop == "maize" else crop
    if route == "a":
        k = 2 if late else 0
        moved = SHIFT.get((row[0], row[1], row[2]), {})
        got = [None if r is None or r[k] is None else (E.move(r[k] / 1000, moved.get(lead + n, 0)), r[k + 1] / 1000, *([r[k] / 1000] if moved.get(lead + n) else [])) for n, r in zip(range(len(seen) - 1, -1, -1), seen)]
        if got[-1] is None:
            return None
        step = CL.route_a(got, before_harvest=lead > 0)
        p, u = got[-1][:2]
        c = reads[lead]
        step = CL.firm(step, p, irr / 100 < CL.IRRIGATED and (c[6] or 0) >= 1 or c[7] or moved.get(lead), u, got[:-1])      # rain short in the deciding months, heat, or an El Nino that counts here
        if not lead and step >= 3 and not CL.over(3, p, u):
            step = 2                # as _crop_ladder_live.assess: at harvest only a chance over the line itself still counts
        return 1 if not step and lead and p > CL.DOUBT * u and CL.looks_bad(step_of(row, lead, late, "b", True) or 0, {"plants": c[4], "dry_now": c[5], "irrigated": irr / 100}) else step
    got = [None if r is None else {"plants": r[4], "dry_now": r[5], "dry_key": r[6], "hot": r[7], "cold": 0, "wet": 0, "frost": False,
                                   "humid": bool(humid), "irrigated": irr / 100} for r in seen]
    if lead == 0:
        return None                 # in its harvest month a crop shows the season's result, never a new route B step
    step = CL.route_b(got, crop, not no_skill)
    if bare:                        # beside a tested chance the plain readings count as they are, as in _crop_ladder_live.assess
        return step
    step = 2 if step == 3 and CL.KEY[crop] != "p" and not CL.in_key(crop, lead, 0) else step
    up = CL.nino_step(step, lead, irr / 100, own=(row[0], row[1], row[2], lead) in OWN) if SHIFT.get((row[0], row[1], row[2]), {}).get(lead) else step
    return up if up > step else CL.plain_monitor(step, crop)      # as _crop_ladder_live.assess: outside the key months the crop can recover


def table(cases):
    """[(step, poor, usual chance, year)] -> per step: harvests, poor and usual per 100, range; and the share of poor harvests caught."""
    if not cases:
        return None
    s, y, u, yr = (np.array(x) for x in zip(*cases))
    years = np.unique(yr)
    draw = np.random.default_rng(1).integers(0, len(years), (1000, len(years)))
    out = {}
    for k, name in enumerate(CL.STEPS):
        q = s == k
        if not q.any():
            continue
        per = np.array([[y[q & (yr == t)].sum(), (q & (yr == t)).sum()] for t in years])[draw].sum(1)
        r = per[:, 0] / np.maximum(per[:, 1], 1)
        out[name] = {"harvests": int(q.sum()), "poor_pct": round(100 * float(y[q].mean())), "usual_pct": round(100 * float(u[q].mean())),
                     "range": [round(100 * float(np.percentile(r, 5))), round(100 * float(np.percentile(r, 95)))]}
    up = s >= CL.STEP["warning"]
    return {"steps": out, "caught_pct": round(100 * float((up & y).sum() / y.sum())) if y.any() else None,
            "false_pct": round(100 * float((up & ~y).sum() / (~y).sum()), 1)}


def record(rows):
    out = {}
    for route in "ab":
        got = {}
        for era, (a, b) in ERAS.items():
            late, k = a == 2013, 2 if a == 2013 else 0
            use = [r for r in rows if a <= r[2] <= b and bool(r[8]) == (route == "a")]
            def cut(keep=lambda r: True, lead=LEAD):   # noqa: E306
                c = [(step_of(r, lead, late, route), r[7] < -10, r[10][lead][k + 1] / 1000, r[2]) for r in use if r[10][lead] and r[10][lead][k + 1] is not None and keep(r)]
                return table([x for x in c if x[0] is not None])
            usual = lambda r: r[10][LEAD][k + 1] / 1000 if r[10][LEAD] and r[10][LEAD][k + 1] is not None else -1   # noqa: E731
            got[era] = {"all": cut(), "by_months": {str(n): cut(lead=n) for n in range(5)},
                        "by_group": {g: cut(lambda r, g=g: r[4] == g) for g in sorted({r[4] for r in use})},
                        "by_usual": {n: cut(lambda r, lo=lo, hi=hi: lo <= usual(r) < hi) for n, (lo, hi) in BANDS.items()}}
        whole = {}
        for crop in sorted({r[1] for r in rows if bool(r[8]) == (route == "a")}):
            c = []
            for r in rows:
                late = r[2] >= 2013
                x = r[10][LEAD]
                if r[1] == crop and bool(r[8]) == (route == "a") and x and x[3 if late else 1] is not None:
                    c.append((step_of(r, LEAD, late, route), r[7] < -10, x[3 if late else 1] / 1000, r[2]))
            whole[crop] = table([x for x in c if x[0] is not None])
        out[route] = {"eras": got, "by_crop": whole}
    return out


def by_place(rows, least=8):
    """{"MOZ maize": ...}: how a country's own past Warnings on a crop ended, one month before harvest, where at least `least` were given. For the reader
    only: capping the level on this record did not make the rule better (2026-12-27 test), because so few flags are mostly luck."""
    got = {}
    for r in rows:
        late, x = r[2] >= 2013, r[10][LEAD]
        if r[8] and x and x[3 if late else 1] is not None and (s := step_of(r, LEAD, late, "a")) is not None:
            got.setdefault(f"{r[3]} {'maize' if r[1] == 'corn' else r[1]}", []).append((s >= 3, r[7] < -10))
    return {k: {"flags": f, "right": sum(a and b for a, b in v), "harvests": len(v), "poor": sum(b for _a, b in v)} for k, v in sorted(got.items()) if (f := sum(a for a, _b in v)) >= least}


LOSS = ((10, 20), (20, 30), (30, 50), (50, 100), (20, 100))


def page(rows, lead, late=False):
    """The figures the page prints for route A at one lead, in the shape of chance_record (build_crop_signals.py)."""
    k = 2 if late else 0
    got = [(step_of(r, lead, late, "a"), r[7], E.move(r[10][lead][k] / 1000, SHIFT.get((r[0], r[1], r[2]), {}).get(lead, 0)), r[10][lead][k + 1] / 1000, r[10][lead][8])
           for r in rows if r[10][lead] and r[10][lead][k] is not None and (r[2] >= 2013 or not late)]
    s, off, p, u, green = (np.array(x, float) for x in zip(*got))
    y, w, m = off < -10, s >= CL.STEP["warning"], s >= CL.STEP["monitor"]
    pct = lambda x: round(100 * float(np.mean(x))) if len(x) else None   # noqa: E731
    return {"seasons": len(s), "usual_pct": pct(y), "right_pct": pct(y[w]), "flags_usual_pct": pct(u[w]), "caught_pct": pct(w[y]),
            "from_monitor": {"right_pct": pct(y[m]), "usual_pct": pct(u[m]), "caught_pct": pct(m[y])},      # the same for Raised risk and higher together
            "by_loss": [{"from_pct": a, "to_pct": b, "poor": int(q.sum()), "flag_pct": pct(w[q]), "monitor_pct": pct(s[q] == 2), "watch_pct": pct(s[q] == 1)}
                        for a, b in LOSS for q in [(off < -a) & (off >= -b)]],
            "missed_green_pct": pct(green[y & (s == 0) & ~np.isnan(green)]),
            "levels": {n: {"poor_pct": pct(y[s == i]), "usual_pct": pct(u[s == i]), "said_pct": pct(p[s == i]), "seasons": int((s == i).sum())} for i, n in enumerate(CL.STEPS)}}


SIGNS = {"ndvi": lambda c, irr: None if c[4] is None else c[4] <= 20, "rain": lambda c, irr: None if irr >= 100 * CL.IRRIGATED else (c[5] or 0) >= 1, "lst": lambda c, irr: bool(c[7])}


def signs(rows):
    """What one sign by itself meant a month before harvest, for the satellite layers: weak plants (lowest fifth), a dry month, heat.
    Harvests from 1995 on; no level and no chance is used."""
    out = {}
    for k, on in SIGNS.items():
        out[k] = []
        for a, b in ((1995, 2012), (2013, 2024)):
            got = [(hit, r[7] < -10) for r in rows if a <= r[2] <= b and r[10][LEAD] for hit in [on(r[10][LEAD], r[6])] if hit is not None]
            poor = [p for hit, p in got if hit]
            out[k].append({"years": [a, b], "usual_pct": round(100 * sum(p for _, p in got) / len(got)), "on": {"harvests": len(poor), "poor_pct": round(100 * sum(poor) / len(poor))} if len(poor) >= 30 else None})
    return out


def for_page(rows):
    own = [r for r in rows if r[8]]
    crops = {c: page([r for r in own if r[1] == c], LEAD) for c in sorted({r[1] for r in own})}
    return {"record": {str(n): page(own, n) for n in range(5)}, "past_only": page(own, LEAD, True),
            "by_crop": {c: {"flags": sum(x["levels"][n]["seasons"] for n in ("warning", "alert")), "right_pct": x["right_pct"], "usual_pct": x["flags_usual_pct"] if x["right_pct"] is not None else x["usual_pct"],
                            "seasons": x["seasons"]} for c, x in crops.items()}}


def read_nino(rows):
    got = BE.seasons(rows)
    SHIFT.update(BE.held_out(got))
    for r, g, st in got:      # the crop's own record, counted without the year itself and its neighbours; from 2013 on from the years to 2012 only
        for n, s in st.items():
            if s:
                k, block = (g, s, r[1]), 0 if r[2] > BE.SPLIT else r[2]
                if (k, block) not in _own:
                    x = {w: [q[7] < -10 for q, h, t in got if h == g and q[1] == r[1] and t[BE.LOOK] == w and 1983 <= q[2] <= BE.SPLIT and abs(q[2] - block) > 1] for w in (s, None)}
                    _own[k, block] = bool(x[s] and x[None]) and E.own({"poor": sum(x[s]), "harvests": len(x[s]), "poor_without": sum(x[None]), "harvests_without": len(x[None])})
                if _own[k, block]:
                    OWN.add((r[0], r[1], r[2], n))


def main():
    with gzip.open(REF / "ladder_cases.json.gz", "rt") as fh:
        doc = json.load(fh)
    read_nino(doc["rows"])
    out = {"_meta": {"hand_run": True, "built": date.today().isoformat(), "next_review_due": (date.today() + timedelta(days=365)).isoformat(), "cases": len(doc["rows"]), "source": doc["_meta"]["source"], "months_before_harvest": LEAD,
                     "poor": "yield more than 10% below the region's own trend",
                     "not_replayed": "frost, floods, too much rain and soil water in route B; year-round crops; rain in the replay is monthly on a 2.5-degree grid, live rain is CHIRPS over 30 days; heat in the replay is the mean of three months, live it is days above the crop's limit; the Raised risk cap at planting; El Nino 5 or 6 months before harvest, where it can give a Warning by itself: that rests on the counts in enso_shift.json"},
           **record(doc["rows"]), "signs": signs(doc["rows"]), "page": for_page(doc["rows"]), "by_place": by_place(doc["rows"])}
    (REF / "ladder_record.json").write_text(json.dumps(out, indent=1) + "\n")
    for route in "ab":
        for era, x in out[route]["eras"].items():
            print(route, era, {k: f"{v['poor_pct']}/{v['usual_pct']} n{v['harvests']} {v['range']}" for k, v in x["all"]["steps"].items()}, x["all"]["caught_pct"], x["all"]["false_pct"])


if __name__ == "__main__":
    main()
