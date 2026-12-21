"""
World Bank Real-Time Food Prices (RTFP) — market-level food-price inflation.

WHY THIS FEED EXISTS (Aug 2026)
-------------------------------
The FDRS food-inflation component c[3] was reading data/faostat_food.json, and
that feed is measuring the wrong thing. 158 of its 162 countries carry
year_latest: 2026 with months_in_latest_year: 3 — a three-month average being
compared against a full prior year. That is a seasonality artefact, not
inflation, and it drove the component for 133 countries. On top of that, 146 of
176 rows flagged "sourced" carried as_of: null, so nothing downstream could
even tell how old the number was.

RTFP fixes both problems where it has coverage:
  * It is a genuine year-on-year comparison, published monthly at market level.
  * Every row here carries a REAL as_of taken from the data's own DATES column.

WHAT IT IS NOT
--------------
RTFP covers 37 crisis-exposed countries. It does NOT replace FAOSTAT globally —
it is a better source where it exists, and the integrator must blend, not swap
(see the note in _meta and the header of main()).

SOURCE
------
Dataset  : global-real-time-food-prices on HDX, org world-bank-group, CC BY 4.0
Grain    : one row per (market, month). ~25k rows / ~38 MB for the current year.
Method   : MEDIAN of inflation_food_price_index across a country's markets at
           that country's latest DATES. Median, not mean — market-level price
           series carry blown-out outliers (a single besieged or currency-
           collapsed market) and one of them must not set a country's number.

The resource UUID is resolved through the CKAN API rather than hardcoded so the
script survives a re-upload; the direct 2026 URL is kept as a documented
fallback below.

OUTPUT: data/rtfp.json
  { "data": { "ETH": {"food_inflation_pct": 46.7, "markets": 129,
              "as_of": "2026-08-01", "confidence": 0.95, "method": "...",
              "source": "...", "source_url": "...",
              "quality_flag": "sourced"} } }
"""
import csv
import io
import json
import os
import re
import statistics
import time
import zipfile
from urllib.parse import urlparse
from datetime import date
from decimal import Decimal, ROUND_HALF_UP

import requests

from _common import DATA_DIR, UA, http_get, keep_last_good, step_budget_s, write_json

CKAN_PACKAGE = ("https://data.humdata.org/api/3/action/package_show"
                "?id=global-real-time-food-prices")

# Documented fallback: the 2026 resource verified 200 / ~38 MB / 25,296 rows on
# 2026-08-30. Only used if the CKAN API is unreachable or returns no usable
# CSV resource. It WILL go stale at year rollover — that is why CKAN is tried
# first, and why a stale-but-real answer beats no answer at all.
FALLBACK_URL = ("https://data.humdata.org/dataset/82efaf85-d581-4fa8-a6f9-e5b4fe2e8b94/"
                "resource/7632eab9-f823-46d6-9305-b7beb42a04fb/download/global_food_2026.csv")

SOURCE = "World Bank Real-Time Food Prices (RTFP) via HDX"
SOURCE_URL = "https://data.humdata.org/dataset/global-real-time-food-prices"
METHOD = "median of market-level year-on-year food price index inflation"

# Columns we actually read. Everything else in the ~700-column file is ignored,
# which is why this parses with csv.reader over fixed indices instead of
# DictReader — a 700-key dict per row x 25k rows is pure waste.
NEEDED = ("ISO3", "DATES", "geo_id", "mkt_name",
          "index_confidence_score", "inflation_food_price_index")

# Reference values computed from the 2026-08-01 snapshot, checked by hand
# against the published country pages. Printed on every run; a drift here means
# either the upstream revised or this parse broke, and it must be investigated,
# never tuned away.
REFERENCE = {
    "ETH": 46.7, "SDN": 21.1, "LBN": 8.0, "SOM": 5.7,
    "AFG": 3.0, "HTI": 2.2, "NGA": -1.7, "MOZ": -3.0,
}


def _resource_urls():
    """CSV download URLs from the HDX package, newest year first.

    Falls back to the hardcoded 2026 URL if CKAN is unreachable or shape-shifts.
    """
    try:
        pkg = http_get(CKAN_PACKAGE, timeout=60).json()
        if not pkg.get("success"):
            raise RuntimeError("CKAN returned success=false")
        candidates = []
        for res in pkg["result"].get("resources") or []:
            if (res.get("format") or "").upper() != "CSV":
                continue
            url = res.get("url")
            if not url:
                continue
            m = re.search(r"(20\d{2})", res.get("name") or url)
            if not m:
                continue
            candidates.append((int(m.group(1)), url))
        if not candidates:
            raise RuntimeError("no year-tagged CSV resources in package")
        candidates.sort(reverse=True)
        print(f"  [ok] CKAN resolved {len(candidates)} yearly CSVs; "
              f"newest {candidates[0][0]}")
        return [u for _, u in candidates]
    except Exception as e:
        print(f"  [warn] CKAN resolve failed ({e}); using hardcoded fallback URL")
        return [FALLBACK_URL]


def _collect(url):
    """Stream one yearly CSV -> {iso3: {date: [(geo_id, inflation, confidence)]}}.

    The response body is iterated line-by-line rather than materialising
    r.text — a second fully-decoded 38 MB copy of a file we only need six
    columns from.
    """
    r = http_get(url, timeout=180, retries=3, patient=True)
    reader = csv.reader(r.iter_lines(decode_unicode=True))
    try:
        header = next(reader)
    except StopIteration:
        raise RuntimeError(f"{url}: empty response")
    try:
        idx = {c: header.index(c) for c in NEEDED}
    except ValueError as e:
        raise RuntimeError(f"{url}: expected column missing from header ({e})")

    by_country = {}
    rows = 0
    for row in reader:
        if len(row) <= idx["inflation_food_price_index"]:
            continue
        rows += 1
        infl = _num(row[idx["inflation_food_price_index"]])
        if infl is None:
            continue
        iso3 = row[idx["ISO3"]].strip().upper()
        if len(iso3) != 3 or not iso3.isalpha():
            continue
        when = row[idx["DATES"]].strip()
        if not when:
            continue
        market = row[idx["geo_id"]].strip() or row[idx["mkt_name"]].strip()
        conf = _num(row[idx["index_confidence_score"]])
        by_country.setdefault(iso3, {}).setdefault(when, []).append((market, infl, conf))

    print(f"  [ok] {url.rsplit('/', 1)[-1]}: {rows} rows -> {len(by_country)} countries")
    return by_country


def main():
    errors = []
    by_country = {}
    stale_reason = None
    for url in _resource_urls()[:2]:  # newest year, then last year at rollover
        try:
            by_country = _collect(url)
        except Exception as e:
            errors.append(f"{url.rsplit('/', 1)[-1]}: {e}")
            print(f"  [warn] {e}")
            continue
        if by_country:
            # 2026-10-04 — the pinned fallback cannot silently serve an old
            # year's final observations forever when CKAN resolution is down.
            # 2026-12-14 — the 120-day rule applies to every URL: CKAN's newest
            # resource IS the pinned URL, and HDX stopped at 2026-08-01. A bare
            # raise here kept the old file with no marker, so the page blamed
            # our collector; keep_last_good stamps the upstream stall instead.
            newest = date.fromisoformat(max(
                observed
                for per_date in by_country.values()
                for observed in per_date
            )[:10])
            today = date.today()
            if url == FALLBACK_URL:
                filename_year = int(re.search(r"global_food_(20\d{2})\.csv", url).group(1))
                rolled_over = filename_year < today.year and newest.year < today.year
            else:
                rolled_over = False
            if (today - newest).days > 120 or rolled_over:
                # 2026-12-14 (later) — not raised here any more: WFP market prices (refresh_wfp_prices.py)
                # may hold newer months for these countries. Raised below only if WFP replaces nothing.
                stale_reason = (f"HDX RTFP {url.rsplit('/', 1)[-1]} has no observation newer than "
                                f"{newest.isoformat()} ({(today - newest).days} days old)")
        if by_country:
            break
        errors.append(f"{url.rsplit('/', 1)[-1]}: parsed 0 countries")

    if not by_country:
        # Fail loudly, but never blank the last good file: keep it and stamp
        # the reason (safe_run writes the empty stub only on a first-ever run).
        keep_last_good("rtfp.json",
                       "RTFP fetch/parse failed: " + ("; ".join(errors) or "unknown error"))

    out = {}
    for iso3, per_date in by_country.items():
        # Latest month this country actually reports — per country, not global.
        # A country lagging the others must carry its own honest as_of.
        as_of = max(per_date)
        rows = per_date[as_of]
        seen, vals, confs = set(), [], []
        for market, infl, conf in rows:
            if market in seen:      # defensive; upstream is unique per (iso3, date)
                continue
            seen.add(market)
            vals.append(infl)
            if conf is not None:
                confs.append(conf)
        if not vals:
            continue
        out[iso3] = {
            "food_inflation_pct": _round1(statistics.median(vals)),
            "markets": len(vals),
            "as_of": as_of,
            "confidence": round(statistics.median(confs), 2) if confs else None,
            "method": METHOD,
            "source": SOURCE,
            "source_url": SOURCE_URL,
            "quality_flag": "sourced",
        }

    if not out:
        keep_last_good("rtfp.json", "RTFP parsed rows but produced no country medians")

    as_of_dates = sorted({d["as_of"] for d in out.values()})
    print(f"[INFO] RTFP: {len(out)} countries | as_of {as_of_dates[0]}"
          + (f" .. {as_of_dates[-1]}" if len(as_of_dates) > 1 else "")
          + f" | {sum(d['markets'] for d in out.values())} markets total")
    if len(out) < 30:
        print(f"  [warn] only {len(out)} countries — RTFP normally publishes ~37. "
              f"Coverage may have been cut upstream.")

    # --- reference check -----------------------------------------------------
    print("\n  reference check (expected values verified 2026-08-30):")
    drift = []
    for iso3, expected in REFERENCE.items():
        got = out.get(iso3, {}).get("food_inflation_pct")
        if got is None:
            drift.append(f"{iso3} missing (expected {expected:+.1f})")
            print(f"    [MISS] {iso3}: absent from this run, expected {expected:+.1f}%")
            continue
        ok = abs(got - expected) <= 0.1
        print(f"    [{'ok ' if ok else 'DRIFT'}] {iso3}: {got:+.1f}%  "
              f"expected {expected:+.1f}%  (n={out[iso3]['markets']} markets, "
              f"as_of {out[iso3]['as_of']})")
        if not ok:
            drift.append(f"{iso3} {got:+.1f} vs expected {expected:+.1f}")
    if drift:
        # Reported, not corrected. A disagreement here is a finding about the
        # data or the parse, and tuning until it matches would destroy the only
        # signal that either has changed.
        print(f"  [WARN] {len(drift)} reference value(s) disagree: {'; '.join(drift)}")
    else:
        print("    all 8 reference countries match within 0.1pp\n")

    wfp_replaced = _merge_wfp(out)
    # 2026-12-21: HDX stopped mirroring RTFP after 2026-09-15 (dataset ends 2026-08-01, update_frequency 14 days), but the
    # World Bank Microdata Library still publishes it weekly (version 2026-12-14, data to 2026-12-01). Only when HDX
    # is stalled: any row still older than the World Bank's newest completed month takes the World Bank value, so a
    # newer World Bank month beats an older WFP row, and WFP stays where its month is as new.
    wb_replaced, wb_info = [], None
    if stale_reason:
        wb_replaced, wb_info = _wb_fallback(out, by_country)
    replaced = sorted(set(wfp_replaced) | set(wb_replaced))
    if stale_reason and not replaced:
        keep_last_good("rtfp.json", stale_reason + "; WFP market prices and the World Bank country series had no newer month for any RTFP country"
                       + (f" (World Bank: {wb_info['reason']})" if wb_info and wb_info.get("reason") else ""))
    # RTFP stale and neither WFP nor the World Bank replaced some rows: those still carry the stalled RTFP month. Mark
    # each one (row.stale, its own as_of) and the file (_meta.status "partial", _meta.stale_rows) so no consumer reads
    # them as a fresh reading. food_inflation.pick() demotes stale rows behind every fresh source. When every row was
    # replaced the file is complete and says "ok": the stalled mirror is named in the notes, not in the status.
    stale_rows = sorted(i for i in out if i not in replaced) if stale_reason else []
    for iso3 in stale_rows:
        out[iso3]["stale"] = True
    wfp_only = sorted(set(wfp_replaced) - set(wb_replaced))
    wfp_n = len(wfp_only)
    sources = (SOURCE + (f"; {WFP_SOURCE} for {wfp_n} countries where its month is newer" if wfp_n else "")
               + (f"; {WB_SOURCE} for {len(wb_replaced)} countries where HDX is stalled" if wb_replaced else ""))

    write_json(
        "rtfp.json", out,
        source=sources,
        notes=(
            "Year-on-year food price inflation from the World Bank Real-Time Food "
            "Prices index, distributed via HDX (CC BY 4.0). One row per country: "
            "the MEDIAN of inflation_food_price_index across that country's markets "
            "at that country's own latest reporting month — median, not mean, "
            "because market-level price series carry outliers a single blown-out "
            "market must not be allowed to set. Every row's as_of is a real date "
            "read from the source's DATES column. "
            f"Coverage is {len(out)} crisis-exposed countries "
            f"(as_of {as_of_dates[0]}"
            + (f" .. {as_of_dates[-1]}" if len(as_of_dates) > 1 else "")
            + "). This does NOT replace FAOSTAT globally — FAOSTAT still carries "
            "the other ~125 countries, and RTFP is simply the better source where "
            "it exists. RTFP is a market-basket price index, not a national CPI "
            "food component: it is measured where humanitarian monitoring runs, "
            "so it reflects the markets poor households actually buy in, and it "
            "is not directly comparable with a FAOSTAT consumer price index."
            + (f" Partial run: {'; '.join(errors)}" if errors else "")
            + (f" STALE UPSTREAM: {stale_reason}." if stale_reason else "")
            + (f" WFP SUBSTITUTION: for {wfp_n} countries ({', '.join(wfp_only)}) the row is "
               f"the {WFP_SOURCE} value from data/wfp_prices.json because its month is newer than the RTFP "
               "month (row.source says which; row.rtfp_superseded keeps the RTFP reading it replaced). "
               f"Method of those rows: {WFP_METHOD}. confidence is null for them: WFP publishes no "
               "confidence score. The two methods differ and their values are not directly comparable."
               if wfp_n else "")
            + (f" WORLD BANK COUNTRY SERIES: for {len(wb_replaced)} countries ({', '.join(sorted(wb_replaced))}) the row is "
               f"the {WB_SOURCE} value ({WB_METHOD}) for the newest completed month, because the HDX mirror ends at "
               f"{as_of_dates[0] if len(as_of_dates) == 1 else as_of_dates[-1]} and the World Bank itself publishes "
               "newer. Same RTFP model, aggregated by the World Bank to the country, not the median of markets used "
               "for the other rows, so the values are not directly comparable. row.rtfp_superseded keeps the HDX "
               "reading it replaced; confidence is null."
               if wb_replaced else "")
            + (f" STALE ROWS: {len(stale_rows)} countries ({', '.join(stale_rows)}) keep the stalled RTFP month; "
               "each carries stale: true and its own as_of." if stale_rows else "")
        ),
        status="partial" if stale_rows else "ok",
        meta={"wb_fallback": wb_info} if wb_info else None,
    )
    if stale_rows:
        _set_meta("rtfp.json", stale_rows=[{"iso3": i, "as_of": out[i]["as_of"]} for i in stale_rows])
    return 0


def _set_meta(filename, **fields):
    """Add fields to an already written file's _meta, atomically (temp file + os.replace)."""
    path = DATA_DIR / filename
    env = json.loads(path.read_text())
    env["_meta"].update(fields)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(env, indent=2, ensure_ascii=False))
    os.replace(tmp, path)


WFP_SOURCE = "WFP market prices via HDX (median YoY)"
WFP_METHOD = ("median year-on-year change of WFP-monitored retail prices across markets and staples; "
              "not the World Bank RTFP model")
WFP_MAX_AGE_DAYS = 120


def _merge_wfp(out):
    """Replace RTFP rows with the WFP market-price reading where WFP's month is newer. -> replaced isos.

    Only countries RTFP already covers: this keeps the layer's country set and the FDRS source order
    unchanged, it only stops a stalled RTFP month from standing in for a newer WFP one.
    A missing, unreadable or empty wfp_prices.json changes nothing (RTFP rows stay as they are).
    """
    try:
        wfp = (json.loads((DATA_DIR / "wfp_prices.json").read_text()) or {}).get("data") or {}
    except (OSError, ValueError) as e:
        print(f"  [warn] wfp_prices.json unreadable ({e}); RTFP rows kept as they are")
        return []
    today, replaced = date.today(), []
    for iso3, row in out.items():
        w = wfp.get(iso3) or {}
        month, v = str(w.get("month") or ""), w.get("food_inflation_pct")
        if not re.fullmatch(r"\d{4}-\d{2}", month) or not isinstance(v, (int, float)):
            continue
        if (today - date(int(month[:4]), int(month[5:7]), 15)).days > WFP_MAX_AGE_DAYS:
            continue
        if month >= today.strftime("%Y-%m"):
            continue        # a month still in progress is partial and would date the row in the future
        if month <= str(row.get("as_of") or "")[:7]:
            continue        # RTFP is as new or newer: keep it
        out[iso3] = {
            "food_inflation_pct": v,
            "markets": w.get("n_markets"),
            "as_of": w.get("as_of") or f"{month}-15",
            "confidence": None,
            "n_series": w.get("n_series"),
            "compared_with": w.get("compared_with"),
            "method": WFP_METHOD,
            "source": WFP_SOURCE,
            "source_url": w.get("source_url") or "https://data.humdata.org/dataset/global-wfp-food-prices",
            "quality_flag": "derived",
            "rtfp_superseded": {"food_inflation_pct": row.get("food_inflation_pct"), "as_of": row.get("as_of"),
                                "markets": row.get("markets")},
        }
        replaced.append(iso3)
    if replaced:
        print(f"  [ok] WFP market prices newer than RTFP for {len(replaced)} countries: {', '.join(sorted(replaced))}")
    return replaced


WB_SOURCE = "World Bank Real-Time Food Prices, country series (Microdata Library)"
WB_METHOD = "World Bank country-level monthly food price inflation estimate (RTFP-CTRY), year on year"
WB_STUDY = "WLD_2021_RTFP-CTRY_v02_M"
WB_RESOURCES = f"https://microdata.worldbank.org/index.php/api/catalog/{WB_STUDY}/resources"
WB_URL = f"https://microdata.worldbank.org/index.php/catalog/study/{WB_STUDY}"
WB_HOST = "microdata.worldbank.org"
WB_ZIP_MAX = 50 * 1024 * 1024          # download cap
WB_CSV_MAX = 200 * 1024 * 1024         # decompressed cap (the real file is under 1 MB)
WB_BUDGET_S = 60                       # the whole World Bank phase, retries included
WB_MAX_MEDIAN_GAP = 5.0                # pp: median |HDX - WB| over the months both publish; above this the series is not the same measure
WB_MIN_SHARED = 20                     # (country, month) pairs needed to run that check
WB_COLUMNS = ("ISO3", "price_date", "Inflation")
_DATE_RE = re.compile(r"\d{4}-\d{2}-\d{2}")


def _wb_url_ok(url):
    p = urlparse(str(url or ""))
    return p.scheme == "https" and (p.hostname or "").lower().endswith(WB_HOST)


def _wb_get(url, deadline, stream=False):
    """GET from the Microdata Library: https and its host only, also after redirects; 2 tries of 20 s inside `deadline`."""
    if not _wb_url_ok(url):
        raise RuntimeError(f"refusing non-World-Bank url {str(url)[:80]}")
    last = None
    for attempt in range(2):
        left = deadline - time.time()
        if left < 3:
            raise RuntimeError(f"time budget used up ({last})" if last else "time budget used up")
        try:
            r = requests.get(url, headers={"User-Agent": UA}, timeout=min(20, left), stream=stream)
            r.raise_for_status()
            if not all(_wb_url_ok(u) for u in [h.url for h in r.history] + [r.url]):
                r.close()
                raise RuntimeError(f"redirected away from {WB_HOST}: {r.url[:80]}")
            return r
        except requests.RequestException as e:
            last = f"{type(e).__name__}: {str(e)[:100]}"
    raise RuntimeError(last)


def _wb_country_series(deadline):
    """-> ({iso3: {YYYY-MM-DD: inflation}}, None) from the newest World Bank country-series release, or ({}, reason).

    The release is a small zip (one CSV, ~15k rows) listed by the Microdata Library API; the newest one is the highest
    resource_id. Checked before use: https and microdata.worldbank.org (also after redirects), at most WB_ZIP_MAX bytes
    downloaded and WB_CSV_MAX decompressed, the expected header columns, ISO dates, utf-8-sig. Never raises.
    """
    try:
        res = _wb_get(WB_RESOURCES, deadline).json().get("resources") or []
        zips = [r for r in res if str(r.get("dctype", "")).startswith("[dat") and r.get("url")
                and str(r.get("filename", "")).endswith(".zip")]
        if not zips:
            raise RuntimeError("no data-file resources listed")
        newest = max(zips, key=lambda r: int(r.get("resource_id") or 0))
        resp = _wb_get(newest["url"], deadline, stream=True)
        try:
            if int(resp.headers.get("Content-Length") or 0) > WB_ZIP_MAX:
                raise RuntimeError("zip larger than the download cap")
            buf, size = io.BytesIO(), 0
            for chunk in resp.iter_content(65536):
                size += len(chunk)
                if size > WB_ZIP_MAX:
                    raise RuntimeError("zip larger than the download cap")
                buf.write(chunk)
        finally:
            resp.close()
        z = zipfile.ZipFile(io.BytesIO(buf.getvalue()))
        infos = [i for i in z.infolist() if i.filename.lower().endswith(".csv")]
        if not infos:
            raise RuntimeError("no csv in the zip")
        if infos[0].file_size > WB_CSV_MAX:
            raise RuntimeError("csv larger than the decompressed cap")
        reader = csv.DictReader(io.TextIOWrapper(z.open(infos[0]), encoding="utf-8-sig"))
        missing = [c for c in WB_COLUMNS if c not in (reader.fieldnames or [])]
        if missing:
            raise RuntimeError(f"expected column(s) missing from the header: {', '.join(missing)}")
        out = {}
        for row in reader:
            iso3, when, infl = (row.get("ISO3") or "").strip().upper(), (row.get("price_date") or "").strip(), _num(row.get("Inflation"))
            if len(iso3) == 3 and infl is not None and _DATE_RE.fullmatch(when):
                out.setdefault(iso3, {})[when] = infl
        if not out:
            raise RuntimeError("no usable rows")
        print(f"  [ok] World Bank country series {newest.get('filename')}: {len(out)} countries")
        return out, None
    except Exception as e:
        print(f"  [warn] World Bank country series unavailable ({e}); rows stay as they are")
        return {}, str(e)[:200]


def _wb_check(series, by_country):
    """None when the World Bank values are year-on-year percent like HDX's, else the reason they are not.

    Compares the two for every (country, month) both publish: the median gap must stay within WB_MAX_MEDIAN_GAP points
    (2026-12-21 measurement: 1.7, on 296 pairs).
    """
    gaps = []
    for iso3, per_date in by_country.items():
        for when, rows in per_date.items():
            wb = (series.get(iso3) or {}).get(when)
            if wb is not None and rows:
                gaps.append(abs(statistics.median(v for _, v, _ in rows) - wb))
    if len(gaps) < WB_MIN_SHARED:
        return f"only {len(gaps)} months shared with HDX, too few to check the unit"
    gap = statistics.median(gaps)
    if gap > WB_MAX_MEDIAN_GAP:
        return f"median gap to HDX is {gap:.1f} points over {len(gaps)} shared months (limit {WB_MAX_MEDIAN_GAP:g}): not the same measure"
    return None


def _wb_fallback(out, by_country):
    """Fetch, check and merge the World Bank series. -> (replaced isos, {"used": bool, "reason": str|None, ...})."""
    started = time.time()
    series, reason = _wb_country_series(started + step_budget_s(WB_BUDGET_S, started))
    if not reason:
        reason = _wb_check(series, by_country)
        if reason:
            print(f"  [warn] World Bank series dropped: {reason}")
    if reason:
        return [], {"used": False, "reason": reason}
    replaced = _merge_wb_country(out, series, date.today().strftime("%Y-%m"))
    return replaced, {"used": bool(replaced), "reason": None if replaced else "no row older than the World Bank's newest completed month",
                      "countries": len(replaced)}


def _merge_wb_country(out, series, cutoff):
    """Replace RTFP rows older than the World Bank's newest completed month (before `cutoff`, "YYYY-MM"). -> isos.

    Precedence is by month, not by who replaced the row first: a WFP row is beaten by a newer World Bank month and
    kept when its month is as new. Only countries RTFP already covers; the month in progress (a nowcast) is never used.
    """
    replaced = []
    for iso3, row in out.items():
        done = [(d, v) for d, v in (series.get(iso3) or {}).items() if d[:7] < cutoff]
        if not done:
            continue
        when, v = max(done)
        if when[:7] <= str(row.get("as_of") or "")[:7]:
            continue
        out[iso3] = {
            "food_inflation_pct": _round1(v),
            "markets": None,
            "as_of": when,
            "confidence": None,
            "method": WB_METHOD,
            "source": WB_SOURCE,
            "source_url": WB_URL,
            "quality_flag": "published",     # the World Bank's own published figure, not computed here
            # the HDX reading stays the one superseded even when a WFP row stood in between
            "rtfp_superseded": row.get("rtfp_superseded") or {"food_inflation_pct": row.get("food_inflation_pct"),
                                                              "as_of": row.get("as_of"), "markets": row.get("markets")},
        }
        replaced.append(iso3)
    if replaced:
        print(f"  [ok] World Bank country series newer than the rows for {len(replaced)} countries: {', '.join(sorted(replaced))}")
    return replaced


def _num(v):
    try:
        return float(v) if v not in (None, "", "NA", "NaN", "..", "_Z") else None
    except (TypeError, ValueError):
        return None


def _round1(x):
    """Round half away from zero to 1dp.

    Python's round() is banker's rounding: round(46.65, 1) is 46.6, which would
    make the published number disagree with the hand-checked reference for no
    reason anyone reading it could reconstruct.
    """
    return float(Decimal(repr(x)).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP))


if __name__ == "__main__":
    raise SystemExit(main())
