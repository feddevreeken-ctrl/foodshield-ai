"""
refresh_us_crop_production.py - harvested area, yield and production per state and crop (data/us_crop_production.json).
Keyless: USDA NASS Crop Production Annual Summary, Small Grains Summary and the monthly Crop Production reports issued
since. Per crop, area, state and crop year the latest release wins. Any failed or unreadable release keeps the last file.
"""
from __future__ import annotations

import json
import re
import time
from datetime import date

import _nass
from _common import DATA_DIR, keep_last_good, write_json

OUT = "us_crop_production.json"
PUB = _nass.SITE + "/publication/"
PARSER = 1   # raise it when parse_table, combine or record changes: the stored result is then read again
ACRE_HA = 0.40468564224
LB = 0.45359237
CWT, SHORT_TON, BALE = 100 * LB, 2000 * LB, 480 * LB
BUSHEL_LB = {"corn": 56, "sorghum": 56, "soybeans": 60, "wheat": 60, "winter_wheat": 60, "spring_wheat": 60,
             "durum_wheat": 60, "oats": 32, "barley": 48, "rye": 56}
# key -> start of the table title
CROPS = {
    "corn": r"Corn (Area Planted for All Purposes and Harvested for Grain|for Grain Area Harvested)",
    "sorghum": r"Sorghum (Area Planted for All Purposes? and Harvested for Grain|for Grain Area Harvested)",
    "soybeans": r"Soybeans for Beans Area", "wheat": r"All Wheat Area", "winter_wheat": r"Winter Wheat (Area )?(Planted|Harvested)",
    "spring_wheat": r"Other Spring Wheat Area", "durum_wheat": r"Durum Wheat Area", "oats": r"Oat Area", "barley": r"Barley Area",
    "rye": r"Rye Area", "rice": r"Rice Area (Planted|Harvested)", "cotton": r"Cotton Area", "peanuts": r"Peanut Area",
    "sunflower": r"Sunflower Area", "canola": r"Canola Area", "sugarbeets": r"Sugarbeet (for Sugar )?Area",
    "sugarcane": r"Sugarcane (for Sugar and Seed )?Area", "potatoes": r"Potato Area",
    "dry_beans": r"Dry Edible Bean Area Planted and Harvested, Yield, and Production(?!.*Class)", "hay": r"All Hay Area",
}
UNIT_KG = {"pounds": LB, "cwt": CWT, "tons": SHORT_TON, "bales": BALE}
MEASURES = {"area harvested": "area", "yield": "yield", "production": "production"}


def unit_kg(crop: str, unit: str) -> float:
    """Kilograms in one published unit of this crop."""
    if unit == "bushels" and crop in BUSHEL_LB:
        return BUSHEL_LB[crop] * LB
    return UNIT_KG[unit]


def crop_of(title: str):
    return next((k for k, p in CROPS.items() if re.match(p, title)), None)


def parse_table(crop: str, title: str, rows: list) -> list:
    """[(area name, year, measure, value, unit, forecast)] from one state table, read column by column from its headers."""
    out, head, cols, units, typed, section = [], [], None, None, False, None
    for t, cells in rows:
        if t == "h":
            if cols is not None:
                head, cols, units = [], None, None
            head.append(cells)
            typed = typed or (bool(cells) and re.search(r"\b(Type|Class|Size) and State|Varietal type", cells[0]) is not None)
        elif t == "u":
            units, cols = cells, []
            for i in range(1, len(cells)):
                texts = [h[i].strip() for h in head if len(h) > i and h[i].strip()]
                measure = next((v for x in texts for k, v in MEASURES.items() if x.lower().startswith(k)), None)
                years = [int(x[:4]) for x in texts if re.fullmatch(r"20\d\d( \d+/)?", x)]
                if measure and years:
                    unit = re.sub(r"\(?1,000 |[()]|\s+\d/.*$", "", cells[i]).strip()
                    if measure == "area" and unit != "acres":
                        raise ValueError(f"area unit {cells[i]!r} in {title}")
                    if measure != "area":
                        unit_kg(crop, unit)   # KeyError on a unit we cannot convert
                    if (measure == "yield") == cells[i].startswith("(1,000"):
                        raise ValueError(f"unexpected scale {cells[i]!r} for {measure} in {title}")
                    cols.append((i, measure, years[-1], unit))
        elif t == "d" and cells and cells[0].strip():
            name = _nass.row_name(cells[0])
            if not any(c.strip() for c in cells[1:]):
                section = name
                continue
            if (typed or section) and not (section or "").startswith(("All", "For sugar and seed")):
                continue
            for i, measure, year, unit in cols or []:
                v = _nass.number(cells[i]) if len(cells) > i else None
                if v is not None:   # a later column for the same year (the newer forecast) wins in combine()
                    out.append((name, year, measure, v, unit, "Forecasted" in title and year == max(c[2] for c in cols)))
    return out


def combine(releases: list) -> dict:
    """releases: [(date, report name, [(crop, area name, year, measure, value, unit, forecast)])] -> per-area records."""
    cells = {}
    for day, report, values in sorted(releases, key=lambda r: r[0]):
        for crop, name, year, measure, v, unit, forecast in values:
            key = "US" if name == "United States" else _nass.ABBR.get(name)
            if key:
                cells.setdefault((key, crop, year), {})[measure] = (v, unit, day.isoformat(), report, forecast)
    years = {}
    for (area, crop, year), m in cells.items():
        # all zero: a discontinued state ('-' in the table), not a harvest of nothing worth listing
        if any(x in m and m[x][0] > 0 for x in ("production", "yield")):
            years.setdefault((area, crop), []).append(year)
    areas = {}
    for (area, crop), ys in sorted(years.items()):
        latest = max(ys)
        rec = {"latest": record(crop, latest, cells[(area, crop, latest)])}
        if latest - 1 in ys:
            rec["previous"] = record(crop, latest - 1, cells[(area, crop, latest - 1)])
        name = "United States" if area == "US" else _nass.STATES[area][1]
        areas.setdefault(area, {"name": name, "crops": {}})["crops"][crop] = rec
    return areas


def record(crop: str, year: int, m: dict) -> dict:
    newest = max(m.values(), key=lambda x: x[2])
    out, original = {"year": year, "report": newest[3], "released": newest[2],
                     "forecast": any(x[4] for x in m.values())}, {}
    if "area" in m:
        out["area_1000_ha"] = round(m["area"][0] * ACRE_HA, 2)
        original["area_1000_acres"] = m["area"][0]
    if "yield" in m:
        v, unit = m["yield"][:2]
        out["yield_mt_per_ha"] = round(v * unit_kg(crop, unit) / 1000 / ACRE_HA, 3)
        original.update({"yield_per_acre": v, "yield_unit": unit})
    if "production" in m:
        v, unit = m["production"][:2]
        out["production_1000_mt"] = round(v * unit_kg(crop, unit) / 1000, 2)
        original.update({"production_1000_units": v, "production_unit": unit})
    out["original"] = original
    return out


def psd_check(areas: dict, tolerance: float = 3.0) -> list:
    """US production against USDA PSD (same year), differences above `tolerance` percent."""
    psd = {}
    for f in ("usda_psd.json", "usda_psd_more.json"):
        try:
            for k, v in json.loads((DATA_DIR / f).read_text())["data"]["USA"].items():
                psd.setdefault(k, v)
        except (OSError, ValueError, KeyError):
            pass
    pairs = {"corn": "corn", "wheat": "wheat", "soybeans": "soybeans", "sorghum": "sorghum", "barley": "barley",
             "oats": "oats", "rye": "rye", "cotton": "cotton", "peanuts": "peanut", "sunflower": "sunflowerseed",
             "canola": "rapeseed"}
    out = []
    for crop, key in pairs.items():
        ours = ((areas.get("US", {}).get("crops", {}).get(crop) or {}).get("latest") or {})
        theirs = psd.get(key) or {}
        a, b = ours.get("production_1000_mt"), theirs.get("production_kt")
        if a and b and ours.get("year") == theirs.get("year") and abs(a / b - 1) * 100 > tolerance:
            out.append({"crop": crop, "year": ours["year"], "nass_1000_mt": a, "psd_1000_mt": b,
                        "diff_pct": round(100 * (a / b - 1), 1)})
    return out


def main() -> int:
    deadline = time.monotonic() + 170
    try:
        page = lambda slug: _nass.get(PUB + slug, deadline).text
        annual = _nass.zip_links(page("crop-production-annual-summary"), "cropan")
        _nass.note_new(OUT, [annual[max(annual)]])   # at once: the next page may not answer
        grains = _nass.zip_links(page("small-grains-annual-summary"), "smgr")
        _nass.note_new(OUT, [grains[max(grains)]])
        monthly = _nass.zip_links(page("crop-production"), "crop")
        a, g = max(annual), max(grains)
        # the monthly reports of the annual summary's own year and later
        urls = [("Crop Production Annual Summary", annual[a]), ("Small Grains Summary", grains[g])]
        urls += [("Crop Production", u) for k, u in sorted(monthly.items()) if k[0] >= a[0]]

        def one(item):
            report, url = item
            t = _nass.tables(_nass.get(url, deadline).content)
            values = []
            for title, rows in t:
                crop = crop_of(title)
                got = parse_table(crop, title, rows) if crop else []
                if crop and not got:
                    raise ValueError(f"no rows read from {title!r} in {url}")
                values += [(crop, *v) for v in got]
            if report != "Crop Production" and not values:
                raise ValueError(f"no state tables read from {url}")
            return _nass.released(t), report, values

        files = [u for _, u in urls]
        same = _nass.unchanged(OUT, files, PARSER)
        _nass.note_new(OUT, files)
        releases = [] if same else _nass.fetch_all(one, urls, workers=4)
        areas = same["data"]["areas"] if same else combine(releases)
        newest = same["data"]["released"] if same else max(r[0] for r in releases if r[2]).isoformat()
        listed = same["_meta"]["newest_listed"] if same else max(r[0] for r in releases).isoformat()
        if (date.today() - date.fromisoformat(listed)).days > 45:
            raise ValueError(f"newest report listed is {listed}; NASS publishes one every month")
        got = set(areas.get("US", {}).get("crops", {}))
        if set(CROPS) - got or len(areas) < 45:
            raise ValueError(f"only {len(areas)} areas; crops missing {sorted(set(CROPS) - got)}")
    except Exception as e:
        keep_last_good(OUT, f"NASS Crop Production: {type(e).__name__}: {e}", e)

    write_json(OUT, {"released": newest, "areas": areas},
               source="USDA NASS Crop Production, Small Grains Summary and Annual Summary (esmis.nal.usda.gov)",
               notes=("Harvested area 1000 ha, yield MT per ha, production 1000 MT; the published value and unit are under "
                      "original. Bushel weights in lb: corn, sorghum, rye 56; wheat, soybeans 60; barley 48; oats 32. Cotton "
                      "bales 480 lb; cwt 100 lb; sugar crops in short tons; rice is rough rice. forecast true means the "
                      "season is not finished. Small states NASS groups as Other States are not listed."),
               status="ok", meta={"as_of": newest, "newest_listed": listed, "releases_read": len(files),
                                  "psd_check": psd_check(areas), "release_urls": sorted(files), "parser": PARSER,
                                  "url": PUB + "crop-production"})
    print(f"[OK] us_crop_production: {len(areas) - 1} states, newest release {newest}, {len(files)} releases{' (unchanged)' if same else ''}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
