"""
build_crop_signals.py - one shared crop-signal table for every page (data/crop_signals.json). No network.

Regions: the early-warning rows (data/early_warning.json, which carry weather, soil and forecast indicators) plus the
wider list in scripts/_crop_regions.py (satellite feeds only). Per region: crop stage from a cited calendar, observed
signals (NOAA STAR vegetation health, CHIRPS rain, ERA5 soil and heat where the row has them), modelled signals (EC46
forecast, the site's El Niño fit, published El Niño effects). A level comes from written rules (RULES below, shipped in
data.rules), then rolls up per country x crop with area-share weights. The local staple price move (FAO FPMA) is a
separate per-country market tag (data.market); it never sets a crop level (owner, 2026-12-21).

This is the one public level: after writing, main() copies each level into the matching early_warning.json row
(build_early_warning.sync_levels_from_crop_signals), so every page and feed reads the same level.

Honesty: every signal has basis (observed / modelled / published) and as_of. A level never rises on a forecast,
a modelled or a published figure; an El Niño counts where past harvests prove it (_enso_shift.py). Missing inputs give "no_data", never a guess.
"""
from __future__ import annotations

import functools
import gzip
import json
import math
import re
import zlib
from datetime import date, datetime, timedelta, timezone
from urllib.parse import quote

from _common import DATA_DIR, file_age_days, keep_last_good, kept_but_fresh, load_input, write_json
import _crop_disruption as CD
import _crop_effect as CE
import _enso_shift as NINO
import _harvest_chance as HC
import _level_history as CH
import _crop_regions as CR
import _crop_ladder as CL
import _crop_ladder_live as LL
import _crop_notes as CN
import _outside_witness as OW
import _crop_stress as CS
import _trade_sources as TS
import refresh_ew_weather as EW
import refresh_sat_vegetation as SV

OUT = "crop_signals.json"
LEVELS = CL.LEVELS
RANK = {k: i for i, k in enumerate(LEVELS)}
CROP_KEY = {"corn": "maize"}                      # internal crop id -> public key
LABEL = {"corn": "maize", "palm_oil": "palm oil", "sugar_beet": "sugar beet", "sweet_potatoes": "sweet potatoes", "lemons_limes": "lemons and limes"}
FLOW_KEY = {"corn": "maize", "palm_oil": "palmoil", "sugarcane": "sugar", "cassava": "roots", "beans": "pulses",
            "sunflower": "vegoils", "rapeseed": "vegoils", "sugar_beet": "sugar", "peas": "pulses", "chickpeas": "pulses",
            "lentils": "pulses", "cowpeas": "pulses", "yams": "roots", "sweet_potatoes": "roots", "plantains": "bananas", "oranges": "citrus"}
# The flow table holds these as one group, so a share from it is the group's and not the crop's (2026-12-26).
FLOW_GROUP = {"pulses": "pulses", "vegoils": "vegetable oil", "sugar": "sugar", "roots": "root crops", "bananas": "bananas and plantains", "citrus": "citrus fruit"}
PINK = {"corn": "maize", "soybeans": "soybeans", "wheat": "wheat", "rice": "rice", "palm_oil": "palm_oil",
        "coffee": "coffee", "cocoa": "cocoa", "sugarcane": "sugar", "tea": "tea", "barley": "barley", "sorghum": "sorghum"}
PRICE_WORD = {"corn": ["maize", "corn"], "wheat": ["wheat", "bread"], "rice": ["rice"], "sorghum": ["sorghum"],
              "millet": ["millet"], "cassava": ["cassava", "gari"], "potatoes": ["potato"], "groundnuts": ["groundnut"],
              "barley": ["barley"], "soybeans": ["soy"], "sugarcane": ["sugar"], "palm_oil": ["palm"], "tea": ["tea"],
              "beans": ["beans"], "cotton": ["cotton"], "peas": ["peas"], "chickpeas": ["chickpea", "chick pea"],
              "lentils": ["lentil"], "cowpeas": ["cowpea"], "yams": ["yam"], "sweet_potatoes": ["sweet potato"],
              "bananas": ["banana"], "plantains": ["plantain"], "oats": ["oats"], "rye": ["rye"], "apples": ["apple"], "oranges": ["orange"], "lemons_limes": ["lemon", "lime"],
              "mangoes": ["mango"], "dates": ["dates"], "coconuts": ["coconut"], "cashews": ["cashew"]}
PUB_WORD = {"corn": ["maize", "corn"], "soybeans": ["soy", "soybeans?"], "palm_oil": ["palm oil", "oil palm"],
            "groundnuts": ["groundnuts?", "peanuts?"], "sugarcane": ["sugar", "sugarcane"], "potatoes": ["potato(es)?"],
            "strawberries": ["strawberr(y|ies)"], "mangoes": ["mango(es|s)?"], "lemons_limes": ["lemons?", "limes?"], "cashews": ["cashews?"], "oranges": ["oranges?", "citrus"]}
BRIEF = {"corn": "maize", "sugarcane": "sugar", "sugar_beet": "sugar", "rapeseed": "rapeseed_oil", "sunflower": "sunflower_oil"}   # price brief of the crop
CEREALS = {"corn", "wheat", "rice", "sorghum", "millet", "barley", "rye", "oats"}
STRIP = {"planting": "p", "growing": "g", "grain fill": "f", "harvest": "h", "off season": "o", "planting and harvest": "h"}
MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()
SENSITIVE = {"planting", "growing", "grain fill"}
DRY_NORMAL_MM = 15        # 30-day normal under 0.5 mm a day (refresh_sat_rain.ARID_MM_DAY): dry season, rain not scored
# Excess wetness is scored for annual dryland crops only: rice stands in water, tree crops, cane and cassava have no
# cited wet threshold here.
WET_CROPS = {"wheat", "barley", "corn", "soybeans", "sorghum", "millet", "potatoes", "beans", "groundnuts", "cotton",
             "sunflower", "rapeseed", "sugar_beet", "rye", "oats", "peas", "chickpeas", "lentils", "cowpeas", "sweet_potatoes"}
DELUGE_SAID = "mm of rain in 30 days, where"
DELUGE_MM = 100           # where 30 days normally bring under 15 mm: this much rain is a flood risk for any crop (Peru's coast in an El Nino)
WET_MM_30D = 100          # and at least this much rain in 30 days, so a wet spell in a dry month is not "too wet"
WET_SEASON_PCT, WET_SEASON_MM = 160, 100
DRY_SEASON_MM = 25        # a season shortfall under this many mm is a large percentage of very little rain: not scored
SIGNAL_MAX_DAYS = 21      # a vegetation or rain reading older than this counts as no reading
MAX_DROPPED_SHARE = 0.1   # validate_data fails when more regions than this lack a calendar
MAX_AGE = {"usda_psd.json": 45, "usda_psd_more.json": 45, "comtrade_imports.json": 60, "comtrade_exports.json": 60, "early_warning.json": 3, "asap.json": 75, "crop_reports.json": 14,  "sat_vegetation.json": 14, "sat_rain.json": 14, "enso_outlook.json": 14, "enso.json": 45, "enso_strengths.json": 45, "edo_drought.json": 14, "us_drought.json": 14, "flood_hotspots.json": 7, "market_briefs.json": 14, "portwatch.json": 14, "ipc.json": 45, "hapi_conflict.json": 45, "storm_regions.json": 3, "trade_policy_reports.json": 45,
           "fpma_prices.json": 60, "worldbank_pink_sheet.json": 45, "imf_food_cpi.json": 60}

# a share of the crop map that a national source contradicts: the region then carries no share
WRONG_SHARE = {"idn-rice-m": "the crop map puts 1.4 million ha of rice in Papua; Statistics Indonesia (BPS) counted about 47,000 ha around Merauke, its main rice area, in 2024"}

RULES_VERSION = "2026-12-26-ladder-9"   # raise it with every change to the rules, crops or calendars: a level is only compared under one version
RULES = """The level has four rising steps (2026-12-26, scripts/_crop_ladder.py). Early sign: one reading is unusual. Raised risk: the risk is up, by
  stressed plants or by an El Niño that has hurt this crop before. Warning: a poor harvest is clearly more likely than usual, or a killing frost passed.
  Alert: a clearly poor harvest is likely and two separate signs say so. Poor = a yield more than 10% below the region's own trend.
Where the chance of a poor harvest is tested for the crop, the chance sets the step. Early sign = 20% or more and 1.1 times the usual chance
  there. Raised risk = 23% or more and 1.2 times. Warning = 27% or more and 1.3 times, and besides that
  45% or more, or 35% with a second cause: rain short in the months that decide the yield, more hot days than usual, or an El Niño that counts there. Without it the level is Raised risk. A Warning once given stays for the season while the chance is still 1.3 times
  the usual one: of those that would have dropped, 46 of 100 ended in a poor harvest to 2012 and 48 in 2013-2024, usual about 21. Alert = 50% or more and 1.8 times, with two signs that each reach
  33% and 1.4 times: the plants themselves, and beside them the reading of about four weeks earlier or an El Niño. At or below the usual chance there is no step. A country
  without harvest records in the test stops at Warning. The chance reads weekly satellite plant health since sowing and compares it with
  the seasons of 1983-2024 in 400+ regions with official yields; more than 4 months before harvest none is given. Where the readings
  below reach a Raised risk, or a very dry month (SPI -1.5) meets plants in the lowest third, and the chance gives no step but is above 0.8 times usual, the level is Early sign: about 1 in 3 such harvests was poor, usual 1 in 5.
Where the chance is not tested, plain readings set the step and stop at Warning. Weak plants = plant health in the lowest fifth for the
  week (1 point), lowest tenth (2). Dry = 30-day rain at SPI -1 (1) or -1.5 (2) and also less than the crop uses in that month; where 30 days
  normally bring less than 15 mm, rain is not read at all. Beside weak plants a season with 60% of its normal rain or less, 25 mm or more short, also counts as dry (1).
  Heat and frost beyond the crop's limit = 1 or 2. Early sign = any one of them, but a dry month alone
  over healthy plants is only named, not flagged: such harvests were no poorer than usual. It is an Early sign at planting, or where the plants cannot be read. Raised risk = weak plants with a dry month, heat or too much
  water beside them, or plants in the lowest tenth where a normal year has under 1,000 mm of rain and the land is not irrigated. Warning = weak plants now and four
  weeks ago, with heat or a dry spell in the months that decide this crop's yield, 3 points together; or a night of frost beyond the limit
  of a crop that cannot stand it. Planting stops
  at Raised risk, unless an El Niño counts there (below). Rice, cotton, beans, cowpeas, lentils, chickpeas, sweet potatoes and yams stop at Raised risk, and so do the countries where
  the test showed no skill (data.chance_record): there such readings have not proved themselves. For maize, wheat, sorghum, groundnuts,
  soybeans, sugar beet, rapeseed and sweet potatoes a Raised risk by plain readings came before a poor harvest hardly more often than usual, all years together, so there it is an Early sign until the
  readings reach a Warning or a second kind of sign (El Niño, an outside report) agrees. For wheat and groundnuts the years to 2012 already said so and 2013-2024 agreed (11 of 100, usual 20). For the others it is a precaution.
Outside sources (scripts/_outside_witness.py) move a level by a stated step, and the reason names them. The European Commission's crop monitor naming the province
  for weak crops: no level becomes Early sign, Early sign becomes Raised risk, never higher, and not for tree crops or a crop that is only being sown. A dated news report that this crop's harvest or deliveries in the
  country fell 20% or more: with our own Early sign or Raised risk it is a Warning, without one an Early sign. Both lapse after 75 days. Neither is tested on past harvests, and a country's deliveries are not a region's yield. Forecasts, denials and falls with another cause (a strike, smuggling) are left out.
Tree crops and sugarcane under an El Niño (build_enso_tree_test.py): it counts for oil palm in South-East Asia and sugarcane in southern Africa. Alone it is an Early sign, with a
  water shortage a Raised risk. It stands for the harvest year after an El Niño winter, as in the test. 14 groups were looked at with few cases each, so it is an early sign. For cocoa, coffee, bananas, cassava and tea past harvests do not prove it.
The next crop: rain in the months before sowing was tested on 12,678 past seasons and did not hold up, so it is shown and sets no level.
El Niño (scripts/_enso_shift.py, build_enso_shift.py) counts where it has proved itself: poor harvests were at least 1.5 times as common with one as
  without, in 1983-2012 and again in 2013-2024. That is so for summer crops in Africa south of 15°S (ONI 0.5 or more), in Zambia, Malawi, Mozambique and Madagascar north of
  it for a weak one only (0.5-1.0), and in Brazil north of 18°S for a strong one (1.0 or more). It was not so in the Sahel, Ethiopia, India and southern Brazil. Regions
  without official yields on file, such as Australia, Indonesia and Central America, could not be tested, so there it is listed beside the level. Where it counts it raises the tested chance.
  All summer crops of such a region are taken together: there are too few El Niño harvests to test each crop. Where no chance is tested, El Niño counts only for a crop that was itself
  hurt more often in such years there (7 or more such harvests, poor 1.5 times as often): 38-39 of 100 were poor, usual 27-29. For the other crops it was 17-27 of 100, no more than usual, so it moves nothing. Where it counts it
  alone gives a Raised risk, and with stressed plants or a dry month beside it a Warning, also at planting and for crops that otherwise stop at Raised risk.
  5 or 6 months before the harvest plants cannot tell yet: there the past record decides, and El Niño alone gives a Warning where poor harvests
  were over the Warning line and this crop itself has 7 or more such harvests there, poor 1.5 times as often as without; else it stays a Raised risk. Fields irrigated for 70% or more are left out there. In the replay each period is judged by regions and effects chosen without it.
Year-round crops (trees, sugarcane, cassava, bananas; scripts/_perennial_stress.py): a shortage of rain against what the crop uses is
  set against the harvest it reaches months later. The shortage alone is one reading: Early sign. With weak plants beside it, or beyond any year of
  1991-2020 by a fifth of the crop's need, it is a Raised risk, and there it stops: the chance is not tested. A
  last month that was extremely wet or dry, or plants among the weakest 5% for two months, is an Early sign and never more. Only frost on coffee, sugarcane and tea can give a Warning. More flood
  water than in the same two weeks of the last five years, seen again a week or more later under very heavy rain on cassava, gives an Early sign for 90 days. A region without a water record uses the readings below and also stops at Raised risk.
Time: a level goes up at once and comes down one step at a time, after two better readings; for a tested chance also 4 points under
  the line, and it ends at once when the chance is back at usual. A level from plain readings also stands for 14 days after the last day that met it, so one week does not switch it on and off; a year-round crop has only that rule and then goes straight to its new level. A missing reading keeps the last level for 21 days and never raises it. A Raised risk, Warning or Alert stands while the harvest is brought in
  (six months at most). An Early sign or no flag closes when the harvest starts, as "season result", an estimate, not a new flag; with more than one season a year it is the result of the harvest
  that started last. A second season has no tested chance and uses plain readings. A calendar that sources dispute stops at Early sign. No
  season on file: "not in season". A winter crop too cold to grow: "winter rest", where only the winter rule below can give an Early sign. Steps of regions on one
  satellite series with the same hazard and season are one event (data.events).
The record per step, crop and month before harvest is kept in this file. The steps were chosen on 1983-2012;
  2013-2024 is a check. Where the chance is not tested, an Early sign came before a poor harvest no more often than usual, and a Raised risk
  somewhat more often (33 of 100 in 2013-2024, usual 25; the crops where it says nothing were left out with these same years in view): an early sign, not a prediction.
Seen, not counted (scripts/_crop_notes.py): readings that are unusual but set no level are named beside the region. Heat on cocoa, coffee, oil palm, bananas
  and sugarcane was tested on 1981-2024 and did not go with poorer harvests; weak plants did not either for tree crops.
Outside check: countries the European Commission lists as a crop hotspot (JRC ASAP) stand beside our level (data.outside). Only a province named in the text moves a level, as said above.
Stage: from the cited crop calendar. Planting = calendar planting months; growing = months between planting
  and harvest; grain fill = the last month before harvest (FoodShield rule: yield is set in the weeks before harvest);
  harvest = calendar harvest months; off season = the rest. Tree, ratoon and cassava crops are year-round (growing).
  Autumn-sown cereals, rapeseed and pulses north of 34N: a month between sowing and harvest whose 1991-2020 mean
  temperature is below 5 °C (NASA POWER; the ETCCDI growing-season threshold) is winter dormancy, shown as off season
  and scored only by the winter rule below; in milder winters the crop is growing and scored. Points without a
  temperature use Dec-Feb.
Winter rule (2026-12-22): an autumn-sown crop in winter dormancy stands in the field, so two things give an Early sign, never
  more: very wet ground (the "too wet" 30-day rule), or a dry season start (90-day CHIRPS rain 70% of normal or less while
  the Copernicus drought indicator is at Warning or Alert on half the area, or half the US state is in drought). The 70% line is FoodShield's.
The points below decide what is listed as a reason and what counts as dry, wet, hot or cold in the steps above. They do not add up to a level.
Each crop has its own weights (2026-12-24, scripts/_crop_stress.py). For dry, wet, heat, cold and
  flood at each stage the weight is 0, 1 or 2 points at most, from two sources: what official yields did after such a
  season (rain since 1961, heat since 1982; data/ref/crop_stress_history.json) and published crop science
  (crop_stress_panel.json, each rule with its source). 2 = a loss of 1% or more at a 5% false discovery rate, or a frost
  or flood limit in accepted sources; 1 = a weaker test (10%) or published only, and for drought while the crop grows also when
  there is no evidence either way; 0 = this crop is known to stand it, or nothing points to harm.
  A weight of 1 is lifted by a forecast or model only when published as serious; an SPI beyond 2.5 counts double where
  the stress is published as severe. When the plants are also weak, a forecast or model may always lift.
Season memory: a very dry or very wet earlier stage still counts while the plants stay below normal, and is dropped once
  vegetation is back to normal (45 days are left to see it). Dry weather at flowering or grain fill and heat or frost while
  the crop's limit applies stay until harvest: lost grain does not come back. Frost on seedlings follows the plants. At harvest the greenness of the whole season is ranked against 1982 on:
  lowest fifth 1, lowest tenth 2.
  heat, cold  days beyond the crop's published limit in the last 30 days (NOAA CPC daily temperature) against the usual
              number: heat 4 days more and beyond the usual spread (about 1 year in 10) 1, 8 days more and about 1 year in 40 2; cold 3 nights more and beyond the usual spread 1, any night where it is rare 2.
  flood       NASA VIIRS flood water near the crop area: shown, 0 points. It is a hazard with its own steps (scripts/_hazard_ladder.py);
              only a long flood on cassava counts, by the year-round rule.
Not read: a winter crop killed by frost without snow, cold on bananas, heat on sunflower, oats, coffee and cocoa, the effect of a drought on palm bunches after two years, hail, pests, disease, a smaller sown area.
  The yield record is national, so a loss in one province can be hidden in it. The day and SPI limits are FoodShield's.
Where published sources disagree on the season, the level stops at Early sign.
Observed signals score at planting, growing and grain fill, under those weights. At harvest wet soil, rain, cold,
  the season's greenness and earlier events that still count score too:
  vegetation  NOAA STAR VHI moderate drought or worse (< 36) and at or below its 20th percentile for the week: 1;
              severe or worse (< 26), also at or below its 20th percentile (or no percentile on file): 2; VHI under 40 for 3+ weeks in a row while at or below its 30th percentile
              for the week: at least 1 (chronically low VHI that is normal for the place does not count). Not scored
              at planting; the ladder does read the plant cover around the fields then, and stops at Raised risk.
  rain        CHIRPS 30-day SPI <= -1: 1, <= -1.5: 2; season rain 60% of normal or less after 6+ pentads: 1, 40% or
              less: 2 (1 while the last 30 days are above SPI -0.5; not scored when under 25 mm is missing). Dry planting counts (seed needs a moist bed). At harvest only excess rain counts (SPI >= +1.5: 1).
  too wet     at planting, growing and grain fill, for crops with a wet weight at that stage:
              30-day SPI >= +1.5: 1, >= +2: 2, with at least 100 mm in the 30 days; or season rain 160% of normal or
              more and 100 mm or more above it after 6+ pentads: 1. SPI classes: WMO No. 1090 (+1.5 very wet, +2
              extremely wet). Basis: waterlogging cut French wheat in 2016 (Ben-Ari et al. 2018) and US maize (Li et
              al. 2019); the 100 mm floors are FoodShield's.
  soil        ERA5 root-zone soil drier than 90% of 1991-2020 for the week: 1, 95%: 2 (early-warning points only).
              Wetter than 90%: 1, 95%: 2, for crops with a wet weight, also at harvest.
  heat        ERA5 heat-limit days above 90% of 1991-2020 seasons, at growing or grain fill: 1.
Dry and wet readings are never added together: the side with more points counts (a tie counts as dry); low vegetation
  and cold count with either side. Cold alone is never lifted by a dry forecast.
Irrigated land (2026-12-26): where 70% or more of the crop's land is irrigated (MIRCA2000), a lack of rain, dry soil, a dry
  forecast and a drought index are not scored, and vegetation counts only in the lowest tenth. At 75% or more a poor harvest
  followed a moderate plant reading in 16 of 100 seasons and a dry month in 16, against 16 and 14 usually (1983-2012, 105 and 89
  cases; no better in 2013-2024). Too much rain, heat and cold still count.
Frost (2026-12-26): a cited frost limit counts at the stage it is for, also without a published yield rule beside it (coffee, maize,
  soybeans, beans, potatoes, sugarcane had a limit that never gave a level). A temperature more than 15 C off both its
  neighbouring days is an error in the file and is left out.
A vegetation or rain reading older than 21 days counts as no reading. A NOAA series identical to another country's
  series is a copy (NOAA does not serve that unit) and counts as no reading.
Forecasts, the El Niño harvest models, published El Niño effects and drought indices (Copernicus EDO, US Drought Monitor) are listed beside the level.
  They never set, raise or lower a step, with one exception: the winter rule needs the drought index to agree before a dry start is an Early sign.
  Rain and soil count as one family: they see the same drought or the same wet spell.
  no_data = nothing to judge: no vegetation and no rain reading, or planting without a rain or soil reading.
Prices: the FAO FPMA staple price move is a separate market tag per country (flagged at +30% or more on
  the year after inflation). It never sets or lifts a crop level. Export measures are policy items, also outside the level.
Country x crop: the level of its worst region, named with its place and its share of the national crop area. A small region can
  so set the level of a whole crop; the flagged share says how much of the crop it is. Shares are harvested-area shares of the province that holds the region (the statistics office's latest year where it publishes one, else CROPGRIDS, about 2020; US states: USDA NASS), not production;
  for fruit, nuts and chia they come from cited reports and can be production, and each region names its source.
  Where that source spreads a national total evenly over all cropland, the place is approximate and carries no share."""


KEPT_FRESH = []   # inputs whose producer kept its last good file this run, still within MAX_AGE (used, listed in _meta)


def _load(name):
    """(data, meta, problem). A kept_last_good file within MAX_AGE is used (2026-12-21): the per-record 21-day checks
    decide what counts, not the producer's failure today."""
    d, m, p = load_input(name, MAX_AGE.get(name))
    if p == "kept_last_good" and kept_but_fresh(m, MAX_AGE.get(name)):
        KEPT_FRESH.append(name)
        print(f"[WARN] crop_signals: {name} kept its last good file (refresh failed); used, it is {file_age_days(m)} days "
              f"old (limit {MAX_AGE.get(name)})")
        p = None
    return (d, m, p)


def _num(x):
    return x if isinstance(x, (int, float)) and not isinstance(x, bool) else None


def _mlist(ms):
    if not ms:
        return ""
    if len(ms) == 12:
        return "all year"
    return MONTHS[ms[0] - 1] + ("" if len(ms) == 1 else "-" + MONTHS[ms[-1] - 1])


@functools.lru_cache(maxsize=1)
def tree_calendar():
    """Harvest months of tree and ratoon crops by country, each with its source (data/ref/perennial_calendar.json)."""
    return json.loads((DATA_DIR / "ref" / "perennial_calendar.json").read_text()).get("calendar") or {}


def calendar(cals, iso, crop, lat, lon=None, rid=None):
    """(calendar dict with source, perennial flag) or None when no cited calendar exists."""
    base = (cals.get(iso) or {}).get(crop) or {}
    cal = EW.calendar_for(cals, iso, crop, lat, lon, rid)
    if cal and cal.get("plant") and cal.get("harvest"):
        return {**cal, "perennial": False}
    base = CR.REGION_CALS.get(rid) or base   # cane: a state's own cutting months
    if base.get("perennial") or (cal or {}).get("perennial") or crop in CR.YEAR_ROUND:
        note, url = CR.YEAR_ROUND.get(crop, ((cal or {}).get("note"), None))
        tree = {} if base.get("harvest") else tree_calendar().get(crop, {}).get(iso) or {}   # the calendar the year-round rule itself reads
        return {"perennial": True, "harvest": base.get("harvest") or tree.get("main") or [], "source": base.get("source") or tree.get("url") or url,
                "note": base.get("note") or note}
    return None


def in_field(cal, today):
    """The calendar of the season to read on this day (EW.live), in calendar()'s shape."""
    return {"perennial": cal["perennial"], **EW.live(cal, today)}


def last_harvest(cal, today):
    """The calendar of the harvest that started last, of a crop with more than one season a year."""
    cals = [cal, *cal["others"]]
    return min(cals, key=lambda c: (today.month - c["harvest"][0]) % 12)


def stage(cal, today):
    """(public stage, raw stage, season dict or None)."""
    if cal["perennial"]:
        return "growing", "year-round", None
    s = EW.season_for(cal, today)
    raw = None
    for st in (s or {}).get("stages") or []:
        if st["from"] <= today <= st["to"]:
            raw = st["stage"]
    if raw is None or raw == "dormant":
        return "off season", raw or "out of season", s
    if raw in ("mid-season", "vegetative", "flowering"):
        nxt = today.month % 12 + 1
        if raw != "vegetative" and nxt == cal["harvest"][0]:
            return "grain fill", raw, s
        return "growing", raw, s
    return raw, raw, s


def next_harvest(cal, today, season):
    hv = cal.get("harvest") or []
    if not hv:
        return None
    if cal["perennial"]:
        return "all year" if len(hv) == 12 else f"{_mlist(hv)}"
    if season:
        for st in season["stages"]:
            if st["stage"] == "harvest" and st["to"] >= today:
                a, b = st["from"], st["to"]
                return f"{MONTHS[a.month - 1]}-{MONTHS[b.month - 1]} {b.year}" if a.month != b.month else f"{MONTHS[a.month - 1]} {a.year}"
    return _mlist(hv)


def _vhp_weeks(cache, key):
    """Weeks in a row, newest first, with VHI under 40 (NOAA stressed)."""
    rows = ((cache or {}).get(key) or {}).get("rows") or []
    n = 0
    rows = list(rows)
    while rows and rows[-1][4] is None:   # weeks NOAA has not posted yet (the cache carries the whole year)
        rows.pop()
    for r in reversed(rows):
        if r[4] is not None and r[4] < 40:
            n += 1
        else:
            break
    return n


def cap_weeks(v, season):
    """Weeks of stress inside this season only: greenness from before sowing is not this crop. `weeks_run` keeps the whole run."""
    if not season or v.get("basis") != "observed" or not v.get("weeks_stressed") or not v.get("as_of") or season["start"].isoformat() > v["as_of"][:10]:
        return      # off season the run is context for the next sowing and keeps its length
    n = max(0, (date.fromisoformat(v["as_of"][:10]) - season["start"]).days // 7 + 1)
    if v["weeks_stressed"] > n:
        v["weeks_run"], v["weeks_stressed"] = v["weeks_stressed"], n


def _mm(x):
    return round(x) if x >= 1 else "under 1"


def _vhi_normal(cache, key, week):
    """Median VHI of the same NOAA week, 1991-2020 (10+ years), or None: the normal shown beside the reading."""
    rows = ((cache or {}).get(key) or {}).get("rows") or []
    h = sorted(r[4] for r in rows if r[1] == week and 1991 <= r[0] <= 2020 and r[4] is not None)
    if len(h) < 10:
        return None
    m = len(h) // 2
    return round(h[m] if len(h) % 2 else (h[m - 1] + h[m]) / 2)


def _stale(as_of, today):
    try:
        return (today - date.fromisoformat(str(as_of)[:10])).days > SIGNAL_MAX_DAYS
    except ValueError:
        return True


def sig_vhi(rid, iso, veg, cache, today, copies=None):
    copies = copies or {}
    rec = ((veg or {}).get("regions") or {}).get(rid)
    scope = "province"
    if rec is not None and rec.get("series_key") in copies:
        # 2026-12-21: a copy of another country's series is not this region's reading; the country series may stand in
        rec = None
    if rec is None:
        rec = ((veg or {}).get("countries") or {}).get(iso)
        scope = "country"
        if rec:
            rec = dict(rec, series_key=f"{iso}:0")
    elif str(rec.get("series_key", "")).endswith(":0"):
        scope = "country"
    if veg is None:
        return {"basis": "no_data", "note": "vegetation feed (sat_vegetation.json) missing or stale this run"}
    if rec and rec.get("series_key") in copies:
        return {"basis": "no_data", "note": SV.copied_reason(rec["series_key"], copies[rec["series_key"]])}
    if not rec and rid in ((veg or {}).get("regions_no_data") or {}):
        return {"basis": "no_data", "note": veg["regions_no_data"][rid]}
    if not rec:
        own = (((veg or {}).get("regions") or {}).get(rid) or {}).get("series_key")
        if own in copies:
            return {"basis": "no_data", "note": SV.copied_reason(own, copies[own])}
    if not rec or _num(rec.get("vhi")) is None:
        return {"basis": "no_data", "note": "no NOAA STAR vegetation reading for this region yet"}
    if _stale(rec.get("as_of") or rec.get("data_date"), today):
        return {"basis": "no_data", "note": f"newest NOAA STAR reading ({rec.get('as_of')}) is older than {SIGNAL_MAX_DAYS} days"}
    return {"class": rec.get("class"), "label": rec.get("class_label"), "value": round(rec["vhi"]),
            "value_raw": rec["vhi"], "pct": rec.get("vhi_pct_1991_2020"), "trend_4w": _num(rec.get("change_4w")) and round(rec["change_4w"], 1),
            "trend": rec.get("trend"), "weeks_stressed": _vhp_weeks(cache, rec.get("series_key")),
            "weeks_below_p20": rec.get("vci_weeks_below_p20"), "scope": scope,
            "normal": _vhi_normal(cache, rec.get("series_key"), rec.get("week")),
            # 2026-12-16: "national" when the region reads its country's cropland series (no province series yet):
            # the page and the reason say so instead of passing it off as the region's own reading
            "basis_scope": "national" if scope == "country" else "province",
            "as_of": rec.get("as_of") or rec.get("data_date"), "basis": "observed",
            "source": "NOAA STAR Vegetation Health (cropland)", "url": rec.get("source_url")}


def sig_rain(rid, rain, today):
    if rain is None:
        return {"basis": "no_data", "note": "rain feed (sat_rain.json) missing or stale this run"}
    rec = (rain.get("regions") or {}).get(rid)
    if not rec or not rec.get("d30"):
        return {"basis": "no_data", "not_read": True, "note": "rain not read yet for this region (CHIRPS is read by the scheduled job)"}
    if _stale(rec.get("as_of"), today):
        return {"basis": "no_data", "note": f"newest CHIRPS reading ({rec.get('as_of')}) is older than {SIGNAL_MAX_DAYS} days"}
    se = rec.get("season") or {}
    mm = nmm = None
    usual = _num(rec["d30"].get("normal_mm"))
    if usual is not None and usual < DRY_NORMAL_MM:      # a desert or a dry season: an index or a percentage of a few mm says nothing
        rec = {**rec, "spi_30d": None, "d30_anom_pct": None}
    if (se.get("pentads") or 0) >= 6 and _num(rec.get("season_pct_of_normal")) is not None:
        pct, window = rec["season_pct_of_normal"], f"since {MONTHS[int(se['from'][5:7]) - 1]} {se['from'][:4]}"
        mm, nmm = se.get("mm"), se.get("normal_mm")
    elif _num(rec.get("d30_anom_pct")) is not None:
        pct, window = 100 + rec["d30_anom_pct"], "last 30 days"
        mm, nmm = (rec.get("d30") or {}).get("mm"), (rec.get("d30") or {}).get("normal_mm")
    else:
        pct, window = None, "last 30 days"
    if pct is None and _num(rec.get("spi_30d")) is None:
        d30 = rec.get("d30") or {}
        # 2026-12-16: a cell whose 30-day normal is under 0.5 mm a day (dry season) has no percent of normal and no SPI
        # fit; the rain total itself is still a reading. Shown as mm against the normal mm, never scored.
        if _num(d30.get("mm")) is not None and _num(d30.get("normal_mm")) is not None and d30["normal_mm"] < DRY_NORMAL_MM:
            return {"pct_of_normal": None, "window": "last 30 days", "spi_30d": None, "class": "dry_season",
                    "label": "dry season", "dry_season": True, **({"deluge": True} if d30["mm"] >= DELUGE_MM else {}), "mm_30d": d30["mm"], "normal_mm_30d": d30["normal_mm"],
                    "note": "normal under 15 mm in 30 days (dry season): no percent of normal or SPI, not scored",
                    "as_of": rec.get("as_of"), "basis": "observed",
                    "source": "CHIRPS v3 (satellite and gauge)", "url": rec.get("source_url")}
        return {"basis": "no_data", "note": "CHIRPS record has no SPI and no percent of normal"}
    return {"pct_of_normal": pct, "window": window, "mm": mm, "normal_mm": nmm, "spi_30d": rec.get("spi_30d"), "class": rec.get("class"),
            "mm_30d": (rec.get("d30") or {}).get("mm"), "normal_mm_30d": (rec.get("d30") or {}).get("normal_mm"),
            "label": rec.get("class_label"), "d90_pct_of_normal": (100 + rec["d90_anom_pct"]) if _num(rec.get("d90_anom_pct")) is not None else None,
            "season_pentads": se.get("pentads"), "as_of": rec.get("as_of"), "basis": "observed",
            "source": "CHIRPS v3 (satellite and gauge)", "url": rec.get("source_url")}


EDO_ISO = {"ALB", "AUT", "BEL", "BGR", "BIH", "BLR", "CHE", "CZE", "DEU", "DNK", "ESP", "EST", "FIN", "FRA", "GBR", "GRC", "HRV",
           "HUN", "IRL", "ITA", "LTU", "LUX", "LVA", "MDA", "MKD", "MNE", "NLD", "NOR", "POL", "PRT", "ROU", "SRB", "SVK", "SVN",
           "SWE", "TUR", "UKR"}


def sig_edo(rid, edo, today, problem):
    """Copernicus EDO Combined Drought Indicator at the region: a mixed index (rain, modelled soil moisture, satellite
    greenness), so it is labelled modelled and can only agree with an observed dry reading."""
    rec = ((edo or {}).get("regions") or {}).get(rid)
    if problem or not rec:
        return {"basis": "no_data", "note": f"edo_drought.json {problem} this run" if problem else "no EDO reading at this point yet"}
    if _stale(rec.get("as_of"), today) and (today - date.fromisoformat(rec["as_of"])).days > EDO_MAX_DAYS:
        return {"basis": "no_data", "note": f"newest EDO map ({rec['as_of']}) is older than {EDO_MAX_DAYS} days"}
    return {"class": rec["class"], "label": rec["label"], "share_warning_pct": rec["share_warning_pct"],
            "fired": rec["share_warning_pct"] >= 50, "as_of": rec["as_of"], "basis": "modelled",
            "note": "combined index: rain, modelled soil moisture and satellite greenness",
            "source": "Copernicus European Drought Observatory, Combined Drought Indicator", "url": EDO_URL}


def sig_usdm(state, usdm, today, problem):
    """US Drought Monitor for the region's state: a weekly expert map, state-wide and mixed, so like EDO it is labelled
    modelled and can only agree with an observed dry reading."""
    rec = next((s for s in ((usdm or {}).get("states") or {}).values() if s.get("name") == state), None)
    if problem or not rec or not rec.get("weeks"):
        return {"basis": "no_data", "note": f"us_drought.json {problem} this run" if problem else f"no US Drought Monitor row for {state}"}
    wk = rec["weeks"][0]
    if _stale(wk["date"], today):
        return {"basis": "no_data", "note": f"newest US Drought Monitor map ({wk['date']}) is older than {SIGNAL_MAX_DAYS} days"}
    return {"state": state, "share_drought_pct": wk["d1"], "share_severe_pct": wk["d2"], "fired": wk["d1"] >= 50, "as_of": wk["date"],
            "basis": "modelled", "note": "weekly expert map of rain, soil, streamflow and crop data; share of the whole state",
            "source": "US Drought Monitor (NDMC, USDA, NOAA)", "url": "https://droughtmonitor.unl.edu/"}


def drought_index(sig):
    """The mixed drought index of this region: Copernicus EDO in Europe, the US Drought Monitor in the US, else {}."""
    return sig.get("edo") or sig.get("usdm") or {}


EDO_MAX_DAYS = 35   # ten-day maps, posted about two weeks after the period
EDO_URL = "https://drought.emergency.copernicus.eu/"


def _ind(row, key):
    for i in (row or {}).get("indicators") or []:
        if i.get("key") == key and not str(i.get("value_text") or "").startswith(("withheld", "not computed")):
            return i
    return None


def sig_from_ew(ew_row, key, label, src, ew_problem):
    if ew_row is None:
        note = (f"early_warning.json {ew_problem} this run" if ew_problem else
                "no ERA5 reading: Open-Meteo weather requests are budgeted to the early-warning points")
        return {"basis": "no_data", "note": note}
    i = _ind(ew_row, key)
    if not i or i.get("fired") is None:
        return {"basis": "no_data", "note": f"the early-warning row has no computed {label} this run"}
    return {"fired": bool(i.get("fired")), "strong": bool(i.get("strong")), "direction": str(i.get("direction") or "").removeprefix("soil_") or None,   # EW writes soil_dry/soil_wet
            "value_text": i.get("value_text"), "as_of": i.get("as_of"), "basis": "observed", "source": src, "label": label}


def sig_forecast(ew_row):
    out = {}
    for k in ("fc_dry", "fc_wet", "fc_heat"):
        i = _ind(ew_row, k)
        if i and i.get("fired") is not None:
            out[k[3:]] = {"fired": bool(i.get("fired")), "value_text": i.get("value_text"), "lead": i.get("lead")}
            out["as_of"] = i.get("as_of")
    return dict(out, basis="modelled", source="ECMWF EC46 via Open-Meteo") if out else None


def _same_harvest(row_harvest, next_h):
    """The fitted row is for the coming harvest (same year), as sig_outlook checks; no next harvest known, or a crop
    cut through the year whose harvest label carries no year ("all year", "May-Dec"): accept."""
    m = re.search(r"\d{4}$", str(next_h or ""))
    return not m or str(row_harvest or "")[-4:] == m.group()


def sig_enso(iso, crop, eo, pub, eo_asof, pub_asof, next_h=None):
    for r in (eo or {}).get("rows_all") or []:
        if (r.get("iso") == iso and r.get("crop") == crop and r.get("headline")   # its size beat "no effect" on unseen winters
                and _same_harvest(r.get("harvest"), next_h)):   # 2026-12-21: same harvest year only
            return {"tier": (r.get("model_quality") or {}).get("tier"), "change_pct": r.get("change_pct_observed"),
                    "range_90": r.get("change_pct_observed_90"), "harvest": r.get("harvest"), "basis": "modelled",
                    "source": "FoodShield El Niño model (FAOSTAT yields on DJF ONI)", "as_of": eo_asof}
    own = re.compile(r"\b(" + "|".join(PUB_WORD.get(crop, [crop])) + r")\b")
    cer = re.compile(r"\bcereals?\b")
    for r in pub or []:
        if not isinstance(r, dict) or r.get("iso") != iso:
            continue
        txt = str(r.get("crop") or "").lower()
        match = "crop" if own.search(txt) else "cereals" if crop in CEREALS and cer.search(txt) else None
        if match:
            lo, hi = _num(r.get("effect_low_pct")), _num(r.get("effect_high_pct"))
            return {"tier": "published", "change_pct": lo if lo is not None else hi, "range": [lo, hi] if lo is not None else None,
                    "text": r.get("effect_text"), "harvest": r.get("harvest"), "basis": "published", "match": match,
                    "source": r.get("source_name"), "url": r.get("source_url"), "as_of": pub_asof}
    return None


def place(area, crop):
    """Region name without its own crop word, for titles ("Maize in East Java", not "Maize in East Java maize").
    A crop word that opens the name is a proper name ("Corn Belt", "Groundnut Basin") and stays."""
    words = PUB_WORD.get(crop, [LABEL.get(crop, crop).replace("_", " ")]) + (["pearl millet"] if crop == "millet" else [])
    pat = re.compile(r"(?<=\S)\s+(" + "|".join(sorted(words, key=len, reverse=True)) + r")(\s+belt)?\b", re.I)
    out = re.sub(r"\s{2,}", " ", pat.sub("", area)).strip()
    return out or area


def plain_area(area):
    """Place name for the page: a parenthetical on how the place was chosen ("Zambezia (main rice province)") is source jargon and is dropped.
    The original stays in the region's area_source. No level logic reads the area."""
    out = re.sub(r"\s*\((?:main|second|further|[^)]*MIRCA2000)\b[^)]*\)", "", area or "")
    return re.sub(r"\s{2,}", " ", out).strip() or area


def oni_table(enso):
    """{(year, middle month): ONI} from the months NOAA CPC last published."""
    mid = {"DJF": 1, "JFM": 2, "FMA": 3, "MAM": 4, "AMJ": 5, "MJJ": 6, "JJA": 7, "JAS": 8, "ASO": 9, "SON": 10, "OND": 11, "NDJ": 12}
    return {(r["year"], mid[r["season"]]): r["anom"] for r in [*(enso.get("trajectory") or []), enso.get("latest") or {}] if r.get("season") in mid and _num(r.get("anom")) is not None}


def enso_state(enso, strengths):
    """One clause on where ENSO stands, from NOAA CPC files only: latest ONI season and the first season in the CPC
    RONI strength odds where El Nino (or La Nina) falls under 50%. None when the files are missing."""
    lat = ((enso or {}).get("latest") or {})
    if _num(lat.get("anom")) is None:
        return None
    band = str(lat.get('band') or 'ONI').replace('El Nino', 'El Niño').replace('La Nina', 'La Niña')   # the feed writes no tilde
    t = f"{band} (ONI {lat['anom']:+.1f}, {lat.get('season')} {lat.get('year')}, NOAA CPC)"
    nino = lat["anom"] >= 0.5
    for se in (strengths or {}).get("seasons") or []:
        c = se.get("classes") or {}
        p = sum(v for k, v in c.items() if ("El Ni" in k) == nino and "neutral" not in k) if (nino or lat["anom"] <= -0.5) else None
        if p is not None and p < 50:
            ms = str(se.get("months") or se.get("season") or "").split()
            t += f"; CPC odds put it under 50% by {ms[0] + '-' + ms[-1] if len(ms) > 1 else ''.join(ms)} ({(strengths or {}).get('issued')})"
            break
    return t


def sig_outlook(iso, crop, eo, pub, eo_asof, pub_asof, next_h=None):
    """What could happen next with El Nino, from files only (2026-12-16, owner asked for a projection). A fitted
    drill row gives the modelled change at the observed ONI scenario; else a published effect; else None. Never a
    forecast: the page labels it modelled or published."""
    cases = (eo or {}).get("cases") or {}
    for r in (eo or {}).get("drill") or []:
        if (r.get("iso") == iso and r.get("crop") == crop and r.get("tier") != "exploratory" and _num(r.get("change_pct_observed")) is not None
                and _same_harvest(r.get("harvest"), next_h)):   # same harvest year only
            ob = cases.get("observed") or {}
            return {"basis": "modelled", "change_pct": r["change_pct_observed"], "range_90": r.get("change_pct_observed_90"),
                    "oni": ob.get("oni"), "oni_raw": ob.get("oni_raw"), "clamped": bool(ob.get("clamped")), "scenario": _plain(ob.get("label")), "harvest": _plain(r.get("harvest")), "tier": r.get("tier"),
                    "evidence": r.get("where"), "years": f"{r.get('year_from')}-{r.get('year_to')}",
                    "source": "FoodShield El Niño model (FAOSTAT yields on DJF ONI)", "as_of": eo_asof,
                    "lookup": f"?tab=elnino&sub=ensoharvest&h={iso}-{crop}"}
    p = sig_enso(iso, crop, None, pub, None, pub_asof)
    if p:
        return {"basis": "published", "text": _plain(p.get("text")), "harvest": _plain(p.get("harvest")), "match": p.get("match"),
                "source": _plain(p.get("source")), "url": p.get("url"), "as_of": pub_asof}
    return None


def market_tag(fpma, cpi=None, today=None):
    """Per-country market tag (2026-12-21, owner: "separate market tag"): the FAO FPMA staple price move on the year.
    Never sets or lifts a crop level.
      flag_basis "real"     the CPI-deflated change, flagged at +30% or more
                 "nominal"  no usable real change: the nominal change, flagged at +30% or more. A real change above
                            the nominal one while IMF food CPI inflation is positive means the deflator went wrong
                            (NPL 2026-10: +56.9% real vs +5.0% nominal, food CPI +3.6%), so the nominal one is used
                 "none"     neither, or the price month is more than MARKET_MAX_AGE_MONTHS old: never flagged"""
    today = today or date.today()
    out = {}
    for iso, rec in sorted((fpma or {}).items()):
        if not isinstance(rec, dict) or len(iso) != 3:
            continue
        real, nom = _num(rec.get("staple_price_real_yoy_pct")), _num(rec.get("staple_price_yoy_pct"))
        if real is None and nom is None:
            continue
        note = None
        infl = _num(((cpi or {}).get(iso) or {}).get("food_cpi_yoy_pct"))
        if real is not None and nom is not None and real > nom and infl is not None and infl > 0:
            note = (f"real change {real:+.1f}% is above the nominal {nom:+.1f}% while IMF food CPI rose {infl:+.1f}% "
                    f"({((cpi or {}).get(iso) or {}).get('month')}): the deflated figure is unreliable, the nominal one is used")
            real_ok = None
        else:
            real_ok = real
        basis, val = ("real", real_ok) if real_ok is not None else ("nominal", nom) if nom is not None else ("none", None)
        m = str(rec.get("latest_month") or "")
        try:
            age = (today.year * 12 + today.month) - (int(m[:4]) * 12 + int(m[5:7]))
        except ValueError:
            age = None
        stale = age is None or age > MARKET_MAX_AGE_MONTHS
        if stale:
            basis, note = "none", (note + "; " if note else "") + f"price month {m or 'unknown'} is more than {MARKET_MAX_AGE_MONTHS} months old, not flagged"
        out[iso] = {"real_change_pct": real, "nominal_change_pct": nom, "as_of": m or None,
                    "flagged": basis != "none" and val is not None and val >= MARKET_FLAG_PCT, "flag_basis": basis,
                    "flag_value_pct": val if basis != "none" else None, "note": note, "stale": stale,
                    "price_type": rec.get("price_type"), "n_series": rec.get("n_series"),
                    "commodities": rec.get("commodities") or [],
                    "by_crop": {c: {"real_change_pct": _num(v.get("real_yoy_pct")), "nominal_change_pct": _num(v.get("yoy_pct")),
                                    "n_series": v.get("n_series"), "as_of": v.get("month")}
                                for c, v in sorted((rec.get("by_crop") or {}).items()) if isinstance(v, dict)},
                    "basis": "observed", "source": "FAO GIEWS FPMA", "url": rec.get("source_url")}
    return out


MARKET_FLAG_PCT, MARKET_MAX_AGE_MONTHS = 30, 3


def sig_price(iso, crop, fpma):
    rec = (fpma or {}).get(iso)
    if not isinstance(rec, dict) or _num(rec.get("staple_price_yoy_pct")) is None:
        return None
    pat = re.compile(r"\b(" + "|".join(PRICE_WORD.get(crop, ["^$"])) + r")")
    hit = [c for c in rec.get("commodities") or [] if pat.search(c.lower())]
    if not hit:
        return None
    m = rec.get("latest_month") or ""
    return {"series": f"FAO FPMA, median of {rec.get('n_series')} staple {rec.get('price_type')} series incl. {', '.join(hit[:3])}",
            "change_pct": rec["staple_price_yoy_pct"], "real_change_pct": rec.get("staple_price_real_yoy_pct"),
            "since": f"{int(m[:4]) - 1}{m[4:]}" if len(m) == 7 else None, "as_of": m, "basis": "observed",
            "source": "FAO GIEWS FPMA", "url": rec.get("source_url")}


WINTER_DRY_PCT = 70
EXTREME_SPI = 2.5   # beyond one month in 160
IRRIGATED = CL.IRRIGATED    # this share of the crop's land irrigated: rain shortage is not scored, and only a severe plant reading is (RULES)


def _cap(sens, side, p):
    """Points of a reading, capped by what is known to hurt this crop at this stage (_crop_stress.weight)."""
    return p if sens is None else min(p, sens.get(side, 0))


def wet_rule(r, crop, sens=None):
    """(points, "wet_spi" | "wet_season", value) for too much rain while a dryland annual crop stands or is sown."""
    if crop not in WET_CROPS if sens is None else not sens.get("wet"):
        return 0, None, None
    spi, mm = _num(r.get("spi_30d")), _num(r.get("mm_30d"))
    if spi is not None and spi >= 1.5 and mm is not None and mm >= WET_MM_30D:
        return _cap(sens, "wet", 2 if spi >= 2 else 1), "wet_spi", spi
    pc = _num(r.get("pct_of_normal")) if r.get("window") != "last 30 days" else None
    if pc is not None and pc >= WET_SEASON_PCT and None not in (_num(r.get("mm")), _num(r.get("normal_mm"))) \
            and r["mm"] - r["normal_mm"] >= WET_SEASON_MM:
        return 1, "wet_season", pc
    return 0, None, None


def rain_rule(st, r, crop=None, sens=None):
    """(points, rule, value) for the rain family: rule "spi" (30-day SPI, value = SPI), "season" (season rain % of
    normal, value = %), "harvest_wet" (SPI >= +1.5 at harvest) or a wet_rule(); (0, None, None) when nothing fired.
    score() and reason() both read it, so the reason names the sub-rule that set the level (2026-12-21 review).
    Dry and wet can both fire (a wet month in a dry season): the one with more points stands, a tie is dry."""
    if r.get("basis") != "observed":
        return 0, None, None
    spi = _num(r.get("spi_30d"))
    if st in SENSITIVE:
        pc = _num(r.get("pct_of_normal")) if r.get("window") != "last 30 days" else None
        ps = (2 if spi <= -1.5 else 1 if spi <= -1 else 0) if spi is not None else 0
        pp = (2 if pc <= 40 else 1 if pc <= 60 else 0) if pc is not None else 0
        gap = r["normal_mm"] - r["mm"] if None not in (_num(r.get("mm")), _num(r.get("normal_mm"))) else None
        if gap is not None and gap < DRY_SEASON_MM:
            pp = 0
        elif pp == 2 and (spi is None or spi > -0.5):
            pp = 1      # the last 30 days were about normal (or have no reading): the shortfall is older and stands as one point
        ps, pp = _cap(sens, "dry", ps), _cap(sens, "dry", pp)
        wet = wet_rule(r, crop, sens)
        if wet[0] > max(ps, pp):
            return wet
        if ps and ps >= pp:
            return ps, "spi", spi
        if pp:
            return pp, "season", pc
    elif st == "harvest" and spi is not None and spi >= 1.5 and _cap(sens, "wet", 1):
        return _cap(sens, "wet", 2 if spi >= 2 else 1) if sens is not None else 1, "harvest_wet", spi
    elif st == "dormant":
        if wet_rule(r, crop)[1] == "wet_spi":
            return 1, "winter_wet", spi
        d90 = _num(r.get("d90_pct_of_normal"))
        if r.get("drought_agrees") and d90 is not None and d90 <= WINTER_DRY_PCT:
            return 1, "winter_dry", d90
    return 0, None, None


def _is_wet(rule):
    return rule in ("wet_spi", "wet_season", "harvest_wet", "winter_wet")


def score(st, sig, crop=None):
    """Observed families -> points, and the modelled agreement flag. Price is not scored (data.market). Dry readings
    (rain, soil, heat) and wet ones (rain, soil) are separate sides; the higher side counts, low vegetation with either."""
    fam, dry, wet, sens = {}, {}, {}, sig.get("sens")
    v, r = sig["vhi"], sig["rain"]
    if st in ("growing", "grain fill") and v.get("basis") == "observed":
        p = 0
        vv = v.get("value_raw", v["value"])
        if vv < 26 and (v.get("pct") is None or v["pct"] <= 20):   # chronically low VHI is normal for the place (RULES)
            p = 2
        elif vv < 36 and v.get("pct") is not None and v["pct"] <= 20:   # no percentile on file: not scored (RULES, notable())
            p = 1
        if (v.get("weeks_stressed") or 0) >= 3 and v.get("pct") is not None and v["pct"] <= 30:
            p = max(p, 1)
        if p > (sig.get("irrigated_pct") is not None):
            fam["veg"] = p
    p, rule, _val = rain_rule(st, r, crop, sens)
    if p:
        (wet if _is_wet(rule) else dry)["rain"] = p
    s = sig["soil"]
    if s.get("basis") == "observed" and s.get("fired") and (
            (st in SENSITIVE and (s.get("direction") == "dry" or (s.get("direction") == "wet" and (crop in WET_CROPS if sens is None else True))))
            or (st == "harvest" and s.get("direction") == "wet")):
        p = _cap(sens, s["direction"], 2 if s.get("strong") else 1)
        if p:
            (wet if s["direction"] == "wet" else dry)["soil"] = p
    h, hd, cn = sig["heat"], sig.get("hot_days") or {}, sig.get("cold_nights") or {}
    p = max(1 if h.get("basis") == "observed" and h.get("fired") else 0, hd.get("points") or 0)
    if _cap(sens, "hot", p) and st in ("growing", "grain fill"):
        dry["heat"] = _cap(sens, "hot", p)
    if _cap(sens, "cold", cn.get("points") or 0) and st != "off season":
        fam["cold"] = _cap(sens, "cold", cn["points"])
    live = {"dry": bool(dry), "wet": bool(wet)}
    # what happened earlier this season (_crop_stress.earlier_rain and season counts): the worst of then and now, never the sum
    for e in sig.get("earlier") or []:
        if e["points"] and st in SENSITIVE | {"harvest"}:
            box = {"dry": dry, "hot": dry, "wet": wet}.get(e["side"], fam)
            k = {"dry": "rain", "wet": "rain", "hot": "heat", "cold": "cold", "season": "veg"}[e["side"]]
            box[k] = max(box.get(k, 0), e["points"])
    is_wet = strength(wet) > strength(dry)   # rain and soil count once on either side
    fam.update(wet if is_wet else dry)
    side = sig["side"] = "wet" if is_wet else "dry"
    if live[side]:
        thin = side in (sig.get("no_lift") or [])
    else:      # only an earlier event stands on this side, or none does (cold alone): that event decides
        thin = not any(e["points"] and e.get("lift", True) and e["side"] in (("wet",) if is_wet else ("dry", "hot")) for e in sig.get("earlier") or [])
    fc, en = sig.get("forecast") or {}, sig.get("enso")
    if (thin and not fam.get("veg")) or ("cold" in fam and not is_wet and not dry):
        modelled = False      # the yield record or the literature is too thin, or a dry forecast would confirm frost
    elif is_wet:
        modelled = st in SENSITIVE and bool((fc.get("wet") or {}).get("fired"))
    else:
        ahead = any((fc.get(k) or {}).get("fired") for k in (("heat",) if sig.get("irrigated_pct") is not None else ("dry", "heat"))) or bool(en and _num(en.get("change_pct")) is not None and en["change_pct"] <= -5)
        index = sig.get("irrigated_pct") is None and bool(drought_index(sig).get("fired"))
        modelled = st in SENSITIVE and (ahead or index)
        if modelled and not ahead:
            sig["index_only"] = True   # a drought index mixes the same rain and greenness: no separate reading for an alert
    return fam, modelled


def direction(st, sig, fam, crop):
    """'dry' or 'wet' for the readings that set the level; None when only vegetation (or nothing) fired."""
    if "rain" in fam:
        if sig.get("side"):
            return sig["side"]
        p, rule, _v = rain_rule(st, sig["rain"], crop, sig.get("sens"))
        if p:
            return "wet" if _is_wet(rule) else "dry"
        return next(e["side"] for e in sig["earlier"] if e["points"] and e["side"] in ("dry", "wet"))
    return sig["soil"].get("direction") if "soil" in fam else "dry" if "heat" in fam else "cold" if "cold" in fam else None


def _no_reading(x):
    """No scorable reading: no data, or a dry-season rain total (shown, never scored)."""
    return x.get("basis") == "no_data" or bool(x.get("dry_season"))


WATER = {"rain", "soil"}
PRICE_INPUTS = {"fpma_prices.json", "worldbank_pink_sheet.json"}   # these never move a level
PULSES = {"beans", "peas", "chickpeas", "lentils", "cowpeas"}   # traded as one product, so no share per crop


def kinds(fam):
    """The separate kinds of evidence: rain and soil are one."""
    return {"water" if f in WATER else f for f in fam}


def strength(fam):
    """Points behind a level: the strongest reading of each kind, so one drought seen as rain and soil counts once."""
    best = {}
    for f, p in fam.items():
        k = "water" if f in WATER else f
        best[k] = max(best.get(k, 0), p)
    return sum(best.values())


def _green(st, sig, fam):
    """A dry or hot spell on plants that are as green as usual or greener, read in the region's own province."""
    v = sig["vhi"]
    return (st in ("growing", "grain fill") and sig.get("side") == "dry" and not set(fam) & {"veg", "cold"} and v.get("basis") == "observed"
            and v.get("basis_scope") != "national" and v.get("pct") is not None and v["pct"] >= 50)


def level_of(st, sig, fam, modelled):
    if not fam:   # a reading that fired is always judged, also when vegetation and rain are both missing
        if _no_reading(sig["vhi"]) and _no_reading(sig["rain"]):
            return "no_data"
        # 2026-12-22: at planting and harvest vegetation is not scored, so without rain or soil there is nothing to judge
        if st in ("planting", "harvest") and "no_data" == sig["rain"].get("basis") and sig["soil"].get("basis") != "observed":
            return "no_data"
    # 2026-12-24: rain and soil are one drought or one wet spell seen twice, so they confirm each other once
    total, n = strength(fam), len(kinds(fam))
    if _green(st, sig, fam) and total:
        return "warning" if fam.get("heat", 0) >= 2 else "watch"
    if n >= 2 and (total >= 4 or (total >= 3 and modelled and not sig.get("index_only"))):
        return "alert"
    if set(fam) == {"rain"} and not modelled and not (sig.get("side") == "dry" and (_num(sig["rain"].get("spi_30d")) or 0) <= -2.5):
        return "watch"   # RULES: replayed over 1983-2024, rain alone said little unless it was extremely dry
    if total >= 2 or (total >= 1 and modelled):
        return "warning"
    if total >= 1:
        return "watch"
    return "none"


# Notable readings (2026-12-16, owner: "the conclusion ignores the notable reading"). A reading that does not set the
# level is still named in the reason when it is notable:
#   rain   under 70% or over 150% of normal (season to date, else last 30 days); never in the dry season
#   VHI    a change of 10 points or more over 4 weeks, or 4+ weeks in a row under 40 (stressed)
# A national-fallback VHI (basis_scope "national") is never named as the region's own: it is said to be national.
# Off season, a notable reading is context only and says "not scored off season".
NOTABLE_RAIN_LOW, NOTABLE_RAIN_HIGH, NOTABLE_VHI_CHANGE, NOTABLE_WEEKS = 70, 150, 10, 4
NOTABLE_RAIN_MM = 10   # and at least 10 mm away from normal: a percentage of a few millimetres is not notable


def _wet_scored(crop, sens):
    return crop in WET_CROPS if sens is None else bool(sens.get("wet"))


def _rain_text(r, st=None, crop=None, sens=None):
    """Rain against normal, with why it did not set a level, so a low percentage never sits beside an unexplained
    "near normal". The SPI verdict is only joined to a 30-day percentage (same window); a season-to-date percentage
    gets the 30-day SPI as a separate figure."""
    pct, win = r["pct_of_normal"], r["window"]
    thirty = win == "last 30 days"
    t = (f"rain {round(100 - pct)}% below normal" if pct < 100 else f"rain {round(pct)}% of normal") + \
        (" over the last 30 days" if thirty else f" {win}") + \
        (f" ({round(r['mm'])} vs {round(r['normal_mm'])} mm normal)" if _num(r.get("mm")) is not None and _num(r.get("normal_mm")) is not None else "")
    spi = _num(r.get("spi_30d"))
    if st is None:   # off season: the caller says "not scored" once
        t += f" (30-day SPI {spi:+.1f})" if spi is not None else ""
    elif pct > 100 and st != "harvest":
        t += (", outweighed by the dry readings" if wet_rule(r, crop, sens)[0] else
              ", under the wet line that sets a level (30-day SPI +1.5 with 100 mm, or a season 60% and 100 mm above normal)"
              if _wet_scored(crop, sens) else ", not scored when wet for this crop now")
    elif pct < 100 and st == "harvest":
        t += ", not scored at harvest (only excess rain counts then)"
    elif thirty and spi is not None and abs(spi) < 1:
        t += f", {'still ' if pct < 100 else ''}within the usual range for this time of year (30-day SPI {spi:+.1f})"
    elif not thirty and pct < 100:
        short = pct <= 60 and None not in (_num(r.get("mm")), _num(r.get("normal_mm"))) and r["normal_mm"] - r["mm"] < DRY_SEASON_MM
        t += (f", under {DRY_SEASON_MM} mm missing, too little to set a level" if short else ", above the 60% line that sets a level") + (f" (30-day SPI {spi:+.1f})" if spi is not None else "")
    elif spi is not None:
        t += f" (30-day SPI {spi:+.1f})"
    return t


def notable(sig, fam, st, crop=None):
    """Notable readings that did not set the level (their family did not score), as reason phrases, each saying why
    it did not score. A national fallback VHI is left out: it is not this region's reading (the page says so once per
    report). Off season the caller says "not scored" once for all of them."""
    out, v, r = [], sig["vhi"], sig["rain"]
    off = st == "off season"
    if "rain" not in fam and r.get("basis") == "observed" and not r.get("dry_season"):
        pct = _num(r.get("pct_of_normal"))
        gap = abs(r["mm"] - r["normal_mm"]) if _num(r.get("mm")) is not None and _num(r.get("normal_mm")) is not None else None
        if pct is not None and (pct < NOTABLE_RAIN_LOW or pct > NOTABLE_RAIN_HIGH) and (gap is None or gap >= NOTABLE_RAIN_MM):
            out.append(_rain_text(r, None if off else st, crop, sig.get("sens")))
    if "veg" not in fam and v.get("basis") == "observed" and v.get("basis_scope") != "national":
        wk, ch, val = v.get("weeks_stressed") or 0, _num(v.get("trend_4w")), _num(v.get("value"))   # the shown (rounded) value
        nrm = f", normal {v['normal']} for the week" if _num(v.get("normal")) is not None else ""
        if val is not None and val < 40:
            # 2026-12-16 (owner: "the verdict contradicts the chart"): a VHI under the stress line always names
            # itself, with the rule that kept it from setting a level
            why = ("not scored off season" if off else "not scored at planting" if st == "planting"
                   else "not scored at harvest" if st == "harvest"
                   else f"only {wk} week{'s' if wk != 1 else ''} so far, under the 3-week rule" if wk < 3 and val >= 26
                   and not (val < 36 and v.get("pct") is not None and v["pct"] <= 20)
                   else "no 1991-2020 percentile on file for this week, so it is not scored" if v.get("pct") is None
                   else "usual for this region at this time of year (above its 30th percentile, 1991-2020)"
                   if v["pct"] > 30 else "under the scoring thresholds")
            out.append(f"vegetation below the stress line (VHI {v['value']}{nrm}"
                       + (f", {wk} weeks running" if wk >= 2 else "") + ")" + ("" if off else f", {why}"))
        elif ch is not None and abs(ch) >= NOTABLE_VHI_CHANGE:
            tail = "" if off else ", not scored at planting" if st == "planting" else ", not scored at harvest" if st == "harvest" else ""
            out.append(f"vegetation {'up' if ch > 0 else 'down'} {abs(round(ch))} points in 4 weeks (VHI {v['value']}{nrm}){tail}")
        elif out and v.get("label"):   # rain named: say how the crop looks
            out.append(f"vegetation: {v['label']} (VHI {v['value']}{nrm})")
    for k, word in (("soil", "root-zone soil"), ("heat", "heat")):
        x = sig.get(k) or {}
        if k not in fam and x.get("basis") == "observed" and x.get("fired") and x.get("value_text"):
            # a reading the page shows as flagged always names itself, with why it set no level
            d = x.get("direction")
            why = ("" if off else ", heat days count only while growing or at grain fill" if k == "heat"
                   else ", wet soil is not scored for this crop outside harvest" if d == "wet" and not _wet_scored(crop, sig.get("sens")) and st != "harvest"
                   else ", only wet soil counts at harvest" if d == "dry" and st == "harvest"
                   else ", outweighed by the opposite reading" if "rain" in fam
                   else ", under the scoring thresholds")
            out.append(f"{word} {x['value_text']}{why}")
    if "veg" not in fam and v.get("basis") == "observed" and v.get("basis_scope") == "national" and (v.get("weeks_stressed") or 0) >= NOTABLE_WEEKS:
        out.append(f"national vegetation average stressed {v['weeks_stressed']} weeks (not this region's own reading)")
    return out


FAM_WORD = {"veg": "vegetation", "rain": "rain", "soil": "root-zone soil", "heat": "heat", "cold": "frost or cold"}


def _mon(iso):
    return f"{MONTHS[int(iso[5:7]) - 1]} {iso[:4]}"


# The SPI is a standard normal score (WMO-No. 1090, 2012), so the share of years this dry or drier is the normal tail.
def how_often(spi, word):
    """", as dry as this about 1 year in 15"; past 40 years the rain record is too short for a number."""
    if abs(spi) < 1:
        return ""
    n = 2 / math.erfc(abs(spi) / math.sqrt(2))
    return f", as {word} as this less than once in 40 years" if n >= 40 else f", as {word} as this about 1 year in {round(n) if n < 10 else 5 * round(n / 5)}"


def earlier_text(e, scored=True):
    """One earlier event of this season in plain words, with whether it still counts."""
    if e["side"] == "season":
        return f"season greenness ended lower than in {100 - e['pct']}% of seasons since 1982"
    tail = {"stays": ", and the crop cannot make that up later", "still weak": ", and the plants are still below normal", "recovered": ", but the plants have recovered, so it no longer counts",
            "too early to see": ", and the coming weeks will show how many plants came through", "not known": ", not counted because there is no vegetation reading"}[e["state"]] \
        if scored else ", not scored at this stage"
    if e["side"] in ("hot", "cold"):
        return (f"{e['days']} {'days of ' if e['side'] == 'hot' else 'nights of '}{e['limit_c']} °C or {'more' if e['side'] == 'hot' else 'colder'}"
                f" during {e['stage_label']} ({e['usual_days']:.0f} is usual){tail}")
    return f"{'very wet' if e['side'] == 'wet' else 'very dry'} {e['stage_label']}: {e['mm']} mm of rain in the 30 days to {day_text(e['to'])} against a normal {e['normal_mm']} mm{tail}"


def reason(crop, st, sig, fam, lvl, harvest, modelled=False, dormant=False, plain=False):
    """What the readings say. plain: another rule sets the step (_crop_ladder.py), so nothing is said about these readings' own lines."""
    cw, bits = LABEL.get(crop, crop), []
    v, r = sig["vhi"], sig["rain"]
    if st == "dormant" and not fam:
        st, dormant = "off season", True
    if "veg" in fam and st in ("growing", "grain fill"):
        wk = v.get("weeks_stressed") or 0
        who = "National vegetation average" if v.get("basis_scope") == "national" else "Vegetation"
        since = ", since sowing began" if v.get("weeks_run") else ""
        bits.append(f"{who} stressed (VHI under 40) for {wk} weeks{since}" if wk >= 2 else f"{who}: {v.get('label')} (VHI {v['value']}) during {st}")
    rp, rule, val = rain_rule(st, r, crop, sig.get("sens"))
    if "rain" in fam and rp and _is_wet(rule) == (direction(st, sig, fam, crop) == "wet"):
        spi = _num(r.get("spi_30d"))
        if rule == "season":
            bits.append(f"rain {round(100 - val)}% below normal {r['window']}" + (f" (30-day SPI {spi:+.1f})" if spi is not None else ""))
        elif rule == "harvest_wet":
            bits.append(f"30-day rain wet at harvest (SPI {val:+.1f})")
        elif rule == "winter_wet":
            bits.append(f"very wet ground under the winter crop: {round(r['mm_30d'])} mm in 30 days (SPI {val:+.1f})")
        elif rule == "winter_dry":
            bits.append(f"dry start for the winter crop: 90-day rain {round(val)}% of normal")
        elif rule == "wet_spi":
            bits.append(f"too wet during {st}: {round(r['mm_30d'])} mm in 30 days against {round(r['normal_mm_30d'])} mm normal (SPI {val:+.1f})"
                        if _num(r.get("normal_mm_30d")) is not None else f"too wet during {st}: {round(r['mm_30d'])} mm in 30 days (SPI {val:+.1f})")
        elif rule == "wet_season":
            bits.append(f"too wet: rain {round(val)}% of normal {r['window']} ({round(r['mm'])} vs {round(r['normal_mm'])} mm normal)")
        else:
            bits.append(f"{'only ' if r['mm_30d'] >= 1 else ''}{_mm(r['mm_30d'])} mm of rain in the last 30 days against a normal {_mm(r['normal_mm_30d'])} mm{how_often(spi, 'dry')}"
                        if spi is not None and None not in (_num(r.get("mm_30d")), _num(r.get("normal_mm_30d"))) else
                        f"30-day rain {r.get('label') or 'dry'} (SPI {spi:+.1f})" if spi is not None else f"30-day rain {r.get('label') or 'dry'}")
    if "soil" in fam:
        bits.append(f"root-zone soil {sig['soil'].get('direction')} ({sig['soil'].get('value_text')})")
    if "heat" in fam and (sig.get("hot_days") or {}).get("points"):
        h = sig["hot_days"]
        bits.append(f"{h['days']} days of {h['limit_c']} °C or more in the last {h['days_read']} days, {h['usual_days']:.0f} is usual")
    elif "heat" in fam and sig["heat"].get("fired"):
        bits.append("more heat-limit days than 90% of past seasons")
    if "cold" in fam and (sig.get("cold_nights") or {}).get("points"):
        c = sig["cold_nights"]
        bits.append(f"{c['days']} night{'s' if c['days'] != 1 else ''} of {c['limit_c']} °C or colder in the last {c['days_read']} days (lowest {c['extreme_c']:.0f} °C)")
    past = [earlier_text(e, st in SENSITIVE | {"harvest"}) for e in sig.get("earlier") or []]
    lost = ", and the crop cannot make that up later"        # said once, after the last event it holds for
    keep = max((i for i, s in enumerate(past) if s.endswith(lost)), default=None)
    bits += [s.removesuffix(lost) if i != keep else s for i, s in enumerate(past)]
    en = sig.get("enso")
    agrees = fam and modelled and direction(st, sig, fam, crop) != "wet"   # both agree with dry readings only
    if en and _num(en.get("change_pct")) is not None and en["change_pct"] <= -5:
        scope = " (all cereals)" if en.get("match") == "cereals" else ""
        # 2026-12-21: say whether it moved the level, so "adds weight" never sits beside a level it did not change
        note = (("raises the level one step" if lvl != level_of(st, sig, fam, False) else "agrees, level unchanged")
                if agrees else "never sets the level" if plain else "not scored at this stage" if st not in SENSITIVE else "does not set the level alone")
        bits.append(f"El Niño {en['basis']} effect{scope} {en['change_pct']}% ({note})")
    edo = drought_index(sig)
    if edo.get("fired"):
        what = (f"US Drought Monitor: drought on {round(edo['share_drought_pct'])}% of {edo['state']}" if "state" in edo
                else f"Copernicus drought indicator at Warning or Alert on {edo['share_warning_pct']}% of the area")
        bits.append(f"{what} ({edo['as_of']}"
                    + (", agrees)" if agrees or st == "dormant" and direction(st, sig, fam, crop) == "dry" else ", never sets the level)" if plain else ", does not set the level alone)" if st in SENSITIVE else ", not scored at this stage)"))
    nb = notable(sig, fam, "off season" if st == "dormant" or plain else st, crop)
    if st == "off season":
        off = "Winter dormancy" if dormant else "Off season"
        bits = ([f"{off}, not scored: " + nb[0]] + nb[1:] if nb else [off]) + bits
    else:
        bits += nb
    # 2026-12-21: "rests on one signal" counts the observed families that fired, at any flagged level; a missing
    # reading is said on its own
    miss = []
    if not plain and lvl in ("watch", "warning", "alert") and len(kinds(fam)) == 1:
        miss.append(f"rests on one signal ({' and '.join(FAM_WORD[f] for f in sorted(fam))})")
    if lvl != "no_data" and st != "off season":
        if _no_reading(v):
            miss.append("no vegetation reading")
        if sig.get("irrigated_pct") is not None:
            miss.append(f"{sig['irrigated_pct']}% of this crop's land here is irrigated, so a lack of rain is not scored")
        elif r.get("dry_season"):
            miss.append("dry season, rain not scored")
        elif _no_reading(r):
            miss.append("rain not read yet" if r.get("not_read") else "no rain reading")
    if lvl == "no_data":
        bits.insert(0, "No vegetation or rain reading for this region" if _no_reading(v)
                    else f"Not judged: vegetation is not scored at {st} and there is no rain reading" + (" yet" if r.get("not_read") else ""))
    elif not bits:
        bits.append(f"No stress signal in this region's own readings during {st}" if v.get("basis_scope") == "national"
                    else f"No stress signal in the vegetation during {st}" if r.get("not_read") else f"No stress signal during {st}")
    if not plain and fam and _green(st, sig, fam) and lvl != level_of(st, {**sig, "vhi": {**v, "pct": 0}}, fam, modelled):   # said only when it held something
        miss.append(f"the plants are greener than in {round(v['pct'])}% of years, which holds the level down")
    bits += miss
    s = "; ".join(bits)
    s = s[0].upper() + s[1:]
    return s + (f"; {cw} harvest {harvest}." if harvest else ".")


def own_series(veg, rid, copies):
    """NOAA key of the region's own vegetation series, or None (country fallback or a copy)."""
    k = (((veg or {}).get("regions") or {}).get(rid) or {}).get("series_key")
    return None if not k or k in copies or str(k).endswith(":0") else k


def chance_series(veg, rid, iso, copies, vcache):
    """NOAA key the chance is read from: the region's own series, else the national one; never a copy of another country's."""
    k = (((veg or {}).get("regions") or {}).get(rid) or {}).get("series_key")
    k = k if k and k not in copies else f"{iso}:0"
    return k if k not in copies and (vcache.get(k) or {}).get("rows") else None


def load_chance():
    """The fitted chance model and its record, or (None, why)."""
    try:
        with gzip.open(DATA_DIR / "ref" / "harvest_chance.json.gz", "rt", encoding="utf-8") as fh:
            ref = json.load(fh)
        return (ref, None) if ref["models"] and ref["record"] else (None, "empty")
    except (OSError, EOFError, zlib.error, ValueError, KeyError) as e:
        return None, f"unreadable ({type(e).__name__})"


def chance_record(ref, ladder):
    """What the page may claim about the levels where the chance is tested: the four steps replayed on past harvests
    (build_ladder_record.py), one month before harvest and at every other lead."""
    if not ref or not ladder:
        return None
    one, past, m = ladder["record"]["1"], ladder["past_only"], ref["_meta"]
    fig = lambda x: {k: x[k] for k in ("seasons", "right_pct", "flags_usual_pct", "caught_pct")}   # noqa: E731
    few = lambda x: {**x, "right_pct": None} if x.get("flags", 99) < 10 else x   # noqa: E731  no percentage of a handful
    return {"years": ref["years"], "regions": ref["regions"], "seasons": one["seasons"], "usual_pct": one["usual_pct"], "right_pct": one["right_pct"],
            "flags_usual_pct": one["flags_usual_pct"], "caught_pct": one["caught_pct"], "from_monitor": one.get("from_monitor"), "by_loss": one.get("by_loss"), "missed_green_pct": one.get("missed_green_pct"), "levels": one["levels"],
            "past_only": {"years": ref["past_only"]["years"], "crops": len(ladder["by_crop"]), **fig(past)}, "by_months": [{"months": int(k), **fig(v)} for k, v in ladder["record"].items() if v["right_pct"] is not None],
            "by_crop": {CROP_KEY.get(k, k): few({**{a: b for a, b in v.items() if a != "usual"}, **ladder["by_crop"].get(k, {})}) for k, v in ref["by_crop"].items()},
            "no_skill_countries": ref["no_skill_countries"], "source": m["source"], "poor": m["poor"], "built": m["built"]}


def crop_stress(sig, crop, cal, lat, lon, today, season, refs, rain_rec, series, flood):
    """Add what this crop is known to suffer from at its present stage, the daily heat and frost, flood water, and what
    earlier stages of this season still mean (all rules: _crop_stress.py)."""
    panel, hist, usual, temps = refs
    mb = EW._months_between
    now = CS.stage_of(cal, today.month, mb)
    d30 = rain_rec.get("d30") or {}
    humid = _num(d30.get("normal_mm")) is not None and d30["normal_mm"] / 30 >= CS.HUMID_MM_DAY
    if now is None:
        return None
    full = {}
    sig["stress_stage"] = now
    if now != "dormant":      # winter rest keeps its own rule (WINTER in RULES)
        full = {k: CS.weight(crop, now, k, humid, panel, hist) for k in CS.SIDES}
        spi = _num(sig["rain"].get("spi_30d")) or 0
        sig["sens"] = {k: 2 if v["extreme"] and (k == "wet" and spi >= EXTREME_SPI or k == "dry" and spi <= -EXTREME_SPI) else v["w"]
                       for k, v in full.items() if v["w"]}
        sig["no_lift"] = [k for k, v in full.items() if v["w"] and not v["lift"]]
    if flood is None:
        sig["flood"] = {"basis": "no_data", "note": "flood feed missing this run"}
    elif flood["fired"]:
        sig["flood"] = {"basis": "observed", "source": "NASA VIIRS flood water, 3 days",
                        "url": "https://www.earthdata.nasa.gov/data/instruments/viirs/near-real-time-data", **flood}
    earlier = CS.earlier_rain(rain_rec.get("stages"), crop, today, cal, mb, sig["vhi"], panel, hist, WET_MM_30D)
    if sig.get("irrigated_pct") is not None:   # canals and wells water this crop: neither rain nor soil modelled from rain shows its shortage
        (sig.get("sens") or {}).pop("dry", None)
        earlier = [e for e in earlier if e["side"] != "dry"]
    heat = CS.limit(crop, "heat", panel)
    sig["heat_limit_c"] = heat[0] if heat else None      # so the page can tell "no limit published" from "not read now"
    if temps:
        newest = date.fromisoformat(temps["_meta"]["newest"])
        cell = (int((lat + 90) * 2), int(((lon + 360) % 360) * 2))   # as build_temp_day_counts.cell
        for kind, key, side in (("heat", "hot_days", "hot"), ("cold", "cold_nights", "cold")):
            a = newest - timedelta(days=29)
            live = (today - newest).days <= 10 and CS.day_count(crop, kind, cell, a, newest, cal, mb, panel, usual, temps)
            if live:
                sig[key] = live
            if season and season["start"] < a:
                past = CS.day_count(crop, kind, cell, season["start"], a - timedelta(days=1), cal, mb, panel, usual, temps)
                if past:
                    at = [s for s in CS.limit(crop, kind, panel)[1]["stages"] if s in CS.PANEL_STAGE] or ["middle"]      # the stages its limit is for
                    ws = {s: CS.weight(crop, s, side, humid, panel, hist) for s in at}
                    s = "middle" if "middle" in ws and ws["middle"]["w"] == max(x["w"] for x in ws.values()) else max(ws, key=lambda x: ws[x]["w"])
                    p = min(ws[s]["w"], past["points"])
                    state = "stays"
                    if at == ["planting"]:      # seedlings can grow back or be sown again: the plants show it
                        g = sig["vhi"].get("pct") if sig["vhi"].get("basis") == "observed" else None
                        state = "not known" if g is None else "still weak" if g < 50 else "recovered"
                        p = p if state == "still weak" else 0
                    if p or state != "stays" and min(ws[s]["w"], past["points"]):
                        earlier.append({**past, "side": side, "stage": s, "stage_label": CS.STAGE_WORD[at[0]] + (f" to {CS.STAGE_WORD[at[-1]]}" if len(at) > 1 else ""),
                                        "state": state, "points": p, "lift": ws[s]["lift"], "say": (ws[s]["rule"] or {}).get("say")})
    if now == "harvest":
        sr = CS.season_result(series.get("rows"), cal, today, mb)
        if sr and sr["points"] > (sig.get("irrigated_pct") is not None):
            earlier.append({**sr, "side": "season", "stage": "harvest", "stage_label": "the season", "state": "stays"})
    if earlier:
        sig["earlier"] = earlier
    return full


GENERIC = {"report": "An outside source reports trouble with this crop here.", "dry": "The crop is getting less water than it needs at this stage.", "wet": "The ground is too wet for this crop at this stage.",
           "hot": "More hot days than usual, above this crop's limit.", "cold": "Cold below this crop's limit.",
           "flood": "Standing water can kill plants within days."}

PERENNIAL_SAY = {"report": GENERIC["report"], "plants": "The plants look unusually weak from space.", "dry": "Rain fell short of what the crop uses in the months that make its next harvest.", "wet": "More flood water than in the same weeks of the last five years stood near the crop.", "cold": "Frost beyond this crop's limit."}


PAST = {"dry": "The crop got too little rain during {}.", "wet": "The ground was too wet during {}."}


def driver_of(sig, fam, dirn, full):
    """The stress behind the level, with what the yield record and the literature say about it: the live reading first,
    else the earlier event that still counts."""
    live = "cold" if "cold" in fam else "hot" if "heat" in fam and (
        "rain" not in fam or fam["heat"] > fam["rain"]) else dirn   # the stronger reading names the cause
    past = next((e for e in sig.get("earlier") or [] if e["points"] and e["side"] in ("dry", "wet") and e["side"] == dirn), None)
    rp, rrule, _v = rain_rule("growing", sig["rain"], None, sig.get("sens")) if sig["rain"].get("basis") == "observed" else (0, None, None)
    if past and live in ("dry", "wet") and not (rp and _is_wet(rrule) == (dirn == "wet")):
        return {"side": past["side"], "stage_label": past["stage_label"], "tested": past["tested"], "say": past["say"] or PAST[past["side"]].format(past["stage_label"]), "when": "earlier"}
    heat = next((e for e in sig.get("earlier") or [] if e["points"] and e["side"] == live and "limit_c" in e), None)
    if heat and not (sig.get("hot_days" if live == "hot" else "cold_nights") or {}).get("points"):   # it hit at flowering and still counts
        say = heat.get("say")
        return {"side": live, "stage_label": heat["stage_label"], "tested": None, "when": "earlier",
                "say": say or ("Heat" if live == "hot" else "Cold") + f" during {heat['stage_label']} may already have cost part of the harvest."}
    w = (full or {}).get(live)
    if not w:
        return {"side": None, "stage_label": None, "tested": None, "when": "now",
                "say": "The fields stayed less green than usual this season, which often means a smaller crop." if sig.get("stress_stage") == "harvest"
                else "The plants are weaker than usual for this time of year."}
    rule = w["rule"] or {}
    return {"side": live, "stage_label": CS.STAGE_WORD[sig["stress_stage"]], "tested": w["tested"], "say": GENERIC.get(live) if rule.get("extreme_only") and live == "dry" and (_num(sig["rain"].get("spi_30d")) or 0) > -EXTREME_SPI else rule.get("say") or GENERIC.get(live), "source": rule.get("source"),
            "url": rule.get("url"), "when": "now"}


def day_text(iso):
    d = date.fromisoformat(iso[:10])
    return f"{d.day} {d:%b %Y}"


def as_of_text(sig):
    ds = [x.get("as_of") for x in (sig["vhi"], sig["rain"]) if x.get("as_of")]
    return max(ds) if ds else None


def ladder_record():
    """What followed each step in past harvests (build_ladder_record.py, hand-run after a change of the rule)."""
    return json.loads((DATA_DIR / "ref" / "ladder_record.json").read_text())


def main() -> int:
    today = datetime.now(timezone.utc).date()
    KEPT_FRESH.clear()
    ladder = ladder_record()
    ew, ewm, ewp = _load("early_warning.json")
    veg, vegm, vegp = _load("sat_vegetation.json")
    rain, rainm, rainp = _load("sat_rain.json")
    if vegp and rainp:
        keep_last_good(OUT, f"sat_vegetation.json {vegp} and sat_rain.json {rainp}: no observed crop signal")
    eo, eom, eop = _load("enso_outlook.json")
    pub, pubm, pubp = _load("enso_published_effects.json")
    enso, _em, _ep = _load("enso.json")
    edo, _edm, edop = _load("edo_drought.json")
    usdm, _um, usdmp = _load("us_drought.json")
    strengths, _sm, _sp = _load("enso_strengths.json")
    oni = oni_table(enso) if not _ep else {}      # a stale ENSO file moves no level
    shifts = json.loads((DATA_DIR / "ref" / "enso_shift.json").read_text())
    ens_state = None if (_ep or _sp) else enso_state(enso, strengths)   # a stale ENSO file gives no clause
    fpma, fpmam, fpp = _load("fpma_prices.json")
    cpi, _cm, cpip = _load("imf_food_cpi.json")   # only to test the FPMA deflator (market_tag)
    market_status = {"file": "fpma_prices.json", "generated_at": fpmam.get("generated_at"), "problem": fpp,
                     "kept_last_good": fpmam.get("kept_last_good"), "used": not fpp,
                     "kept_but_fresh": "fpma_prices.json" in KEPT_FRESH, "age_days": file_age_days(fpmam),
                     "cpi_check": "imf_food_cpi.json " + (cpip or "ok")}
    pink, pinkm, pkp = _load("worldbank_pink_sheet.json")
    problems = {n: p for n, p in (("early_warning.json", ewp), ("sat_vegetation.json", vegp), ("sat_rain.json", rainp),
                                  ("enso_outlook.json", eop), ("enso_published_effects.json", pubp),
                                  ("fpma_prices.json", fpp), ("worldbank_pink_sheet.json", pkp),
                                  ("enso.json", _ep), ("edo_drought.json", edop), ("us_drought.json", usdmp), ("enso_strengths.json", _sp)) if p}
    for n, p in problems.items():
        print(f"[WARN] crop_signals: {n} {p}; its signals are left out this run")
    veg = veg if not vegp else None
    rain = rain if not rainp else None
    eo = eo if not eop else None
    pub = pub if not pubp and isinstance(pub, list) else None
    fpma = fpma if not fpp else None
    pink = pink if not pkp else None
    flows = json.loads((DATA_DIR / "commodity_flows.json").read_text()).get("commodities", {})
    cals = json.loads((DATA_DIR / "crop_calendars.json").read_text())["data"]
    share_doc = json.loads((DATA_DIR / "ref" / "ew_area_share.json").read_text())
    shares = {**share_doc.get("rows", {}), **{r["id"]: r for r in CR.PLACED_ROWS if r["iso"] not in CR.EVEN_SHARE}}
    approx = {r["id"] for r in CR.PLACED_ROWS if r["iso"] in CR.EVEN_SHARE}
    try:
        with gzip.open(DATA_DIR / "ref" / "sat_vhp_history.json.gz", "rt", encoding="utf-8") as fh:
            vcache = json.load(fh).get("series", {})
    except (OSError, ValueError) as e:
        print(f"[WARN] crop_signals: VHI history cache unreadable ({e}); weeks_stressed is 0")
        problems["ref/sat_vhp_history.json.gz"] = "unreadable (weeks_stressed is 0)"
        vcache = {}
    # 2026-12-21: VHI series copied from another country count as no reading (the map sat_vegetation.json ships, else
    # the same check over the whole history cache); the largest country in each identical group keeps its series
    copies = SV.copies_for(veg, vcache)
    n_series = sum(1 for v in vcache.values() if isinstance(v, dict) and v.get("rows")) or len(copies) or 1
    if len(copies) / n_series > SV.COPY_FAIL_SHARE:
        keep_last_good(OUT, f"{len(copies)} of {n_series} NOAA series are copies of another country's series")
    if copies:
        print(f"[{'WARN' if len(copies) / n_series > SV.COPY_WARN_SHARE else 'INFO'}] crop_signals: {len(copies)} of "
              f"{n_series} NOAA series are copies of another country's series; read as no data")
    names = {}
    try:
        inf = json.loads((DATA_DIR / "inform_risk.json").read_text())
        names = {k: v.get("country") for k, v in (inf.get("data", inf)).items() if isinstance(v, dict)}
    except (OSError, ValueError, AttributeError) as e:
        print(f"[WARN] crop_signals: inform_risk.json unreadable ({type(e).__name__}); country names fall back to ISO codes")
    names.update({"USA": "United States", "RUS": "Russia", "VNM": "Viet Nam", "TZA": "Tanzania", "CIV": "Cote d'Ivoire"})

    ew_rows = {r["id"]: r for r in ((ew or {}).get("rows") or []) if isinstance(r, dict)} if not ewp else {}
    src = list(EW.EW_POINTS)   # every early-warning point, joined to its early_warning.json row by id
    if not ewp:
        gone = [pt[0] for pt in src if pt[0] not in ew_rows]
        if gone:
            print(f"[WARN] crop_signals: early_warning.json lacks {len(gone)} points ({gone[:5]}); they carry no ERA5/EC46 signals")
            problems["early_warning.json"] = f"rows missing: {gone[:10]}"
    EW_IDS = {pt[0] for pt in EW.EW_POINTS}
    seen = {s[0] for s in src}
    src += [t[:6] for t in CR.REGIONS if t[0] not in seen]

    us = CR.us_shares()
    panel, shist, usual, temps = CS.load()
    if temps is None:
        problems["ref/crop_temp_days.json"] = "unreadable (no daily heat or frost)"
    elif (today - date.fromisoformat(temps["_meta"]["newest"])).days > 10:
        problems["ref/crop_temp_days.json"] = f"newest day is {temps['_meta']['newest']} (no recent heat or frost)"
        print(f"[WARN] crop_signals: crop_temp_days.json stops at {temps['_meta']['newest']}; no recent heat or frost this run")
    floods, _fm, flp = _load("flood_hotspots.json")
    if flp:
        problems["flood_hotspots.json"] = flp
    flooded = {} if flp else {x["id"]: x for x in floods.get("crop_regions") or [] if not x.get("carried")}      # a carried step is not a new sighting
    chances, chp = load_chance()
    if chp:
        keep_last_good(OUT, f"ref/harvest_chance.json.gz {chp}: the levels rest on it")
    before = levels_before(DATA_DIR / "crop_signals.json")
    asap, _am, asapp = _load("asap.json")
    if asapp:
        problems["asap.json"] = f"{asapp}; no outside reports this run"
    crop_reports, _rm, repp = _load("crop_reports.json")
    if repp:
        problems["crop_reports.json"] = f"{repp}; no reported losses this run"
    reports = [] if repp else crop_reports["reports"]
    tree_ref = json.loads((DATA_DIR / "ref" / "enso_tree_test.json").read_text())
    last = CH.last_levels(DATA_DIR / "ref" / "crop_level_history.json", today, RULES_VERSION)
    humid = set(json.loads((DATA_DIR / "ref" / "irrigated_share.json").read_text())["humid"])
    anomalies = {}
    irrigated = json.loads((DATA_DIR / "ref" / "irrigated_share.json").read_text())["share"]
    regions, dropped = [], []
    eo_asof = str(eom.get("generated_at", ""))[:10] or None
    pub_asof = str(pubm.get("reviewed_at") or pubm.get("generated_at", ""))[:10] or None
    for rid, iso, crop, area, lat, lon in src:
        cal = calendar(cals, iso, crop, lat, lon, rid)
        if not cal:
            print(f"[WARN] crop_signals: {rid} ({iso} {crop}) dropped: no cited crop calendar")
            dropped.append({"id": rid, "reason": "no cited crop calendar"})
            continue
        base, cal = cal, in_field(cal, today)
        other = cal.get("name")   # set when a second season is read: yearly yields cannot judge it, nor can fits on them
        st, raw, season = stage(cal, today)
        harvest = next_harvest(cal, today, season)
        ewr = ew_rows.get(rid)
        ewprob = ewp if rid in {p[0] for p in EW.EW_POINTS} else None
        sig = {"vhi": sig_vhi(rid, iso, veg, vcache, today, copies), "rain": sig_rain(rid, rain, today),
               "soil": sig_from_ew(ewr, "soil", "root-zone soil (ERA5)", "ERA5 reanalysis via Open-Meteo", ewprob),
               "heat": sig_from_ew(ewr, "obs_heat", "season heat days (ERA5)", "ERA5 reanalysis via Open-Meteo", ewprob),
               "forecast": sig_forecast(ewr), "enso": None if other else sig_enso(iso, crop, eo, pub, eo_asof, pub_asof, harvest),
               "price": sig_price(iso, crop, fpma)}   # context only: data.market carries the price tag
        cap_weeks(sig["vhi"], season)
        if iso in EDO_ISO:
            sig["edo"] = sig_edo(rid, edo, today, edop)
        state = CR.US_AREA[rid][1] if rid in CR.US_AREA else None
        if state:
            sig["usdm"] = sig_usdm(state, usdm, today, usdmp)
        if (irrigated.get(rid) or 0) >= IRRIGATED:
            sig["irrigated_pct"] = round(100 * irrigated[rid])
        sig["rain"]["drought_agrees"] = "irrigated_pct" not in sig and bool(drought_index(sig).get("fired"))
        full = crop_stress(sig, crop, cal, lat, lon, today, season, (panel, shist, usual, temps), ((rain or {}).get("regions") or {}).get(rid) or {},
                    vcache.get(own_series(veg, rid, copies)) or {}, None if flp else {"fired": rid in flooded, "px": (flooded.get(rid) or {}).get("flood_px"), "unusual": (flooded.get(rid) or {}).get("usual_max_pct") is not None, "step": ((flooded.get(rid) or {}).get("ladder") or {}).get("level"),
                                                                                "as_of": (flooded.get(rid) or {}).get("last_wet")})   # the last wet picture, not the run: water of one day stays in the 15-day share
        sst = "dormant" if raw == "dormant" else st   # scored by the winter rule; the public stage stays "off season"
        fam, modelled = score(sst, sig, crop)
        if chances:
            key = chance_series(veg, rid, iso, copies, vcache)
            if key and key not in anomalies:
                anomalies[key] = HC.anomalies(vcache[key]["rows"])
            nino_at = lambda y, m, r=(iso, crop, lat): (NINO.live(shifts, *r, NINO.known(oni, y, m)) or {}).get("shift", 0)   # noqa: E731
            sensitive = {m for m in range(1, 13) if CS.stage_of(cal, m, EW._months_between) in ("middle", "filling")}
            ch = ({"tested": False, "why": "season_disputed"} if cal.get("disputed") else
                  {"tested": False, "why": "no_record"} if other else
                  {"tested": False, "why": "no_reading"} if sig["vhi"].get("basis") != "observed" and not cal["perennial"] else
                  HC.chance(chances, anomalies.get(key) or {}, cal, sensitive, today, iso, crop, rid, nino_at))
        closed = None
        if base.get("others") and st in ("harvest", "off season") and raw != "dormant":
            old = cal if st == "harvest" else {"perennial": False, **last_harvest(base, today)}
            grown = {m for m in range(1, 13) if CS.stage_of(old, m, EW._months_between) in ("middle", "filling")}
            closed = {"cal": old, "sensitive": grown, "ch": {"tested": False, "why": "season_disputed" if old.get("disputed") else "no_record"} if old.get("name") or old.get("disputed") else
                      HC.chance(chances, anomalies.get(key) or {}, old, grown, today, iso, crop, rid, nino_at)}
        tested = bool(ch and ch["tested"])
        rule = level_of(sst, sig, fam, False)      # what the older readings rule says: kept for the reason text and for year-round crops
        rec = ((rain or {}).get("regions") or {}).get(rid) or {}
        rows = (vcache.get(key) or {}).get("rows") if sig["vhi"].get("basis") == "observed" else None
        nino = NINO.live(shifts, iso, crop, lat, NINO.known(oni, today.year, today.month)) if not cal["perennial"] else None
        lad = LL.assess({"nino": nino, "tree_nino": NINO.tree(tree_ref, iso, crop, NINO.known(oni, today.year, today.month), oni.get((today.year - 1, 12))) if cal["perennial"] else None, "nino_at": nino_at, "rid": rid, "iso": iso, "crop": crop, "cal": cal, "today": today, "stage": st, "raw": raw, "ch": ch, "ref": chances, "sensitive": sensitive,
                         "z": anomalies.get(key) or {}, "sig": sig, "fam": fam, "rule": rule, "rows": rows, "rain_rec": rec if sig["rain"].get("basis") == "observed" else {},
                         "temps": temps, "lat": lat, "lon": lon, "cell": (int((lat + 90) * 2), int(((lon + 360) % 360) * 2)), "mb": EW._months_between,
                         "humid": rid in humid, "proven_country": iso not in chances["no_skill_countries"], "season_start": season and season["start"], "last": last.get(rid), "closed": closed,
                         "veg_day": date.fromisoformat(sig["vhi"]["as_of"][:10]) if rows else None})
        if sig["rain"].get("deluge") and lad["level"] == "none" and st in ("planting", "growing", "harvest"):      # 2026-12-27: one odd reading, so an Early sign and never more
            lad.update(level="watch", step=1, hazard="wet", one_signal=True, step_reason=f"{sig['rain']['mm_30d']:.0f} {DELUGE_SAID} {sig['rain']['normal_mm_30d']:.0f} mm is normal. Fields that are dry at this time of year can flood. The plants do not look weak yet.")
        old = before.get(rid)
        lad = LL.settle(lad, {**old, **(old.get("own_level") or {})} if old else None, today)      # what an outside source added is not held: it is asked again each run
        lad = OW.lift(lad, {"iso": iso, "crop": CROP_KEY.get(crop, crop), "area": plain_area(area), "stage": st, "perennial": cal["perennial"], "disputed": bool(cal.get("disputed")),
                            "running": st == "harvest" and (today.month - cal["harvest"][0]) % 12 < LL.HARVEST_MONTHS}, None if asapp else asap, reports, today)
        lvl = lad["level"]
        dirn = direction(sst, sig, fam, crop)
        used, used_dir = used_by(lad, sig, fam, dirn)
        if tested:
            y, m = map(int, ch["read_to"].split("-"))   # the reading stops at harvest start: its own month, not today's week
            ch["as_of"] = min(sig["vhi"]["as_of"][:10], (date(y + m // 12, m % 12 + 1, 1) - timedelta(days=1)).isoformat())
        if cal.get("disputed") and rule not in ("none", "watch", "no_data"):
            sig["season_disputed"] = True
        shr = shares.get(rid) or {}   # share of the admin-1 unit that holds the point (locate_crop_regions.py)
        sh = shr.get("share")
        sh_basis, sh_src = shr.get("share_basis") or share_doc["basis"], shr.get("share_source") or shr.get("share_url") or share_doc["source"]
        if rid in us:   # US rows: NASS state share
            sh, sh_basis, sh_src = us[rid]["share"], us[rid]["basis"], us[rid]["source"]
        if other or rid in WRONG_SHARE:
            sh, sh_src = None, WRONG_SHARE.get(rid) or "the area on file is for all seasons of the year together, and this is one of them"
        regions.append({
            "id": rid, "iso": iso, "country": names.get(iso) or iso, "crop": CROP_KEY.get(crop, crop),
            "crop_label": LABEL.get(crop, crop), "area": plain_area(area), "area_source": area, "place": place(plain_area(area), crop),
            "lat": lat, "lon": lon, "admin1": state,
            "share_of_national": round(sh * 100, 1) if _num(sh) is not None else None,
            "share_basis": sh_basis if _num(sh) is not None else None,
            "share_source": sh_src if _num(sh) is not None else "the crop map has no area per region for this country" if rid in approx else "no cited share for this region",
            "approximate_place": rid in approx,
            "stage": st, "stage_raw": raw, "dormant": raw == "dormant", "dormant_basis": cal.get("dormant_basis"), "perennial": cal["perennial"], "harvest_months": cal.get("harvest") or [],
            "next_harvest": harvest, "harvest_from": harvest_start(cal, today, season)[0], "harvest_in_months": harvest_start(cal, today, season)[1],
            "season_name": other, "calendar_source": cal.get("source"), "level": lvl, "step": lad["step"], "result": lad["result"], "route": lad["route"], "tested": lad["tested"], "confirmed": lad["confirmed"],
            "basis": "chance tested here" if lad["tested"] else "chance not tested here", "step_reason": lad["step_reason"], "months_of_effect": lad["months_of_effect"], "phase": lad["phase"], "reading_to": lad["as_of"], "held_from": lad["held_from"],
            "level_year": lad["year"], "level_met": lad["met"], "nino": nino and {k: nino[k] for k in ("state", "name", "oni", "record")}, "level_by_nino": lad["nino"], "own_level": lad.get("own"), "witness": lad.get("witness"), "hazard": lad["hazard"], "rule_level": rule, "chance": ch,
            # 2026-12-16: the public stage at mid-month for Jan..Dec of this year, by the same rule as "stage" (one
            # letter each: p planting, g growing, f grain fill, h harvest, o off season), for the season strip.
            "outlook": {"enso": None if other else sig_outlook(iso, crop, eo, pub, eo_asof, pub_asof, harvest), "enso_state": ens_state},
            "season_strip": "".join(STRIP.get(stage(in_field(base, date(today.year, m, 15)), date(today.year, m, 15))[0], "o") for m in range(1, 13)),
            "score": {"observed": strength(fam), "families": used, "modelled_agrees": modelled, "lifted": False, "direction": used_dir,
                      "one_signal": lad["one_signal"] if lad["one_signal"] is not None else bool(lad["step"]) and len(kinds(fam)) == 1},
            "driver": {"side": "wet", "stage_label": st, "tested": None, "when": "now", "say": "Far more rain fell than this dry season brings."} if lad["step"] == 1 and DELUGE_SAID in (lad["step_reason"] or "") else ({"side": lad["hazard"], "stage_label": "earlier months", "tested": None, "when": "earlier", "say": PERENNIAL_SAY[lad["hazard"]]} if lad["step"] else None) if lad["phase"] and lad["nino"] != "alone"
            else used_driver(lad, driver_of(sig, fam, dirn, full) if fam else None, CS.STAGE_WORD.get(sig.get("stress_stage")) or st),
            "vhi_series": chance_series(veg, rid, iso, copies, vcache) if sig["vhi"].get("basis") == "observed" else None,
            "signals": sig, "reason": ladder_reason(lad, "" if lad["phase"] else reason(crop, sst, sig, fam, rule, harvest, False, raw == "dormant", lad["route"] != "C" and raw != "dormant"), st == "off season"), "as_of": as_of_text(sig),
            # 2026-12-21 review: with early_warning.json stale or missing, membership is unknown (null), not False,
            # and the reason is stated; an early-warning point that is not a row this run says so too
            "early_warning_row": None if ewprob else rid in ew_rows,
            "early_warning_problem": (f"early_warning.json {ewprob} this run" if ewprob
                                      else "no row in early_warning.json this run" if rid in EW_IDS and rid not in ew_rows else None),
            # 2026-12-16: the region view of this crop in this region (an id, not a place name the page cannot resolve)
            "report_href": "?tab=map&region=" + quote(rid),
            "next_crop": (base.get("plant") or [], rec.get("d90")),
        })
    if not regions:
        keep_last_good(OUT, "no region resolved")
    series_rows = {}
    for r in regions:
        series_rows.setdefault((r["vhi_series"], r["crop"]), []).append(r["id"])
    for r in regions:   # rows of one crop on one plant-health series are one signal, not several that agree
        r["event"] = f"{r['vhi_series'] or r['id']}|{r['hazard']}|{r['level_year'] or today.year}" if r["step"] else None   # one drought seen in five rows is one event
        ahead = CN.next_crop(r, *r.pop("next_crop"), today)
        r["noted"] = CN.noted(r) + ([ahead] if ahead else [])
        r["vhi_shared_with"] = [i for i in series_rows[(r["vhi_series"], r["crop"])] if i != r["id"]] if r["vhi_series"] else []

    history = DATA_DIR / "ref" / "crop_level_history.json"
    changes, history_text = CH.compare(history, today, regions, RULES_VERSION, set(problems) - PRICE_INPUTS)
    psd, _pm, psdp = _load("usda_psd.json")
    if psdp:
        problems["usda_psd.json"] = psdp
    country_crops = rollup(regions, flows, {} if psdp else psd)
    exposed, exposed_unknown = add_effects(country_crops, regions, vcache, cals, today, names, problems)
    disruption = add_disruption(today, problems, regions, country_crops)
    crops = crop_summary(regions, country_crops, pink, pinkm)
    as_of = {"vhi": (veg or {}).get("data_date"), "rain": (rain or {}).get("as_of"),
             "soil": str(ewm.get("generated_at", ""))[:10] or None if not ewp else None,
             "prices": max((v.get("latest_month") or "" for v in (fpma or {}).values() if isinstance(v, dict)), default=None),
             "enso": eo_asof if eo else None}
    counts = {k: sum(r["level"] == k for r in regions) for k in LEVELS}
    write_json(OUT, _plain({"as_of_date": today.isoformat(), "regions": regions, "country_crops": country_crops, "crops": crops,
                            "counts": counts, "outside": {} if asapp else CN.outside(asap, regions, today), "events": events(regions), "ladder_record": {k: v for k, v in ladder.items() if k != "page"}, "rules": RULES, "rules_version": RULES_VERSION, "meaning": MEANING, "exposed": exposed, "exposed_unknown": exposed_unknown, "disruption": disruption, "track_record": None, "chance_record": chance_record(chances, ladder["page"]), "changes": changes,
                            "stress": {CROP_KEY.get(c, c): CS.table(c, panel, shist, c in CR.YEAR_ROUND) for c in sorted(panel)}, "dropped": dropped, "market": market_tag(fpma, cpi if not cpip else None, today),
                            "market_status": market_status,
                            "unmonitored": unmonitored(cals, regions)}),
               source="FoodShield rules over sat_vegetation.json (NOAA STAR VHI), sat_rain.json (CHIRPS), early_warning.json (ERA5, EC46), enso_outlook.json, enso_published_effects.json, fpma_prices.json, Pink Sheet, commodity_flows.json; calendars data/crop_calendars.json",
               notes="Observed, modelled and published inputs are labelled per signal with an as-of date. A level never rises on a forecast, a modelled or a published figure. An El Niño counts where past harvests prove it (data.rules).",
               status="partial" if problems else "ok",
               meta={"sources": ["NOAA STAR Vegetation Health", "CHIRPS v3", "ERA5 via Open-Meteo", "ECMWF EC46 via Open-Meteo",
                                 "FoodShield El Niño model", "Published El Niño effects (data/enso_published_effects.json)",
                                 "FAO GIEWS FPMA", "World Bank Pink Sheet", "USDA PSD / commodity_flows.json",
                                 "USDA FAS IPAD crop calendars (Wayback)", "CROPGRIDS v1.08", "National statistics offices (crop area by province)",
                                 "Copernicus European Drought Observatory (CDI)", "US Drought Monitor", "NASA POWER (winter temperatures)"],
                     "as_of": as_of, "input_problems": problems, "dropped": len(dropped),
                     "inputs_kept_last_good_but_fresh": sorted(set(KEPT_FRESH)),
                     "copied_vhi_series": sorted(copies)}, compact=True)
    CH.save(history, history_text)
    print(f"[OK] crop_signals: {len(regions)} regions, {len(country_crops)} countries, levels {counts}; dropped {len(dropped)}"
          + (f"; kept-but-fresh inputs used: {sorted(set(KEPT_FRESH))}" if KEPT_FRESH else ""))
    # the one public level: early_warning.json rows take this run's level (their own rules stay as ew_level_raw)
    try:
        import build_early_warning as EWB
        res = EWB.sync_levels_from_crop_signals()
        if res["ok"]:
            print(f"[OK] crop_signals: {res['rows_matched']} early_warning.json rows now carry the crop-signal level")
        else:
            print(f"[WARN] crop_signals: early_warning.json levels not synced ({res['problem']}); its rows keep their own levels")
    except Exception as e:  # noqa: BLE001 - the crop-signal file is written; a failed sync must not undo it
        print(f"[WARN] crop_signals: early_warning.json level sync failed ({type(e).__name__}: {str(e)[:160]})")
    return 0


_DASH = str.maketrans({c: "-" for c in "\u2012\u2013\u2014\u2015\u2212"})


def _plain(x):
    """Plain hyphens only: upstream texts (published effects, harvest labels) carry en dashes and minus signs."""
    if isinstance(x, str):
        return x.translate(_DASH)
    if isinstance(x, list):
        return [_plain(v) for v in x]
    if isinstance(x, dict):
        return {k: _plain(v) for k, v in x.items()}
    return x


def unmonitored(cals, regions):
    """Calendar pairs with no region, each with its reason (the page shows the reason, not a bare "not monitored")."""
    have = {(r["iso"], "corn" if r["crop"] == "maize" else r["crop"]) for r in regions}
    why = {(u["iso"], u["crop"]): u["reason"] for u in CR.UNPLACED}
    out = []
    for iso, crops in sorted(cals.items()):
        for crop in sorted(crops):
            if (iso, crop) not in have:
                out.append({"iso": iso, "crop": CROP_KEY.get(crop, crop),
                            "reason": why.get((iso, crop), "no region placed yet (run scripts/locate_crop_regions.py)")})
    try:
        tg = json.loads((DATA_DIR / "ref" / "crop_region_targets.json").read_text())["pairs"]
    except (OSError, ValueError, KeyError) as e:
        print(f"[WARN] crop_signals: crop_region_targets.json unreadable ({type(e).__name__}); target pairs not listed")
        tg = []
    listed = {(u["iso"], u["crop"]) for u in out}
    for t in tg:
        key = (t["iso"], CROP_KEY.get(t["crop"], t["crop"]))
        if (t["iso"], t["crop"]) not in have and key not in listed:
            out.append({"iso": t["iso"], "crop": key[1], "why_wanted": t.get("why"),
                        "reason": why.get((t["iso"], t["crop"]), "no cited crop calendar found yet (USDA IPAD charts and the "
                                                                    "FAO Crop Calendar database checked)")})
    return out


def used_by(lad, sig, fam, dirn):
    """(families, direction): the readings that carry the step, so the page marks those and not what the older rule fired on."""
    if not lad["step"] or lad["phase"] is None and not lad["step_reason"]:      # no step, or winter rest, which reads the older signals
        return sorted(fam), dirn
    if lad["phase"]:                                                            # months of rain against the need of the crop, no reading of today
        return [], lad["hazard"]
    t = lad["step_reason"]
    got = {k for k, words in (("veg", r"weaker than in|chance"), ("rain", "less rain|dry spell|too much water"), ("heat", "heat limit"), ("cold", "cold limit")) if re.search(words, t)}
    return sorted(got), {"hot": "dry", "plants": None}.get(lad["hazard"], lad["hazard"])


def used_driver(lad, old, stage_word):
    """The older driver where it names the same hazard (or only the plants are weak); else a plain one for the hazard of the step."""
    side = lad["hazard"]
    if lad["nino"] == "alone":
        return {"side": side, "stage_label": "later months", "tested": None, "say": "An El Niño often brings this place too little rain in the months ahead.", "source": None, "url": None, "when": "now"}
    if not lad["step"] or side in (None, "plants") or old and old["side"] == side:
        return old
    return {"side": side, "stage_label": stage_word, "tested": None, "say": GENERIC[side], "source": None, "url": None, "when": "now"}


def ladder_reason(lad, text, off=False):
    """The reason of the step first, then what the readings say."""
    if lad["level"] == "season_result":
        text = re.sub(r"^(No stress signal|Off season).*?[;.](?=\s|$)\s*", "", text)      # a decimal point does not end the sentence
        if off:                                        # the harvest named at the end is the next one, not the one this result is about
            text = re.sub(r"[^;.]* harvest ([A-Z][a-z]{2}[^;.]*\.)$", r" the next harvest is \1", text).strip()
        return f"Season result, estimated: {CL.WORD[lad['result']]} when the harvest began. " + text[:1].upper() + text[1:]
    if lad["held_from"]:
        return f"No new reading; the level of {day_text(lad['held_from'])} stands for up to 21 days. " + text
    if lad["nino"]:                                    # counted in the step: the published figure beside it would say it is not
        text = re.sub(r"\s*El Niño (published|modelled) effect[^;]*;", "", text).strip()
    if lad["step"]:
        text = re.sub(r"^No stress signal.*?[;.](?=\s|$)\s*", "", text)
        text = text[:1].upper() + text[1:]
    return " ".join(x for x in (lad["step_reason"], text) if x)


def events(regions):
    """[{id, level, step, hazard, regions}]: rows on one satellite series with the same hazard and season are one event."""
    out = {}
    for r in regions:
        if r["event"]:
            e = out.setdefault(r["event"], {"id": r["event"], "step": 0, "hazard": r["hazard"], "regions": []})
            e["regions"].append(r["id"])
            if r["step"] > e["step"]:
                e["step"], e["level"] = r["step"], r["level"]
    return sorted(out.values(), key=lambda e: (-e["step"], e["id"]))


MEANING = CL.MEANING


def harvest_start(cal, today, season):
    """(first day of the next harvest or None, months until then; 0 = harvest is on)."""
    if cal["perennial"] or not season:
        return None, None
    for st in season["stages"]:
        if st["stage"] == "harvest" and st["to"] >= today:
            return st["from"].isoformat(), max(0, (st["from"].year - today.year) * 12 + st["from"].month - today.month)
    return None, None


def add_disruption(today, problems, regions, country_crops):
    """{iso: [conflict, strike, export curb, port trouble]}: shown beside the level, never added to it (_crop_disruption.py)."""
    got = {}
    for name, key in (("hapi_conflict.json", None), ("commodity_news.json", "stories"), ("trade_restrictions.json", None),
                      ("trade_policy_reports.json", None), ("storm_regions.json", None)):
        d, _m, p = _load(name)
        if p:
            problems[name] = p
            print(f"[WARN] crop_signals: {name} {p}; its disruptions are left out this run")
        got[name] = None if p else (d or {}).get(key) if key else d
    c, s, r, reports, storms = got.values()
    if c and not any(isinstance(v, dict) and "crop_trigger" in v for v in c.values()):
        problems["hapi_conflict.json"] = "written by an older collector without crop_trigger; no conflict shows this run"
    shares = {(iso, x["crop"]): (x.get("trade") or {}).get("exports_share") for iso, xs in country_crops.items() for x in xs}
    return CD.build(today, c, s, r, regions, reports, storms, shares)


def add_effects(cc, regions, vcache, cals, today, names, problems):
    """effect on every country x crop: what past weak seasons cost, volume, buyers, routes, timing (_crop_effect.effect)."""
    refs = json.loads((DATA_DIR / "ref" / "crop_effects.json").read_text())["rows"]
    briefs, _m, bp = _load("market_briefs.json")
    watch, _m2, wp = _load("portwatch.json")
    for n, p in (("market_briefs.json", bp), ("portwatch.json", wp)):
        if p:
            problems[n] = p
    flows = json.loads((DATA_DIR / "chokepoint_flows.json").read_text()).get("chokepoints") or {}
    trade_now = load_trade(problems)
    by_id, mcache = {r["id"]: r for r in regions}, {}

    for iso, rows in cc.items():
        for x in rows:
            raw = "corn" if x["crop"] == "maize" else x["crop"]
            rs = [by_id[i] for i in x["regions"]]
            flagged = [r for r in rs if RANK[r["level"]] >= RANK["watch"]]
            ref, top = refs.get(f"{iso}|{raw}") or {}, by_id[x["driver"]]
            cal = calendar(cals, iso, raw, top["lat"], top["lon"], top["id"])
            b = None if bp else ((briefs.get("crops") or {}).get(BRIEF.get(raw, raw)) or {}).get("price")
            price = b and {k: b.get(k) for k in ("series", "unit", "month", "value", "change_12m_pct", "percentile_10y")}
            prod = (CE.TRADE.get(raw) or [None])[0]
            sells, buys = (trade_now.exports(iso, prod), trade_now.imports(iso, prod)) if prod else (None, None)
            x["effect"] = CE.effect(raw, ref, CE.season_now(ref, cal, vcache, today, mcache) if ref.get("series") else None,
                                    sum(r["share_of_national"] or 0 for r in flagged) or None, sells, buys,
                                    top["driver"] if flagged else None, price,
                                    [] if wp else CE.routes(iso, raw, {t["iso"] for t in (sells or {}).get("top") or []}, flows, watch), names,
                                    {"harvest": x["next_harvest"], "from": top["harvest_from"], "months": top["harvest_in_months"], "stage": top["stage"]},
                                    sum(r["share_of_national"] or 0 for r in rs if RANK[r["level"]] >= RANK["monitor"]))
            x["cause"] = (top["driver"] or {}).get("say") if flagged else None
            wp_ = _num((x["effect"].get("exports") or {}).get("world_pct"))
            for r in flagged:   # orders the flagged regions of one level: the part of world exports that stands there, by area
                r["exports_pct"] = None if wp_ and r["share_of_national"] is None else round(wp_ * r["share_of_national"] / 100, 2) if wp_ and raw not in PULSES else 0   # None = no published share
    ipc, _im, ipp = _load("ipc.json")
    if ipp:
        problems["ipc.json"] = ipp
        print(f"[WARN] crop_signals: ipc.json {ipp}; no hunger counts beside the exposure table this run")
    return CE.exposed(cc, {iso: trade_now.basket(iso, CE.FOOD) for iso in trade_now.tm}, None if ipp else ipc)


def load_trade(problems):
    """Every trade source of the page in one reader (_trade_sources.Trade). A missing Comtrade or USDA file is reported and
    leaves the FAOSTAT figures standing."""
    got = {}
    for n in ("trade_matrix.json", "usda_psd.json", "usda_psd_more.json", "comtrade_imports.json", "comtrade_exports.json"):
        d, _m, p = _load(n)
        if p:
            problems[n] = p
        got[n] = d if isinstance(d, dict) else {}
    try:
        world = json.loads((DATA_DIR / "ref" / "market_psd_world.json").read_text())["crops"]
    except (OSError, ValueError, KeyError) as e:
        problems["ref/market_psd_world.json"] = f"unreadable ({type(e).__name__}); world shares fall back to the FAOSTAT totals"
        print(f"[WARN] crop_signals: ref/market_psd_world.json unreadable ({e})")
        world = {}
    return TS.Trade(TS.load_matrix_countries(DATA_DIR / "tm"), {"imp": got["comtrade_imports.json"], "exp": got["comtrade_exports.json"]},
                    {"main": got["usda_psd.json"], "more": got["usda_psd_more.json"]}, got["trade_matrix.json"], world)


def levels_before(path):
    """{region id: its row in the file of the last run}, only when that file used the same rules."""
    try:
        old = json.loads(path.read_text())["data"]
        return {r["id"]: r for r in old["regions"]} if old.get("rules_version") == RULES_VERSION else {}
    except (OSError, ValueError, KeyError, TypeError) as e:
        print(f"[WARN] last crop levels unreadable ({type(e).__name__}): no level is held for its 14 days this run")
        return {}


def rollup(regions, flows, psd=None):
    out = {}
    groups = {}
    for r in regions:
        groups.setdefault((r["iso"], r["crop"]), []).append(r)
    for (iso, crop), rs in sorted(groups.items()):
        best, best_r = "no_data", None
        for r in rs:
            lv = r["level"]      # one crop, one level on every page: the worst region sets it, and its place and share stand beside it
            if best_r is None or RANK[lv] > RANK[best] or (RANK[lv] == RANK[best] and (r["share_of_national"] or 0) > (best_r["share_of_national"] or 0)):
                best, best_r = lv, r
        known = [r["share_of_national"] for r in rs if r["share_of_national"] is not None]
        flagged = sum(RANK[r["level"]] >= RANK["watch"] for r in rs)
        rsn = best_r["reason"]
        if len(rs) > 1:
            sh = best_r["share_of_national"]
            rsn = f"{best_r['area']}{f' ({sh}% of crop area)' if sh is not None else ''}: {rsn}"
            if flagged > 1:
                rsn += f" {flagged} of {len(rs)} regions flagged."
        raw = "corn" if crop == "maize" else crop
        hk = f"{iso}-{raw}"
        out.setdefault(iso, []).append({
            "crop": crop, "crop_label": best_r["crop_label"], "level": best, "step": CL.STEP.get(best), "result": best_r["result"] if best == "season_result" else None, "regions": [r["id"] for r in rs],
            "share_covered": round(min(sum(known), 100), 1) if known else None,
            "share_unknown_regions": len(rs) - len(known), "reason": rsn,
            "harvest_months": best_r["harvest_months"], "next_harvest": best_r["next_harvest"],
            "as_of": best_r["as_of"],
            "regions_with_data": sum(r["level"] != "no_data" for r in rs), "driver": best_r["id"],
            "basis_mix": sorted({s.get("basis") for r in rs for s in r["signals"].values() if isinstance(s, dict) and s.get("basis") not in (None, "no_data")}),
            "trade": trade(iso, raw, flows, psd),
            "links": {"country": f"?tab=country&country={iso}", "ew": f"?tab=earlywarning#ew-{best_r['id']}",
                      "satellite": best_r["report_href"], "elnino": f"?tab=elnino&sub=ensoharvest&h={hk}",
                      "elnino_has_pair": bool(best_r["signals"].get("enso")),
                      "commodity": f"?tab=commodities&commodity={FLOW_KEY.get(raw, raw)}"},
        })
    for iso in out:
        out[iso].sort(key=lambda x: -RANK[x["level"]])
    return out


def psd_trade(iso, crop, psd):
    """The newest USDA season for a country the flow table does not list, or None. PSD keeps the EU as one total."""
    b = ((psd or {}).get(iso) or {}).get(crop) or {}
    tot = sum(_num((v.get(crop) or {}).get("exports_kt")) or 0 for v in (psd or {}).values() if (v.get(crop) or {}).get("quality_flag") != "stale")
    exp, imp, cons = (_num(b.get(k)) for k in ("exports_kt", "imports_kt", "consumption_kt"))
    if b.get("quality_flag") == "stale" or exp is None or imp is None or not tot:
        return None
    y = b["year"]
    return {"exports_share": round(100 * exp / tot, 1), "imports_dependency": round(100 * imp / cons, 1) if cons else None,
            "exports_kt": exp, "imports_kt": imp, "year": f"{y}/{(y + 1) % 100:02d}", "unit": "kt", "source": "usdaPSD", "basis": "published",
            "group": None, "note": "USDA PSD, newest season; exports_share = share of exports summed over all PSD countries; imports_dependency = imports / consumption"}


def trade(iso, crop, flows, psd=None):
    c = flows.get(FLOW_KEY.get(crop, crop)) or {}
    bal = c.get("balances") or {}
    b = bal.get(iso)
    if not isinstance(b, dict):
        return psd_trade(iso, crop, psd)
    tot = sum((_num(x.get("exp")) or 0) for k, x in bal.items() if isinstance(x, dict) and len(k) == 3)
    exp, imp, cons = _num(b.get("exp")), _num(b.get("imp")), _num(b.get("cons"))
    return {"exports_share": round(100 * exp / tot, 1) if exp is not None and tot else None,
            "imports_dependency": round(100 * imp / cons, 1) if imp is not None and cons else None,
            "exports_kt": exp, "imports_kt": imp, "year": b.get("year"), "unit": c.get("unit", "kt"),
            "source": b.get("src"), "basis": "published",
            "group": FLOW_GROUP.get(FLOW_KEY[crop]) if crop in FLOW_KEY else None,
            "note": "exports_share = share of exports summed over the countries in commodity_flows.json; imports_dependency = imports / consumption"}


def crop_summary(regions, cc, pink, pinkm):
    out = {}
    for r in regions:
        c = out.setdefault(r["crop"], {"crop_label": r["crop_label"], "level_counts": {k: 0 for k in LEVELS}, "region_count": 0})
        c["level_counts"][r["level"]] += 1
        c["region_count"] += 1
    for crop, c in out.items():
        rows = [(iso, x) for iso, xs in cc.items() for x in xs if x["crop"] == crop]
        rows.sort(key=lambda t: (-RANK[t[1]["level"]], -(t[1]["share_covered"] or 0)))
        c["top"] = [{"iso": iso, "level": x["level"], "reason": x["reason"]} for iso, x in rows[:5]]
        raw = "corn" if crop == "maize" else crop
        s = ((pink or {}).get("series") or {}).get(PINK.get(raw, ""))
        c["price"] = None
        h = [x for x in (s or {}).get("history") or [] if _num(x.get("value"))]
        today = date.today()
        if h and (today.year * 12 + today.month) - (int(h[-1]["month"][:4]) * 12 + int(h[-1]["month"][5:7])) > 3:
            c["price"] = {"world_bank": None, "note": f"series stopped {h[-1]['month']}"}
        elif len(h) >= 4:
            c["price"] = {"world_bank": {"series": s.get("label"), "change_pct": round(100 * (h[-1]["value"] / h[-4]["value"] - 1), 1),
                                         "since": h[-4]["month"], "as_of": h[-1]["month"], "basis": "observed"}}
    return out


if __name__ == "__main__":
    raise SystemExit(main())
