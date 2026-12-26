#!/usr/bin/env python3
"""Production by country for the fruit and nut commodity pages, from FAOSTAT's crops bulk file (QCL).

Writes one entry per crop into data/commodity_flows.json: a `balances` row per country (production only, 1,000 MT) and
the FAOSTAT world total by year. No consumption, trade balance, company or forecast is written: FAOSTAT's production
file holds none. Trade corridors are not copied here; the pages read them from data/trade_matrix.json and data/tm/
(scripts/build_trade_matrix.py). Rows FAOSTAT flags as estimated or imputed are marked modelled.

    python3 scripts/build_fruit_production.py    (rebuild-models.yml, 1st and 16th; 34 MB download)
Cache: $FOODSHIELD_CACHE or ~/.cache/foodshield.
"""
from __future__ import annotations

import csv
import io
import os
import sys
import urllib.request
import zipfile
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from _common import DATA_DIR  # noqa: E402
import _inplace  # noqa: E402
import build_trade_matrix as TM  # noqa: E402

QCL_URL = "https://bulks-faostat.fao.org/production/Production_Crops_Livestock_E_All_Data_(Normalized).zip"
# dataKey -> (FAOSTAT item code, what the item holds)
CROPS = {
    "pears": (521, "pears"),
    "strawberries": (544, "strawberries"),
    "mangoes": (571, "mangoes, guavas and mangosteens (one FAOSTAT item)"),
    "pineapples": (574, "pineapples"),
    "coconuts": (249, "coconuts in shell"),
    "dates": (577, "dates"),
    "cashews": (217, "cashew nuts in shell"),
    "lemons_limes": (497, "lemons and limes"),
    "grapefruit": (507, "grapefruit and pomelos"),
}
PRODUCTION, WORLD, SKIP_M49 = "5510", "001", TM.SKIP_M49


def read(path):
    """-> {item: {m49: {year: (tonnes, flag)}}} for the production element of the listed items."""
    want = {str(code) for code, _ in CROPS.values()}
    out = {}
    with zipfile.ZipFile(path) as z:
        name = next(n for n in z.namelist() if "All_Data" in n and n.endswith(".csv"))
        for r in csv.DictReader(io.TextIOWrapper(z.open(name), encoding="latin-1")):
            if r["Item Code"] not in want or r["Element Code"] != PRODUCTION or r["Unit"] != "t" or not r["Value"]:
                continue
            m49 = r["Area Code (M49)"].lstrip("'")
            out.setdefault(int(r["Item Code"]), {}).setdefault(m49, {})[int(r["Year"])] = (float(r["Value"]), r["Flag"])
    return out


def kt(t):
    return round(t / 1000, 1)


def entry(rows, what, m49):
    world = rows[WORLD]
    year = max(world)
    years = [y for y in range(year - 4, year + 1) if y in world]
    balances = {}
    for code, by_year in rows.items():
        iso = m49.get(code)
        if not iso or code in SKIP_M49 or year not in by_year or by_year[year][0] <= 0:
            continue
        t, flag = by_year[year]
        modelled = flag in ("E", "I")
        balances[iso] = {"iso3": iso, "prod": kt(t), "year": str(year), "src": "faostat",
                         "flag": "modeled" if modelled else "sourced",
                         "note": f"FAOSTAT production {year}, {what}: {round(t):,} MT"
                                 + (" (FAOSTAT estimate)." if modelled else ".")}
    return {
        "unit": "kt",
        "balances": dict(sorted(balances.items(), key=lambda kv: -kv[1]["prod"])),
        "flows": [],
        "rankings": {},
        "companies": [],
        "global": {"years": years, "production": [kt(world[y][0]) for y in years], "src": "faostat",
                   "note": f"FAOSTAT QCL world production of {what}, 1,000 MT, as published."},
    }


def main():
    TM.CACHE.mkdir(parents=True, exist_ok=True)
    path = TM.CACHE / "faostat_qcl.zip"
    stamp = TM.upstream_stamp(QCL_URL) if os.environ.get("GITHUB_ACTIONS") else None
    TM._ensure_zip(path, QCL_URL, stamp)
    if not TM.REF_PATH.exists():
        urllib.request.urlretrieve(TM.REF_URL, TM.REF_PATH)
    data, m49 = read(path), TM.m49_table()
    m49["156"] = "CHN"   # QCL "China, mainland" carries M49 156; the aggregate "China" is 159 (skipped)
    target = DATA_DIR / "commodity_flows.json"
    doc, style = _inplace.load(target)
    for key, (code, what) in CROPS.items():
        rows = data.get(code) or {}
        if WORLD not in rows:   # keep the last good entry
            raise RuntimeError(f"no world production row for FAOSTAT item {code} ({key})")
        e = entry(rows, what, m49)
        doc["commodities"][key] = e
        top = next(iter(e["balances"]))
        print(f"[ok] {key:13s} world {e['global']['production'][-1]:>9,.1f} kt {e['global']['years'][-1]}  "
              f"{len(e['balances'])} countries, largest {top}")
    doc.setdefault("_sources", {})["faostatQCL"] = {
        "id": "faostatQCL", "label": "FAOSTAT Crops and livestock products (production)", "short": "FAOSTAT QCL",
        "url": "https://www.fao.org/faostat/en/#data/QCL", "accessed": datetime.now(timezone.utc).date().isoformat()}
    _inplace.save(target, doc, style)


if __name__ == "__main__":
    main()
