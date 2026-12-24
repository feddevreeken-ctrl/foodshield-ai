#!/usr/bin/env python3
"""refresh_sat_vegetation.py -- NOAA STAR Vegetation Health (VCI, TCI, VHI) over cropland, by country and province.

Source: NOAA NESDIS STAR Global Vegetation Health Products, 4 km blended record (AVHRR 1981-2012, VIIRS since 2013),
weekly. NOAA publishes its own area averages per country and per province (admin-1) over cropland only (its crop
mask: cropland share > 0.3), as text, on the "VH Time Series by administrative regions" pages:
    https://www.star.nesdis.noaa.gov/smcd/emb/vci/VH/get_TS_admin.php?provinceID=<id or 0>&country=<ISO3>
        &adminVHversion=GC_current&yearlyTag=Weekly&type=Mean&TagCropland=crop&year1=<y>&year2=<y>
    rows "year, week, SMN, SMT, VCI, TCI, VHI" (-1 = no data yet). Province ids come from
    https://www.star.nesdis.noaa.gov/smcd/emb/vci/VH/getProvinceNames.php?country_code=<ISO3>
Nothing here is recomputed from pixels: VCI, TCI and VHI are NOAA's numbers as published.

Per series (countries: scripts/_sat_regions.countries(); rows: one province per early-warning or field-outlook row):
  * latest week with data: NOAA year and week number. NOAA's weeks are 7-day composites counted from 1 January;
    week_start / week_end are this site's reading of that number (days 7w-6 .. 7w of the year), not a NOAA field.
  * vci, tci, vhi (0-100; NOAA: below 40 is vegetation stress).
  * *_pct: percentile of this week's value among the same week of every earlier year NOAA has (1982 onward; the
    record splices AVHRR and VIIRS in 2013). Mid-rank: 50 is a typical year, 10 drier/hotter than 9 years in 10.
  * vci_weeks_below_p20: consecutive weeks, ending with the latest, with VCI under its own same-week 20th
    percentile (the early-warning persistence rule reads it).
  * trend_8w: VHI now minus VHI eight weeks earlier, and the least-squares slope of the last eight weeks (VHI points
    per week). direction: FoodShield rule, "falling" below -0.5 a week, "rising" above +0.5, else "steady".
  * drought_class from VHI, NOAA's classes: under 40 moderate, under 30 severe, under 20 extreme, else none.

Cache: data/ref/sat_vhp_history.json.gz holds every series' full record; a run asks NOAA only for this year and last
year (about 5 KB a series) and fetches a full record only for a series it has not seen.

Output: data/sat_vegetation.json, {"regions": {row id: record}, "countries": {ISO3: record}, "admin1": {key: record}}.
"""
from __future__ import annotations

import gzip
import json
import os
import re
import sys
import time
import unicodedata
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _common import DATA_DIR, http_get, keep_last_good, write_json  # noqa: E402
import _sat_regions as R  # noqa: E402
import _sat_interpret as I  # noqa: E402

OUT = "sat_vegetation.json"
BASE = "https://www.star.nesdis.noaa.gov/smcd/emb/vci/VH/"
TS_URL = (BASE + "get_TS_admin.php?provinceID={pid}&country={iso}&adminVHversion=GC_current&yearlyTag=Weekly"
          "&type=Mean&TagCropland={mask}&year1={y1}&year2={y2}")
NAMES_URL = BASE + "getProvinceNames.php?country_code={iso}"
PAGE = BASE + "vh_adminMean.php?type=Province_Weekly_MeanPlot"
# 2026-12-15: scripts/_crop_regions.py added ~180 rows. A province series not yet cached costs a full 1982-now download,
# so at most this many new province series start per run; the rest of those rows read their country's cropland series
# until a later run fetches their own (the record says so). Country series are never deferred.
# 2026-12-16: 25 -> 60 (113 of 262 crop regions still read their country series, 103 province series queued; at 25 a
# run that took four runs). New series are submitted after the cached ones, so the fetch deadline only ever defers
# new series, never this week's update of a series already cached.
MAX_NEW_PROVINCE_SERIES = 60
RECHECK_HOURS = 20   # NOAA posts one new week a week: a series read less than this ago is not asked for again
FETCH_BUDGET_S = 400   # from the start of main(); run_all.STEP_TIMEOUTS["Satellite vegetation"] is 600 s, so a request
                       # started just before the deadline (new full records: one attempt, 90 s) still ends in time
CACHE = DATA_DIR / "ref" / "sat_vhp_history.json.gz"
MAX_AGE_DAYS = 28        # newest week across all series older than this: NOAA's feed is frozen, keep the last good file
ROW = re.compile(r"^\s*(\d{4}),\s*(\d+),\s*(-?[\d.]+),\s*(-?[\d.]+),\s*(-?[\d.]+),\s*(-?[\d.]+),\s*(-?[\d.]+),?\s*$")


def week_dates(y: int, w: int) -> tuple[date, date]:
    a = date(y, 1, 1) + timedelta(days=7 * (w - 1))
    return a, a + timedelta(days=6)


def parse(text: str) -> list[list]:
    """[[year, week, vci, tci, vhi]] with None for NOAA's -1."""
    out = []
    for line in text.splitlines():
        m = ROW.match(line.replace("<tt><pre>", "").replace("</pre></tt>", ""))
        if m:
            y, w = int(m.group(1)), int(m.group(2))
            v = [float(m.group(i)) for i in (5, 6, 7)]
            out.append([y, w] + [None if x < 0 else x for x in v])
    return out


def fold(s: str) -> str:
    return unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower().strip()


def province_ids(iso: str) -> dict:
    """{folded name: (id, NOAA name)} and {'#id': ...} for one country."""
    r = http_get(NAMES_URL.format(iso=iso), timeout=60, headers={"Accept": "*/*"})
    text = r.content.decode("latin-1")
    out = {}
    for pid, name in re.findall(r'"(\d+): ([^"]*)"', text):
        out[fold(name)] = (int(pid), name)
        out[f"#{pid}"] = (int(pid), name)
    if not out:
        raise RuntimeError(f"NOAA lists no provinces for {iso}")
    return out


def fetch_series(iso: str, pid: int, cached: dict | None, this_year: int) -> tuple[list, str]:
    """(rows, mask). mask 'crop' (NOAA's cropland average) unless NOAA's cropland series for this unit is empty
    over the whole record (no cropland pixel in its mask), then 'land' (all land in the unit), stated per record."""
    cached = cached or {}
    for mask in ([cached["mask"]] if cached.get("mask") else ["crop", "land"]):
        old = cached.get("rows") if cached.get("mask") == mask else None
        full = not old or min(r[0] for r in old) > 1990
        y1 = 1982 if full else this_year - 1
        r = http_get(TS_URL.format(pid=pid, iso=iso, y1=y1, y2=this_year, mask=mask), timeout=90,
                     headers={"Accept": "*/*"}, retries=1 if full else 3)   # a new full record retries next run
        new = parse(r.text)
        if not new:
            raise RuntimeError(f"no rows for {iso} province {pid}")
        if "Mean data for" not in r.text:   # NOAA's heading says "cropland area only" for both masks; not a check
            raise RuntimeError(f"{iso} province {pid}: not a NOAA VH mean series")
        rows = {} if full else {(a[0], a[1]): a for a in old if a[0] < y1}
        rows.update({(a[0], a[1]): a for a in new})
        out = [rows[k] for k in sorted(rows)]
        if any(a[4] is not None for a in out) or mask == "land":
            return out, mask
    return out, mask


def pct_rank(v: float, hist: list[float]) -> float | None:
    if v is None or len(hist) < 10:
        return None
    below = sum(h < v for h in hist) + 0.5 * sum(h == v for h in hist)
    return round(100 * below / len(hist), 1)


def summarise(series: list, iso: str, pid: int, label: str, mask: str = "crop") -> dict | None:
    have = [r for r in series if r[4] is not None]
    if not have:
        return None
    y, w, vci, tci, vhi = have[-1]
    by_week = {}
    for r in have:
        by_week.setdefault(r[1], []).append(r)

    def hist(i, week, year):
        return [r[i] for r in by_week.get(week, []) if r[0] < year and r[i] is not None]

    # persistence: consecutive weeks to the latest with VCI under its same-week 20th percentile
    weeks_low = 0
    for r in reversed(have):
        h = hist(2, r[1], r[0])
        if len(h) < 10 or r[2] is None:
            break
        p20 = sorted(h)[max(0, int(round(0.2 * (len(h) - 1))))]
        if r[2] < p20:
            weeks_low += 1
        else:
            break
    last8 = have[-8:]
    slope = None
    if len(last8) == 8:
        xs = list(range(8))
        mx, my = 3.5, sum(r[4] for r in last8) / 8
        slope = round(sum((x - mx) * (r[4] - my) for x, r in zip(xs, last8)) / sum((x - mx) ** 2 for x in xs), 2)
    ago = [r for r in have if (r[0], r[1]) == ((y, w - 8) if w > 8 else (y - 1, w + 44))]
    ago4 = [r for r in have if (r[0], r[1]) == ((y, w - 4) if w > 4 else (y - 1, w + 48))]
    a, b = week_dates(y, w)
    cls = "extreme" if vhi < 20 else "severe" if vhi < 30 else "moderate" if vhi < 40 else "none"
    hv = hist(4, w, y)
    hv_norm = [r[4] for r in by_week.get(w, []) if 1991 <= r[0] <= 2020 and r[4] is not None]
    ch4 = round(vhi - ago4[0][4], 2) if ago4 else None
    vc = I.vhi_class(vhi)
    return {
        "level": "admin1" if pid else "country", "name": label, "iso": iso, "noaa_province_id": pid,
        "year": y, "week": w, "week_start": a.isoformat(), "week_end": b.isoformat(), "as_of": b.isoformat(),
        "vci": vci, "tci": tci, "vhi": vhi,
        "vci_pct": pct_rank(vci, hist(2, w, y)), "tci_pct": pct_rank(tci, hist(3, w, y)), "vhi_pct": pct_rank(vhi, hv),
        "n_years": len(hv), "years": f"{min(r[0] for r in have)}-{y - 1}",
        "vci_weeks_below_p20": weeks_low,
        "trend_8w": {"vhi_change": round(vhi - ago[0][4], 2) if ago else None, "slope_per_week": slope,
                     "direction": None if slope is None else "falling" if slope < -0.5 else "rising" if slope > 0.5
                     else "steady"},
        "drought_class": cls,
        "drought_class_basis": "legacy field (VHI < 40 / 30 / 20); the published classes are class / class_label",
        "class": vc["class"], "class_label": vc["class_label"], "colour": vc["colour"],
        "vhi_pct_1991_2020": pct_rank(vhi, hv_norm), "change_4w": ch4, "trend": I.vhi_trend(ch4),
        "data_date": b.isoformat(),
        "source_url": TS_URL.format(pid=pid, iso=iso, y1=1982, y2=y, mask=mask),
        "mask": "cropland" if mask == "crop" else "all land (NOAA has no cropland pixels in this unit)",
        "label": "observed (satellite)",
    }


GEO = DATA_DIR / "geo" / "ne_50m_admin_0_countries.geojson"
COPY_WARN_SHARE, COPY_FAIL_SHARE = 0.10, 0.50   # share of series dropped as copies: WARN above 10%, fail above 50%


def _ring_km2(ring) -> float:
    """Area of one lon/lat ring on a sphere (km2), the usual spherical-excess approximation; no projection library."""
    import math
    r, a = 6371.0088, 0.0
    for (x1, y1), (x2, y2) in zip(ring, ring[1:]):
        a += math.radians(x2 - x1) * (2 + math.sin(math.radians(y1)) + math.sin(math.radians(y2)))
    return abs(a) * r * r / 2


def land_area_km2() -> dict:
    """{ISO3: land area km2} from Natural Earth 1:50m admin-0 outlines in the repo (data/geo); {} when unreadable."""
    try:
        g = json.loads(GEO.read_text())
    except (OSError, ValueError):
        return {}
    out = {}
    for f in g.get("features") or []:
        p, geo = f.get("properties") or {}, f.get("geometry") or {}
        iso = next((p.get(k) for k in ("ISO_A3_EH", "ISO_A3", "ADM0_A3") if len(str(p.get(k) or "")) == 3 and p.get(k) != "-99"), None)
        polys = geo.get("coordinates") or []
        polys = [polys] if geo.get("type") == "Polygon" else polys
        if iso:
            out[iso] = out.get(iso, 0) + sum(_ring_km2(pl[0]) - sum(_ring_km2(h) for h in pl[1:]) for pl in polys if pl)
    return out


def copied_series(series: dict, areas: dict | None = None) -> dict:
    """{dropped series key: the key it copies} (2026-12-21). For a unit NOAA does not serve, its pages answer with
    another country's series under the same province number (CPV:10 = LCA:10 = MUS:10; 15 small countries share one
    ":0" series). In each group of byte-identical series from 2+ countries, one member is kept as the original: the one
    whose country has the largest land area (Natural Earth admin-0 in data/geo). Rule: NOAA's 4 km product with its
    cropland mask (cropland share > 0.3) resolves a large country; the small island states in these groups have few or
    no such pixels, so the shared series is the large country's. With no area for any member, none is kept.
    Groups whose rows hold no VHI at all are skipped (no reading either way)."""
    areas = land_area_km2() if areas is None else areas
    groups = {}
    for k, v in (series or {}).items():
        rows = (v or {}).get("rows") if isinstance(v, dict) else None
        if rows and any(r[4] is not None for r in rows if len(r) > 4):
            groups.setdefault(json.dumps(rows, separators=(",", ":")), []).append(k)
    out = {}
    for ks in groups.values():
        if len({k.split(":")[0] for k in ks}) < 2:
            continue
        ks = sorted(ks)
        best = max(ks, key=lambda k: areas.get(k.split(":")[0], 0))
        keep = best if areas.get(best.split(":")[0], 0) > 0 else None
        for k in ks:
            if k != keep and k.split(":")[0] != (keep or "").split(":")[0]:
                out[k] = keep or next(x for x in ks if x != k)
    return out


def copied_reason(key: str, copy_of: str) -> str:
    return f"copy of {copy_of} series; NOAA serves no separate series here"


def copies_for(veg: dict | None, cache_series: dict | None) -> dict:
    """The copied-series map to use: the one sat_vegetation.json ships (computed once, at refresh), else the same check
    over the whole history cache (files written before 2026-12-21)."""
    shipped = (veg or {}).get("copied_series")
    if isinstance(shipped, dict) and all(isinstance(v, str) for v in shipped.values()):
        return shipped
    return copied_series(cache_series or {})


def load_cache() -> dict:
    try:
        with gzip.open(CACHE, "rt", encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return {"series": {}}


def save_cache(c: dict) -> None:
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    tmp = CACHE.with_suffix(".tmp")
    with open(tmp, "wb") as raw, gzip.GzipFile(fileobj=raw, mode="wb", mtime=0) as gz:   # mtime 0: unchanged data, unchanged bytes
        gz.write(json.dumps(c, separators=(",", ":"), sort_keys=True).encode())
    os.replace(tmp, CACHE)


def main() -> None:
    t0 = time.monotonic()   # the fetch deadline counts from here, province lists included
    today = date.today()
    rows = R.rows()
    cache = load_cache()
    notes, warn = [], []

    # resolve each row's province once per country
    want = {}   # key "ISO:pid" -> (iso, pid, label)
    row_key = {}
    for iso in R.countries():
        want[f"{iso}:0"] = (iso, 0, iso)
    names = {}
    for iso in sorted({r["iso"] for r in rows}):
        try:
            names[iso] = province_ids(iso)
        except Exception as e:  # noqa: BLE001
            warn.append(f"{iso}: province list failed ({type(e).__name__}: {e}); its rows use the country series")
    for r in rows:
        nm = R.VHP_ADMIN1.get(r["id"])
        hit = (names.get(r["iso"]) or {}).get(nm if (nm or "").startswith("#") else fold(nm or ""))
        if hit and r["id"] in R.VHP_LABEL:
            hit = (hit[0], R.VHP_LABEL[r["id"]])
        if hit:
            k = f"{r['iso']}:{hit[0]}"
            want[k] = (r["iso"], hit[0], hit[1])
            row_key[r["id"]] = k
        else:
            row_key[r["id"]] = f"{r['iso']}:0"
            if nm:
                warn.append(f"{r['id']}: NOAA lists no province '{nm}' for {r['iso']}; country series used")

    # never-tried series first, then those whose last failed attempt is oldest, so a series NOAA keeps refusing
    # cannot hold a slot every run
    tried = cache.setdefault("failed_new", {})
    new_prov = sorted((k for k in want if not k.endswith(":0") and k not in cache["series"]), key=lambda k: tried.get(k, ""))
    deferred = set(new_prov[MAX_NEW_PROVINCE_SERIES:])
    for k in deferred:
        del want[k]
    if deferred:
        notes.append(f"{len(deferred)} new province series queued for later runs (at most {MAX_NEW_PROVINCE_SERIES} "
                     "new per run); their rows read the country cropland series meanwhile")

    # total deadline for the fetch phase: a queued job past it fails fast instead of starting another request
    deadline = t0 + FETCH_BUDGET_S

    def job(k):
        if time.monotonic() > deadline:
            raise TimeoutError(f"fetch budget of {FETCH_BUDGET_S}s spent before this series started")
        iso, pid, _ = want[k]
        return k, fetch_series(iso, pid, cache["series"].get(k), today.year)

    def last(k, *fields):
        return max((str((cache["series"].get(k) or {}).get(f) or "") for f in fields), default="")

    # 2026-12-24: only series not checked today, longest waiting first. All of them every run, in a fixed order, meant
    # that on a slow day the same regions missed out each time.
    now = datetime.now(timezone.utc)
    cutoff = (now - timedelta(hours=RECHECK_HOURS)).isoformat()
    due = sorted((k for k in want if k not in cache["series"] or last(k, "checked") < cutoff),
                 key=lambda k: (k not in cache["series"], last(k, "checked", "failed_at")))
    print(f"[INFO] sat_vegetation: {len(due)} of {len(want)} series due")

    got, failed, budget_out = {}, [], set()

    def keep_progress():
        """Merge what was fetched into the cache and write it: a later keep_last_good or step alarm must not throw
        away series already downloaded (new ones are full 1982-now records)."""
        for k, s in got.items():
            cache["series"][k] = {"rows": s[0], "mask": s[1], "name": want[k][2], "checked": now.isoformat()}
            tried.pop(k, None)
        save_cache(cache)
    # not a with-block: its exit runs shutdown(wait=True), so a safe_run SIGALRM (BaseException) raised here would
    # still wait for every queued job. On any BaseException cancel what has not started and re-raise.
    ex = ThreadPoolExecutor(4)
    try:
        # cached series first (a few KB each), then the full-record downloads of new ones
        futs = {k: ex.submit(job, k) for k in due}
        for k, f in futs.items():
            try:
                got[k] = f.result()[1]   # (rows, mask)
            except Exception as e:  # noqa: BLE001
                if isinstance(e, TimeoutError) and "fetch budget" in str(e):
                    budget_out.add(k)   # never started: deferred to the next run, not a NOAA failure
                failed.append(f"{k}: {type(e).__name__}: {str(e)[:120]}")
    except BaseException:
        ex.shutdown(wait=False, cancel_futures=True)
        for k, f in futs.items() if "futs" in locals() else ():
            if f.done() and not f.cancelled() and f.exception() is None:
                got[k] = f.result()[1]
        keep_progress()
        raise
    ex.shutdown(wait=True)
    for f in failed:
        k = f.split(": ")[0]
        if k not in budget_out:
            if k in cache["series"]:
                cache["series"][k]["failed_at"] = now.isoformat()
            else:
                tried[k] = today.isoformat()
    keep_progress()
    attempted = len(due) - len(budget_out)
    # an outage, not a handful: most runs only retry the few series that keep failing, and the rest are fresh in the cache
    if attempted >= 20 and len(got) < 0.5 * attempted:
        keep_last_good(OUT, f"NOAA STAR VH: only {len(got)} of {attempted} series fetched ({failed[:3]})")
    if budget_out:
        notes.append(f"{len(budget_out)} series not started this run (fetch budget of {FETCH_BUDGET_S} s spent); "
                     "cached values kept, retried next run")

    recs = {}
    for k in want:
        e = cache["series"].get(k) or {}
        if not e.get("rows"):
            continue
        rec = summarise(e["rows"], want[k][0], want[k][1], want[k][2], e.get("mask") or "crop")
        if rec:
            rec["fetched_this_run"] = k in got
            recs[k] = rec
    newest = max((date.fromisoformat(r["week_end"]) for r in recs.values()), default=None)
    if newest is None or (today - newest).days > MAX_AGE_DAYS:
        keep_last_good(OUT, f"NOAA STAR VH newest week ends {newest}; feed looks frozen")

    # 2026-12-21: a series identical to another country's is a copy NOAA served for a unit it does not hold: no reading.
    # Computed once over the whole cache and shipped as copied_series; build_crop_signals and build_early_warning read it.
    copies = copied_series(cache["series"])
    n_series = sum(1 for v in cache["series"].values() if (v or {}).get("rows"))
    share = len(copies) / n_series if n_series else 0
    if share > COPY_FAIL_SHARE:
        keep_last_good(OUT, f"NOAA STAR VH: {len(copies)} of {n_series} series are copies of another country's series")
    if share > COPY_WARN_SHARE:
        print(f"[WARN] sat_vegetation: {len(copies)} of {n_series} series ({share:.0%}) dropped as copies")
    for k in copies:
        recs.pop(k, None)
    if copies:
        notes.append(f"{len(copies)} series dropped as copies of another country's series (NOAA does not serve those "
                     f"units; the largest country in each identical group is kept): {', '.join(sorted(copies)[:12])}")
    countries = {k.split(":")[0]: v for k, v in recs.items() if k.endswith(":0")}
    admin1 = {k: v for k, v in recs.items() if not k.endswith(":0")}
    regions, regions_no_data = {}, {}
    for r in rows:
        k = row_key[r["id"]]
        if k in copies:
            ck = f"{r['iso']}:0"
            if ck in copies or ck not in recs:
                regions_no_data[r["id"]] = copied_reason(ck if ck in copies else k, copies.get(ck) or copies[k])
                continue
            regions[r["id"]] = dict(recs[ck], id=r["id"], iso=r["iso"], crop=r["crop"], area=r["area"], lat=r["lat"],
                                    lon=r["lon"], series_key=ck,
                                    match="country cropland series (NOAA's province series is a copy of another country's)")
            rr = regions[r["id"]]
            rr["stage"] = I.stage_for(r["iso"], r["crop"], r["lat"], today, r["lon"], r["id"])
            rr["meaning"] = I.meaning_vhi(r["area"], r["crop"], rr["stage"], rr, rr.get("vhi_pct_1991_2020"), rr["trend"])
            continue
        queued = k not in recs and not k.endswith(":0")
        fetch_failed = queued and k in tried
        if queued:   # province series queued or not fetched yet: the country cropland series stands in, and says so
            k = f"{r['iso']}:0"
        if k not in recs:
            continue
        regions[r["id"]] = dict(recs[k], id=r["id"], iso=r["iso"], crop=r["crop"], area=r["area"], lat=r["lat"],
                                lon=r["lon"], series_key=k,
                                match=("NOAA province holding the row's point" if not k.endswith(":0")
                                       else "country cropland series (province series fetch failed; retried later)" if fetch_failed
                                       else "country cropland series (province series not fetched yet)" if queued
                                       else "country cropland series (no NOAA province matched)"))
        rr = regions[r["id"]]
        rr["stage"] = I.stage_for(r["iso"], r["crop"], r["lat"], today, r["lon"], r["id"])
        rr["meaning"] = I.meaning_vhi(r["area"], r["crop"], rr["stage"],
                                      rr, rr.get("vhi_pct_1991_2020"), rr["trend"])
    try:
        inf = json.loads((DATA_DIR / "inform_risk.json").read_text())
        inf = inf.get("data", inf)
    except (OSError, ValueError):
        inf = {}
    for iso, rec in countries.items():
        rec["country_name"] = ((inf.get(iso) or {}).get("country") if isinstance(inf, dict) else None) or iso
    for rec in list(countries.values()) + list(admin1.values()):
        rec["meaning"] = I.meaning_vhi(rec.get("country_name") or rec["name"], None, None, rec, rec.get("vhi_pct_1991_2020"), rec["trend"])
    if failed:
        notes.append(f"{len(failed)} series not refreshed this run (cached values kept where present): "
                     + "; ".join(failed[:6]))
    write_json(OUT, {
        "regions": regions, "countries": countries, "admin1": admin1,
        "regions_no_data": regions_no_data,
        "copied_series": copies,
        "schema": {
            "regions": "row id (scripts/_sat_regions.rows(): early-warning ids plus field-outlook points) -> record",
            "countries": "ISO3 -> NOAA cropland-averaged country record", "admin1": "'ISO3:NOAA province id' -> record",
            "record": "year, week (NOAA), week_start/week_end/as_of (site's reading of the week number), vci, tci, "
                      "vhi (0-100), vci_pct/tci_pct/vhi_pct (same-week percentile vs earlier years), n_years, "
                      "vci_weeks_below_p20, trend_8w {vhi_change, slope_per_week, direction}, drought_class, "
                      "source_url, label",
        },
        "drought_classes": {"moderate": "VHI < 40", "severe": "VHI < 30", "extreme": "VHI < 20",
                            "basis": "legacy drought_class field only; the published rule is in classes"},
        "classes": I.RULES["vhi"],
        "data_date": newest.isoformat(),
        "label": "observed (satellite)",
        "as_of": newest.isoformat(),
        "warnings": warn,
        "notes": notes + [
            "NOAA STAR's own cropland averages (cropland share above 0.3) per country and per province; the site does "
            "not recompute them.",
            "VCI is vegetation greenness against its own 1982-onward range for the week, TCI the same for brightness "
            "temperature (low = hot), VHI their average. Under 40 means stress.",
            "Percentiles compare this week with the same week of every earlier year; the record joins AVHRR "
            "(to 2012) and VIIRS (from 2013).",
            "Outside the growing season the indices still move (snow, dormancy, harvested fields); read them with "
            "the crop calendar.",
            "Where NOAA's cropland mask holds no pixel of a unit, the unit's all-land average is shown and marked.",
            "Week dates are the site's reading of NOAA's week number (7-day weeks counted from 1 January).",
        ],
    }, source=f"NOAA NESDIS STAR Global Vegetation Health, 4 km blended, cropland averages by admin region ({PAGE})",
        notes="Observed satellite vegetation indices, weekly; NOAA's published area averages", status="ok")
    print(f"[sat_vegetation] {len(countries)} countries, {len(admin1)} provinces, {len(regions)} rows, newest week "
          f"ends {newest}; {len(failed)} series failed")
    for w in warn:
        print("[WARN]", w)


if __name__ == "__main__":
    main()
