"""_crop_stress.py - what hurts each crop, at which stage, and what of it still counts later in the season. No network.

Two sources decide how much a reading may count (weight 0, 1 or 2) for a crop, a stage and a side (dry, wet, hot, cold, flood):
  tested  data/ref/crop_stress_history.json: what such a stage did to national yields since 1961 (heat since 1982)
  panel   data/ref/crop_stress_panel.json: what the literature and extension services say, each rule with its source
  2 = tested and harmful; or a frost, heat or flood limit with two sources   1 = published, or tested with a small loss
  0 = neither: the reading is shown, not scored
A weight caps the points of a reading, so a wet planting that usually did no harm can give a watch but never a warning.

Memory (crop court of 24 Dec 2026). One event counts once: the worst of then and now, never the sum.
  dry or wet planting / early growth   counts while the plants are below their median greenness (since 1982, dry early seasons
                                       ended about 4% below trend when the plants stayed weak and above trend when they
                                       recovered), or for 45 days while it is too early to see
  dry, hot or frosty flowering         counts until harvest; green leaves do not bring lost grains back
  the season's greenness               counts at harvest when the season ranks in the weakest fifth
"""
from __future__ import annotations

import gzip
import json
from datetime import date, timedelta

import _crop_effect as CE
from _common import DATA_DIR

HUMID_MM_DAY = 2.0
STAGE_WORD = {"planting": "planting", "early": "early growth", "middle": "flowering", "filling": "grain fill", "harvest": "harvest",
              "dormant": "winter rest", "q4": "the growing season", "q3": "the growing season", "q2": "the growing season", "q1": "the last months before harvest"}
PANEL_STAGE = {"planting": {"planting"}, "early": {"growing"}, "middle": {"growing", "flowering"}, "filling": {"growing", "flowering", "grain fill"},
               "harvest": {"harvest"}, "dormant": {"dormancy"}}
SIDES = ("dry", "wet", "hot", "cold", "flood")
SEE_DAYS = 45


JUMP = 150      # tenths of a degree


def drop_spikes(days):
    """Take out a reading more than 15 C above or below both the day before and the day after: the daily file carries such
    errors in the tropics (-11 C in Suriname on 30 Nov 2026 between nights of 26 and 28 C). The newest day has no day after:
    a jump that large waits one day for the next reading."""
    keys = sorted(days)
    for var in (0, 1):
        rows = [days[k][var] for k in keys]
        bad = []
        for a, row in enumerate(rows[1:], 1):
            near = rows[a - 1:a] + rows[a + 1:a + 2]
            for i, v in enumerate(row):
                gap = [v - n[i] for n in near if n[i] is not None] if v is not None else []
                if gap and (min(gap) > JUMP or max(gap) < -JUMP):
                    bad.append((row, i))
        for row, i in bad:
            row[i] = None


def load():
    """(panel crops, {(crop, stage, climate, side): row}, day counts, day temperatures or None)"""
    panel = json.loads((DATA_DIR / "ref" / "crop_stress_panel.json").read_text())["crops"]
    rows = json.loads((DATA_DIR / "ref" / "crop_stress_history.json").read_text())["rows"]
    with gzip.open(DATA_DIR / "ref" / "temp_day_counts.json.gz", "rt") as fh:
        usual = json.load(fh)
    try:
        temps = json.loads((DATA_DIR / "ref" / "crop_temp_days.json").read_text())
        temps["at"] = {tuple(c): i for i, c in enumerate(temps["_meta"]["cells"])}
        drop_spikes(temps["days"])
    except (OSError, ValueError, KeyError) as e:
        print(f"[WARN] crop_stress: crop_temp_days.json unreadable ({type(e).__name__}); no daily heat or frost this run")
        temps = None
    return panel, {(r["crop"], r["stage"], r["climate"], r["side"]): r for r in rows}, usual, temps


def stage_of(cal, m, months_between):
    """The stage the yield test uses for calendar month m, or None out of season."""
    if cal.get("perennial") or not cal.get("plant"):
        hv = cal.get("harvest") or []
        if not hv or len(hv) > 6:
            return "q2"
        if m in hv:
            return "harvest"
        k = (hv[0] - m) % 12
        return "q1" if k <= 3 else "q2" if k <= 6 else "q3" if k <= 9 else "q4"
    h = cal["harvest"][0]
    if m in cal["plant"]:
        return "planting"
    if m in cal["harvest"]:
        return "harvest"
    mid = months_between(cal["plant"][-1], h)[1:-1]
    if m not in mid:
        return None
    if m in (cal.get("dormant") or []):
        return "dormant"
    k = (h - m) % 12
    return "filling" if k == 1 else "middle" if k <= 3 else "early"


def weight(crop, st, side, humid, panel, hist):
    """{"w", "tested", "rule", "contrary"} for one crop, stage and side."""
    cands = []
    for clim in ("humid" if humid else "dry climate", "all"):
        rs = [hist.get((crop, st, clim, s)) for s in ((side, "very " + side) if side in ("dry", "wet") else (side,))]
        rs = [r for r in rs if r]
        cands += rs
        if any(not r["harmful"] and r["mean_pct"] > 0 and r["cases"] >= 40 for r in rs) and not any(r["harmful"] for r in rs):
            break      # this climate shows the opposite: the pooled result does not overrule it
    bad = [r for r in cands if r["harmful"] and r["q"] <= 0.05]
    soft = [r for r in cands if r["harmful"]]
    tested = min(bad or soft, key=lambda r: r["mean_pct"], default=None)
    perennial = st.startswith("q")
    pr = [r for r in (panel.get(crop) or {}).get("rules", []) if r["side"] == side
          and (r["stage"] == "any" or r["stage"] in PANEL_STAGE.get(st, ()) or st == "planting" and side in ("wet", "flood") and r["stage"] == "growing" or perennial and r["stage"] not in ("harvest", "dormancy"))]
    rule = max(pr, key=lambda r: (not r.get("extreme_only"), r["status"] == "accepted", r["severity"]), default=None)
    sev = max((r["severity"] for r in pr), default=0)
    frost = ((panel.get(crop) or {}).get("limits") or {}).get("cold")
    contrary = not tested and any(r["mean_pct"] > 0 and r["cases"] >= 40 for r in cands)
    if bad and tested["mean_pct"] <= -1:
        w = 2
    elif tested:
        w = 1
    elif side in ("cold", "flood") and rule and rule["severity"] >= 2 and rule["status"] == "accepted":
        w = 2
    elif sev >= 2:
        w = 1
    elif sev == 1 and not contrary:
        w = 1
    elif side == "cold" and frost and ("any" in frost["stages"] or st in frost["stages"]):
        w = 2 if frost["evidence"] == "accepted" else 1      # a cited frost limit for this stage (coffee, maize, soybeans, potatoes)
    elif side == "dry" and not contrary and st not in ("harvest", "dormant"):
        w = 1          # every crop needs water while it grows; without evidence it stays a watch
    else:
        w = 0
    pick = lambda r: r and {k: r[k] for k in ("stage", "climate", "side", "countries", "cases", "mean_pct", "loss5_pct", "loss5_other_pct", "q", "harmful")}  # noqa: E731
    # lift: a forecast or model may raise it one level; extreme: published as severe, so a reading past 2.5 SPI counts double
    solid = bool(rule) and rule["status"] == "accepted" and rule["severity"] >= 2 and not contrary
    return {"w": w, "lift": w == 2 or w == 1 and solid, "extreme": w == 1 and sev >= 3 and not contrary, "tested": pick(tested or (cands[0] if cands else None)), "harmful": bool(tested), "contrary": contrary,
            "rule": rule and {k: rule[k] for k in ("stage", "severity", "status", "size", "say", "source", "url", "extreme_only") if k in rule}}


def limit(crop, kind, panel):
    """(limit used in degrees C, record) on the grid of the usual-day counts, or None."""
    rec = ((panel.get(crop) or {}).get("limits") or {}).get(kind)
    if not rec:
        return None
    v = rec["limit_c"]
    return (round(v), rec) if kind == "heat" else (2 * int(-(-(v - 1) // 2)), rec)   # cold counts are kept per 2 degrees


# How far a count of days past a limit must be above its usual number. Hot days come in spells: across our regions one
# day's reading explains 0.4-0.5 of the next (NOAA daily file, measured 2026-12-24), so a count spreads about sqrt(3)
# times wider than independent days would. Without this a long season at a place where hot days are normal
# (US cotton, 57 days against 49) scored like a rare event.
SPELL = 3.0


def past_usual(hit, norm, var):
    """0-2 points: 4 days and 1.3 spreads over the usual number (about 1 year in 10), 8 days and 2 spreads (about 1 in 40)."""
    sd = (SPELL * var) ** 0.5
    over = hit - norm
    return 2 if over >= max(8, 2 * sd) else 1 if over >= max(4, 1.3 * sd) else 0


def day_count(crop, kind, cell, a, b, cal, months_between, panel, usual, temps):
    """Days from a to b, in the stages where the limit matters, at or past the limit, against the usual number."""
    lim = limit(crop, kind, panel)
    row = usual["cells"].get(f"{cell[0]},{cell[1]}")
    if not lim or not temps or cell not in temps["at"] or not row:
        return None
    t, rec = lim
    grid = usual["hot" if kind == "heat" else "cold"]
    if t not in grid:
        return None
    k, i, var = grid.index(t), temps["at"][cell], 0 if kind == "heat" else 1
    n = hit = 0
    norm, var2, worst, d = 0.0, 0.0, None, a
    while d <= b:
        if "any" in rec["stages"] or stage_of(cal, d.month, months_between) in rec["stages"]:
            got = temps["days"].get(d.isoformat())
            v = got[var][i] if got else None
            if v is not None:
                n += 1
                hit += v >= t * 10 if kind == "heat" else v <= t * 10
                q = min(1.0, row["hot" if kind == "heat" else "cold"][d.month - 1][k] / row["n"][d.month - 1])
                norm += q
                var2 += q * (1 - q)
                worst = v if worst is None else (max if kind == "heat" else min)(worst, v)
        d += timedelta(1)
    if n < 10:
        return None
    if kind == "heat":
        p = past_usual(hit, norm, var2)
    else:
        p = 2 if hit and norm <= 0.3 else 1 if hit - norm >= max(3, 1.3 * (SPELL * var2) ** 0.5) else 0
    return {"basis": "observed", "limit_c": t, "days": int(hit), "usual_days": round(norm, 1), "days_read": n, "extreme_c": worst / 10, "points": p,
            "from": a.isoformat(), "to": b.isoformat(), "as_of": b.isoformat(), "source": "NOAA CPC daily temperature, 0.5 degree", "url": temps["_meta"]["url"],
            "limit_source": rec["source"], "limit_url": rec["url"], "limit_evidence": rec["evidence"]}


def earlier_rain(stages, crop, today, cal, months_between, vhi, panel, hist, min_mm):
    """What dry or wet spells of earlier stages still mean: [{side, stage, spi, mm, normal_mm, to, points, state}]"""
    out = []
    now = stage_of(cal, today.month, months_between)
    pct = vhi.get("pct") if vhi.get("basis") == "observed" else None
    for s in stages or []:
        days = (date.fromisoformat(s["to"]) - date.fromisoformat(s["from"])).days + 1
        humid = s.get("normal_mm") is not None and s["normal_mm"] / days >= HUMID_MM_DAY
        for side, key in (("dry", "driest"), ("wet", "wettest")):
            x = s.get(key)
            if not x or (x["spi"] > -1.5 if side == "dry" else x["spi"] < 1.5 or x["mm"] < min_mm):
                continue
            end = date.fromisoformat(x["to"])
            st = stage_of(cal, (end - timedelta(days=15)).month, months_between)
            if (today - end).days <= 20 or not st or st in ("harvest", "dormant") or (st == now and not s["ended"] and (today - end).days <= 30):
                continue        # the live reading covers it
            wt = weight(crop, st, side, humid, panel, hist)
            if not wt["w"]:
                continue
            if st in ("middle", "filling") and side == "dry":
                state = "stays"
            elif (today - end).days <= SEE_DAYS or pct is None:
                state = "too early to see" if (today - end).days <= SEE_DAYS else "stays" if side == "dry" else "not known"
            else:
                state = "still weak" if pct < 50 else "recovered"
            out.append({"side": side, "stage": st, "stage_label": STAGE_WORD[st], **x, "state": state, "tested": wt["tested"], "lift": wt["lift"], "say": (wt["rule"] or {}).get("say"),
                        "points": 0 if state in ("recovered", "not known") else 1})
    return out


def season_result(rows, cal, today, months_between):
    """At harvest: how green the whole season was, ranked against the other years. Points for the weakest fifth (tenth)."""
    if cal.get("perennial") or not rows:
        return None
    months, h = CE.grow_months(cal, months_between), cal["harvest"][0]
    bm, year = CE.by_month(rows), CE.harvest_year(cal, today)
    cur = CE.season_index([(bm, 1)], months, h, year)
    past = [v for v in (CE.season_index([(bm, 1)], months, h, y) for y in range(1982, year)) if v is not None]
    if cur is None or len(past) < 20:
        return None
    pct = round(100 * sum(v < cur for v in past) / len(past))
    return {"basis": "observed", "value": round(cur), "pct": pct, "years": len(past), "points": 2 if pct <= 10 else 1 if pct <= 20 else 0}


def table(crop, panel, hist, perennial=False):
    """The crop's stress table for the page: stage x side with weight, tested result and published rule."""
    out = {}
    for st in ("q4", "q3", "q2", "q1", "harvest") if perennial else ("planting", "early", "middle", "filling", "harvest"):
        cell = {}
        for side in SIDES:
            both = [weight(crop, st, side, h, panel, hist) for h in (True, False)]
            best = max(both, key=lambda x: x["w"])
            if best["w"]:
                cell[side] = {**best, "w_humid": both[0]["w"], "w_dry": both[1]["w"]}
        out[st] = cell
    return out


def _self_check():
    d = {f"2026-07-0{i}": [[300, 200], [v, 50]] for i, v in ((1, 260), (2, -108), (3, 270), (4, 180), (5, -20))}
    drop_spikes(d)
    assert [x[1][0] for x in d.values()] == [260, None, 270, 180, None] and d["2026-07-02"][1][1] == 50 and d["2026-07-02"][0] == [300, 200]
    assert past_usual(57, 49, 90 * .25) == 0 and past_usual(31, 2, 2) == 2 and past_usual(6, 1, 1) == 1
    mb = lambda a, b: [(a - 1 + i) % 12 + 1 for i in range((b - a) % 12 + 1)]  # noqa: E731
    corn = {"plant": [4, 5], "harvest": [9, 10]}
    assert [stage_of(corn, m, mb) for m in (4, 6, 7, 8, 9, 12)] == ["planting", "middle", "middle", "filling", "harvest", None]
    ww = {"plant": [9, 10], "harvest": [6, 7], "dormant": [12, 1, 2]}
    assert [stage_of(ww, m, mb) for m in (10, 11, 1, 3, 5, 6)] == ["planting", "early", "dormant", "middle", "filling", "harvest"]
    panel, hist, _u, _t = load()
    assert weight("corn", "planting", "wet", True, panel, hist)["w"] == 1      # wet planting: a watch at most
    assert weight("corn", "middle", "dry", True, panel, hist)["w"] == 2
    assert weight("rice", "middle", "wet", True, panel, hist)["w"] <= 1
    assert weight("wheat", "middle", "cold", True, panel, hist)["w"] == 2
    assert [limit("wheat", "cold", panel)[0], limit("sugar_beet", "cold", panel)[0], limit("rice", "cold", panel)[0]] == [-2, -2, 16]
    veg = {"basis": "observed", "pct": 70}
    s = [{"stage": "planting", "from": "2026-04-01", "to": "2026-05-31", "ended": True, "normal_mm": 200,
          "wettest": {"spi": 2.1, "mm": 260, "normal_mm": 100, "to": "2026-05-10"}}]
    f = lambda v: earlier_rain(s, "corn", date(2026, 8, 1), corn, mb, v, panel, hist, 100)[0]  # noqa: E731
    assert (f(veg)["state"], f(veg)["points"]) == ("recovered", 0) and f({"basis": "observed", "pct": 30})["points"] == 1
    print("[OK] _crop_stress self-check")


if __name__ == "__main__":
    _self_check()
