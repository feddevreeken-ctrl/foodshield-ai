"""
build_crop_signals.py - one shared crop-signal table for every page (data/crop_signals.json). No network.

Regions: the early-warning rows (data/early_warning.json, which carry weather, soil and forecast indicators) plus the
wider list in scripts/_crop_regions.py (satellite feeds only). Per region: crop stage from a cited calendar, observed
signals (NOAA STAR vegetation health, CHIRPS rain, ERA5 soil and heat where the row has them), modelled signals (EC46
forecast, the site's El Niño fit, published El Niño effects) and the local price move (FAO FPMA). A level comes from
written rules (RULES below, shipped in data.rules), then rolls up per country x crop with area-share weights.

Honesty: every signal has basis (observed / modelled / published) and as_of. A level never rises on modelled or
published data alone. Missing inputs give "no_data", never a guess.
"""
from __future__ import annotations

import gzip
import json
import re
from datetime import date, datetime, timezone
from urllib.parse import quote

from _common import DATA_DIR, keep_last_good, load_input, write_json
import _crop_regions as CR
import refresh_ew_weather as EW

OUT = "crop_signals.json"
LEVELS = ["no_data", "none", "watch", "warning", "alert"]
RANK = {k: i for i, k in enumerate(LEVELS)}
CROP_KEY = {"corn": "maize"}                      # internal crop id -> public key
LABEL = {"corn": "maize", "palm_oil": "palm oil"}
FLOW_KEY = {"corn": "maize", "palm_oil": "palmoil", "sugarcane": "sugar", "cassava": "roots", "beans": "pulses"}
PINK = {"corn": "maize", "soybeans": "soybeans", "wheat": "wheat", "rice": "rice", "palm_oil": "palm_oil",
        "coffee": "coffee", "cocoa": "cocoa", "sugarcane": "sugar", "tea": "tea", "barley": "barley", "sorghum": "sorghum"}
PRICE_WORD = {"corn": ["maize", "corn"], "wheat": ["wheat", "bread"], "rice": ["rice"], "sorghum": ["sorghum"],
              "millet": ["millet"], "cassava": ["cassava", "gari"], "potatoes": ["potato"], "groundnuts": ["groundnut"],
              "barley": ["barley"], "soybeans": ["soy"], "sugarcane": ["sugar"], "palm_oil": ["palm"], "tea": ["tea"],
              "beans": ["beans"], "cotton": ["cotton"]}
PUB_WORD = {"corn": ["maize", "corn"], "soybeans": ["soy", "soybeans?"], "palm_oil": ["palm oil", "oil palm"],
            "groundnuts": ["groundnuts?", "peanuts?"], "sugarcane": ["sugar", "sugarcane"], "potatoes": ["potato(es)?"]}
CEREALS = {"corn", "wheat", "rice", "sorghum", "millet", "barley"}
STRIP = {"planting": "p", "growing": "g", "grain fill": "f", "harvest": "h", "off season": "o", "planting and harvest": "h"}
MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()
SENSITIVE = {"planting", "growing", "grain fill"}
DRY_NORMAL_MM = 15        # 30-day normal under 0.5 mm a day (refresh_sat_rain.ARID_MM_DAY): dry season, rain not scored
SIGNAL_MAX_DAYS = 21      # a vegetation or rain reading older than this counts as no reading
MAX_DROPPED_SHARE = 0.1   # validate_data fails when more regions than this lack a calendar
MAX_AGE = {"early_warning.json": 3, "sat_vegetation.json": 14, "sat_rain.json": 14, "enso_outlook.json": 14, "enso.json": 45, "enso_strengths.json": 45,
           "fpma_prices.json": 60, "worldbank_pink_sheet.json": 45}

RULES = """Stage: from the cited crop calendar. Planting = calendar planting months; growing = months between planting
  and harvest; grain fill = the last month before harvest (FoodShield rule: yield is set in the weeks before harvest);
  harvest = calendar harvest months; off season = the rest. Tree, ratoon and cassava crops are year-round (growing).
Observed signals score only at planting, growing and grain fill (stress only matters then):
  vegetation  NOAA STAR VHI moderate drought or worse (< 36) and at or below its 20th percentile for the week: 1;
              severe or worse (< 26): 2; VHI under 40 for 3+ weeks in a row while at or below its 30th percentile
              for the week: at least 1 (chronically low VHI that is normal for the place does not count). Not scored
              at planting.
  rain        CHIRPS 30-day SPI <= -1: 1, <= -1.5: 2; season rain 60% of normal or less after 6+ pentads: 1, 40% or
              less: 2. At harvest only excess rain counts (SPI >= +1.5: 1).
  soil        ERA5 root-zone soil drier than 90% of 1991-2020 for the week: 1, 95%: 2 (early-warning points only).
  heat        ERA5 heat-limit days above 90% of 1991-2020 seasons, at growing or grain fill: 1.
  price       FAO FPMA country median of staple retail series, where the crop is among them, up 30% or more on the
              year: watch on its own, any stage.
A vegetation or rain reading older than 21 days counts as no reading.
Modelled (EC46 forecast dry or heat, the site's El Niño fit at -5% or worse) and published El Niño effects never set a
  level alone. They lift a level by one step only where an observed signal already fired.
Levels: alert = observed score 4+ from 2+ signal families, or 3+ from 2+ families with modelled agreement;
  warning = observed score 2+, or 1 with modelled agreement; watch = observed score 1, or the price rule;
  none = readings present, nothing fired; no_data = no vegetation and no rain reading.
Country x crop: a level stands for the country when the regions at that level or worse hold 25% or more of the
  national crop area together (or the only region has no share); 10-25%: one step lower; under 10%: two steps lower,
  never below watch when a region fired. Shares are harvested-area shares (MIRCA2000, about 2000), not production."""


def _load(name):
    d, m, p = load_input(name, MAX_AGE.get(name))
    return (d, m, p)


def _num(x):
    return x if isinstance(x, (int, float)) and not isinstance(x, bool) else None


def _mlist(ms):
    if not ms:
        return ""
    if len(ms) == 12:
        return "all year"
    return MONTHS[ms[0] - 1] + ("" if len(ms) == 1 else "-" + MONTHS[ms[-1] - 1])


def calendar(cals, iso, crop, lat):
    """(calendar dict with source, perennial flag) or None when no cited calendar exists."""
    base = (cals.get(iso) or {}).get(crop) or {}
    cal = EW.calendar_for(cals, iso, crop, lat)
    if cal and cal.get("plant") and cal.get("harvest"):
        return {**cal, "perennial": False}
    if base.get("perennial") or (cal or {}).get("perennial") or crop in CR.YEAR_ROUND:
        note, url = CR.YEAR_ROUND.get(crop, ((cal or {}).get("note"), None))
        return {"perennial": True, "harvest": base.get("harvest") or [], "source": base.get("source") or url,
                "note": base.get("note") or note}
    return None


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


def sig_vhi(rid, iso, veg, cache, today):
    rec = ((veg or {}).get("regions") or {}).get(rid)
    scope = "province"
    if rec is None:
        rec = ((veg or {}).get("countries") or {}).get(iso)
        scope = "country"
        if rec:
            rec = dict(rec, series_key=f"{iso}:0")
    elif str(rec.get("series_key", "")).endswith(":0"):
        scope = "country"
    if veg is None:
        return {"basis": "no_data", "note": "vegetation feed (sat_vegetation.json) missing or stale this run"}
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
        return {"basis": "no_data", "note": "no CHIRPS reading for this region yet"}
    if _stale(rec.get("as_of"), today):
        return {"basis": "no_data", "note": f"newest CHIRPS reading ({rec.get('as_of')}) is older than {SIGNAL_MAX_DAYS} days"}
    se = rec.get("season") or {}
    mm = nmm = None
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
                    "label": "dry season", "dry_season": True, "mm_30d": d30["mm"], "normal_mm_30d": d30["normal_mm"],
                    "note": "normal under 15 mm in 30 days (dry season): no percent of normal or SPI, not scored",
                    "as_of": rec.get("as_of"), "basis": "observed",
                    "source": "CHIRPS v3 (satellite and gauge)", "url": rec.get("source_url")}
        return {"basis": "no_data", "note": "CHIRPS record has no SPI and no percent of normal"}
    return {"pct_of_normal": pct, "window": window, "mm": mm, "normal_mm": nmm, "spi_30d": rec.get("spi_30d"), "class": rec.get("class"),
            "label": rec.get("class_label"), "d90_pct_of_normal": (100 + rec["d90_anom_pct"]) if _num(rec.get("d90_anom_pct")) is not None else None,
            "season_pentads": se.get("pentads"), "as_of": rec.get("as_of"), "basis": "observed",
            "source": "CHIRPS v3 (satellite and gauge)", "url": rec.get("source_url")}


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


def sig_enso(iso, crop, eo, pub, eo_asof, pub_asof):
    for r in (eo or {}).get("rows_all") or []:
        if r.get("iso") == iso and r.get("crop") == crop and r.get("status") == "shown":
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


def _plain(t):
    """Plain hyphens only on the page (owner rule): en/em dash and U+2212 become '-'."""
    return re.sub("[\u2012-\u2015\u2212]", "-", t) if isinstance(t, str) else t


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
        if (r.get("iso") == iso and r.get("crop") == crop and _num(r.get("change_pct_observed")) is not None
                and (not next_h or str(r.get("harvest") or "")[-4:] == str(next_h)[-4:])):   # same harvest year only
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


def score(st, sig):
    """Observed families -> points, modelled agreement flag, price flag."""
    fam = {}
    v, r = sig["vhi"], sig["rain"]
    if st in ("growing", "grain fill") and v.get("basis") == "observed":
        p = 0
        vv = v.get("value_raw", v["value"])
        if vv < 26:
            p = 2
        elif vv < 36 and (v.get("pct") is None or v["pct"] <= 20):
            p = 1
        if (v.get("weeks_stressed") or 0) >= 3 and v.get("pct") is not None and v["pct"] <= 30:
            p = max(p, 1)
        if p:
            fam["veg"] = p
    if r.get("basis") == "observed":
        p = 0
        if st in SENSITIVE:
            spi, pc = _num(r.get("spi_30d")), _num(r.get("pct_of_normal")) if r["window"] != "last 30 days" else None
            if spi is not None:
                p = 2 if spi <= -1.5 else 1 if spi <= -1 else 0
            if pc is not None:
                p = max(p, 2 if pc <= 40 else 1 if pc <= 60 else 0)
        elif st == "harvest" and (_num(r.get("spi_30d")) or 0) >= 1.5:
            p = 1
        if p:
            fam["rain"] = p
    s = sig["soil"]
    if s.get("basis") == "observed" and s.get("fired") and (
            (st in SENSITIVE and s.get("direction") == "dry") or (st == "harvest" and s.get("direction") == "wet")):
        fam["soil"] = 2 if s.get("strong") else 1
    h = sig["heat"]
    if h.get("basis") == "observed" and h.get("fired") and st in ("growing", "grain fill"):
        fam["heat"] = 1
    fc, en = sig.get("forecast") or {}, sig.get("enso")
    modelled = st in SENSITIVE and (any((fc.get(k) or {}).get("fired") for k in ("dry", "heat")) or
                                    bool(en and _num(en.get("change_pct")) is not None and en["change_pct"] <= -5))
    pr = sig.get("price")
    return fam, modelled, bool(pr and pr["change_pct"] >= 30)


def _no_reading(x):
    """No scorable reading: no data, or a dry-season rain total (shown, never scored)."""
    return x.get("basis") == "no_data" or bool(x.get("dry_season"))


def level_of(st, sig, fam, modelled, price_hit):
    if _no_reading(sig["vhi"]) and _no_reading(sig["rain"]):
        return "watch" if price_hit else "no_data"
    total, n = sum(fam.values()), len(fam)
    if (total >= 4 and n >= 2) or (total >= 3 and n >= 2 and modelled):
        return "alert"
    if total >= 2 or (total >= 1 and modelled):
        return "warning"
    if total >= 1 or price_hit:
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


def _rain_text(r, st=None):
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
        t += ", not scored when wet outside harvest"
    elif pct < 100 and st == "harvest":
        t += ", not scored at harvest (only excess rain counts then)"
    elif thirty and spi is not None and abs(spi) < 1:
        t += f", {'still ' if pct < 100 else ''}within the usual range for this time of year (30-day SPI {spi:+.1f})"
    elif not thirty and pct < 100:
        t += f", above the 60% line that sets a level" + (f" (30-day SPI {spi:+.1f})" if spi is not None else "")
    elif spi is not None:
        t += f" (30-day SPI {spi:+.1f})"
    return t


def notable(sig, fam, st):
    """Notable readings that did not set the level (their family did not score), as reason phrases, each saying why
    it did not score. A national fallback VHI is left out: it is not this region's reading (the page says so once per
    report). Off season the caller says "not scored" once for all of them."""
    out, v, r = [], sig["vhi"], sig["rain"]
    off = st == "off season"
    if "rain" not in fam and r.get("basis") == "observed" and not r.get("dry_season"):
        pct = _num(r.get("pct_of_normal"))
        gap = abs(r["mm"] - r["normal_mm"]) if _num(r.get("mm")) is not None and _num(r.get("normal_mm")) is not None else None
        if pct is not None and (pct < NOTABLE_RAIN_LOW or pct > NOTABLE_RAIN_HIGH) and (gap is None or gap >= NOTABLE_RAIN_MM):
            out.append(_rain_text(r, None if off else st))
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
                   else ", wet soil counts only at harvest" if d == "wet" else ", only wet soil counts at harvest" if st == "harvest"
                   else ", under the scoring thresholds")
            out.append(f"{word} {x['value_text']}{why}")
    if "veg" not in fam and v.get("basis") == "observed" and v.get("basis_scope") == "national" and (v.get("weeks_stressed") or 0) >= NOTABLE_WEEKS:
        out.append(f"national vegetation average stressed {v['weeks_stressed']} weeks (not this region's own reading)")
    return out


def reason(crop, st, sig, fam, lvl, harvest, modelled=False):
    cw, bits = LABEL.get(crop, crop), []
    v, r = sig["vhi"], sig["rain"]
    if "veg" in fam:
        wk = v.get("weeks_stressed") or 0
        who = "National vegetation average" if v.get("basis_scope") == "national" else "Vegetation"
        bits.append(f"{who} stressed (VHI under 40) for {wk} weeks during {st}" if wk >= 2 else f"{who}: {v.get('label')} (VHI {v['value']}) during {st}")
    if "rain" in fam:
        if r.get("pct_of_normal") is not None and r["window"] != "last 30 days":
            bits.append(f"rain {round(100 - r['pct_of_normal'])}% below normal {r['window']}" if r["pct_of_normal"] < 100 else f"rain {round(r['pct_of_normal'])}% of normal {r['window']}, wet at harvest")
        else:
            bits.append(f"30-day rain {r.get('label')} (SPI {r.get('spi_30d')})")
    if "soil" in fam:
        bits.append(f"root-zone soil {sig['soil'].get('direction')} ({sig['soil'].get('value_text')})")
    if "heat" in fam:
        bits.append("more heat-limit days than 90% of past seasons")
    pr = sig.get("price")
    if pr and pr["change_pct"] >= 30:
        bits.append(f"local staple prices up {round(pr['change_pct'])}% on the year (FPMA median incl. {cw})")
    en = sig.get("enso")
    if en and _num(en.get("change_pct")) is not None and en["change_pct"] <= -5:
        scope = " (all cereals)" if en.get("match") == "cereals" else ""
        note = "adds weight" if (fam and modelled) else "not scored at this stage" if st not in SENSITIVE else "does not set the level alone"
        bits.append(f"El Niño {en['basis']} effect{scope} {en['change_pct']}% ({note})")
    nb = notable(sig, fam, st)
    if st == "off season":
        bits = (["Off season, not scored: " + nb[0]] + nb[1:] if nb else ["Off season"]) + bits
    else:
        bits += nb
    if lvl == "no_data":
        bits.append("No vegetation or rain reading for this region")
    elif lvl in ("none", "watch") and (_no_reading(v) or _no_reading(r)) and st != "off season":
        bits.append(f"no {'vegetation' if _no_reading(v) else 'scored rain'} reading, so this rests on one signal")
    elif not bits:
        bits.append(f"No stress signal in this region's own readings during {st}" if v.get("basis_scope") == "national"
                    else f"No stress signal during {st}")
    s = "; ".join(bits)
    s = s[0].upper() + s[1:]
    return s + (f"; {cw} harvest {harvest}." if harvest else ".")


def as_of_text(sig):
    ds = [x.get("as_of") for x in (sig["vhi"], sig["rain"]) if x.get("as_of")]
    return max(ds) if ds else None


def main() -> int:
    today = datetime.now(timezone.utc).date()
    ew, ewm, ewp = _load("early_warning.json")
    veg, vegm, vegp = _load("sat_vegetation.json")
    rain, rainm, rainp = _load("sat_rain.json")
    if vegp and rainp:
        keep_last_good(OUT, f"sat_vegetation.json {vegp} and sat_rain.json {rainp}: no observed crop signal")
    eo, eom, eop = _load("enso_outlook.json")
    pub, pubm, pubp = load_input("enso_published_effects.json")
    enso, _em, _ep = _load("enso.json")
    strengths, _sm, _sp = _load("enso_strengths.json")
    ens_state = None if (_ep or _sp) else enso_state(enso, strengths)   # a stale ENSO file gives no clause
    fpma, fpmam, fpp = _load("fpma_prices.json")
    pink, pinkm, pkp = _load("worldbank_pink_sheet.json")
    problems = {n: p for n, p in (("early_warning.json", ewp), ("sat_vegetation.json", vegp), ("sat_rain.json", rainp),
                                  ("enso_outlook.json", eop), ("enso_published_effects.json", pubp),
                                  ("fpma_prices.json", fpp), ("worldbank_pink_sheet.json", pkp),
                                  ("enso.json", _ep), ("enso_strengths.json", _sp)) if p}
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
    shares = json.loads((DATA_DIR / "ref" / "ew_area_share.json").read_text()).get("rows", {})
    placed_share = {r["id"]: r.get("share") for r in CR.PLACED_ROWS}
    share_src = "MIRCA2000 v1.1 harvested area (Portmann, Siebert and Doell 2010, doi:10.1029/2008GB003435) inside the 2-degree box; area, not production"
    try:
        with gzip.open(DATA_DIR / "ref" / "sat_vhp_history.json.gz", "rt", encoding="utf-8") as fh:
            vcache = json.load(fh).get("series", {})
    except (OSError, ValueError) as e:
        print(f"[WARN] crop_signals: VHI history cache unreadable ({e}); weeks_stressed is 0")
        problems["ref/sat_vhp_history.json.gz"] = "unreadable (weeks_stressed is 0)"
        vcache = {}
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
    seen = {s[0] for s in src}
    src += [t[:6] for t in CR.REGIONS if t[0] not in seen]

    regions, dropped = [], []
    eo_asof = str(eom.get("generated_at", ""))[:10] or None
    pub_asof = str(pubm.get("reviewed_at") or pubm.get("generated_at", ""))[:10] or None
    for rid, iso, crop, area, lat, lon in src:
        cal = calendar(cals, iso, crop, lat)
        if not cal:
            print(f"[WARN] crop_signals: {rid} ({iso} {crop}) dropped: no cited crop calendar")
            dropped.append({"id": rid, "reason": "no cited crop calendar"})
            continue
        st, raw, season = stage(cal, today)
        ewr = ew_rows.get(rid)
        ewprob = ewp if rid in {p[0] for p in EW.EW_POINTS} else None
        sig = {"vhi": sig_vhi(rid, iso, veg, vcache, today), "rain": sig_rain(rid, rain, today),
               "soil": sig_from_ew(ewr, "soil", "root-zone soil (ERA5)", "ERA5 reanalysis via Open-Meteo", ewprob),
               "heat": sig_from_ew(ewr, "obs_heat", "season heat days (ERA5)", "ERA5 reanalysis via Open-Meteo", ewprob),
               "forecast": sig_forecast(ewr), "enso": sig_enso(iso, crop, eo, pub, eo_asof, pub_asof),
               "price": sig_price(iso, crop, fpma)}
        fam, modelled, price_hit = score(st, sig)
        lvl = level_of(st, sig, fam, modelled, price_hit)
        harvest = next_harvest(cal, today, season)
        sh = (shares.get(rid) or {}).get("share")
        sh_basis, sh_src = "harvested area, MIRCA2000 (about 2000)", share_src
        if _num(sh) is None and rid in placed_share:   # method-placed rows: share of the admin-1 unit (locate_crop_regions.py)
            sh = placed_share[rid]
            sh_basis = "harvested area in the admin-1 unit, MIRCA2000 (about 2000)"
            sh_src = share_src.replace("inside the 2-degree box", "inside the admin-1 unit (Natural Earth 1:10m)")
        regions.append({
            "id": rid, "iso": iso, "country": names.get(iso) or iso, "crop": CROP_KEY.get(crop, crop),
            "crop_label": LABEL.get(crop, crop), "area": area, "place": place(area, crop), "lat": lat, "lon": lon,
            "share_of_national": round(sh * 100, 1) if _num(sh) is not None else None,
            "share_basis": sh_basis if _num(sh) is not None else None,
            "share_source": sh_src if _num(sh) is not None else "no cited share for this region",
            "stage": st, "stage_raw": raw, "perennial": cal["perennial"], "harvest_months": cal.get("harvest") or [],
            "next_harvest": harvest, "calendar_source": cal.get("source"), "level": lvl,
            # 2026-12-16: the public stage at mid-month for Jan..Dec of this year, by the same rule as "stage" (one
            # letter each: p planting, g growing, f grain fill, h harvest, o off season), for the season strip.
            "outlook": {"enso": sig_outlook(iso, crop, eo, pub, eo_asof, pub_asof, harvest), "enso_state": ens_state},
            "season_strip": "".join(STRIP.get(stage(cal, date(today.year, m, 15))[0], "o") for m in range(1, 13)),
            "score": {"observed": sum(fam.values()), "families": sorted(fam), "modelled_agrees": modelled, "price": price_hit},
            "signals": sig, "reason": reason(crop, st, sig, fam, lvl, harvest, modelled), "as_of": as_of_text(sig),
            "early_warning_row": rid in ew_rows,
            # 2026-12-16: the region view of this crop in this region (an id, not a place name the page cannot resolve)
            "report_href": "?tab=map&region=" + quote(rid),
        })
    if not regions:
        keep_last_good(OUT, "no region resolved")

    country_crops = rollup(regions, flows)
    crops = crop_summary(regions, country_crops, pink, pinkm)
    as_of = {"vhi": (veg or {}).get("data_date"), "rain": (rain or {}).get("as_of"),
             "soil": str(ewm.get("generated_at", ""))[:10] or None if not ewp else None,
             "prices": max((v.get("latest_month") or "" for v in (fpma or {}).values() if isinstance(v, dict)), default=None),
             "enso": eo_asof if eo else None}
    counts = {k: sum(r["level"] == k for r in regions) for k in LEVELS}
    write_json(OUT, _plain({"as_of_date": today.isoformat(), "regions": regions, "country_crops": country_crops, "crops": crops,
                            "counts": counts, "rules": RULES, "dropped": dropped,
                            "unmonitored": unmonitored(cals, regions)}),
               source="FoodShield rules over sat_vegetation.json (NOAA STAR VHI), sat_rain.json (CHIRPS), early_warning.json (ERA5, EC46), enso_outlook.json, enso_published_effects.json, fpma_prices.json, Pink Sheet, commodity_flows.json; calendars data/crop_calendars.json",
               notes="Observed, modelled and published inputs are labelled per signal with an as-of date. A level never rises on modelled or published data alone.",
               status="partial" if problems else "ok",
               meta={"sources": ["NOAA STAR Vegetation Health", "CHIRPS v3", "ERA5 via Open-Meteo", "ECMWF EC46 via Open-Meteo",
                                 "FoodShield El Niño model", "Published El Niño effects (data/enso_published_effects.json)",
                                 "FAO GIEWS FPMA", "World Bank Pink Sheet", "USDA PSD / commodity_flows.json",
                                 "USDA FAS IPAD crop calendars (Wayback)", "MIRCA2000"],
                     "as_of": as_of, "input_problems": problems, "dropped": len(dropped)}, compact=True)
    print(f"[OK] crop_signals: {len(regions)} regions, {len(country_crops)} countries, levels {counts}; dropped {len(dropped)}")
    return 0


_DASH = str.maketrans({"\u2013": "-", "\u2014": "-", "\u2212": "-"})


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


def _down(lvl, steps, fired):
    i = max(RANK[lvl] - steps, RANK["watch"] if fired else RANK["none"])
    return LEVELS[min(i, RANK[lvl])]


def rollup(regions, flows):
    out = {}
    groups = {}
    for r in regions:
        groups.setdefault((r["iso"], r["crop"]), []).append(r)
    for (iso, crop), rs in sorted(groups.items()):
        best, best_r = "no_data", None
        for r in rs:
            # area held by the regions at this level or worse (shares of separate boxes, summed)
            sh = sum(x["share_of_national"] or 0 for x in rs if RANK[x["level"]] >= RANK[r["level"]]) \
                if r["share_of_national"] is not None else None
            fired = RANK[r["level"]] >= RANK["watch"]
            if sh is None:
                lv = r["level"] if len(rs) == 1 else _down(r["level"], 1, fired)
            else:
                lv = r["level"] if sh >= 25 else _down(r["level"], 1 if sh >= 10 else 2, fired)
            if r["level"] == "no_data":
                lv = "no_data"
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
            "crop": crop, "crop_label": best_r["crop_label"], "level": best, "regions": [r["id"] for r in rs],
            "share_covered": round(min(sum(known), 100), 1) if known else None,
            "share_unknown_regions": len(rs) - len(known), "reason": rsn,
            "harvest_months": best_r["harvest_months"], "next_harvest": best_r["next_harvest"],
            "as_of": best_r["as_of"],
            "regions_with_data": sum(r["level"] != "no_data" for r in rs), "driver": best_r["id"],
            "basis_mix": sorted({s.get("basis") for r in rs for s in r["signals"].values() if isinstance(s, dict) and s.get("basis") not in (None, "no_data")}),
            "trade": trade(iso, raw, flows),
            "links": {"country": f"?tab=country&country={iso}", "ew": f"?tab=earlywarning#ew-{best_r['id']}",
                      "satellite": best_r["report_href"], "elnino": f"?tab=elnino&sub=ensoharvest&h={hk}",
                      "elnino_has_pair": bool(best_r["signals"].get("enso")),
                      "commodity": f"?tab=commodities&commodity={FLOW_KEY.get(raw, raw)}"},
        })
    for iso in out:
        out[iso].sort(key=lambda x: -RANK[x["level"]])
    return out


def trade(iso, crop, flows):
    c = flows.get(FLOW_KEY.get(crop, crop)) or {}
    bal = c.get("balances") or {}
    b = bal.get(iso)
    if not isinstance(b, dict):
        return None
    tot = sum((_num(x.get("exp")) or 0) for k, x in bal.items() if isinstance(x, dict) and len(k) == 3)
    exp, imp, cons = _num(b.get("exp")), _num(b.get("imp")), _num(b.get("cons"))
    return {"exports_share": round(100 * exp / tot, 1) if exp is not None and tot else None,
            "imports_dependency": round(100 * imp / cons, 1) if imp is not None and cons else None,
            "exports_kt": exp, "imports_kt": imp, "year": b.get("year"), "unit": c.get("unit", "kt"),
            "source": b.get("src"), "basis": "published",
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
