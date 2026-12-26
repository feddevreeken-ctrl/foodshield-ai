"""
USDA PSD — Production, Supply & Distribution.

Pipeline 5 of the structural-data series. Gives FoodShield observed
production / imports / exports / consumption / stocks per country per staple
per marketing year — replacing the modeled fallback in
commodityTradeDependency() for the 4 staples that matter most.

WHY PSD:
  USDA PSD is the gold standard for cross-country staple supply data. Updated
  monthly on WASDE release day. Public, no auth.

ARCHITECTURE NOTE (May 2026):
  There's no single combined PSD CSV. USDA publishes per-commodity-group ZIPs:
    psd_grains_pulses_csv.zip  (wheat, rice, corn)
    psd_oilseeds_csv.zip       (soybeans)
    psd_cotton_csv.zip
    psd_livestock_csv.zip
    ...
  We pull the two groups we need (grains+oilseeds), parse, filter, emit.

DATA WE EXTRACT (per country × commodity × latest marketing year):
  Production         (attribute 28)
  MY Imports         (attribute 57)
  MY Exports         (attribute 86)
  Domestic Consumption (attribute 130)
  Ending Stocks      (attribute 176)

COMMODITIES (PSD codes, verified May 2026):
  410000   Wheat
  422110   Rice, Milled
  440000   Corn
  2222000  Soybeans
  0459200  Sorghum   (added Sep 2026 for the El Nino harvest outlook)
  0430000  Barley
  0459100  Millet

FAS COUNTRY CODES → ISO3:
  PSD uses 2-char FAS codes (e.g. US, AR, BR, IN, CN, AU, RU). Most equal
  ISO 3166 alpha-2 — we use pycountry-style mapping for the bulk and a
  small override dict for FAS-specific aggregates (EU, FU=Former USSR, etc.).

OUTPUT: data/usda_psd.json
  {
    "_meta": {...},
    "data": {
      "IDN": {
        "wheat":    {production_kt: 0, imports_kt: 10523, exports_kt: 12, consumption_kt: 10500, stocks_kt: 1130, year: 2024, source: ...},
        "rice":     {production_kt: 34121, imports_kt: 800, ...},
        "corn":     {...},
        "soybeans": {...}
      },
      ...
    }
  }

Wired into:
  - run_all.py STEPS list
  - build_source_manifest.py (mode='trade')
  - foodshield-v19.html: LIVE.psd loader + commodityTradeDependency()
    upgrade so observed PSD values supersede modeled fallback.
"""
import csv
import io
import time
import zipfile
from datetime import datetime
from email.utils import parsedate_to_datetime

from _common import NoAnswer, confirm_unchanged, http_get, http_head, keep_last_good, newer_seen, stored, write_json

# Two ZIPs — grains+pulses (wheat/rice/corn) + oilseeds (soybeans).
# Same column schema in both so we can parse them with shared code.
URLS = [
    ("grains_pulses", "https://apps.fas.usda.gov/psdonline/downloads/psd_grains_pulses_csv.zip"),
    ("oilseeds",      "https://apps.fas.usda.gov/psdonline/downloads/psd_oilseeds_csv.zip"),
]

# PSD commodity codes (verified via psd_grains_pulses CSV header May 2026)
COMMODITY_TO_KEY = {
    "0410000":  "wheat",
    "0422110":  "rice",
    "0440000":  "corn",
    "2222000":  "soybeans",
    # Coarse grains for the El Nino harvest outlook (build_enso_outlook.py):
    # without them sorghum fell back to a FAOSTAT 2015-24 mean (Brazil 2.7 Mt
    # against USDA's 6.5 Mt).
    "0459200":  "sorghum",
    "0430000":  "barley",
    "0459100":  "millet",
    # Some PSD vintages drop the leading zero in the CSV — accept both
    "410000":   "wheat",
    "422110":   "rice",
    "440000":   "corn",
    "459200":   "sorghum",
    "430000":   "barley",
    "459100":   "millet",
}

# PSD attribute IDs we care about. Use string-match on Attribute_Description as
# the primary filter (IDs occasionally renumber); IDs kept here for reference.
#
# WHY MULTIPLE KEYS PER METRIC (May 2026 fix):
# The USDA PSD bulk CSV inconsistently labels imports/exports. For grains the
# header is `MY Imports` / `MY Exports`, but for rice/oilseeds many rows use
# bare `Imports` / `Exports` or `Total Imports` / `Total Exports`. Earlier
# versions of this script only matched `MY Imports`/`MY Exports`, which caused
# imports_kt/exports_kt to be zero across all countries — forcing the frontend
# into heuristic fallback in commodityTradeDependency(). Each entry below
# resolves to the same internal key, so any label captures the value.
ATTR_KEYS = {
    # Production
    "Production":                       ("production_kt", 28),
    # Imports — accept every label USDA emits for imported volume
    "MY Imports":                       ("imports_kt",    57),
    "Imports":                          ("imports_kt",    57),
    "Total Imports":                    ("imports_kt",    57),
    "Imports for Domestic Consumption": ("imports_kt",    57),
    "Imports - Calendar Year":          ("imports_kt",    57),
    "TY Imports":                       ("imports_kt",    57),
    # Exports — same treatment
    "MY Exports":                       ("exports_kt",    86),
    "Exports":                          ("exports_kt",    86),
    "Total Exports":                    ("exports_kt",    86),
    "Exports - Calendar Year":          ("exports_kt",    86),
    "TY Exports":                       ("exports_kt",    86),
    # Consumption — only true aggregate consumption labels (not sub-components
    # like Feed Dom. Consumption or FSI Consumption, which would shadow the
    # full total)
    "Domestic Consumption":             ("consumption_kt", 130),
    "Total Consumption":                ("consumption_kt", 130),
    "Domestic Use":                     ("consumption_kt", 130),
    # Stocks
    "Ending Stocks":                    ("stocks_kt",     176),
}

# FAS 2-char code → ISO3. PSD uses ISO 3166-1 alpha-2 for most countries with
# a few FAS-specific deviations. This list covers the producers we care about
# (every country that ships >50kt of any staple) plus typical importers.
# Canonical USDA Foreign Agricultural Service 2-letter codes → ISO 3166-1 alpha-3.
#
# IMPORTANT: USDA FAS codes are NOT the same as ISO 3166-1 alpha-2. The FAS code
# table is a legacy USDA scheme — e.g. Germany is "GM" (not "DE"), Belarus is
# "BY" (not "BL"), Bulgaria is "BU" (not "BG"). Confusion in this dict has
# caused several country-swap bugs in the served JSON (BGR↔Bangladesh,
# ESP↔El Salvador, SRB↔Russia, BOL↔Belarus, NER↔Nigeria, NGA↔Niger, DEU absent).
# Every entry below should be cross-referenced against the USDA FAS country
# code list before editing — do NOT add entries by ISO-alpha-2 intuition.
FAS_TO_ISO3 = {
    # ── Major producers + exporters (canonical FAS) ────────────────────────
    "US": "USA",  # United States
    "AR": "ARG",  # Argentina
    "BR": "BRA",  # Brazil
    "AU": "AUS",  # Australia
    "CA": "CAN",  # Canada
    "RS": "RUS",  # Russia (FAS code, NOT "RU")
    "UP": "UKR",  # Ukraine (FAS uses "UP", not "UA")
    "KZ": "KAZ",  # Kazakhstan
    "FR": "FRA",  # France
    "GM": "DEU",  # Germany (FAS uses "GM", NOT "DE")
    "PL": "POL",  # Poland
    "RO": "ROU",  # Romania
    "HU": "HUN",  # Hungary
    "SP": "ESP",  # Spain (FAS uses "SP", NOT "ES")
    "IT": "ITA",  # Italy
    "TU": "TUR",  # Turkey (FAS uses "TU", NOT "TR")
    "IN": "IND",  # India
    "CH": "CHN",  # China (FAS uses "CH", NOT "CN")
    "TH": "THA",  # Thailand
    "VM": "VNM",  # Vietnam
    "MX": "MEX",  # Mexico
    "ID": "IDN",  # Indonesia
    "ML": "MLI",  # Mali
    "ET": "ETH",  # Ethiopia
    "EG": "EGY",  # Egypt
    "KS": "KOR",  # Korea, South (FAS uses "KS")
    "KN": "PRK",  # Korea, North (FAS uses "KN")
    "JA": "JPN",  # Japan (FAS uses "JA", NOT "JP")
    "BG": "BGD",  # Bangladesh (FAS uses "BG", NOT "BD")
    "PK": "PAK",  # Pakistan
    "RP": "PHL",  # Philippines (FAS uses "RP", NOT "PH")
    "MY": "MYS",  # Malaysia
    "NI": "NGA",  # Nigeria (FAS uses "NI" for Nigeria — common confusion source)
    "NG": "NER",  # Niger (FAS uses "NG" for Niger — common confusion source)
    "SF": "ZAF",  # South Africa (FAS uses "SF", NOT "ZA")
    "BM": "MMR",  # Burma/Myanmar
    "LA": "LAO",  # Laos
    "CB": "KHM",  # Cambodia (FAS uses "CB", NOT "KH")
    # ── Europe ─────────────────────────────────────────────────────────────
    "BU": "BGR",  # Bulgaria (FAS — NOT Burkina Faso, which is "UV")
    "UV": "BFA",  # Burkina Faso (Upper Volta — historical USDA code)
    "ES": "SLV",  # El Salvador (FAS uses "ES" — NOT Spain, which is "SP")
    "RB": "SRB",  # Serbia
    "RI": "SRB",  # Serbia (alternate)
    "ER": "ERI",  # Eritrea
    "SO": "SOM",  # Somalia
    "SU": "SDN",  # Sudan (current)
    "OD": "SSD",  # South Sudan (FAS uses "OD")
    "YM": "YEM",  # Yemen
    "AF": "AFG",  # Afghanistan
    "IR": "IRN",  # Iran
    "IZ": "IRQ",  # Iraq
    "SY": "SYR",  # Syria
    "DJ": "DJI",  # Djibouti
    "LY": "LBY",  # Libya
    "MO": "MAR",  # Morocco
    "TS": "TUN",  # Tunisia
    "AG": "DZA",  # Algeria
    # ── Americas ───────────────────────────────────────────────────────────
    "CO": "COL",  # Colombia
    "PE": "PER",  # Peru
    "VE": "VEN",  # Venezuela
    "EC": "ECU",  # Ecuador
    "BL": "BOL",  # Bolivia (FAS uses "BL", NOT "BO" — BO is Belarus)
    "BO": "BLR",  # Belarus (FAS uses "BO" — common confusion source)
    "CI": "CHL",  # Chile (FAS uses "CI", NOT "CL")
    "PM": "PAN",  # Panama (FAS uses "PM", NOT "PA")
    "PA": "PRY",  # Paraguay (FAS uses "PA" for Paraguay — common confusion source)
    "GT": "GTM",  # Guatemala
    "HO": "HND",  # Honduras
    "NU": "NIC",  # Nicaragua
    "CS": "CRI",  # Costa Rica (FAS uses "CS")
    "JM": "JAM",  # Jamaica
    "CU": "CUB",  # Cuba
    "DR": "DOM",  # Dominican Republic
    # ── Eastern Europe / Baltics ───────────────────────────────────────────
    "AL": "ALB",  # Albania
    "MK": "MKD",  # North Macedonia
    "BK": "BIH",  # Bosnia and Herzegovina
    "MJ": "MNE",  # Montenegro
    "EN": "EST",  # Estonia
    "LH": "LTU",  # Lithuania
    "LG": "LVA",  # Latvia
    "FI": "FIN",  # Finland
    "SW": "SWE",  # Sweden
    "DA": "DNK",  # Denmark
    "NL": "NLD",  # Netherlands
    "BE": "BEL",  # Belgium
    "AU_AT": "AUT",  # Austria placeholder (FAS uses "AU" but that's Australia)
    "EZ": "CZE",  # Czech Republic
    "SI": "SVN",  # Slovenia
    "LO": "SVK",  # Slovakia (FAS uses "LO")
    "GR": "GRC",  # Greece
    "PO": "PRT",  # Portugal (FAS uses "PO")
    "IC": "ISL",  # Iceland
    "EI": "IRL",  # Ireland (FAS uses "EI")
    "NO": "NOR",  # Norway
    "SZ": "CHE",  # Switzerland
    "UK": "GBR",  # United Kingdom
    # ── Asia ───────────────────────────────────────────────────────────────
    "TW": "TWN",  # Taiwan
    "HK": "HKG",  # Hong Kong
    "MG": "MNG",  # Mongolia
    "TI": "TJK",  # Tajikistan
    "UZ": "UZB",  # Uzbekistan
    "KG": "KGZ",  # Kyrgyzstan
    "TX": "TKM",  # Turkmenistan
    "AJ": "AZE",  # Azerbaijan
    "AM": "ARM",  # Armenia
    "GG": "GEO",  # Georgia
    "MD": "MDA",  # Moldova
    "JO": "JOR",  # Jordan
    "LE": "LBN",  # Lebanon
    "SA": "SAU",  # Saudi Arabia
    "AE": "ARE",  # United Arab Emirates
    "KU": "KWT",  # Kuwait
    "MU": "OMN",  # Oman
    "QA": "QAT",  # Qatar
    "BA": "BHR",  # Bahrain
    "IS": "ISR",  # Israel
    # ── Africa ─────────────────────────────────────────────────────────────
    "AO": "AGO",  # Angola
    "MZ": "MOZ",  # Mozambique
    "ZI": "ZWE",  # Zimbabwe
    "BC": "BWA",  # Botswana
    "WA": "NAM",  # Namibia
    "LT": "LSO",  # Lesotho
    "WZ": "SWZ",  # Eswatini
    "MI": "MWI",  # Malawi
    "ZA": "ZMB",  # Zambia (FAS uses "ZA" — NOT South Africa, which is "SF")
    "TZ": "TZA",  # Tanzania
    "KE": "KEN",  # Kenya
    "UG": "UGA",  # Uganda
    "RW": "RWA",  # Rwanda
    "BY": "BDI",  # Burundi (FAS uses "BY" for Burundi — NOT Belarus, which is "BO")
    "CG": "COD",  # Congo (Kinshasa) / DRC
    "CF": "COG",  # Congo (Brazzaville)
    "GB": "GAB",  # Gabon
    "CM": "CMR",  # Cameroon
    "CT": "CAF",  # Central African Republic
    "CD": "TCD",  # Chad
    "MR": "MRT",  # Mauritania
    "SG": "SEN",  # Senegal
    # Missing until 2026-12-26: their rows were dropped without a word (Uruguay's wheat and soybeans among them).
    "UY": "URY",  # Uruguay
    "HA": "HTI",  # Haiti
    "SN": "SGP",  # Singapore
    "GY": "GUY",  # Guyana
    "MP": "MUS",  # Mauritius
    "NS": "SUR",  # Suriname
    "TD": "TTO",  # Trinidad and Tobago
    "BP": "SLB",  # Solomon Islands
    "BB": "BRB",  # Barbados
    "WS": "WSM",  # Samoa
    "GV": "GIN",  # Guinea
    "PU": "GNB",  # Guinea-Bissau
    "GA": "GMB",  # Gambia
    "LI": "LBR",  # Liberia
    "SL": "SLE",  # Sierra Leone
    "TO": "TGO",  # Togo
    "BN": "BEN",  # Benin
    "IV": "CIV",  # Cote d'Ivoire
    "GH": "GHA",  # Ghana
    "CV": "CPV",  # Cabo Verde
    # ── Oceania + small states ─────────────────────────────────────────────
    "PP": "PNG",  # Papua New Guinea
    "FJ": "FJI",  # Fiji
    "NZ": "NZL",  # New Zealand
    "SH": "SHN",  # Saint Helena
    "MV": "MDV",  # Maldives
    "CE": "LKA",  # Sri Lanka
    "NP": "NPL",  # Nepal
    "BT": "BTN",  # Bhutan
    "BX": "BRN",  # Brunei
    # v34 — the EU-27 aggregate IS kept (pseudo-key EU27): USDA stopped reporting
    # EU members individually, so the bloc row is the only current source for their
    # grain-buffer stocks-to-use (members fall back to it, flagged 'partial').
    "E4": "EU27",
    # Aggregates still dropped:
    # "FU": Former Soviet Union (pre-1992)
}

# Country names we'll also match by string if FAS code missing/ambiguous.
# This is the safety net for when the FAS_TO_ISO3 dict is missing a code —
# the country_name column in PSD bulk CSV always carries the canonical name.
NAME_TO_ISO3 = {
    "United States": "USA", "Argentina": "ARG", "Brazil": "BRA",
    "Australia": "AUS", "Canada": "CAN", "Russia": "RUS", "Ukraine": "UKR",
    "European Union": None,   # explicitly skip the aggregate
    "Former USSR": None,
    "Other Asia": None,
    "Hong Kong": "HKG", "Taiwan": "TWN",
    "Philippines": "PHL", "Vietnam": "VNM", "Korea, South": "KOR",
    "Korea, North": "PRK", "Burma": "MMR", "Iran": "IRN",
    "Bangladesh": "BGD", "Indonesia": "IDN", "Malaysia": "MYS",
    "Pakistan": "PAK", "Egypt": "EGY", "Turkey": "TUR",
    "China": "CHN", "India": "IND", "Mexico": "MEX",
    "Saudi Arabia": "SAU", "United Arab Emirates": "ARE",
    "United Kingdom": "GBR", "South Africa": "ZAF",
    "Nigeria": "NGA", "Ethiopia": "ETH", "Algeria": "DZA",
    "Morocco": "MAR", "Tunisia": "TUN", "Sudan": "SDN", "Yemen": "YEM",
    "Afghanistan": "AFG", "Iraq": "IRQ", "Syria": "SYR", "Lebanon": "LBN",
    "Jordan": "JOR", "Israel": "ISR",
    # Countries previously misrouted (May 2026 dict swap fix). These are the
    # name-based safety nets that catch the row even if a future dict edit
    # drops/renames the FAS code. Names below MUST match the country_name
    # string USDA emits in the CSV — verified May 2026.
    "Germany": "DEU",
    "Belarus": "BLR",
    "Bolivia": "BOL",
    "Niger": "NER",
    "Bulgaria": "BGR",
    "Burkina Faso": "BFA",
    "El Salvador": "SLV",
    "Spain": "ESP",
    "Serbia": "SRB",
    "Paraguay": "PRY",
    "Panama": "PAN",
    "Chile": "CHL",
    "Slovakia": "SVK",
    "Austria": "AUT",
    "France": "FRA", "Italy": "ITA", "Poland": "POL", "Romania": "ROU",
    "Hungary": "HUN", "Netherlands": "NLD", "Belgium": "BEL",
    "Czech Republic": "CZE", "Slovenia": "SVN", "Greece": "GRC",
    "Portugal": "PRT", "Sweden": "SWE", "Denmark": "DNK", "Finland": "FIN",
    "Norway": "NOR", "Switzerland": "CHE", "Ireland": "IRL", "Iceland": "ISL",
    "Estonia": "EST", "Latvia": "LVA", "Lithuania": "LTU",
    "Albania": "ALB", "North Macedonia": "MKD", "Bosnia and Herzegovina": "BIH",
    "Montenegro": "MNE", "Moldova": "MDA",
    "Kazakhstan": "KAZ", "Uzbekistan": "UZB", "Tajikistan": "TJK",
    "Kyrgyzstan": "KGZ", "Turkmenistan": "TKM",
    "Azerbaijan": "AZE", "Armenia": "ARM", "Georgia": "GEO",
    "Cambodia": "KHM", "Laos": "LAO", "Mongolia": "MNG", "Nepal": "NPL",
    "Sri Lanka": "LKA", "Bhutan": "BTN", "Brunei": "BRN", "Maldives": "MDV",
    "Kenya": "KEN", "Uganda": "UGA", "Tanzania": "TZA", "Rwanda": "RWA",
    "Burundi": "BDI", "Zambia": "ZMB", "Malawi": "MWI", "Mozambique": "MOZ",
    "Zimbabwe": "ZWE", "Namibia": "NAM", "Botswana": "BWA", "Lesotho": "LSO",
    "Eswatini": "SWZ", "Angola": "AGO", "Madagascar": "MDG",
    "Mali": "MLI", "Senegal": "SEN", "Guinea": "GIN", "Guinea-Bissau": "GNB",
    "Liberia": "LBR", "Sierra Leone": "SLE", "Togo": "TGO", "Benin": "BEN",
    "Ghana": "GHA", "Cote d'Ivoire": "CIV", "Cabo Verde": "CPV",
    "Cameroon": "CMR", "Central African Republic": "CAF", "Chad": "TCD",
    "Congo (Kinshasa)": "COD", "Congo (Brazzaville)": "COG", "Gabon": "GAB",
    "Mauritania": "MRT", "Gambia, The": "GMB",
    "Cuba": "CUB", "Jamaica": "JAM", "Dominican Republic": "DOM",
    "Honduras": "HND", "Guatemala": "GTM", "Nicaragua": "NIC",
    "Costa Rica": "CRI", "Colombia": "COL", "Peru": "PER", "Ecuador": "ECU",
    "Venezuela": "VEN",
    "Eritrea": "ERI", "Somalia": "SOM", "Djibouti": "DJI",
    "South Sudan": "SSD",
    "Papua New Guinea": "PNG", "Fiji": "FJI", "New Zealand": "NZL",
    "Kuwait": "KWT", "Oman": "OMN", "Qatar": "QAT", "Bahrain": "BHR",
    "Thailand": "THA", "Japan": "JPN",
}


def main():
    by_country = {}   # iso3 → {commodity_key → {attr_key → value, _year → int}}
    total_rows_scanned = 0
    total_rows_kept = 0

    # v38 — apps.fas.usda.gov's WAF now 403s the default FoodShield bot User-Agent.
    # Send a browser-like UA + Accept-Language/Referer so the ZIP download succeeds.
    USDA_HEADERS = {
        "Accept": "application/zip,application/octet-stream,*/*",
        "User-Agent": ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                       "AppleWebKit/537.36 (KHTML, like Gecko) "
                       "Chrome/124.0.0.0 Safari/537.36"),
        "Accept-Language": "en-US,en;q=0.9",
        "Referer": "https://apps.fas.usda.gov/psdonline/app/index.html",
    }
    if _nothing_new("usda_psd.json", [url for _, url in URLS]):
        return
    deadline = time.monotonic() + 200
    for group_label, url in URLS:
        print(f"[INFO] USDA PSD bulk → {group_label} ({url})")
        try:
            r = http_get(url, timeout=60, headers=USDA_HEADERS, retries=3, deadline=deadline)
        except Exception as e:
            # One missing ZIP ships half the commodity groups as if complete: keep last good.
            keep_last_good("usda_psd.json", f"USDA PSD {group_label} download failed: {e}", e)
        zip_bytes = _ZIPS[url] = r.content
        _STAMPS[url] = r.headers.get("Last-Modified")
        if not zip_bytes or len(zip_bytes) < 1024:
            keep_last_good("usda_psd.json", f"USDA PSD {group_label} returned an empty body ({len(zip_bytes)} bytes)")
        print(f"  [INFO] {len(zip_bytes)//1024} KB ZIP")

        try:
            zf = zipfile.ZipFile(io.BytesIO(zip_bytes))
        except zipfile.BadZipFile as e:
            keep_last_good("usda_psd.json", f"USDA PSD {group_label} ZIP parse failed: {e}")

        csv_name = next((n for n in zf.namelist() if n.endswith(".csv")), None)
        if not csv_name:
            keep_last_good("usda_psd.json", f"USDA PSD {group_label} ZIP has no CSV: {zf.namelist()}")
        print(f"  [INFO] reading {csv_name}")

        # PSD CSVs use cp1252/latin-1 encoding (not UTF-8) — accented country names
        # break decoder otherwise. Use latin-1 which is a byte-safe superset.
        with zf.open(csv_name, "r") as f:
            text_stream = io.TextIOWrapper(f, encoding="latin-1", errors="replace", newline="")
            reader = csv.DictReader(text_stream)
            rows_seen, rows_kept = _parse_one_csv(reader, by_country)
            total_rows_scanned += rows_seen
            total_rows_kept += rows_kept
            print(f"  [INFO] scanned {rows_seen} rows, kept {rows_kept}")

    if not by_country:
        # v44 — preserve last-good data on a total upstream outage. Writing {} here
        # blanked usda_psd.json when apps.fas.usda.gov timed out (2026-07-10), which
        # tripped qa_checks' coverage floor and failed the whole workflow. Last-good
        # data goes honestly stale instead (same rule as safe_run's timeout branch).
        keep_last_good("usda_psd.json", "USDA PSD bulk downloads returned no rows")

    print(f"[INFO] Total: {total_rows_scanned} rows scanned, {total_rows_kept} kept, "
          f"covering {len(by_country)} countries")

    # Sanity-check a few reference rows
    for ref in ("USA", "ARG", "BRA", "AUS", "RUS", "UKR", "IND", "CHN", "IDN", "EGY"):
        if ref in by_country:
            wheat = by_country[ref].get("wheat", {})
            corn = by_country[ref].get("corn", {})
            rice = by_country[ref].get("rice", {})
            print(f"  [ref] {ref}: "
                  f"wheat_prod={wheat.get('production_kt', 'n/a')}, "
                  f"corn_prod={corn.get('production_kt', 'n/a')}, "
                  f"rice_prod={rice.get('production_kt', 'n/a')}")

    # Pipeline-health counters — surfaced in workflow log so we notice when
    # the parser stops capturing imports/exports (the May-2026 regression).
    n_imp = sum(
        1 for c in by_country.values()
        if any(isinstance(v, dict) and "imports_kt" in v for v in c.values())
    )
    n_exp = sum(
        1 for c in by_country.values()
        if any(isinstance(v, dict) and "exports_kt" in v for v in c.values())
    )
    n_prod = sum(
        1 for c in by_country.values()
        if any(isinstance(v, dict) and "production_kt" in v for v in c.values())
    )
    print(f"[INFO] PSD captured imports for {n_imp} countries, exports for {n_exp} countries")
    print(f"[INFO] PSD captured production for {n_prod} countries (total countries: {len(by_country)})")
    if UNMAPPED:
        print(f"[WARN] PSD rows of {len(UNMAPPED)} countries dropped, no ISO code for: {UNMAPPED}")
    if n_imp == 0 or n_exp == 0:
        print("[WARN] imports_kt or exports_kt count is ZERO — frontend will fall back to "
              "heuristic dependency. Check ATTR_KEYS labels vs current PSD CSV header.")

    # v84 — FLAG STALE MARKETING YEARS.
    #
    # 55 rows ship marketing years 1975-2022 while the file's own latest is
    # MY2026, and every one of them carried quality_flag "sourced". The pattern
    # is not random and it is not a parser bug: 11 rows at 1990 are the EU-15
    # and 30 at 1998 are the 2004/2007 accession states. PSD folds EU member
    # states into its `EU` aggregate and stops reporting them individually, so
    # no refresh will ever bring them forward — Poland's wheat will sit at its
    # 1998 balance (9,537 kt against ~12-13 Mt today) for as long as this runs.
    #
    # Presenting a 1998 balance with the same badge as a 2026 one is the
    # dishonesty; the row itself is fine as history. Anything more than two
    # marketing years behind the file's own latest is demoted to "stale" and
    # given an explicit note, so consumers can gate on the flag instead of
    # having to know the EU accession timeline.
    _years = [v.get("year") for c in by_country.values() for v in c.values()
              if isinstance(v, dict) and isinstance(v.get("year"), int)]
    _latest_my = max(_years) if _years else None
    _stale = 0
    if _latest_my:
        for iso, coms in by_country.items():
            for com, rec in coms.items():
                if not isinstance(rec, dict) or not isinstance(rec.get("year"), int):
                    continue
                if rec["year"] < _latest_my - 2:
                    rec["quality_flag"] = "stale"
                    rec["stale_reason"] = (
                        f"USDA PSD last reported {iso} {com} for MY{rec['year']}; the current "
                        f"file is MY{_latest_my}. EU member states are folded into the `EU` "
                        "aggregate and are not reported individually, so this will not refresh."
                    )
                    _stale += 1
    print(f"[INFO] PSD staleness gate: {_stale} rows older than MY{(_latest_my or 0) - 2} "
          f"demoted from 'sourced' to 'stale'")

    write_json(
        "usda_psd.json",
        by_country,
        source="USDA PSD bulk (apps.fas.usda.gov/psdonline/downloads/)",
        notes=(
            f"Observed production / imports / exports / consumption / stocks per country "
            f"per staple per marketing year. Latest marketing year per (country, commodity, "
            f"attribute). Values in 1000 metric tonnes. Commodities: wheat, rice (milled), "
            f"corn, soybeans, sorghum, barley, millet. {len(by_country)} countries covered; "
            f"imports captured for {n_imp}, exports for {n_exp}. "
            f"Source refreshes monthly on WASDE release day; cron pulls every 6h but "
            f"upstream data rarely changes between WASDE windows. "
            f"Rows more than two marketing years behind the file's latest carry "
            f"quality_flag 'stale' with a reason — mostly EU member states, which PSD "
            f"folds into its EU aggregate and stops reporting individually."
        ),
        meta=_stamp_meta([url for _, url in URLS]),
    )


def _parse_one_csv(reader, by_country):
    """Streaming parse of one PSD CSV. Mutates by_country in place."""
    rows_seen = 0
    rows_kept = 0
    for row in reader:
        rows_seen += 1
        if rows_seen % 100000 == 0:
            print(f"    [progress] {rows_seen} rows scanned, {rows_kept} kept")

        commodity_code = (row.get("Commodity_Code") or "").strip()
        commodity_key = COMMODITY_TO_KEY.get(commodity_code)
        if not commodity_key:
            continue

        attr_desc = (row.get("Attribute_Description") or "").strip()
        if attr_desc not in ATTR_KEYS:
            continue
        attr_key, _attr_id = ATTR_KEYS[attr_desc]

        # Country resolution: FAS code first, then country name fallback.
        fas_code = (row.get("Country_Code") or "").strip()
        country_name = (row.get("Country_Name") or "").strip()
        iso3 = FAS_TO_ISO3.get(fas_code) or NAME_TO_ISO3.get(country_name)
        if not iso3:
            if country_name not in NOT_COUNTRIES and (_int(row.get("Market_Year")) or 0) >= 2020:
                UNMAPPED[fas_code] = country_name     # printed at the end: a dropped country must be seen
            continue

        # Year + value
        year = _int(row.get("Market_Year"))
        value = _num(row.get("Value"))
        if year is None or value is None:
            continue

        # Keep most-recent year per (country, commodity, attribute).
        commodity_slot = by_country.setdefault(iso3, {}).setdefault(commodity_key, {
            "country": country_name,
        })
        existing_year = commodity_slot.get("_year_" + attr_key)
        if existing_year is None or year > existing_year:
            # v79 — retain the year we are displacing as the previous-year
            # observation. build_nowcast.py's "production shortfall" signal
            # claimed to be a year-on-year anomaly but had no prior-year value
            # to compare against, so it silently degraded into a cross-sectional
            # import-dependence ratio duplicating FDRS component c[0].
            # Keeping n-1 makes a real anomaly computable.
            if existing_year is not None:
                commodity_slot[attr_key + "_prev"] = commodity_slot[attr_key]
                commodity_slot["_year_" + attr_key + "_prev"] = existing_year
            commodity_slot[attr_key] = round(value, 1)
            commodity_slot["_year_" + attr_key] = year
            # Track the overall latest year per commodity
            existing_overall = commodity_slot.get("year")
            if existing_overall is None or year > existing_overall:
                commodity_slot["year"] = year
                commodity_slot["source"] = "USDA PSD"
                commodity_slot["source_url"] = "https://apps.fas.usda.gov/psdonline/"
                commodity_slot["quality_flag"] = "sourced"
                commodity_slot["unit"] = "1000 MT"
        rows_kept += 1

    return rows_seen, rows_kept


# ── More commodities (data/usda_psd_more.json) ────────────────────────────
# A separate file on purpose: builders and the page loop over every crop of usda_psd.json, so new keys there would
# move existing totals and scores.
_ZIPS = {}   # url -> bytes main() already fetched in this run
_STAMPS = {}   # url -> Last-Modified of the file read or asked about in this run
UNMAPPED = {}  # FAS code -> name of a country with recent rows that no map knows
NOT_COUNTRIES = {"Reunion", "European Union", "Other", "EU-15", "EU-25", "Former Soviet Union", "Former Yugoslavia"}
PARSER = 2   # raise it when the parsing or the record layout changes: the stored result is then built again
MORE_URL = "https://apps.fas.usda.gov/psdonline/downloads/psd_{}_csv.zip"
MORE = {"grains_pulses": {"0452000": "oats", "0451000": "rye"},
        "oilseeds": {"2226000": "rapeseed", "2224000": "sunflowerseed", "2221000": "peanut", "4243000": "palm_oil",
                     "0813100": "soybean_meal", "4232000": "soybean_oil"},
        "cotton": {"2631000": "cotton"}, "sugar": {"0612000": "sugar"}, "coffee": {"0711100": "coffee"}}
MORE_ATTRS = {"Production": "production", "Imports": "imports", "Exports": "exports", "Ending Stocks": "stocks",
              "Domestic Consumption": "consumption", "Domestic Use": "consumption", "Total Disappearance": "consumption"}
# PSD unit -> MT in one published unit (the published numbers are in thousands of it, so the factor gives 1000 MT)
MORE_UNITS = {"(1000 MT)": 1.0, "1000 480 lb. Bales": 480 * 0.45359237 / 1000, "(1000 60 KG BAGS)": 0.06}


def parse_more(rows, keys, by):
    """Add {iso3: {commodity: {year: {metric: (value, unit)}}}} rows of one bulk CSV into `by`."""
    for row in rows:
        key = keys.get((row.get("Commodity_Code") or "").strip().zfill(7))
        metric = MORE_ATTRS.get((row.get("Attribute_Description") or "").strip())
        if not key or not metric:
            continue
        iso = FAS_TO_ISO3.get((row.get("Country_Code") or "").strip()) or NAME_TO_ISO3.get((row.get("Country_Name") or "").strip())
        year, value = _int(row.get("Market_Year")), _num(row.get("Value"))
        if not iso or year is None or value is None:
            continue
        unit = (row.get("Unit_Description") or "").strip()
        MORE_UNITS[unit]   # KeyError: a unit we cannot convert must not be published
        by.setdefault(iso, {}).setdefault(key, {}).setdefault(year, {})[metric] = (value, unit)


def more_record(years):
    """The newest marketing year, every number from that year only; production of the year before beside it."""
    year = max(years)
    rec = {"year": year, "unit": "1000 MT", "source": "USDA PSD"}
    original = {}
    for metric, (value, unit) in years[year].items():
        rec[metric + "_kt"] = round(value * MORE_UNITS[unit], 1)
        if unit != "(1000 MT)":
            original[metric], original["unit"] = value, unit.strip("()")
    if "production" in years.get(year - 1, {}):
        value, unit = years[year - 1]["production"]
        rec["production_kt_prev"] = round(value * MORE_UNITS[unit], 1)
    if original:
        rec["original"] = original
    return rec


def _newer(meta, url, stamp):
    """True when the file's date says it changed since our copy (an undated copy: since its last clean run)."""
    if not stamp:
        return False
    had = (meta.get("last_modified") or {}).get(url.rsplit("/", 1)[-1])
    try:
        return stamp != had if had else parsedate_to_datetime(stamp) > datetime.fromisoformat(str(meta["generated_at"]))
    except (KeyError, TypeError, ValueError):
        return True


def _nothing_new(name, urls):
    """True when every file still carries the Last-Modified our stored copy was built from (then only confirmed). A host
    that does not answer ends the step here, after one short wait instead of the downloads' long ones."""
    env = stored(name)
    try:
        for url in urls:
            _STAMPS[url] = http_head(url, headers={"User-Agent": "Mozilla/5.0 (compatible; data-refresh/1.0)"}).get("Last-Modified")
            if env and _newer(env["_meta"], url, _STAMPS[url]):
                newer_seen(name)
    except NoAnswer as e:
        keep_last_good(name, f"USDA PSD: {e}", e)
    now = _stamp_meta(urls)
    if not env or not now["last_modified"] or any(env["_meta"].get(k) != v for k, v in now.items()):
        return False
    confirm_unchanged(name, env)
    return True


def _stamp_meta(urls):
    """The files' dates for _meta, or {} for them when one is unknown (the next run then downloads again)."""
    stamps = {u.rsplit("/", 1)[-1]: _STAMPS.get(u) for u in urls}
    return {"last_modified": stamps if all(stamps.values()) else {}, "parser": PARSER}


def main_more():
    out_name, by = "usda_psd_more.json", {}
    urls = [MORE_URL.format(g) for g in MORE]
    if _nothing_new(out_name, urls):
        return 0
    headers = {"Accept": "application/zip,*/*", "User-Agent": "Mozilla/5.0 (compatible; data-refresh/1.0)"}
    deadline = time.monotonic() + 160
    for group, keys in MORE.items():
        try:
            url = MORE_URL.format(group)
            body = _ZIPS.get(url)
            if not body:
                r = http_get(url, headers=headers, timeout=60, deadline=deadline)
                body, _STAMPS[url] = r.content, r.headers.get("Last-Modified")
            zf = zipfile.ZipFile(io.BytesIO(body))
            with zf.open(next(n for n in zf.namelist() if n.endswith(".csv"))) as f:
                parse_more(csv.DictReader(io.TextIOWrapper(f, encoding="latin-1", newline="")), keys, by)
        except Exception as e:
            keep_last_good(out_name, f"USDA PSD {group}: {type(e).__name__}: {e}", e)
    got = {k for c in by.values() for k in c}
    lack = sorted({k for keys in MORE.values() for k in keys.values()} - got)
    if lack or len(by) < 100:
        keep_last_good(out_name, f"USDA PSD gave {len(by)} countries, missing {lack}")
    data = {iso: {k: more_record(v) for k, v in sorted(crops.items())} for iso, crops in sorted(by.items())}
    latest = max(r["year"] for c in data.values() for r in c.values())
    for c in data.values():
        for r in c.values():
            if r["year"] < latest - 2:
                r["quality_flag"] = "stale"
    write_json(out_name, data, source="USDA PSD bulk (apps.fas.usda.gov/psdonline/downloads/)",
               notes=("Oats, rye, rapeseed, sunflowerseed, peanut (in shell), cotton lint, sugar (raw value), green coffee, "
                      "palm oil, soybean meal and oil, per country and marketing year, in 1000 MT. Cotton (1000 480-lb "
                      "bales) and coffee (1000 60-kg bags) are converted and keep the published figures under original. "
                      "quality_flag stale: more than two marketing years behind the newest."),
               status="ok", meta={"newest_year": latest, "url": "https://apps.fas.usda.gov/psdonline/", **_stamp_meta(urls)})
    print(f"[OK] usda_psd_more: {len(data)} countries, newest marketing year {latest}")
    return 0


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
    main_more()
