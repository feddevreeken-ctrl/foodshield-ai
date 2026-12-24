"""_crop_disruption.py - what people, not weather, do to a crop's supply: conflict, strikes, export curbs, port trouble.

Kept beside the crop level and never added to it: a war does not make a field dry, and a headline is a claim, not a
reading. One list per country; each item names its kind, the crops it touches (null = any crop), source and date.
  conflict  1,000 or more people killed in political violence in the last three months on file (ACLED via HDX HAPI), the
            line the map's News and conflict layer uses. Country-wide: it may not touch the growing area.
  curb      an export curb on record and in force (data/trade_restrictions.json).
  strike, logistics, curb_news, policy   stories of the last 14 days naming the country (data/commodity_news.json).
            Kept only when the crop is named or, for strikes and logistics, when the story is about a food route and its title names one.
"""
from __future__ import annotations

import re
from datetime import date

CONFLICT_DEATHS = 1000
# Left out: ACLED's deaths there are mostly from organised crime, which says little about crops or grain routes. Our judgement.
CRIME = {"BRA", "MEX", "ECU"}
NEWS_DAYS = 14
MAX_PER_KIND = 3
ROUTE = re.compile(r"\b(ports?|ships?|shipping|vessels?|exports?|canal|strait|rail|trucks?|border|corridor|freight|cargo|strikes?|dockers?|walkout)\b", re.I)
NEWS_KIND = {"labour_action": "strike", "conflict_logistics": "logistics", "export_restriction": "curb_news", "policy_tariff": "policy"}
CROPS_OF = {"maize": ["maize"], "corn": ["maize"], "wheat": ["wheat"], "rice": ["rice"], "soybeans": ["soybeans"], "barley": ["barley"],
            "sorghum": ["sorghum"], "sugar": ["sugarcane", "sugar_beet"], "palm_oil": ["palm_oil"], "palm oil": ["palm_oil"], "coffee": ["coffee"],
            "cocoa": ["cocoa"], "tea": ["tea"], "cotton": ["cotton"], "potatoes": ["potatoes"], "bananas": ["bananas"], "groundnuts": ["groundnuts"],
            "sunoil": ["sunflower"], "rapeoil": ["rapeseed"], "soyoil": ["soybeans"], "maize and maize meal": ["maize"],
            "oilseeds": ["soybeans", "sunflower", "rapeseed"], "pulses": ["beans", "peas", "chickpeas", "lentils", "cowpeas"], "cassava": ["cassava"]}


def _crops(names):
    return sorted({c for n in names or [] for c in CROPS_OF.get(str(n).lower(), [])})


def build(today, conflict, stories, restrictions):
    """{iso: [items]}; each argument may be None (its feed is stale or missing) and is then left out."""
    out: dict = {}

    def add(iso, **item):
        rows = out.setdefault(iso, [])
        if sum(r["kind"] == item["kind"] for r in rows) < MAX_PER_KIND:
            rows.append(item)
    for iso, v in (conflict or {}).items():
        n = v.get("fatalities_90d") if isinstance(v, dict) else None
        if isinstance(n, (int, float)) and n >= CONFLICT_DEATHS and iso not in CRIME:
            add(iso, kind="conflict", crops=None, text=f"{n:,.0f} people killed in armed violence in three months, country-wide",
                source="ACLED via HDX HAPI", url=v.get("source_url"), date=v.get("window_end"))
    for r in restrictions or []:
        start, end = r.get("effective_date") or r.get("announced_date"), r.get("ends_date")
        if r.get("status") != "official" or not r.get("source_url") or (start and start[:10] > today.isoformat()[: len(start)]) \
                or (end and end < today.isoformat()):
            continue
        add(r["iso"], kind="curb", crops=_crops([r.get("commodity")]) or [str(r.get("commodity")).lower()], text=f"{r.get('commodity')}: {r.get('measure')} in force",
            source=r.get("source_name"), url=r["source_url"], date=start)
    for s in sorted(stories or [], key=lambda x: str(x.get("last_seen")), reverse=True):
        kind, seen = NEWS_KIND.get(s.get("event_type")), str(s.get("last_seen") or "")[:10]
        try:
            old = (today - date.fromisoformat(seen)).days
        except ValueError:
            continue
        crops = _crops(s.get("commodities"))
        route = any(r.get("rule") == "food_route" for r in s.get("reasons") or []) and ROUTE.search(s.get("title") or "")
        iso = s.get("place_iso") or ((s.get("countries") or [None])[0])
        if not kind or not iso or old > NEWS_DAYS or not (crops or (kind in ("strike", "logistics") and route)):
            continue
        add(iso, kind=kind, crops=crops or None, text=s.get("title"), source=s.get("source"), url=s.get("url"), date=seen)
    return out


def for_crop(items, crop):
    return [i for i in items or [] if not i["crops"] or crop in i["crops"]]


if __name__ == "__main__":   # self-check
    d = date(2026, 12, 24)
    st = {"event_type": "labour_action", "last_seen": "2026-12-23T10:00:00", "place_iso": "ARG", "commodities": ["soybeans"], "title": "t", "url": "u", "reasons": []}
    got = build(d, {"SDN": {"fatalities_90d": 4634}, "FRA": {"fatalities_90d": 3}}, [st, {**st, "last_seen": "2026-11-01"}, {**st, "commodities": [], "place_iso": "BRA"}],
                [{"iso": "MWI", "commodity": "Maize", "measure": "export ban", "status": "official", "announced_date": "2025-11", "source_url": "x"},
                 {"iso": "IND", "commodity": "Sugar", "measure": "export ban", "status": "official", "effective_date": "2026-05-13", "ends_date": "2026-09-30", "source_url": "x"}])
    assert set(got) == {"SDN", "ARG", "MWI"} and len(got["ARG"]) == 1, got
    assert for_crop(got["ARG"], "soybeans") and not for_crop(got["ARG"], "wheat") and for_crop(got["SDN"], "wheat")
    print("ok")
