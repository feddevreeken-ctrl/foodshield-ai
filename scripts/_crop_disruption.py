"""_crop_disruption.py - what people, not weather, do to a crop's supply: conflict, strikes, export curbs, port trouble.

Every item carries a step of its own ladder (level, action: _hazard_ladder.py). Kept beside the crop level and never added to it: a war does not make a field dry, and a headline is a claim, not a
reading. One list per country; each item names its kind, the crops it touches (null = any crop), source and date.
  conflict  ACLED via HDX HAPI, by the lines in _conflict_rules.py: the province of a growing region where ACLED gives
            provinces, else a national total that is heavy for that country. Names the regions, crops and field work it can hit.
  curb      an export curb on record and in force by the site's one rule (_policy_rules.restriction_in_force), so an open-ended
            measure nobody has confirmed for 90 days shows as Monitor for a year, with the day it was last confirmed.
  curb_news a tighter export measure as the AMIS Market Monitor reported it in the last REPORT_DAYS (data/trade_policy_reports.json):
            reported, not confirmed by us.
  storm     growing regions inside a cyclone's wind field in the last two weeks (data/storm_regions.json).
  strike, logistics, curb_news, policy   stories of the last 14 days naming the country (data/commodity_news.json).
            Kept only when the crop is named or, for strikes and logistics, when the story is about a food route and its title names one.
            A title that only asks for, weighs or predicts a measure is left out: a wish is not a disruption.
"""
from __future__ import annotations

import re
from datetime import date

import _hazard_ladder as HL
from _conflict_rules import PROVINCE_DEATHS, provinces_of
from _policy_rules import restriction_in_force

NEWS_DAYS = 14
REPORT_DAYS = 60   # AMIS comes out once a month, with gaps of two months in January and August
ASKS = re.compile(r"\b(urges?|urged|calls? (for|on)|called for|seeks?|must|should|asks? for|wants?|pleads?|mulls?|weighs?|considers?|considering|could|may|might|proposes?|demands?)\b", re.I)
MAX_PER_KIND = 3
ROUTE = re.compile(r"\b(ports?|ships?|shipping|vessels?|exports?|canal|strait|rail|trucks?|border|corridor|freight|cargo|strikes?|dockers?|walkout)\b", re.I)
NEWS_KIND = {"labour_action": "strike", "conflict_logistics": "logistics", "export_restriction": "curb_news", "policy_tariff": "policy"}
CROPS_OF = {"maize": ["maize"], "corn": ["maize"], "wheat": ["wheat"], "rice": ["rice"], "soybeans": ["soybeans"], "barley": ["barley"],
            "sorghum": ["sorghum"], "sugar": ["sugarcane", "sugar_beet"], "palm_oil": ["palm_oil"], "palm oil": ["palm_oil"], "coffee": ["coffee"],
            "cocoa": ["cocoa"], "tea": ["tea"], "cotton": ["cotton"], "potatoes": ["potatoes"], "bananas": ["bananas"], "groundnuts": ["groundnuts"],
            "sunoil": ["sunflower"], "rapeoil": ["rapeseed"], "soyoil": ["soybeans"], "maize and maize meal": ["maize"],
            "oilseeds": ["soybeans", "sunflower", "rapeseed"], "pulses": ["beans", "peas", "chickpeas", "lentils", "cowpeas"], "cassava": ["cassava"],
            "citrus": ["oranges", "lemons_limes", "grapefruit"], **{c: [c] for c in ("apples", "pears", "strawberries", "oranges", "lemons_limes", "grapefruit", "mangoes", "pineapples", "coconuts", "cashews", "dates", "chia")}}


def _crops(names):
    return sorted({c for n in names or [] for c in CROPS_OF.get(str(n).lower(), [])})


def _conflict_item(iso, v, regions):
    """The conflict entry of one country, or None. regions: this country's rows of crop_signals.json."""
    adm, deaths = v.get("admin1_fatalities_90d"), v.get("fatalities_90d")
    base = {"source": "ACLED via HDX HAPI", "url": v.get("source_url"), "date": v.get("window_end"), "since": v.get("window_start")}
    if adm is None:
        if not (v.get("crop_trigger") or {}).get("counts"):
            return None
        usual = v.get("usual_fatalities_90d")
        return {**base, "crops": None, "regions": None, "usual": usual, "level": "monitor",
                "text": f"{deaths:,.0f} people killed in armed violence in three months, country-wide"
                        + (f"; {usual:,.0f} is usual" if usual is not None else "") + ". ACLED gives no provinces here, so it may be far from the fields"}
    hit: dict = {}
    for r in regions:
        for p in provinces_of(iso, r.get("admin1"), r.get("area"), adm):
            if adm[p] >= HL.CONFLICT_WATCH:
                hit.setdefault(p, []).append(r)
    if not hit:
        return None
    rows = {r["id"]: r for rs in hit.values() for r in rs}
    steps = {r["id"]: HL.highest(HL.conflict(adm[p], r.get("stage"), PROVINCE_DEATHS) for p, rs in hit.items() if r in rs) for r in rows.values()}
    busy = sorted({f"{r['crop_label']} {r['stage']}" for r in rows.values() if r.get("stage") in ("planting", "harvest")})
    names = sorted(hit, key=lambda p: -adm[p])
    return {**base, "crops": sorted({r["crop"] for r in rows.values()}), "regions": sorted(rows), "level": HL.highest(steps.values()), "region_levels": steps,
            "text": "People killed in armed violence in three months: " + ", ".join(f"{adm[p]:,.0f} in {p}" for p in names[:3])
                    + (f" and {len(names) - 3} more crop provinces" if len(names) > 3 else "")
                    + (f". Field work now: {', '.join(busy[:3])}" if busy else "")}


def build(today, conflict, stories, restrictions, regions=(), reports=None, storms=None, shares=None):
    """{iso: [items]}; each argument may be None (its feed is stale or missing) and is then left out.
    shares: {(iso, crop): % of world exports}, for the last step of the trade ladder."""
    out: dict = {}

    def add(iso, **item):
        rows = out.setdefault(iso, [])
        if sum(r["kind"] == item["kind"] for r in rows) < MAX_PER_KIND:
            item["action"] = HL.ACTION[item["level"]] if item.get("level") else None
            rows.append(item)
    for iso, v in (conflict or {}).items():
        item = isinstance(v, dict) and _conflict_item(iso, v, [r for r in regions if r.get("iso") == iso])
        if item:
            add(iso, kind="conflict", **item)
    for r in restrictions or []:
        start = r.get("effective_date") or r.get("announced_date")
        if r.get("status") != "official":
            continue
        if not restriction_in_force(r, today):      # open-ended, never lifted, not confirmed for 90 days: say so for a year
            seen = str(r.get("confirmed_date") or "")[:10]
            if seen and r.get("source_url") and r.get("commodity") and not r.get("ends_date") and not r.get("lifted_date") and (today - date.fromisoformat(seen)).days <= 365:
                add(r["iso"], kind="curb", crops=_crops([r.get("commodity")]) or [str(r.get("commodity")).lower()], level="monitor", export_share=None,
                    text=f"{r.get('commodity')}: {r.get('measure')} last confirmed on {date.fromisoformat(seen):%-d %b %Y}, never reported as lifted", source=r.get("source_name"), url=r["source_url"], date=start, checked=seen)
            continue
        ahead = bool(start) and start[:10] > today.isoformat()[: len(start)]
        named = _crops([r.get("commodity")]) or [str(r.get("commodity")).lower()]
        known = [x for c in named if (x := (shares or {}).get((r["iso"], c))) is not None]      # an export share of 0 is known, a missing one is not
        share = max(known) if known else None
        add(r["iso"], kind="curb", crops=named, text=f"{r.get('commodity')}: {r.get('measure')} " + (f"announced for {start}" if ahead else "in force"),
            level=HL.trade("announced" if ahead else "in_force", r.get("measure"), share), export_share=share,
            source=r.get("source_name"), url=r["source_url"], date=start, checked=r.get("confirmed_date"))
    for r in reports or []:
        if r.get("crops") and r.get("direction") == "tighter" and (today - date.fromisoformat(r["date"])).days <= REPORT_DAYS:
            add(r["iso"], kind="curb_news", level=HL.trade("reported"), crops=r["crops"], text=f"Reported, not confirmed by us: {r['text']}", source=r["source"], url=r["source_url"], date=r["date"])
    where = {r["id"]: r for r in regions}
    by: dict = {}
    for rid, hits in (storms or {}).items():
        for h in hits if rid in where else []:
            by.setdefault((where[rid]["iso"], h["name"], h["to"]), []).append((where[rid], h))
    for (iso, name, to), hit in by.items():
        top = max(h["wind_kmh"] for _, h in hit)
        add(iso, kind="storm", level="monitor" if min(h["from"] for _, h in hit)[:10] > today.isoformat() else "warning",      # winds still to come are a forecast
             crops=sorted({r["crop"] for r, _ in hit}), regions=sorted(r["id"] for r, _ in hit),
            text=f"{name}: winds of {top} km/h or more over {', '.join(sorted({r['area'] for r, _ in hit})[:3])}", source="GDACS wind field",
            url=hit[0][1].get("url"), date=to, since=hit[0][1]["from"])
    for s in sorted(stories or [], key=lambda x: str(x.get("last_seen")), reverse=True):
        kind, seen = NEWS_KIND.get(s.get("event_type")), str(s.get("last_seen") or "")[:10]
        try:
            old = (today - date.fromisoformat(seen)).days
        except ValueError:
            continue
        crops = _crops(s.get("commodities"))
        route = any(r.get("rule") == "food_route" for r in s.get("reasons") or []) and ROUTE.search(s.get("title") or "")
        iso = s.get("place_iso") or ((s.get("countries") or [None])[0])
        if kind != "strike" and ASKS.search(s.get("title") or ""):
            continue
        if not kind or not iso or old > NEWS_DAYS or not (crops or (kind in ("strike", "logistics") and route)):
            continue
        add(iso, kind=kind, level=HL.trade("news") if kind == "curb_news" else "watch", crops=crops or None, text=s.get("title"), source=s.get("source"), url=s.get("url"), date=seen)
    return out


def for_crop(items, crop):
    return [i for i in items or [] if not i["crops"] or crop in i["crops"]]


if __name__ == "__main__":   # self-check
    d = date(2026, 12, 24)
    st = {"event_type": "labour_action", "last_seen": "2026-12-23T10:00:00", "place_iso": "ARG", "commodities": ["soybeans"], "title": "t", "url": "u", "reasons": []}
    sdn = {"fatalities_90d": 3479, "admin1_fatalities_90d": {"North Kordofan": 498, "Gedaref": 3}, "crop_trigger": {"counts": True}, "window_end": "2026-11-30"}
    regs = [{"id": "a", "iso": "SDN", "crop": "millet", "crop_label": "millet", "area": "North Kordofan", "stage": "harvest"},
            {"id": "b", "iso": "SDN", "crop": "wheat", "crop_label": "wheat", "area": "Gedaref", "stage": "planting"}]
    got = build(d, {"SDN": sdn, "FRA": {"fatalities_90d": 3}}, [st, {**st, "last_seen": "2026-11-01"}, {**st, "commodities": [], "place_iso": "BRA"},
                {**st, "event_type": "policy_tariff", "place_iso": "IND", "title": "Mills urge rice export curbs"}],
                [{"iso": "ZMB", "commodity": "Maize", "measure": "export ban", "status": "official", "announced_date": "2026-11", "confirmed_date": "2026-12-01", "source_url": "x"},
                 {"iso": "MWI", "commodity": "Maize", "measure": "export ban", "status": "official", "announced_date": "2025-11", "confirmed_date": "2026-06-02", "source_url": "x"},
                 {"iso": "IND", "commodity": "Sugar", "measure": "export ban", "status": "official", "effective_date": "2026-05-13", "ends_date": "2026-09-30", "source_url": "x"}], regs)
    assert set(got) == {"SDN", "ARG", "ZMB", "MWI"} and got["MWI"][0]["level"] == "monitor" and len(got["ARG"]) == 1, got
    assert got["SDN"][0]["regions"] == ["a"] and got["SDN"][0]["level"] == "alert", got["SDN"]
    assert got["ZMB"][0]["level"] == "warning" and got["ARG"][0]["level"] == "watch", got
    assert for_crop(got["ARG"], "soybeans") and not for_crop(got["ARG"], "wheat") and for_crop(got["SDN"], "millet") and not for_crop(got["SDN"], "wheat")
    print("ok")
