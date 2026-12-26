"""
FAOSTAT Food Balance Sheets — caloric shares of wheat / rice / maize per country.

This is the *structural* food-security pipeline that replaces the hand-curated
c.w / c.r / c.m fields in COUNTRIES with FAOSTAT-sourced caloric shares.

ARCHITECTURE NOTE (May 2026 audit):
  The FAOSTAT v1 query API does NOT reliably filter by area_code / item_code /
  element_code on the FBS domain — passing those parameters returns the entire
  domain (~350k rows). The official bulk-download ZIP is the correct interface:

    https://bulks-faostat.fao.org/production/FoodBalanceSheets_E_All_Data.zip

  - ~21 MB ZIP, no auth, no rate limit
  - Contains FoodBalanceSheets_E_All_Data.csv
  - Updated when FAO refreshes FBS (currently 2025-10-14, vintage 2010-2022)
  - Listed in the official bulkdownloads catalogue at
    https://faostatservices.fao.org/api/v1/en/bulkdownloads/FBS

We download once per refresh, parse to extract the four item-codes we need
(Grand Total + wheat + rice + maize), and compute caloric share per country.

INPUTS:
  element 664 = Food supply (kcal/capita/day)
  item   2901 = Grand Total
  item   2511 = Wheat and products
  item   2807 = Rice and products (FBS 2010+; the old FBSH legacy domain used 2805)
  item   2514 = Maize and products

Caloric share % = item kcal / Grand Total kcal × 100.

Output: data/country_caloric_shares.json
  {
    "_meta": { ... },
    "data": {
      "BEL": {
        "wheat_pct": 11.2, "rice_pct": 0.9, "maize_pct": 1.7,
        "total_kcal_per_day": 3760,
        "year": 2022,
        "source": "FAOSTAT Food Balance Sheets",
        "source_url": "https://www.fao.org/faostat/en/#data/FBS",
        "quality_flag": "sourced",
      },
      ...
    }
  }

Coverage is ~180 countries (every FBS-tracked country); the legacy / hand-entered
countries.json values become a fallback only for countries that FAOSTAT does not
publish FBS data for (typically small island states + recent statehood entities).

Notes for future maintainers:
  - "Direct caloric supply" only — indirect calories via animal feed are NOT counted.
    Mexico's tortilla maize is captured here; Mexico's feed maize for cattle is not.
  - When FAO publishes a newer FBS vintage, this script picks it up automatically
    on the next refresh because we always take the most-recent year per country.
"""
import csv
import io
import zipfile

from _common import http_get, keep_last_good, write_json

BULK_URL = "https://bulks-faostat.fao.org/production/FoodBalanceSheets_E_All_Data.zip"

# FAOSTAT FBS item codes (verified May 2026 via FAOSTAT /definitions/domain/FBS/item probe)
# Note: FBS (Food Balances, 2010-) uses item 2807 for rice. The legacy FBSH (Food Balances
# pre-2010) used item 2805 — confused them once; re-verified directly from the API.
ITEMS = {
    2901: "total",
    2511: "wheat",
    2807: "rice",
    2514: "maize",
}
ELEMENT_KCAL = 664   # Food supply (kcal/capita/day)

# v83 — the same zip also carries the supply balance, so cereal import
# dependency comes out of a download we were already paying for.
#
# Why this exists: FDRS component c[0] `import_dep` carries weight 0.23 — the
# single largest — and for all 214 countries it was a hand-authored literal with
# no source and no data year, stamped `as_of: "2026-05"`, which is an authoring
# date. It also feeds the import-dependency x economic-access amplifier, so it
# is the highest-leverage unsourced number on the site.
#
# Definition: FAO's own cereal import dependency ratio — imports as a share of
# domestic supply, across the three cereals this file already parses. Cereals
# rather than all food because summing tonnages across food groups mixes water
# content and means nothing; the cereal ratio is the standard published measure.
ELEMENT_IMPORTS = 5611   # Import quantity (1000 t)
ELEMENT_SUPPLY  = 5301   # Domestic supply quantity (1000 t)
CEREAL_ITEMS = {2511: "wheat", 2807: "rice", 2514: "maize"}

# FAO Country Code → ISO3 mapping.
# CANONICAL: pulled May 2026 from FAOSTAT /definitions/domain/FBS/area
# 174 real countries with ISO3 codes (excludes FAO regional aggregates and
# placeholders like X01/X06/X21). This is the authoritative list — do NOT
# hand-edit; regenerate from FAOSTAT if codes change.
FAO_AREA_TO_ISO3 = {
    1: "ARM", 2: "AFG", 3: "ALB", 4: "DZA", 7: "AGO", 8: "ATG", 9: "ARG", 10: "AUS",
    11: "AUT", 12: "BHS", 13: "BHR", 14: "BRB", 16: "BGD", 18: "BTN", 19: "BOL",
    20: "BWA", 21: "BRA", 23: "BLZ", 25: "SLB", 27: "BGR", 28: "MMR", 32: "CMR",
    33: "CAN", 35: "CPV", 38: "LKA", 40: "CHL", 41: "CHN", 44: "COL", 45: "COM",
    46: "COG", 48: "CRI", 49: "CUB", 50: "CYP", 52: "AZE", 54: "DNK", 56: "DOM",
    57: "BLR", 58: "ECU", 59: "EGY", 60: "SLV", 63: "EST", 70: "PYF", 72: "DJI",
    73: "GEO", 74: "GAB", 75: "GMB", 79: "DEU", 80: "BIH", 81: "GHA", 83: "KIR",
    84: "GRC", 86: "GRD", 89: "GTM", 90: "GIN", 91: "GUY", 93: "HTI", 95: "HND",
    96: "HKG", 97: "HUN", 98: "HRV", 99: "ISL", 100: "IND", 101: "IDN", 102: "IRN",
    103: "IRQ", 104: "IRL", 105: "ISR", 106: "ITA", 107: "CIV", 108: "KAZ",
    109: "JAM", 112: "JOR", 113: "KGZ", 114: "KEN", 115: "KHM", 116: "PRK",
    117: "KOR", 118: "KWT", 119: "LVA", 120: "LAO", 121: "LBN", 122: "LSO",
    123: "LBR", 124: "LBY", 126: "LTU", 127: "MHL", 128: "MAC", 129: "MDG",
    130: "MWI", 131: "MYS", 132: "MDV", 134: "MLT", 136: "MRT", 137: "MUS",
    138: "MEX", 141: "MNG", 143: "MAR", 144: "MOZ", 146: "MDA", 147: "NAM",
    148: "NRU", 149: "NPL", 150: "NLD", 153: "NCL", 154: "MKD", 155: "VUT",
    156: "NZL", 157: "NIC", 158: "NER", 159: "NGA", 162: "NOR", 165: "PAK",
    166: "PAN", 167: "CZE", 168: "PNG", 169: "PRY", 170: "PER", 171: "PHL",
    173: "POL", 174: "PRT", 175: "GNB", 176: "TLS", 179: "QAT", 181: "ZWE",
    183: "ROU", 184: "RWA", 185: "RUS", 188: "KNA", 189: "LCA", 191: "VCT",
    193: "STP", 194: "SAU", 195: "SEN", 196: "SYC", 197: "SLE", 198: "SVN",
    199: "SVK", 202: "ZAF", 203: "ESP", 207: "SUR", 208: "TJK", 209: "SWZ",
    210: "SWE", 211: "CHE", 212: "SYR", 213: "TKM", 214: "TWN", 215: "TZA",
    216: "THA", 219: "TON", 220: "TTO", 221: "OMN", 222: "TUN", 223: "TUR",
    225: "ARE", 226: "UGA", 227: "TUV", 229: "GBR", 230: "UKR", 231: "USA",
    233: "BFA", 234: "URY", 235: "UZB", 236: "VEN", 237: "VNM", 238: "ETH",
    244: "WSM", 249: "YEM", 250: "COD", 251: "ZMB", 255: "BEL", 256: "LUX",
    272: "SRB", 273: "MNE",
    # v23 — missing FAOSTAT area codes found via the all-country sourcing sweep.
    # France/Finland/Brunei/Fiji/Eq.Guinea/Dominica were absent from this map, so
    # their w/r/m caloric shares fell back to legacy 0 (France stuck at 33% sourced).
    # These are the correct FAO area codes; FAO DOES publish FBS for them.
    68: "FRA", 67: "FIN", 26: "BRN", 66: "FJI", 61: "GNQ", 55: "DMA",
}

# Some FAO area codes are ambiguous in older mappings. We resolve at parse time
# by also checking Area name when ISO3 collision is detected.
NAME_TO_ISO3 = {
    "Belgium": "BEL", "Netherlands (Kingdom of the)": "NLD", "Netherlands": "NLD",
    "United States of America": "USA", "United Kingdom of Great Britain and Northern Ireland": "GBR",
    "Russian Federation": "RUS", "China, mainland": "CHN", "China": "CHN",
    "Iran (Islamic Republic of)": "IRN", "Republic of Korea": "KOR", "South Korea": "KOR",
    "Democratic People's Republic of Korea": "PRK",
    "Bolivia (Plurinational State of)": "BOL", "Venezuela (Bolivarian Republic of)": "VEN",
    "Viet Nam": "VNM", "Lao People's Democratic Republic": "LAO",
    "Türkiye": "TUR", "Turkey": "TUR", "Czechia": "CZE", "Czech Republic": "CZE",
    "Republic of Moldova": "MDA", "Sudan": "SDN", "South Sudan": "SSD", "Zambia": "ZMB",
    "United Republic of Tanzania": "TZA", "Tanzania": "TZA",
    "Egypt": "EGY", "Saudi Arabia": "SAU", "Nigeria": "NGA", "Ethiopia": "ETH",
    "Bangladesh": "BGD", "Philippines": "PHL", "Mexico": "MEX", "Yemen": "YEM",
    "Somalia": "SOM", "Afghanistan": "AFG", "Haiti": "HTI", "Russian Federation": "RUS",
    "North Korea": "PRK", "Cabo Verde": "CPV", "Cape Verde": "CPV",
    "Côte d'Ivoire": "CIV", "Cote d'Ivoire": "CIV",
    "Bahamas": "BHS", "Trinidad and Tobago": "TTO",
    "United Arab Emirates": "ARE", "Bahrain": "BHR", "Oman": "OMN", "Qatar": "QAT",
    "Iraq": "IRQ", "Israel": "ISR", "Jordan": "JOR", "Kuwait": "KWT",
    "Lebanon": "LBN", "Syrian Arab Republic": "SYR", "Syria": "SYR",
    "Brunei Darussalam": "BRN", "Brunei": "BRN", "Cambodia": "KHM",
    "Hong Kong SAR": "HKG", "Singapore": "SGP", "Japan": "JPN",
}


def main():
    print(f"[INFO] FAOSTAT FBS bulk download → {BULK_URL}")
    try:
        r = http_get(BULK_URL, timeout=180, headers={"Accept": "application/zip,*/*"})
    except Exception as e:
        keep_last_good("country_caloric_shares.json", f"Bulk download failed: {e}")

    zip_bytes = r.content
    if not zip_bytes or len(zip_bytes) < 1024:
        keep_last_good("country_caloric_shares.json", f"Bulk download returned empty body ({len(zip_bytes) if zip_bytes else 0} bytes)")

    # Open ZIP, find the CSV inside (filename: FoodBalanceSheets_E_All_Data.csv)
    try:
        zf = zipfile.ZipFile(io.BytesIO(zip_bytes))
    except zipfile.BadZipFile as e:
        keep_last_good("country_caloric_shares.json", f"ZIP parse failed: {e}")

    csv_member = None
    for name in zf.namelist():
        if name.endswith(".csv") and "All_Data" in name and "Normalized" not in name:
            csv_member = name
            break
    if not csv_member:
        # Fall back to first CSV
        for name in zf.namelist():
            if name.endswith(".csv"):
                csv_member = name
                break
    if not csv_member:
        keep_last_good("country_caloric_shares.json", f"No CSV found in ZIP: {zf.namelist()}")

    print(f"[INFO] Reading {csv_member} from ZIP ({len(zip_bytes)//1024} KB)")
    raw = zf.read(csv_member).decode("utf-8", errors="replace")
    reader = csv.DictReader(io.StringIO(raw))

    # FAOSTAT "All Data" (wide) format columns we care about:
    #   Area Code, Area, Item Code, Item, Element Code, Element, Y2020, Y2021, ..., Y2022
    # The most recent populated year column is the one we want.
    fieldnames = reader.fieldnames or []
    year_cols = sorted(
        [f for f in fieldnames if f.startswith("Y") and f[1:].isdigit()],
        reverse=True
    )
    if not year_cols:
        keep_last_good("country_caloric_shares.json", f"No Y-prefix year columns in CSV header: {fieldnames[:10]}")
    print(f"[INFO] Year columns found: {year_cols[:5]}... (newest first)")

    # Collect raw kcal per (iso3, item_code) using the latest non-empty year per row
    raw_data = {}   # iso3 → {item_key: kcal, '_year': int, '_country': str}
    dep_raw = {}    # iso3 → {'imports': kt, 'supply': kt, '_year': int, '_items': set}
    rows_seen = 0
    for row in reader:
        rows_seen += 1
        _elem = _int(row.get("Element Code"))
        ic = _int(row.get("Item Code"))
        # Supply-balance pass for cereal import dependency, alongside the kcal pass.
        if _elem in (ELEMENT_IMPORTS, ELEMENT_SUPPLY) and ic in CEREAL_ITEMS:
            _an = (row.get("Area") or "").strip()
            _iso = NAME_TO_ISO3.get(_an) or FAO_AREA_TO_ISO3.get(_int(row.get("Area Code")))
            if _iso:
                for yc in year_cols:
                    v = _num(row.get(yc))
                    if v is not None:
                        _yr = int(yc[1:])
                        _slot = dep_raw.setdefault(_iso, {"imports": 0.0, "supply": 0.0,
                                                          "_year": None, "_items": set(), "_by": {}})
                        if _elem == ELEMENT_IMPORTS:
                            _slot["imports"] += max(0.0, v)
                        else:
                            _slot["supply"] += max(0.0, v)
                        _slot["_items"].add(CEREAL_ITEMS[ic])
                        _slot["_by"].setdefault(CEREAL_ITEMS[ic], {})[
                            "imports_kt" if _elem == ELEMENT_IMPORTS else "supply_kt"] = round(max(0.0, v), 1)
                        if _slot["_year"] is None or _yr > _slot["_year"]:
                            _slot["_year"] = _yr
                        break
        if _elem != ELEMENT_KCAL:
            continue
        if ic not in ITEMS:
            continue
        item_key = ITEMS[ic]
        area_name = (row.get("Area") or "").strip()
        ac = _int(row.get("Area Code"))
        iso3 = NAME_TO_ISO3.get(area_name) or FAO_AREA_TO_ISO3.get(ac)
        if not iso3:
            continue
        # Find the most recent year with a value
        latest_year = None
        latest_val = None
        for yc in year_cols:
            v = _num(row.get(yc))
            if v is not None and v > 0:
                latest_year = int(yc[1:])
                latest_val = v
                break
        if latest_val is None:
            continue
        slot = raw_data.setdefault(iso3, {"_country": area_name})
        # If we already have this item key from a more recent year, keep the newer one
        existing_year = slot.get("_year_" + item_key)
        if existing_year is None or latest_year > existing_year:
            slot[item_key] = latest_val
            slot["_year_" + item_key] = latest_year
        # Track the most-recent total year as the country's reference year
        if item_key == "total":
            existing = slot.get("_year")
            if existing is None or latest_year > existing:
                slot["_year"] = latest_year

    print(f"[INFO] Parsed {rows_seen} CSV rows, kept data for {len(raw_data)} countries")

    # Compute shares
    out = {}
    for iso3, slot in raw_data.items():
        total = slot.get("total")
        if not total or total <= 0:
            continue
        wheat = slot.get("wheat", 0) or 0
        rice  = slot.get("rice",  0) or 0
        maize = slot.get("maize", 0) or 0
        out[iso3] = {
            "wheat_pct": round(wheat / total * 100, 2),
            "rice_pct":  round(rice  / total * 100, 2),
            "maize_pct": round(maize / total * 100, 2),
            "total_kcal_per_day": round(total, 1),
            "wheat_kcal": round(wheat, 1),
            "rice_kcal":  round(rice, 1),
            "maize_kcal": round(maize, 1),
            "year": slot.get("_year"),
            "country": slot.get("_country"),
            "source": "FAOSTAT Food Balance Sheets",
            "source_url": "https://www.fao.org/faostat/en/#data/FBS",
            "method": "kcal/capita/day (element 664), item-share of Grand Total (item 2901)",
            "quality_flag": "sourced",
        }

    print(f"[INFO] Wrote caloric shares for {len(out)} countries")
    # Coverage floor: the FBS covers ~180 countries; fewer than 100 means a
    # broken parse or vintage, not a real result.
    if len(out) < 100:
        keep_last_good("country_caloric_shares.json", f"Only {len(out)} countries parsed (floor 100)")

    write_json(
        "country_caloric_shares.json",
        out,
        source=("FAOSTAT FBS bulk download "
                "(bulks-faostat.fao.org/production/FoodBalanceSheets_E_All_Data.zip)"),
        notes=(
            "Wheat / rice / maize caloric share % of total daily caloric supply per country. "
            "Direct food calories only — does NOT count indirect calories via animal feed. "
            f"Covered {len(out)} of {len(FAO_AREA_TO_ISO3)} mapped countries. "
            "Most-recent populated year per country (typically 2022 in the current FBS vintage)."
        ),
    )

    _write_import_dependency(dep_raw)


def _write_import_dependency(dep_raw):
    """Cereal import dependency per ISO3, from the FBS supply balance."""
    out = {}
    for iso3, slot in dep_raw.items():
        imports, supply = slot.get("imports") or 0.0, slot.get("supply") or 0.0
        if supply <= 0:
            continue
        # Re-exporting entrepots (Singapore, Netherlands) can post imports above
        # domestic supply. Clamp at 100: the component asks how exposed a country
        # is to an import cut-off, and "more than totally" is not a thing.
        dep = max(0.0, min(100.0, imports / supply * 100.0))
        out[iso3] = {
            "import_dependency_pct": round(dep, 1),
            # The unclamped ratio, so a re-exporting entrepot is visible as one
            # rather than silently pinned at the 100% ceiling. Rotterdam and
            # Antwerp move far more grain than their countries eat.
            "import_dependency_raw_pct": round(imports / supply * 100.0, 1),
            "imports_kt": round(imports, 1),
            "domestic_supply_kt": round(supply, 1),
            "cereals": sorted(slot.get("_items") or []),
            # Per cereal, so the risk score can pick the staple that brings in the most food calories
            # (build_countries_dataset.staple_supplier_conc).
            "by_cereal": slot.get("_by") or {},
            "year": slot.get("_year"),
            "source": "FAOSTAT Food Balance Sheets (cereal import dependency ratio)",
            "source_url": "https://www.fao.org/faostat/en/#data/FBS",
            "method": ("Sum of import quantity (element 5611) divided by sum of domestic "
                       "supply quantity (element 5301) across wheat, rice and maize, "
                       "expressed 0-100. FAO's cereal import dependency ratio."),
            "quality_flag": "sourced",
        }
    print(f"[INFO] Cereal import dependency for {len(out)} countries")
    for ref in ("EGY", "NGA", "COD", "SOM", "USA", "FRA", "JPN"):
        if ref in out:
            r = out[ref]
            print(f"  [ref] {ref}: {r['import_dependency_pct']}% "
                  f"({r['imports_kt']:,.0f} / {r['domestic_supply_kt']:,.0f} kt, {r['year']})")
    if len(out) < 100:
        keep_last_good("faostat_import_dep.json", f"Only {len(out)} countries parsed (floor 100)")
    write_json(
        "faostat_import_dep.json", out,
        source="FAOSTAT Food Balance Sheets bulk download",
        notes=(
            "Cereal import dependency ratio: cereal imports as a share of cereal "
            "domestic supply, per FAO's own definition, across wheat, rice and maize. "
            "Replaces the hand-authored FDRS c[0] literal, which carried weight 0.23 "
            "with no source and no data year. Clamped to 0-100 — re-exporting "
            "entrepots can post imports above domestic supply. "
            f"Covered {len(out)} countries."
        ),
    )
    return out


def _num(v):
    try:
        return float(v) if v not in (None, "", "..") else None
    except (TypeError, ValueError):
        return None


def _int(v):
    try:
        return int(float(v))
    except (TypeError, ValueError):
        return None


if __name__ == "__main__":
    main()
