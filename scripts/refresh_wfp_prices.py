"""
WFP market prices (HDX "global-wfp-food-prices") -> year-on-year retail food-price change per country.

WHY THIS FEED EXISTS (2026-12-14)
---------------------------------
The World Bank RTFP release on HDX stalled: newest observation 2026-08-01, dataset last
touched 2026-09-15. The El Nino page's "Domestic prices" layer read only RTFP, so it went
stale with it. WFP's own market-price monitoring is published on HDX as yearly CSVs and
was refreshed 2026-12-13 with prices through November / December 2026. This collector
turns those raw prices into one dated number per country; scripts/refresh_rtfp.py then
uses it for any RTFP country whose WFP month is newer than its RTFP month.

WHAT IT IS (AND IS NOT)
-----------------------
A derived value, not a published index. For each country:
  * M = the latest month with enough matched series (floors below), and M must be no
    more than MAX_AGE_DAYS old (WFP dates each monthly price on the 15th).
  * A series is one market x commodity x unit x currency, price type Retail, any WFP food
    category (category "non-food" - fuel, soap, wages, exchange rate - is excluded).
  * For every series with a price at both M and M-12: yoy = p_M / p_{M-12} - 1.
  * Country value = two-stage MEDIAN: per commodity the median across markets, then the median
    across commodities (each food item counts once), with n_series, n_markets, n_commodities.
    WFP market prices are raw retail prices, mostly staples; they move with harvests and are not a
    CPI food index (Malawi 2026-11: maize flat after the harvest while the CPI food index ran ~12%).
It is NOT the World Bank RTFP model (no imputation, no basket weights, no confidence
score). Median, not mean: one besieged or currency-collapsed market must not set the
country number. No volume weights: each commodity counts once, a minor item as much as the main staple.

SOURCE: https://data.humdata.org/dataset/global-wfp-food-prices (WFP VAM, CC BY-IGO).
Columns: countryiso3,date,admin1,admin2,market,market_id,latitude,longitude,category,
commodity,commodity_id,unit,priceflag,pricetype,currency,price,usdprice. One row per
series per month (priceflag "aggregate" = WFP's monthly mean of weekly prices).

Size: each yearly CSV is ~45-60 MB. Only the years that can hold M or M-12 are read,
streamed line by line, never held whole.

OUTPUT: data/wfp_prices.json
  { "data": { "ETH": {"food_inflation_pct": 12.3, "month": "2026-11", "as_of": "2026-11-15",
               "n_series": 210, "n_markets": 40, "n_commodities": 9, ...} } }
"""
import csv
import json
import os
import re
import statistics
import time
from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_UP

import requests

from _common import DATA_DIR, UA, http_get, keep_last_good, write_json

CKAN_PACKAGE = "https://data.humdata.org/api/3/action/package_show?id=global-wfp-food-prices"
SOURCE = "WFP market prices via HDX (median YoY)"
SOURCE_URL = "https://data.humdata.org/dataset/global-wfp-food-prices"
METHOD = ("median year-on-year change of WFP-monitored retail prices across markets and staples; "
          "not the World Bank RTFP model")

MAX_AGE_DAYS = 120      # M must be this recent (dated on the 15th, as WFP dates it)
MIN_SERIES = 5          # matched market x commodity pairs a country needs at M
MIN_MARKETS = 3         # one market (often a capital) is not a country reading
MIN_COMMODITIES = 3     # the across-commodity median needs at least three items
# More than half the series at exactly last year's price reads as carried-forward entries, not a market
# (Gambia 2026-09: 69% unchanged). Such a country is skipped and keeps its older RTFP row.
MAX_UNCHANGED_SHARE = 0.5
MIN_COUNTRIES = 25      # fewer than this means the download or parse broke, not the world
# A ratio outside this band is a unit or data-entry break, not price change (-90% .. +1000%).
RATIO_MIN, RATIO_MAX = 0.1, 11.0
COLS = ("countryiso3", "date", "market_id", "category", "commodity_id", "commodity", "unit",
        "pricetype", "currency", "price")


def _resources(min_year):
    """{year: url} for the yearly 'Global WFP food prices YYYY' CSVs from min_year on."""
    pkg = http_get(CKAN_PACKAGE, timeout=60).json()
    if not pkg.get("success"):
        raise RuntimeError("CKAN returned success=false")
    out = {}
    for res in pkg["result"].get("resources") or []:
        m = re.fullmatch(r"Global WFP food prices (\d{4})", (res.get("name") or "").strip())
        if m and (res.get("format") or "").upper() == "CSV" and res.get("url") and int(m.group(1)) >= min_year:
            out[int(m.group(1))] = res["url"]
    return out


def _stream_rows(url, attempts=3):
    """Yield dict rows of one yearly CSV, streamed (requests stream=True, never r.content)."""
    last = None
    for i in range(attempts):
        try:
            with requests.get(url, headers={"User-Agent": UA}, timeout=(30, 180), stream=True) as r:
                r.raise_for_status()
                r.encoding = "utf-8"
                reader = csv.reader(r.iter_lines(decode_unicode=True))
                header = [h.strip().lstrip("﻿") for h in next(reader)]
                try:
                    idx = {c: header.index(c) for c in COLS}
                except ValueError as e:
                    raise RuntimeError(f"expected column missing ({e}); header was {header}")
                need = max(idx.values())
                for row in reader:
                    if len(row) > need:
                        yield {c: row[j] for c, j in idx.items()}
            return
        except (requests.RequestException, StopIteration) as e:
            last = e
            if i < attempts - 1:
                time.sleep(15 * (i + 1))
    raise RuntimeError(f"GET {url} failed after {attempts} attempts: {last}")


def _shift(month, k):
    y, m = int(month[:4]), int(month[5:7]) - 1 + k
    return f"{y + m // 12:04d}-{m % 12 + 1:02d}"


def _round1(x):
    return float(Decimal(repr(x)).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP))


def _country(series, today):
    """series: {(market, commodity_id, commodity, unit, currency): {month: [prices]}} -> row or (None, why)."""
    # only completed months: the current month's prices are partial (some markets, some weeks) and would date
    # a row in the future (as_of the 15th of a month not yet over)
    cur = today.strftime("%Y-%m")
    months = sorted({m for s in series.values() for m in s if m < cur}, reverse=True)
    if not months:
        return None, f"no completed month (only {cur}, still in progress)"
    for M in months:
        age = (today - date(int(M[:4]), int(M[5:7]), 15)).days
        if age > MAX_AGE_DAYS:
            if M == months[0]:
                return None, f"newest month {M} is older than {MAX_AGE_DAYS} days"
            return None, (f"no month since {_shift(M, 1)} has >= {MIN_SERIES} series in >= {MIN_MARKETS} markets "
                          f"and >= {MIN_COMMODITIES} commodities priced a year earlier "
                          f"(newest {months[0]})")
        prior = _shift(M, -12)
        yoys, markets, by_comm, dropped = [], set(), {}, 0
        for (mkt, cid, cname, _unit, _cur), by_m in series.items():
            if M in by_m and prior in by_m:
                p1, p0 = statistics.mean(by_m[M]), statistics.mean(by_m[prior])
                if p0 <= 0 or p1 <= 0:
                    continue
                ratio = p1 / p0
                if not RATIO_MIN <= ratio <= RATIO_MAX:
                    dropped += 1
                    continue
                yoys.append(ratio - 1)
                markets.add(mkt)
                by_comm.setdefault(cname, []).append(ratio - 1)
        if len(yoys) >= MIN_SERIES and len(markets) >= MIN_MARKETS and len(by_comm) >= MIN_COMMODITIES:
            q = statistics.quantiles(yoys, n=4) if len(yoys) >= 4 else [None, None, None]
            # Two-stage median: each commodity's median across markets, then the median across commodities.
            # A one-stage median let one commodity sampled in 90 markets outvote a staple sampled in 10.
            comm_med = {c: statistics.median(v) for c, v in by_comm.items()}
            unchanged = sum(1 for y in yoys if y == 0) / len(yoys)
            if unchanged > MAX_UNCHANGED_SHARE:
                return None, (f"{M}: {100 * unchanged:.0f}% of {len(yoys)} series carry exactly last year's price "
                              "(likely carried forward)")
            return {
                "food_inflation_pct": _round1(100 * statistics.median(comm_med.values())),
                "month": M,
                "as_of": f"{M}-15",
                "compared_with": prior,
                "n_series": len(yoys),
                "n_markets": len(markets),
                "n_commodities": len(by_comm),
                "series_median_pct": _round1(100 * statistics.median(yoys)),
                "share_unchanged_pct": _round1(100 * unchanged),
                "commodity_median_pct": {c: _round1(100 * v) for c, v in sorted(comm_med.items())},
                "iqr_pct": [_round1(100 * q[0]), _round1(100 * q[2])] if q[0] is not None else None,
                "n_dropped_outliers": dropped,
                "method": METHOD,
                "source": SOURCE,
                "source_url": SOURCE_URL,
                "quality_flag": "derived",
            }, None
    return None, f"no month within {MAX_AGE_DAYS} days with >= {MIN_SERIES} matched series in >= {MIN_MARKETS} markets"


def main(today=None):
    today = today or date.today()
    oldest_m = _shift((today - timedelta(days=MAX_AGE_DAYS + 31)).strftime("%Y-%m"), -12)
    try:
        urls = _resources(int(oldest_m[:4]))
    except Exception as e:
        keep_last_good("wfp_prices.json", f"HDX CKAN package_show global-wfp-food-prices failed: {e}")
    # every year that can hold M or M-12 must be there: from oldest_m's year to the newest completed month's year
    last_done = _shift(today.strftime("%Y-%m"), -1)
    needed = list(range(int(oldest_m[:4]), int(last_done[:4]) + 1))
    absent = [y for y in needed if y not in urls]
    if absent:
        keep_last_good("wfp_prices.json", f"WFP yearly CSV missing on HDX for {absent} (years seen: {sorted(urls)})")

    # iso3 -> series key -> month -> [price]
    data, rows_read, errors = {}, 0, []
    skipped_rows = {"bad_price": 0, "bad_iso": 0}
    for year in sorted(urls):
        # a file's rows are buffered and merged only after the whole file streamed: a retry after a mid-stream
        # drop starts the buffer over, so no row is counted twice
        last = None
        for attempt in range(3):
            buf, n, bad = [], 0, {"bad_price": 0, "bad_iso": 0}
            try:
                for r in _stream_rows(urls[year], attempts=1):
                    n += 1
                    # WFP mixes fuel, soap, wages and the unofficial exchange rate in as category "non-food".
                    if r["pricetype"].strip() != "Retail" or r["category"].strip() == "non-food":
                        continue
                    month = r["date"][:7]
                    if month < oldest_m:
                        continue
                    try:
                        price = float(r["price"])
                    except ValueError:
                        bad["bad_price"] += 1
                        continue
                    iso = r["countryiso3"].strip().upper()
                    if len(iso) != 3:
                        bad["bad_iso"] += 1
                        continue
                    buf.append((iso, (r["market_id"], r["commodity_id"], r["commodity"], r["unit"], r["currency"]),
                                month, price))
                last = None
                break
            except Exception as e:
                last = e
                if attempt < 2:
                    time.sleep(15 * (attempt + 1))
        if last is not None:
            errors.append(f"{year}: {last}")
            print(f"  [warn] WFP {year}: {last}")
            continue
        if n == 0:
            errors.append(f"{year}: file streamed with 0 rows")
            continue
        for iso, key, month, price in buf:
            data.setdefault(iso, {}).setdefault(key, {}).setdefault(month, []).append(price)
        rows_read += n
        for k in bad:
            skipped_rows[k] += bad[k]
        print(f"  [ok] WFP {year}: {n} rows streamed, {len(buf)} used, skipped {bad}")
    if errors:
        keep_last_good("wfp_prices.json", "WFP yearly CSV download failed: " + "; ".join(errors))

    out, skipped = {}, {}
    for iso in sorted(data):
        row, why = _country(data[iso], today)
        if row:
            out[iso] = row
        else:
            skipped[iso] = why
    if len(out) < MIN_COUNTRIES:
        keep_last_good("wfp_prices.json", f"only {len(out)} countries passed the floors (min {MIN_COUNTRIES}); "
                                          f"{rows_read} rows read")

    months = sorted({r["month"] for r in out.values()})
    print(f"[INFO] WFP prices: {len(out)} countries | months {months[0]} .. {months[-1]} | "
          f"{sum(r['n_series'] for r in out.values())} matched series | {len(skipped)} skipped")
    for iso, why in skipped.items():
        print(f"  [skip] {iso}: {why}")

    write_json(
        "wfp_prices.json", out,
        source="WFP Vulnerability Analysis and Mapping market prices via HDX (global-wfp-food-prices), CC BY-IGO",
        notes=(
            "DERIVED, not a published index. Method: " + METHOD + ". Per country, M is the latest month "
            f"(no more than {MAX_AGE_DAYS} days old, WFP dates monthly prices on the 15th) with at least "
            f"{MIN_SERIES} retail food series (market x commodity x unit x currency; all WFP food categories, "
            f"category non-food excluded) in at least {MIN_MARKETS} markets, priced at both M and M-12; "
            "the value is a two-stage median: per commodity, the median of p_M/p_{M-12}-1 across markets; then the "
            f"median of those commodity medians (at least {MIN_COMMODITIES} commodities), so each food item counts once "
            "whatever its market count. series_median_pct is the plain median across all series, "
            f"share_unchanged_pct the share of series with the same price both months; above "
            f"{100 * MAX_UNCHANGED_SHARE:.0f}% the country is skipped as likely carried-forward entries. Ratios outside "
            f"{RATIO_MIN}-{RATIO_MAX} are dropped as unit or entry breaks (n_dropped_outliers). Local currency "
            "as WFP reports it (USD only in dollarised economies). iqr_pct is the 25th-75th percentile of the "
            f"series changes. Months covered: {months[0]} to {months[-1]}. Skipped: "
            + "; ".join(f"{k} ({v})" for k, v in skipped.items())
        ),
        status="ok",
    )
    path = DATA_DIR / "wfp_prices.json"
    env = json.loads(path.read_text())
    env["_meta"]["rows"] = {"read": rows_read, "skipped": skipped_rows, "years": sorted(urls)}
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(env, indent=2, ensure_ascii=False))
    os.replace(tmp, path)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
