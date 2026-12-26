"""_sat_interpret.py -- the published rule table that turns the three satellite readings into classes, trends and one
plain sentence per row. Used by refresh_sat_vegetation.py, refresh_sat_rain.py and refresh_sat_fires.py (which write the
classes into their JSON) and by build_early_warning.py (which reads them). The page shows what the JSON says; it never
classifies.

Rule table (RULES below ships in every satellite file as "classes"):
  VHI (NOAA STAR Vegetation Health Index, 0-100). NOAA STAR's own drought classes, as its VH browse page names them:
      exceptional drought VH 0-5, extreme 6-15, severe 16-25, moderate 26-35 (https://www.star.nesdis.noaa.gov/smcd/emb/
      vci/VH/vh_browse.php); NOAA: "VHI < 40 indicates vegetation stress", "> 60 favorable" (vh_browseByCountry_province.php).
      Read on the published value: < 6 exceptional, < 16 extreme, < 26 severe, < 36 moderate, < 40 stressed, > 60
      favorable, else normal.
      Trend over 4 weeks: VHI now minus VHI 4 weeks earlier; +5 or more improving, -5 or less worsening, else steady
      (FoodShield rule; 5 VHI points is half of one NOAA class).
  SPI (CHIRPS 30-day, six pentads, gamma fit 1991-2020). WMO SPI User Guide (WMO-No. 1090, 2012), table 2:
      <= -2.0 extremely dry, -1.5 to -1.99 severely dry, -1.0 to -1.49 moderately dry, -0.99 to 0.99 near normal,
      1.0 to 1.49 moderately wet, 1.5 to 1.99 very wet, >= 2.0 extremely wet.
      Trend: SPI now minus SPI three pentads (about 15 days) earlier; +0.5 or more wetter, -0.5 or less drier, else steady
      (FoodShield rule).
      Season to date: per cent of the 1991-2020 mean for the same pentads (no class: CHIRPS has no fit for every season
      length).
  Fires (NASA FIRMS VIIRS, nominal and high confidence, box of +/-1 degree). No agency classes exist for counts in a box;
      FoodShield rule, applied only when the baseline days are stored:
      vs the same 7 days 52 weeks earlier: "much higher" at 2x or more and at least 25 more detections, "higher" at 1.25x
      or more and at least 10 more, "lower" at 0.8x or less and at least 10 fewer, else "similar". Under 10 detections in
      both weeks: "few fires". No baseline: "no baseline yet".
      Trend vs the 7 days before: the same cut-offs, as rising / falling / steady.
"""
from __future__ import annotations

import json
from datetime import date
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "data"

NOAA_VH_BROWSE = "https://www.star.nesdis.noaa.gov/smcd/emb/vci/VH/vh_browse.php"
NOAA_VH_PROVINCE = "https://www.star.nesdis.noaa.gov/smcd/emb/vci/VH/vh_browseByCountry_province.php"
WMO_SPI = "https://library.wmo.int/idurl/4/39629"   # WMO-No. 1090, Standardized Precipitation Index User Guide (2012)

# colours: the US Drought Monitor ramp NOAA uses for drought classes (D0 yellow .. D4 dark red); wet side in blues
VHI_CLASSES = [  # (class, upper bound exclusive, label, colour)
    ("exceptional", 6, "exceptional drought", "#730000"),
    ("extreme", 16, "extreme drought", "#e60000"),
    ("severe", 26, "severe drought", "#ffaa00"),
    ("moderate", 36, "moderate drought", "#fcd37f"),
    ("stressed", 40, "stressed", "#ffff00"),
    ("normal", 60.0001, "no stress", "#b5d99c"),
    ("favorable", 1e9, "favorable", "#38a800"),
]
SPI_CLASSES = [  # (class, test, label, colour)
    ("extremely_dry", lambda z: z <= -2.0, "extremely dry", "#730000"),
    ("severely_dry", lambda z: z <= -1.5, "severely dry", "#e60000"),
    ("moderately_dry", lambda z: z <= -1.0, "moderately dry", "#ffaa00"),
    ("near_normal", lambda z: z < 1.0, "near normal", "#e6e6e6"),
    ("moderately_wet", lambda z: z < 1.5, "moderately wet", "#9ecae1"),
    ("very_wet", lambda z: z < 2.0, "very wet", "#4292c6"),
    ("extremely_wet", lambda z: True, "extremely wet", "#08519c"),
]
FIRE_COLOURS = {"much_higher": "#b30000", "higher": "#fc8d59", "similar": "#e6e6e6", "lower": "#91bfdb",
                "few": "#f0f0f0", "no_baseline": "#ffffff", "no_reading": "#ffffff"}
FIRE_LABEL = {"much_higher": "much higher than last year", "higher": "higher than last year",
              "similar": "similar to last year", "lower": "lower than last year", "few": "few fires",
              "no_baseline": "no baseline yet", "no_reading": "no reading"}

RULES = {
    "vhi": {"basis": "NOAA STAR Vegetation Health drought classes (VH 0-5 exceptional, 6-15 extreme, 16-25 severe, "
                     "26-35 moderate); VHI < 40 stress, > 60 favorable",
            "reference": [NOAA_VH_BROWSE, NOAA_VH_PROVINCE],
            "classes": [{"class": c, "below": (None if b > 1e8 else round(b)), "label": l, "colour": col}
                        for c, b, l, col in VHI_CLASSES],
            "trend": "VHI now minus 4 weeks earlier: >= +5 improving, <= -5 worsening, else steady (FoodShield rule)",
            "percentile": "same NOAA week in every earlier year of the record (1982 onward); 1991-2020 rank given as "
                          "vhi_pct_1991_2020"},
    "spi": {"basis": "WMO SPI User Guide (WMO-No. 1090, 2012), SPI classes", "reference": [WMO_SPI],
            "classes": [{"class": c, "label": l, "colour": col} for c, _, l, col in SPI_CLASSES],
            "bounds": "<= -2 extremely dry; <= -1.5 severely dry; <= -1 moderately dry; < 1 near normal; < 1.5 "
                      "moderately wet; < 2 very wet; else extremely wet",
            "trend": "SPI now minus 3 pentads earlier: >= +0.5 wetter, <= -0.5 drier, else steady (FoodShield rule)",
            "season": "season to date as per cent of the 1991-2020 CHIRPS mean for the same pentads, no class"},
    "fires": {"basis": "FoodShield rule; no agency classes exist for detection counts in a box",
              "reference": ["https://firms.modaps.eosdis.nasa.gov/"],
              "classes": [{"class": k, "label": FIRE_LABEL[k], "colour": FIRE_COLOURS[k]} for k in FIRE_LABEL],
              "bounds": "vs the same 7 days 52 weeks earlier: much higher >= 2x and +25; higher >= 1.25x and +10; "
                        "lower <= 0.8x and -10; else similar; under 10 in both weeks: few fires; no stored baseline "
                        "yet: no baseline; no 7-day reading: no reading. A box over a border is compared on its own country's side. "
                        "crop_risk says whether that can hurt the crop at its present stage (trees any month, dry-standing "
                        "crops from grain fill); it also needs more fires than in the busiest week of these two weeks in the last five years",
              "trend": "vs the 7 days before, same cut-offs: rising / falling / steady"},
}

STAGE_WORD = {"soybeans": {"grain fill": "pod fill", "flowering": "flowering"},
              "cotton": {"grain fill": "boll fill"}, "groundnuts": {"grain fill": "pod fill"}}
CROP_WORD = {"corn": "maize", "soybeans": "soy", "palm_oil": "palm oil", "sugarcane": "sugarcane", "lemons_limes": "lemons and limes"}


def vhi_class(v):
    if v is None:
        return None
    for c, b, l, col in VHI_CLASSES:
        if v < b:
            return {"class": c, "class_label": l, "colour": col}
    return None


def spi_class(z):
    if z is None:
        return None
    for c, t, l, col in SPI_CLASSES:
        if t(z):
            return {"class": c, "class_label": l, "colour": col}
    return None


def vhi_trend(change):
    if change is None:
        return None
    return "improving" if change >= 5 else "worsening" if change <= -5 else "steady"


def spi_trend(change):
    if change is None:
        return None
    return "wetter" if change >= 0.5 else "drier" if change <= -0.5 else "steady"


def _cmp(now, base):
    if now is None or base is None:
        return None
    if now < 10 and base < 10:
        return "few"
    if now >= 2 * base and now - base >= 25:
        return "much_higher"
    if now >= 1.25 * base and now - base >= 10:
        return "higher"
    if now <= 0.8 * base and base - now >= 10:
        return "lower"
    return "similar"


def fire_class(now, last_year):
    """now None (no reading for the week) -> 'no_reading', never 'no_baseline'; last_year None -> 'no_baseline'."""
    if now is None:
        k = "no_reading"
    else:
        k = _cmp(now, last_year) or "no_baseline"
    return {"class": k, "class_label": FIRE_LABEL[k], "colour": FIRE_COLOURS[k]}


TREE = {"palm_oil", "cocoa", "coffee", "tea", "rubber", "bananas", "plantains",
        "apples", "pears", "oranges", "lemons_limes", "grapefruit", "mangoes", "cashews", "coconuts", "dates"}
DRY_STANDING = {"wheat", "barley", "oats", "rye", "maize", "corn", "sorghum", "millet", "soybeans", "sunflower", "rapeseed", "cotton",
                "beans", "peas", "chickpeas", "lentils", "cowpeas"}


def fire_risk(crop, stage, cls):
    """{"at_risk": True|False|None, "why"}: can more fire than last year hurt what stands in the field now? FoodShield rule.
    A fire count says nothing on its own: farmers burn straw and savanna every year. Trees can burn in any month; grains,
    pulses and oilseeds only once they dry (grain fill), and at harvest most fire is straw, so there it takes "much higher".
    Paddy rice, roots, tubers and vegetables do not carry fire; sugarcane is burned on purpose before cutting."""
    if cls in ("no_baseline", "no_reading") or not stage:
        return {"at_risk": None, "why": "no comparison with last year" if stage else "crop stage unknown"}
    if cls not in ("higher", "much_higher"):
        return {"at_risk": False, "why": "no more fire than last year"}
    if crop in TREE:
        return {"at_risk": cls == "much_higher", "why": "tree crop: can burn in any month" if cls == "much_higher" else "tree crop: only a doubling counts"}
    if crop not in DRY_STANDING:
        return {"at_risk": False, "why": "this crop does not carry fire, or is burned on purpose at harvest"}
    if stage == "grain fill":
        return {"at_risk": True, "why": "the crop is drying in the field"}
    if stage == "harvest":
        return {"at_risk": cls == "much_higher", "why": "harvest: more than twice last year, beyond usual straw burning" if cls == "much_higher" else "harvest: fits straw burning"}
    return {"at_risk": False, "why": "nothing dry stands in the field now"}


def fire_trend(now, prev):
    k = _cmp(now, prev)
    return {None: None, "few": "steady", "similar": "steady", "lower": "falling"}.get(k, "rising")


# --- crop stage, as the early-warning table reads it -----------------------------------------------------------

_CALS = None
_CALS_ERR = None


def stage_for(iso: str, crop: str, lat, today: date, lon=None, rid=None) -> str:
    """'planting', 'mid-season', ..., 'year-round', or 'out of season' (crop calendar as refresh_ew_weather)."""
    global _CALS, _CALS_ERR
    import refresh_ew_weather as EW
    if _CALS is None:
        try:
            _CALS = json.loads((DATA / "crop_calendars.json").read_text())["data"]
        except (OSError, ValueError, KeyError) as e:   # not cached: the next call retries
            if _CALS_ERR != str(e):
                _CALS_ERR = str(e)
                print(f"[WARN] _sat_interpret: crop calendar unreadable ({type(e).__name__}: {str(e)[:120]}); stage unknown")
            return "stage unknown"
    cal = EW.live(EW.calendar_for(_CALS, iso, crop, lat, lon, rid), today)
    if not cal:
        return "no calendar"
    if cal.get("perennial"):
        return "year-round"
    s = EW.season_for(cal, today)
    if not s:
        return "out of season"
    for st in s["stages"]:
        if st["from"] <= today <= st["to"]:
            return st["stage"]
    return "out of season"


def _crop_stage(crop, stage):
    if crop is None:
        return "", ""
    cw = CROP_WORD.get(crop, crop.replace("_", " "))
    sw = STAGE_WORD.get(crop, {}).get(stage, stage)
    if stage == "year-round":
        return cw, "(grown year-round)"
    if stage == "stage unknown":
        return cw, "(stage unknown)"
    if stage in ("out of season", "no calendar"):
        return cw, "(out of season)" if stage == "out of season" else ""
    return cw, f"during {sw}"


def _ord(n: int) -> str:
    return f"{n}{'th' if 10 <= n % 100 <= 20 else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')}"


def meaning_vhi(area, crop, stage, cls, pct, trend):
    cw, when = _crop_stage(crop, stage)
    subj = " ".join(x for x in (area, cw, "cropland") if x)
    c = cls["class"]
    verb = {"stressed": "shows stress (VHI under 40)", "favorable": "looks better than usual",
            "normal": "shows no stress"}.get(c, f"is at NOAA's {cls['class_label']} level")
    s = " ".join(x for x in (subj, verb, when) if x)
    if pct is not None and c != "normal":
        s += f"; {_ord(round(pct))} percentile for the week in 1991-2020"
    if trend in ("improving", "worsening"):
        s += f", {trend} over 4 weeks"
    return s + "."


def meaning_spi(area, crop, stage, cls, season_pct_of_normal):
    cw, when = _crop_stage(crop, stage)
    c = cls["class"]
    if c == "near_normal":
        s = f"Rain over the last 30 days in {area} was near normal for {cw} {when}".strip()
    else:
        s = f"The last 30 days in {area} were {cls['class_label']} for {cw} {when}".strip()
    if season_pct_of_normal is not None:
        s += f"; season so far {round(season_pct_of_normal)}% of normal"
    return s + "."


def _n(n, word):
    return f"{n} {word}" + ("" if n == 1 else "s")


def meaning_fire(area, crop, now, last_year, cls):
    k = cls["class"]
    if k == "no_reading":
        return f"No fire reading for {area} this week."
    if k == "no_baseline":
        return f"{_n(now, 'fire detection')} near {area} in 7 days; no baseline yet to compare with last year."
    if k == "few":
        return f"Few fires near {area}: {_n(now, 'detection')} in 7 days, {last_year} in the same week last year."
    return f"{_n(now, 'fire detection')} near {area} in 7 days, {cls['class_label']} ({last_year})."
