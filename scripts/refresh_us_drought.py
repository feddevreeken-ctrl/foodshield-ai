"""
refresh_us_drought.py - US drought (data/us_drought.json), weekly. Keyless.

1. US Drought Monitor (NDMC, USDA, NOAA): percent of each state's area in D0 to D4, latest map and the 12 before it.
2. "U.S. Agricultural Commodities in Drought" (USDA / NDMC, agindrought.unl.edu): percent of each crop's production
   (hay: acreage; livestock: inventory) lying in drought, latest week and a year earlier.
All percentages are cumulative, as published: d1 is D1 or worse. Any failed request keeps the last good file.
"""
from __future__ import annotations

import time
from datetime import date, timedelta

import _nass
from _common import keep_last_good, write_json

OUT = "us_drought.json"
USDM = "https://usdmdataservices.unl.edu/api"
AG = "https://agindrought.unl.edu/Home.aspx/ReturnCropData2020"
WEEKS = 13
# Both services answer JSON only when asked; the agindrought page method also needs the request content type.
JSON = {"Accept": "application/json", "Content-Type": "application/json; charset=utf-8"}
LEVELS = ("d0", "d1", "d2", "d3", "d4")
# key -> (name the site knows, what the percentage is a share of)
CROPS = {k: (s, b) for k, s, b in (
    ("corn", "corn", "production"), ("soybeans", "soybeans", "production"), ("winter_wheat", "winter wheat", "production"),
    ("spring_wheat", "spring wheat", "production"), ("durum_wheat", "durum wheat", "production"),
    ("cotton", "cotton", "production"), ("sorghum", "sorghum", "production"), ("barley", "barley", "production"),
    ("rice", "rice", "production"), ("peanuts", "peanuts", "production"), ("sunflowers", "sunflowers", "production"),
    ("sugarbeets", "sugarbeets", "production"), ("sugarcane", "sugarcane", "production"), ("hay", "hay", "acreage"),
    ("alfalfa_hay", "alfalfa hay", "acreage"), ("cattle", "cattle", "inventory"), ("milk_cows", "milk cows", "inventory"),
    ("hogs", "hogs", "inventory"), ("sheep", "sheep", "inventory"))}


def week(row: dict) -> dict:
    """One weekly row of either service (any key case) to {date, d0..d4}, checked."""
    low = {k.lower(): v for k, v in row.items()}
    out = {"date": str(low.get("mapdate") or low.get("date"))[:10]}
    date.fromisoformat(out["date"])
    for k in LEVELS:
        out[k] = float(low[k])
    values = [out[k] for k in LEVELS]
    if any(not 0 <= v <= 100 for v in values) or values != sorted(values, reverse=True):
        raise ValueError(f"not cumulative percentages: {values}")
    return out


def series(rows: list, key: str) -> dict:
    """{area: newest-first weeks} from USDM rows, grouped by the field `key`."""
    by = {}
    for r in rows:
        by.setdefault(r[key], []).append(week(r))
    return {a: sorted(w, key=lambda x: x["date"], reverse=True)[:WEEKS] for a, w in by.items()}


def crop_record(rows: list, basis: str) -> dict:
    """Latest week and the week 52 weeks before it."""
    weeks = {w["date"]: w for w in map(week, rows)}
    latest = max(weeks)
    before = (date.fromisoformat(latest) - timedelta(weeks=52)).isoformat()
    return {"basis": basis, "latest": weeks[latest], "year_ago": weeks.get(before)}


def main() -> int:
    deadline = time.monotonic() + 150
    today = date.today()
    start = today - timedelta(weeks=WEEKS + 2)
    q = {"startdate": f"{start.month}/{start.day}/{start.year}", "enddate": f"{today.month}/{today.day}/{today.year}",
         "statisticsType": 1}

    def usdm(path, aoi):
        return _nass.get(f"{USDM}/{path}/GetDroughtSeverityStatisticsByAreaPercent", deadline,
                         headers=JSON, params={**q, "aoi": aoi}).json()

    def crop(item):
        key, (site_name, basis) = item
        r = _nass.get(AG, deadline, headers=JSON, params={"ctype": f'"{site_name}"', "ltype": '"1"', "loc": '"US"'})
        return key, crop_record(r.json()["d"], basis)

    try:
        states = series(usdm("StateStatistics", ",".join(f for f, _ in _nass.STATES.values())), "stateAbbreviation")
        us = series(usdm("USStatistics", "us"), "areaOfInterest")
        crops = dict(_nass.fetch_all(crop, CROPS.items()))
        as_of = us["CONUS"][0]["date"]
        short = [s for s in _nass.STATES if s not in states or len(states[s]) < WEEKS or states[s][0]["date"] != as_of]
        if short:
            raise ValueError(f"states missing or behind the {as_of} map: {short}")
        if (today - date.fromisoformat(as_of)).days > 20:
            raise ValueError(f"newest map is {as_of}")
        late = {k: c["latest"]["date"] for k, c in crops.items()
                if (date.fromisoformat(as_of) - date.fromisoformat(c["latest"]["date"])).days > 14}
        if late:
            raise ValueError(f"crop figures behind the {as_of} map: {late}")
    except Exception as e:
        keep_last_good(OUT, f"US drought: {type(e).__name__}: {e}")

    data = {"as_of": as_of, "crops_as_of": max(c["latest"]["date"] for c in crops.values()),
            "us": {"conus": us["CONUS"], "total": us.get("Total")},
            "states": {a: {"name": _nass.STATES[a][1], "fips": _nass.STATES[a][0], "weeks": states[a]} for a in _nass.STATES},
            "crops": crops}
    write_json(OUT, data, source="US Drought Monitor (NDMC, USDA, NOAA) and USDA/NDMC Agricultural Commodities in Drought",
               notes=("Percentages are cumulative as published: d0 is D0 or worse, d4 is D4 only. State rows are share of "
                      "area; crop rows share of production (hay: acreage, livestock: inventory) in drought areas, whole US."),
               status="ok", meta={"as_of": as_of, "urls": ["https://droughtmonitor.unl.edu/", "https://agindrought.unl.edu/"]})
    print(f"[OK] us_drought: map {as_of}, {len(states)} states, {len(crops)} commodities")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
