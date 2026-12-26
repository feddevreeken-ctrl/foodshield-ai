"""
FAO GIEWS FPMA — domestic staple-food price change per country.

Source: FAO GIEWS Food Price Monitoring and Analysis (FPMA) Tool v4, public
price-module API (no key). The same API backs https://fpma.fao.org/giews/fpmat4/.
  series list : https://fpma.fao.org/giews/v4/global/price_module/api/v1/FpmaSerieDomestic/
  prices      : https://fpma.fao.org/giews/v4/global/price_module/api/v1/FpmaSeriePrice/?uuid__in=<ids>&periodicity=monthly
Series are compiled by FAO GIEWS from national sources, WFP VAM and FEWS NET;
each carries its own source_name. Terms: FAO database terms of use
(https://www.fao.org/contact-us/terms/db-terms-of-use/), attribute FAO GIEWS FPMA.

What this adds: the site's only per-country MARKET price signal was the World
Bank RTFP index (37 countries). FPMA carries current (<= ~4 months old) monthly
staple prices for ~125 countries.

Method (nothing modelled, nothing filled):
  1. Keep domestic series whose commodity is a staple (cereal, flour, bread,
     cassava/gari) and whose monthly series ended within MAX_SERIES_AGE_DAYS.
  2. Per series: latest monthly price vs the same month one year earlier ->
     nominal year-on-year % (local currency). If FPMA publishes a CPI-deflated
     value (price_value_real) for both months, the real YoY % too. When FAO has
     a hole in that month last year, the newest month that does have a pair is
     used, at most POOL_WINDOW_MONTHS older, and is reported as that month.
  3. Per country: RETAIL series if the country has any, else WHOLESALE. Only
     series whose latest month is within 2 months of the country's newest
     month are pooled, so an old series cannot dilute the current reading.
     Country value = MEDIAN across series (a single blown-out market cannot
     set it).
A series without a same-month-last-year observation is skipped, not imputed.

What is fetched (2026-12-26): the price endpoint has no date filter, so one series
costs its whole history (100-200 points) and all ~1500 series cost 19 requests of
5-11 s, or 30-45 s when FAO is busy (every run around 13:00 UTC, 22-25 Dec): those
runs hit the time budget and lost about 50 countries. The series list (one request)
says up to which date each series runs, so a series is read again only when that
date moved, plus RECHECK_PER_RUN of the longest-unchecked ones for revisions.
The last reading of every series is kept in data/ref/fpma_series.json with its own
month; one that is not reached keeps that month and is counted as behind.

Output: data/fpma_prices.json
  { iso3: { staple_price_yoy_pct, staple_price_real_yoy_pct, latest_month,
            price_type, n_series, n_markets, commodities, series_sources,
            source, source_url, n_series_behind (only when above 0) } }
"""
import json
import re
import statistics
import time
from collections import defaultdict
from datetime import date

from _common import DATA_DIR, http_get, step_budget_s, write_json

API = "https://fpma.fao.org/giews/v4/global/price_module/api/v1"
TOOL_URL = "https://fpma.fao.org/giews/fpmat4/"
SOURCE = "FAO GIEWS FPMA Tool (domestic prices API)"

STAPLE_RE = re.compile(
    r"\b(rice|wheat|maize|sorghum|millet|teff|barley|bread|flour|cassava|gari|corn)\b", re.I)
NOT_STAPLE_RE = re.compile(r"\boil\b", re.I)   # "Maize oil (imported)" is not a staple grain
MAX_SERIES_AGE_DAYS = 150   # a monthly series that stopped >5 months ago is not "current"
POOL_WINDOW_MONTHS = 2      # pool series within 2 months of the country's newest month
MIN_CPI_RATIO = 0.95        # a year-on-year consumer price fall above 5% is taken as a broken deflator: no real change then
STATE_FILE = "ref/fpma_series.json"   # last reading per series, so an unchanged series is not downloaded again
RECHECK_PER_RUN = 160       # unchanged series read again each run (4 runs a day: every series within about 3 days)
BATCH = 80                  # uuids per FpmaSeriePrice request (~1.5 MB; 7-14 s measured 2026-12-21, up to 55 s under load)
SOFT_BUDGET_S = 400         # no new batch starts after this (a batch takes 7-14 s when the machine is otherwise idle)
HARD_DEADLINE_S = 450       # no request may run past this: run_all gives this step 480 s (STEP_TIMEOUTS) and keeps the old file on a kill
# 2026-12-15: per-crop medians for the Commodities tab. Millet, sorghum and cassava have no World Bank
# benchmark; these local market series are the only price evidence FoodShield has for them.
CROP_RE = {
    "millet": re.compile(r"\bmillet\b", re.I),
    "sorghum": re.compile(r"\bsorghum\b", re.I),
    "cassava": re.compile(r"\b(cassava|gari|manioc)\b", re.I),
    "maize": re.compile(r"\b(maize|corn)\b", re.I),
    "rice": re.compile(r"\brice\b", re.I),
    "wheat": re.compile(r"\bwheat\b|^flour\b|\bbread\b", re.I),
}


def _by_crop(pool):
    """{crop: {yoy_pct, real_yoy_pct, n_series, month}} from the same pool as the country median."""
    out = {}
    # Each series counts for one crop only: a name matching two crops ("Maize flour (wheat blend)") is skipped, and
    # wheat takes bread and plain "Flour" but never "Rice flour" or "Cassava flour".
    def crops_of(name):
        hits = [c for c, rx in CROP_RE.items() if rx.search(name or "")]
        return hits[1:] and [h for h in hits if h != "wheat"] or hits
    for crop in CROP_RE:
        rows = [r for r in pool if crops_of(r["commodity"]) == [crop]]
        if not rows:
            continue
        reals = [r["real"] for r in rows if r["real"] is not None]
        out[crop] = {
            "yoy_pct": round(statistics.median(r["yoy"] for r in rows), 1),
            "real_yoy_pct": round(statistics.median(reals), 1) if reals else None,
            "n_series": len(rows),
            "month": statistics.median_low(r["month"] for r in rows),
        }
    return out


def _month_index(iso_date):
    y, m = int(iso_date[:4]), int(iso_date[5:7])
    return y * 12 + (m - 1)


def _monthly_end(serie):
    for p in serie.get("periodicity") or []:
        if p.get("period") == "monthly" and p.get("end_date"):
            return p["end_date"]
    return None


def _listed_ends(serie):
    """The listed end date of every periodicity: it moves when FAO adds a month (or a week inside the month)."""
    return "|".join(sorted(f"{p.get('period')}:{p.get('end_date')}" for p in serie.get("periodicity") or []))


def _load_state():
    try:
        return json.loads((DATA_DIR / STATE_FILE).read_text()).get("data") or {}
    except (OSError, ValueError):
        return {}


def _age_days(iso_date, today):
    return (today - date.fromisoformat(iso_date[:10])).days


def _fetch_order(uids, keep, readings):
    """Countries without any reading first, one series each in turn, so a short run starves none of them. Then the
    others one whole country at a time, so a country median is not a mix of refreshed and unrefreshed series."""
    has = {keep[u]["iso3_country_code"].upper() for u in readings}
    rank, order = defaultdict(int), []
    for u in uids:
        iso = keep[u]["iso3_country_code"].upper()
        order.append(((1, 0, iso) if iso in has else (0, rank[iso], iso), u))
        rank[iso] += 1
    return [u for _, u in sorted(order)]


def _series_yoy(datapoints):
    """(month 'YYYY-MM', nominal_yoy, real_yoy_or_None) or None: the newest month that has the same month a year
    earlier, at most POOL_WINDOW_MONTHS before the newest price."""
    by_m = {}
    for dp in datapoints or []:
        d = dp.get("date")
        v = dp.get("price_value")
        if not d or not isinstance(v, (int, float)) or v <= 0:
            continue
        by_m[_month_index(d)] = (v, dp.get("price_value_real"), d[:7])
    if not by_m:
        return None
    newest = max(by_m)
    last = next((m for m in range(newest, newest - POOL_WINDOW_MONTHS - 1, -1) if m in by_m and m - 12 in by_m), None)
    if last is None:
        return None
    prev = by_m[last - 12]
    (v1, r1, month), (v0, r0, _) = by_m[last], prev
    nominal = (v1 / v0 - 1.0) * 100.0
    real = None
    if isinstance(r1, (int, float)) and isinstance(r0, (int, float)) and r0 > 0 and r1 > 0:
        # FPMA's deflator is broken when it implies that consumer prices fell sharply: Nepal 2026-10 read +57% real on
        # +5% nominal, a CPI fall of 33% (IMF: -2%). The next lowest of 114 countries is -0.5%.
        if (v1 / v0) / (r1 / r0) >= MIN_CPI_RATIO:
            real = (r1 / r0 - 1.0) * 100.0
    return month, nominal, real


def _get_json(url, params, deadline):
    """GET one price page; no request starts, runs or sleeps past `deadline` (epoch seconds)."""
    last = None
    for attempt in range(3):
        left = deadline - time.time()
        if left < 10:
            raise RuntimeError(f"no time left for another request ({last or 'deadline reached'})")
        try:
            return http_get(url, params=params, timeout=min(90, left), retries=1).json()
        except Exception as e:
            last = str(e)[:140]
            if attempt < 2:
                time.sleep(min(2 * (attempt + 1), max(0.0, deadline - time.time())))
    raise RuntimeError(f"3 tries failed: {last}")


def _split_preferred(keep):
    """(first, rest) uuids. `first` = what the country pool can actually use: RETAIL series where the country has any,
    else WHOLESALE, and only those within POOL_WINDOW_MONTHS of the country's newest listed month. `rest` = the other
    series, fetched only when `first` gave a country no year-on-year reading."""
    by = defaultdict(list)
    for uid, sr in keep.items():
        by[sr["iso3_country_code"].upper()].append(uid)
    first, rest = [], []
    for uids in by.values():
        retail = [u for u in uids if (keep[u].get("price_type") or "").upper() == "RETAIL"]
        pool = retail or [u for u in uids if (keep[u].get("price_type") or "").upper() == "WHOLESALE"]
        ends = {u: _month_index(_monthly_end(keep[u])[:7] + "-01") for u in uids}
        newest = max((ends[u] for u in pool), default=0)
        use = {u for u in pool if newest - ends[u] <= POOL_WINDOW_MONTHS}
        first += [u for u in uids if u in use]
        rest += [u for u in uids if u not in use]
    return first, rest


def main():
    started = time.time()
    # run_all clamps the step's alarm to the global budget that is left, so the absolute numbers are cut to it (30 s margin)
    soft_s, hard_at = step_budget_s(SOFT_BUDGET_S, started), started + step_budget_s(HARD_DEADLINE_S, started)
    today = date.today()
    series = http_get(f"{API}/FpmaSerieDomestic/", params={"format": "json"},
                      timeout=60, retries=3).json().get("results") or []
    print(f"[FPMA] {len(series)} domestic series listed")

    keep, stopped = {}, {}   # stopped: country -> newest month of a staple series that is too old to use
    for s in series:
        iso3 = (s.get("iso3_country_code") or "").upper()
        end = _monthly_end(s)
        name = s.get("commodity_name") or ""
        if len(iso3) != 3 or not end or not STAPLE_RE.search(name) or NOT_STAPLE_RE.search(name):
            continue
        try:
            age = _age_days(end, today)
        except ValueError:
            continue
        if age > MAX_SERIES_AGE_DAYS:
            stopped[iso3] = max(end[:7], stopped.get(iso3, ""))
            continue
        keep[s["uuid"]] = s
    print(f"[FPMA] {len(keep)} current staple series in "
          f"{len({s['iso3_country_code'] for s in keep.values()})} countries")
    if not keep:
        raise RuntimeError("FPMA series list parsed to zero current staple series")

    state = {u: st for u, st in _load_state().items() if u in keep}
    prices, fetch = {}, {"batches": 0, "done": 0, "requested": 0, "errors": [], "budget_hit": False}

    def fetch_all(uids):
        """Fetch the monthly prices of `uids` into `state`, batch by batch, inside the time budget.

        The API pages its results ("next"); follow every page (2026-09-27: before this, most series in a batch past
        the first page were silently dropped). Sequential on purpose: four parallel requests were slower than four
        in a row (55 s against ~40 s, measured 2026-12-21), the server throttles per client.
        """
        fetch["requested"] += len(uids)
        for i in range(0, len(uids), BATCH):
            if time.time() - started > soft_s:
                fetch["budget_hit"] = True
                print(f"[FPMA] soft budget reached after {fetch['done']} of {fetch['batches']} batches; stopping")
                return
            url, params = f"{API}/FpmaSeriePrice/", {"uuid__in": ",".join(uids[i:i + BATCH]), "periodicity": "monthly", "format": "json"}
            ok = True
            while url:
                try:
                    body = _get_json(url, params, hard_at)
                except Exception as e:
                    print(f"[FPMA] request after {fetch['done']} good ones failed: {e}")
                    fetch["errors"].append(str(e)[:160])
                    ok = False
                    break
                for row in (body.get("results") if isinstance(body, dict) else body) or []:
                    if isinstance(row, dict) and row.get("uuid") in keep:
                        uid = row["uuid"]
                        prices[uid] = True
                        res = _series_yoy(row.get("datapoints"))
                        state[uid] = {"ends": _listed_ends(keep[uid]), "checked": today.isoformat(),
                                      "month": res and res[0], "yoy": res and round(res[1], 3),
                                      "real": round(res[2], 3) if res and res[2] is not None else None}
                url, params = (body.get("next") if isinstance(body, dict) else None), None
            if ok:
                fetch["done"] += 1     # successes only; a failed request is in fetch["errors"]

    # 2026-12-21: the step ran 300 s+ and was killed (1774 series = 23 batches at 7-14 s each), so the feed sat at
    # "incomplete result; the collector gave no reason". The pool below only ever uses RETAIL series where a country has
    # any, and only series within POOL_WINDOW_MONTHS of the country's newest month, so those are fetched first (~1500
    # series); the rest are fetched only for a country none of whose preferred series gave a year-on-year pair. Not
    # identical to fetching everything in one edge case: a country whose listed-newest series lacks a pair keeps the
    # pool of the older preferred series, where a full fetch could have pooled a series now left out.
    first, rest = _split_preferred(keep)

    def readings():
        """Series with a usable reading. The age limit is on the month of the READING, not on the listed end date."""
        return {u for u, st in state.items() if st["month"] and _age_days(st["month"] + "-01", today) <= MAX_SERIES_AGE_DAYS}

    def behind(uids):
        return [u for u in uids if (state.get(u) or {}).get("ends") != _listed_ends(keep[u])]

    def fetch_behind(uids):
        todo = _fetch_order(behind(uids), keep, readings())
        fetch["batches"] += -(-len(todo) // BATCH)
        fetch_all(todo)

    print(f"[FPMA] {len(behind(first))} of {len(first)} series are new or were extended since they were last read")
    fetch_behind(first)
    got = {keep[u]["iso3_country_code"].upper() for u in first if u in readings()}
    need = [u for u in rest if keep[u]["iso3_country_code"].upper() not in got]
    if not fetch["budget_hit"]:
        fetch_behind(need)
    wanted = first + need
    # late = FAO lists something newer than what was read, or the series was never read. After a spent budget `need` also
    # holds the fallbacks of countries that were merely not reached: those never read are not missed yet.
    late = set(behind(first)) | {u for u in behind(need) if u in state or not fetch["budget_hit"]}
    requested, received = fetch["requested"], len(prices)
    if not late and not fetch["budget_hit"]:   # a run that could not finish the new months has no time for old ones
        recheck = sorted((u for u in wanted if state[u]["checked"] < today.isoformat()),
                         key=lambda u: (state[u]["checked"], u))[:RECHECK_PER_RUN]
        fetch["batches"] += -(-len(recheck) // BATCH)
        fetch_all(recheck)
    write_json(STATE_FILE, state, compact=True, source=f"{SOURCE} ({API})",
               notes="Working file of refresh_fpma_prices.py: last year-on-year reading per FPMA series, its month, and when it was read.")

    per_country = defaultdict(list)
    usable = readings()
    for uid in (u for u in wanted if u in usable):
        s, st = keep[uid], state[uid]
        per_country[s["iso3_country_code"].upper()].append({
            "month": st["month"], "yoy": st["yoy"], "real": st["real"],
            "type": (s.get("price_type") or "").upper(),
            "commodity": s.get("commodity_name"), "market": s.get("market"),
            "src": s.get("source_name"), "behind": uid in late,
        })

    out = {}
    for iso3, rows in sorted(per_country.items()):
        retail = [r for r in rows if r["type"] == "RETAIL"]
        pool = retail or [r for r in rows if r["type"] == "WHOLESALE"]
        if not pool:
            continue
        newest = max(_month_index(r["month"] + "-01") for r in pool)
        pool = [r for r in pool if newest - _month_index(r["month"] + "-01") <= POOL_WINDOW_MONTHS]
        reals = [r["real"] for r in pool if r["real"] is not None]
        latest = statistics.median_low(r["month"] for r in pool)   # at least half of the pool is this new, so one early
        # series cannot date a median of older prices
        srcs = defaultdict(int)
        for r in pool:
            srcs[r["src"]] += 1
        out[iso3] = {
            "staple_price_yoy_pct": round(statistics.median(r["yoy"] for r in pool), 1),
            "staple_price_real_yoy_pct": round(statistics.median(reals), 1) if reals else None,
            "n_real": len(reals),
            "latest_month": latest,
            "price_type": "retail" if retail else "wholesale",
            "n_series": len(pool),
            "n_markets": len({r["market"] for r in pool}),
            "commodities": sorted({r["commodity"] for r in pool})[:12],
            "by_crop": _by_crop(pool),
            "series_sources": [k for k, _ in sorted(srcs.items(), key=lambda kv: -kv[1])][:3],
            "method": "median across series of latest-month vs same-month-last-year price; latest_month is reached by at least half of them",
            "source": SOURCE,
            "source_url": TOOL_URL,
        }
        n_behind = sum(r["behind"] for r in pool)
        if n_behind:
            out[iso3]["n_series_behind"] = n_behind

    if not out:
        raise RuntimeError("FPMA produced zero countries with a year-on-year staple price"
                           + (f" ({'; '.join(fetch['errors'][:2])})" if fetch["errors"] else ""))
    n_series = sum(v["n_series"] for v in out.values())
    months = sorted({v["latest_month"] for v in out.values()})
    listed = {sr["iso3_country_code"].upper() for sr in keep.values()}
    missing = sorted(listed - set(out))
    listed_to = {i: max(_monthly_end(sr)[:7] for sr in keep.values() if sr["iso3_country_code"].upper() == i) for i in missing}
    unread = {keep[u]["iso3_country_code"].upper() for u in late}
    no_reading = {i: f"FAO has staple prices to {m}, but " + ("not all were read in this run" if i in unread else
                     "none for the same month a year earlier") for i, m in listed_to.items()}
    no_reading.update({i: f"FAO's staple prices stop at {m}" for i, m in stopped.items() if i not in listed})
    status, reason = "ok", None
    if late:
        why = []
        if fetch["budget_hit"]:
            why.append(f"the {soft_s:.0f} s time budget ran out after {fetch['done']} of {fetch['batches']} price requests")
        if fetch["errors"]:
            why.append(f"{len(fetch['errors'])} price request(s) failed (first: {fetch['errors'][0]})")
        if received < requested and not (fetch["budget_hit"] or fetch["errors"]):
            why.append(f"the API returned no price rows for {requested - received} series")
        status = "degraded_partial"
        reason = (f"fetched {received} of {requested} staple price series: {' and '.join(why)}; "
                  f"{len(late)} series keep an older reading with its own month or have none; "
                  f"{len(out)} of {len(listed)} listed countries have a reading"
                  + (f" (missing: {', '.join(missing[:12])}{' +%d more' % (len(missing) - 12) if len(missing) > 12 else ''})" if missing else ""))
    write_json(
        "fpma_prices.json", out,
        source=f"{SOURCE} ({API})",
        status=status,
        meta={**({"reason": reason, "series_fetched": received, "series_requested": requested,
                  "request_errors": fetch["errors"][:5]} if late else {}),
              **({"no_reading": dict(sorted(no_reading.items()))} if no_reading else {})} or None,
        notes=(
            "Staple food (cereals, flour, bread, cassava/gari) price change, NOMINAL local "
            "currency, latest month vs the same month a year earlier; median across series; "
            "retail series preferred, wholesale only where a country has no retail series. "
            "staple_price_real_yoy_pct uses FPMA's CPI-deflated price where published. "
            "In high-inflation or redenominated economies the nominal figure mostly measures "
            "currency depreciation; read it with the real figure and FX. "
            f"Covered {len(out)} countries from {n_series} series; latest months "
            f"{months[0]}..{months[-1]}. Series without a same-month-last-year observation "
            "are skipped, never imputed."
            + (f" PARTIAL: {reason}." if late else "")
        ),
    )


if __name__ == "__main__":
    main()
