"""What was read but set no level, and where an outside monitor sees more than our levels do. Neither ever changes a level.
Called by build_crop_signals.py; shown on the hover card, in the region view and on the Early warning page."""
from datetime import date

import _crop_ladder as CL
import _outside_witness as OW

ASAP_NEEDS = {1: 2, 2: 3}      # hotspot: our Raised risk or higher agrees; major hotspot: Warning or higher


MONTH = "January February March April May June July August September October November December".split()


def next_crop(r, plant, d90, today):
    """The line on the crop that comes next, where it is sown within four months. Rain before sowing was tested on 12,678 past seasons and said
    too little about the harvest to set a level, so it is information."""
    ahead = [(m - today.month) % 12 for m in plant or []]
    if r["perennial"] or r["stage"] not in ("off season", "harvest") or not ahead or not 0 < min(ahead) <= 4:
        return None
    sown = MONTH[(today.month - 1 + min(ahead)) % 12]
    mm, usual = (d90 or {}).get("mm"), (d90 or {}).get("normal_mm")
    rain = "" if None in (mm, usual) else f" The last 90 days are a dry season here ({round(usual)} mm is normal)." if usual < 60 else f" {round(mm)} mm of rain fell in the last 90 days, usual is {round(usual)}. That is the water it starts with; in past seasons it did not tell how the harvest would be."
    nino = " An El Niño has hurt summer crops here before; it counts from six months before the harvest." if r.get("nino") else ""
    return {"kind": "next", "text": f"The next crop is sown from {sown}.{rain}{nino}"} if rain or nino else None


def noted(r):
    """[{kind, text}] for one region row: unusual readings of a crop in the field that did not set the level."""
    if r["level"] not in CL.STEP or r["stage"] in ("off season", "harvest"):
        return []
    sig, out, side = r["signals"], [], r["hazard"]
    trees, wet_feet = r["perennial"], (sig.get("irrigated_pct") or 0) / 100 >= CL.IRRIGATED
    hot = sig.get("hot_days") or {}
    if hot.get("points") and side != "hot":
        out.append({"kind": "heat", "text": f"{hot['days']} days above {hot['limit_c']} °C in {hot['days_read']} days, usual is {round(hot['usual_days'])}. "
                    + ("In past years such heat did not go with poorer harvests of this crop." if trees else "Heat alone sets no level here; it counts beside weak plants.")})
    v = sig.get("vhi") or {}
    if v.get("basis") == "observed" and (v.get("pct") if v.get("pct") is not None else 50) <= 20 and side != "plants" and (trees or not r["step"]) and "look weaker than usual" not in (r.get("step_reason") or ""):
        out.append({"kind": "plants", "text": f"The plants are weaker than in {round(100 - v['pct'])}% of years for this week. "
                    + ("For tree and year-round crops that alone did not go with poorer harvests, so the water balance decides." if trees else
                       "Canals water this crop, so the level waits for a stronger sign." if wet_feet else "One such reading is not enough for a level.")})
    rain = sig.get("rain") or {}
    if (rain.get("spi_30d") or 0) <= -1.3 and (rain.get("normal_mm_30d") or 0) >= 15 and (trees or not r["step"]) and side != "dry":
        out.append({"kind": "rain", "text": f"{round(rain['mm_30d'])} mm of rain in 30 days, usual is {round(rain['normal_mm_30d'])}. "
                    + ("One dry month is too short to judge a tree crop." if trees else "Canals water this crop." if wet_feet else
                       "A dry month alone did not go with poorer harvests.")})
    if (sig.get("flood") or {}).get("fired"):
        step = sig["flood"].get("step")
        out.append({"kind": "flood", "text": f"More flood water than usual within about 100 km: {'a flood ' + CL.WORD[step] if step in CL.STEP and step != 'none' else 'no flood level'} on the Floods map. It is counted apart from the crop level."})
    return out


def outside(asap, regions, today):
    """{iso: {...}} for countries the JRC lists as a hotspot. gap: our highest level, now or at the last harvest, is lower than theirs."""
    best = {}
    for r in regions:
        steps = [CL.STEP[x] for x in (r["level"], r["result"]) if x in CL.STEP]      # a region that was not judged says nothing
        if steps:
            best[r["iso"]] = max(best.get(r["iso"], 0), *steps)
    out = {}
    for iso, a in sorted((asap or {}).items()):
        code, day = a.get("hotspot_code"), str(a.get("assessment_date") or "")[:10]
        if code not in ASAP_NEEDS or not day or (today - date.fromisoformat(day)).days > OW.ASAP_DAYS:
            continue
        said = OW.trouble(a.get("comment"))
        first = said[0] if said else "Its text names no crop in trouble now: the country is listed for hunger, conflict or its economy."
        out[iso] = {"code": code, "label": "major hotspot" if code == 2 else "hotspot", "date": day, "text": first[:320].rstrip() + ("..." if len(first) > 320 else ""),
                    "our_level": CL.STEPS[best[iso]] if iso in best else None, "gap": bool(said) and best.get(iso, 0) < ASAP_NEEDS[code],
                    "source": "European Commission JRC, ASAP crop hotspots", "url": OW.JRC_URL}
    return out


if __name__ == "__main__":
    base = {"iso": "GHA", "level": "none", "step": 0, "result": None, "stage": "growing", "perennial": True, "hazard": None}
    hot = {"points": 2, "days": 29, "limit_c": 33, "days_read": 30, "usual_days": 16.8}
    got = noted({**base, "signals": {"hot_days": hot}})
    assert got[0]["text"].startswith("29 days above 33 °C in 30 days, usual is 17."), got
    assert not noted({**base, "stage": "off season", "signals": {"hot_days": hot}}) and not noted({**base, "hazard": "hot", "step": 1, "level": "watch", "signals": {"hot_days": hot}})
    a = {"GHA": {"hotspot_code": 1, "assessment_date": "2026-11-11", "comment": "Rain was poor. More. "}, "OLD": {"hotspot_code": 2, "assessment_date": "2026-08-01"}, "SDN": {"hotspot_code": 2, "assessment_date": "2026-11-11"}}
    o = outside(a, [base, {**base, "iso": "SDN", "level": "season_result", "result": "alert"}], date(2026, 12, 26))
    assert set(o) == {"GHA", "SDN"} and o["GHA"]["gap"] and o["GHA"]["text"] == "Rain was poor." and not o["SDN"]["gap"], o
    assert not outside({"SYR": {"hotspot_code": 1, "assessment_date": "2026-11-11", "comment": "Sowing goes on under favourable rain."}}, [], date(2026, 12, 26))["SYR"]["gap"]
    old = {**base, "stage": "off season", "perennial": False}
    assert "from March. 40 mm" in next_crop(old, [3], {"mm": 40, "normal_mm": 90}, date(2026, 12, 26))["text"] and not next_crop(old, [8], {}, date(2026, 12, 26)) and not next_crop(old, [12], {}, date(2026, 12, 26))
    print("ok")
