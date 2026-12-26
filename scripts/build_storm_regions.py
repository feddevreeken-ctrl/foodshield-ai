"""build_storm_regions.py - growing regions inside a tropical cyclone's wind field -> data/storm_regions.json

Why: gdacs.json lists storms by country and by a humanitarian colour. That colour is about people: Typhoon Shanshan (2024) was
Green. And a storm in a country is not a storm over its crops. GDACS also publishes each storm's wind field as polygons
(60, 90 and 120 km/h, from the JTWC track; for a storm still moving they include its forecast track). A growing region
counts when its point lies inside the polygon for its crop:
  90 km/h   tall and tree crops, which lodge or snap: maize, sorghum, millet, sugarcane, bananas, plantains, cassava, cocoa,
            coffee, oil palm, cotton, sunflower, and rice from grain fill to harvest
  120 km/h  every other crop, and rice before grain fill
Off-season and dormant fields are left out. The two lines are a FoodShield rule on GDACS's own wind classes. Rain floods
outside the wind field are not covered here (flood_hotspots.json). Shown beside the crop level, never added to it.

OUTPUT data: {region_id: [{name, wind_kmh, from, to, ongoing, alert, url}]}
"""
from __future__ import annotations

import json
from datetime import date, datetime, timedelta, timezone

from _common import DATA_DIR, http_get, keep_last_good, write_json

LIST = "https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH"
OUT = "storm_regions.json"
DAYS = 14          # storms that ended up to two weeks ago: the damage shows in the crop index about then
TALL = {"maize", "sorghum", "millet", "sugarcane", "bananas", "plantains", "cassava", "cocoa", "coffee", "palm_oil", "cotton", "sunflower",
        "apples", "pears", "oranges", "lemons_limes", "grapefruit", "mangoes", "cashews", "coconuts", "dates"}
WIND = {"Poly_Orange": 90, "Poly_Red": 120}


def limit(crop, stage) -> int:
    return 90 if crop in TALL or (crop == "rice" and stage in ("grain fill", "harvest")) else 120


def _in_ring(lon, lat, ring):
    inside = False
    for (x1, y1, *_), (x2, y2, *_) in zip(ring, ring[1:] + ring[:1]):
        if (y1 > lat) != (y2 > lat) and lon < (x2 - x1) * (lat - y1) / (y2 - y1) + x1:
            inside = not inside
    return inside


def inside(lon, lat, geom) -> bool:
    polys = [geom["coordinates"]] if geom["type"] == "Polygon" else geom["coordinates"] if geom["type"] == "MultiPolygon" else []
    return any(_in_ring(lon, lat, p[0]) and not any(_in_ring(lon, lat, h) for h in p[1:]) for p in polys)


def winds_over(regions, features) -> dict:
    """{region id: strongest wind class (km/h) over its point} for the regions whose crop that wind can hurt."""
    out = {}
    for f in features:
        w = WIND.get((f.get("properties") or {}).get("Class"))
        if not w:
            continue
        for r in regions:
            if r.get("stage") == "off season" or r.get("dormant") or w < limit(r["crop"], r.get("stage")):
                continue
            if any(inside(r["lon"] + k, r["lat"], f["geometry"]) for k in (0, 360, -360)):
                out[r["id"]] = max(w, out.get(r["id"], 0))
    return out


def main():
    today = datetime.now(timezone.utc).date()
    regions = json.loads((DATA_DIR / "crop_signals.json").read_text())["data"]["regions"]
    try:
        r = http_get(LIST, params={"eventlist": "TC", "alertlevel": "Green;Orange;Red", "fromDate": (today - timedelta(days=DAYS)).isoformat(),
                                   "pageSize": 100, "pageNumber": 1}, timeout=40)
        storms = [] if r.status_code == 204 else r.json().get("features") or []   # 204 = no storm
        out: dict = {}
        for s in storms:
            p = s["properties"]
            geo = http_get(p["url"]["geometry"], timeout=60)
            feats = [] if geo.status_code == 204 else geo.json().get("features") or []
            for rid, w in winds_over(regions, feats).items():
                out.setdefault(rid, []).append({"name": p.get("eventname") or p.get("name"), "wind_kmh": w, "from": p["fromdate"][:10], "to": p["todate"][:10],
                                                "ongoing": date.fromisoformat(p["todate"][:10]) >= today - timedelta(days=1), "alert": p.get("alertlevel"),
                                                "url": (p.get("url") or {}).get("report")})
    except Exception as e:
        print(f"[FAIL] storm wind fields: {e}")
        keep_last_good(OUT, f"GDACS storm wind fields failed: {e}")
    write_json(OUT, out, source="GDACS cyclone wind fields (JTWC tracks)", meta={"storms_read": len(storms), "days": DAYS},
               notes="Growing regions in season inside a cyclone's wind field: 90 km/h for tall and tree crops and for rice from grain fill, 120 km/h "
                     "for the rest (FoodShield rule). An empty list with storms_read says no storm crossed a growing region.")
    print(f"[OK] storm regions: {len(storms)} storms, {len(out)} growing regions inside a wind field")


if __name__ == "__main__":
    main()
