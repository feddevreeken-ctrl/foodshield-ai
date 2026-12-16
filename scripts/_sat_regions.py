"""_sat_regions.py -- the crop regions the three satellite feeds report on (refresh_sat_vegetation.py,
refresh_sat_rain.py, refresh_sat_fires.py).

One row per early-warning growing area (refresh_ew_weather.EW_POINTS: id, iso, crop, area, lat, lon), plus every
field-outlook point of refresh_crop_stress.POINTS that the early-warning list does not already hold (same iso, crop,
lat and lon). The satellite files key their "regions" block by these ids, so scripts/build_early_warning.py finds a
row by its own id.

VHP_ADMIN1 names the NOAA STAR province (admin-1, as NOAA's own province list spells it) whose cropland-averaged
Vegetation Health series stands for the row: the province that holds the row's point. Where NOAA's admin-1 unit is a
district (Malawi) the district holding the point is used. A name NOAA does not list leaves the row on its country's
cropland series, and the record says so.
"""
from __future__ import annotations

import refresh_crop_stress as _cs

# The early-warning list is owned by refresh_ew_weather.py. An import failure must surface: silently falling back to
# an empty list would drop every early-warning region from the satellite files and blank their indicators.
from refresh_ew_weather import EW_POINTS as _EW
import _crop_regions as _CR

if not _EW:
    raise RuntimeError("refresh_ew_weather.EW_POINTS is empty; the satellite feeds would lose every early-warning region")

VHP_ADMIN1 = {
    "usa-corn": "Iowa", "usa-soy": "Illinois", "usa-wheat": "Kansas",
    "bra-soy-mt": "Mato Grosso", "bra-corn-mt": "Mato Grosso", "bra-soy-pr": "Paraná", "bra-corn-pr": "Paraná",
    "bra-soy-rs": "Rio Grande do Sul", "bra-rice": "Rio Grande do Sul",
    "arg-corn": "Buenos Aires", "arg-wheat": "Buenos Aires", "arg-soy": "Córdoba",
    "ukr-wheat": "Kirovohrad", "ukr-corn": "Poltava", "rus-wheat": "Rostov", "fra-wheat": "Centre",
    "rou-wheat": "Ialomita",
    "ind-wheat": "Punjab", "ind-wheat-mp": "Madhya Pradesh", "ind-rice": "Uttar Pradesh",
    "tha-rice": "Chai Nat", "vnm-rice": "#3",   # NOAA's Vietnam unit 3 is the Mekong River Delta (name not ASCII)
    "idn-rice": "Jawa Timur", "idn-palm": "Riau", "mys-palm": "Johor",
    "aus-wheat-nsw": "New South Wales", "aus-wheat-wa": "Western Australia", "aus-sorghum": "Queensland",
    "zaf-corn": "Orange Free State", "zaf-sorghum": "Orange Free State",
    "zwe-corn": "Mashonaland West", "zwe-sorghum": "Masvingo", "zmb-corn": "Central", "mwi-corn": "Blantyre",
    "moz-corn": "Manica", "ken-corn": "Rift Valley", "tza-corn": "Mbeya", "eth-sorghum": "Oromia",
    "nga-sorghum": "Kaduna", "nga-corn": "Kaduna", "chn-corn": "Jilin", "chn-wheat": "Henan",
    "mar-wheat": "Chaouia - Ouardigha",
    # 2026-12-14 rows (NOAA province lists checked the same day)
    "vnm-coffee": "#8",   # NOAA's Vietnam unit 8 is Tay Nguyen, the Central Highlands (name not ASCII)
    "bra-coffee": "Minas Gerais", "col-coffee": "Caldas", "eth-coffee": "Oromia", "civ-cocoa": "Bas-Sassandra",
    "gha-cocoa": "Ashanti", "ind-sugar-mh": "Maharashtra", "ind-sugar-up": "Uttar Pradesh", "tha-sugar": "Khon Kaen",
    "bra-sugar": "São Paulo", "mys-palm-sabah": "Sabah", "ind-cotton": "Gujarat", "usa-cotton": "Texas",
    "pak-wheat": "Punjab", "sen-groundnuts": "Kaolack", "ner-millet": "Maradi",
}

VHP_LABEL = {"vnm-rice": "Mekong River Delta",   # NOAA's own spelling of unit 3 is not ASCII-clean
             "vnm-coffee": "Central Highlands"}

# Country-level cropland series beyond the rows' own countries: main grain exporters and importers, and the
# countries with the largest food-insecure populations.
EXTRA_COUNTRIES = ["CAN", "MEX", "KAZ", "TUR", "IRN", "PAK", "BGD", "MMR", "PHL", "EGY", "DZA", "SDN", "SSD",
                   "SOM", "UGA", "NER", "MLI", "BFA", "TCD", "AFG", "YEM", "SYR", "IRQ", "HTI", "GTM", "HND",
                   "MDG", "AGO", "PRY", "URY", "DEU", "POL", "ESP"]


# 2026-12-15: NOAA province of each scripts/_crop_regions.py row (spelled as the row gives it)
for _t in _CR.REGIONS:
    if _t[6]:
        VHP_ADMIN1.setdefault(_t[0], _t[6])


def rows() -> list[dict]:
    out = [{"id": i, "iso": iso, "crop": crop, "area": area, "lat": lat, "lon": lon, "from": "early_warning"}
           for i, iso, crop, area, lat, lon in _EW]
    ids = {r["id"] for r in out}
    # the wider crop-region list (satellite feeds only; scripts/_crop_regions.py)
    out += [{"id": t[0], "iso": t[1], "crop": t[2], "area": t[3], "lat": t[4], "lon": t[5], "from": "crop_regions"}
            for t in _CR.REGIONS if t[0] not in ids]
    have = {(r["iso"], r["crop"], r["lat"], r["lon"]) for r in out}
    for iso, crop, area, lat, lon in _cs.POINTS:
        if (iso, crop, lat, lon) in have:
            continue
        rid = f"{iso.lower()}-{crop}"
        while any(r["id"] == rid for r in out):
            rid += "-2"
        out.append({"id": rid, "iso": iso, "crop": crop, "area": area, "lat": lat, "lon": lon, "from": "crop_stress"})
        have.add((iso, crop, lat, lon))
    return out


def countries() -> list[str]:
    return sorted({r["iso"] for r in rows()} | set(EXTRA_COUNTRIES))
