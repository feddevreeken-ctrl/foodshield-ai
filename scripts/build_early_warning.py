"""
build_early_warning.py - region x crop early-warning table (data/early_warning.json). No network.

One row per growing area and crop (refresh_ew_weather.EW_POINTS). Each row lists its indicators, each with value,
rank against 1991-2020 history where there is one, lead time, source, as-of date and a basis label (observed,
satellite, forecast (modelled), fitted model, policy, market), and a level from written rules. No score, no weights.

Inputs (each optional; a missing file drops only its indicators):
  ew_weather.json        EC46 dry/wet/heat/frost odds against NASA POWER 1991-2020; observed season rain and
                         root-zone soil wetness rank (scripts/refresh_ew_weather.py)
  crop_stress.json       where a row sits on a field-outlook point, its ERA5-based dry/wet/heat odds and season-so-far
                         rain and heat rank replace the POWER-based ones (one set of numbers across the site)
  sat_vegetation.json    NOAA STAR VHI/TCI/VCI (satellite, observed), when present
  sat_rain.json          CHIRPS season-to-date and 30-day rain anomaly (satellite, observed), when present
  sat_fires.json         FIRMS VIIRS 7-day fire detections in crop regions (satellite, observed), context only
  enso_outlook.json      the site's fitted El Niño yield change for the pair at the observed ONI, and the published
                         teleconnection region it sits in
  trade_restrictions.json  export measures on the crop from that origin
  worldbank_pink_sheet.json, wfp_prices.json  world benchmark 3-month change, local retail price year on year
  ref/early_warning_skill.json  hand-run back-test (scripts/build_early_warning_skill.py)

Rules: see RULES below; the same text ships in data.rules and on the page.

One public level (2026-12-21, owner: "make sure the logic is correct"): the level shown anywhere on the site is the one
in data/crop_signals.json (scripts/build_crop_signals.py). This table's own rules still run; their result is kept per
row as ew_level_raw (and ew_why_raw) for audit, and level / why are taken from the crop-signal row with the same id.
build() reads the crop_signals.json on disk (the previous run's); build_crop_signals.main() then calls
sync_levels_from_crop_signals() so the rows carry the same run's level. The indicators, sources and forecast text here
remain the explanation detail; they never set the public level.
"""
from __future__ import annotations

import json
import re
from datetime import date, datetime, timedelta, timezone

import os

from _common import DATA_DIR, file_age_days, keep_last_good, kept_but_fresh, load_input, write_json
import _sat_interpret as I
import _crop_regions as _CR
from _policy_rules import restriction_in_force
import refresh_sat_vegetation as SV

OUT = "early_warning.json"
SITE = "https://www.foodshield.nl"

RULES = """Indicators fire on these thresholds:
  forecast dry     share of EC46 runs below the driest fifth of 1991-2020 for the same in-season days >= 40% (strong >= 60%; normal 20%)
  forecast wet     share of runs above the wettest fifth >= 40% (strong >= 60%; normal 20%)
  forecast heat    share of runs with more days at or above the crop heat limit than the hottest tenth of 1991-2020 >= 30% (strong >= 50%; normal 10%)
  forecast frost   share of runs with a day below 0 °C >= 30% and at least 20 points above the 1991-2020 share of years with one (strong >= 60%)
  season rain      rain since planting drier than 90% of 1991-2020 seasons on the same days (strong: drier than 95%); wetter than 90% fires as wet
  season heat      more heat-limit days so far than 90% of 1991-2020 seasons (field-outlook points only)
  root-zone soil   7-day mean 0-100 cm soil moisture (ERA5) drier than 90% of the same week in 1991-2020 (strong: 95%); wetter than 90% fires as wet
  satellite VHI   NOAA STAR class moderate drought or worse (VHI < 36), strong at severe or worse (VHI < 26), in a week
                   where VHI is at or below its 20th percentile for that week in 1991-2020. Classes: NOAA STAR VH
                   (exceptional 0-5, extreme 6-15, severe 16-25, moderate 26-35, stressed under 40, favorable over 60)
  satellite TCI    TCI below 25 in a week where TCI is at or below its 10th percentile (unusual canopy heat; same NOAA
                   product as VHI: counted once with it, never strong)
  satellite VCI    VCI below its 20th percentile for 3 or more weeks (same NOAA product as VHI: counted once with it)
  satellite rain   CHIRPS 30-day SPI, WMO SPI classes: moderately dry (<= -1) or wet (>= +1) fires, severely dry
                   (<= -1.5) or very wet (>= +1.5) is strong; also fires (not strong) when season rain so far is 40% or
                   more below normal (dry) or 60% or more above (wet) after 6 or more pentads, where CHIRPS has no
                   season-length SPI (counted once with the ERA5 season rain)
  satellite fires  FIRMS VIIRS detections against the same 7 days last year: shown as context, never sets a level
  El Niño          the site's fitted model passes its test for the pair and gives a yield change of -5% or worse at the observed ONI
  policy           an export measure on record as official, end date not passed, reconfirmed within 90 days if open-ended, on this crop from this country (listed, never sets a level)
  market           world benchmark up 15% or more over 3 months, or local retail price of the crop up 30% or more on the year (listed, never sets a level)
A satellite reading older than 21 days counts as no reading.
Each weather indicator counts only when the crop stage it falls in is sensitive to it:
  planting: dry, wet, frost, soil | vegetative: dry, frost, soil | mid-season and flowering: dry, heat, frost, soil, satellite
  grain fill: dry, heat, soil, satellite | harvest: wet | dormant: none
  year-round (oil palm, coffee, cocoa, sugarcane; no season window): dry, soil, satellite
Levels come from observed indicators only (ERA5 season rain, heat and soil; NOAA vegetation health; CHIRPS rain):
  Alert    two independent satellite signals (NOAA vegetation health and CHIRPS rain) fire in the same direction at
           sensitive stages; or two strong observed indicators fire at sensitive stages
  Warning  one strong observed indicator at a sensitive stage; or two observed indicators at sensitive stages
  Early sign    one observed indicator at a sensitive stage; or an observed indicator outside a sensitive stage while the
           crop is in season (out of season and dormant rows list their readings but do not rise on them)
  No flag  nothing observed fired
  No data  no weather or satellite reading for the row (an input is missing, kept from an earlier run or stale)
A forecast (EC46) in the same direction as a fired observed indicator, or the El Niño model pointing to a loss with a
dry observed indicator, lifts the level by one step, never more and never on its own. A forecast or El Niño signal with
no observed indicator behind it sets no level; it is listed as a forecast note. Prices and export measures are listed
apart and never set a level.
The public level on the site is the crop-signal level (data/crop_signals.json); this table's own result is kept as
ew_level_raw."""

SENS = {
    "planting": {"dry", "wet", "frost", "soil_dry", "soil_wet"},
    "vegetative": {"dry", "frost", "soil_dry"},
    "mid-season": {"dry", "heat", "frost", "soil_dry", "veg"},
    "flowering": {"dry", "heat", "frost", "soil_dry", "veg"},
    "grain fill": {"dry", "heat", "soil_dry", "veg"},
    "harvest": {"wet", "soil_wet"},
    "dormant": set(),
    "year-round": {"dry", "soil_dry", "veg"},
}
CRITICAL = {"mid-season", "flowering", "grain fill", "year-round"}
FAMILY = {"dry": "dry", "soil_dry": "dry", "veg": "dry", "wet": "wet", "soil_wet": "wet", "heat": "heat", "frost": "frost"}
CROP_LABEL = {"corn": "maize", "soybeans": "soybeans", "wheat": "wheat", "rice": "rice", "sorghum": "sorghum",
              "palm_oil": "palm oil", "coffee": "coffee", "cocoa": "cocoa", "sugarcane": "sugarcane", "cotton": "cotton",
              "groundnuts": "groundnuts", "millet": "millet"}
# world benchmark per crop (worldbank_pink_sheet.json series); sugarcane is read against raw sugar. Sorghum reads its
# own Pink Sheet series (2026-12-21: it read maize before). Cotton, groundnuts and millet have no series in that file,
# so their rows carry no world-price indicator.
PINK = {"corn": "maize", "soybeans": "soybeans", "wheat": "wheat", "rice": "rice", "palm_oil": "palm_oil", "sorghum": "sorghum",
        "coffee": "coffee", "cocoa": "cocoa", "sugarcane": "sugar"}
WFP_WORD = {"corn": "maize", "wheat": "wheat", "rice": "rice", "sorghum": "sorghum", "soybeans": "soy", "palm_oil": "palm",
            "sugarcane": "sugar", "groundnuts": "groundnut", "millet": "millet"}
REGION = {"USA": "Americas", "BRA": "Americas", "ARG": "Americas", "UKR": "Europe and Black Sea", "RUS": "Europe and Black Sea",
          "FRA": "Europe and Black Sea", "ROU": "Europe and Black Sea", "IND": "South Asia", "THA": "Southeast Asia",
          "VNM": "Southeast Asia", "IDN": "Southeast Asia", "MYS": "Southeast Asia", "AUS": "Australia",
          "ZAF": "Southern Africa", "ZWE": "Southern Africa", "ZMB": "Southern Africa", "MWI": "Southern Africa",
          "MOZ": "Southern Africa", "KEN": "East Africa", "TZA": "East Africa", "ETH": "East Africa", "NGA": "West Africa",
          "CHN": "East Asia", "MAR": "North Africa", "COL": "Americas", "CIV": "West Africa", "GHA": "West Africa",
          "SEN": "West Africa", "NER": "West Africa", "PAK": "South Asia"}
NAMES = {"USA": "United States", "RUS": "Russia", "VNM": "Viet Nam", "TZA": "Tanzania", "CIV": "Cote d'Ivoire"}
POLICY_WORD = {"corn": "maize", "wheat": "wheat", "rice": "rice", "palm_oil": "palm", "soybeans": "soy", "sorghum": "sorghum",
               "coffee": "coffee", "cocoa": "cocoa", "sugarcane": "sugar", "cotton": "cotton", "groundnuts": "groundnut",
               "millet": "millet"}


def _load(name: str):
    p = DATA_DIR / name
    if not p.exists():
        return None, {}
    try:
        env = json.loads(p.read_text())
    except (OSError, ValueError):
        return None, {}
    if isinstance(env, dict) and "data" in env:
        return env.get("data"), env.get("_meta") or {}
    return env, {}


def _pct(x) -> str:
    return f"{round(x * 100)}%"


def _years_text(share: float, years: int) -> str:
    return f"{round(share * years)} of {years} years"


def stage_at(row: dict, d: date) -> str | None:
    if (row.get("calendar") or {}).get("perennial"):
        return "year-round"
    for s in (row.get("season") or {}).get("stages") or []:
        if s["from"] <= d.isoformat() <= s["to"]:
            return s["stage"]
    return None


def stages_between(row: dict, a: date, b: date) -> list[str]:
    if (row.get("calendar") or {}).get("perennial"):
        return ["year-round"]
    return [s["stage"] for s in (row.get("season") or {}).get("stages") or [] if s["to"] >= a.isoformat() and s["from"] <= b.isoformat()]


def _ind(key, label, basis, direction, value_text, *, fired=False, strong=False, percentile=None, lead=None,
         source=None, url=None, as_of=None, threshold=None, near=None, stage_ok=None, extra=None):
    d = {"key": key, "label": label, "basis": basis, "direction": direction, "value_text": value_text,
         "percentile_text": percentile, "lead": lead, "source": source, "url": url, "as_of": as_of,
         "threshold": threshold, "fired": bool(fired), "strong": bool(strong and fired), "stage_ok": stage_ok}
    if near:
        d["near"] = near   # (metric now, threshold) for the "what would change it" line
    if extra:
        d.update(extra)
    return d


def _match_cs(cs_points, row):
    for p in cs_points or []:
        if p.get("iso") == row["iso"] and p.get("crop") == row["crop"] and p.get("lat") == row["lat"] and p.get("lon") == row["lon"]:
            return p
    return None


def _sat_record(env_data, row):
    """Best-effort lookup in a satellite file whose shape this builder does not own: a dict keyed by row id, by
    'iso' or by iso3, or a list of records with id / iso / iso3 fields (nearest lat/lon wins). None when absent."""
    if not env_data:
        return None
    pool = env_data
    if isinstance(pool, dict):
        for k in ("rows", "points", "regions", "records", "items", "countries"):
            if isinstance(pool.get(k), (list, dict)):
                pool = pool[k]
                break
    if isinstance(pool, dict):
        rec = pool.get(row["id"]) or pool.get(row["iso"])
        if isinstance(rec, list):
            pool = rec
        else:
            return rec if isinstance(rec, dict) else None
    if not isinstance(pool, list):
        return None
    cand = [r for r in pool if isinstance(r, dict) and (r.get("id") == row["id"] or (r.get("iso") or r.get("iso3")) == row["iso"])]
    exact = [r for r in cand if r.get("id") == row["id"] or (r.get("crop") == row["crop"])]
    cand = exact or cand
    if not cand:
        return None

    def dist(r):
        la, lo = r.get("lat"), r.get("lon")
        return (la - row["lat"]) ** 2 + (lo - row["lon"]) ** 2 if isinstance(la, (int, float)) and isinstance(lo, (int, float)) else 1e9
    return sorted(cand, key=dist)[0]


def _num(rec, *names):
    for n in names:
        v = rec.get(n) if isinstance(rec, dict) else None
        if isinstance(v, (int, float)):
            return float(v)
        if isinstance(v, dict):
            for k in ("value", "latest", "now"):
                if isinstance(v.get(k), (int, float)):
                    return float(v[k])
    return None


def weather_indicators(row, ew, cs, today, horizon_to, issued):
    inds = []
    fwin_stages = stages_between(row, today, horizon_to)
    stage_now = stage_at(row, today)
    fc_ok = lambda fam: any(fam in SENS.get(s, set()) for s in fwin_stages)
    ob_ok = lambda fam: fam in SENS.get(stage_now or "", set())
    fc = (ew or {}).get("forecast") or {}
    lead = f"next {(horizon_to - today).days + 1} days"
    # forecast odds: crop_stress (ERA5 history) where the row sits on its point, else POWER history
    if cs and cs.get("status") == "ok":
        src, url, as_of, hist = "ECMWF EC46 via Open-Meteo, against ERA5 1991-2020 (field weather outlook)", "https://open-meteo.com/en/docs/seasonal-forecast-api", cs["window"]["from"], "ERA5"
        win = cs["window"]
        dry = cs["dry"]["share_members_below_history_p20"]
        wet = (cs.get("wet") or {}).get("share_members_above_history_p80")
        heat = (cs.get("heat") or {}).get("share_members_above_history_p90") if cs.get("heat_status", "ok") == "ok" else None
        heat_thr = ((cs.get("heat") or cs.get("heat_degenerate") or {}).get("threshold_c"))
        heat_note = None if heat is not None else ("not computed: the hottest tenth of 1991-2020 had no day at the limit" if cs.get("heat_status") == "degenerate" else ("withheld: model and history temperatures differ by more than 2 °C" if cs.get("heat_withheld") else None))
        dry_txt = f"{_pct(dry)} of runs below the driest fifth (median {cs['dry']['forecast_rain_mm']['p50']:g} mm vs normal {cs['dry']['history_rain_mm']['p50']:g} mm)"
    elif fc.get("status") == "ok":
        src, url, as_of, hist = "ECMWF EC46 via Open-Meteo, against NASA POWER 1991-2020", "https://open-meteo.com/en/docs/seasonal-forecast-api", issued, "NASA POWER"
        win = fc["window"]
        dry, wet = fc["dry"]["share"], fc["wet"]["share"]
        h = fc.get("heat") or {}
        heat = h.get("share") if h.get("status") == "ok" else None
        heat_thr = h.get("threshold_c")
        heat_note = {"degenerate": "not computed: the hottest tenth of 1991-2020 had no day at the limit",
                     "withheld_bias": "withheld: model and history temperatures differ by more than 2 °C"}.get(h.get("status"))
        dry_txt = f"{_pct(dry)} of runs below the driest fifth (median {fc['dry']['forecast_rain_mm_p50']:g} mm vs normal {fc['dry']['history_rain_mm_p50']:g} mm)"
    else:
        src = None
    if src:
        lead = f"{win['from']} to {win['to']}"
        ok = fc_ok("dry")
        inds.append(_ind("fc_dry", "Forecast dry spell", "forecast", "dry", dry_txt, fired=dry >= 0.4, strong=dry >= 0.6,
                         percentile=f"20% of runs in a normal year ({hist} 1991-2020)", lead=lead, source=src, url=url,
                         as_of=as_of, threshold="40% of runs (strong 60%)", near=(dry, 0.4), stage_ok=ok))
        if wet is not None:
            inds.append(_ind("fc_wet", "Forecast excess rain", "forecast", "wet", f"{_pct(wet)} of runs above the wettest fifth",
                             fired=wet >= 0.4, strong=wet >= 0.6, percentile=f"20% normal ({hist} 1991-2020)", lead=lead,
                             source=src, url=url, as_of=as_of, threshold="40% of runs (strong 60%)", near=(wet, 0.4), stage_ok=fc_ok("wet")))
        if heat is not None:
            inds.append(_ind("fc_heat", "Forecast heat", "forecast", "heat",
                             f"{_pct(heat)} of runs with more days at or above {heat_thr:g} °C than the hottest tenth",
                             fired=heat >= 0.3, strong=heat >= 0.5, percentile=f"10% normal ({hist} 1991-2020)", lead=lead,
                             source=src, url=url, as_of=as_of, threshold="30% of runs (strong 50%)", near=(heat, 0.3), stage_ok=fc_ok("heat")))
        elif heat_note and heat_thr:
            inds.append(_ind("fc_heat", "Forecast heat", "forecast", "heat", heat_note, lead=lead, source=src, url=url, as_of=as_of,
                             threshold=f"limit {heat_thr:g} °C", stage_ok=fc_ok("heat")))
    fr = fc.get("frost") if fc.get("status") == "ok" else None
    if fr:
        if fr["status"] == "ok":
            fs, hs = fr["share"], fr["history_share_years"]
            fired = fs >= 0.3 and fs >= hs + 0.2
            inds.append(_ind("fc_frost", "Forecast frost", "forecast", "frost",
                             f"{_pct(fs)} of runs with a day below 0 °C (lowest Tmin, median run {fr['forecast_tmin_c_min_p50']:g} °C)",
                             fired=fired, strong=fired and fs >= 0.6,
                             percentile=f"{_pct(hs)} of 1991-2020 years had one on the same days (NASA POWER)",
                             lead=f"{fc['window']['from']} to {fc['window']['to']}", source="ECMWF EC46 via Open-Meteo, against NASA POWER 1991-2020",
                             url="https://open-meteo.com/en/docs/seasonal-forecast-api", as_of=issued,
                             threshold="30% of runs and 20 points above history", near=(fs, max(0.3, hs + 0.2)), stage_ok=fc_ok("frost")))
        else:
            inds.append(_ind("fc_frost", "Forecast frost", "forecast", "frost",
                             f"withheld: model and history minimum temperatures differ by {fr['model_minus_history_c']:g} °C",
                             source="ECMWF EC46 via Open-Meteo", as_of=issued, stage_ok=fc_ok("frost")))
    # observed season rain: crop_stress (ERA5) where present, else POWER
    so = (cs or {}).get("observed") or {}
    ob = (ew or {}).get("observed") or {}
    if so.get("share_years_drier") is not None:
        yrs = so["history_rain_mm"]["years"]
        sd = so["share_years_drier"]
        wet_side = so["rain_mm"] > so["history_rain_mm"]["p80"] and sd >= 0.9
        inds.append(_ind("obs_rain", "Season rain so far", "observed", "wet" if wet_side else "dry",
                         f"{so['rain_mm']:g} mm since {so['from']} (normal {so['history_rain_mm']['p50']:g} mm)",
                         fired=sd <= 0.1 or wet_side, strong=sd <= 0.05 or sd >= 0.95,
                         percentile=(f"{_years_text(1 - sd, yrs)} wetter in 1991-2020 (ERA5)" if wet_side else f"{_years_text(sd, yrs)} drier in 1991-2020 (ERA5)"),
                         lead=f"now (to {so['to']})", source="ERA5 reanalysis via Open-Meteo", url="https://open-meteo.com/en/docs/historical-weather-api",
                         as_of=so["to"], threshold="driest 10% of 1991-2020 (strong 5%)", near=(1 - sd, 0.9),
                         stage_ok=ob_ok("wet" if wet_side else "dry")))   # 2026-12-21: a wet season reads the wet stage rule
        sh = so.get("heat") or {}
        if sh.get("share_years_hotter") is not None:
            fired = sh["share_years_hotter"] <= 0.1 and sh["days"] > sh["history_mean"]
            inds.append(_ind("obs_heat", "Hot days so far", "observed", "heat",
                             f"{sh['days']} days at or above {sh['threshold_c']:g} °C (mean {sh['history_mean']:g})", fired=fired,
                             percentile=f"{_years_text(sh['share_years_hotter'], yrs)} hotter in 1991-2020 (ERA5)",
                             lead=f"now (to {so['to']})", source="ERA5 reanalysis via Open-Meteo", url="https://open-meteo.com/en/docs/historical-weather-api",
                             as_of=so["to"], threshold="hotter than 90% of 1991-2020", stage_ok=ob_ok("heat")))
    elif (ob.get("season_rain") or {}).get("share_years_drier") is not None:
        r = ob["season_rain"]
        yrs, sd, sw = r["years"], r["share_years_drier"], r["share_years_wetter"]
        if sw <= 0.1:
            inds.append(_ind("obs_rain", "Season rain so far", "observed", "wet",
                             f"{r['rain_mm']:g} mm {r['basis']} (normal {r['history_p50_mm']:g} mm)", fired=True, strong=sw <= 0.05,
                             percentile=f"{_years_text(sw, yrs)} wetter in 1991-2020 (ERA5)", lead=f"now (to {r['to']})",
                             source="ERA5 reanalysis via Open-Meteo", url="https://open-meteo.com/en/docs/historical-weather-api",
                             as_of=r["to"], threshold="wettest 10% of 1991-2020", stage_ok=ob_ok("wet")))
        else:
            inds.append(_ind("obs_rain", "Season rain so far", "observed", "dry",
                             f"{r['rain_mm']:g} mm {r['basis']} (normal {r['history_p50_mm']:g} mm)", fired=sd <= 0.1, strong=sd <= 0.05,
                             percentile=f"{_years_text(sd, yrs)} drier in 1991-2020 (ERA5)", lead=f"now (to {r['to']})",
                             source="ERA5 reanalysis via Open-Meteo", url="https://open-meteo.com/en/docs/historical-weather-api",
                             as_of=r["to"], threshold="driest 10% of 1991-2020 (strong 5%)", near=(1 - sd, 0.9), stage_ok=ob_ok("dry")))
    s = ob.get("soil")
    if s:
        sd = s["share_years_drier"]
        wet = sd >= 0.9
        fam = "soil_wet" if wet else "soil_dry"
        inds.append(_ind("soil", "Root-zone soil moisture", "observed", fam,
                         f"{s['value']:.3f} m3/m3 at 0-100 cm, {s['from']} to {s['to']} (normal {s['history_p50']:.3f})",
                         fired=sd <= 0.1 or wet, strong=sd <= 0.05 or sd >= 0.95,
                         percentile=(f"{_years_text(1 - sd, s['years'])} wetter" if wet else f"{_years_text(sd, s['years'])} drier") + " on the same week in 1991-2020 (ERA5)",
                         lead=f"now (to {s['to']})", source="ERA5 reanalysis via Open-Meteo (soil moisture 0-100 cm)",
                         url="https://open-meteo.com/en/docs/historical-weather-api", as_of=s["to"], threshold="driest or wettest 10% of 1991-2020",
                         near=(1 - sd, 0.9), stage_ok=ob_ok(fam)))
    return inds


SEASON_DRY_ANOM, SEASON_WET_ANOM, SEASON_MIN_PENTADS = -40, 60, 6   # CHIRPS in-season fallback (no percentile)


VHI_FIRE = {"moderate", "severe", "extreme", "exceptional"}     # NOAA drought classes (scripts/_sat_interpret.py)
VHI_STRONG = {"severe", "extreme", "exceptional"}
VHI_PCT_MAX = 20     # and the week must be unusual: VHI at or below its 20th percentile for the week (1991-2020)
TCI_MAX, TCI_PCT_MAX = 25, 10   # thermal condition: the pre-2026-12-15 rule, kept as its own indicator
SPI_FIRE, SPI_STRONG = 1.0, 1.5   # WMO SPI classes: moderately dry / wet at |SPI| >= 1, severely dry / very wet at >= 1.5


def _sat_extra(rec, data_date, evidence, **kw):
    return dict({"observed": True, "data_date": data_date, "class": rec.get("class"), "class_label": rec.get("class_label"),
                 "colour": rec.get("colour"), "trend": rec.get("trend"), "meaning": rec.get("meaning"), "evidence": evidence}, **kw)


SAT_RECORD_MAX_DAYS = 21   # a satellite record whose data_date is older than this is no reading (as in crop_signals)


def _sat_date(rec: dict, *keys) -> str:
    return str(next((rec.get(k) for k in keys if rec.get(k)), "") or "")[:10]


def _age_problem(as_of: str, today: date) -> str | None:
    """Why a satellite record is not scored, or None when its date is within SAT_RECORD_MAX_DAYS. A record with no date
    or an unreadable one has unknown age: it is listed, labelled, and not scored (2026-12-21)."""
    if not as_of:
        return "the reading carries no date, so its age is unknown"
    try:
        days = (today - date.fromisoformat(as_of[:10])).days
    except ValueError:
        return f"the reading's date ({as_of}) is unreadable, so its age is unknown"
    return f"newest reading ({as_of}) is older than {SAT_RECORD_MAX_DAYS} days" if days > SAT_RECORD_MAX_DAYS else None


def _unscored(key, label, fam, as_of, why, src, url):
    return _ind(key, label, "satellite", fam, f"not computed: {why}", lead="now", source=src, url=url, as_of=as_of or None,
                stage_ok=None, extra={"observed": True, "data_date": as_of or None,
                                      "evidence": "vhp" if key == "sat_vhi" else "season_rain", "computable": False})


VEG_DATE, RAIN_DATE = ("data_date", "week_end", "as_of"), ("data_date", "to", "as_of")
VHP_SRC, VHP_URL = "NOAA STAR Vegetation Health (satellite, observed)", "https://www.star.nesdis.noaa.gov/smcd/emb/vci/VH/"


def satellite_indicators(row, sats, today, copies=None):
    inds = []
    stage_now = stage_at(row, today)
    veg, vmeta = sats.get("sat_vegetation") or (None, {})
    rec = _sat_record(veg, row)
    if rec:
        sk, why = rec.get("series_key"), None
        if sk in (copies or {}):   # 2026-12-21: a copy of another country's NOAA series is not this place's reading
            why = SV.copied_reason(sk, copies[sk])
        else:
            why = _age_problem(_sat_date(rec, *VEG_DATE), today)
        if why:
            inds.append(_unscored("sat_vhi", "Vegetation health (VHI)", "veg", _sat_date(rec, *VEG_DATE), why, VHP_SRC,
                                  rec.get("source_url") or VHP_URL))
            rec = None
    if rec:
        vhi, vci = _num(rec, "vhi", "VHI"), _num(rec, "vci", "VCI")
        vci_p = _num(rec, "vci_pct", "vci_percentile", "vci_pctile")
        weeks = _num(rec, "vci_weeks_below_p20", "weeks_below_p20", "vci_low_weeks")
        as_of = str(rec.get("data_date") or rec.get("week_end") or rec.get("as_of") or "")[:10]
        ok = "veg" in SENS.get(stage_now or "", set())
        if vhi is not None:
            if not rec.get("class"):
                rec = dict(rec, **(I.vhi_class(vhi) or {}))
            pct = _num(rec, "vhi_pct_1991_2020", "vhi_pct")
            cls = rec.get("class")
            unusual = pct is None or pct <= VHI_PCT_MAX
            fired = cls in VHI_FIRE and unusual
            strong = cls in VHI_STRONG and unusual
            ch4 = _num(rec, "change_4w")
            inds.append(_ind("sat_vhi", "Vegetation health (VHI)", "satellite", "veg",
                             f"VHI {vhi:.0f}: {rec.get('class_label')}" + (f", {ch4:+.0f} in 4 weeks ({rec.get('trend')})" if ch4 is not None else ""),
                             fired=fired, strong=strong,
                             percentile=(f"percentile {pct:.0f} for the same week in 1991-2020" if pct is not None else None),
                             lead="now", source="NOAA STAR Vegetation Health (satellite, observed)",
                             url=rec.get("source_url") or "https://www.star.nesdis.noaa.gov/smcd/emb/vci/VH/", as_of=as_of,
                             threshold=f"NOAA moderate drought or worse (VHI < 36; strong: severe or worse, VHI < 26) and VHI at or below percentile {VHI_PCT_MAX} for the week",
                             stage_ok=ok, extra=_sat_extra(rec, as_of, "vhp", critical_stage=stage_now in CRITICAL)))
        tci, tpct = _num(rec, "tci", "TCI"), _num(rec, "tci_pct", "tci_percentile")
        if tci is not None:
            # NOAA's thermal condition on its own: unusual heat on the canopy that VHI (the mean of VCI and TCI) can hide
            # when the vegetation is still green. Same NOAA product as VHI, so one piece of evidence with it; never strong.
            t_fired = tci < TCI_MAX and (tpct is None or tpct <= TCI_PCT_MAX)
            inds.append(_ind("sat_tci", "Thermal condition (TCI)", "satellite", "veg",
                             f"TCI {tci:.0f}" + (" (NOAA thermal stress, TCI under 40)" if tci < 40 else ""),
                             fired=t_fired, percentile=(f"percentile {tpct:.0f} for the same week ({rec.get('years') or 'record'})" if tpct is not None else None),
                             lead="now", source="NOAA STAR Vegetation Health (satellite, observed)",
                             url=rec.get("source_url") or "https://www.star.nesdis.noaa.gov/smcd/emb/vci/VH/", as_of=as_of,
                             threshold=f"TCI < {TCI_MAX} and at or below percentile {TCI_PCT_MAX} for the week", stage_ok=ok,
                             extra={"observed": True, "data_date": as_of, "evidence": "vhp"}))
        if vci is not None or vci_p is not None:
            persist = vci_p is not None and vci_p < 20 and (weeks or 0) >= 3
            inds.append(_ind("sat_vci", "Vegetation condition (VCI)", "satellite", "veg",
                             (f"VCI {vci:.0f}" if vci is not None else "VCI") + (f", {weeks:.0f} weeks below p20" if weeks is not None else ""),
                             fired=persist, percentile=(f"percentile {vci_p:.0f} for the same week" if vci_p is not None else None),
                             lead="now", source="NOAA STAR Vegetation Health (satellite, observed)",
                             url="https://www.star.nesdis.noaa.gov/smcd/emb/vci/VH/", as_of=as_of,
                             threshold="below the 20th percentile for 3+ weeks", stage_ok=ok,
                             extra={"persist": persist, "observed": True, "data_date": as_of, "evidence": "vhp"}))
    rain, rmeta = sats.get("sat_rain") or (None, {})
    rec = _sat_record(rain, row)
    why = _age_problem(_sat_date(rec, *RAIN_DATE), today) if rec else None
    if why:
        inds.append(_unscored("sat_rain", "Satellite rain (CHIRPS)", "dry", _sat_date(rec, *RAIN_DATE), why,
                              "CHIRPS (satellite and gauge, observed)", rec.get("source_url") or "https://www.chc.ucsb.edu/data/chirps"))
        rec = None
    if rec:
        as_of = str(rec.get("data_date") or rec.get("to") or rec.get("as_of") or "")[:10]
        spi = _num(rec, "spi_30d") if rec.get("spi_30d") is not None else _num(rec.get("d30") or {}, "spi")
        pon = _num(rec, "season_pct_of_normal")
        season_txt = f"; season so far {pon:.0f}% of normal" if pon is not None else ""
        anom = _num(rec, "season_anom_pct")
        pentads = (rec.get("season") or {}).get("pentads")
        season_ok = anom is not None and isinstance(pentads, (int, float)) and pentads >= SEASON_MIN_PENTADS
        if spi is not None:
            if not rec.get("class"):
                rec = dict(rec, **(I.spi_class(spi) or {}))
            # 30-day SPI (WMO classes) or, over the whole season so far, the CHIRPS deficit/excess rule (no SPI fit
            # exists for season lengths); the direction is the one that fires, SPI first
            s_dry, s_wet = season_ok and anom <= SEASON_DRY_ANOM, season_ok and anom >= SEASON_WET_ANOM
            wetc = spi >= SPI_FIRE or (spi > -SPI_FIRE and s_wet)
            fam = "wet" if wetc else "dry"
            fired = abs(spi) >= SPI_FIRE or (s_wet if wetc else s_dry)
            if not fired:   # nothing fired: the side is the sign of the SPI, not a default
                fam = "wet" if spi >= 0 else "dry"
            inds.append(_ind("sat_rain", "Satellite rain (CHIRPS)", "satellite", fam,
                             f"30-day SPI {spi:+.1f}: {rec.get('class_label')}{season_txt}",
                             fired=fired, strong=abs(spi) >= SPI_STRONG and (spi < 0) == (fam == "dry"),
                             percentile=(f"percentile {rec['d30_pct']:.0f} of 1991-2020" if isinstance(rec.get("d30_pct"), (int, float)) else None),
                             lead="last 30 days", source="CHIRPS (satellite and gauge, observed)",
                             url=rec.get("source_url") or "https://www.chc.ucsb.edu/data/chirps", as_of=as_of,
                             threshold=f"30-day SPI <= -{SPI_FIRE:g} or >= +{SPI_FIRE:g} (WMO moderately dry/wet; strong at {SPI_STRONG:g}), or season {SEASON_DRY_ANOM}% / {SEASON_WET_ANOM:+d}% vs normal after {SEASON_MIN_PENTADS}+ pentads",
                             near=(-spi if spi < 0 else spi, SPI_FIRE),
                             stage_ok=fam in SENS.get(stage_now or "", set()),
                             extra=_sat_extra(rec, as_of, "season_rain", season_pct_of_normal=pon)))
        else:
            if season_ok:
                dry, wetc = anom <= SEASON_DRY_ANOM, anom >= SEASON_WET_ANOM
                fam = "wet" if wetc else "dry"
                inds.append(_ind("sat_rain", "Satellite rain, season (CHIRPS)", "satellite", fam,
                                 f"season {anom:+.0f}% vs normal (no 30-day SPI this run)", fired=dry or wetc, lead="season to date",
                                 source="CHIRPS (satellite and gauge, observed)", url="https://www.chc.ucsb.edu/data/chirps", as_of=as_of,
                                 threshold=f"season {SEASON_DRY_ANOM}% or {SEASON_WET_ANOM:+d}% vs normal after {SEASON_MIN_PENTADS}+ pentads",
                                 stage_ok=fam in SENS.get(stage_now or "", set()),
                                 extra=_sat_extra(rec, as_of, "season_rain", season_pct_of_normal=pon)))
            else:   # no SPI and no usable season: say so, never leave the row looking calm on rain
                why_not = ("no season-to-date reading" if anom is None else
                           f"season has {pentads if isinstance(pentads, (int, float)) else 'no'} pentads, under the {SEASON_MIN_PENTADS} needed")
                inds.append(_ind("sat_rain", "Satellite rain (CHIRPS)", "satellite", "dry",
                                 f"not computed: no 30-day SPI and {why_not}", lead="last 30 days",
                                 source="CHIRPS (satellite and gauge, observed)", url=rec.get("source_url") or "https://www.chc.ucsb.edu/data/chirps",
                                 as_of=as_of, threshold="30-day SPI or a season-to-date deficit/excess", stage_ok=None,
                                 extra={"observed": True, "data_date": as_of, "evidence": "season_rain", "computable": False}))
    fires, fmeta = sats.get("sat_fires") or (None, {})
    rec = _sat_record(fires, row)
    if rec:
        n = _num(rec.get("days_7") or {}, "count")
        n = n if n is not None else _num(rec, "count_7d")
        ly = _num(rec, "last_year_7d")
        if n is not None:
            as_of = str(rec.get("data_date") or rec.get("to") or "")[:10]
            inds.append(_ind("sat_fires", "Fire detections, 7 days", "satellite", "context",
                             f"{n:.0f} VIIRS detections" + (f", {ly:.0f} in the same week last year" if ly is not None else "; no baseline yet"),
                             lead="last 7 days", source="NASA FIRMS VIIRS (satellite, observed)", url="https://firms.modaps.eosdis.nasa.gov/",
                             as_of=as_of, stage_ok=False, threshold="context only: fires do not set the level",
                             extra=_sat_extra(rec, as_of, "fires", last_year_7d=ly)))
    return inds


def satellite_summary(inds):
    """Compact per-row block for the page chips: VHI class, SPI class, fires vs last year."""
    out = {}
    for key, name in (("sat_vhi", "vhi"), ("sat_rain", "spi"), ("sat_fires", "fires")):
        i = next((x for x in inds if x["key"] == key), None)
        if i:
            out[name] = {k: i.get(k) for k in ("class", "class_label", "colour", "trend", "meaning", "data_date", "value_text",
                                               "source", "url", "fired", "strong")}
    return out


def other_indicators(row, eo, tr, pink, wfp, today):
    inds = []
    for r in (eo or {}).get("rows_all") or []:
        if r.get("iso") == row["iso"] and r.get("crop") == row["crop"]:
            ch = r.get("change_pct_observed")
            shown = bool(r.get("headline"))      # its size beat "no effect" on unseen winters
            fired = shown and isinstance(ch, (int, float)) and ch <= -5
            band = r.get("change_pct_observed_90") or []
            txt = (f"{ch:+.1f}% yield vs ENSO-neutral for the {r.get('harvest')} harvest" + (f" (90% range {band[0]:+.0f} to {band[1]:+.0f}%)" if len(band) == 2 else "")) if isinstance(ch, (int, float)) else "no change computed"
            if not shown:
                txt += "; the size of this effect does not pass the site's test, so it is not used"
            inds.append(_ind("enso", "El Niño fitted yield change", "modelled", "dry" if (ch or 0) < 0 else "wet", txt, fired=fired,
                             percentile=f"model tier: {(r.get('model_quality') or {}).get('tier', 'n/a')}", lead=f"harvest {r.get('harvest')}",
                             source="FoodShield El Niño model (FAOSTAT 1961-2024 yields on DJF ONI), modelled",
                             url=f"{SITE}/elnino/harvests", as_of=(eo.get("_as_of") or ""), threshold="-5% or worse, pair passes the test"))
            break
    else:
        inds.append(_ind("enso", "El Niño fitted yield change", "modelled", "context",
                         "not fitted or no El Niño slope for this pair in FAOSTAT 1961-2024",
                         source="FoodShield El Niño model", url=f"{SITE}/elnino/harvests", as_of=(eo or {}).get("_as_of")))
    for reg in (eo or {}).get("regions") or []:
        if row["iso"] in (reg.get("iso3") or []) and (row["crop"] in (reg.get("crops") or []) or (row["crop"] == "palm_oil" and "palm" in reg.get("id", ""))):
            inds.append(_ind("enso_lit", "El Niño teleconnection (published)", "published", "context",
                             f"{reg['label']}: El Niño tends to bring {reg.get('rain') or reg.get('sign')} conditions ({reg.get('damage_season')}); confidence {reg.get('confidence')}",
                             source="Published ENSO literature compiled in data/enso_regions.json", url=f"{SITE}/elnino", as_of=(eo or {}).get("_as_of")))
            break
    word = POLICY_WORD.get(row["crop"], row["crop"])
    for t in tr or []:
        if t.get("iso") != row["iso"] or word not in str(t.get("commodity", "")).lower():
            continue
        if t.get("status") not in ("official", "in force", "active") or not restriction_in_force(t, today):
            continue
        inds.append(_ind("policy", "Export measure", "policy", "context",
                         f"{t.get('commodity')} {t.get('measure')} ({t.get('status')}, from {t.get('effective_date') or 'date not stated'})",
                         fired=True, source=t.get("source_name"), url=t.get("source_url"), as_of=t.get("effective_date") or t.get("announced_date"),
                         threshold="official measure in force"))
    s = ((pink or {}).get("series") or {}).get(PINK.get(row["crop"], ""))
    hist = (s or {}).get("history") or []
    v_now = hist[-1].get("value") if len(hist) >= 4 and isinstance(hist[-1], dict) else None
    v_then = hist[-4].get("value") if len(hist) >= 4 and isinstance(hist[-4], dict) else None
    if isinstance(v_now, (int, float)) and isinstance(v_then, (int, float)) and v_then > 0:
        chg = v_now / v_then - 1
        inds.append(_ind("market_world", "World price, 3 months", "market", "context",
                         f"{s.get('label')}: {hist[-1]['value']:g} {s.get('unit', '')}, {chg * 100:+.1f}% since {hist[-4]['month']}",
                         fired=chg >= 0.15, source="World Bank Pink Sheet", url="https://www.worldbank.org/en/research/commodity-markets",
                         as_of=hist[-1]["month"], threshold="+15% over 3 months", near=(chg, 0.15)))
    w = (wfp or {}).get(row["iso"]) if isinstance(wfp, dict) else None
    if isinstance(w, dict):
        key = WFP_WORD.get(row["crop"], row["crop"])
        hits = {k: v for k, v in (w.get("commodity_median_pct") or {}).items() if re.search(rf"\b{key}", k.lower()) and isinstance(v, (int, float))}
        if hits:
            k, v = sorted(hits.items())[0]
            inds.append(_ind("market_local", "Local retail price, year on year", "market", "context", f"{k}: {v:+.1f}% vs {w.get('compared_with')}",
                             fired=v >= 30, source="WFP market prices via HDX (median across markets)", url="https://data.humdata.org/dataset/global-wfp-food-prices",
                             as_of=w.get("month"), threshold="+30% on the year"))
    return inds


# These rules read one moment, so they cannot confirm: their two highest results are a Raised risk (2026-12-26). They reach the page only
# when crop_signals.json is unavailable.
FALLBACK = {"none": "none", "watch": "watch", "warning": "monitor", "alert": "monitor"}
STEP_UP = {"none": "none", "watch": "warning", "warning": "alert", "alert": "alert"}


def decide(row, inds, today):
    """(level, why, drivers, notes). Observed and satellite indicators set the level; a forecast or El Niño signal lifts
    it one step only where an observed indicator fired (2026-12-21, as build_crop_signals does). A forecast, El Niño,
    market or policy item with no observed indicator behind it sets no level and is listed in notes."""
    seen, obs = set(), []
    for i in inds:   # ERA5 and CHIRPS season rain are one piece of evidence, counted once
        if i["fired"] and i["stage_ok"] and i["basis"] in ("observed", "satellite"):
            ev = i.get("evidence") or ("season_rain" if i["key"] == "obs_rain" else i["key"])
            if ev not in seen:
                seen.add(ev)
                obs.append(i)
    growing = row.get("stage_now") not in (None, "out of season", "dormant")
    off = [i for i in inds if i["fired"] and not i["stage_ok"] and i["basis"] in ("observed", "satellite")]
    fc = [i for i in inds if i["fired"] and i["stage_ok"] and i["basis"] == "forecast"]
    enso = next((i for i in inds if i["key"] == "enso" and i["fired"]), None)
    pm = [i for i in inds if i["fired"] and i["basis"] in ("policy", "market")]
    fam = lambda i: FAMILY.get(i["direction"], i["direction"])
    why = []
    level = "none"
    strong = [i for i in obs if i["strong"]]
    sat_ok = [i for i in inds if i["fired"] and i["stage_ok"] and i["basis"] == "satellite"]
    sat_pair = next(((a, b) for a in sat_ok for b in sat_ok
                     if a.get("evidence") != b.get("evidence") and fam(a) == fam(b)), None)
    if sat_pair:
        level, why = "alert", [f"two independent satellite signals agree ({fam(sat_pair[0])}): {sat_pair[0]['label']} and {sat_pair[1]['label']}"]
        for i in sat_pair:
            if i not in obs:
                obs.append(i)
    elif len(strong) >= 2:
        level, why = "alert", ["two strong observed indicators at sensitive stages"]
    elif strong:
        level, why = "warning", [f"strong {strong[0]['label'].lower()} at a sensitive stage"]
    elif len(obs) >= 2:
        level, why = "warning", ["two observed indicators at sensitive stages"]
    elif obs:
        level, why = "watch", [f"{obs[0]['label'].lower()} at a sensitive stage"]
    elif off and growing:
        level, why = "watch", [f"{off[0]['label'].lower()} fired, but the crop stage now is not sensitive to it"]
    lift = []
    if level != "none" and level != "alert":
        base = obs or (off if growing else [])
        agree = next((f for f in fc for b in base if fam(f) == fam(b)), None)
        if agree:
            lift.append(agree)
            why.append(f"{agree['label'].lower()} agrees, one step up")
        elif enso and any(fam(b) == "dry" for b in base):
            lift.append(enso)
            why.append("the El Niño model points to a loss, one step up")
        if lift:
            level = STEP_UP[level]
    level = FALLBACK[level]
    notes = []
    if level == "none":
        notes += [f"forecast note: {i['label'].lower()} ({i['value_text']}); a forecast alone sets no level" for i in fc]
        if enso:
            notes.append("El Niño note: the model points to a loss; it sets no level without an observed signal")
    notes += [f"{i['label']}: {i['value_text']} (listed, never sets a level)" for i in pm]
    drivers = obs + (off if growing and not obs else []) + lift
    return level, why, drivers, notes


NEXT = {"none": ("Early sign", None), "watch": ("Raised risk", "No flag"), "monitor": (None, "Early sign")}


def what_changes(level, inds, drivers):
    up, down = NEXT[level]
    lines = []
    if up:
        # a forecast only lifts a level an observed indicator set, so from No flag only observed readings can raise it
        near = sorted([i for i in inds if not i["fired"] and i.get("near") and i["stage_ok"] is not False
                       and (level != "none" or i["basis"] != "forecast")],
                      key=lambda i: i["near"][1] - i["near"][0])[:2]
        for i in near:
            now, thr = i["near"]
            if i["key"] == "sat_rain":
                sign = "+" if i["direction"] == "wet" else "-"
                lines.append(f"{up} if the 30-day CHIRPS SPI reaches {sign}{thr:g} (now {i['value_text'].split(':')[0].split()[-1]})")
            elif i["key"] in ("obs_rain", "soil"):
                lines.append(f"{up} if {i['label'].lower()} falls into the driest 10% of 1991-2020 (now {i['percentile_text']})")
            else:
                lines.append(f"{up} if {i['label'].lower()} reaches {round(thr * 100)}% (now {round(now * 100)}%)")
        if not near and level == "none":
            lines.append("Early sign if any indicator crosses its threshold; nothing is within reach now")
    if down and drivers:
        lines.append(f"{down} if {drivers[0]['label'].lower()} falls back below its threshold: {drivers[0]['threshold'] or 'see the rules'}")
    return lines


SAT_MAX_AGE_DAYS = 14
# other inputs: dropped (and listed in inputs_stale) when kept_last_good or older than this many days
OTHER_MAX_AGE_DAYS = {"enso_outlook.json": 14, "trade_restrictions.json": 14, "worldbank_pink_sheet.json": 45,
                      "wfp_prices.json": 30}
MIN_OK_SHARE = 0.8   # at least this share of EW_POINTS rows must carry a weather or satellite reading


def _computable(i) -> bool:
    """A weather or satellite indicator with a reading (not context, not withheld / not computed)."""
    return (i["basis"] in ("forecast", "observed", "satellite") and i["direction"] != "context"
            and not str(i.get("value_text") or "").startswith(("withheld", "not computed")))


def _expected_points() -> int:
    from refresh_ew_weather import EW_POINTS
    if not EW_POINTS:
        raise RuntimeError("refresh_ew_weather.EW_POINTS is empty")
    return len(EW_POINTS)


def _vhp_copies(veg) -> dict:
    """Copied NOAA series (refresh_sat_vegetation.copied_series): shipped in sat_vegetation.json, else the same check
    over the history cache."""
    if isinstance((veg or {}).get("copied_series"), dict):
        return SV.copies_for(veg, None)
    try:
        import gzip
        with gzip.open(DATA_DIR / "ref" / "sat_vhp_history.json.gz", "rt", encoding="utf-8") as fh:
            return SV.copies_for(veg, json.load(fh).get("series", {}))
    except (OSError, ValueError) as e:
        print(f"[WARN] early_warning: VHI history cache unreadable ({type(e).__name__}); copied series not checked")
        return {}


def build(today: date | None = None) -> dict:
    today = today or datetime.now(timezone.utc).date()
    ew, ewm, prob = load_input("ew_weather.json")
    if prob:
        raise RuntimeError(f"ew_weather.json {prob}")
    if not isinstance(ew, dict) or not ew.get("rows"):
        raise RuntimeError("ew_weather.json missing or empty")
    try:
        if date.fromisoformat(str(ew.get("horizon_to"))[:10]) < today:
            raise RuntimeError(f"ew_weather.json forecast horizon {ew.get('horizon_to')} is before today")
    except ValueError:
        raise RuntimeError(f"ew_weather.json horizon_to unreadable: {ew.get('horizon_to')!r}")
    n_expected = _expected_points()
    if len(ew["rows"]) != n_expected:
        raise RuntimeError(f"ew_weather.json has {len(ew['rows'])} rows, expected {n_expected} (EW_POINTS)")
    inputs_stale = []

    inputs_kept_fresh = []

    def _opt(name, max_age):
        d, m, p = load_input(name, max_age)
        if p == "kept_last_good" and kept_but_fresh(m, max_age):
            # 2026-12-21: the producer failed today but its file is within max_age: use it; per-record dates decide
            inputs_kept_fresh.append({"input": name, "generated_at": m.get("generated_at"), "age_days": file_age_days(m),
                                      "kept_since": (m.get("kept_last_good") or {}).get("since")})
            print(f"[WARN] early_warning: {name} kept its last good file (refresh failed); used, it is "
                  f"{file_age_days(m)} days old (limit {max_age})")
            return d, m
        if p and p != "missing":
            inputs_stale.append({"input": name, "problem": p, "generated_at": m.get("generated_at")})
            return None, {}
        return d, m

    cs, csm = _load("crop_stress.json")
    cs_points = (cs or {}).get("points") if isinstance(cs, dict) and not csm.get("kept_last_good") else None
    eo, eom = _opt("enso_outlook.json", OTHER_MAX_AGE_DAYS["enso_outlook.json"])
    if isinstance(eo, dict):
        eo["_as_of"] = str(eom.get("generated_at", ""))[:10]
    tr, _ = _opt("trade_restrictions.json", OTHER_MAX_AGE_DAYS["trade_restrictions.json"])
    pink, _ = _opt("worldbank_pink_sheet.json", OTHER_MAX_AGE_DAYS["worldbank_pink_sheet.json"])
    wfp, _ = _opt("wfp_prices.json", OTHER_MAX_AGE_DAYS["wfp_prices.json"])
    sats = {n: _opt(f"{n}.json", SAT_MAX_AGE_DAYS) for n in ("sat_vegetation", "sat_rain", "sat_fires")}
    copies = _vhp_copies((sats.get("sat_vegetation") or (None, {}))[0])
    skill, _ = _load("ref/early_warning_skill.json")
    # each row's share of its country's harvested area of the crop (scripts/locate_crop_regions.py)
    shares, _ = _load("ref/ew_area_share.json")
    shares = shares if isinstance(shares, dict) else {}
    us = _CR.us_shares()
    inform, _ = _load("inform_risk.json")
    name_of = lambda iso: NAMES.get(iso) or ((inform or {}).get(iso) or {}).get("country") or iso
    skill_rows = (skill or {}).get("rows") or {} if isinstance(skill, dict) else {}
    horizon_to = date.fromisoformat(ew["horizon_to"])
    out = []
    for r in ew["rows"]:
        row = {k: r.get(k) for k in ("id", "iso", "crop", "area", "lat", "lon", "calendar", "season")}
        row["crop_label"] = CROP_LABEL.get(r["crop"], r["crop"])
        # weight for the crop-condition score (scripts/_crop_condition.py): fraction 0-1 of the country's crop. The only
        # cited per-area source in the repo is a harvested-AREA share (statistics office or CROPGRIDS), labelled as such; a row
        # without one gets null and says why.
        sh = (us.get(r["id"]) or (shares.get("rows") or {}).get(r["id"]) or {}).get("share")
        row["production_share"] = sh if isinstance(sh, (int, float)) else None
        row["production_share_source"] = ((us.get(r["id"]) or {}).get("source") or ((shares.get("rows") or {}).get(r["id"]) or {}).get("share_source") or shares.get("source") if row["production_share"] is not None else
                                          "none: no cited share for this row (data/ref/ew_area_share.json lacks it; run scripts/locate_crop_regions.py)")
        row["production_share_basis"] = ((us.get(r["id"]) or {}).get("basis") or ((shares.get("rows") or {}).get(r["id"]) or {}).get("share_basis") or shares.get("basis")) if row["production_share"] is not None else None
        row["country"], row["region"] = name_of(r["iso"]), REGION.get(r["iso"], "Other")
        # for the map: the point and a 2-degree box around it (an approximate marker area, not the region outline)
        row["geo"] = {"lat": r["lat"], "lon": r["lon"], "bbox": [r["lon"] - 1, r["lat"] - 1, r["lon"] + 1, r["lat"] + 1],
                      "bbox_note": "2-degree box around the grid point; not the growing-area outline"}
        row["stage_now"] = stage_at(row, today) or ("out of season" if row.get("season") else None)
        row["stages_next_6w"] = stages_between(row, today, today + timedelta(days=42))
        csp = _match_cs(cs_points, row)
        try:
            inds = weather_indicators(row, r, csp, today, horizon_to, ew.get("issued")) + satellite_indicators(row, sats, today, copies) \
                + other_indicators(row, eo, tr, pink, wfp, today)
            level, why, drivers, notes = decide(row, inds, today)
        except (KeyError, TypeError, ValueError, ZeroDivisionError, AttributeError) as e:
            # one malformed input record must not sink the table: this row shows No data and says why
            print(f"[WARN] early_warning: row {r.get('id')} failed: {type(e).__name__}: {e}")
            row["status"] = "error"
            row["error"] = f"{type(e).__name__}: {str(e)[:160]}"
            inds, level, why, drivers, notes = [], "none", [], [], []
        if not any(_computable(i) for i in inds):
            missing = []
            if not any(i["basis"] == "forecast" and _computable(i) for i in inds):
                missing.append("forecast (EC46 via ew_weather.json" + (" / crop_stress.json" if csp else "") + ")")
            if not any(i["basis"] == "observed" and _computable(i) for i in inds):
                missing.append("observed (ERA5 via ew_weather.json" + (" / crop_stress.json" if csp else "") + ")")
            for n in ("sat_vegetation", "sat_rain"):
                if not _sat_record((sats.get(n) or (None, {}))[0], row):
                    missing.append(f"{n}.json")
            row["missing_inputs"] = missing
            if level == "none":   # no reading is not the same as nothing fired
                level, why, drivers = "no_data", ["no weather or satellite reading for this row"], []
        nc = [i for i in inds if i["key"] == "sat_rain" and str(i.get("value_text") or "").startswith("not computed")]
        if nc:   # a rain reading that could not be computed is listed even when other readings exist
            row["missing_inputs"] = list(row.get("missing_inputs") or []) + [f"sat_rain: {nc[0]['value_text'][14:]}"]
        row["satellite"] = satellite_summary(inds)
        row.update(level=level, why=why, drivers=[i["key"] for i in drivers], indicators=inds, notes=notes,
                   what_would_change=(what_changes(level, inds, drivers) if level != "no_data"
                                      else ["No level can be set until a weather or satellite reading returns"]),
                   field_outlook_point=bool(csp))
        nxt = next((s for s in (row.get("season") or {}).get("stages") or [] if s["stage"] in CRITICAL and s["from"] > today.isoformat()), None)
        if nxt:
            row["next_critical"] = {"stage": nxt["stage"], "from": nxt["from"], "days": (date.fromisoformat(nxt["from"]) - today).days}
        sk = skill_rows.get(r["id"])
        row["skill"] = sk if sk else {"status": "not back-tested"}
        for i in inds:
            i.pop("near", None)
        out.append(row)
    # house style: plain hyphens only (upstream labels such as "Jun–Jul 2027" carry en dashes)
    out = json.loads(json.dumps(out, ensure_ascii=False).replace("\u2013", "-").replace("\u2014", "-").replace("\u2212", "-"))
    raw_counts = {k: sum(1 for x in out if x["level"] == k) for k in RANK}
    n_ok = len(out) - raw_counts["no_data"]
    cs, csm2, csp = load_cs()
    levels_from = apply_cs_levels(out, cs, csm2, csp)
    if not levels_from["used"]:
        print(f"[WARN] early_warning: {levels_from['reason']}")
    out.sort(key=lambda x: (RANK[x["level"]], x["iso"], x["crop"]))
    counts = {k: sum(1 for x in out if x["level"] == k) for k in RANK}
    if n_ok < MIN_OK_SHARE * n_expected:
        raise RuntimeError(f"only {n_ok} of {n_expected} rows have a weather or satellite reading "
                           f"(floor {MIN_OK_SHARE:.0%})")
    return {"as_of": today.isoformat(), "forecast_issued": ew.get("issued"), "horizon_to": ew.get("horizon_to"),
            "rows": out, "counts": counts, "counts_ew_raw": raw_counts, "levels_from": levels_from, "rules": RULES,
            "inputs": {"ew_weather": ewm.get("generated_at"), "crop_stress": csm.get("generated_at"),
                       "satellite": {n: (v[1].get("generated_at") if v[0] else None) for n, v in sats.items()}},
            "inputs_stale": inputs_stale, "inputs_kept_last_good_but_fresh": inputs_kept_fresh}


RANK = {k: n for n, k in enumerate(("alert", "warning", "monitor", "watch", "none", "winter_rest", "season_result", "not_in_season", "no_data"))}
CS_MAX_AGE_DAYS = 3
# what would change the public (crop-signal) level, from the crop-signal rules (scripts/build_crop_signals.RULES)
CS_NEXT = {
    "no_data": ["No level can be set until a vegetation or rain reading returns"],
    "not_in_season": ["The next level comes with the next planting"],
    "season_result": ["Closed until the next planting"],
    "winter_rest": ["Early sign if the season starts very dry or the ground is very wet", "Read as a growing crop again in spring"],
    "none": ["Early sign if one reading turns unusual for the place and the crop"],
    "watch": ["Raised risk if weak plants and a second kind of stress show together, or the tested chance of a poor harvest reaches 36% and 1.5 times the usual",
              "No flag after two readings back to normal"],
    "monitor": ["Warning if the next reading, about four weeks on, says the same", "Early sign after two better readings"],
    "warning": ["Alert if the tested chance of a poor harvest reaches 55% before the harvest starts", "Raised risk after two better readings"],
    "alert": ["Warning after two better readings"],
}


def apply_cs_levels(rows, cs, cs_meta, cs_problem) -> dict:
    """Overwrite each row's level, why and what_would_change with the crop-signal row of the same id; this table's
    own result stays as ew_level_raw / ew_why_raw / ew_what_would_change_raw. Returns data.levels_from:
      {"file", "used": true, "as_of", "generated_at", "rows_matched"}   levels are the crop-signal levels
      {"file", "used": false, "reason"}   crop_signals.json missing, older than CS_MAX_AGE_DAYS, kept or malformed, or
                                          no row matched: rows keep this table's own (fallback) rules, untouched."""
    if cs_problem or not isinstance(cs, dict) or not isinstance(cs.get("regions"), list):
        why = f"crop_signals.json {cs_problem or 'malformed (no regions list)'}"
        return {"file": "crop_signals.json", "used": False, "reason": why + "; levels are from the early-warning fallback rules"}
    by_id = {x.get("id"): x for x in cs["regions"] if isinstance(x, dict) and x.get("level") in RANK}
    if not any(r.get("id") in by_id for r in rows):
        return {"file": "crop_signals.json", "used": False,
                "reason": "no early-warning id has a crop-signal row; levels are from the early-warning fallback rules"}
    n = 0
    for r in rows:
        if "ew_level_raw" not in r:
            r["ew_level_raw"], r["ew_why_raw"] = r["level"], r.get("why") or []
            r["ew_what_would_change_raw"] = r.get("what_would_change") or []
        x = by_id.get(r["id"])
        if x:
            r["level"], r["why"] = x["level"], [x.get("reason") or ""]
            r["level_source"] = "crop_signals.json"
            n += 1
        else:   # no crop-signal row (no cited calendar there): no public level from this table's rules
            r["level"], r["why"] = "no_data", ["no crop-signal row for this area (no cited crop calendar), so no level is set"]
            r["level_source"] = "crop_signals.json (no row)"
        r["what_would_change"] = CS_NEXT[r["level"]]
    return {"file": "crop_signals.json", "used": True, "as_of": cs.get("as_of_date"),
            "generated_at": (cs_meta or {}).get("generated_at"), "rows_matched": n}


def load_cs():
    """(data, meta, problem) for crop_signals.json, with the same age rule as build(): a kept file within
    CS_MAX_AGE_DAYS is used."""
    cs, m, p = load_input("crop_signals.json", CS_MAX_AGE_DAYS)
    if p == "kept_last_good" and kept_but_fresh(m, CS_MAX_AGE_DAYS):
        p = None
    return cs, m, p


def sync_levels_from_crop_signals() -> dict:
    """Called by build_crop_signals.main() after it writes: give early_warning.json rows this run's crop-signal level.
    Edits data and counts in place (atomic write); _meta keeps its generated_at. Returns {"ok", "rows_matched",
    "problem"}; ok is False (and nothing is written) when either file is missing, kept or malformed, or no row matched."""
    path = DATA_DIR / OUT
    cs, csm, csp = load_cs()
    if csp:
        return {"ok": False, "rows_matched": 0, "problem": f"crop_signals.json {csp}"}
    try:
        env = json.loads(path.read_text())
    except (OSError, ValueError) as e:
        return {"ok": False, "rows_matched": 0, "problem": f"{OUT} unreadable ({type(e).__name__})"}
    if not isinstance(env, dict) or not isinstance(env.get("data"), dict) or not isinstance(env["data"].get("rows"), list):
        return {"ok": False, "rows_matched": 0, "problem": f"{OUT} malformed"}
    if (env.get("_meta") or {}).get("kept_last_good"):
        return {"ok": False, "rows_matched": 0, "problem": f"{OUT} is kept from an earlier run"}
    d = env["data"]
    lf = apply_cs_levels(d["rows"], cs, csm, None)
    if not lf["used"]:
        return {"ok": False, "rows_matched": 0, "problem": lf["reason"]}
    d["levels_from"] = lf
    d["rows"].sort(key=lambda x: (RANK[x["level"]], x["iso"], x["crop"]))
    d["counts"] = {k: sum(1 for x in d["rows"] if x["level"] == k) for k in RANK}
    env.setdefault("_meta", {})["levels_synced_at"] = datetime.now(timezone.utc).isoformat()
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(env, ensure_ascii=False, indent=2))
    os.replace(tmp, path)
    return {"ok": True, "rows_matched": lf["rows_matched"], "problem": None}


FEED_MAX_AGE_DAYS = 3   # build_alerts skips an early-warning table older than this


def feed_alerts(today: date | None = None) -> tuple[list[dict], set[str]]:
    """For build_alerts.py: one alert per Warning or Alert row, and the iso-crop-lat keys whose crop_stress alerts
    the row already covers (so the feed does not list the same signal twice)."""
    data, meta, prob = load_input(OUT, FEED_MAX_AGE_DAYS)
    if prob == "missing":
        return [], set()
    if prob or not isinstance(data, dict):   # build_alerts records these in feeds_skipped instead of listing old alerts
        raise ValueError(f"{OUT} {prob or 'not a table'}")
    alerts, keys = [], set()
    cs_levels = (data.get("levels_from") or {}).get("used")
    for r in data.get("rows") or []:
        # 2026-12-21: a crop_stress alert folds into this row only when the row carries a public level; at none or
        # no_data the row says nothing, so the crop_stress alert stands on its own
        if r.get("field_outlook_point") and r["level"] not in ("none", "no_data"):
            keys.add(f"{r['iso']}-{r['crop']}-{r['lat']}")
        if r["level"] not in ("alert", "warning"):
            continue
        fired = [i for i in r.get("indicators") or [] if i["key"] in (r.get("drivers") or []) and i.get("fired")]
        why = "; ".join(w for w in (r.get("why") or []) if w)
        if cs_levels and why:   # the public level and its reason both come from crop_signals.json
            detail = why
        else:
            ind = "; ".join(f"{i['label']}: {i['value_text']}" + (f" ({i['percentile_text']})" if i.get("percentile_text") else "") for i in fired[:3])
            detail = "; ".join(x for x in (ind, f"Rule: {why}" if why else "") if x) or "No indicator detail on record."
        detail = detail if detail.endswith(".") else detail + "."
        alerts.append(dict(id=f"ew-{r['id']}-{data['as_of']}",
                           # levels are set by observed readings; a forecast can only lift one, so the kind is observed
                           kind="observed",
                           severity="high" if r["level"] == "alert" else "watch", level=r["level"], iso=r["iso"], country=r.get("country"),
                           commodity=r["crop_label"], title=f"{r['level'].title()}: {r['crop_label']} in {r['area']}, {r.get('country') or r['iso']} ("
                                 + (r['stage_now'] if r['stage_now'] != 'out of season' else 'next: ' + ', then '.join(r.get('stages_next_6w') or ['out of season'])) + ")",
                           detail=detail[:600],
                           source=("FoodShield crop-signal level (observed NOAA VHI, CHIRPS, ERA5; rules in data/crop_signals.json)" if cs_levels
                                   else "FoodShield early-warning fallback rules (data/early_warning.json; crop_signals.json unavailable)"),
                           url=f"{SITE}/?tab=warning&ew={r['id']}", as_of=data["as_of"]))
    # keep only keys of rows the table rates (any level), so crop_stress alerts for them fold into the row
    return alerts, keys


def covered(alert: dict, keys: set[str]) -> bool:
    m = re.match(r"^(dry|wet|heat|obsdry|obsheat)-(.+)$", str(alert.get("id", "")))
    return bool(m) and m.group(2) in keys


def main() -> int:
    try:
        payload = build()
    except Exception as e:  # noqa: BLE001
        keep_last_good(OUT, f"early warning inputs unusable: {type(e).__name__}: {str(e)[:160]}")
    write_json(OUT, payload, status="ok",
               source="FoodShield rules over ew_weather.json, crop_stress.json, satellite feeds, enso_outlook.json, trade_restrictions.json, Pink Sheet, WFP prices",
               notes="Deterministic written rules (data.rules); every indicator carries source, as-of date and basis. No score, no LLM.")
    c = payload["counts"]
    print(f"[OK] early_warning: {len(payload['rows'])} rows: {c['alert']} alert, {c['warning']} warning, {c['monitor']} monitor, {c['watch']} watch, {c['none']} no flag, {c['no_data']} no data"
          + (f"; inputs dropped: {', '.join(x['input'] + ' (' + x['problem'] + ')' for x in payload['inputs_stale'])}" if payload["inputs_stale"] else ""))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
