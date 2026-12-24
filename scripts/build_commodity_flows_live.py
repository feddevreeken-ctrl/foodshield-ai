#!/usr/bin/env python3
"""Refresh the measured numbers inside the Trade Flow Atlas (data/commodity_flows.json) from feeds already collected.

The atlas (46 commodities: balances, corridors, rankings, companies, forecasts, scenarios) was cut by hand in June 2026
and never moved. Two of its parts have a machine source this repo already pulls, and are now refreshed every cron run
(no network here):

  balances + rankings  for wheat, rice, maize, soybeans, barley and sorghum: USDA PSD (data/usda_psd.json, refreshed
                       every 6 h, upstream monthly on WASDE day), latest marketing year, 1,000 t. EU27 -> the atlas's EU.
                       Only countries the atlas already lists get a balance; rankings are the PSD top ten.
  corridors (flows)    every commodity the FAOSTAT Detailed Trade Matrix covers on the atlas's own kt basis: where
                       FAOSTAT has the exporter->importer corridor (data/trade_matrix.json top 300, else the importer's
                       top eight suppliers in data/tm/<ISO>.json), the corridor's value, source and note come from it.
                       Importer-reported where the importer reported, otherwise the exporter's declaration ("mirror").

Everything else (companies, forecasts, scenarios, world totals, corridors FAOSTAT does not see, beef's carcass-weight
table) stays curated and keeps its own source and year. Each replaced row keeps its hand-typed original under
`curated`, so the builder is idempotent and a corridor FAOSTAT stops reporting falls back to the curated figure.
_meta.generated_at stays the date of the hand cut; _meta.live_refreshed_at is this builder's stamp.
"""
from __future__ import annotations

import json
from datetime import datetime, timezone

from _common import DATA_DIR, load_input
from _news_gazetteer import COUNTRY_NAMES
import _inplace

PSD_KEY = {"wheat": "wheat", "rice": "rice", "maize": "corn", "soybeans": "soybeans", "barley": "barley", "sorghum": "sorghum"}
PSD_ISO = {"EU27": "EU"}
NAMES = {**COUNTRY_NAMES, "EU": "EU-27", "USA": "United States", "GBR": "United Kingdom"}
FIELDS = (("prod", "production"), ("cons", "consumption"), ("exp", "exports"), ("imp", "imports"))
COVERAGE = 0.8           # newest marketing year needs >= 80% of the previous year's reporting countries (as _market_inputs)
PSD_MAX_AGE_DAYS = 14    # usda_psd.json refreshes every 6 h
TM_MAX_AGE_DAYS = 400    # the FAOSTAT trade matrix is annual (build_trade_matrix.py)
TM_SOURCE = {"id": "faostatTM", "label": "FAOSTAT Detailed Trade Matrix (bilateral quantities, importer- and exporter-reported)",
             "short": "FAOSTAT TM", "url": "https://www.fao.org/faostat/en/#data/TM"}


def _env(name):
    p = DATA_DIR / name
    if not p.exists():
        return {}, {}
    env = json.loads(p.read_text())
    return env.get("data", env) or {}, env.get("_meta") or {}


def _kt(t):
    kt = t / 1000.0
    return round(kt) if kt >= 10 else round(kt, 1)


def _name(iso):
    return NAMES.get(iso, iso)


def _tm_country(iso, cache):
    if iso not in cache:
        p = DATA_DIR / "tm" / f"{iso}.json"
        cache[iso] = (json.loads(p.read_text()).get("data") or {}) if p.exists() else {}
    return cache[iso]


def refresh_flows(com, tm, tm_meta) -> dict:
    cache, stats = {}, {"replaced": 0, "restored": 0, "commodities": 0}
    stamp = str(tm_meta.get("generated_at") or "")[:10]
    for key, c in com.items():
        mx = tm.get(key)
        if not mx or c.get("unit") != "kt":
            continue
        stats["commodities"] += 1
        year = mx.get("year")
        corr = {(f["from"], f["to"]): (f["t"], f.get("basis")) for f in mx.get("flows") or []}
        for f in c.get("flows") or []:
            a, b = f.get("from"), f.get("to")
            hit = corr.get((a, b))
            if hit is None and isinstance(b, str) and len(b) == 3:
                row = ((_tm_country(b, cache).get("imp") or {}).get(key)) or {}
                if row.get("year") == year:
                    p = next((p for p in row.get("partners") or [] if p.get("iso") == a), None)
                    if p:
                        hit = (p["t"], p.get("basis"))
            if hit and hit[0] > 0 and a != "EU" and b != "EU":
                f.setdefault("curated", {k: f[k] for k in ("value", "kind", "src", "note") if k in f})
                t, basis = hit
                f["value"], f["kind"], f["src"] = _kt(t), "observed", "faostatTM"
                f["note"] = (f"FAOSTAT Detailed Trade Matrix {year}: {_name(b)} imported {round(_kt(t) * 1000):,} MT of {mx.get('label', key).lower()} "
                             f"from {_name(a)} ({'importer-reported' if basis == 'reported' else 'exporter-reported, the importer did not report'}; "
                             f"{mx.get('basis')}). Matrix built {stamp}.")
                stats["replaced"] += 1
            elif "curated" in f:
                f.update(f.pop("curated"))
                stats["restored"] += 1
    return stats


def _at_year(r, my):
    """{field: value} of one usda_psd record for marketing year my: the current value where its own year is my, else
    the retained previous-year value where that is my. A field with neither is left out (never coerced to 0)."""
    out = {}
    for _, k2 in FIELDS:
        if r.get(f"_year_{k2}_kt", r.get("year")) == my and isinstance(r.get(f"{k2}_kt"), (int, float)):
            out[k2] = r[f"{k2}_kt"]
        elif r.get(f"_year_{k2}_kt_prev") == my and isinstance(r.get(f"{k2}_kt_prev"), (int, float)):
            out[k2] = r[f"{k2}_kt_prev"]
    return out


def _pick_year(src):
    """Newest marketing year with at least COVERAGE of the previous year's reporting countries, and the rows for it."""
    years = sorted({y for r in src.values() for y in (r.get("year"), *(r.get(f"_year_{k}_kt_prev") for _, k in FIELDS))
                    if isinstance(y, int)}, reverse=True)
    count = lambda y: sum(1 for r in src.values() if _at_year(r, y))
    my, note = years[0], None
    for i, y in enumerate(years[:-1]):
        n, n_prev = count(y), count(years[i + 1])
        if n >= COVERAGE * n_prev:
            my = y
            break
        note = f"MY{y} has {n} reporting countries against {n_prev} in MY{years[i + 1]} (below {COVERAGE:.0%}); MY{years[i + 1]} used"
        my = years[i + 1]
    return my, {i: _at_year(r, my) for i, r in src.items()}, note


def refresh_psd(com, psd, psd_meta) -> dict:
    stamp = str(psd_meta.get("generated_at") or "")[:10]
    stats = {"balances": 0, "rankings": 0, "balances_incomplete": [], "year_fallback": {}}
    for key, pk in PSD_KEY.items():
        c = com.get(key)
        if not c:
            continue
        src = {}
        for iso, rec in psd.items():
            r = (rec or {}).get(pk)
            if r and r.get("quality_flag") == "sourced":
                src[PSD_ISO.get(iso, iso)] = r
        if not src:
            continue
        my, rows, note = _pick_year(src)
        if note:
            stats["year_fallback"][key] = note
        rows = {i: r for i, r in rows.items() if r}
        mylabel = f"{my}/{(my + 1) % 100:02d}"
        for iso, bal in (c.get("balances") or {}).items():
            r = rows.get(iso)
            if not r or any(k2 not in r for _, k2 in FIELDS):
                if r:
                    stats["balances_incomplete"].append(f"{key}:{iso}")
                if "curated" in bal:   # PSD dropped the row or a field: back to the hand-typed balance
                    bal.update(bal.pop("curated"))
                continue
            bal.setdefault("curated", {k: bal[k] for k in ("prod", "cons", "exp", "imp", "net", "net_series", "year", "src", "flag", "note") if k in bal})
            v = {k: round(r[k2]) for k, k2 in FIELDS}
            bal.update(v)
            bal["net"] = bal["net_series"] = [v["exp"] - v["imp"]]
            bal.update(year=mylabel, src="usdaPSD", flag="sourced",
                       note=f"USDA PSD MY{mylabel}, collected {stamp}: prod {v['prod']:,} / cons {v['cons']:,} / exp {v['exp']:,} / imp {v['imp']:,} thousand MT.")
            stats["balances"] += 1
        rk = c.setdefault("rankings", {})
        rk.setdefault("curated", {k: rk[k] for k in ("exporters", "importers", "exportSrc", "importSrc", "note") if k in rk})
        top = lambda fld: [{"iso": i, "name": _name(i) if i != "EU" else "EU-27", "v": round(r[fld]), "kt": round(r[fld])}
                           for i, r in sorted(rows.items(), key=lambda kv: -(kv[1].get(fld) or 0))[:10] if (r.get(fld) or 0) > 0]
        rk["exporters"], rk["importers"] = top("exports"), top("imports")
        rk["exportSrc"] = rk["importSrc"] = "usdaPSD"
        rk["note"] = (f"Export and import totals in 1,000 t from USDA PSD, marketing year {mylabel}, collected {stamp} and refreshed "
                      f"every cron run. The EU-27 is one bloc (extra-EU trade).")
        stats["rankings"] += 1
    return stats


def _input(name, max_age):
    """(data, meta, problem): problem is None, or why the input may not drive this run's refresh."""
    data, meta, problem = load_input(name, max_age)
    if problem is None and not data:
        problem = "empty"
    if problem == "kept_last_good":
        problem = f"kept_last_good ({((meta.get('kept_last_good') or {}).get('reason') or '')[:120]})"
    elif problem == "stale":
        problem = f"stale (generated {str(meta.get('generated_at'))[:10]}, older than {max_age} days)"
    return (data or {}) if isinstance(data, dict) else {}, meta, problem


def main():
    """Refresh each half whose input is healthy; a missing, kept or stale input leaves its half as it was (recorded in
    _meta.live_skipped). live_refreshed_at moves only when every input was fresh. Returns None (safe_run reads a
    truthy int, True included, as failure)."""
    path = DATA_DIR / "commodity_flows.json"
    doc, style = _inplace.load(path)
    com = doc["commodities"]
    tm, tm_meta, tm_problem = _input("trade_matrix.json", TM_MAX_AGE_DAYS)
    psd, psd_meta, psd_problem = _input("usda_psd.json", PSD_MAX_AGE_DAYS)
    if tm_problem and psd_problem:
        raise RuntimeError(f"trade_matrix.json {tm_problem} and usda_psd.json {psd_problem}; atlas left as it is")
    fl = refresh_flows(com, tm, tm_meta) if not tm_problem else {}
    ps = refresh_psd(com, psd, psd_meta) if not psd_problem else {}
    m = doc["_meta"]
    if not tm_problem:
        src = doc.setdefault("_sources", {})
        src["faostatTM"] = {**TM_SOURCE, "year": ", ".join(sorted({str(v.get("year")) for v in tm.values() if isinstance(v, dict)})),
                            "accessed": str(tm_meta.get("generated_at") or "")[:10]}
    skipped = {}
    if tm_problem:
        skipped["corridors"] = f"trade_matrix.json {tm_problem}; corridor values left as in the previous run"
    if psd_problem:
        skipped["balances_rankings"] = f"usda_psd.json {psd_problem}; balances and rankings left as in the previous run"
    if ps.get("year_fallback"):
        skipped["psd_newest_year"] = ps["year_fallback"]
    if ps.get("balances_incomplete"):
        skipped["psd_incomplete_balances"] = ps["balances_incomplete"]
    if skipped:
        m["live_skipped"] = skipped
    else:
        m.pop("live_skipped", None)
    if not (tm_problem or psd_problem):
        m["live_refreshed_at"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
    m["live_parts"] = ("Refreshed every cron run by scripts/build_commodity_flows_live.py: balances and rankings for wheat, rice, "
                       "maize, soybeans, barley and sorghum from USDA PSD (usda_psd.json); corridor values wherever the FAOSTAT "
                       "Detailed Trade Matrix has the corridor (trade_matrix.json, data/tm/). Everything else is the hand cut of "
                       "_meta.generated_at; replaced rows keep it under `curated`.")
    m["live_inputs"] = {"usda_psd.json": psd_meta.get("generated_at"), "trade_matrix.json": tm_meta.get("generated_at")}
    _inplace.save(path, doc, style)
    ps_out = {k: v for k, v in ps.items() if k in ("balances", "rankings")}
    print(f"[OK] commodity_flows: corridors {fl}; USDA PSD {ps_out}" + (f"; skipped {skipped}" if skipped else ""))
    if tm_problem or psd_problem:
        raise RuntimeError(f"{'; '.join(skipped[k] for k in ('corridors', 'balances_rankings') if k in skipped)}; "
                           "keeping the last good commodity_flows.json half")


if __name__ == "__main__":
    main()
