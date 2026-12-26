"""
refresh_ew_weather.py - weather indicators for the early-warning table (data/early_warning.json).

One grid point inside each main export or import growing area (EW_POINTS). Per point:

  * Forecast (MODELLED): ECMWF EC46 extended-range ensemble, 51 members, 46 days, daily Tmax, Tmin and rain, through
    Open-Meteo's seasonal API (https://seasonal-api.open-meteo.com/v1/seasonal). Same source as
    refresh_crop_stress.py. Open-Meteo's free tier is for non-commercial use; attribution "Weather data by
    Open-Meteo.com"; ECMWF data CC-BY-4.0.
  * History behind the forecast odds: NASA POWER daily point API
    (https://power.larc.nasa.gov/api/temporal/daily/point, community AG, no key): PRECTOTCORR (rain, MERRA-2
    bias-corrected with GPCP), T2M_MAX, T2M_MIN and GWETROOT (root-zone soil wetness, 0-100 cm, 0 = dry, 1 = saturated;
    MERRA-2 to the end of its record, then GEOS-IT). One request per point returns 1991 to a few days ago, so the
    1991-2020 history costs one call per point instead of the ~780 weighted Open-Meteo calls a 30-year ERA5 pull
    costs (10,000 a day on the free tier). Cached in data/ref/ew_power_clim.json.gz. 1991-2020 only: POWER's
    record from about 2021 on (GEOS-IT) drifts badly at some points (Johor: 25,187 mm of rain in 2026, root-zone
    wetness creeping to 0.99; checked 2026-12-14), so POWER is NOT used for anything observed now.
  * Season so far and soil now (OBSERVED, reanalysis): ERA5 through Open-Meteo's archive API (models=era5), daily
    rain and soil_moisture_0_to_100cm_mean (m3/m3), against ERA5 1991-2020 for the same days. That history costs
    ~780 weighted calls per point, so it is cached in data/ref/ew_era5_clim.json.gz and filled one point per cron
    run (MAX_NEW_ERA5); rows whose ERA5 history is not in yet show no soil or season-rain reading.

  Per point and in-season forecast days (first planting month to last harvest month):
    dry   share of runs whose rain total is below the 1991-2020 20th percentile for the same days (20% normal)
    wet   share of runs above the 1991-2020 80th percentile (20% normal)
    heat  share of runs with more days at or above the crop's heat limit than the 1991-2020 90th percentile
          (10% normal); limits as in refresh_crop_stress.HEAT_C (Hatfield & Prueger 2015); withheld when the model and
          history differ by more than 2 C in mean Tmax, or when the history p90 is below one day
    frost share of runs with at least one day below 0 C (the ETCCDI frost-day definition), and the share of 1991-2020
          years with one; withheld when mean Tmin differs by more than 2 C
  Observed (ERA5):
    season rain  rain from the first day of the planting month (oil palm: last 90 days) to the latest ERA5 day,
                 ranked against the same days in 1991-2020
    soil         mean 0-100 cm soil moisture over the latest 7 ERA5 days, ranked against the same 7 days in 1991-2020

Output: data/ew_weather.json. Calendars: data/crop_calendars.json, plus EXTRA_CAL below for crops it lacks.
"""
from __future__ import annotations

import gzip
import json
import os
import time
from datetime import date, timedelta

import numpy as np

import _crop_regions as _CR
from _common import DATA_DIR, http_get, keep_last_good, write_json

FORECAST_URL = "https://seasonal-api.open-meteo.com/v1/seasonal"
POWER_URL = "https://power.larc.nasa.gov/api/temporal/daily/point"
POWER_VARS = ("PRECTOTCORR", "T2M_MAX", "T2M_MIN", "GWETROOT")   # GWETROOT kept in the cache, not used
CLIM_PATH = DATA_DIR / "ref" / "ew_power_clim.json.gz"
ARCHIVE_URL = "https://archive-api.open-meteo.com/v1/archive"
ERA5_PATH = DATA_DIR / "ref" / "ew_era5_clim.json.gz"
ERA5_VARS = ("precipitation_sum", "soil_moisture_0_to_100cm_mean")
MAX_NEW_ERA5 = 1   # per cron run: three 10-year chunks with 65 s pauses, ~200 s
CLIM_YEARS = (1991, 2020)
OUT = "ew_weather.json"

# Same limits as the field weather outlook (refresh_crop_stress.HEAT_C, Hatfield & Prueger 2015). Wheat and oil palm
# have no value in that paper, so they get no heat measure.
HEAT_C = {"corn": 35.0, "soybeans": 35.0, "rice": 33.0, "sorghum": 33.0}

# Calendars data/crop_calendars.json does not hold, read from the archived USDA FAS/IPAD crop calendar charts (same
# source family as crop_calendars.json). Russia's chart also dates flowering, so that row gets a dated flowering stage.
_IPAD = "https://web.archive.org/web/{ts}id_/https://ipad.fas.usda.gov/rssiws/al/crop_calendar/images/{name}_calendar.png"
EXTRA_CAL = {
    ("RUS", "wheat"): {"plant": [9, 10], "flower": [5, 6], "harvest": [7], "dormant": [11, 12, 1, 2, 3],
                       "source": _IPAD.format(ts="20210319175124", name="rs_rs_southern"),
                       "note": "Winter wheat, Southern District: planting late Aug-Oct, dormancy Nov-Mar, flowering late May-mid Jun, harvest Jul."},
    ("RUS", "corn"): {"plant": [4, 5], "flower": [7], "harvest": [9, 10],
                      "source": _IPAD.format(ts="20210319175124", name="rs_rs_southern"),
                      "note": "Corn, Southern District: planting Apr-May, flowering Jul, harvest Sep-Oct."},
    ("CHN", "corn"): {"plant": [5], "harvest": [10],
                      "source": _IPAD.format(ts="20200506225154", name="che_ch"),
                      "note": "Corn (Northeast, spring): planting late Apr-mid May, harvest late Sep-Oct."},
    ("CHN", "wheat"): {"plant": [10], "harvest": [6], "dormant": [12, 1, 2],
                       "source": _IPAD.format(ts="20200506225154", name="che_ch"),
                       "note": "Wheat (Winter): planting late Sep-Oct, harvest late May-mid Jun. Dec-Feb dormancy is FoodShield's rule for northern winter wheat, not on the chart."},
    ("IDN", "palm_oil"): {"perennial": True, "note": "Oil palm is a perennial tree crop harvested all year; no season window."},
    ("MYS", "palm_oil"): {"perennial": True, "note": "Oil palm is a perennial tree crop harvested all year; no season window."},
    # 2026-12-14 (owner: "add more crop data throughout"). Cotton, groundnut and millet rows read from the same archived
    # USDA FAS/IPAD charts (Senegal and Niger charts archived 2024-03-29). Coffee, cocoa and sugarcane have no row on
    # any IPAD chart; they are tree or ratoon crops standing in the field all year, so they take the year-round rule
    # (FoodShield rule, as for oil palm) and carry no season window.
    ("IND", "cotton"): {"plant": [4, 5, 6, 7], "harvest": [9, 10, 11, 12],
                        "source": _IPAD.format(ts="20210321134433", name="sasia_in"),
                        "note": "Cotton (Kharif), India-wide chart: planting Apr-Jul, mid-season Aug, harvest Sep-Dec. The chart is national, not Gujarat's own."},
    ("USA", "cotton"): {"plant": [4, 5], "harvest": [10, 11, 12],
                        "source": _IPAD.format(ts="20210319163943", name="us_us"),
                        "note": "Cotton, US-wide chart: planting Apr-May, mid-season Jun-Sep, harvest Oct-Dec. The chart is national, not the Texas High Plains' own."},
    ("SEN", "groundnuts"): {"plant": [6, 7], "harvest": [11, 12, 1, 2],
                            "source": _IPAD.format(ts="20240329133547", name="wafrica_sg"),
                            "note": "Peanut: planting Jun-Jul, mid-season Aug-Oct, harvest Nov to Feb of the next year."},
    ("NER", "millet"): {"plant": [6, 7], "harvest": [9, 10],
                        "source": _IPAD.format(ts="20240329133552", name="wafrica_ng"),
                        "note": "Millet: planting mid Jun-mid Jul, mid-season Jul-Aug, harvest Sep-Oct."},
}
_YEAR_ROUND = {
    "coffee": "Coffee is a perennial tree crop; no USDA FAS/IPAD chart has a coffee row. FoodShield applies the year-round rule (dry, soil, satellite), as for oil palm; no season window.",
    "cocoa": "Cocoa is a perennial tree crop; no USDA FAS/IPAD chart has a cocoa row. FoodShield applies the year-round rule (dry, soil, satellite), as for oil palm; no season window.",
    "sugarcane": "Sugarcane stands in the field 12-18 months and is ratooned; no USDA FAS/IPAD chart has a sugarcane row. FoodShield applies the year-round rule (dry, soil, satellite); no season window.",
}
for _iso, _crop in (("VNM", "coffee"), ("BRA", "coffee"), ("COL", "coffee"), ("ETH", "coffee"), ("CIV", "cocoa"),
                    ("GHA", "cocoa"), ("IND", "sugarcane"), ("THA", "sugarcane"), ("BRA", "sugarcane")):
    EXTRA_CAL[(_iso, _crop)] = {"perennial": True, "note": _YEAR_ROUND[_crop]}

# Northern-hemisphere autumn-sown cereals, rapeseed and pulses in crop_calendars.json (sown Aug-Dec, cut the next summer, 34N or
# further north): a month between sowing and harvest is dormant where its 1991-2020 mean temperature is below 5 C, the
# ETCCDI growing-season threshold (data/ref/winter_temps.json, refresh_winter_temps.py). In mild winters (Andalusia,
# southern Italy) the crop grows on and is scored. Points without a temperature yet use Dec-Feb.
WINTER_DORMANT = [12, 1, 2]
DORMANT_BELOW_C = 5.0
WINTER_CROPS = ("wheat", "barley", "rapeseed", "rye", "oats", "peas", "chickpeas", "lentils")
WINTER_TEMPS_PATH = DATA_DIR / "ref" / "winter_temps.json"
_WINTER_TEMPS = None

# (id, iso, crop, area, lat, lon). Where a row matches a refresh_crop_stress.POINTS entry, lat/lon are identical so
# the builder can attach that feed's ERA5-based odds.
EW_POINTS = [
    ("usa-corn", "USA", "corn", "Corn Belt (central Iowa)", 41.9, -93.6),
    ("usa-soy", "USA", "soybeans", "Corn Belt (central Illinois)", 40.1, -89.0),
    ("usa-wheat", "USA", "wheat", "Southern Plains winter wheat (central Kansas)", 38.5, -98.5),
    ("bra-soy-mt", "BRA", "soybeans", "Mato Grosso", -12.5, -55.7),
    ("bra-soy-pr", "BRA", "soybeans", "Parana (west)", -24.5, -53.0),
    ("bra-soy-rs", "BRA", "soybeans", "Rio Grande do Sul", -28.3, -53.5),
    ("bra-corn-mt", "BRA", "corn", "Mato Grosso safrinha maize", -12.5, -55.7),
    ("bra-corn-pr", "BRA", "corn", "Parana safrinha maize (west)", -24.5, -53.0),
    ("arg-corn", "ARG", "corn", "northern Buenos Aires and southern Santa Fe", -33.9, -60.6),
    ("arg-soy", "ARG", "soybeans", "southern Cordoba and Santa Fe", -33.0, -62.5),
    ("arg-wheat", "ARG", "wheat", "south-west Buenos Aires", -37.5, -61.5),
    ("ukr-wheat", "UKR", "wheat", "central Ukraine (Kirovohrad)", 48.5, 32.3),
    ("ukr-corn", "UKR", "corn", "central Ukraine (Poltava)", 49.6, 34.5),
    ("rus-wheat", "RUS", "wheat", "Southern District (Krasnodar and Rostov)", 46.3, 40.0),
    ("fra-wheat", "FRA", "wheat", "Beauce and Centre", 48.2, 1.8),
    ("rou-wheat", "ROU", "wheat", "Baragan plain", 44.5, 27.3),
    ("ind-wheat", "IND", "wheat", "Punjab", 30.4, 75.8),
    ("ind-wheat-mp", "IND", "wheat", "Madhya Pradesh", 23.2, 77.4),
    ("ind-rice", "IND", "rice", "Uttar Pradesh kharif rice", 26.8, 81.0),
    ("tha-rice", "THA", "rice", "Central Plain", 15.0, 100.2),
    ("vnm-rice", "VNM", "rice", "Mekong Delta", 10.0, 105.6),
    ("idn-rice", "IDN", "rice", "East Java", -7.5, 111.5),
    ("idn-palm", "IDN", "palm_oil", "Riau, Sumatra", 0.5, 101.5),
    ("mys-palm", "MYS", "palm_oil", "Johor, Peninsular Malaysia", 2.0, 103.3),
    ("aus-wheat-nsw", "AUS", "wheat", "central New South Wales", -33.5, 147.5),
    ("aus-wheat-wa", "AUS", "wheat", "Western Australia wheatbelt", -31.5, 117.5),
    ("aus-sorghum", "AUS", "sorghum", "Darling Downs, Queensland", -27.6, 151.5),
    ("zaf-corn", "ZAF", "corn", "Free State and North West maize belt", -27.3, 26.6),
    ("zwe-corn", "ZWE", "corn", "Mashonaland West", -17.4, 30.2),
    ("zmb-corn", "ZMB", "corn", "Central Province", -14.5, 28.5),
    ("mwi-corn", "MWI", "corn", "Southern Region", -15.6, 35.0),
    ("moz-corn", "MOZ", "corn", "Manica and Sofala", -19.2, 33.5),
    ("ken-corn", "KEN", "corn", "Rift Valley (Uasin Gishu and Trans Nzoia)", 0.8, 35.1),
    ("tza-corn", "TZA", "corn", "Southern Highlands", -8.9, 33.5),
    ("eth-sorghum", "ETH", "sorghum", "central Rift and Oromia", 8.0, 39.0),
    ("nga-sorghum", "NGA", "sorghum", "Kano and Kaduna", 11.5, 8.0),
    ("nga-corn", "NGA", "corn", "Kaduna", 10.5, 7.4),
    ("chn-corn", "CHN", "corn", "Northeast (Jilin)", 44.0, 125.0),
    ("chn-wheat", "CHN", "wheat", "North China Plain (Henan)", 34.5, 114.5),
    ("mar-wheat", "MAR", "wheat", "Chaouia", 33.0, -7.6),
    # 2026-12-14 (owner: "add more crop data throughout"): coffee, cocoa, sugarcane, cotton, Sahel crops, Sabah palm
    # oil and Pakistan's Punjab wheat. One point inside each main producing area.
    ("vnm-coffee", "VNM", "coffee", "Central Highlands (Dak Lak)", 12.7, 108.1),
    ("bra-coffee", "BRA", "coffee", "south Minas Gerais", -21.5, -45.4),
    ("col-coffee", "COL", "coffee", "Eje Cafetero (Caldas)", 5.0, -75.6),
    ("eth-coffee", "ETH", "coffee", "south-west Oromia (Jimma)", 7.7, 36.8),
    ("civ-cocoa", "CIV", "cocoa", "south-west cocoa belt (Soubre)", 5.8, -6.6),
    ("gha-cocoa", "GHA", "cocoa", "Ashanti cocoa belt", 6.4, -1.9),
    ("ind-sugar-mh", "IND", "sugarcane", "western Maharashtra (Satara and Sangli)", 17.7, 74.5),
    ("ind-sugar-up", "IND", "sugarcane", "western Uttar Pradesh (Muzaffarnagar)", 29.5, 77.7),
    ("tha-sugar", "THA", "sugarcane", "Northeast (Khon Kaen)", 16.4, 102.8),
    ("bra-sugar", "BRA", "sugarcane", "Sao Paulo (Ribeirao Preto)", -21.2, -47.8),
    ("mys-palm-sabah", "MYS", "palm_oil", "eastern Sabah (Kinabatangan)", 5.2, 117.9),
    ("ind-cotton", "IND", "cotton", "Gujarat (Saurashtra)", 22.3, 70.8),
    ("usa-cotton", "USA", "cotton", "Texas High Plains (Lubbock)", 33.6, -101.9),
    ("pak-wheat", "PAK", "wheat", "Punjab (Faisalabad)", 31.4, 73.1),
    ("sen-groundnuts", "SEN", "groundnuts", "Groundnut Basin (Kaolack)", 14.0, -15.8),
    ("ner-millet", "NER", "millet", "Maradi", 13.5, 7.1),
]


def is_winter_crop(crop: str, base: dict, lat: float | None) -> bool:
    """Autumn-sown cereal or rapeseed where winters can stop growth (34N and up): not Punjab or Morocco."""
    return bool(crop in WINTER_CROPS and base.get("plant") and base.get("harvest") and base["plant"][0] >= 8
                and base["harvest"][-1] <= 8 and (lat is None or lat >= 34))


def _winter_temps(lat, lon):
    """Twelve monthly mean temperatures (Jan-Dec) at the point, or None."""
    global _WINTER_TEMPS
    if _WINTER_TEMPS is None:
        try:
            _WINTER_TEMPS = json.loads(WINTER_TEMPS_PATH.read_text())["data"]
        except (OSError, ValueError, KeyError) as e:
            print(f"[WARN] winter_temps.json unreadable ({type(e).__name__}); Dec-Feb dormancy used everywhere")
            _WINTER_TEMPS = {}
    return _WINTER_TEMPS.get(f"{lat},{lon}")


def calendar_for(cals: dict, iso: str, crop: str, lat: float | None = None, lon: float | None = None,
                 rid: str | None = None) -> dict | None:
    """Calendar with optional flower and dormant months. A region's own calendar (rid) first, then crop_calendars.json,
    EXTRA_CAL where it has none."""
    extra = EXTRA_CAL.get((iso, crop))
    base = _CR.REGION_CALS.get(rid) or (cals.get(iso) or {}).get(crop)
    if base and base.get("plant") and base.get("harvest"):
        cal = {"plant": list(base["plant"]), "harvest": list(base["harvest"]), "source": base.get("source"),
               "note": base.get("note")}
        if base.get("disputed"):   # sources disagree on the season: build_crop_signals holds such a row at Watch
            cal["disputed"] = base["disputed"]
        if _CR.SECOND_SEASONS.get(rid):
            cal["others"] = [{**{k: r[k] for k in ("name", "plant", "harvest", "source", "note")},
                              **({"disputed": cal["disputed"]} if cal.get("disputed") else {})} for r in _CR.SECOND_SEASONS[rid]]
        if is_winter_crop(crop, cal, lat):
            t = _winter_temps(lat, lon) if lon is not None else None
            if t:
                mid = _months_between(cal["plant"][-1], cal["harvest"][0])[1:-1]
                cal["dormant"] = [m for m in mid if t[m - 1] < DORMANT_BELOW_C]
                cal["dormant_basis"] = ("Months with a 1991-2020 mean temperature below 5 C (NASA POWER; ETCCDI growing-season "
                                        "threshold)" if cal["dormant"] else
                                        "No dormant month: every month between sowing and harvest averages 5 C or more (NASA POWER 1991-2020)")
            else:
                cal["dormant"] = WINTER_DORMANT
                cal["dormant_basis"] = "FoodShield rule: Dec-Feb dormancy for northern autumn-sown crops (no temperature on file for this point)"
        return cal
    return dict(extra) if extra else None


def _months_between(a: int, b: int) -> list[int]:
    """Months from a to b inclusive, wrapping the year end."""
    out, m = [a], a
    while m != b:
        m = m % 12 + 1
        out.append(m)
        if len(out) > 12:
            break
    return out


def _month_start(y: int, m: int) -> date:
    return date(y, m, 1)


def _month_end(y: int, m: int) -> date:
    return (date(y + (m == 12), m % 12 + 1, 1) - timedelta(days=1))


def live(cal: dict | None, today: date) -> dict | None:
    """The calendar of the season to read today, for a crop grown more than once a year in one place. The main season while
    it is in the field; another season (it carries a `name`) when the main one is out of the field, or is at harvest while
    the other is already growing. With nothing in the field: the season that starts first."""
    if not cal or not cal.get("others"):
        return cal
    def state(c):   # (stage today or None, start of this or the next season)
        s = season_for(c, today)
        return next((x["stage"] for x in s["stages"] if x["from"] <= today <= x["to"]), None), s["start"]
    main, others = state(cal), [(state(c), c) for c in cal["others"]]
    if main[0] == "harvest":
        others = [x for x in others if x[0][0] not in (None, "planting", "harvest")]
        return others[0][1] if others else cal
    if main[0]:
        return cal
    field = [c for st, c in others if st[0] not in (None, "harvest")] or [c for st, c in others if st[0]]
    return field[0] if field else min([(main, cal), *others], key=lambda x: x[0][1])[1]


def season_for(cal: dict, today: date) -> dict | None:
    """The season that contains today, else the next one. Stages are whole months:
    planting (calendar planting months), then mid-season months, then harvest months. Where the calendar dates
    flowering (Russia) the mid-season splits into vegetative / flowering / grain fill; dormancy months, where set,
    override. Returns {start, end, in_season, stages: [{stage, from, to}]}"""
    if not cal or cal.get("perennial"):
        return None
    first, last = cal["plant"][0], cal["harvest"][-1]
    if first == last:                      # sowing starts in the month the old crop's harvest ends: a year-long season
        last = (first - 2) % 12 + 1
    months = _months_between(first, last)
    for y0 in (today.year - 1, today.year, today.year + 1):
        start = _month_start(y0, months[0])
        stages, y, prev = [], y0, months[0]
        for i, m in enumerate(months):
            if i and m < prev:
                y += 1
            prev = m
            if m in cal["plant"] and (not stages or stages[-1]["stage"] == "planting" or i == 0):
                st = "planting"
            elif m in cal["harvest"]:
                st = "harvest"
            elif m in (cal.get("dormant") or []):
                st = "dormant"
            elif cal.get("flower"):
                st = "flowering" if m in cal["flower"] else (
                    "vegetative" if not any(s["stage"] == "flowering" for s in stages) else "grain fill")
            else:
                st = "mid-season"
            a, b = _month_start(y, m), _month_end(y, m)
            if stages and stages[-1]["stage"] == st:
                stages[-1]["to"] = b
            else:
                stages.append({"stage": st, "from": a, "to": b})
        end = stages[-1]["to"]
        if start <= today <= end or today < start:
            return {"start": start, "end": end, "in_season": start <= today <= end, "stages": stages}
    return None


def fetch_forecast(points) -> tuple[list[str], list[dict]]:
    out, times = [], None
    for k in range(0, len(points), 10):   # ten points per request keeps each response and its weight modest
        chunk = points[k:k + 10]
        r = http_get(FORECAST_URL, params={"latitude": ",".join(str(p[4]) for p in chunk),
                                           "longitude": ",".join(str(p[5]) for p in chunk), "models": "ecmwf_ec46",
                                           "forecast_days": 46,
                                           "daily": "temperature_2m_max,temperature_2m_min,precipitation_sum"},
                     timeout=120, backoff=20)
        body = r.json()
        body = body if isinstance(body, list) else [body]
        if len(body) != len(chunk):
            raise RuntimeError(f"forecast returned {len(body)} points for {len(chunk)} requested")
        for b in body:
            dl = b.get("daily") or {}
            arr = {}
            for var, key in (("temperature_2m_max", "tmax"), ("temperature_2m_min", "tmin"), ("precipitation_sum", "rain")):
                rows = [dl[x] for x in sorted(dl) if x.startswith(var)]
                if len(rows) < 30:
                    raise RuntimeError(f"forecast point has {len(rows)} {var} members; feed shape changed")
                arr[key] = np.array([[np.nan if v is None else v for v in row] for row in rows], dtype=float)
            if not dl.get("time"):
                raise RuntimeError("forecast point has no time axis")
            times = times or dl["time"]
            out.append(arr)
        if k + 10 < len(points):
            time.sleep(3)
    return times, out


def _power(lat: float, lon: float, start: date, end: date) -> dict:
    r = http_get(POWER_URL, params={"parameters": ",".join(POWER_VARS), "community": "AG", "latitude": lat,
                                    "longitude": lon, "start": start.strftime("%Y%m%d"), "end": end.strftime("%Y%m%d"),
                                    "format": "JSON"}, timeout=120, backoff=10)
    par = (r.json().get("properties") or {}).get("parameter") or {}
    if not all(v in par for v in POWER_VARS):
        raise RuntimeError(f"POWER returned {sorted(par)} for {lat},{lon}")
    days = sorted(par[POWER_VARS[0]])
    out = {"time": [f"{d[:4]}-{d[4:6]}-{d[6:]}" for d in days]}
    for v in POWER_VARS:
        out[v] = [None if (par[v].get(d) is None or par[v][d] <= -999) else round(float(par[v][d]), 3) for d in days]
    return out


def load_clim(points, max_new: int | None = None) -> dict:
    """'lat,lon' -> POWER 1991-2020 daily series, one request per new point, cached."""
    clim = {}
    if CLIM_PATH.exists():
        try:
            with gzip.open(CLIM_PATH, "rt", encoding="utf-8") as fh:
                clim = json.load(fh)
        except (OSError, ValueError) as e:
            print(f"[WARN] ew history cache unreadable ({e}); downloading again")
            clim = {}
    missing = sorted({f"{p[4]},{p[5]}" for p in points} - set(clim))
    if max_new is not None:
        missing = missing[:max_new]
    for n, key in enumerate(missing):
        if n:
            time.sleep(2)
        la, lo = (float(x) for x in key.split(","))
        c = _power(la, lo, date(CLIM_YEARS[0], 1, 1), date(CLIM_YEARS[1], 12, 31))
        if len(c["time"]) < 10900:
            raise RuntimeError(f"POWER returned {len(c['time'])} days for {key}")
        clim[key] = c
        CLIM_PATH.parent.mkdir(parents=True, exist_ok=True)
        tmp = CLIM_PATH.with_suffix(".tmp")
        with gzip.open(tmp, "wt", encoding="utf-8") as fh:
            json.dump(clim, fh, separators=(",", ":"))
        os.replace(tmp, CLIM_PATH)
    return clim


def same_days(c: dict, var: str, days: list[date]) -> np.ndarray:
    """years x days array of var over the same calendar days in each 1991-2020 year (29 Feb dropped). A window that
    crosses 31 Dec continues into the next year of the record. Years with a gap are dropped."""
    idx = {t: i for i, t in enumerate(c["time"])}
    md = [(d.month, d.day) for d in days if not (d.month == 2 and d.day == 29)]
    start = md[0]
    rows = []
    for y in range(CLIM_YEARS[0], CLIM_YEARS[1] + 1):
        vals = []
        for m, d in md:
            i = idx.get(f"{y + (1 if (m, d) < start else 0):04d}-{m:02d}-{d:02d}")
            v = c[var][i] if i is not None else None
            if v is None:
                vals = None
                break
            vals.append(v)
        if vals:
            rows.append(vals)
    return np.array(rows, dtype=float)


def _in_season(season: dict | None, perennial: bool, d: date) -> bool:
    if perennial:
        return True
    return bool(season) and season["start"] <= d <= season["end"]


def forecast_block(crop: str, days: list[date], fc: dict, c: dict, season, perennial: bool) -> dict:
    rain_ok = np.isnan(fc["rain"]).mean(axis=0) < 0.5
    if not rain_ok.any():
        return {"status": "no_forecast"}   # the feed sent no usable day: an outage, not an out-of-season row
    sel = [i for i, d in enumerate(days) if _in_season(season, perennial, d) and rain_ok[i]]
    if len(sel) < 7:
        return {"status": "out_of_season"}
    wdays = [days[i] for i in sel]
    r, tx, tn = fc["rain"][:, sel], fc["tmax"][:, sel], fc["tmin"][:, sel]
    keep = ~np.isnan(r).any(axis=1)
    r, tx, tn = r[keep], tx[keep], tn[keep]
    if r.shape[0] < 30:
        return {"status": "no_forecast"}
    hr = same_days(c, "PRECTOTCORR", wdays)
    if len(hr) < 25:
        return {"status": "no_history"}
    hist_rain = hr.sum(axis=1)
    tot = r.sum(axis=1)
    p20, p80 = float(np.percentile(hist_rain, 20)), float(np.percentile(hist_rain, 80))
    out = {"status": "ok", "window": {"from": wdays[0].isoformat(), "to": wdays[-1].isoformat(), "days": len(sel)},
           "members": int(r.shape[0]),
           "dry": {"share": round(float(np.mean(tot < p20)), 3), "normal": 0.2,
                   "forecast_rain_mm_p50": round(float(np.median(tot)), 1), "history_rain_mm_p20": round(p20, 1),
                   "history_rain_mm_p50": round(float(np.median(hist_rain)), 1), "years": int(len(hist_rain))},
           "wet": {"share": round(float(np.mean(tot > p80)), 3), "normal": 0.2, "history_rain_mm_p80": round(p80, 1)}}
    htx = same_days(c, "T2M_MAX", wdays)
    thr = HEAT_C.get(crop)
    if thr is not None and len(htx) >= 25:
        bias = float(np.nanmean(tx) - htx.mean())
        hd, ch = np.nansum(tx >= thr, axis=1), (htx >= thr).sum(axis=1)
        c90 = float(np.percentile(ch, 90))
        if abs(bias) > 2.0:
            out["heat"] = {"status": "withheld_bias", "threshold_c": thr, "model_minus_history_c": round(bias, 1)}
        elif c90 < 1:
            out["heat"] = {"status": "degenerate", "threshold_c": thr, "history_p90_days": c90,
                           "forecast_days_p50": float(np.median(hd))}
        else:
            out["heat"] = {"status": "ok", "threshold_c": thr, "share": round(float(np.mean(hd > c90)), 3), "normal": 0.1,
                           "forecast_days_p50": float(np.median(hd)), "history_days_p90": c90,
                           "history_days_mean": round(float(ch.mean()), 1), "model_minus_history_c": round(bias, 1)}
    htn = same_days(c, "T2M_MIN", wdays)
    if len(htn) >= 25:
        bias = float(np.nanmean(tn) - htn.mean())
        fshare = float(np.mean(np.nanmin(tn, axis=1) < 0.0))
        hshare = float(np.mean(htn.min(axis=1) < 0.0))
        out["frost"] = {"status": "withheld_bias" if abs(bias) > 2.0 else "ok", "share": round(fshare, 3),
                        "history_share_years": round(hshare, 3), "model_minus_history_c": round(bias, 1),
                        "forecast_tmin_c_min_p50": round(float(np.nanmedian(np.nanmin(tn, axis=1))), 1)}
    return out


def load_era5(points, max_new: int | None, deadline: float | None = None) -> dict:
    """'lat,lon' -> ERA5 1991-2020 daily rain and 0-100 cm soil moisture (Open-Meteo archive, models=era5), cached;
    at most max_new new points per run; points south of 15N first (in season in Dec-Mar). A new point is started
    only with BACKFILL_NEED_S left before `deadline` (time.monotonic()), and a chunk only with 90 s left, so the
    backfill can never push the step past run_all's cap (a point cut short is not saved; the next run redoes it)."""
    clim = {}
    if ERA5_PATH.exists():
        try:
            with gzip.open(ERA5_PATH, "rt", encoding="utf-8") as fh:
                clim = json.load(fh)
        except (OSError, ValueError) as e:
            print(f"[WARN] ERA5 history cache unreadable ({e}); downloading again")
            clim = {}
    order = []
    for p in points:
        k = f"{p[4]},{p[5]}"
        if k not in clim and k not in order:
            order.append(k)
    order.sort(key=lambda k: float(k.split(",")[0]) > 15)
    for n, key in enumerate(order[:max_new] if max_new is not None else order):
        if deadline is not None and deadline - time.monotonic() < BACKFILL_NEED_S:
            print(f"  ERA5 history backfill for {key} left to a later run (time budget)")
            break
        if n:
            time.sleep(70)
        la, lo = key.split(",")
        dl = {"time": [], **{v: [] for v in ERA5_VARS}}
        for k, y0 in enumerate(range(CLIM_YEARS[0], CLIM_YEARS[1] + 1, 10)):
            if k:
                time.sleep(65)
            if deadline is not None and deadline - time.monotonic() < 90:
                raise TimeoutError(f"time budget spent during the ERA5 history backfill for {key}; next run")
            r = http_get(ARCHIVE_URL, params={"latitude": la, "longitude": lo, "start_date": f"{y0}-01-01",
                                              "end_date": f"{min(y0 + 9, CLIM_YEARS[1])}-12-31", "models": "era5",
                                              "daily": ",".join(ERA5_VARS)}, timeout=60, retries=1)
            part = r.json().get("daily") or {}
            if any(len(part.get(v) or []) != len(part.get("time") or []) for v in ERA5_VARS):
                raise RuntimeError(f"ERA5 chunk {y0} for {key} has misaligned arrays")
            for f in dl:
                dl[f] += part.get(f) or []
        if len(dl["time"]) < 10900:
            raise RuntimeError(f"ERA5 archive returned {len(dl['time'])} days for {key}")
        clim[key] = {"time": dl["time"], "rain": dl["precipitation_sum"], "soil": dl["soil_moisture_0_to_100cm_mean"]}
        ERA5_PATH.parent.mkdir(parents=True, exist_ok=True)
        tmp = ERA5_PATH.with_suffix(".tmp")
        with gzip.open(tmp, "wt", encoding="utf-8") as fh:
            json.dump(clim, fh, separators=(",", ":"))
        os.replace(tmp, ERA5_PATH)
        print(f"  ERA5 history cached for {key}")
    return clim


RECENT_CHUNK = 10   # points per batched ERA5 recent request (comma-separated latitude/longitude lists)


def era5_recent_batch(wants: list[tuple[float, float, date]], end: date, deadline: float) -> dict:
    """{(lat, lon, start): {"time", "rain", "soil"} or an Exception}. Points are grouped by start date (so no request
    asks for more days than its rows need, which keeps Open-Meteo's per-location weight as before) and sent
    RECENT_CHUNK at a time. 2026-12-15: replaces one request per point (56 requests with 1.5 s pauses inside a 300 s
    sub-budget; the 15 Dec run was killed at its step cap). Past `deadline` the rest get a TimeoutError."""
    out: dict = {}
    by_start: dict = {}
    for la, lo, st in wants:
        by_start.setdefault(st, [])
        if (la, lo) not in by_start[st]:
            by_start[st].append((la, lo))
    jobs = [(st, pts[k:k + RECENT_CHUNK]) for st, pts in sorted(by_start.items())
            for k in range(0, len(pts), RECENT_CHUNK)]
    waited_429 = False
    for n, (st, chunk) in enumerate(jobs):
        left = deadline - time.monotonic()
        try:
            if left < 20:
                raise TimeoutError(f"ERA5 recent-data time budget spent; next run")
            if n:
                time.sleep(2)
            while True:
                try:
                    r = http_get(ARCHIVE_URL, params={"latitude": ",".join(str(p[0]) for p in chunk),
                                                      "longitude": ",".join(str(p[1]) for p in chunk),
                                                      "start_date": st.isoformat(), "end_date": end.isoformat(),
                                                      "models": "era5", "daily": ",".join(ERA5_VARS)},
                                 timeout=min(90, max(10, left - 5)), retries=2, backoff=20)
                    break
                except RuntimeError as e:
                    left = deadline - time.monotonic()
                    if "429 Client Error" in str(e) and not waited_429 and left > 60 + 30:
                        waited_429 = True   # quota hit: one explicit 60 s wait, then the same chunk again
                        print("[WARN] ew_weather: Open-Meteo 429, waiting 60 s once")
                        time.sleep(60)
                        left = deadline - time.monotonic()
                        continue
                    raise
            body = r.json()
            body = body if isinstance(body, list) else [body]
            if len(body) != len(chunk):
                raise RuntimeError(f"ERA5 returned {len(body)} points for {len(chunk)} requested")
            for (la, lo), b in zip(chunk, body):
                dl = b.get("daily") or {}
                t = dl.get("time") or []
                if any(len(dl.get(v) or []) != len(t) for v in ERA5_VARS):
                    out[(la, lo, st)] = RuntimeError(f"ERA5 recent arrays misaligned at {la},{lo}")
                else:
                    out[(la, lo, st)] = {"time": t, "rain": dl["precipitation_sum"],
                                         "soil": dl["soil_moisture_0_to_100cm_mean"]}
        except Exception as e:  # noqa: BLE001 - recorded on the rows; the forecast still stands
            for la, lo in chunk:
                out[(la, lo, st)] = e
    return out


def era5_recent(lat: float, lon: float, start: date, end: date) -> dict:
    r = http_get(ARCHIVE_URL, params={"latitude": lat, "longitude": lon, "start_date": start.isoformat(),
                                      "end_date": end.isoformat(), "models": "era5", "daily": ",".join(ERA5_VARS)},
                 timeout=60, backoff=20)
    dl = r.json().get("daily") or {}
    t = dl.get("time") or []
    if any(len(dl.get(v) or []) != len(t) for v in ERA5_VARS):
        raise RuntimeError(f"ERA5 recent arrays misaligned at {lat},{lon}")
    return {"time": t, "rain": dl["precipitation_sum"], "soil": dl["soil_moisture_0_to_100cm_mean"]}


def observed_block(season, perennial: bool, recent: dict, c: dict) -> dict:
    """Season-to-date rain rank and 0-100 cm soil moisture rank, ERA5 against ERA5 1991-2020."""
    t = recent["time"]
    last = max((i for i in range(len(t)) if recent["rain"][i] is not None and recent["soil"][i] is not None), default=None)
    if last is None:
        return {"status": "no_data"}
    last_day = date.fromisoformat(t[last])
    out: dict = {"latest_day": last_day.isoformat()}
    idx = {x: i for i, x in enumerate(t)}
    sm_days = [last_day - timedelta(days=k) for k in range(6, -1, -1)]
    sm_now = [recent["soil"][idx[d.isoformat()]] if d.isoformat() in idx else None for d in sm_days]
    if None not in sm_now:
        hs = same_days(c, "soil", sm_days)
        if len(hs) >= 25:
            now = float(np.mean(sm_now))
            hm = hs.mean(axis=1)
            out["soil"] = {"value": round(now, 3), "unit": "m3/m3", "from": sm_days[0].isoformat(), "to": sm_days[-1].isoformat(),
                           "share_years_drier": round(float(np.mean(hm < now)), 3),
                           "history_p50": round(float(np.median(hm)), 3), "years": int(len(hm))}
    if perennial:
        start = last_day - timedelta(days=89)
    elif season and season["in_season"]:
        start = season["start"]
    else:
        start = None
    if start is not None and (last_day - start).days < 14:
        out["season_rain_note"] = f"not computed: season so far is {(last_day - start).days + 1} days, under 15"
    if start is not None and (last_day - start).days >= 14:
        days = [start + timedelta(days=k) for k in range((last_day - start).days + 1)]
        keep = [(d, recent["rain"][idx[d.isoformat()]] if d.isoformat() in idx else None) for d in days if not (d.month == 2 and d.day == 29)]
        if not all(v is not None for _, v in keep):
            out["season_rain_note"] = (f"not computed: ERA5 has no rain for {sum(v is None for _, v in keep)} of "
                                       f"{len(keep)} season days")
        if all(v is not None for _, v in keep):
            hr = same_days(c, "rain", [d for d, _ in keep])
            if len(hr) < 25:
                out["season_rain_note"] = f"not computed: {len(hr)} years of 1991-2020 history on these days, under 25"
            if len(hr) >= 25:
                tot = float(sum(v for _, v in keep))
                ht = hr.sum(axis=1)
                out["season_rain"] = {"rain_mm": round(tot, 1), "from": keep[0][0].isoformat(), "to": keep[-1][0].isoformat(),
                                      "history_p50_mm": round(float(np.median(ht)), 1),
                                      "share_years_drier": round(float(np.mean(ht < tot)), 3),
                                      "share_years_wetter": round(float(np.mean(ht > tot)), 3), "years": int(len(ht)),
                                      "basis": "last 90 days" if perennial else "since the first planting month"}
    out["status"] = "ok"
    return out


# One monotonic deadline for the live readings, well inside run_all's 600 s cap: past it their rows keep the last
# reading (CARRY_DAYS) or say error, so a slow Open-Meteo day writes a valid file (the floors below still apply).
# 2026-12-24: the history backfill (~200 s a point) runs after the file is written. It used to run first, and on slow
# days it left no time for the readings themselves (23 Dec: 7 of 56 points read).
STEP_DEADLINE_S = 420
BACKFILL_NEED_S = 240
BACKFILL_DEADLINE_S = 530   # a chunk starts with 90 s left and takes at most 60 s, so the step ends before 600 s
CARRY_DAYS = 14             # ERA5 itself runs about 6 days behind


def previous_observed() -> dict:
    """Region id -> (observed block, season start) of the file on disk."""
    try:
        rows = json.loads((DATA_DIR / OUT).read_text())["data"]["rows"]
        return {r["id"]: (r.get("observed") or {}, (r.get("season") or {}).get("start")) for r in rows}
    except (OSError, ValueError, KeyError, TypeError) as e:
        print(f"[WARN] ew_weather: no earlier readings to fall back on ({type(e).__name__})")
        return {}


def carry(prev, season: dict | None, today: date, why: str) -> dict | None:
    """The last good reading of a point whose request failed, while it is recent and of the same season; else None."""
    block, start = prev or ({}, None)
    if block.get("status") != "ok" or start != (season or {}).get("start"):
        return None
    if (today - date.fromisoformat(block["latest_day"])).days > CARRY_DAYS:
        return None
    return dict(block, carried=True, carried_reason=why)
FORECAST_FLOOR = 0.8     # share of rows whose forecast block was computed (ok or out of season) needed to publish


def main(max_new: int | None = 2, max_new_era5: int | None = MAX_NEW_ERA5) -> int:
    t0 = time.monotonic()
    deadline = t0 + STEP_DEADLINE_S
    today = date.today()
    cals = json.loads((DATA_DIR / "crop_calendars.json").read_text())["data"]
    try:
        times, fc = fetch_forecast(EW_POINTS)
        clim = load_clim(EW_POINTS, max_new)
    except Exception as e:  # noqa: BLE001
        keep_last_good(OUT, f"EC46 or POWER request failed: {type(e).__name__}: {str(e)[:160]}")
    days = [date.fromisoformat(x) for x in times]
    era5 = load_era5(EW_POINTS, 0)   # history on file only; new history is downloaded after the file is written
    before = previous_observed()
    def _start(pt) -> date:
        cal = live(calendar_for(cals, pt[1], pt[2], pt[4], pt[5], pt[0]), today)
        season = season_for(cal, today) if cal else None
        start = today - timedelta(days=20)
        if cal and cal.get("perennial"):
            start = today - timedelta(days=100)
        elif season and season["in_season"]:
            start = min(start, season["start"])
        return start

    wants = [(pt[4], pt[5], _start(pt)) for pt in EW_POINTS
             if f"{pt[4]},{pt[5]}" in clim and f"{pt[4]},{pt[5]}" in era5]
    recent_cache = era5_recent_batch(wants, today, deadline) if wants else {}
    rows, errors, carried = [], 0, 0
    for pt, f in zip(EW_POINTS, fc):
        pid, iso, crop, area, lat, lon = pt
        cal = live(calendar_for(cals, iso, crop, lat, lon, pid), today)
        perennial = bool(cal and cal.get("perennial"))
        season = season_for(cal, today) if cal else None
        row = {"id": pid, "iso": iso, "crop": crop, "area": area, "lat": lat, "lon": lon,
               "calendar": ({k: cal.get(k) for k in ("plant", "flower", "harvest", "dormant", "dormant_basis", "perennial", "source", "note") if cal.get(k)}
                            if cal else None)}
        if season:
            row["season"] = {"start": season["start"].isoformat(), "end": season["end"].isoformat(),
                             "in_season": season["in_season"],
                             "stages": [{"stage": s["stage"], "from": s["from"].isoformat(), "to": s["to"].isoformat()} for s in season["stages"]]}
        c = clim.get(f"{lat},{lon}")
        if c is None:
            row["status"] = "no_history"
            rows.append(row)
            continue
        row["forecast"] = forecast_block(crop, days, f, c, season, perennial)
        key = f"{lat},{lon}"
        e5 = era5.get(key)
        if e5 is None:
            row["observed"] = {"status": "no_history", "note": "ERA5 1991-2020 history for this point is still being downloaded (one point per run)."}
        else:
            start = today - timedelta(days=20)
            if perennial:
                start = today - timedelta(days=100)
            elif season and season["in_season"]:
                start = min(start, season["start"])
            rkey = (lat, lon, start)   # two crops on one point can need different start dates
            try:
                rec = recent_cache.get(rkey)
                if rec is None:
                    raise RuntimeError("no batched ERA5 recent data for this point")
                if isinstance(rec, Exception):
                    raise rec
                row["observed"] = observed_block(season, perennial, rec, e5)
            except Exception as e:  # noqa: BLE001 - the forecast still stands; the gap is recorded on the row
                err = f"{type(e).__name__}: {str(e)[:120]}"
                row["observed"] = carry(before.get(pid), row.get("season"), today, err)
                if row["observed"]:
                    carried += 1
                else:
                    errors += 1
                    row["observed"] = {"status": "error", "error": err}
        row["status"] = "ok"
        rows.append(row)
    ok = [r for r in rows if r.get("status") == "ok"]
    if not ok:
        keep_last_good(OUT, "no point has history yet")
    if errors > len(rows) // 2:
        keep_last_good(OUT, f"ERA5 recent data failed for {errors} of {len(rows)} points")
    fc_ok = sum(1 for r in rows if (r.get("forecast") or {}).get("status") in ("ok", "out_of_season"))
    ob_ok = sum(1 for r in rows if (r.get("observed") or {}).get("status") == "ok")
    if fc_ok < FORECAST_FLOOR * len(EW_POINTS):
        keep_last_good(OUT, f"forecast computed for only {fc_ok} of {len(EW_POINTS)} points (floor {FORECAST_FLOOR:.0%})")
    coverage = {"forecast_ok": fc_ok, "observed_ok": ob_ok, "observed_carried": carried, "total": len(rows),
                "note": "forecast_ok counts rows whose EC46 block was computed (status ok or out_of_season); "
                        "observed_ok counts rows with ERA5 season rain or soil readings (status ok)"}
    write_json(OUT, {"issued": times[0], "horizon_to": times[-1], "rows": rows, "coverage": coverage}, status="ok",
               source=("ECMWF EC46 extended-range ensemble via Open-Meteo seasonal API (51 members, 46 days, daily Tmax, "
                       "Tmin, rain); NASA POWER daily point API (MERRA-2 / GEOS-IT: PRECTOTCORR, T2M_MAX, T2M_MIN, "
                       "), 1991-2020 history for the forecast odds; ERA5 via Open-Meteo archive (rain, 0-100 cm soil moisture) for season so far and soil now, against ERA5 1991-2020; calendars data/crop_calendars.json and archived "
                       "USDA FAS/IPAD charts"),
               notes=("Forecast MODELLED (raw ensemble, not calibrated against hindcasts); season so far and soil are ERA5 "
                      "reanalysis (observed-based). NASA POWER is used for 1991-2020 only (its post-2021 GEOS-IT record drifts). One grid point per growing area, not an area average. Weather data by "
                      "Open-Meteo.com (CC-BY-4.0, free tier non-commercial); NASA POWER data courtesy of NASA Langley."))
    print(f"[OK] ew_weather: {len(ok)} of {len(rows)} points with history; forecast {times[0]} to {times[-1]}; "
          f"ERA5 readings {ob_ok} ({carried} carried)")
    # the readings are on disk: whatever time is left goes to history for one more point, used from the next run on
    try:
        load_era5(EW_POINTS, max_new_era5, None if max_new is None else t0 + BACKFILL_DEADLINE_S)
    except Exception as e:  # noqa: BLE001 - the point is tried again next run
        print(f"[WARN] ERA5 history download stopped: {type(e).__name__}: {str(e)[:160]}")
    return 0


if __name__ == "__main__":
    import sys
    # by hand: all missing POWER history; ERA5 history for the number of points given (default 6; ~200 s each)
    raise SystemExit(main(max_new=None, max_new_era5=int(sys.argv[1]) if len(sys.argv) > 1 else 6))
