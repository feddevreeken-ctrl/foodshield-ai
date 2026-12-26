#!/usr/bin/env python3
"""US harvested area by state and crop, from the newest USDA NASS Crop Production Annual Summary (keyless, CSV in a zip).

Output: data/ref/us_state_crop_area.json, in 1,000 acres for the newest year in the issue. build_crop_signals.py and
build_early_warning.py read it for the share of each US crop region. A failed or odd read keeps the last good file.
"""
from __future__ import annotations

import csv
import io
import re
import zipfile

import _nass
from _common import http_get, keep_last_good, write_json

OUT = "ref/us_state_crop_area.json"
PAGE = "https://esmis.nal.usda.gov/publication/crop-production-annual-summary"
# crop key: (start of the NASS table title, section to read inside a table split by type)
TABLES = {
    "corn": ("Corn Area Planted for All Purposes and Harvested for Grain", None),
    "soybeans": ("Soybeans for Beans Area Planted and Harvested", None),
    "wheat": ("All Wheat Area Planted and Harvested", None),
    "winter_wheat": ("Winter Wheat Area Planted and Harvested", None),
    "spring_wheat": ("Other Spring Wheat Area Planted and Harvested", None),
    "sorghum": ("Sorghum Area Planted for All Purposes and Harvested for Grain", None),
    "cotton": ("Cotton Area Planted and Harvested", "All"),
    "rice": ("Rice Area Planted and Harvested", "All rice"),
    "barley": ("Barley Area Planted and Harvested", None),
    "oats": ("Oat Area", None),
    "rye": ("Rye Area", None),
    "potatoes": ("Potato Area Planted and Harvested", None),
    "sugar_beet": ("Sugarbeet Area Planted and Harvested", None),
    "sugarcane": ("Sugarcane Area Harvested", "For sugar and seed"),
    "groundnuts": ("Peanut Area Planted and Harvested", None),
    "rapeseed": ("Canola Area Planted and Harvested", None),
    "sunflower": ("Sunflower Area Planted and Harvested", "All"),
    "beans": ("Dry Edible Bean Area Planted and Harvested, Yield, and Production - ", None),
}


def _value(s):
    try:
        return float(s)
    except ValueError:   # "(NA)", "(D)", "-"
        return None


def parse_table(text, section=None):
    """(year, {state or "United States": 1,000 acres harvested}) of one NASS CSV table, or None without that column."""
    rows = list(csv.reader(io.StringIO(text)))
    heads = [r for r in rows if len(r) > 2 and r[1] == "h"]
    col = year = None
    group = []
    for r in heads:
        if any("harvested" in c.lower() for c in r[3:]):
            group = r
        elif group and any(re.fullmatch(r"\d{4}", c) for c in r[3:]):
            hits = [(int(c), i) for i, c in enumerate(r) if re.fullmatch(r"\d{4}", c) and i < len(group)
                    and "harvested" in group[i].lower()]
            if hits:
                year, col = max(hits)
                break
    if col is None:
        return None
    out, now = {}, None
    for r in rows:
        if len(r) < 3 or r[1] != "d" or not r[2]:
            continue
        if not any(r[3:]):
            now = r[2]   # section header ("All", "Upland", "For sugar")
        elif (section is None or now == section) and col < len(r):
            v = _value(r[col])
            if v is not None:
                out.setdefault(re.sub(r"\s*\d+/$", "", r[2]), v)   # first block is area; later blocks are yield
    return year, out


def parse_zip(blob):
    z = zipfile.ZipFile(io.BytesIO(blob))
    crops = {}
    for name in sorted(n for n in z.namelist() if n.endswith(".csv") and "all_tables" not in n):
        text = z.read(name).decode("cp1252", "replace")
        title = next((r[2] for r in csv.reader(io.StringIO(text))
                      if len(r) > 2 and r[1] == "t" and not r[2].startswith("Crop Production")), "")
        title = re.sub(r"\s*[^\x00-\x7f]\s*", " - ", title)
        for key, (start, section) in TABLES.items():
            if title.startswith(start) and "by Commercial Class" not in title:
                got = parse_table(text, section)
                if got and got[1]:
                    c = crops.setdefault(key, {"year": got[0], "table": title, "states": {}})
                    for state, v in got[1].items():
                        c["states"].setdefault(state, v)
    for c in crops.values():
        c["united_states"] = c["states"].pop("United States", None)
    return crops


def problem(crops):
    """Why a parsed issue cannot be used, or None."""
    for key in TABLES:
        c = crops.get(key)
        if not c or not c["united_states"] or not c["states"]:
            return f"no harvested area for {key}"
        if sum(c["states"].values()) > c["united_states"] * 1.02:
            return f"{key} states add up to more than the United States total"
    return None


def main() -> int:
    try:
        links = _nass.zip_links(http_get(PAGE, headers={"Accept": "text/html"}).text, "cropan")   # knows reissues (_0, _1)
        url = links[max(links)]
        crops = parse_zip(http_get(url, timeout=90).content)
        why = problem(crops)
    except Exception as e:  # noqa: BLE001
        why = f"NASS annual summary unreadable ({type(e).__name__}: {str(e)[:120]})"
    if why:
        keep_last_good(OUT, why)
    write_json(OUT, crops, source="USDA NASS Crop Production Annual Summary",
               meta={"url": url, "page": PAGE, "unit": "1,000 acres harvested"})
    print(f"[OK] us_state_crop_area: {len(crops)} crops, year {max(c['year'] for c in crops.values())}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
