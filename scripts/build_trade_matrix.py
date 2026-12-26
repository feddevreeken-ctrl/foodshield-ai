#!/usr/bin/env python3
"""Measured bilateral food-trade flows from the FAOSTAT Detailed Trade Matrix.

Why: the map's "Trade flows" layer drew a hand-curated atlas (commodity_flows.json,
June 2026) in which each corridor was typed in from a report or a Comtrade lookup.
FAOSTAT publishes the whole matrix: every reporter x partner x item, in tonnes,
with the importer's and the exporter's declarations side by side. This builds the
layer from that instead.

Method, per commodity (a list of FAO items summed on a product-weight basis):
  * quantity of a corridor exporter->importer = the IMPORTER's reported import
    quantity (element 5610). Where the importer did not report that year, the
    EXPORTER's reported export quantity to it (5910) is used and flagged
    basis="mirror". Importer declarations are preferred because customs record
    imports more completely (they are taxed).
  * the year is the latest one whose reported world total is at least 85% of the
    year before, so a half-filled final year is not mistaken for a trade collapse.
  * the top 300 corridors are kept, with each corridor's share of the importer's
    total imports of that commodity and of world trade.

Scheduled (2026-12-14): .github/workflows/rebuild-models.yml runs it on the 1st and 16th with --if-changed. That asks
FAOSTAT for the bulk file's ETag (a HEAD request, no download) and rebuilds only when the file differs from the one the
committed trade_matrix.json was built from; otherwise it stamps _meta.checked_at and exits. FAOSTAT republishes the
matrix about once a year, so the 420 MB download happens about once a year.
    python3 scripts/build_trade_matrix.py               rebuild now
    python3 scripts/build_trade_matrix.py --if-changed  rebuild only when FAOSTAT has published a new bulk file
Cache: $FOODSHIELD_CACHE or ~/.cache/foodshield (a cached zip that differs from the upstream file is re-downloaded).
"""
import csv
import io
import json
import os
import sys
import urllib.request
import zipfile
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from _common import write_json  # noqa: E402

BULK_URL = "https://bulks-faostat.fao.org/production/Trade_DetailedTradeMatrix_E_All_Data_(Normalized).zip"
REF_URL = "https://comtradeapi.un.org/files/v1/app/reference/partnerAreas.json"
CACHE = Path(os.environ.get("FOODSHIELD_CACHE") or Path.home() / ".cache" / "foodshield")
ZIP_PATH = CACHE / "Trade_DetailedTradeMatrix_E_All_Data_Normalized.zip"
FERT_URL = "https://bulks-faostat.fao.org/production/Fertilizers_DetailedTradeMatrix_E_All_Data_(Normalized).zip"
FERT_ZIP = CACHE / "Fertilizers_DetailedTradeMatrix_E_All_Data_Normalized.zip"
REF_PATH = CACHE / "partners.json"
TOP_N = 300
MIN_YEAR = 2019

# atlas dataKey -> (label, FAO item codes summed, basis note)
ITEMS = {
    "wheat":        ("Wheat", [15], "grain"),
    "maize":        ("Maize", [56], "grain"),
    "rice":         ("Rice", [28, 29, 31, 32], "husked, milled and broken rice, product weight"),
    "soybeans":     ("Soybeans", [236], "beans"),
    "barley":       ("Barley", [44], "grain"),
    "sorghum":      ("Sorghum", [83], "grain"),
    "palmoil":      ("Palm oil", [257], "crude and refined palm oil"),
    "vegoils":      ("Vegetable oils", [237, 268, 271], "soybean, sunflower and rapeseed oil"),
    "sugar":        ("Sugar", [162, 164], "raw and refined sugar"),
    "coffee":       ("Coffee", [656], "green coffee"),
    "cocoa":        ("Cocoa", [661], "cocoa beans"),
    "tea":          ("Tea", [667], "tea leaves"),
    "bananas":      ("Bananas", [486], "fresh bananas"),
    "beef":         ("Beef", [867, 870], "bovine meat, product weight"),
    "poultry":      ("Poultry", [1058], "chicken meat"),
    "pork":         ("Pork", [1035, 1038], "pig meat"),
    "dairy":        ("Dairy", [886, 897, 898, 901, 904], "butter, cheese, milk and whey powders, product weight"),
    "pulses":       ("Pulses", [176, 181, 187, 191, 195, 197, 201, 211], "dry pulses"),
    "potatoes":     ("Potatoes", [116], "fresh potatoes"),
    "frozenpotato": ("Frozen potatoes", [118], "frozen potato products"),
    "groundnuts":   ("Groundnuts", [242, 243], "in shell and shelled"),
    "sesame":       ("Sesame", [289], "sesame seed"),
    "oliveoil":     ("Olive oil", [261], "olive oil"),
    "citrus":       ("Citrus", [490, 497, 507, 512], "oranges, lemons, limes, grapefruit"),
    "apples":       ("Apples", [515], "fresh apples"),
    "grapes":       ("Grapes", [560], "fresh grapes"),
    "wine":         ("Wine", [564], "wine"),
    "eggs":         ("Eggs", [1062], "hen eggs in shell"),
    "nuts":         ("Tree nuts", [217, 221, 222, 225, 230, 231, 232, 233], "cashew, almond, walnut, hazelnut"),
    "sheepgoat":    ("Sheep and goat meat", [977, 1017], "sheep and goat meat"),
    "feedcake":     ("Oilseed cake", [238, 269, 272], "soybean, sunflower and rapeseed cake"),
    "spices":       ("Spices", [687, 689, 702], "pepper, chillies, nutmeg and cardamom"),
    "vegetables":   ("Vegetables", [388, 403, 463], "tomatoes, onions and other fresh vegetables"),
    "roots":        ("Cassava and roots", [122, 125, 128, 137], "cassava, sweet potato, yam"),
    "offal":        ("Offal", [868], "edible bovine offal"),
    "procgrains":   ("Flour", [16, 58], "wheat and maize flour"),
    # 2026-12-15 (Commodities tab, more commodities). An FAO item may feed more than one key (sunflower oil is
    # inside vegoils and is also its own commodity), so the item map below is code -> list of keys.
    "soyoil":       ("Soybean oil", [237], "soya bean oil"),
    "sunoil":       ("Sunflower oil", [268], "sunflower-seed oil, crude"),
    "rapeoil":      ("Rapeseed oil", [271], "rapeseed or canola oil"),
    "coconutoil":   ("Coconut oil", [252], "coconut (copra) oil"),
    "cassava":      ("Cassava", [125, 128], "fresh and dried cassava, product weight"),
    "millet":       ("Millet", [79], "grain"),
    # 2026-12-26: fruit and nut pages. "lemons_limes" and "grapefruit" are also inside "citrus", cashews inside "nuts".
    "pears":        ("Pears", [521], "fresh pears"),
    "strawberries": ("Strawberries", [544], "fresh strawberries"),
    "mangoes":      ("Mangoes", [571], "fresh mangoes, guavas and mangosteens, one FAOSTAT item"),
    "pineapples":   ("Pineapples", [574], "fresh pineapples"),
    "coconuts":     ("Coconuts", [249], "coconuts in shell"),
    "dates":        ("Dates", [577], "dates"),
    "cashews":      ("Cashews", [217, 230], "cashew nuts in shell and shelled, product weight"),
    "lemons_limes": ("Lemons and limes", [497], "fresh lemons and limes"),
    "grapefruit":   ("Grapefruit", [507], "fresh grapefruit and pomelos"),
}
# Fertilizers come from FAOSTAT's separate fertilizer trade matrix (same schema, its own bulk file).
FERT_ITEMS = {
    "urea":         ("Urea", [4001], "urea, product weight"),
    "dap":          ("DAP", [4022], "diammonium phosphate, product weight"),
    "potash":       ("Potash", [4016], "potassium chloride (muriate of potash), product weight"),
}
ALL_ITEMS = {**ITEMS, **FERT_ITEMS}


def _item_map(items):
    out = defaultdict(list)
    for key, (_, codes, _) in items.items():
        for code in codes:
            out[code].append(key)
    return dict(out)
IMPORT_EL, EXPORT_EL = "5610", "5910"
# FAO aggregates that would double count their members
SKIP_M49 = {"159", "097"}  # China (incl. HK/Macao/Taiwan), EU-27


def upstream_stamp(url=BULK_URL):
    """-> {'etag', 'last_modified', 'length'} of a FAOSTAT bulk file, from a HEAD request (no download)."""
    req = urllib.request.Request(url, method="HEAD", headers={"User-Agent": "FoodShield-AI (+https://www.foodshield.nl)"})
    with urllib.request.urlopen(req, timeout=60) as r:
        h = r.headers
        return {"etag": (h.get("ETag") or "").strip('"') or None, "last_modified": h.get("Last-Modified"),
                "length": int(h.get("Content-Length") or 0) or None}


def same_upstream(stamp, have):
    """True only when the upstream file provably is the one the matrix was built from: same ETag, or, when the server
    sends no ETag, the same Last-Modified AND Content-Length as recorded at build time. Never inferred from the local
    zip's size and mtime (a re-download of a changed file can match both)."""
    if stamp.get("etag"):
        return have.get("bulk_etag") == stamp["etag"]
    return bool(stamp.get("last_modified") and stamp.get("length")
                and have.get("bulk_last_modified") == stamp["last_modified"] and have.get("bulk_length") == stamp["length"])


def _ensure_zip(path, url, stamp):
    if path.exists() and stamp and stamp.get("length") and path.stat().st_size != stamp["length"]:
        print(f"[get] cached {path.name} is {path.stat().st_size:,} bytes, upstream {stamp['length']:,}: re-downloading")
        path.unlink()
    if not path.exists():
        print(f"[get] {url}")
        tmp = path.with_suffix(".part")
        urllib.request.urlretrieve(url, tmp)
        tmp.rename(path)


def ensure_inputs(stamp=None, fert_stamp=None):
    CACHE.mkdir(parents=True, exist_ok=True)
    _ensure_zip(ZIP_PATH, BULK_URL, stamp)
    _ensure_zip(FERT_ZIP, FERT_URL, fert_stamp)
    if not REF_PATH.exists():
        urllib.request.urlretrieve(REF_URL, REF_PATH)


def m49_table():
    rows = json.loads(REF_PATH.read_text())["results"]
    out = {}
    for r in rows:
        iso = r.get("PartnerCodeIsoAlpha3") or ""
        if len(iso) == 3 and iso.isalpha() and not r.get("isGroup"):
            out[str(r["PartnerCode"]).zfill(3)] = iso
    out["156"] = "CHN"  # FAO "China, mainland"
    out["158"] = "TWN"
    return out


def read_matrix(m49, zip_path=None, items=None, vals=None, exp_reporters=None):
    """-> vals[key][year][(exporter, importer)] = {'imp': t, 'exp': t}, and
    exp_reporters[key][year] = countries that filed export declarations. Pass vals/exp_reporters to add a
    second bulk file (the fertilizer matrix) into the same tables."""
    item_to_keys = _item_map(items or ITEMS)
    vals = vals if vals is not None else defaultdict(lambda: defaultdict(lambda: defaultdict(dict)))
    exp_reporters = exp_reporters if exp_reporters is not None else defaultdict(lambda: defaultdict(set))
    unmapped = defaultdict(int)
    z = zipfile.ZipFile(zip_path or ZIP_PATH)
    name = next(i.filename for i in z.infolist() if "All_Data" in i.filename and i.filename.endswith(".csv"))
    reader = csv.reader(io.TextIOWrapper(z.open(name), encoding="latin-1"))
    h = next(reader)
    ix = {k: h.index(k) for k in ("Reporter Country Code (M49)", "Partner Country Code (M49)",
                                  "Item Code", "Element Code", "Year", "Unit", "Value")}
    n = 0
    for row in reader:
        n += 1
        if n % 10_000_000 == 0:
            print(f"  {n // 1_000_000}M rows", flush=True)
        el = row[ix["Element Code"]]
        if el != IMPORT_EL and el != EXPORT_EL:
            continue
        keys = item_to_keys.get(int(row[ix["Item Code"]]))
        if not keys:
            continue
        year = int(row[ix["Year"]])
        if year < MIN_YEAR or row[ix["Unit"]] != "t":
            continue
        rep = row[ix["Reporter Country Code (M49)"]].lstrip("'")
        par = row[ix["Partner Country Code (M49)"]].lstrip("'")
        if rep in SKIP_M49 or par in SKIP_M49:
            continue
        ri, pi = m49.get(rep), m49.get(par)
        if not ri or not pi or ri == pi:
            if not ri:
                unmapped[rep] += 1
            if not pi:
                unmapped[par] += 1
            continue
        try:
            v = float(row[ix["Value"]])
        except ValueError:
            continue
        if v <= 0:
            continue
        pair = (pi, ri) if el == IMPORT_EL else (ri, pi)  # (exporter, importer)
        k = "imp" if el == IMPORT_EL else "exp"
        for key in keys:
            slot = vals[key][year][pair]
            slot[k] = slot.get(k, 0.0) + v
            if el == EXPORT_EL:
                exp_reporters[key][year].add(ri)
    print(f"[read] {n:,} rows; unmapped M49 codes: {dict(sorted(unmapped.items(), key=lambda x: -x[1])[:8])}")
    return vals, exp_reporters


def corridor_values(pairs):
    out = {}
    for pair, d in pairs.items():
        if d.get("imp"):
            out[pair] = (d["imp"], "reported")
        elif d.get("exp"):
            out[pair] = (d["exp"], "mirror")
    return out


def pick_year(by_year):
    years = sorted(by_year)
    totals = {y: sum(v for v, _ in corridor_values(by_year[y]).values()) for y in years}
    best = years[-1]
    for y in reversed(years):
        prev = totals.get(y - 1)
        if prev is None or totals[y] >= 0.85 * prev:
            best = y
            break
    return best, totals


BIG_SHARE = 5.0      # % of world trade above which a silent exporter may be selling to any importer that files nothing
PAST_SHARE = 2.0     # % of the importer's purchases it supplied when it was last on record


def importer_totals(by_year):
    """{year: {importer: tonnes}} over every corridor on record."""
    out = {}
    for y, pairs in by_year.items():
        t = out[y] = defaultdict(float)
        for (_e, i), (v, _b) in corridor_values(pairs).items():
            t[i] += v
    return out


def silent_suppliers(by_year, totals, filed, year, importer, silent, world_pct):
    """Exporters whose sales to this importer the matrix cannot show: neither of the two filed for `year`.
    totals: importer_totals(by_year); silent: exporters that filed nothing that year; filed: {year: exporters that filed}; world_pct: {iso: % of world trade}.
    An exporter counts when it is large in the world, or when it supplied this importer in the last year on record
    (Russian maize to Iran is a small part of world trade and a large part of Iran's). A small exporter that never sold
    here is not named."""
    out = []
    for x in silent:
        if x == importer:
            continue
        if world_pct.get(x, 0) >= BIG_SHARE:
            out.append(x)
            continue
        for y in sorted((y for y in by_year if y < year), reverse=True):
            d = by_year[y].get((x, importer)) or {}
            if not d and x not in filed.get(y, ()):
                continue                                  # not on record that year either
            total = totals[y].get(importer)
            if total and 100 * (d.get("imp") or d.get("exp") or 0) / total >= PAST_SHARE:
                out.append(x)
            break
    return sorted(out)


def build(upstream=None, fert_upstream=None):
    ensure_inputs(upstream, fert_upstream)
    m49 = m49_table()
    vals, exp_reporters = read_matrix(m49)
    vals, exp_reporters = read_matrix(m49, FERT_ZIP, FERT_ITEMS, vals, exp_reporters)
    missing = [k for k in ALL_ITEMS if k not in vals]
    if missing:
        print(f"[warn] no rows read for: {', '.join(missing)}")
    empty_keys = missing
    out, blind, undeclared = {}, {}, {}
    for key, (label, codes, basis) in ALL_ITEMS.items():
        if key not in vals:
            continue
        year, totals = pick_year(vals[key])
        flows = corridor_values(vals[key][year])
        world = sum(v for v, _ in flows.values())
        imp_tot, exp_tot = defaultdict(float), defaultdict(float)
        for (e, i), (v, _) in flows.items():
            imp_tot[i] += v
            exp_tot[e] += v
        ranked = sorted(flows.items(), key=lambda kv: -kv[1][0])
        top = [{
            "from": e, "to": i, "t": round(v),
            "basis": b,
            "share_of_importer_pct": round(100 * v / imp_tot[i], 1) if imp_tot[i] else None,
            "share_of_world_pct": round(100 * v / world, 2) if world else None,
        } for (e, i), (v, b) in ranked[:TOP_N]]
        # Large exporters that filed no export declarations this year (Russia has published
        # none since 2022): their trade is seen only through importers that report, so it is
        # understated. Named so the page can say so rather than rank them low.
        silent = [e for e, _ in sorted(exp_tot.items(), key=lambda kv: -kv[1])[:25]
                  if e not in exp_reporters[key][year]]
        # Where the partner mix cannot be trusted: the importer filed nothing (every row is an exporter's declaration)
        # while a supplier files nothing either (Russia since 2022, Vietnam in 2024), so that supplier's sales are
        # invisible, the importer's total is a lower bound and no share of it is a share of its imports.
        declared = {i for (_e, i), (_v, b) in flows.items() if b == "reported"}
        world_pct = {e: 100 * v / world for e, v in exp_tot.items()} if world else {}
        totals_i = importer_totals(vals[key])
        all_silent = [e for e in exp_tot if e not in exp_reporters[key][year]]
        blind[key] = {i: m for i in imp_tot if i not in declared
                      and (m := silent_suppliers(vals[key], totals_i, exp_reporters[key], year, i, all_silent, world_pct))}
        undeclared[key] = set(imp_tot) - declared
        for f in top:
            if f["to"] in blind[key]:
                f["share_of_importer_pct"] = None
        mirror_share = sum(v for v, b in flows.values() if b == "mirror") / world if world else 0
        out[key] = {
            "label": label, "fao_items": codes, "basis": basis, "year": year,
            "matrix": "fertilizer" if key in FERT_ITEMS else "food",
            "world_t": round(world), "corridors_total": len(flows),
            "mirror_share_pct": round(100 * mirror_share, 1),
            "exporters_not_reporting": silent,
            "top_exporters": [{"iso": k, "t": round(v), "share_pct": round(100 * v / world, 1)}
                              for k, v in sorted(exp_tot.items(), key=lambda kv: -kv[1])[:12]],
            "top_importers": [{"iso": k, "t": round(v), "share_pct": round(100 * v / world, 1)}
                              for k, v in sorted(imp_tot.items(), key=lambda kv: -kv[1])[:12]],
            "flows": top,
            "totals_by_year_t": {str(y): round(t) for y, t in sorted(totals.items())},
        }
        print(f"[ok] {key:12s} {year}  world {world/1e6:8.2f} Mt  corridors {len(flows):5d}  mirror {100*mirror_share:4.1f}%")
    # Per-country view for the country panel and the Country tab: for every commodity, each
    # importer's total and top eight suppliers, and each exporter's total and top eight buyers.
    by_country = {}
    for key in ALL_ITEMS:
        if key not in vals:
            continue
        year = out[key]["year"]
        flows = corridor_values(vals[key][year])
        imp, exp = defaultdict(list), defaultdict(list)
        for (e, i), (v, b) in flows.items():
            imp[i].append((e, v, b))
            exp[e].append((i, v, b))
        for side, table in (("imp", imp), ("exp", exp)):
            for iso, lst in table.items():
                tot = sum(v for _, v, _ in lst)
                lst.sort(key=lambda x: -x[1])
                by_country.setdefault(iso, {"imp": {}, "exp": {}})[side][key] = {
                    "year": year, "t": round(tot), "n": len(lst),
                    "partners": [{"iso": p, "t": round(v), "share_pct": round(100 * v / tot, 1), "basis": b}
                                 for p, v, b in lst[:8]],
                }
    for key in out:
        for iso, rec in by_country.items():
            if key in rec["imp"]:
                rec["imp"][key]["declared"] = iso not in undeclared[key]
                if iso in blind[key]:
                    rec["imp"][key]["mix_incomplete"] = blind[key][iso]
    # Staples for the scenario engine and the supplier views, preloaded in one small file so a
    # run never depends on which country pages happen to be open.
    staples = ["wheat", "maize", "rice", "soybeans", "barley", "sorghum", "vegoils", "palmoil", "sugar", "pulses"]
    compact = {iso: {k: {"t": r["imp"][k]["t"], "y": r["imp"][k]["year"],
                         "p": [[q["iso"], q["t"], 1 if q["basis"] == "mirror" else 0] for q in r["imp"][k]["partners"]],
                         **({"x": r["imp"][k]["mix_incomplete"]} if r["imp"][k].get("mix_incomplete") else {})}
                     for k in staples if k in r["imp"]}
               for iso, r in by_country.items()}
    compact_exp = {iso: {k: r["exp"][k]["t"] for k in staples if k in r["exp"]} for iso, r in by_country.items()}
    (Path(__file__).resolve().parent.parent / "data" / "tm_staples.json").write_text(json.dumps({
        "_meta": {"generated_at": datetime.now(timezone.utc).isoformat(), "source": "FAOSTAT Detailed Trade Matrix (TM)", "version": "v1",
                  "notes": "imp[iso][commodity] = {t: imports in tonnes, y: year, p: [[partner, t, mirror 0/1] x8], "
                           "x: exporters whose sales are not in t, because neither they nor the importer reported}; exp[iso][commodity] = export tonnes."},
        "data": {"imp": compact, "exp": compact_exp}}, separators=(",", ":")))
    # One compact file per country (data/tm/EGY.json, a few kB), fetched only when that country
    # is opened: the whole set is ~5 MB and no page needs it at once.
    tm_dir = Path(__file__).resolve().parent.parent / "data" / "tm"
    tm_dir.mkdir(exist_ok=True)
    for old in tm_dir.glob("*.json"):
        old.unlink()
    stamp = datetime.now(timezone.utc).isoformat()
    for iso, payload in by_country.items():
        (tm_dir / f"{iso}.json").write_text(json.dumps({
            "_meta": {"generated_at": stamp, "source": "FAOSTAT Detailed Trade Matrix (TM)", "source_url": BULK_URL,
                      "notes": "imp/exp per commodity: tonnes, partner count, top eight partners with share and basis. declared: the importer "
                               "filed; mix_incomplete: exporters whose sales are missing, so t is a lower bound "
                               "(reported = importer's declaration; mirror = exporter's, importer did not report)."},
            "data": payload}, separators=(",", ":")))
    print(f"[OK] wrote {len(by_country)} per-country files to data/tm/")
    method = ("Corridor tonnes = importer-reported import quantity (FAO element 5610); where the importer did not "
              "report, the exporter-reported export quantity (5910) to it, flagged basis='mirror'. share_of_importer_pct is null where the importer filed nothing and a likely supplier neither: its total is then a lower bound. Items summed on "
              "a product-weight basis per commodity. Year = latest with a reported world total >= 85% of the year "
              "before. Top 300 corridors kept per commodity; shares are of the importer's total and of world trade. "
              f"Bulk file last modified {datetime.fromtimestamp(ZIP_PATH.stat().st_mtime, timezone.utc).date()}; "
              f"fertilizer bulk file {datetime.fromtimestamp(FERT_ZIP.stat().st_mtime, timezone.utc).date()}."
              + (f" No rows for: {', '.join(empty_keys)}." if empty_keys else ""))
    write_json("trade_matrix.json", out,
               source="FAOSTAT Detailed Trade Matrix (TM), bulk normalized download: " + BULK_URL
               + "; urea, DAP and potash from the FAOSTAT fertilizer trade matrix: " + FERT_URL,
               notes=method)
    if upstream:
        _stamp_meta(upstream, built=True, fert=fert_upstream, empty=empty_keys)


TM_JSON = Path(__file__).resolve().parent.parent / "data" / "trade_matrix.json"


def _stamp_meta(stamp, built, fert=None, empty=None):
    """Record which upstream file the matrix was built from (or was last checked against) in trade_matrix.json's _meta."""
    doc = json.loads(TM_JSON.read_text())
    m = doc["_meta"]
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    m["checked_at"] = now
    if built:
        m.update(bulk_etag=stamp.get("etag"), bulk_last_modified=stamp.get("last_modified"), bulk_length=stamp.get("length"))
        m["empty_keys"] = list(empty or [])
        if fert:
            m.update(fert_bulk_etag=fert.get("etag"), fert_bulk_last_modified=fert.get("last_modified"),
                     fert_bulk_length=fert.get("length"))
    m["schedule"] = ("checked against FAOSTAT on the 1st and 16th (rebuild-models.yml, --if-changed); rebuilt when the "
                     "bulk file's ETag changes")
    tmp = TM_JSON.with_suffix(TM_JSON.suffix + ".tmp")   # atomic: an interrupted write must not truncate the matrix
    tmp.write_text(json.dumps(doc, indent=2, ensure_ascii=False))
    os.replace(tmp, TM_JSON)


def main_if_changed():
    stamp = upstream_stamp()
    doc = json.loads(TM_JSON.read_text()) if TM_JSON.exists() else {}
    have = doc.get("_meta") or {}
    try:
        fert = upstream_stamp(FERT_URL)
    except Exception as e:   # the food check must not die with the fertilizer host; say so and keep the recorded stamp
        print(f"[warn] fertilizer bulk HEAD failed ({e}); treating the fertilizer matrix as unchanged this run")
        fert = {"etag": have.get("fert_bulk_etag"), "last_modified": have.get("fert_bulk_last_modified"),
                "length": have.get("fert_bulk_length")}
    fert_have = {"bulk_etag": have.get("fert_bulk_etag"), "bulk_last_modified": have.get("fert_bulk_last_modified"),
                 "bulk_length": have.get("fert_bulk_length")}
    # A commodity added to ALL_ITEMS since the last build is missing from the file: rebuild, or it never appears.
    absent = [k for k in ALL_ITEMS if k not in (doc.get("data") or {}) and k not in (have.get("empty_keys") or [])]
    # Identity comes only from what upstream says (ETag, else Last-Modified + Content-Length), checked against what was
    # recorded at build time. A file built before these stamps existed is rebuilt once rather than guessed equal.
    if same_upstream(stamp, have) and same_upstream(fert, fert_have) and not absent:
        _stamp_meta(stamp, built=False)
        print(f"[OK] FAOSTAT TM unchanged (ETag {stamp.get('etag')}, last modified {stamp.get('last_modified')}); stamped checked_at")
        return True
    print(f"[NEW] FAOSTAT TM or fertilizer bulk changed or unproven (ETag {have.get('bulk_etag')} -> {stamp.get('etag')}, "
          f"fertilizer {fert_have.get('bulk_etag')} -> {fert.get('etag')}; commodities not yet built: {absent or 'none'}); rebuilding")
    build(stamp, fert)
    return True


if __name__ == "__main__":
    if "--if-changed" in sys.argv:
        main_if_changed()
    else:
        build(upstream_stamp(), upstream_stamp(FERT_URL))
