"""Inputs for build_market_briefs.py that the repo did not already keep, each cached in data/ref/ so the 6-hourly
run only downloads when the upstream file has changed.

  psd_world()      USDA PSD bulk CSVs (grains, oilseeds, sugar, coffee): world balance per marketing year = sum of every
                   country row in the bulk file (this is how USDA's own world totals are built), plus each country's
                   exports and imports in the current marketing year. Re-downloaded only when a zip's Last-Modified
                   header changes. Every new USDA vintage is appended to data/ref/market_psd_snapshots.json so
                   month-on-month revisions become available from the second vintage on.
  pink_long()      World Bank Pink Sheet monthly workbook, 11 years of the series the briefs use. Re-downloaded only
                   when worldbank_pink_sheet.json reports a new workbook (URL or "updated on" date).
  us_cpi()         FRED CPIAUCSL (keyless CSV) to show real (inflation-adjusted) percentiles. Refetched weekly.
"""
import csv
import io
import json
import zipfile
from datetime import datetime, timezone

from _common import DATA_DIR, http_get

REF = DATA_DIR / "ref"
PSD_CACHE = REF / "market_psd_world.json"
PSD_SNAPSHOTS = REF / "market_psd_snapshots.json"
PINK_CACHE = REF / "market_pink_long.json"
CPI_CACHE = REF / "market_us_cpi.json"

PSD_BASE = "https://apps.fas.usda.gov/psdonline/downloads/psd_{}_csv.zip"
PSD_HEADERS = {
    "Accept": "application/zip,application/octet-stream,*/*",
    "User-Agent": ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
                   "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"),
    "Accept-Language": "en-US,en;q=0.9",
    "Referer": "https://apps.fas.usda.gov/psdonline/app/index.html",
}
# crop key -> (zip group, PSD commodity code, consumption attribute, multiplier to 1000 t)
PSD_CROPS = {
    "wheat":       ("grains_pulses", "0410000", "Domestic Consumption", 1.0),
    "maize":       ("grains_pulses", "0440000", "Domestic Consumption", 1.0),
    "rice":        ("grains_pulses", "0422110", "Domestic Consumption", 1.0),
    "soybeans":    ("oilseeds",      "2222000", "Domestic Consumption", 1.0),
    "palm_oil":    ("oilseeds",      "4243000", "Domestic Consumption", 1.0),
    "soybean_oil": ("oilseeds",      "4232000", "Domestic Consumption", 1.0),
    "sugar":       ("sugar",         "0612000", "Total Disappearance", 1.0),
    "coffee":      ("coffee",        "0711100", "Domestic Consumption", 0.06),  # 1000 60-kg bags -> 1000 t
    # 2026-12-14 (owner: "add more crop data throughout"); codes and attributes checked against the bulk files that day
    "cotton":        ("cotton",   "2631000", "Domestic Use", 0.21772),   # 1000 480-lb bales -> 1000 t (480 lb = 217.72 kg)
    "groundnuts":    ("oilseeds", "2221000", "Domestic Consumption", 1.0),
    "rapeseed_oil":  ("oilseeds", "4239100", "Domestic Consumption", 1.0),
    "sunflower_oil": ("oilseeds", "4236000", "Domestic Consumption", 1.0),
    "groundnut_oil": ("oilseeds", "4234000", "Domestic Consumption", 1.0),
}
ATTRS = {"Production": "production", "Exports": "exports", "Imports": "imports", "Ending Stocks": "ending_stocks"}


def _now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _load(path):
    try:
        return json.loads(path.read_text())
    except (OSError, ValueError):
        return None


def _save(path, obj):
    REF.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")))
    tmp.replace(path)


def _iso_maps():
    import refresh_usda_psd as R
    fas = dict(R.FAS_TO_ISO3)
    fas["E4"] = "EU"
    return fas, dict(R.NAME_TO_ISO3)


def _last_modified(group):
    import requests
    r = requests.head(PSD_BASE.format(group), headers=PSD_HEADERS, timeout=30, allow_redirects=True)
    r.raise_for_status()
    return r.headers.get("Last-Modified")


def _parse_psd(zips):
    fas, names = _iso_maps()
    wanted = {(g, c): k for k, (g, c, _, _) in PSD_CROPS.items()}
    # crop -> my -> country code -> {attr: value}
    acc = {k: {} for k in PSD_CROPS}
    names_by_code = {}
    for group, blob in zips.items():
        zf = zipfile.ZipFile(io.BytesIO(blob))
        name = next(n for n in zf.namelist() if n.endswith(".csv"))
        with zf.open(name) as f:
            for row in csv.DictReader(io.TextIOWrapper(f, encoding="latin-1", newline="")):
                crop = wanted.get((group, row["Commodity_Code"].strip()))
                if not crop:
                    continue
                _, _, cons_attr, mult = PSD_CROPS[crop]
                a = row["Attribute_Description"].strip()
                key = "consumption" if a == cons_attr else ATTRS.get(a)
                if not key:
                    continue
                try:
                    my, v = int(row["Market_Year"]), float(row["Value"]) * mult
                except ValueError:
                    continue
                if my < 2010:
                    continue
                code = row["Country_Code"].strip()
                names_by_code[code] = row["Country_Name"].strip()
                acc[crop].setdefault(my, {}).setdefault(code, {})[key] = v
    out = {}
    for crop, by_my in acc.items():
        years = {}
        for my, by_c in sorted(by_my.items()):
            tot = {k: round(sum(c.get(k, 0.0) for c in by_c.values()), 1)
                   for k in ("production", "consumption", "ending_stocks", "exports", "imports")}
            tot["n_countries"] = sum(1 for c in by_c.values() if c.get("production", 0) > 0)
            years[str(my)] = tot
        mys = sorted(int(m) for m in years)
        cur = mys[-1]
        # The newest marketing year can be a stub (a few southern-hemisphere rows); use the latest one with at
        # least 80% of the previous year's reporting countries.
        while len(mys) > 1 and years[str(cur)]["n_countries"] < 0.8 * years[str(mys[mys.index(cur) - 1])]["n_countries"]:
            cur = mys[mys.index(cur) - 1]
        countries = []
        for code, vals in by_my.get(cur, {}).items():
            nm = names_by_code.get(code, code)
            iso = fas.get(code) or names.get(nm)
            countries.append({"code": code, "iso": iso, "name": "European Union" if iso == "EU" else nm,
                              **{k: round(vals.get(k, 0.0), 1) for k in ("production", "exports", "imports")}})
        countries.sort(key=lambda r: -r["exports"])
        out[crop] = {"current_my": cur, "years": years, "countries": countries}
    return out


def _vintage(lm):
    """'YYYY-MM-DD' from an HTTP Last-Modified header, or None when the header is missing or malformed."""
    try:
        return datetime.strptime(lm, "%a, %d %b %Y %H:%M:%S GMT").strftime("%Y-%m-%d")
    except (TypeError, ValueError):
        return None


def psd_world():
    """Returns (data, info). info = {vintage, last_modified, reused_cache, note}. Raises if there is neither a fresh
    download nor a cache."""
    cache = _load(PSD_CACHE)
    groups = sorted({g for g, *_ in PSD_CROPS.values()})
    try:
        lm = {g: _last_modified(g) for g in groups}
    except Exception as e:  # network trouble: fall back to the cache
        if cache:
            return cache["crops"], {"vintage": cache["vintage"], "last_modified": cache["last_modified"],
                                    "reused_cache": True, "note": f"USDA PSD HEAD failed ({e}); last parsed bulk reused"}
        raise
    no_lm = sorted(g for g, v in lm.items() if not _vintage(v))
    if no_lm and cache and set(PSD_CROPS) <= set(cache.get("crops") or {}):   # without Last-Modified there is no telling whether the file changed: keep the parsed bulk
        return cache["crops"], {"vintage": cache["vintage"], "last_modified": cache["last_modified"], "reused_cache": True,
                                "note": f"USDA PSD sent no usable Last-Modified for {', '.join(no_lm)}; last parsed bulk reused"}
    if cache and cache.get("last_modified") == lm and set(PSD_CROPS) <= set(cache.get("crops") or {}):
        return cache["crops"], {"vintage": cache["vintage"], "last_modified": lm, "reused_cache": True, "note": None}
    try:
        zips = {g: http_get(PSD_BASE.format(g), headers=PSD_HEADERS, timeout=180, retries=3).content for g in groups}
        crops = _parse_psd(zips)
    except Exception as e:
        if cache:
            return cache["crops"], {"vintage": cache["vintage"], "last_modified": cache["last_modified"],
                                    "reused_cache": True, "note": f"USDA PSD download failed ({e}); last parsed bulk reused"}
        raise
    if no_lm:   # first run with no cache: stamp the download time so the vintage is still a date
        now_hdr = datetime.now(timezone.utc).strftime("%a, %d %b %Y %H:%M:%S GMT")
        lm = {g: (v if _vintage(v) else now_hdr) for g, v in lm.items()}
    vintage = max(_vintage(v) for v in lm.values())
    _save(PSD_CACHE, {"fetched_at": _now(), "vintage": vintage, "last_modified": lm, "crops": crops})
    _snapshot(crops, vintage, lm)
    return crops, {"vintage": vintage, "last_modified": lm, "reused_cache": False,
                   "note": (f"USDA PSD sent no Last-Modified for {', '.join(no_lm)}; download time used as its vintage"
                            if no_lm else None)}


def _snapshot(crops, vintage, lm):
    snap = _load(PSD_SNAPSHOTS) or {"started": vintage, "note": "One row per USDA PSD bulk vintage (zip Last-Modified "
                                    "date) and crop, world balance for the current and previous marketing year.",
                                    "crops": {}}
    for crop, d in crops.items():
        rows = snap["crops"].setdefault(crop, [])
        g = PSD_CROPS[crop][0]
        v = _vintage(lm[g]) or vintage
        if any(r["vintage"] == v for r in rows):
            continue
        cur = d["current_my"]
        rows.append({"vintage": v, "recorded_at": _now(),
                     "years": {str(m): d["years"][str(m)] for m in (cur - 1, cur) if str(m) in d["years"]}})
        del rows[:-36]
    _save(PSD_SNAPSHOTS, snap)


def psd_snapshots():
    return _load(PSD_SNAPSHOTS) or {"crops": {}}


# --------------------------------------------------------------------------------------------- Pink Sheet, long
PINK_LABELS = {  # series key -> workbook column label (case and trailing ** ignored)
    "wheat": "wheat, us srw", "wheat_hrw": "wheat, us hrw", "maize": "maize", "rice": "rice, thai 5%",
    "soybeans": "soybeans", "palm_oil": "palm oil", "soybean_oil": "soybean oil", "sunflower_oil": "sunflower oil",
    "sugar": "sugar, world", "coffee": "coffee, arabica", "coffee_robusta": "coffee, robusta", "cocoa": "cocoa",
    "urea": "urea", "dap": "dap", "potash": "potassium chloride",
    # 2026-12-14. Barley and sorghum are NOT here: their Pink Sheet columns stop at 2020-08 (checked 2026-12-14).
    "cotton": "cotton, a index", "tea": "tea, avg 3 auctions", "rapeseed_oil": "rapeseed oil",
    "groundnut_oil": "groundnut oil", "groundnuts": "groundnuts",
}
PINK_MONTHS = 133  # 11 years + 1 month: a 10-year window plus the 12-month change at its start


def _norm(label):
    return " ".join(str(label or "").replace("*", "").split()).strip().lower()


def _pink_missing(series):
    return sorted(k for k in PINK_LABELS if not (series or {}).get(k, {}).get("points"))


def pink_long():
    """{series: {label, unit, points: [[YYYY-MM, value], ...]}, plus workbook/updated_on, reused_cache, note}. Cached
    until the Pink Sheet refresher sees a new workbook. Raises when a PINK_LABELS series is missing and no complete
    cache can stand in."""
    ps = _load(DATA_DIR / "worldbank_pink_sheet.json") or {}
    src = (ps.get("_meta") or {}).get("source", "")
    url = src[src.find("(") + 1: src.rfind(")")] if "(" in src else None
    updated = (ps.get("data") or {}).get("dataset_updated_on")
    cache = _load(PINK_CACHE)
    if cache and _pink_missing(cache.get("series")):
        cache = None   # an incomplete cache cannot stand in for the workbook
    if cache and cache.get("workbook") == url and cache.get("updated_on") == updated:
        return {**cache, "reused_cache": True, "note": None}
    if not url:
        if cache:
            return {**cache, "reused_cache": True,
                    "note": f"worldbank_pink_sheet.json has no workbook URL; long series from {cache.get('fetched_at')} reused"}
        raise RuntimeError("worldbank_pink_sheet.json has no workbook URL")
    import refresh_worldbank_pink_sheet as P
    try:
        rows = P.load_workbook_rows(url)
        labels, units, _codes, data_rows, _ = P._find_header_block(rows)
        col = {_norm(l): i for i, l in enumerate(labels) if l}
        series = {}
        for key, lab in PINK_LABELS.items():
            i = col.get(lab)
            if i is None:
                continue
            pts = []
            for r in data_rows:
                m = P.parse_month(r[0] if r else None)
                v = P.normalize_num(r[i] if i < len(r) else None)
                if m and v is not None:
                    pts.append([m, round(v, 4)])
            series[key] = {"label": str(labels[i]).replace("*", "").strip(), "unit": units[i], "points": pts[-PINK_MONTHS:]}
        missing = _pink_missing(series)
        if missing:
            raise RuntimeError(f"Pink Sheet workbook has no column for {', '.join(missing)}")
    except Exception as e:
        if cache:
            return {**cache, "reused_cache": True,
                    "note": f"Pink Sheet workbook unusable ({str(e)[:160]}); long series from {cache.get('fetched_at')} reused"}
        raise
    out = {"workbook": url, "updated_on": updated, "fetched_at": _now(), "series": series}
    _save(PINK_CACHE, out)
    return {**out, "reused_cache": False, "note": None}


def us_cpi():
    """{YYYY-MM: CPI} from FRED CPIAUCSL, refetched when the cache is a week old.
    Returns (dict, as_of_month, info) with info = {reused_cache, note}."""
    cache = _load(CPI_CACHE)
    if cache:
        age = datetime.now(timezone.utc) - datetime.fromisoformat(cache["fetched_at"])
        if age.days < 7:
            return cache["cpi"], max(cache["cpi"]), {"reused_cache": True, "note": None}
    try:
        text = http_get("https://fred.stlouisfed.org/graph/fredgraph.csv", params={"id": "CPIAUCSL"},
                        headers={"Accept": "text/csv"}, timeout=60).text
        cpi = {}
        for line in text.splitlines()[1:]:
            d, _, v = line.partition(",")
            try:
                cpi[d[:7]] = float(v)
            except ValueError:
                pass
        if len(cpi) < 120:
            raise RuntimeError("FRED CPI returned too few rows")
        _save(CPI_CACHE, {"fetched_at": _now(), "source": "https://fred.stlouisfed.org/series/CPIAUCSL", "cpi": cpi})
        return cpi, max(cpi), {"reused_cache": False, "note": None}
    except Exception as e:
        if cache:
            return cache["cpi"], max(cache["cpi"]), {"reused_cache": True,
                                                     "note": f"FRED CPI fetch failed ({str(e)[:160]}); CPI fetched {cache['fetched_at']} reused"}
        return {}, None, {"reused_cache": False, "note": f"FRED CPI fetch failed ({str(e)[:160]}) and no cache; real percentiles not shown"}
