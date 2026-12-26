"""Market briefs per crop and per region -> data/market_briefs.json.

Every number is read from a feed the repo collects (or from the cached upstream files in data/ref/, see
_market_inputs.py) and carries its source and as-of date. Drivers come from the written rules in RULES; the
"balance of drivers" is a count of rules that fired, not a forecast. FoodShield's El Niño price model has no
out-of-sample skill (enso_price_outlook.json model_status), so this file carries no price forecast.

Run: python scripts/build_market_briefs.py   (cron, scripts/run_all.py, after Early warning)
"""
import json
import os
import statistics
from datetime import date, datetime, timezone

import _market_inputs as MI
from _common import DATA_DIR, keep_last_good, load_input
from _market_rules import RULES, crop_drivers, region_rows

OUT = "market_briefs.json"
PSD_SRC = "USDA PSD bulk file"
PINK_SRC = "World Bank Pink Sheet, monthly"

# key -> label, Pink Sheet series, PSD key (or None), early-warning crop, restriction match words, El Niño crop,
#        trade-matrix key (FAOSTAT), tm_staples key, fertilizer-relevant
CROPS = {
    "wheat":       dict(label="Wheat", pink="wheat", psd="wheat", ew="wheat", restr=("wheat",), enso="wheat", tm="wheat", tms="wheat", fert=True),
    "maize":       dict(label="Maize", pink="maize", psd="maize", ew="corn", restr=("maize", "corn"), enso="corn", tm="maize", tms="maize", fert=True),
    "rice":        dict(label="Rice", pink="rice", psd="rice", ew="rice", restr=("rice",), enso="rice", tm="rice", tms="rice", fert=True),
    "soybeans":    dict(label="Soybeans", pink="soybeans", psd="soybeans", ew="soybeans", restr=("soybean",), enso="soybeans", tm="soybeans", tms="soybeans", fert=False),
    "palm_oil":    dict(label="Palm oil", pink="palm_oil", psd="palm_oil", ew="palm_oil", restr=("palm",), enso=None, tm="palmoil", tms="palmoil", fert=False),
    "soybean_oil": dict(label="Soybean oil", pink="soybean_oil", psd="soybean_oil", ew=None, restr=("soybean oil", "vegetable oil"), enso=None, tm="vegoils", tms="vegoils", fert=False),
    "sugar":       dict(label="Sugar", pink="sugar", psd="sugar", ew="sugarcane", restr=("sugar",), enso=None, tm="sugar", tms="sugar", fert=False),
    "coffee":      dict(label="Coffee", pink="coffee", psd="coffee", ew="coffee", restr=("coffee",), enso=None, tm="coffee", tms=None, fert=False),
    "cocoa":       dict(label="Cocoa", pink="cocoa", psd=None, ew="cocoa", restr=("cocoa",), enso=None, tm="cocoa", tms=None, fert=False),
    # 2026-12-14 (owner: "add more crop data throughout"): every crop with a live Pink Sheet series. Barley and sorghum
    # are left out: their Pink Sheet columns end in 2020-08. Orange is left out: USDA PSD covers selected countries only
    # and FAOSTAT's trade matrix here has citrus, not orange, so there is no honest exporter base.
    "coffee_robusta": dict(label="Robusta coffee", pink="coffee_robusta", psd="coffee", ew="coffee", restr=("coffee",), enso=None, tm="coffee", tms=None, fert=False),
    "tea":         dict(label="Tea", pink="tea", psd=None, ew=None, restr=("tea",), enso=None, tm="tea", tms=None, fert=False),
    "cotton":      dict(label="Cotton", pink="cotton", psd="cotton", ew="cotton", restr=("cotton",), enso=None, tm=None, tms=None, fert=False),
    "groundnuts":  dict(label="Groundnuts", pink="groundnuts", psd="groundnuts", ew="groundnuts", restr=("groundnut", "peanut"), enso=None, tm="groundnuts", tms=None, fert=False),
    "rapeseed_oil": dict(label="Rapeseed oil", pink="rapeseed_oil", psd="rapeseed_oil", ew=None, restr=("rapeseed", "canola", "vegetable oil"), enso=None, tm="vegoils", tms=None, fert=False),
    "sunflower_oil": dict(label="Sunflower oil", pink="sunflower_oil", psd="sunflower_oil", ew=None, restr=("sunflower", "vegetable oil"), enso=None, tm="vegoils", tms=None, fert=False),
    "groundnut_oil": dict(label="Groundnut oil", pink="groundnut_oil", psd="groundnut_oil", ew=None, restr=("groundnut oil", "peanut oil", "vegetable oil"), enso=None, tm="vegoils", tms=None, fert=False),
}
N_CROPS = len(CROPS)
MIN_OK_CROPS = N_CROPS - 4   # floor (12 of 16): more than four crops failing is an input problem, not a quiet gap
# inputs whose absence must show as "unavailable" on the page, not as "none": file -> blocks it feeds
REQUIRED = {
    "early_warning.json": "early-warning Alerts and Warnings",
    "trade_restrictions.json": "export restrictions",
    "enso_outlook.json": "El Niño harvest model",
    "trade_matrix.json": "FAOSTAT exporter shares",
}
EU = {"AUT", "BEL", "BGR", "HRV", "CYP", "CZE", "DNK", "EST", "FIN", "FRA", "DEU", "GRC", "HUN", "IRL", "ITA", "LVA",
      "LTU", "LUX", "MLT", "NLD", "POL", "PRT", "ROU", "SVK", "SVN", "ESP", "SWE"}


def _load(name):
    try:
        return json.loads((DATA_DIR / name).read_text())
    except (OSError, ValueError):
        return {}


def _d(name):
    return _load(name).get("data") or {}


def _required(name, unavailable):
    """Data of a required input, or an empty value with unavailable[name] = reason when the file is missing,
    unreadable, kept from an earlier run (kept_last_good) or empty."""
    data, meta, problem = load_input(name)
    if problem is None and not data:
        problem = "empty"
    if problem:
        why = {"kept_last_good": f"kept from an earlier run ({((meta.get('kept_last_good') or {}).get('reason') or '')[:120]})",
               "missing": "file missing", "unreadable": "file unreadable", "empty": "no rows"}.get(problem, problem)
        unavailable[name] = f"{REQUIRED[name]} unavailable: {name} {why}"
        return None
    return data


def _asof(name):
    return ((_load(name).get("_meta") or {}).get("generated_at") or "")[:10]


def _pct(a, b):
    return round((a / b - 1) * 100, 1) if a is not None and b not in (None, 0) else None


def _mt(kt):
    """Signed volume in MT from thousand tonnes: "-8.2 million MT", "-850,000 MT"."""
    return f"{kt / 1000:+,.1f} million MT" if abs(kt) >= 1000 else f"{round(kt) * 1000:+,} MT"


def _my(m):
    m = int(m)
    return f"{m}/{str(m + 1)[2:]}"


def _month_back(ym, n):
    y, m = map(int, ym.split("-"))
    k = y * 12 + m - 1 - n
    return f"{k // 12:04d}-{k % 12 + 1:02d}"


# --------------------------------------------------------------------------------------------- price block
def price_block(series, cpi, cpi_month):
    pts = series.get("points") or []
    if not pts:
        raise ValueError(f"{series.get('label')}: no monthly points")
    by = dict(pts)
    m, v = pts[-1]
    win = [x for (mm, x) in pts if mm > _month_back(m, 120)]
    q = statistics.quantiles(win, n=10)
    pct = round(100 * sum(1 for x in win if x <= v) / len(win))
    out = {
        "series": series.get("label"), "unit": (series.get("unit") or "").strip("()"), "month": m, "value": v,
        "change_1m_pct": _pct(v, by.get(_month_back(m, 1))), "change_3m_pct": _pct(v, by.get(_month_back(m, 3))),
        "change_12m_pct": _pct(v, by.get(_month_back(m, 12))), "value_12m_ago": by.get(_month_back(m, 12)),
        "percentile_10y": pct, "n_months": len(win), "window": [_month_back(m, 119), m],
        "min_10y": min(win), "max_10y": max(win), "p10_10y": round(q[0], 4), "p50_10y": round(q[4], 4),
        "p90_10y": round(q[8], 4),
        "history": [[mm, x] for (mm, x) in pts if mm > _month_back(m, 120)],
        "basis": "nominal US dollars", "source": PINK_SRC, "as_of": m,
    }
    if cpi:
        base = cpi.get(m) or cpi.get(cpi_month)
        real = [x * base / cpi[mm] for (mm, x) in pts if mm > _month_back(m, 120) and mm in cpi]
        if len(real) >= 110 and base:
            rv = v * base / (cpi.get(m) or base)
            out["real"] = {
                "percentile_10y": round(100 * sum(1 for x in real if x <= rv + 1e-9) / len(real)),
                "max_10y_in_today_dollars": round(max(real), 3),
                "note": (f"Deflated by US CPI (FRED CPIAUCSL, latest {cpi_month}) to {m} dollars."
                         + ("" if m in cpi else f" CPI for {m} not yet published; {cpi_month} CPI used for it.")),
            }
    return out


# --------------------------------------------------------------------------------------------- supply/demand
def balance_block(psd, snaps, crop_key, vintage):
    cur = psd["current_my"]
    ys = psd["years"]
    stu = lambda y: round(100 * y["ending_stocks"] / y["consumption"], 1) if y.get("consumption") else None
    now = ys[str(cur)]
    prev5 = [stu(ys[str(cur - k)]) for k in range(1, 6) if str(cur - k) in ys]
    prev5 = [x for x in prev5 if x is not None]
    out = {
        "marketing_year": _my(cur), "my": cur, "unit": "1000 t",
        "production": now["production"], "consumption": now["consumption"], "ending_stocks": now["ending_stocks"],
        "exports": now["exports"], "stocks_to_use_pct": stu(now),
        "stocks_to_use_5y_avg_pct": round(sum(prev5) / len(prev5), 1) if len(prev5) == 5 else None,
        "years_in_avg": [_my(cur - k) for k in range(5, 0, -1)],
        "history": [{"my": _my(int(m)), "stocks_to_use_pct": stu(y), "production": y["production"]}
                    for m, y in sorted(ys.items()) if int(m) >= cur - 5],
        "basis": f"USDA estimate; {_my(cur)} is a USDA projection. World = sum of all country rows in the bulk file.",
        "source": PSD_SRC, "as_of": vintage,
    }
    if crop_key == "coffee":
        out["basis"] += " Converted from 60-kg bags; one balance for Arabica and Robusta together."
    if crop_key == "cotton":
        out["basis"] += " Converted from 480-lb bales."
    rows = (snaps.get("crops") or {}).get(crop_key) or []
    older = [r for r in rows if r["vintage"] < vintage and str(cur) in r["years"]]
    if older and stu(now) is not None and stu(older[-1]["years"][str(cur)]) is not None:
        o = older[-1]["years"][str(cur)]
        out["revision"] = {
            "vs_vintage": older[-1]["vintage"],
            "production_change": round(now["production"] - o["production"], 1),
            "ending_stocks_change": round(now["ending_stocks"] - o["ending_stocks"], 1),
            "stocks_to_use_change_pts": round(stu(now) - stu(o), 2),
        }
    else:
        out["revision"] = None
        out["revision_note"] = (f"FoodShield started keeping USDA vintages on {snaps.get('started', vintage)}; "
                                "the change against the previous USDA month shows from the next release.")
    return out


# --------------------------------------------------------------------------------------------- exporters
def exporter_block(crop_key, meta, psd, tm, ew_rows, restr, enso_rows, names, unavailable=None):
    unavailable = unavailable or {}
    if psd:
        rows = [r for r in psd["countries"] if r["exports"] > 0]
        world = sum(r["exports"] for r in rows)
        src, basis, as_of = PSD_SRC, f"USDA {_my(psd['current_my'])} exports, all countries", None
        exp = [{"iso": r["iso"] or r["code"], "name": r["name"], "exports_kt": r["exports"]} for r in rows]
    else:
        t = (tm or {}).get(meta["tm"]) or {}
        world = (t.get("world_t") or 0) / 1000
        exp = [{"iso": r["iso"], "name": names.get(r["iso"], r["iso"]), "exports_kt": round(r["t"] / 1000, 1)}
               for r in t.get("top_exporters", [])]
        src = "FAOSTAT detailed trade matrix"
        basis = f"FAOSTAT {t.get('year')} trade, 12 largest exporters (HHI is a lower bound)"
    for r in exp:
        r["share_pct"] = round(100 * r["exports_kt"] / world, 1) if world else None
    exp.sort(key=lambda r: -r["exports_kt"])
    shares = [r["share_pct"] or 0 for r in exp]
    conc = {"top3_share_pct": round(sum(shares[:3]), 1), "hhi": round(sum(s * s for s in shares)),
            "world_exports_kt": round(world, 1), "top": exp[:8], "basis": basis, "source": src}
    if not psd and "trade_matrix.json" in unavailable:
        conc.update(unavailable=True, reason=unavailable["trade_matrix.json"])

    flags = {}

    def flag(iso, item):
        iso = "EU" if iso in EU and any(r["iso"] == "EU" for r in exp) else iso
        flags.setdefault(iso, []).append(item)

    rated = {}
    for r in ew_rows:
        if meta["ew"] and r.get("crop") == meta["ew"] and r.get("level") != "no_data":
            rated[r["iso"]] = rated.get(r["iso"], 0) + 1
    for r in ew_rows:
        if meta["ew"] and r.get("crop") == meta["ew"] and r.get("level") in ("alert", "warning"):
            n = rated.get(r["iso"], 1)
            flag(r["iso"], {"type": "early_warning", "level": r["level"], "id": r["id"], "area": r.get("area"),
                            "rated_areas": n,
                            "text": f"{r['level'].capitalize()} in {r.get('area')}; {'the only rated area' if n == 1 else f'1 of {n} rated areas'}, one point, not area-weighted", "basis": "rules over observed and forecast weather",
                            "source": "FoodShield early warning", "as_of": r.get("_as_of")})
    for r in restr:
        if r.get("iso") and r.get("status") in ("official", "reported") and any(w in str(r.get("commodity") or "").lower() for w in meta["restr"]) \
                and not (r.get("ends_date") and r["ends_date"] < date.today().isoformat()):
            flag(r["iso"], {"type": "restriction", "text": f"{r.get('measure')} ({r['status']}, since {r.get('effective_date') or r.get('announced_date')})",
                            "basis": "policy on record", "source": r.get("source_name"), "url": r.get("source_url"),
                            "as_of": r.get("_as_of")})
    for r in enso_rows:
        if meta["enso"] and r.get("crop") == meta["enso"] and r.get("iso") and r.get("status") == "shown" and (r.get("change_kt_observed") or 0) < 0:
            flag(r["iso"], {"type": "el_nino", "text": f"El Niño model: {_mt(r['change_kt_observed'])} ({r.get('change_pct_observed')}%), harvest {r.get('harvest')}",
                            "change_kt": r["change_kt_observed"], "tier": (r.get("model_quality") or {}).get("tier"),
                            "basis": "modelled (FoodShield El Niño harvest model)", "source": "FoodShield El Niño harvest model",
                            "as_of": r.get("_as_of")})
    by_iso = {r["iso"]: r for r in exp}
    gains = []
    for r in enso_rows:
        if meta["enso"] and r.get("crop") == meta["enso"] and r.get("iso") and r.get("status") == "shown" and (r.get("change_kt_observed") or 0) > 0:
            e = by_iso.get(r["iso"]) or {}
            gains.append({"iso": r["iso"], "name": e.get("name", names.get(r["iso"], r["iso"])), "share_pct": e.get("share_pct"),
                          "change_kt": r["change_kt_observed"], "tier": (r.get("model_quality") or {}).get("tier"),
                          "text": f"El Niño model: {_mt(r['change_kt_observed'])} ({r.get('change_pct_observed')}%), harvest {r.get('harvest')}",
                          "basis": "modelled (FoodShield El Niño harvest model)", "source": "FoodShield El Niño harvest model",
                          "as_of": r.get("_as_of")})
    risk = []
    for iso, items in flags.items():
        e = by_iso.get(iso)
        risk.append({"iso": iso, "name": e["name"] if e else names.get(iso, iso),
                     "exports_kt": e["exports_kt"] if e else 0, "share_pct": e["share_pct"] if e else 0, "flags": items})
    risk.sort(key=lambda r: -r["exports_kt"])
    vol = round(sum(r["exports_kt"] for r in risk), 1)
    by_type = {}
    for t, lab, basis in (("early_warning", "Weather Alert or Warning", "rules over observed and forecast weather"),
                          ("el_nino", "El Niño model loss", "modelled"), ("restriction", "Export measure in force", "policy on record")):
        rows = [r for r in risk if any(f["type"] == t for f in r["flags"])]
        kt = round(sum(r["exports_kt"] for r in rows), 1)
        by_type[t] = {"label": lab, "basis": basis, "origins": [r["name"] for r in rows], "exports_kt": kt,
                      "share_pct": round(100 * kt / world, 1) if world else None}
        feed = {"early_warning": "early_warning.json", "el_nino": "enso_outlook.json", "restriction": "trade_restrictions.json"}[t]
        if feed in unavailable:
            by_type[t].update(unavailable=True, reason=unavailable[feed])
    gone = {t: v["reason"] for t, v in by_type.items() if v.get("unavailable")}
    return conc, {**({"unavailable": gone} if gone else {}),"label": "Exports from origins with an active flag", "rows": risk, "by_type": by_type,
                  "enso_gains": gains, "volume_kt": vol, "share_pct": round(100 * vol / world, 1) if world else None,
                  "rule": "Whole-country export volume of each origin with at least one active flag on this crop: an "
                          "early-warning Alert or Warning (Watch and Monitor do not count), an export measure in force, or a "
                          "modelled El Niño loss (headline rows only). Each origin is counted once in the total and "
                          "once per flag type. A weather flag rates one point in one growing area, not the national "
                          "crop, and is not area-weighted, so this is the export volume of origins where something "
                          "is flagged, not the volume at risk.",
                  "source": src}


def fert_block(pink):
    out = {}
    for k in ("urea", "dap", "potash"):
        s = pink["series"].get(k)
        if not s or not s.get("points"):
            continue
        by = dict(s["points"])
        m, v = s["points"][-1]
        out[k] = {"series": s.get("label"), "unit": (s.get("unit") or "").strip("()"), "month": m, "value": v,
                  "change_12m_pct": _pct(v, by.get(_month_back(m, 12))), "source": PINK_SRC, "as_of": m}
    return out


def main():
    try:
        psd, psd_info = MI.psd_world()
        pink = MI.pink_long()
    except Exception as e:
        keep_last_good(OUT, f"market brief inputs unavailable: {e}")
    cpi, cpi_month, cpi_info = MI.us_cpi()
    snaps = MI.psd_snapshots()
    unavailable = {}
    ew = _required("early_warning.json", unavailable) or {}
    ew_rows = [dict(r, _as_of=ew.get("as_of")) for r in ew.get("rows", [])]
    restr = [dict(r, _as_of=_asof("trade_restrictions.json")) for r in (_required("trade_restrictions.json", unavailable) or [])]
    enso = _required("enso_outlook.json", unavailable) or {}
    enso_rows = [dict(r, _as_of=_asof("enso_outlook.json")) for r in enso.get("rows_all", [])]
    tm = _required("trade_matrix.json", unavailable) or {}
    names = {r["iso"]: r["country"] for r in ew_rows + restr if r.get("iso") and r.get("country")}
    for d in psd.values():
        for r in d["countries"]:
            if r["iso"]:
                names.setdefault(r["iso"], r["name"])
    names["EU"] = "European Union"
    fert = fert_block(pink)
    eps = _d("enso_price_outlook.json")

    crops, errors = {}, {}
    for key, meta in CROPS.items():
        try:
            crops[key] = _crop_brief(key, meta, pink, cpi, cpi_month, psd, psd_info, snaps, tm, ew_rows, restr,
                                     enso_rows, names, fert, unavailable)
        except Exception as e:  # one crop's bad row must not sink the other briefs
            errors[key] = f"{type(e).__name__}: {str(e)[:200]}"
            print(f"  [ERR] {key}: {errors[key]}")
    if len(crops) < MIN_OK_CROPS:
        keep_last_good(OUT, f"only {len(crops)} of {N_CROPS} crop briefs built ({'; '.join(f'{k}: {v}' for k, v in errors.items())})")

    regions = region_rows(crops, psd, ew_rows, restr, names, _d("tm_staples.json"), _d("fx_rates.json"),
                          _asof("fx_rates.json"), _d("fpma_prices.json"), _d("rtfp.json"), enso_rows, unavailable)
    payload = {
        "as_of": date.today().isoformat(),
        "crop_order": list(crops),
        "crops": crops,
        "regions": regions,
        "rules": RULES,
        "price_forecast": {"status": "none",
                           "why": ("No price forecast is shown. FoodShield's El Niño price model "
                                   f"(data/enso_price_outlook.json) is marked '{eps.get('model_status', 'n/a')}': "
                                   "it does not beat simple yardsticks out of sample.")},
        "psd": {"vintage_by_group": psd_info["last_modified"], "reused_cache": psd_info["reused_cache"],
                "note": psd_info["note"], "snapshots_started": snaps.get("started")},
        "pink": {"workbook_updated_on": pink.get("updated_on"), "fetched_at": pink.get("fetched_at"),
                 "reused_cache": pink.get("reused_cache"), "note": pink.get("note")},
        "cpi": {"latest_month": cpi_month, "reused_cache": cpi_info["reused_cache"], "note": cpi_info["note"]},
        "futures": {"status": "not used",
                    "why": "Keyless daily futures (stooq CSV) answer with a browser check, not data (tested 2026-12-14)."},
    }
    if unavailable:
        payload["unavailable_inputs"] = unavailable
    if errors:
        payload["crop_errors"] = errors
    payload = _plain(payload)
    _write(payload,
           source=("World Bank Pink Sheet; USDA PSD bulk; FAOSTAT trade matrix; FoodShield early warning; "
                   "trade_restrictions.json; enso_outlook.json (modelled); FRED CPIAUCSL; fx_rates.json; "
                   "FAO GIEWS FPMA; World Bank RTFP / WFP"),
           notes=("Rule-based market briefs per crop and region. Prices are observed monthly benchmarks; "
                  "balances are USDA estimates and projections; El Niño effects are modelled and labelled. "
                  "Drivers come from the written rules in data.rules; the balance of drivers counts rules that "
                  "fired and is not a forecast."),
           status="ok" if not (unavailable or errors) else "partial")
    for k, b in crops.items():
        print(f"  {k:12s} {b['price']['value']:>9} {b['price']['unit']:<6} p{b['price']['percentile_10y']:<3} "
              f"12m {b['price']['change_12m_pct']}%  STU {(b['balance'] or {}).get('stocks_to_use_pct')} "
              f"vs {(b['balance'] or {}).get('stocks_to_use_5y_avg_pct')}  flagged {b['flagged']['volume_kt']} kt  "
              f"{b['balance_of_drivers']['text']}")
    if unavailable:
        print(f"  [PARTIAL] unavailable: {unavailable}")


def _crop_brief(key, meta, pink, cpi, cpi_month, psd, psd_info, snaps, tm, ew_rows, restr, enso_rows, names, fert,
                unavailable):
    s = pink["series"].get(meta["pink"])
    if not s:
        raise ValueError(f"no Pink Sheet series '{meta['pink']}'")
    price = price_block(s, cpi, cpi_month)
    bal = None
    if meta["psd"]:
        lm = psd_info["last_modified"].get(MI.PSD_CROPS[meta["psd"]][0])
        vint = MI._vintage(lm) or psd_info["vintage"]
        bal = balance_block(psd[meta["psd"]], snaps, meta["psd"], vint)
    conc, risk = exporter_block(key, meta, psd.get(meta["psd"]) if meta["psd"] else None, tm, ew_rows, restr,
                                enso_rows, names, unavailable)
    if bal:
        conc["as_of"] = risk["as_of"] = bal["as_of"]
    else:
        conc["as_of"] = risk["as_of"] = str(((tm or {}).get(meta["tm"]) or {}).get("year"))
    restrictions = [{"iso": r.get("iso"), "country": r.get("country"), "measure": r.get("measure"), "status": r.get("status"),
                     "since": r.get("effective_date") or r.get("announced_date"), "ends": r.get("ends_date"),
                     "source": r.get("source_name"), "url": r.get("source_url"), "as_of": r.get("_as_of")}
                    for r in restr if any(w in str(r.get("commodity") or "").lower() for w in meta["restr"])]
    brief = {"key": key, "label": meta["label"], "price": price, "balance": bal, "concentration": conc,
             "flagged": risk, "restrictions": restrictions, "inputs": fert if meta["fert"] else None}
    gone = {blk: unavailable[f] for blk, f in (("early_warning", "early_warning.json"), ("restrictions", "trade_restrictions.json"),
                                               ("el_nino", "enso_outlook.json")) if f in unavailable}
    if conc.get("unavailable"):
        gone["concentration"] = conc["reason"]
    if gone:
        brief["unavailable"] = gone
    brief["drivers"], brief["balance_of_drivers"] = crop_drivers(brief)
    brief["headline"] = _headline(brief)
    return brief


def _headline(b):
    p, bal = b["price"], b["balance"]
    mon = datetime.strptime(p["month"], "%Y-%m").strftime("%b %Y")
    unit = p["unit"].replace("$/mt", "/MT").replace("$/kg", "/kg")
    name = b["label"] if p["series"].lower() == b["label"].lower() else f"{b['label']} ({p['series']})"
    s = (f"{name} averaged ${p['value']:,}{unit} in {mon}, "
         f"{_ord(p['percentile_10y'])} percentile of the last 10 years")
    if p["change_12m_pct"] is not None:
        s += f" and {abs(p['change_12m_pct'])}% {'above' if p['change_12m_pct'] >= 0 else 'below'} a year earlier"
    s += "."
    if bal and bal.get("stocks_to_use_5y_avg_pct") is not None:
        rel = "above" if bal["stocks_to_use_pct"] > bal["stocks_to_use_5y_avg_pct"] else "below"
        s += (f" USDA puts {bal['marketing_year']} world stocks at {bal['stocks_to_use_pct']}% of use, "
              f"{rel} the 5-year average of {bal['stocks_to_use_5y_avg_pct']}%.")
    return s


def _plain(o):
    """Owner rule: plain hyphens only (upstream harvest windows use en dashes)."""
    if isinstance(o, str):
        return o.replace("\u2013", "-").replace("\u2014", "-").replace("\u2212", "-")
    if isinstance(o, list):
        return [_plain(x) for x in o]
    if isinstance(o, dict):
        return {k: _plain(v) for k, v in o.items()}
    return o


def _ord(n):
    return f"{n}{'th' if 10 <= n % 100 <= 20 else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')}"


INPUT_FILES = ("worldbank_pink_sheet.json", "early_warning.json", "trade_restrictions.json", "enso_outlook.json",
               "trade_matrix.json", "tm_staples.json", "fx_rates.json", "fpma_prices.json", "rtfp.json",
               "enso_price_outlook.json")


def _write(payload, *, source, notes, status):
    """write_json's envelope plus _meta.inputs, written once and atomically (temp file + os.replace): a step alarm
    mid-write must not leave a truncated market_briefs.json."""
    meta = {"generated_at": datetime.now(timezone.utc).isoformat(), "source": source, "notes": notes, "version": "v23",
            "status": status}
    meta["inputs"] = {n: _load(n).get("_meta", {}).get("generated_at") for n in INPUT_FILES}
    meta["inputs"]["data/ref/market_psd_world.json"] = (MI._load(MI.PSD_CACHE) or {}).get("fetched_at")
    p = DATA_DIR / OUT
    tmp = p.with_suffix(p.suffix + ".tmp")
    tmp.write_text(json.dumps({"_meta": meta, "data": payload}, indent=2, ensure_ascii=False))
    os.replace(tmp, p)
    print(f"[OK] wrote {p} ({len(json.dumps(payload))} bytes payload)")


if __name__ == "__main__":
    main()
