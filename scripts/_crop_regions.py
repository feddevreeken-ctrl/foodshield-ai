"""_crop_regions.py - crop regions beyond the early-warning list (refresh_ew_weather.EW_POINTS).

The 56 early-warning rows keep their own weather feed (EC46 forecast, ERA5 soil and season rain via Open-Meteo). The
regions here widen the map to the main producing areas of the key food and cash crops. They ride on the keyless
satellite feeds only (scripts/_sat_regions.py adds them): NOAA STAR vegetation health and CHIRPS rain. They are NOT
added to the Open-Meteo collectors: its daily quota is near its limit with the 56 points, and refresh_ew_weather.py
refuses to publish when under 80% of its points have a forecast, so new points there would blank the whole table.

Each row: (id, iso, crop, area, lat, lon, noaa_admin1). lat/lon is one point inside the main growing area (decimal
degrees, rounded to 0.1). noaa_admin1 is the NOAA STAR province holding the point, as NOAA spells it; None or a name
NOAA does not list leaves the row on its country's cropland series, and the record says so. NOAA's Sudan list keeps
the pre-1994 regions, so Gedaref sits in its "Kassala" unit.

A row is listed only where a crop calendar can be cited: data/crop_calendars.json (USDA FAS IPAD charts, FAO GIEWS,
ICCO and similar, each with its URL), refresh_ew_weather.EXTRA_CAL, or the year-round rule below for tree and ratoon
crops. scripts/build_crop_signals.py drops a row whose calendar it cannot resolve and lists it in _meta.dropped.
"""
from __future__ import annotations

import json
from pathlib import Path

# Tree, ratoon and long-cycle root crops: no planting window that matters for a season's output. FoodShield applies
# the year-round rule (dry, soil and satellite signals count in every month), as refresh_ew_weather.py does for oil
# palm, coffee, cocoa and sugarcane. Each note names the published basis.
YEAR_ROUND = {
    "palm_oil": ("Oil palm is a perennial tree crop harvested every month (MPOB and USDA report monthly output).",
                 "https://www.fas.usda.gov/data/production/commodity/4243000"),
    "coffee": ("Coffee is a perennial tree crop; no USDA FAS IPAD chart has a coffee row. Year-round rule.",
               "https://www.fas.usda.gov/data/production/commodity/0711100"),
    "cocoa": ("Cocoa is a perennial tree crop; main and mid crops overlap through the year (ICCO). Year-round rule.",
              "https://icco.org/faq/"),
    "tea": ("Tea bushes are plucked through the year where rain allows. Year-round rule.",
            "https://www.fao.org/markets-and-trade/commodities/tea/en/"),
    "sugarcane": ("Sugarcane stands 12-18 months and is ratooned; no USDA FAS IPAD chart has a sugarcane row. Year-round rule.",
                  "https://www.fas.usda.gov/data/production/commodity/0612000"),
    "cassava": ("Cassava is harvested 8-24 months after planting and can stay in the ground until needed, so there is "
                "no single harvest window (FAO, Save and Grow: Cassava, 2013). Year-round rule.",
                "https://www.fao.org/3/i3278e/i3278e.pdf"),
    "bananas": ("Bananas fruit through the year from successive suckers, so there is no single harvest window (FAO, The World "
                "Banana Economy 1985-2002, 2003). Year-round rule.",
                "https://www.fao.org/4/y5102e/y5102e04.htm"),
    "plantains": ("Plantains fruit through the year from successive suckers, as bananas do (FAO, The World Banana Economy 1985-2002, 2003). "
                  "Year-round rule.", "https://www.fao.org/4/y5102e/y5102e04.htm"),
    # 2026-12-26: fruit, nuts and dates. They stand for years, but most have one harvest season, set by the months since the last bloom:
    # data/ref/perennial_calendar.json holds the bloom, the harvest and the frost limits, each with its source.
    "apples": ("Apple trees stand for years and rest in winter; bloom, fruit growth and harvest are read from the cited calendar.", "https://www.fao.org/4/x0490e/x0490e0b.htm"),
    "pears": ("Pear trees stand for years and rest in winter; bloom, fruit growth and harvest are read from the cited calendar.", "https://www.fao.org/4/x0490e/x0490e0b.htm"),
    "strawberries": ("Strawberry plants are short and stand for one or more seasons; bloom and harvest are read from the cited calendar.", "https://www.fao.org/4/x0490e/x0490e0b.htm"),
    "oranges": ("Orange trees are evergreen with one main bloom a year (FAO crop information, citrus).", "https://www.fao.org/land-water/databases-and-software/crop-information/citrus/en/"),
    "lemons_limes": ("Lemon and lime trees are evergreen and can bloom more than once a year (FAO crop information, citrus).", "https://www.fao.org/land-water/databases-and-software/crop-information/citrus/en/"),
    "grapefruit": ("Grapefruit trees are evergreen with one main bloom a year (FAO crop information, citrus).", "https://www.fao.org/land-water/databases-and-software/crop-information/citrus/en/"),
    "mangoes": ("Mango trees are evergreen with one main bloom and harvest a year in most areas (UF/IFAS).", "https://ask.ifas.ufl.edu/publication/MG216"),
    "pineapples": ("Pineapple plants are made to flower in turn, so fields are cut through the year. Year-round rule.", "https://www.ctahr.hawaii.edu/oc/freepubs/pdf/F_N-32.pdf"),
    "coconuts": ("Coconut palms open a new flower bunch about every month and are picked through the year. Year-round rule.", "https://coconuthandbook.tetrapak.com/chapter/harvesting-and-post-harvest-management"),
    "cashews": ("Cashew trees are evergreen with one bloom and harvest a year (ICAR Directorate of Cashew Research).", "https://cashew.icar.gov.in/?p=8202"),
    "dates": ("Date palms stand for decades and give one harvest a year (FAO, Date palm cultivation).", "http://www.fao.org/4/y4360e/y4360e08.htm"),
}

BASE_REGIONS: list[tuple] = [
    ('usa-corn-ne', 'USA', 'corn', 'Nebraska (Platte valley)', 41.0, -98.0, 'Nebraska'),
    ('usa-corn-il', 'USA', 'corn', 'central Illinois maize', 40.5, -88.9, 'Illinois'),
    ('usa-corn-mn', 'USA', 'corn', 'southern Minnesota', 44.2, -94.5, 'Minnesota'),
    ('usa-soy-ia', 'USA', 'soybeans', 'central Iowa', 42.0, -93.5, 'Iowa'),
    ('usa-soy-mn', 'USA', 'soybeans', 'south-west Minnesota', 44.1, -95.6, 'Minnesota'),
    ('usa-sorghum', 'USA', 'sorghum', 'western Kansas', 38.0, -99.8, 'Kansas'),
    ('usa-rice', 'USA', 'rice', 'Arkansas Delta', 34.8, -91.2, 'Arkansas'),
    ('usa-barley', 'USA', 'barley', 'North Dakota barley', 47.5, -101.0, 'North Dakota'),
    # 2026-12-22: further leading US states (NASS 2025 harvested area); calendars in data/ref/us_state_crop_calendars.json
    ('usa-corn-ks', 'USA', 'corn', 'Kansas maize (south-west and north)', 38.4, -100.0, 'Kansas'),
    ('usa-corn-sd', 'USA', 'corn', 'eastern South Dakota maize', 44.3, -97.2, 'South Dakota'),
    ('usa-corn-in', 'USA', 'corn', 'central Indiana maize', 40.2, -86.5, 'Indiana'),
    ('usa-soy-nd', 'USA', 'soybeans', 'eastern North Dakota soybeans', 46.8, -97.5, 'North Dakota'),
    ('usa-soy-mo', 'USA', 'soybeans', 'northern Missouri soybeans', 39.4, -93.0, 'Missouri'),
    ('usa-soy-in', 'USA', 'soybeans', 'central Indiana soybeans', 40.5, -86.3, 'Indiana'),
    ('usa-soy-sd', 'USA', 'soybeans', 'eastern South Dakota soybeans', 44.2, -97.0, 'South Dakota'),
    ('usa-soy-oh', 'USA', 'soybeans', 'north-west Ohio soybeans', 40.8, -83.9, 'Ohio'),
    ('usa-wheat-ok', 'USA', 'wheat', 'western Oklahoma winter wheat', 36.0, -98.5, 'Oklahoma'),
    ('usa-wheat-tx', 'USA', 'wheat', 'Texas High Plains and Rolling Plains winter wheat', 34.5, -100.5, 'Texas'),
    ('usa-wheat-co', 'USA', 'wheat', 'eastern Colorado winter wheat', 39.5, -103.0, 'Colorado'),
    ('usa-wheat-ne', 'USA', 'wheat', 'western Nebraska winter wheat', 41.2, -102.5, 'Nebraska'),
    ('usa-wheat-mt', 'USA', 'wheat', 'north-central Montana winter wheat', 47.8, -110.8, 'Montana'),
    ('usa-wheat-wa', 'USA', 'wheat', 'eastern Washington winter wheat', 46.9, -118.4, 'Washington'),
    ('usa-swheat-nd', 'USA', 'wheat', 'North Dakota spring wheat', 48.0, -100.5, 'North Dakota'),
    ('usa-swheat-mt', 'USA', 'wheat', 'north-eastern Montana spring wheat', 48.4, -105.5, 'Montana'),
    ('usa-swheat-mn', 'USA', 'wheat', 'north-western Minnesota spring wheat', 47.9, -96.5, 'Minnesota'),
    ('usa-sorghum-tx', 'USA', 'sorghum', 'Texas High Plains sorghum', 35.2, -101.8, 'Texas'),
    ('usa-barley-mt', 'USA', 'barley', 'north-central Montana barley', 48.2, -111.6, 'Montana'),
    ('usa-barley-id', 'USA', 'barley', 'eastern Idaho barley', 43.3, -112.0, 'Idaho'),
    ('usa-cotton-ga', 'USA', 'cotton', 'southern Georgia cotton', 31.5, -83.6, 'Georgia'),
    ('usa-cotton-ar', 'USA', 'cotton', 'north-east Arkansas cotton', 35.6, -90.3, 'Arkansas'),
    ('usa-rice-ca', 'USA', 'rice', 'Sacramento Valley rice', 39.3, -122.0, 'California'),
    ('usa-rice-la', 'USA', 'rice', 'south-west Louisiana rice', 30.3, -92.5, 'Louisiana'),
    ('usa-groundnuts-ga', 'USA', 'groundnuts', 'south-west Georgia peanuts', 31.3, -84.3, 'Georgia'),
    ('usa-groundnuts-tx', 'USA', 'groundnuts', 'west Texas peanuts', 33.2, -102.6, 'Texas'),
    ('usa-groundnuts-al', 'USA', 'groundnuts', 'south-east Alabama peanuts', 31.3, -85.6, 'Alabama'),
    ('usa-potatoes-id', 'USA', 'potatoes', 'Snake River Plain potatoes', 43.0, -113.0, 'Idaho'),
    ('usa-potatoes-wa', 'USA', 'potatoes', 'Columbia Basin potatoes', 46.8, -119.2, 'Washington'),
    ('usa-potatoes-nd', 'USA', 'potatoes', 'Red River Valley potatoes', 48.0, -97.4, 'North Dakota'),
    ('usa-potatoes-co', 'USA', 'potatoes', 'San Luis Valley potatoes', 37.7, -106.0, 'Colorado'),
    ('usa-sugarbeet-mn', 'USA', 'sugar_beet', 'Minnesota Red River Valley sugar beet', 47.5, -96.5, 'Minnesota'),
    ('usa-sugarbeet-nd', 'USA', 'sugar_beet', 'North Dakota Red River Valley sugar beet', 47.3, -97.1, 'North Dakota'),
    ('usa-sugarbeet-id', 'USA', 'sugar_beet', 'south Idaho sugar beet', 42.6, -114.0, 'Idaho'),
    ('usa-sugarbeet-mi', 'USA', 'sugar_beet', 'Michigan Thumb sugar beet', 43.6, -83.4, 'Michigan'),
    ('usa-sugarcane-la', 'USA', 'sugarcane', 'south Louisiana cane', 29.9, -91.2, 'Louisiana'),
    ('usa-sugarcane-fl', 'USA', 'sugarcane', 'Everglades Agricultural Area cane', 26.6, -80.7, 'Florida'),
    ('usa-sunflower-nd', 'USA', 'sunflower', 'North Dakota sunflower', 46.8, -100.0, 'North Dakota'),
    ('usa-sunflower-sd', 'USA', 'sunflower', 'central South Dakota sunflower', 44.5, -99.8, 'South Dakota'),
    ('usa-beans-nd', 'USA', 'beans', 'north-east North Dakota dry beans', 48.4, -97.8, 'North Dakota'),
    ('usa-beans-mn', 'USA', 'beans', 'western Minnesota dry beans', 46.3, -96.0, 'Minnesota'),
    ('usa-beans-mi', 'USA', 'beans', 'Michigan Thumb dry beans', 43.4, -83.1, 'Michigan'),
    # 2026-12-26: oats, rye and canola by USDA NASS area. The world crop grid put 32% of US oats in Texas (NASS: 5%)
    # and 30% of US rye in Oklahoma (NASS: 17%), and canola had no row.
    ('usa-oats-nd', 'USA', 'oats', 'North Dakota oats', 47.3, -101.1, 'North Dakota'),
    ('usa-oats-mn', 'USA', 'oats', 'central Minnesota oats', 45.8, -94.9, 'Minnesota'),
    ('usa-oats-sd', 'USA', 'oats', 'central South Dakota oats', 44.4, -99.8, 'South Dakota'),
    ('usa-oats-wi', 'USA', 'oats', 'central Wisconsin oats', 44.5, -90.1, 'Wisconsin'),
    ('usa-oats-ia', 'USA', 'oats', 'northern Iowa oats', 42.7, -93.3, 'Iowa'),
    ('usa-oats-tx', 'USA', 'oats', 'central Texas winter oats', 31.1, -98.2, 'Texas'),
    ('usa-rye-ok', 'USA', 'rye', 'western Oklahoma rye', 35.9, -98.3, 'Oklahoma'),
    ('usa-rye-nd', 'USA', 'rye', 'central North Dakota rye', 46.9, -99.4, 'North Dakota'),
    ('usa-canola-nd', 'USA', 'rapeseed', 'northern North Dakota canola', 48.3, -101.0, 'North Dakota'),
    ('bra-soy-go', 'BRA', 'soybeans', 'Goias (south-west)', -17.5, -50.5, 'Goiás'),
    ('bra-soy-ba', 'BRA', 'soybeans', 'western Bahia (MATOPIBA)', -12.2, -45.5, 'Bahia'),
    ('bra-soy-ms', 'BRA', 'soybeans', 'Mato Grosso do Sul', -21.5, -54.8, 'Mato Grosso do Sul'),
    ('bra-corn-go', 'BRA', 'corn', 'Goias safrinha maize', -17.8, -50.9, 'Goiás'),
    ('bra-corn-ms', 'BRA', 'corn', 'Mato Grosso do Sul safrinha maize', -22.2, -54.0, 'Mato Grosso do Sul'),
    ('bra-wheat', 'BRA', 'wheat', 'northern Parana wheat', -24.0, -51.5, 'Paraná'),
    ('bra-wheat-rs', 'BRA', 'wheat', 'Rio Grande do Sul Planalto', -28.3, -52.4, 'Rio Grande do Sul'),
    ('bra-sorghum', 'BRA', 'sorghum', 'Goias sorghum', -16.7, -49.3, 'Goiás'),
    ('bra-rice-sc', 'BRA', 'rice', 'Santa Catarina rice', -28.7, -49.4, 'Santa Catarina'),
    ('bra-cocoa', 'BRA', 'cocoa', 'southern Bahia (Ilheus)', -14.8, -39.3, 'Bahia'),
    ('bra-cocoa-pa', 'BRA', 'cocoa', 'Para (Transamazonica)', -3.5, -52.0, 'Pará'),
    ('bra-coffee-es', 'BRA', 'coffee', 'Espirito Santo conilon', -19.0, -40.5, 'Espírito Santo'),
    ('bra-sugar-mg', 'BRA', 'sugarcane', 'Triangulo Mineiro', -19.7, -47.9, 'Minas Gerais'),
    ('bra-sugar-go', 'BRA', 'sugarcane', 'southern Goias cane', -18.0, -49.7, 'Goiás'),
    ('bra-cassava', 'BRA', 'cassava', 'Para cassava', -2.0, -48.0, 'Pará'),
    ('arg-corn-cba', 'ARG', 'corn', 'central Cordoba', -32.0, -63.5, 'Córdoba'),
    ('arg-soy-ba', 'ARG', 'soybeans', 'northern Buenos Aires', -34.5, -60.5, 'Buenos Aires'),
    ('arg-soy-sf', 'ARG', 'soybeans', 'southern Santa Fe', -33.5, -61.5, 'Santa Fe'),
    ('arg-wheat-cba', 'ARG', 'wheat', 'southern Cordoba wheat', -33.5, -63.5, 'Córdoba'),
    ('arg-barley', 'ARG', 'barley', 'south-east Buenos Aires', -38.0, -59.0, 'Buenos Aires'),
    ('arg-sorghum', 'ARG', 'sorghum', 'northern Santa Fe', -29.5, -61.0, 'Santa Fe'),
    ('pry-soy', 'PRY', 'soybeans', 'Alto Parana', -25.8, -55.0, 'Alto Paraná'),
    ('pry-soy-can', 'PRY', 'soybeans', 'Canindeyu', -24.3, -55.2, 'Canindeyú'),
    ('ury-soy', 'URY', 'soybeans', 'Soriano and Rio Negro', -33.2, -57.8, 'Soriano'),
    ('ury-rice', 'URY', 'rice', 'Treinta y Tres', -33.2, -54.0, 'Treinta y Tres'),
    ('ury-wheat', 'URY', 'wheat', 'western Uruguay (Colonia)', -34.0, -57.5, 'Colonia'),
    ('bol-corn', 'BOL', 'corn', 'Santa Cruz lowlands', -17.5, -63.0, 'Santa Cruz'),
    ('mex-corn', 'MEX', 'corn', 'Jalisco rainfed maize', 20.6, -103.0, 'Jalisco'),
    ('mex-corn-mx', 'MEX', 'corn', 'central highlands (Estado de Mexico)', 19.5, -99.6, 'México'),
    ('mex-wheat', 'MEX', 'wheat', 'Yaqui valley, Sonora', 27.4, -109.9, 'Sonora'),
    ('mex-sorghum', 'MEX', 'sorghum', 'Guanajuato (Bajio)', 20.6, -101.2, 'Guanajuato'),
    ('mex-sugar', 'MEX', 'sugarcane', 'central Veracruz', 18.8, -96.4, 'Veracruz'),
    ('mex-coffee', 'MEX', 'coffee', 'Chiapas (Soconusco)', 15.3, -92.3, 'Chiapas'),
    ('gtm-corn', 'GTM', 'corn', 'Dry Corridor (Chiquimula)', 14.8, -89.5, 'Chiquimula'),
    ('gtm-sugar', 'GTM', 'sugarcane', 'Pacific coast (Escuintla)', 14.2, -91.0, 'Escuintla'),
    ('hnd-coffee', 'HND', 'coffee', 'western highlands (Copan)', 14.8, -88.9, 'Copán'),
    ('nic-corn', 'NIC', 'corn', 'Matagalpa and Jinotega', 12.9, -85.9, 'Matagalpa'),
    ('col-coffee-hu', 'COL', 'coffee', 'Huila', 2.5, -75.6, 'Huila'),
    ('col-palm', 'COL', 'palm_oil', 'Meta (eastern plains)', 4.0, -73.0, 'Meta'),
    ('ecu-cocoa', 'ECU', 'cocoa', 'Los Rios and Guayas', -1.5, -79.5, 'Los Ríos'),
    ('per-coffee', 'PER', 'coffee', 'Cajamarca (Jaen) and San Martin', -5.7, -78.8, 'Cajamarca'),
    ('fra-corn', 'FRA', 'corn', 'south-west France (Landes)', 43.7, -0.6, 'Aquitaine'),
    ('fra-barley', 'FRA', 'barley', 'Champagne', 49.0, 4.0, 'Champagne-Ardenne'),
    ('fra-wheat-pic', 'FRA', 'wheat', 'Picardie', 49.7, 2.6, 'Picardie'),
    ('pol-wheat', 'POL', 'wheat', 'Wielkopolska', 52.3, 17.0, 'Greater Poland'),
    ('pol-corn', 'POL', 'corn', 'Lower Silesia and Opole', 50.8, 17.5, 'Opole'),
    ('pol-barley', 'POL', 'barley', 'Kujawy', 52.8, 18.5, 'Kuyavian-Pomeranian'),
    ('rou-corn', 'ROU', 'corn', 'southern plain (Teleorman)', 44.0, 25.3, 'Teleorman'),
    ('rou-barley', 'ROU', 'barley', 'Dobrogea (Constanta)', 44.2, 28.2, 'Constanta'),
    ('rou-soy', 'ROU', 'soybeans', 'Braila and Calarasi', 44.9, 27.6, 'Braila'),
    ('ukr-wheat-od', 'UKR', 'wheat', 'Odesa', 46.7, 30.0, 'Odessa'),
    ('ukr-wheat-kh', 'UKR', 'wheat', 'Kharkiv', 49.5, 36.5, 'Kharkiv'),
    ('ukr-wheat-dp', 'UKR', 'wheat', 'Dnipropetrovsk', 48.4, 35.0, "Dnipropetrovs'k"),
    ('ukr-corn-vn', 'UKR', 'corn', 'Vinnytsia', 49.2, 28.5, 'Vinnytsya'),
    ('ukr-corn-ck', 'UKR', 'corn', 'Cherkasy', 49.4, 32.0, 'Cherkasy'),
    ('ukr-corn-cg', 'UKR', 'corn', 'Chernihiv', 51.3, 31.9, 'Chernihiv'),
    ('rus-wheat-kr', 'RUS', 'wheat', 'Krasnodar', 45.2, 39.0, 'Krasnodar'),
    ('rus-wheat-st', 'RUS', 'wheat', 'Stavropol', 45.0, 42.5, "Stavropol'"),
    ('rus-corn', 'RUS', 'corn', 'Krasnodar maize', 45.4, 40.0, 'Krasnodar'),
    ('tur-wheat', 'TUR', 'wheat', 'Central Anatolia (Konya)', 37.9, 32.5, 'Konya'),
    ('tur-barley', 'TUR', 'barley', 'Central Anatolia (Ankara)', 39.0, 33.0, 'Ankara'),
    ('tur-corn', 'TUR', 'corn', 'Cukurova (Adana)', 37.0, 35.3, 'Adana'),
    ('tur-wheat-se', 'TUR', 'wheat', 'south-east (Sanliurfa)', 37.2, 39.0, 'Sanliurfa'),
    ('mar-barley', 'MAR', 'barley', 'Doukkala-Abda', 32.6, -8.6, 'Doukkala - Abda'),
    ('mar-wheat-fes', 'MAR', 'wheat', 'Saiss (Fes-Meknes)', 33.9, -5.3, 'Meknès - Tafilalet'),
    ('egy-wheat', 'EGY', 'wheat', 'eastern Nile Delta (Sharqia)', 30.7, 31.6, 'Ash Sharqiyah'),
    ('egy-rice', 'EGY', 'rice', 'northern Delta (Kafr el-Sheikh)', 31.1, 30.9, 'Kafr ash Shaykh'),
    ('egy-corn', 'EGY', 'corn', 'Middle Egypt (Minya)', 28.1, 30.7, 'Al Minya'),
    ('irn-wheat', 'IRN', 'wheat', 'Golestan rainfed wheat', 37.0, 55.0, 'Golestan'),
    ('irn-wheat-kz', 'IRN', 'wheat', 'Khuzestan', 31.5, 48.8, 'Khuzestan'),
    ('kaz-wheat', 'KAZ', 'wheat', 'Kostanay', 53.2, 63.6, 'Qostanay'),
    ('kaz-wheat-akm', 'KAZ', 'wheat', 'Akmola', 51.5, 69.5, 'Aqmola'),
    ('kaz-barley', 'KAZ', 'barley', 'North Kazakhstan', 54.0, 69.0, 'North Kazakhstan'),
    ('pak-rice', 'PAK', 'rice', 'Punjab rice belt (Gujranwala)', 32.2, 74.2, 'Punjab'),
    ('pak-wheat-sd', 'PAK', 'wheat', 'Sindh (Hyderabad)', 25.4, 68.4, 'Sind'),
    ('pak-corn', 'PAK', 'corn', 'central Punjab (Okara)', 30.8, 73.5, 'Punjab'),
    ('pak-cotton', 'PAK', 'cotton', 'southern Punjab (Multan)', 30.2, 71.5, 'Punjab'),
    ('pak-sugar', 'PAK', 'sugarcane', 'Rahim Yar Khan', 28.4, 70.3, 'Punjab'),
    ('ind-wheat-up', 'IND', 'wheat', 'western Uttar Pradesh', 28.0, 79.0, 'Uttar Pradesh'),
    ('ind-wheat-hr', 'IND', 'wheat', 'Haryana', 29.2, 76.3, 'Haryana'),
    ('ind-wheat-rj', 'IND', 'wheat', 'eastern Rajasthan', 26.0, 76.5, 'Rajasthan'),
    ('ind-rice-pb', 'IND', 'rice', 'Punjab rice', 30.9, 75.6, 'Punjab'),
    ('ind-rice-wb', 'IND', 'rice', 'West Bengal', 23.0, 88.0, 'West Bengal'),
    ('ind-rice-ap', 'IND', 'rice', 'Godavari delta (Andhra Pradesh)', 16.7, 81.8, 'Andhra Pradesh'),
    ('ind-rice-od', 'IND', 'rice', 'coastal Odisha', 20.5, 85.8, 'Orissa'),
    ('ind-corn', 'IND', 'corn', 'Karnataka (Davangere)', 14.5, 75.9, 'Karnataka'),
    ('ind-corn-bh', 'IND', 'corn', 'Bihar maize', 25.6, 86.5, 'Bihar'),
    ('ind-soy', 'IND', 'soybeans', 'Malwa plateau (Madhya Pradesh)', 22.7, 76.0, 'Madhya Pradesh'),
    ('ind-soy-mh', 'IND', 'soybeans', 'Vidarbha and Marathwada', 19.9, 77.0, 'Maharashtra'),
    ('ind-groundnuts', 'IND', 'groundnuts', 'Saurashtra groundnut', 21.6, 70.3, 'Gujarat'),
    ('ind-millet', 'IND', 'millet', 'western Rajasthan pearl millet', 27.0, 73.5, 'Rajasthan'),
    ('ind-sorghum', 'IND', 'sorghum', 'Solapur (Maharashtra)', 17.7, 75.9, 'Maharashtra'),
    ('ind-cotton-mh', 'IND', 'cotton', 'Vidarbha cotton', 20.7, 78.6, 'Maharashtra'),
    ('ind-sugar-kn', 'IND', 'sugarcane', 'Belagavi (Karnataka)', 16.2, 74.8, 'Karnataka'),
    ('ind-tea', 'IND', 'tea', 'Assam (Brahmaputra valley)', 26.7, 94.2, 'Assam'),
    ('bgd-rice', 'BGD', 'rice', 'Rajshahi and Bogura', 24.8, 89.2, 'Rajshahi'),
    ('bgd-rice-my', 'BGD', 'rice', 'Mymensingh', 24.7, 90.4, 'Dhaka'),
    ('npl-rice', 'NPL', 'rice', 'eastern Terai (Morang)', 26.7, 87.4, 'East'),
    ('npl-wheat', 'NPL', 'wheat', 'western Terai', 27.6, 83.4, 'West'),
    ('npl-corn', 'NPL', 'corn', 'mid-hills maize (Palpa)', 27.9, 83.6, 'West'),
    ('lka-tea', 'LKA', 'tea', 'central highlands (Nuwara Eliya)', 6.9, 80.8, 'Nuwara Eliya'),
    ('chn-corn-hlj', 'CHN', 'corn', 'Heilongjiang', 46.5, 126.0, 'Heilongjiang'),
    ('chn-corn-nm', 'CHN', 'corn', 'eastern Inner Mongolia (Tongliao)', 43.6, 122.3, 'Nei Mongol'),
    ('chn-corn-ln', 'CHN', 'corn', 'Liaoning', 41.8, 123.0, 'Liaoning'),
    ('chn-wheat-sd', 'CHN', 'wheat', 'Shandong', 36.5, 117.0, 'Shandong'),
    ('chn-wheat-hb', 'CHN', 'wheat', 'Hebei', 37.8, 115.0, 'Hebei'),
    ('chn-wheat-ah', 'CHN', 'wheat', 'northern Anhui and Jiangsu', 33.5, 117.5, 'Anhui'),
    ('chn-sugar', 'CHN', 'sugarcane', 'Guangxi', 22.8, 108.3, 'Guangxi'),
    ('tha-corn', 'THA', 'corn', 'Phetchabun and Nakhon Sawan', 16.0, 101.0, 'Phetchabun'),
    ('tha-rice-ne', 'THA', 'rice', 'Northeast (Ubon and Roi Et)', 15.5, 104.0, 'Roi Et'),
    ('tha-cassava', 'THA', 'cassava', 'Nakhon Ratchasima', 15.0, 102.1, 'Nakhon Ratchasima'),
    ('tha-palm', 'THA', 'palm_oil', 'Surat Thani', 9.0, 99.2, 'Surat Thani'),
    ('vnm-coffee-gl', 'VNM', 'coffee', 'Gia Lai', 13.9, 108.0, '#8'),
    ('idn-rice-wj', 'IDN', 'rice', 'West Java', -6.6, 107.5, 'Jawa Barat'),
    ('idn-rice-cj', 'IDN', 'rice', 'Central Java', -7.2, 110.2, 'Jawa Tengah'),
    ('idn-corn', 'IDN', 'corn', 'East Java maize', -7.9, 112.6, 'Jawa Timur'),
    ('idn-palm-kt', 'IDN', 'palm_oil', 'Central Kalimantan', -2.2, 113.5, 'Kalimantan Tengah'),
    ('idn-palm-kb', 'IDN', 'palm_oil', 'West Kalimantan', 0.0, 110.5, 'Kalimantan Barat'),
    ('idn-cocoa', 'IDN', 'cocoa', 'Sulawesi (Luwu)', -2.5, 120.2, 'Sulawesi Selatan'),
    ('idn-coffee', 'IDN', 'coffee', 'Lampung and South Sumatra', -5.0, 104.5, 'Lampung'),
    ('idn-cassava', 'IDN', 'cassava', 'Lampung cassava', -4.8, 105.2, 'Lampung'),
    ('mys-palm-sw', 'MYS', 'palm_oil', 'Sarawak (Miri and Bintulu)', 3.2, 113.1, 'Sarawak'),
    ('phl-rice', 'PHL', 'rice', 'Central Luzon (Nueva Ecija)', 15.6, 121.0, 'Nueva Ecija'),
    ('phl-corn', 'PHL', 'corn', 'Cagayan Valley (Isabela)', 16.9, 121.8, 'Isabela'),
    ('phl-corn-bk', 'PHL', 'corn', 'Bukidnon', 8.0, 125.0, 'Bukidnon'),
    ('aus-barley', 'AUS', 'barley', 'South Australia Mid North', -33.8, 138.6, 'South Australia'),
    ('aus-wheat-vic', 'AUS', 'wheat', 'Victoria (Wimmera)', -36.5, 142.5, 'Victoria'),
    # 2026-12-26: every state with 5% or more of the crop's area (ABS 2024-25). The placing rule stops at 60% of a country.
    ('aus-wheat-sa', 'AUS', 'wheat', 'South Australia (Mid North)', -33.8, 138.6, 'South Australia'),
    ('aus-wheat-qld', 'AUS', 'wheat', 'southern Queensland (Darling Downs)', -27.2, 150.4, 'Queensland'),
    ('aus-barley-wa', 'AUS', 'barley', 'Western Australia wheatbelt', -31.5, 117.5, 'Western Australia'),
    ('aus-barley-nsw', 'AUS', 'barley', 'central New South Wales', -32.9, 147.6, 'New South Wales'),
    ('aus-barley-vic', 'AUS', 'barley', 'Victoria (Wimmera and Mallee)', -36.5, 142.5, 'Victoria'),
    ('aus-barley-qld', 'AUS', 'barley', 'southern Queensland (Darling Downs)', -27.2, 150.4, 'Queensland'),
    ('aus-canola-nsw', 'AUS', 'rapeseed', 'central New South Wales', -33.5, 147.5, 'New South Wales'),
    ('aus-canola-vic', 'AUS', 'rapeseed', 'Victoria (Wimmera)', -36.5, 142.5, 'Victoria'),
    ('aus-canola-sa', 'AUS', 'rapeseed', 'South Australia (Mid North)', -33.8, 138.6, 'South Australia'),
    ('aus-sorghum-nsw', 'AUS', 'sorghum', 'northern New South Wales (Liverpool Plains)', -31.0, 150.2, 'New South Wales'),
    ('aus-cotton-qld', 'AUS', 'cotton', 'southern Queensland (Darling Downs)', -27.2, 150.4, 'Queensland'),
    ('aus-oats-nsw', 'AUS', 'oats', 'central New South Wales', -33.2, 147.7, 'New South Wales'),
    ('aus-oats-vic', 'AUS', 'oats', 'Victoria (Wimmera)', -36.5, 142.5, 'Victoria'),
    ('aus-oats-qld', 'AUS', 'oats', 'southern Queensland (Darling Downs)', -27.2, 150.4, 'Queensland'),
    ('aus-oats-sa', 'AUS', 'oats', 'South Australia (Mid North)', -33.8, 138.6, 'South Australia'),
    ('aus-sugar', 'AUS', 'sugarcane', 'Queensland (Burdekin and Mackay)', -21.1, 149.0, 'Queensland'),
    ('zaf-wheat', 'ZAF', 'wheat', 'Western Cape (Swartland)', -33.3, 18.8, 'Western Cape'),
    ('zaf-corn-mp', 'ZAF', 'corn', 'Mpumalanga Highveld', -26.5, 29.2, 'Mpumalanga'),
    ('zaf-soy', 'ZAF', 'soybeans', 'eastern Highveld soybeans', -26.0, 29.9, 'Mpumalanga'),
    ('zaf-sugar', 'ZAF', 'sugarcane', 'KwaZulu-Natal', -29.0, 31.5, 'KwaZulu-Natal'),
    ('zmb-corn-s', 'ZMB', 'corn', 'Southern Province', -16.5, 27.0, 'Southern'),
    ('zmb-corn-e', 'ZMB', 'corn', 'Eastern Province', -13.6, 32.6, 'Eastern'),
    ('zwe-corn-mc', 'ZWE', 'corn', 'Mashonaland Central', -16.8, 31.0, 'Mashonaland Central'),
    ('mwi-corn-c', 'MWI', 'corn', 'Central Region (Lilongwe)', -13.9, 33.8, 'Lilongwe'),
    ('moz-corn-z', 'MOZ', 'corn', 'Zambezia and Tete', -16.5, 35.5, 'Zambezia'),
    ('moz-cassava', 'MOZ', 'cassava', 'Nampula', -15.1, 39.3, 'Nampula'),
    ('ago-corn', 'AGO', 'corn', 'central plateau (Huambo)', -12.8, 15.7, 'Huambo'),
    ('ago-cassava', 'AGO', 'cassava', 'Uige', -7.6, 15.1, 'Uíge'),
    ('tza-rice', 'TZA', 'rice', 'Morogoro and Mbeya (Kilombero)', -8.0, 36.5, 'Morogoro'),
    ('tza-sorghum', 'TZA', 'sorghum', 'Dodoma and Singida', -5.5, 35.0, 'Dodoma'),
    ('ken-wheat', 'KEN', 'wheat', 'Narok', -1.1, 35.9, 'Rift Valley'),
    ('ken-tea', 'KEN', 'tea', 'Kericho', -0.4, 35.3, 'Rift Valley'),
    ('ken-corn-w', 'KEN', 'corn', 'Western (Kakamega and Bungoma)', 0.5, 34.7, 'Western'),
    ('eth-corn', 'ETH', 'corn', 'Gojjam (Amhara)', 10.3, 37.7, 'Amhara'),
    ('eth-wheat', 'ETH', 'wheat', 'Arsi and Bale', 7.5, 39.6, 'Oromia'),
    ('eth-sorghum-n', 'ETH', 'sorghum', 'north-west lowlands (Amhara)', 12.8, 36.8, 'Amhara'),
    ('eth-barley', 'ETH', 'barley', 'North Shewa highlands', 9.6, 39.4, 'Amhara'),
    ('sdn-sorghum', 'SDN', 'sorghum', 'Gedaref', 14.0, 35.4, 'Kassala'),
    ('sdn-groundnuts', 'SDN', 'groundnuts', 'Kordofan', 12.5, 30.0, 'Kordofan'),
    ('ner-sorghum', 'NER', 'sorghum', 'Zinder', 13.8, 9.0, 'Zinder'),
    ('ner-groundnuts', 'NER', 'groundnuts', 'Maradi and Zinder groundnuts', 13.9, 8.1, 'Maradi'),
    ('mli-sorghum', 'MLI', 'sorghum', 'Segou', 13.4, -6.3, 'Ségou'),
    ('mli-groundnuts', 'MLI', 'groundnuts', 'Koulikoro and Kayes', 13.0, -8.5, 'Koulikoro'),
    ('bfa-sorghum', 'BFA', 'sorghum', 'Centre-Nord', 13.1, -1.1, 'Sanmatenga'),
    ('bfa-groundnuts', 'BFA', 'groundnuts', 'Centre-Ouest', 12.0, -2.2, 'Boulkiemdé'),
    ('tcd-sorghum', 'TCD', 'sorghum', 'southern Chad (Moyen-Chari)', 9.5, 18.4, 'Moyen-Chari'),
    ('tcd-groundnuts', 'TCD', 'groundnuts', 'Mandoul and Logone', 8.6, 16.8, 'Mandoul'),
    ('sen-sorghum', 'SEN', 'sorghum', 'Kaffrine and Tambacounda', 13.8, -14.4, 'Tambacounda'),
    ('nga-millet', 'NGA', 'millet', 'Kano and Katsina', 12.5, 8.5, 'Kano'),
    ('nga-rice', 'NGA', 'rice', 'Kebbi', 12.4, 4.2, 'Kebbi'),
    ('nga-groundnuts', 'NGA', 'groundnuts', 'Jigawa and Kano groundnuts', 12.2, 9.4, 'Jigawa'),
    ('nga-cassava', 'NGA', 'cassava', 'Benue', 7.3, 8.8, 'Benue'),
    ('nga-cassava-oy', 'NGA', 'cassava', 'Oyo', 8.0, 3.6, 'Oyo'),
    ('nga-cocoa', 'NGA', 'cocoa', 'Ondo', 7.1, 5.0, 'Ondo'),
    ('nga-palm', 'NGA', 'palm_oil', 'south-east (Imo and Akwa Ibom)', 5.2, 7.5, 'Akwa Ibom'),
    ('gha-cocoa-w', 'GHA', 'cocoa', 'Western North', 6.2, -2.5, 'Western'),
    ('gha-cassava', 'GHA', 'cassava', 'Bono East', 7.7, -1.0, 'Brong Ahafo'),
    ('civ-cocoa-c', 'CIV', 'cocoa', 'central-west (Daloa)', 6.9, -6.5, 'Haut-Sassandra'),
    ('cmr-cocoa', 'CMR', 'cocoa', 'Centre (Mbalmayo)', 3.5, 11.5, 'Centre'),
    ('sle-cocoa', 'SLE', 'cocoa', 'Kenema and Kailahun', 8.0, -11.0, 'Eastern'),
    ('cod-cassava', 'COD', 'cassava', 'Kongo Central', -5.2, 14.8, 'Bas-Congo'),
    # 2026-12-15 second batch: calendars read from IPAD charts the same day (data/crop_calendars.json notes_2026_12_15b)
    ('chn-rice', 'CHN', 'rice', 'middle Yangtze single-crop rice (Hubei)', 30.5, 113.5, 'Hubei'),
    ('chn-rice-hlj', 'CHN', 'rice', 'Heilongjiang (Sanjiang plain) rice', 46.8, 132.0, 'Heilongjiang'),
    ('chn-rice-js', 'CHN', 'rice', 'Jiangsu rice', 32.8, 119.5, 'Jiangsu'),
    ('chn-soy', 'CHN', 'soybeans', 'Heilongjiang soybeans (Heihe and Nenjiang)', 48.5, 125.5, 'Heilongjiang'),
    ('can-wheat', 'CAN', 'wheat', 'Saskatchewan (south-central)', 50.8, -105.5, 'Saskatchewan'),
    ('can-wheat-ab', 'CAN', 'wheat', 'Alberta (central)', 52.5, -112.5, 'Alberta'),
    ('can-barley', 'CAN', 'barley', 'Alberta barley (Red Deer)', 52.2, -113.5, 'Alberta'),
    ('rus-barley', 'RUS', 'barley', 'Volga (Saratov)', 51.5, 46.0, 'Saratov'),
    ('deu-wheat', 'DEU', 'wheat', 'Lower Saxony and Saxony-Anhalt', 52.2, 11.0, 'Sachsen-Anhalt'),
    ('deu-barley', 'DEU', 'barley', 'Bavaria', 48.8, 11.5, 'Bayern'),
    ('esp-wheat', 'ESP', 'wheat', 'Castilla y Leon', 41.7, -4.7, 'Castilla y León'),
    ('esp-barley', 'ESP', 'barley', 'Castilla-La Mancha', 39.5, -3.0, 'Castilla-La Mancha'),
    ('uga-corn', 'UGA', 'corn', 'eastern Uganda (Iganga and Kamuli)', 0.8, 33.5, 'Eastern'),
    ('uga-millet', 'UGA', 'millet', 'eastern Uganda (Teso)', 1.7, 33.6, 'Eastern'),
    ('ssd-sorghum', 'SSD', 'sorghum', 'Northern Bahr el Ghazal and Warrap', 8.8, 27.5, 'Bahr el Ghazal'),
    ('som-sorghum', 'SOM', 'sorghum', 'Bay (Baidoa)', 3.1, 43.6, 'Bay'),
    ('som-corn', 'SOM', 'corn', 'Lower Shabelle', 1.9, 44.8, 'Shabeellaha Hoose'),
    ('syr-wheat', 'SYR', 'wheat', 'Al-Hasakah', 36.5, 40.8, 'Hasakeh'),
    ('syr-barley', 'SYR', 'barley', 'Aleppo and Raqqa steppe', 36.0, 38.5, 'Aleppo'),
    ('yem-sorghum', 'YEM', 'sorghum', 'Tihama (Al Hudaydah)', 14.8, 43.2, 'Al Hudaydah'),
    ('mdg-rice', 'MDG', 'rice', 'Alaotra-Mangoro (Lake Alaotra)', -17.5, 48.5, 'Toamasina'),
    ('mmr-rice', 'MMR', 'rice', 'Ayeyarwady delta', 16.8, 95.2, 'Ayeyarwady'),
    ('khm-rice', 'KHM', 'rice', 'Battambang and Tonle Sap plain', 13.1, 103.2, 'Batdambang'),
    ('hti-corn', 'HTI', 'corn', 'Plateau Central', 19.0, -72.0, 'Centre'),
    ('hti-rice', 'HTI', 'rice', 'Artibonite valley', 19.2, -72.5, 'Artibonite'),
    # 2026-12-22: tree crops placed by hand (year-round rule, no share)
    ('chn-tea', 'CHN', 'tea', 'Fujian', 26.3, 118.0, 'Fujian'),
    ('idn-tea', 'IDN', 'tea', 'West Java', -7.1, 107.6, 'Jawa Barat'),
    ('tur-tea', 'TUR', 'tea', 'Rize (Black Sea coast)', 41.0, 40.5, 'Rize'),
    ('ind-coffee-ka', 'IND', 'coffee', 'Karnataka (Chikmagalur)', 13.3, 75.8, 'Karnataka'),
    ('gtm-coffee-hu', 'GTM', 'coffee', 'Huehuetenango', 15.4, -91.7, 'Huehuetenango'),
    ('uga-coffee-c', 'UGA', 'coffee', 'central Uganda (Mukono)', 0.4, 32.8, 'Mukono'),
]


# Regions placed by method, not by hand (scripts/locate_crop_regions.py): the admin-1 units with the most area of the crop
# (statistics office or CROPGRIDS), for every calendar pair until 60% of the country's area is watched. Same tuple shape; pairs it could not place carry
# their reason in UNPLACED, which build_crop_signals.py ships so the page can say why a pair is not monitored.
_POINTS = Path(__file__).resolve().parent.parent / "data" / "ref" / "crop_region_points.json"
try:
    _P = json.loads(_POINTS.read_text())
except FileNotFoundError:
    print(f"[WARN] _crop_regions: {_POINTS} missing; method-placed regions left out (run scripts/locate_crop_regions.py)")
    _P = {"rows": [], "unplaced": []}
_have = {t[0] for t in BASE_REGIONS}
# Growing areas from cited reports, for crops and countries the crop map cannot place (data/ref/sourcing_regions.json, hand-kept).
_S = json.loads((_POINTS.parent / "sourcing_regions.json").read_text())
SOURCING_ROWS: list[dict] = _S["rows"]
for _r in SOURCING_ROWS:                 # an unknown share weighs as the known ones of that crop and country do on average, in tests only
    _k = [x["share"] for x in SOURCING_ROWS if (x["crop"], x["iso"]) == (_r["crop"], _r["iso"]) and x["share"]]
    _r["weight"] = _r["share"] or (sum(_k) / len(_k) if _k else 1)
SOURCING_PAIRS = {(r["crop"], r["iso"]) for r in SOURCING_ROWS + _S["unplaced"]}
_ROWS = [r for r in _P["rows"] if r["id"] not in _have] + SOURCING_ROWS
PLACED: list[tuple] = [(r["id"], r["iso"], r["crop"], r["area"], r["lat"], r["lon"], r.get("noaa_admin1"))
                       for r in _ROWS]
# Where the crop map has no detail inside a country it spreads each national total alike over the farmland, so every crop
# has the same share in the same unit. Those places are kept as approximate, without a share.
def _even_countries(rows: list[dict]) -> set[str]:
    by: dict = {}
    for r in rows:
        by.setdefault(r["iso"], {}).setdefault(r.get("admin1_ne"), {})[r["crop"]] = r["share"]
    out = set()
    for iso, units in by.items():
        many = [list(c.values()) for c in units.values() if len(c) > 1]
        if many and all(max(v) - min(v) < 0.002 for v in many):
            out.add(iso)
    return out


EVEN_SHARE = _even_countries(_P["rows"])
PLACED_ROWS: list[dict] = _ROWS
UNPLACED: list[dict] = list(_P.get("unplaced") or []) + _S["unplaced"]
REGIONS: list[tuple] = BASE_REGIONS + PLACED

# 2026-12-22: US rows carry their state's share of national harvested area (USDA NASS, scripts/build_us_crop_area.py).
# State = the row's NOAA province; the EW rows below have no tuple here. Wheat is split by class, over all-wheat area.
_US_EW = {"usa-corn": ("corn", "Iowa"), "usa-soy": ("soybeans", "Illinois"), "usa-wheat": ("winter_wheat", "Kansas"),
          "usa-cotton": ("cotton", "Texas")}
US_AREA = dict(_US_EW)
for _t in BASE_REGIONS:
    if _t[1] == "USA":
        _k = _t[2] if _t[2] != "wheat" else "spring_wheat" if _t[0].startswith("usa-swheat") else "winter_wheat"
        US_AREA[_t[0]] = (_k, _t[6])


def _ref(name: str) -> dict:
    try:
        return json.loads((_POINTS.parent / name).read_text())
    except (OSError, ValueError) as e:
        print(f"[WARN] _crop_regions: data/ref/{name} unreadable ({type(e).__name__})")
        return {}


# Per-region crop calendars (state planting and harvest months) that replace the country calendar.
REGION_CALS: dict = _ref("us_state_crop_calendars.json").get("rows") or {}


def _part_calendars(name: str = "region_crop_calendars.json") -> dict:
    """{region id: [calendars]} from a data/ref file whose rows name admin-1 units and not region ids, so a region that moves
    to another unit takes that unit's season."""
    by: dict = {}
    for r in _ref(name).get("rows") or []:
        for u in r["units"]:
            by.setdefault((r["iso"], r["crop"], u), []).append(r)
    where = {k: (v.get("iso"), v.get("crop"), v.get("unit")) for k, v in (_ref("ew_area_share.json").get("rows") or {}).items()}
    where.update({r["id"]: (r["iso"], r["crop"], r.get("admin1_ne")) for r in _ROWS})
    return {rid: by[k] for rid, k in where.items() if k in by}


REGION_CALS.update({rid: v[-1] for rid, v in _part_calendars().items()})
# The other seasons of a crop grown two or three times a year in one unit (Somalia's Deyr next to its Gu).
SECOND_SEASONS: dict = _part_calendars("second_crop_seasons.json")


# Crop names of data/us_crop_production.json where they differ from the annual summary's.
_NASS_NAME = {"groundnuts": "peanuts", "rapeseed": "canola", "sugar_beet": "sugarbeets", "beans": "dry_beans"}


def _newest_us_area(by: dict, key: str, state: str) -> tuple | None:
    """(state 1,000 acres, US 1,000 acres, year, report label) from the newest NASS release, both of the same year, or None."""
    pick = lambda place, k: (by.get(place, {}).get(_NASS_NAME.get(k, k)) or {}).get("latest") or {}   # noqa: E731
    s, u = pick(state, key), pick("United States", "wheat" if key.endswith("_wheat") else key)
    a, b = (x.get("original", {}).get("area_1000_acres") for x in (s, u))
    if not a or not b or s["year"] != u["year"]:
        return None
    return a, b, s["year"], f"{s['report']}, {s['released']}" + (", forecast" if s.get("forecast") else "")


def us_shares() -> dict:
    """{region id: {"share": fraction, "basis", "source"}} for US rows; a row neither file can answer is left out.
    The newest NASS release wins (2026-12-26: 2026 area, a year newer than the annual summary, which stays the fallback)."""
    doc = _ref("us_state_crop_area.json")
    crops, url = doc.get("data") or {}, (doc.get("_meta") or {}).get("url")
    areas = (_ref("../us_crop_production.json").get("data") or {}).get("areas") or {}
    by, out = {a.get("name"): a.get("crops") or {} for a in areas.values()}, {}
    for rid, (key, state) in US_AREA.items():
        c = crops.get(key) or {}
        base = crops.get("wheat" if key.endswith("_wheat") else key) or {}
        ha, us, year, src = (c.get("states") or {}).get(state), base.get("united_states"), c.get("year"), f"Crop Production Annual Summary ({url})"
        new = _newest_us_area(by, key, state)
        if new and new[2] >= (year or 0):
            ha, us, year, src = *new[:3], f"{new[3]} (https://esmis.nal.usda.gov/publication/crop-production)"
        if ha is not None and us:
            kind = {"winter_wheat": "winter wheat over all-wheat", "spring_wheat": "spring wheat over all-wheat"}.get(key, "state over national")
            out[rid] = {"share": ha / us, "basis": f"harvested area, {kind}, USDA NASS {year}" + (" forecast" if ", forecast" in src else ""),
                        "source": f"USDA NASS, {year} harvested area: {src}"}
    return out
