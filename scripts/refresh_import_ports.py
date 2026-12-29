#!/usr/bin/env python3
"""
refresh_import_ports.py — the ports that feed the El Nino-hit import markets.

The Shipping lens measured the export lanes (Panama, the Mississippi, the
Parana) but not the other end: the ports through which southern and eastern
Africa import grain in a drought year. IMF PortWatch publishes daily AIS-based
port calls and estimated import tonnes by vessel type for each port; this reads
dry bulk (the vessel class that carries grain, and also fertiliser, coal and
ore) for the gateway ports of the FEWS NET concern regions.

  Southern Africa  Durban, Maputo, Beira, Nacala, Dar es Salaam, Walvis Bay
  Horn and East    Mombasa, Djibouti, Berbera, Port Sudan

For each port: the last 28 days of dry-bulk imports against the same 28 days a
year earlier and against the mean of that window in every earlier year the feed
holds (from 2019), plus monthly totals for two years. Estimated tonnes are
PortWatch's, from AIS draught changes; they are not customs data and not grain
alone, and the page says so.

Source: IMF PortWatch, anonymous ArcGIS FeatureServer, no key.
"""
from __future__ import annotations

import json
import sys
import time
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _common import http_get, step_budget_s, write_json  # noqa: E402

URL = ("https://services9.arcgis.com/weJ1QsnbMYJlCHdG/ArcGIS/rest/services/"
       "Daily_Ports_Data/FeatureServer/0/query")
UA = {"User-Agent": "Mozilla/5.0 (FoodShield AI; public food-security dashboard)", "Accept": "*/*"}
WINDOW = 28
BUDGET_S = 270          # of the 300 s step cap
QUOTA_WAIT_S = 65       # ArcGIS: "Retry after 60 sec."
QUOTA_TRIES = 4
OUT = Path(__file__).resolve().parent.parent / "data" / "enso_ports.json"
PORTS = [
    # portid, name, iso3, region, what it serves (named inland routes only)
    ("port311", "Durban", "ZAF", "Southern Africa", "South Africa's main grain port; transit to Zimbabwe, Botswana"),
    ("port702", "Maputo", "MOZ", "Southern Africa", "southern Mozambique; corridor to South Africa and Eswatini"),
    ("port137", "Beira", "MOZ", "Southern Africa", "Beira corridor to Zimbabwe, Malawi, Zambia"),
    ("port784", "Nacala", "MOZ", "Southern Africa", "Nacala corridor to Malawi"),
    ("port278", "Dar Es Salaam", "TZA", "Southern Africa", "Tanzania; central and TAZARA corridors to Zambia, Malawi"),
    ("port1381", "Walvis Bay", "NAM", "Southern Africa", "Namibia; Trans-Kalahari corridor to Botswana"),
    ("port757", "Mombasa", "KEN", "East Africa", "Kenya; Northern Corridor to Uganda, South Sudan"),
    ("port294", "Djibouti", "DJI", "East Africa", "Ethiopia's main import port"),
    ("port146", "Berbera", "SOM", "East Africa", "Somaliland; corridor to Ethiopia"),
    ("port977", "Port Sudan", "SDN", "East Africa", "Sudan's main port"),
]


PORTS_DB = ("https://services9.arcgis.com/weJ1QsnbMYJlCHdG/ArcGIS/rest/services/"
            "PortWatch_ports_database/FeatureServer/0/query")


def coords() -> dict[str, tuple[float, float]]:
    """Port positions from PortWatch's own ports database, so the map places each port where IMF does. If that
    query fails, the positions in the previous file are kept (a port does not move)."""
    try:
        ids = ",".join(f"'{p[0]}'" for p in PORTS)
        r = http_get(PORTS_DB, timeout=60, headers=UA, retries=3, params={
            "where": f"portid IN ({ids})", "outFields": "portid,lat,lon",
            "returnGeometry": "false", "f": "json"}).json()
        got = {f["attributes"]["portid"]: (round(f["attributes"]["lat"], 4), round(f["attributes"]["lon"], 4))
               for f in r.get("features", []) if f["attributes"].get("lat") is not None}
        if got:
            return got
    except Exception as e:  # noqa: BLE001 -- positions are reference geography; fall back to the last file
        print(f"  ports database unavailable ({type(e).__name__}); keeping the previous positions")
    try:
        prev = json.loads((Path(__file__).resolve().parent.parent / "data" / "enso_ports.json").read_text())
        return {p["portid"]: (p["lat"], p["lon"]) for p in prev["data"]["ports"] if "lat" in p}
    except Exception:  # noqa: BLE001 -- first run without a previous file: ports simply carry no position
        return {}


def _page(params: dict, started: float) -> dict:
    """One page. ArcGIS reports its per-minute quota as HTTP 200 with {"error": {"code": 429}}, so http_get's own
    retries never see it: wait out the minute and ask again while the step's time allows."""
    for attempt in range(1, QUOTA_TRIES + 1):
        r = http_get(URL, timeout=90, headers=UA, retries=3, params=params).json()
        err = r.get("error")
        if not err:
            return r
        left = step_budget_s(BUDGET_S, started) - (time.time() - started)
        if err.get("code") != 429 or attempt == QUOTA_TRIES or left < QUOTA_WAIT_S + 20:
            raise RuntimeError(f"PortWatch answered {err}")
        print(f"  PortWatch quota reached; waiting {QUOTA_WAIT_S} s (try {attempt} of {QUOTA_TRIES})")
        time.sleep(QUOTA_WAIT_S)


def needed_dates(today: date) -> str:
    """SQL for the days summarise() reads: the last two years for the monthly line, and in each earlier year only the
    weeks around today's date (the feed can lag up to a month). About a third of the rows, so less of the quota."""
    parts = [f"date >= '{(today - timedelta(days=800)).isoformat()}'"]
    for back in range(2, 9):
        end = today - timedelta(days=round(365.25 * back) - 3)
        parts.append(f"(date >= '{(end - timedelta(days=WINDOW + 45)).isoformat()}' AND date <= '{end.isoformat()}')")
    return "(" + " OR ".join(parts) + ")"


def fetch_all(dates: str, started: float) -> dict[str, list[dict]]:
    """{portid: daily rows} for every port from one paged query. One query per port ran into the shared quota."""
    ids, by, offset = ",".join(f"'{p[0]}'" for p in PORTS), defaultdict(list), 0
    while True:
        r = _page({"where": f"portid IN ({ids}) AND {dates}",
                   "outFields": "portid,date,portcalls_dry_bulk,import_dry_bulk",
                   "orderByFields": "portid ASC,date ASC", "resultOffset": offset, "resultRecordCount": 32000,
                   "resultType": "standard",   # up to 32,000 rows a page instead of 1,000: one request, not twelve
                   "returnGeometry": "false", "f": "json"}, started)
        feats = [f["attributes"] for f in r.get("features", [])]
        for a in feats:
            by[a["portid"]].append(a)
        if not r.get("exceededTransferLimit") or not feats:
            return by
        offset += len(feats)


def unchanged(prev: dict | None) -> bool:
    """True when PortWatch has published no day after the ones in the previous, complete file. Any doubt is False."""
    try:
        have = min(p["latest_date"] for p in prev["ports"])
        same = {(p["portid"], p["serves"]) for p in prev["ports"]} == {(p[0], p[4]) for p in PORTS}
        if prev["unavailable"] or not same or any(p["window_days"] != WINDOW or "lat" not in p for p in prev["ports"]):
            return False
        r = http_get(URL, timeout=60, headers=UA, retries=2, params={"where": "1=1", "f": "json", "outStatistics": json.dumps(
            [{"statisticType": "max", "onStatisticField": "date", "outStatisticFieldName": "maxd"}])}).json()
        return str(r["features"][0]["attributes"]["maxd"])[:10] == have
    except Exception as e:  # noqa: BLE001 -- only a shortcut: the full read follows and reports its own failure
        print(f"  newest day not known ({type(e).__name__}); reading the rows")
        return False


def summarise(rows: list[dict]) -> dict:
    by = {r["date"]: r for r in rows if r.get("date")}
    last = max(by)
    end = date.fromisoformat(last)

    def window_sum(e: date) -> tuple[float, int, int]:
        days = [(e - timedelta(days=i)).isoformat() for i in range(WINDOW)]
        got = [by[d] for d in days if d in by]
        return (sum(g.get("import_dry_bulk") or 0 for g in got),
                sum(g.get("portcalls_dry_bulk") or 0 for g in got), len(got))

    now_t, now_calls, now_n = window_sum(end)
    past = {}
    for y in sorted({int(d[:4]) for d in by}):
        if y >= end.year:
            continue
        try:
            e = end.replace(year=y)
        except ValueError:
            e = end.replace(year=y, day=28)
        t, c, n = window_sum(e)
        if n >= WINDOW - 3:
            past[y] = {"t": t, "calls": c}
    ya = past.get(end.year - 1)
    earlier = [v["t"] for v in past.values()]
    mean_prior = sum(earlier) / len(earlier) if earlier else None
    monthly = defaultdict(float)
    cutoff = (end - timedelta(days=730)).isoformat()
    for d, r in by.items():
        if d >= cutoff:
            monthly[d[:7]] += r.get("import_dry_bulk") or 0
    return {
        "latest_date": last,
        "window_days": WINDOW, "days_observed": now_n,
        "dry_bulk_import_t": round(now_t), "dry_bulk_calls": now_calls,
        "year_ago_t": round(ya["t"]) if ya else None,
        "yoy_pct": round((now_t / ya["t"] - 1) * 100, 1) if ya and ya["t"] else None,
        "mean_prior_t": round(mean_prior) if mean_prior is not None else None,
        "prior_years": f"{min(past)}–{max(past)}" if past else None,
        "vs_mean_pct": round((now_t / mean_prior - 1) * 100, 1) if mean_prior else None,
        # The last month is partial; the page leaves it out of the chart.
        "monthly_t": [{"month": m, "t": round(v)} for m, v in sorted(monthly.items())],
    }


def main() -> int:
    try:
        prev = json.loads(OUT.read_text())["data"]
    except (OSError, ValueError, KeyError):
        prev = None
    if unchanged(prev):
        print("  nothing newer at PortWatch; the stored rows stand")
        return save(prev["ports"], [])
    ports, unavailable = [], []
    rows = fetch_all(needed_dates(date.today()), time.time())   # a half-read set raises: safe_run keeps the last file and stamps the reason
    at = coords()
    for pid, name, iso, region, serves in PORTS:
        try:
            if not rows.get(pid):
                raise RuntimeError("PortWatch returned no rows")
            s = summarise(rows[pid])
            pos = {"lat": at[pid][0], "lon": at[pid][1]} if pid in at else {}
            ports.append({"portid": pid, "name": name, "iso3": iso, "region": region, "serves": serves, **pos, **s})
            print(f"  ok   {name}: {s['dry_bulk_import_t']:,} t in {WINDOW}d to {s['latest_date']}, "
                  f"y/y {s['yoy_pct']}%, vs {s['prior_years']} mean {s['vs_mean_pct']}%")
        except Exception as e:  # noqa: BLE001 -- one port down must not blank the rest
            unavailable.append({"port": name, "reason": f"{type(e).__name__}: {e}"})
            print(f"  FAIL {name}: {e}")
    if not ports:
        raise RuntimeError("no port reachable -- keeping the previous file")
    return save(ports, unavailable)


def save(ports: list[dict], unavailable: list[dict]) -> int:
    write_json("enso_ports.json", {"ports": ports, "unavailable": unavailable, "window_days": WINDOW,
                                   "url": "https://portwatch.imf.org/"},
               source="IMF PortWatch, Daily Ports Data (AIS-based port calls and estimated import tonnes)",
               notes="Dry-bulk imports at the gateway ports of the FEWS NET El Niño concern regions. Estimated from "
                     "AIS draught by PortWatch; dry bulk includes grain, fertiliser, coal and ore.",
               status="ok" if not unavailable else "partial")
    return 0


if __name__ == "__main__":
    sys.exit(main())
