"""Today's reads for the four-step level (_crop_ladder.py): from the weekly plant series, the rain record and the daily
temperatures of one region to a level, its route and its reason. Called once per region by build_crop_signals.py."""
import math
from datetime import date, timedelta

import _crop_ladder as CL
import _crop_stress as CS
import _enso_shift as E
import _harvest_chance as HC

STEP_DAYS = 28                                         # "about four weeks earlier"
DRY_SEASON_MM = 15                                     # a normal of less rain than this in 30 days is a dry season
STOOD = "It had a Warning earlier this season, and the chance is still at least 1.3 times the usual one, so the Warning stays."
BETTER = "Better at this reading; the level comes down after a second better one."
UNPROVEN = "In past seasons such readings alone did not go with poorer harvests of this crop, so the level stops at Early sign."
CAPPED = " Such readings have no proven record for this crop or country, so the level stops at Raised risk."
CHANCE_CLASS = {"off_season", "no_reading"}            # crop and country are tested; only this season or this week is not read


def plant_ranks(rows, days):
    """Rank of plant health (0-100, against the same week of all other years) on each day: the newest reading up to 13 days old."""
    got = [(date(r[0], 1, 1) + timedelta(days=7 * r[1] - 1), r[0], r[1], r[4]) for r in rows or [] if r[4] is not None]
    by_week = {}
    for _d, y, w, v in got:
        by_week.setdefault(w, []).append((y, v))
    out = []
    for day in days:
        near = [g for g in got if day - timedelta(days=13) <= g[0] <= day]
        if not near:
            out.append(None)
            continue
        _d, y, w, v = max(near)
        past = [b for a, b in by_week[w] if a != y]
        out.append(100 * sum(b < v for b in past) / len(past) if len(past) >= 20 else None)
    return out


def water_need(crop_stage, end, lat, cell, temps):
    """mm of water the crop uses in the 30 days to `end`: crop factor x reference use from daily highs and lows (4 mm a day unread)."""
    i, got = (temps or {}).get("at", {}).get(cell), []
    for n in range(30 if i is not None else 0):
        d = temps["days"].get((end - timedelta(days=n)).isoformat())
        if d and None not in (d[0][i], d[1][i]) and d[0][i] > d[1][i]:
            got.append(CL.et0(d[0][i] / 10, d[1][i] / 10, lat, end.month))
    return CL.KC.get(crop_stage, 0.8) * 30 * (sum(got) / len(got) if len(got) >= 15 else 4.0)


def dry_spells(c):
    """[(last day, points, in a key month)] of this season's 30-day dry spells: the driest of every stage, and the last 30 days."""
    cal, rec, got = c["cal"], c["rain_rec"], []
    spells = [s.get("driest") for s in rec.get("stages") or []] + [rec.get("d30")]
    for x in spells:
        if not x or None in (x.get("spi"), x.get("mm")) or (x.get("normal_mm") or 0) < DRY_SEASON_MM:
            continue                                   # a desert or a dry season: a few mm less is no shortage
        end = date.fromisoformat(x["to"])
        mid = (end - timedelta(days=15)).month
        st = CS.stage_of(cal, mid, c["mb"])
        if st in (None, "dormant", "harvest"):
            continue
        key = CL.in_key(c["crop"], (cal["harvest"][0] - mid) % 12, (mid - cal["plant"][0]) % 12)
        got.append((end, CL.dry_points(x["spi"], x["mm"], water_need(st, end, c["lat"], c["cell"], c["temps"])), key))
    return got


def reads_b(c, end, start, live=True):
    """Three reads four weeks apart, oldest first, for CL.route_b; None before the season began. end = the day of the newest.
    live: soil and a wet month are read today only; a closed season is judged on plants, dry spells, heat and frost."""
    days = [end - timedelta(days=STEP_DAYS * n) for n in (2, 1, 0)]
    sig, sens = c["sig"], c["sig"].get("sens") or {}
    ranks, spells = plant_ranks(c["rows"], days), dry_spells(c)
    now = lambda k, side: min((sig.get(k) or {}).get("points") or 0, sens.get(side, 0)) if live else 0   # noqa: E731
    past = lambda side: max([e["points"] for e in sig.get("earlier") or [] if e["side"] == side and "limit_c" in e] or [0])   # noqa: E731
    out = []
    for n, (day, rank) in enumerate(zip(days, ranks)):
        if start and day < start:
            out.append(None)
            continue
        r = {"plants": rank, "dry_now": max([p for e, p, _k in spells if 0 <= (day - e).days < 30] or [0]),
             "dry_key": max([p for e, p, k in spells if k and e <= day] or [0]), "hot": 0, "cold": 0, "wet": 0, "frost": False,
             "humid": c["humid"], "irrigated": (sig.get("irrigated_pct") or 0) / 100, "sowing": live and c["stage"] == "planting"}
        if n == 2:
            r["hot"], r["cold"] = max(now("hot_days", "hot"), past("hot")), max(now("cold_nights", "cold"), past("cold"))
            r["frost"] = r["cold"] >= 2
            season = sig.get("rain") or {}
            short = str(season.get("window")).startswith("since") and season.get("pct_of_normal") is not None and season["pct_of_normal"] <= 60 and (season.get("normal_mm") or 0) - (season.get("mm") or 0) >= 25
            if live and sens.get("dry") and CL.plant_points(rank) and short:
                r["dry_now"] = max(r["dry_now"], 1)      # a season short of rain counts beside weak plants, never alone
            soil, d30 = sig.get("soil") or {}, c["rain_rec"].get("d30") or {}
            side = soil.get("direction") if live and soil.get("basis") == "observed" and soil.get("fired") else None
            if side == "dry" and sens.get("dry"):
                r["dry_now"] = max(r["dry_now"], 1)
            wet_month = sens.get("wet") and (d30.get("spi") or 0) >= 1.5 and (d30.get("mm") or 0) >= 100
            r["wet"] = int(bool(live and (side == "wet" and sens.get("wet") or wet_month)))      # flood water is a hazard with its own steps (_hazard_ladder.py), never a point here
        out.append(r)
    return out


def why_b(reads, step, capped, planting=False):
    """(plain words for a route B step, its hazard), from the readings themselves."""
    r, prev, side = reads[-1], reads[-2], "plants"
    if step and CL.raw_b(r, prev) < step:       # held from an earlier reading: say what that one saw
        n = next((n for n in (1, 0) if reads[n] and CL.raw_b(reads[n], reads[n - 1] if n else None) >= step), None)
        if n is not None:
            text, side = why_b([None, None][:2 - n] + reads[:n + 1], step, False, planting) if n else why_b([None, reads[0]], step, False, planting)
            text = text.replace(" are weaker", " were weaker").replace(" is weaker", " was weaker").replace(" for this week", " for the week").replace(", and weak four weeks ago too", ", and weak four weeks before that too")
            return f"{'Four' if n else 'Eight'} weeks ago {text[0].lower()}{text[1:]} {BETTER}", side
    bits = []
    weak = CL.plant_points(r["plants"])
    if weak and not (r["irrigated"] >= CL.IRRIGATED and weak < 2):
        bits.append(f"{'the plant cover around the fields is' if planting else 'the plants are'} weaker than in {round(100 - r['plants'])}% of years for this week"
                    + (", and weak four weeks ago too" if prev and prev["plants"] is not None and prev["plants"] <= 20 else ""))
    dry = r["irrigated"] < CL.IRRIGATED and (r["dry_now"] or r["dry_key"] and step >= 3)
    for on, name, text in ((dry, "dry", "less rain than usual, and less than the crop uses" if r["dry_now"] else "a dry spell in the months that decide the yield"),
                           (r["hot"], "hot", "more days than usual above this crop's heat limit"), (r["cold"], "cold", "nights below this crop's cold limit"), (r["wet"], "wet", "too much water")):
        if on:
            bits.append(text)
            side = name if side == "plants" else side
    if not step:
        return None, None
    held = BETTER
    if not bits:
        return held, side
    s = "; ".join(bits)
    return s[0].upper() + s[1:] + "." + (" " + held if CL.raw_b(r, prev) < step else "") + (CAPPED if capped else ""), side


def assess(c):
    """The level block of one region. c is the dict build_crop_signals.main() makes: rid, crop, cal, today, stage, raw, ch (the
    chance block), ref, z, sensitive, sig, fam, rule (the older readings rule), rows (weekly plants), rain_rec, temps, lat, cell, mb,
    humid, proven_country, veg_day, season_start, last (the last level on file and its day, or None)."""
    cal, today, ch = c["cal"], c["today"], c["ch"]
    base = {"route": "B", "tested": False, "result": None, "step_reason": None, "hazard": None, "months_of_effect": None, "phase": None, "as_of": None, "one_signal": None, "held_from": None, "year": None, "met": None, "nino": False}
    if cal["perennial"]:
        got, tree = CL.year_round(c), c.get("tree_nino")
        if got and tree and got["level"] in ("none", "watch") and (got.get("sign") or "dry") == "dry" and not got.get("frost") and (c["sig"].get("irrigated_pct") or 0) / 100 < CL.IRRIGATED:
            alone, was = got["level"] == "none", tree["eras"]
            say = "An El Niño is on: poor harvests of this crop in " + tree["name"] + " came more often in the year after one, " + " and ".join(f"{e['poor_pct']}% against {e['without_pct']}% in {k}" for k, e in was.items()) + ". The cases are few."
            return finish({**base, "route": "C", "level": "watch" if alone else "monitor", "step_reason": f"{say} {'Our own water reading shows no shortage yet, so it is an Early sign.' if alone else 'A water shortage is read here as well: ' + got['reason'].replace('One reading only, so it stops at Early sign.', '').strip()}",
                           "one_signal": alone, "nino": "alone" if alone else "with stress", "hazard": "dry", "year": today.year, **{k: got[k] for k in ("months_of_effect", "phase", "as_of")}})
        if got:
            hit = got["level"] in CL.STEP and got["level"] != "none"
            side = got.get("sign") or ("cold" if got.get("frost") else "wet" if got["reason"].startswith("Flood water") else "dry")
            return finish({**base, "route": "C", "level": got["level"], "tested": bool(got["tested"]), "step_reason": got["reason"], "one_signal": hit,
                           "hazard": side if hit else None, "year": today.year, **{k: got[k] for k in ("months_of_effect", "phase", "as_of")}})
        # a region route C has no water record for: the older readings rule, which has no test behind it for these crops, stops at Raised risk
        return finish({**base, "route": "C", "level": {"warning": "monitor", "alert": "monitor"}.get(c["rule"], c["rule"])})
    st = c["stage"]
    closed = st == "harvest" or st == "off season" and c["raw"] != "dormant"
    why = ch and ch.get("why")
    if not closed and st == "off season":      # winter rest: the winter rule gives an Early sign and never more
        return finish({**base, "level": "watch" if c["fam"] else "winter_rest", "hazard": c["sig"].get("side") if c["fam"] else None})
    if closed and c["closed"]:                 # with more than one season a year, the result is that of the harvest that started last
        c = {**c, **c["closed"]}
        cal, ch = c["cal"], c["ch"]
        why = ch and ch.get("why")
    known = c["ref"] and (c["ref"]["by_crop"].get(c["crop"]) or {}).get("works") and c["iso"] not in c["ref"]["no_skill_countries"]      # "no_reading" is set before the crop is looked up
    if closed:
        if c["rain_rec"] and not c["rain_rec"].get("stages"):      # the season is over: the collector keeps its rain as last_season
            c = {**c, "rain_rec": {**c["rain_rec"], "stages": c["rain_rec"].get("last_season")}}
    if ch and (ch["tested"] or closed and why in CHANCE_CLASS and known):
        year, lead = (HC.closed_year(cal, today), 0) if closed else (ch["year"], ch["lead"])
        reads = HC.season_reads(c["ref"], c["z"], cal, c["sensitive"], year, lead, c["crop"], c["rid"], c.get("nino_at"))
        if closed and reads[-1] is None:       # the harvest month is not read yet: the month before stands
            reads, lead = reads[:-1], 1
        if any(reads):
            step = CL.route_a(reads, ch.get("here", False), not closed and c["veg_day"].day < 14, before_harvest=lead > 0)
            p, u = next(r for r in reversed(reads) if r)[:2]
            out = {**base, "route": "A", "tested": True, "year": year, "p": round(p, 3), "hazard": "plants" if step else None}
            if not closed and step and ch["pct"] <= ch["usual_pct"]:      # rounded to five the two look equal: a flag then needs the whole percents
                ch.update(pct=round(100 * p), usual_pct=round(100 * u))
            if not closed and step > 1 and reads_plants_watered(c, ch):      # canals water this crop, the test comes from other countries: only plants in the lowest tenth say something
                step = 1
            now = [r for r in reads_b(c, date(HC.closed_year(cal, today), cal["harvest"][0], 1) - timedelta(days=1), None, live=False) if r] if closed else \
                [r for r in reads_b(c, c["veg_day"], c["season_start"]) if r]
            seen_b = now[-1] if now else {}
            dry = seen_b.get("irrigated", 0) < CL.IRRIGATED and seen_b.get("dry_key", 0) >= 1
            cause = "Rain was short in the months that decide the yield." if dry else "There were more hot days than usual." if seen_b.get("hot") else "An El Niño that has hurt this crop here before is on." if len(next(r for r in reversed(reads) if r)) > 2 else ""
            newest = max(i for i, r in enumerate(reads) if r)
            firm = CL.firm(step, p, bool(cause), u, reads[:newest])
            stood = firm == 3 and CL.firm(step, p, bool(cause)) < 3      # only the Warning given earlier this season holds it
            held_back, step = firm < step, firm
            if (held_back or stood) and not closed:
                ch["pct"] = math.floor(100 * p + 1e-9)      # 34% and not "about 35%" beside a line of 35%
            if closed:
                got = [r for r in reads if r]
                last = CL.raw_a(got[-1], got[-2] if len(got) > 1 else None)
                if last < step and p < 1.15 * u:      # the season's last reading says nothing unusual is left: an older one does not outlive it
                    step, cause, held_back = last, "", False
                elif last < step:
                    cause = f"{cause} The reading before was worse, and one better reading does not end a level.".strip()
                elif step == 4:
                    cause = f"{cause} {'The reading before said so too.' if len(got) > 1 and CL.witness(*got[-2][:2]) else 'Weak plants and an El Niño say so together.'}".strip()
                return at_harvest({**out, "result": CL.STEPS[min(step, 4 if CL.over(3, p, u) else 2)], "step_reason": f"About {close(p, u, step)}. That is the last reading {'at' if lead == 0 else 'before'} harvest. {held_text(cause) if held_back and step < 3 else cause if step >= 3 or cause.endswith('end a level.') else ''}".strip()}, st, cal, today)
            if seen_b.get("frost") and step < 3:      # the chance reads plants, and they show a frost only weeks later
                return finish({**out, "level": "warning", "hazard": "cold", "one_signal": True, "step_reason": f"A night colder than this crop stands was measured this season. The plants do not show that yet: the tested chance is {ch['pct']}%, usual {ch['usual_pct']}%."})
            plain = reads_b(c, c["veg_day"], c["season_start"]) if not step and p > CL.DOUBT * u else None
            if plain and CL.looks_bad(CL.route_b(plain, c["crop"]), plain[-1]):
                return finish({**out, "level": "watch", "hazard": "plants", "step_reason": f"Plants, water or heat look bad, but the tested chance of a poor harvest is {ch['pct']}%, near the usual {ch['usual_pct']}%. After such readings about 1 harvest in 3 was poor."})
            if step and CL.raw_a(reads[-1], reads[-2] if len(reads) > 1 else None) < step:
                seen = BETTER
            else:
                two = len(reads) > 1 and reads[-2] and CL.over(3, *reads[-2][:2])
                seen = "The reading before said so too." if two and step >= 3 else f"Two separate signs agree: weak {'plant cover on the fields' if st == 'planting' else 'plants'} and an El Niño." if step == 4 else "One reading so far." if step == 3 else "" if held_back else "Not yet confirmed by a second reading." if step == 2 else ""
            if stood:
                seen = STOOD
            elif held_back:
                seen = f"{seen} {held_text(cause)}".strip()
            elif step == 3 and cause:
                seen = f"{cause} {seen}"
            no = ch.get("without_nino_pct")
            moved = f"El Niño is counted in: from the plants alone it would be {no}%. " if no is not None and no != ch["pct"] else ""
            return finish({**out, "level": CL.STEPS[step], "nino": "counted in" if moved else False, "one_signal": False, "step_reason": f"About {ch['pct']}% chance of a poor harvest, usual {'here' if ch['usual_basis'] == 'region' else 'for this crop'} is {ch['usual_pct']}%. {moved}{seen}".strip() if step else None})
        if closed:
            return finish({**base, "level": "not_in_season"})
    just_sown = why == "no_reading" and not c["last"] and c["season_start"] and (today - c["season_start"]).days <= 45 and c["veg_day"]
    if why == "no_reading" and not just_sown or c["rule"] == "no_data":      # losing a reading never raises a level: the last one stands for 21 days
        lv, day = c["last"] or ("not_in_season" if closed else "no_data", None)
        return finish({**base, "route": "A" if why == "no_reading" else "B", "level": lv, "held_from": day})
    if closed:
        first = date(HC.closed_year(cal, today), cal["harvest"][0], 1)
        ends = [s["to"] for s in c["rain_rec"].get("stages") or [] if s.get("driest") and s["to"] < first.isoformat()]
        if not ends or (first - date.fromisoformat(max(ends))).days > 40:
            if not c["rain_rec"] and c["last"]:      # no rain file this run: the last level stands for 21 days, as in the field
                return finish({**base, "level": c["last"][0], "held_from": c["last"][1]})
            return finish({**base, "level": "not_in_season"})      # the rain record is of another season
        reads = reads_b(c, first - timedelta(days=1), None, live=False)
        step = min(CL.route_b(reads, c["crop"], c["proven_country"]), 1 if cal.get("disputed") else 4)
        text, side = why_b(reads, step, False)
        if text:      # the reading is of the weeks before the harvest, not of today
            text = text.replace("lants are weaker", "lants were weaker").replace(" for this week", " for the week, just before the harvest").replace(", and weak four weeks ago too", ", and weak four weeks before that too")
        if c.get("nino") and step in (1, 2) and side != "wet" and not cal.get("disputed"):      # the Warning of the month before does not end because the harvest starts
            up = CL.nino_step(step, 1, reads[-1]["irrigated"], own=E.own(c["nino"].get("crop")))
            text, moved, step = text if up == step else f"{text} The El Niño is a second sign.", up > step, up
        else:
            moved = False
        if not moved and CL.plain_monitor(step, c["crop"]) < step and not reads[-1]["frost"]:
            step, text = 1, f"{text} {UNPROVEN}"
        return at_harvest({**base, "result": CL.STEPS[step], "year": first.year, "step_reason": text, "hazard": side}, st, cal, today)
    reads = reads_b(c, c["veg_day"] or today, c["season_start"])
    step = CL.route_b(reads, c["crop"], c["proven_country"], st == "planting")
    if not c["rain_rec"] and c["last"] and (CL.STEP.get(c["last"][0]) or 0) > step:      # no rain reading is not a normal rain reading: the last level stands for 21 days
        return finish({**base, "level": c["last"][0], "held_from": c["last"][1]})
    if step == 3 and not reads[-1]["frost"] and not CL.in_key(c["crop"], (cal["harvest"][0] - today.month) % 12, (today.month - cal["plant"][0]) % 12):
        step = 2                               # outside the months that decide the yield the crop can still recover
    if cal.get("disputed"):                    # sources disagree on the season: the stage may be wrong
        step = min(step, 1)
    text, side = why_b(reads, step, step == 2 and st != "planting" and CL.route_b(reads, "corn") >= 3, st == "planting")
    nino, seen = c.get("nino"), step
    if nino and not cal.get("disputed"):
        step = CL.nino_step(0 if side == "wet" and step < 3 else step, (cal["harvest"][0] - today.month) % 12, (c["sig"].get("irrigated_pct") or 0) / 100, E.own(nino.get("crop")) and CL.over(3, nino["record"]["poor_pct"] / 100, nino["record"]["without_pct"] / 100), E.own(nino.get("crop")))
        step = max(step, seen)
    if step > seen:
        rec = nino["record"]
        text = " ".join(x for x in (f"A {nino['state']} El Niño is on: in the {rec['years']} harvest years with one, {rec['poor_pct']}% of the regional harvests in {nino['name']} were poor, against {rec['without_pct']}% without one.", text, "" if text else "It is too early to read this from the plants." if (cal["harvest"][0] - today.month) % 12 > 4 else "The plants are not clearly weaker than usual for the time of year.") if x)
        return finish({**base, "level": CL.STEPS[step], "step_reason": text, "hazard": "dry", "one_signal": not seen, "nino": "with stress" if seen else "alone", "year": today.year + (cal["harvest"][0] < today.month)})
    if CL.plain_monitor(step, c["crop"]) < step and not reads[-1]["frost"]:
        step, text = 1, f"{text.replace(CAPPED, '')} {UNPROVEN}"
    return finish({**base, "level": CL.STEPS[step], "step_reason": text, "hazard": side, "one_signal": bool(step) and text.count("; ") == 0, "year": today.year + (cal["harvest"][0] < today.month)})


SETTLE_DAYS = 14
HARVEST_MONTHS = 6


def reads_plants_watered(c, ch):
    if ch.get("here") or (c["sig"].get("irrigated_pct") or 0) / 100 < CL.IRRIGATED:
        return False
    rank = plant_ranks(c["rows"], [c["veg_day"]])[0] if c.get("veg_day") else None
    return rank is None or rank > 10


def settle(now, before, today):
    """A level from plain readings or a water balance stands for 14 days after the last day that met it. before: the region's row of the
    last run, or None. The tested chance needs none of this: it is walked reading by reading."""
    if now["level"] not in CL.STEP:
        return now
    if now["route"] != "A" and before and before.get("route") == now["route"] and before.get("level_year") == now["year"] and before.get("level_met"):
        old = CL.STEP.get(before["level"]) or 0
        if old > now["step"] and (today - date.fromisoformat(before["level_met"])).days <= SETTLE_DAYS:
            text = (before.get("step_reason") or "").replace(" " + BETTER, "")
            return finish({**now, "level": before["level"], "step_reason": f"{text} {BETTER}".strip(), "hazard": before.get("hazard"), "months_of_effect": before.get("months_of_effect"), "met": before["level_met"]})
    return {**now, "met": today.isoformat()}


def held_text(cause):
    """Why a chance over the Warning line is shown as a Raised risk (CL.firm)."""
    need = CL.FIRM if cause else CL.CLEAR
    return f"A Warning starts at {100 * need:.0f}% here{'' if cause else ', because no short rain, heat or El Niño is read beside the plants'}."


def close(p, u, step):
    """'30% chance of a poor harvest, usual here is 20%'; whole percents where rounding to five would make the two look equal."""
    a, b = HC.round5(p), HC.round5(u)
    if step and a <= b or step == 2 and p >= CL.LINES[3][0]:      # near a line the whole percent says on which side it is
        a, b = math.floor(100 * p + 1e-9), round(100 * u)
    return f"{a}% chance of a poor harvest, usual here is {b}%"


def at_harvest(d, stage, cal, today):
    """A poor harvest that is being brought in is news until it is in: a Raised risk, Warning or Alert stands during the harvest months of the
    calendar, six at most. An Early sign or no flag closes when the harvest starts."""
    running = stage == "harvest" and (today.month - cal["harvest"][0]) % 12 < HARVEST_MONTHS
    if running and CL.STEP[d["result"]] >= 2:
        return finish({**d, "level": d["result"], "result": None, "step_reason": f"The harvest is being brought in. {d['step_reason']}"})
    return finish({**d, "level": "season_result"})


def finish(d):
    d["step"] = CL.STEP.get(d["level"])
    d["confirmed"] = (d["step"] or 0) >= 3
    return d
