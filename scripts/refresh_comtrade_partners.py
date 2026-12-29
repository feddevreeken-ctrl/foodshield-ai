"""
refresh_comtrade_partners.py - who sells to whom, in USD and tonnes (UN Comtrade public preview, no key).
Two files, one method: comtrade_exports.json (each country's own export declaration, by destination) and
comtrade_imports.json (each country's own import declaration, by origin).

Why (2026-12-26): comtrade_exports.json was pulled by hand in June without asking for the aggregate rows only, so copies
per transport mode and per second partner were added up (Turkey's wheat stood at 5.0x and its palm oil at 8.0x the
published total) and no row said its year. And the FAOSTAT matrix has no import declaration for 81 countries in 2024,
Algeria and Iraq among them, while 26 of those have filed 2024 with Comtrade since.

Per run and file:
  1. one availability call per year (getDA) says which countries filed which year and when it was last released;
  2. a country is fetched only when its newest filed year or its release date differs from what is stored, at most
     MAX_CALLS calls a run. The rest waits for the next run, six hours later;
  3. every call asks for the aggregate rows only (all transport modes, no second partner, all customs procedures C00) and
     the source's own all-partners total comes in the same answer. Partners that add up to more than that total are a
     double count: the country is refused and its last good row stays.
The preview endpoint cuts an answer at 500 rows, so a full answer is split by commodity and asked again.
A country that filed none of the last YEARS_BACK years has no row; its readers fall back on the FAOSTAT matrix.

Output {iso: {_filing: {year, released}, commodity: {year, total_value_usd, total_kt, n_partners, top_destinations or
top_suppliers: [{iso3, value_usd, kt, share_pct, share_t_pct}]}}}. Shares are of the source's own total, by value and by weight.
"""
from __future__ import annotations

import sys
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from _common import DATA_DIR, NoAnswer, http_get, keep_last_good, step_budget_s, stored, write_json

sys.path.insert(0, str(Path(__file__).resolve().parent / "trade_pipeline"))
import config as C  # noqa: E402
from _trade_sources import load_matrix_countries  # noqa: E402

FLOWS = {"X": ("comtrade_exports.json", "top_destinations", "exports"), "M": ("comtrade_imports.json", "top_suppliers", "imports")}
# HS code -> commodity. More than the ten of trade_pipeline/config.py: every crop the crop monitor names buyers for.
# Beef is fresh and frozen: 0201 alone leaves out most of what Brazil and India sell.
HS = {"1001": "wheat", "1003": "barley", "1005": "maize", "1006": "rice", "1007": "sorghum", "100821": "millet", "100829": "millet",
      "1201": "soybeans", "1202": "groundnuts", "0713": "pulses", "1511": "palm_oil", "151211": "sunflower_oil", "151219": "sunflower_oil",
      "1514": "rapeseed_oil", "1701": "sugar", "0901": "coffee", "0902": "tea", "1801": "cocoa", "0803": "bananas", "0701": "potatoes",
      "071410": "cassava", "3102": "fertilizer", "0201": "beef", "0202": "beef"}
AVAILABLE = "https://comtradeapi.un.org/public/v1/getDA/C/A/HS"
ROW_CAP = 500
YEARS_BACK = 3
MAX_CALLS = 30
PAUSE_S = 3.0
STEP_S = 240
MAX_SILENT = 3                # calls in a row without an answer
QUOTA_DAYS = 7                 # a copy younger than this waits quietly when the day's free reads are used up
TOP = 12
MIN_REPORTERS = 80            # over the three years together; fewer means the availability answer is broken
OVER = 1.02                   # partners may exceed the source's own total by rounding only
AGGREGATE = {"motCode": 0, "partner2Code": 0, "customsCode": "C00"}


class DoubleCount(RuntimeError):
    """Partners add up to more than the source's own total."""


def newest_filings(answers):
    """answers: {year: rows of getDA} -> {iso: (year, released, reporter code)}, the newest year each country filed.
    The code comes from the answer: France, India, Norway, Switzerland and the USA file under one of their own."""
    out = {}
    for year in sorted(answers, reverse=True):
        for r in answers[year]:
            iso = C.M49_TO_ISO3.get(r.get("reporterCode"))
            if iso and iso not in out:
                out[iso] = (year, str(r.get("lastReleased") or "")[:19], r["reporterCode"])
    return out


def shape(rows, year, flow="X"):
    """Rows of one reporter -> {commodity: entry}. Counts aggregate rows only, whatever the server sent."""
    total, parts = {}, {}
    for r in rows:
        if any(r.get(k) not in (None, v, str(v)) for k, v in AGGREGATE.items()) or r.get("flowCode") not in (None, flow):
            continue
        code, usd, kt = str(r.get("cmdCode")), r.get("primaryValue") or 0, (r.get("netWgt") or 0) / 1e6
        if code not in HS or usd <= 0:
            continue
        p = int(r.get("partnerCode") or 0)
        cell = (total if p == 0 else parts).setdefault(code if p == 0 else (code, p), [0, 0])
        cell[0], cell[1] = cell[0] + usd, cell[1] + kt
    for code, (usd, _kt) in total.items():
        got = sum(v[0] for (c, _p), v in parts.items() if c == code)
        if got > OVER * usd:
            raise DoubleCount(f"{code}: partners add up to {got:,.0f} USD, the source's total is {usd:,.0f}")
    out = {}
    for cmd in dict.fromkeys(HS.values()):
        codes = [c for c in total if HS[c] == cmd]
        if not codes:
            continue
        usd, kt, by = sum(total[c][0] for c in codes), sum(total[c][1] for c in codes), {}
        for (c, p), (v, k) in parts.items():
            if c in codes:
                cell = by.setdefault(p, [0, 0])
                cell[0], cell[1] = cell[0] + v, cell[1] + k
        # Weights are shown only when nearly all of the trade has one; a share of a half-weighed total says nothing.
        # Partners that weigh more than the total mean the total misses rows (New Zealand's sunflower oil 2025: 61 MT against 9,240).
        weighed = kt > 0 and 0.9 * kt <= sum(k for _v, k in by.values()) <= OVER * kt and sum(v for v, k in by.values() if k) >= 0.95 * sum(v for v, _k in by.values())
        got = sorted(((C.M49_TO_ISO3.get(p), v, k) for p, (v, k) in by.items()), key=lambda x: -x[1])
        out[cmd] = {"year": year, "total_value_usd": round(usd), "total_kt": round(kt, 3) if weighed else None, "n_partners": len(got),
                    FLOWS[flow][1]: [{"iso3": iso, "value_usd": round(v), "kt": round(k, 3) if weighed else None,
                                      "share_pct": round(100 * v / usd, 1), "share_t_pct": round(min(100, 100 * k / kt), 1) if weighed else None}
                                     for iso, v, k in got if iso][:TOP]}
    return out


def fetch(code, year, cmds, ask, flow="X"):
    """Every aggregate row of one reporter and year; an answer cut at ROW_CAP is split by commodity."""
    rows = ask(C.ENDPOINT, {"reporterCode": code, "period": year, "flowCode": flow, "cmdCode": ",".join(cmds), **AGGREGATE})
    if len(rows) < ROW_CAP or len(cmds) == 1:
        return rows
    half = len(cmds) // 2
    return fetch(code, year, cmds[:half], ask, flow) + fetch(code, year, cmds[half:], ask, flow)


def quota_wait(out_file, e):
    """True when the source only said that today's free reads are used up and our copy is under a week old. That is the plan of
    this feed (it reads as much as a day allows), not a fault: the file stays as it is and the next run goes on."""
    if "Quota Exceeded" not in str(e):
        return False
    made = str(((stored(out_file) or {}).get("_meta") or {}).get("generated_at") or "")
    try:
        old = datetime.now(timezone.utc) - datetime.fromisoformat(made)
    except (ValueError, TypeError):
        return False
    if old > timedelta(days=QUOTA_DAYS):
        return False
    print(f"  [WAIT] {out_file}: the day's free reads are used up; the copy of {made[:10]} stays")
    return True


def main(flow="X", max_calls=MAX_CALLS, step_s=STEP_S):
    started, calls = time.time(), 0
    out_file, _side, word = FLOWS[flow]

    def ask(url, params):
        nonlocal calls
        if calls:
            time.sleep(PAUSE_S)
        calls += 1
        data = http_get(url, params=params, timeout=60, retries=2, max_wait_429=20).json().get("data")
        if not isinstance(data, list):
            raise RuntimeError(f"no data list in the answer of {url}")
        return data

    last = date.today().year - 1
    try:
        newest = newest_filings({y: ask(AVAILABLE, {"period": y}) for y in range(last, last - YEARS_BACK, -1)})
    except Exception as e:
        if quota_wait(out_file, e):
            return
        keep_last_good(out_file, f"Comtrade availability: {e}", e)
    if len(newest) < MIN_REPORTERS:
        keep_last_good(out_file, f"Comtrade lists only {len(newest)} countries over {YEARS_BACK} years")

    old = (stored(out_file) or {}).get("data") or {}
    # Rows without a filing stamp are the hand pull of June 2026: never carried over.
    data = {iso: row for iso, row in old.items() if row.get("_filing") and iso in newest}
    stamp = lambda iso: {"year": newest[iso][0], "released": newest[iso][1]}
    rank = {iso: i for i, iso in enumerate(C.ordered_importers())}
    # Imports: first the countries the FAOSTAT matrix has no declaration of; they gain the most.
    blind = {iso for iso, r in load_matrix_countries(DATA_DIR / "tm").items()
             if r.get("imp") and not any(v.get("declared", True) for v in r["imp"].values())} if flow == "M" else set()
    queue = sorted((iso for iso in newest if (data.get(iso) or {}).get("_filing") != stamp(iso)),
                   key=lambda iso: (iso in data, iso not in blind, rank.get(iso, 999)))
    done, failed, silent, spent = [], {}, 0, False
    for iso in queue:
        if calls >= max_calls or time.time() - started > step_budget_s(step_s, started):
            break
        try:
            row = shape(fetch(newest[iso][2], newest[iso][0], list(HS), ask, flow), newest[iso][0], flow)
        except Exception as e:
            if "Quota Exceeded" in str(e) and (done or quota_wait(out_file, e)):
                spent = True                            # not this country's fault: it waits for the next run
                break
            failed[iso] = e
            print(f"  [WARN] {iso}: {type(e).__name__}: {e}")
            silent = silent + 1 if isinstance(e, NoAnswer) else 0
            if silent >= MAX_SILENT or "Quota Exceeded" in str(e):
                break                                   # the source said stop, or is silent: the next run goes on from here
            continue
        silent = 0
        data[iso] = {"_filing": stamp(iso), **row}
        done.append(iso)
        print(f"  {iso} {newest[iso][0]}: {len(row)} commodities, {calls} calls so far", flush=True)
    if spent and not done and not failed:
        return
    if failed and not done:
        keep_last_good(out_file, f"Comtrade gave no usable {word}: {next(iter(failed.values()))}", *failed.values())
    years = {}
    for row in data.values():
        years[row["_filing"]["year"]] = years.get(row["_filing"]["year"], 0) + 1
    waiting = len(queue) - len(done)
    write_json(out_file, dict(sorted(data.items())),
               source="UN Comtrade public preview (comtradeapi.un.org/public/v1/preview/C/A/HS), " + word + " by HS heading",
               notes=(f"Each country at the newest year it filed ({', '.join(f'{y}: {n}' for y, n in sorted(years.items(), reverse=True))} "
                      f"countries). USD as published (primaryValue), aggregate rows only (all transport modes, no second partner, "
                      f"customs procedure C00); shares are of the source's own total. {len(data)} of {len(newest)} countries read so far; {waiting} wait for the next runs. "
                      f"Countries that filed none of the last {YEARS_BACK} years have no row."),
               status="partial" if failed else "ok", meta={"waiting": waiting, "refused": {k: str(v)[:160] for k, v in failed.items()}})
    print(f"[OK] {out_file}: {len(done)} countries fetched in {calls} calls, {len(data)} held, {waiting} waiting")


def main_imports():
    main("M")


if __name__ == "__main__":
    # python3 scripts/refresh_comtrade_partners.py [M|X] [calls]; more calls than MAX_CALLS only to fill an empty file
    main("M" if "M" in sys.argv else "X", *((int(sys.argv[-1]), 3600) if sys.argv[-1].isdigit() else ()))
