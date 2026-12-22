"""
World Bank Logistics Performance Index (LPI).

Pipeline 14. Composite logistics score + 6 sub-dimensions per country.
Pairs with WGI to feed the conflict/logistics dimension of the structural
FDRS — both were heuristic before.

WHY LPI:
  LPI is the standard cross-country logistics benchmark. Used by ECB, IMF,
  WTO, every supply-chain risk index. Released biennially (next 2025/2026).
  Score range 1-5, higher = better.

ARCHITECTURE NOTE (May 2026):
  WB LPI series live in WDI source_id=2, so they ARE accessible via the
  standard Indicators API. Latest round was 2023 (WB skipped 2020/2022
  due to COVID disruption). 7 indicators, 6 REST calls = ~10-15s total.

INDICATORS WE PULL (per country, most recent year per indicator):
  LP.LPI.OVRL.XQ  Overall LPI
  LP.LPI.CUST.XQ  Customs
  LP.LPI.INFR.XQ  Infrastructure
  LP.LPI.ITRN.XQ  International shipments
  LP.LPI.LOGS.XQ  Logistics quality & competence
  LP.LPI.TRAC.XQ  Tracking & tracing
  LP.LPI.TIME.XQ  Timeliness

OUTPUT: data/lpi.json
  {
    "_meta": {...},
    "data": {
      "BGD": {
        "overall":              {"value": 2.6, "year": 2023},
        "customs":              {"value": 2.3, "year": 2023},
        "infrastructure":       {"value": 2.5, "year": 2023},
        "international_shipments": {"value": 2.8, "year": 2023},
        "logistics_quality":    {"value": 2.6, "year": 2023},
        "tracking_tracing":     {"value": 2.7, "year": 2023},
        "timeliness":           {"value": 3.0, "year": 2023},
        "year": 2023,
        "source": "World Bank Logistics Performance Index",
        ...
      },
      ...
    }
  }

Wired into:
  - run_all.py STEPS list
  - build_source_manifest.py (mode='reference')
  - foodshield-v19.html: LIVE.lpi loader + lpiCardHTML(iso3) renderer
"""
import time

from _common import http_get, keep_last_good, write_json

BASE = "https://api.worldbank.org/v2/country/all/indicator/{code}"

INDICATORS = {
    "LP.LPI.OVRL.XQ": ("overall",                "Overall LPI"),
    "LP.LPI.CUST.XQ": ("customs",                "Customs"),
    "LP.LPI.INFR.XQ": ("infrastructure",         "Infrastructure"),
    "LP.LPI.ITRN.XQ": ("international_shipments","International shipments"),
    "LP.LPI.LOGS.XQ": ("logistics_quality",      "Logistics quality"),
    "LP.LPI.TRAC.XQ": ("tracking_tracing",       "Tracking & tracing"),
    "LP.LPI.TIME.XQ": ("timeliness",             "Timeliness"),
}



# World Bank API year -> published LPI edition (only 2023 differs).
EDITION_BY_API_YEAR = {2022: 2023}

RETRY_PAUSE_S = 20


def main():
    out = {}
    failures = []
    # 2026-12-22: the API drops a single indicator for a minute now and then, so a failed one gets a second try at the end.
    queue = [(code, False) for code in INDICATORS]
    for code, again in queue:
        key, label = INDICATORS[code]
        if again:
            time.sleep(RETRY_PAUSE_S)
        print(f"[INFO] LPI {code} — {label}{' (second try)' if again else ''}")
        try:
            r = http_get(
                BASE.format(code=code),
                params={"format": "json", "mrv": 1, "per_page": 500},
                timeout=45,
                retries=3,
            )
            data = r.json()
        except Exception as e:
            print(f"  [warn] {code} fetch failed: {e}")
            data = None
        if not isinstance(data, list) or len(data) < 2:
            print(f"  [warn] {code} no usable reply")
            if again:
                failures.append(code)
            else:
                queue.append((code, True))
            continue
        rows = data[1] or []
        kept = 0
        for row in rows:
            iso3 = (row.get("countryiso3code") or "").strip().upper()
            val = row.get("value")
            year = row.get("date")
            if not iso3 or len(iso3) != 3 or val is None:
                continue
            try:
                v = round(float(val), 2)
                y = int(year) if year else None
            except (TypeError, ValueError):
                continue
            country_slot = out.setdefault(iso3, {
                "source": "World Bank Logistics Performance Index",
                "source_url": "https://lpi.worldbank.org",
                "quality_flag": "sourced",
            })
            country_slot[key] = {"value": v, "year": y, "label": label}
            existing_year = country_slot.get("year")
            if existing_year is None or (y is not None and y > existing_year):
                country_slot["year"] = y
                # The API stamps the 2023 edition with its survey year, 2022.
                country_slot["edition"] = EDITION_BY_API_YEAR.get(y, y)
            kept += 1
        print(f"  [OK] {code}: {kept} country rows")

    if failures:
        # A dropped indicator would publish a file missing that dimension for every country.
        keep_last_good("lpi.json", f"{len(failures)} LPI indicator(s) failed: {failures}")

    out = {iso: row for iso, row in out.items()
           if any(k for k in row if k in [v[0] for v in INDICATORS.values()])}

    print(f"[INFO] Wrote LPI scores for {len(out)} countries")

    for ref in ("USA", "NLD", "DEU", "SGP", "BGD", "AFG", "ETH"):
        if ref in out:
            row = out[ref]
            o = row.get("overall", {}).get("value")
            c = row.get("customs", {}).get("value")
            i = row.get("infrastructure", {}).get("value")
            print(f"  [ref] {ref}: overall={o}, customs={c}, infra={i}")

    write_json(
        "lpi.json",
        out,
        source="World Bank Logistics Performance Index (api.worldbank.org/v2)",
        notes=(
            f"7 logistics dimensions per country, latest edition per indicator. "
            f"Score range 1 (worst) to 5 (best). 'year' is the API year (the survey "
            f"year); 'edition' is the published edition, so the 2023 edition reads "
            f"'2023 survey; API year 2022'. LPI 2.0 (2025, new method) is not "
            f"comparable and is not used in the score. "
            f"Covered {len(out)} countries."
        ),
    )


if __name__ == "__main__":
    main()
