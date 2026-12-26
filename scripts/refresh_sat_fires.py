#!/usr/bin/env python3
"""refresh_sat_fires.py -- NASA FIRMS VIIRS active-fire detections in boxes around the crop regions, last 7 days.

Source: NASA FIRMS (LANCE) near-real-time VIIRS 375 m active fires, the keyless global 7-day CSVs:
    https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-20-viirs-c2/csv/J1_VIIRS_C2_Global_7d.csv   (headline)
    https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-21-viirs-c2/csv/J2_VIIRS_C2_Global_7d.csv   (fallback)
(about 28 MB each, about 350,000 rows). 2026-12-14: only the headline file is read; NOAA-21, then Suomi-NPP (empty
since late 2026), are read only when the file before failed, so a run downloads one 28 MB file, not three. data/nasa_firms.json is the retired MAP_KEY feed and is left alone.

Counted: detections with confidence nominal or high (low dropped) whose position lies in a box of +/-1 degree of
latitude and longitude around the region's point (about 220 x 220 km at the equator, less east-west toward the
poles). APPROXIMATE: a box, not a cropland mask, so it also counts forest, savanna, gas flares and towns inside it.
Detections from the two satellites overlap (same fires seen twice); they are never added together. Headline count =
NOAA-20, else NOAA-21 (else Suomi-NPP) when the files before fail (the record says which).

Baseline: the feed keeps its own daily counts per region and satellite in data/ref/sat_fires_daily.json.gz (each day
the largest count any run saw; a rolling file loses its oldest hours). "prev_7d" (the seven days before) appears once
those days are stored. "last_year_7d" (the same days 52 weeks earlier) comes from FIRMS's keyless yearly country files
for NOAA-20 VIIRS (https://firms.modaps.eosdis.nasa.gov/data/country/viirs-jpss1/<year>/viirs-jpss1_<year>_<Country>.csv,
sorted by date): a run finds the dates it needs with small byte-range probes and reads only those days, about five
weeks at a time, then stores them in the same daily cache. Counted only for the row's own country file, so a box that
crosses a border (any part on another country's land, tested against data/geo/ne_50m_admin_0_countries.geojson) gets
no last-year figure: class "no_baseline" with the reason "box crosses a border". No stored 7-day count: class
"no_reading". Read only while the
headline satellite is NOAA-20 (the yearly files are NOAA-20).

Output: data/sat_fires.json {"regions": {row id: record}, "countries": {ISO3: record}}.
"""
from __future__ import annotations

import csv
import gzip
import io
import json
import os
import sys
import time
from email.utils import parsedate_to_datetime
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _common import DATA_DIR, http_get, keep_last_good, write_json  # noqa: E402
import _sat_regions as R  # noqa: E402
import _sat_interpret as I  # noqa: E402
import _hazard_ladder as HL  # noqa: E402

OUT = "sat_fires.json"
BASE = "https://firms.modaps.eosdis.nasa.gov/data/active_fire/"
FILES = {"N20": BASE + "noaa-20-viirs-c2/csv/J1_VIIRS_C2_Global_7d.csv",
         "N21": BASE + "noaa-21-viirs-c2/csv/J2_VIIRS_C2_Global_7d.csv",
         "NPP": BASE + "suomi-npp-viirs-c2/csv/SUOMI_VIIRS_C2_Global_7d.csv"}
SAT_NAME = {"N20": "NOAA-20 VIIRS", "N21": "NOAA-21 VIIRS", "NPP": "Suomi NPP VIIRS"}
HALF = 1.0
KEEP_DAYS = 400
CACHE = DATA_DIR / "ref" / "sat_fires_daily.json.gz"
OK_CONF = {"n", "h", "nominal", "high"}


def boxes(rows):
    """[(row, s, n, w, e)] and a 1-degree grid index {(lat floor, lon floor): [row index]}."""
    out, grid = [], {}
    for i, r in enumerate(rows):
        s, n, w, e = r["lat"] - HALF, r["lat"] + HALF, r["lon"] - HALF, r["lon"] + HALF
        out.append((r, s, n, w, e))
        for a in range(int(s // 1), int(n // 1) + 1):
            for b in range(int(w // 1), int(e // 1) + 1):
                grid.setdefault((a, b), []).append(i)
    return out, grid


def count(text: str, bx, grid, own=None):
    """Per row index: {date: n}, high-confidence total; per ISO3 the unique detections in any of its boxes; dates.
    own: {row index: own_cells()} for boxes that cross a border; their detections on the row's own land are
    counted a second time into own_per, the only number last year's country file can be compared with."""
    per = [dict() for _ in bx]
    own_per = {i: {} for i in own or {}}
    high = [0] * len(bx)
    per_iso, dates, n_rows = {}, set(), 0
    rd = csv.DictReader(io.StringIO(text))
    need = {"latitude", "longitude", "acq_date", "confidence"}
    if not need <= set(rd.fieldnames or []):
        raise RuntimeError(f"FIRMS CSV columns changed: {rd.fieldnames}")
    for row in rd:
        n_rows += 1
        d = row["acq_date"]
        dates.add(d)
        conf = (row["confidence"] or "").strip().lower()
        if conf not in OK_CONF:
            continue
        la, lo = float(row["latitude"]), float(row["longitude"])
        hit_iso = set()
        for i in grid.get((int(la // 1), int(lo // 1)), ()):
            r, s, n, w, e = bx[i]
            if s <= la <= n and w <= lo <= e:
                per[i][d] = per[i].get(d, 0) + 1
                if conf in ("h", "high"):
                    high[i] += 1
                hit_iso.add(r["iso"])
                if i in own_per and (int(la // 0.1), int(lo // 0.1)) in own[i]:
                    own_per[i][d] = own_per[i].get(d, 0) + 1
        for iso in hit_iso:
            per_iso.setdefault(iso, {})
            per_iso[iso][d] = per_iso[iso].get(d, 0) + 1
    return per, high, per_iso, sorted(dates), n_rows, own_per


def load_cache() -> tuple[dict, str | None]:
    """-> (cache, note). A missing cache starts empty. An unreadable one is renamed to <name>.corrupt (kept for
    inspection, never silently overwritten) and the run starts a fresh history; note says so for the output."""
    if not CACHE.exists():
        return {}, None
    try:
        with gzip.open(CACHE, "rt", encoding="utf-8") as fh:
            c = json.load(fh)
        if not isinstance(c, dict):
            raise ValueError(f"cache is a {type(c).__name__}, not a dict")
        return c, None
    except (OSError, ValueError, EOFError) as e:
        bad = CACHE.with_name(CACHE.name + ".corrupt")
        os.replace(CACHE, bad)
        note = f"stored daily history unreadable ({type(e).__name__}: {str(e)[:120]}); moved to {bad.name}, history restarts"
        print(f"[WARN] sat_fires: {note}")
        return {}, note


def drop_moved(cache: dict, rows: list) -> list[str]:
    """Counts are stored by region id. When a region's point moves, the old counts are of another place: drop them, here and in
    FIRE_USUAL. cache["boxes"] keeps the point each history belongs to. 2026-12-26: 100 boxes held the higher counts of their old place."""
    at = {r["id"]: [r["lat"], r["lon"]] for r in rows}
    old = cache.get("boxes") or {}
    moved = [i for i, p in at.items() if i in old and old[i] != p]
    keys = {k for i in moved for k in (i, "own:" + i)} | {"iso:" + r["iso"] for r in rows if r["id"] in set(moved)}
    for h in (v for k, v in cache.items() if k not in ("boxes", "archive_cover")):
        for k in keys:
            h.pop(k, None)
    if moved and FIRE_USUAL.exists():
        store = json.loads(FIRE_USUAL.read_text())
        for i in moved:
            store.get("regions", {}).pop(i, None)
        FIRE_USUAL.write_text(json.dumps(store, indent=0, sort_keys=True))
    cache["boxes"] = at
    return moved


def history_start(c: dict, sat: str) -> str | None:
    """First date stored for this satellite (after pruning): the real start of the comparison history."""
    ds = [d for h in (c.get(sat) or {}).values() for d in h if d >= (date.today() - timedelta(days=60)).isoformat()]
    return min(ds) if ds else None


def save_cache(c: dict, today: date) -> None:
    cut = (today - timedelta(days=KEEP_DAYS)).isoformat()
    for name, sat in c.items():
        if name in ("archive_cover", "boxes"):
            continue
        for key in sat:
            sat[key] = {d: n for d, n in sat[key].items() if d >= cut}
    tmp = CACHE.with_suffix(".tmp")
    with open(tmp, "wb") as raw, gzip.GzipFile(fileobj=raw, mode="wb", mtime=0) as gz:   # mtime 0: unchanged data, unchanged bytes
        gz.write(json.dumps(c, separators=(",", ":"), sort_keys=True).encode())
    os.replace(tmp, CACHE)


ARCHIVE = "https://firms.modaps.eosdis.nasa.gov/data/country/viirs-jpss1/{y}/viirs-jpss1_{y}_{name}.csv"
# every country we track that FIRMS publishes a file for (file names read 2026-12-26; North Macedonia has none under any name we tried)
ARCHIVE_NAME = {"AFG": "Afghanistan", "AGO": "Angola", "ALB": "Albania", "ARG": "Argentina", "ARM": "Armenia",
                "AUS": "Australia", "AUT": "Austria", "AZE": "Azerbaijan", "BDI": "Burundi", "BEL": "Belgium", "BEN": "Benin",
                "BFA": "Burkina_Faso", "BGD": "Bangladesh", "BGR": "Bulgaria", "BHS": "Bahamas",
                "BIH": "Bosnia_and_Herzegovina", "BLR": "Belarus", "BLZ": "Belize", "BOL": "Bolivia", "BRA": "Brazil",
                "BRB": "Barbados", "BRN": "Brunei_Darussalam", "BTN": "Bhutan", "BWA": "Botswana",
                "CAF": "Central_African_Republic", "CAN": "Canada", "CHL": "Chile", "CHN": "China", "CIV": "Cote_d_Ivoire",
                "CMR": "Cameroon", "COD": "Democratic_Republic_of_the_Congo", "COG": "Republic_of_Congo", "COL": "Colombia",
                "CPV": "Cape_Verde", "CRI": "Costa_Rica", "CUB": "Cuba", "CZE": "Czech_Republic", "DEU": "Germany",
                "DMA": "Dominica", "DNK": "Denmark", "DOM": "Dominican_Republic", "DZA": "Algeria", "ECU": "Ecuador",
                "EGY": "Egypt", "ERI": "Eritrea", "ESP": "Spain", "EST": "Estonia", "ETH": "Ethiopia", "FIN": "Finland",
                "FJI": "Fiji", "FRA": "France", "FSM": "Federated_States_of_Micronesia", "GAB": "Gabon",
                "GBR": "United_Kingdom", "GEO": "Georgia", "GHA": "Ghana", "GIN": "Guinea", "GMB": "The_Gambia",
                "GNB": "Guinea-Bissau", "GNQ": "Equatorial_Guinea", "GRC": "Greece", "GRD": "Grenada", "GTM": "Guatemala",
                "GUY": "Guyana", "HND": "Honduras", "HRV": "Croatia", "HTI": "Haiti", "HUN": "Hungary", "IDN": "Indonesia",
                "IND": "India", "IRL": "Ireland", "IRN": "Iran", "IRQ": "Iraq", "ISR": "Israel", "ITA": "Italy",
                "JAM": "Jamaica", "JOR": "Jordan", "JPN": "Japan", "KAZ": "Kazakhstan", "KEN": "Kenya", "KGZ": "Kyrgyzstan",
                "KHM": "Cambodia", "KOR": "Republic_of_Korea", "LAO": "Lao_PDR", "LBN": "Lebanon", "LBR": "Liberia",
                "LBY": "Libya", "LCA": "Saint_Lucia", "LKA": "Sri_Lanka", "LTU": "Lithuania", "LVA": "Latvia",
                "MAR": "Morocco", "MDA": "Moldova", "MDG": "Madagascar", "MEX": "Mexico", "MLI": "Mali", "MMR": "Myanmar",
                "MOZ": "Mozambique", "MRT": "Mauritania", "MUS": "Mauritius", "MWI": "Malawi", "MYS": "Malaysia",
                "NAM": "Namibia", "NER": "Niger", "NGA": "Nigeria", "NIC": "Nicaragua", "NLD": "Netherlands", "NOR": "Norway",
                "NPL": "Nepal", "PAK": "Pakistan", "PAN": "Panama", "PER": "Peru", "PHL": "Philippines",
                "PNG": "Papua_New_Guinea", "POL": "Poland", "PRK": "Dem_Rep_Korea", "PRT": "Portugal", "PRY": "Paraguay",
                "PYF": "French_Polynesia", "ROU": "Romania", "RUS": "Russian_Federation", "RWA": "Rwanda",
                "SAU": "Saudi_Arabia", "SDN": "Sudan", "SEN": "Senegal", "SLB": "Solomon_Islands", "SLE": "Sierra_Leone",
                "SLV": "El_Salvador", "SOM": "Somalia", "SRB": "Serbia", "SSD": "South_Sudan", "STP": "Sao_Tome_and_Principe",
                "SUR": "Suriname", "SVK": "Slovakia", "SVN": "Slovenia", "SWE": "Sweden", "SWZ": "Swaziland", "SYR": "Syria",
                "TCD": "Chad", "TGO": "Togo", "THA": "Thailand", "TJK": "Tajikistan", "TKM": "Turkmenistan",
                "TLS": "Timor-Leste", "TTO": "Trinidad_and_Tobago", "TUN": "Tunisia", "TUR": "Turkey", "TWN": "Taiwan",
                "TZA": "Tanzania", "UGA": "Uganda", "UKR": "Ukraine", "URY": "Uruguay", "USA": "United_States",
                "UZB": "Uzbekistan", "VCT": "Saint_Vincent_and_the_Grenadines", "VEN": "Venezuela", "VNM": "Vietnam",
                "VUT": "Vanuatu", "YEM": "Yemen", "ZAF": "South_Africa", "ZMB": "Zambia", "ZWE": "Zimbabwe"}
ARCHIVE_BUDGET_S = 180      # the step cap is 600 s; the 28 MB 7-day file and the border boxes take about two minutes, usual_fires up to 150 s
ARCHIVE_SPAN_DAYS = 35      # one archive read covers this many days of last year, so most runs read nothing
PROBE = 4096


def _probe_date(url: str, off: int, size: int) -> str | None:
    """acq_date of the first whole line starting after byte off (None past the end)."""
    if off >= size:
        return None
    r = http_get(url, timeout=40, headers={"Range": f"bytes={off}-{min(size, off + PROBE) - 1}", "Accept": "*/*"},
                 retries=3, backoff=3)
    txt = r.content.decode("utf-8", "replace")
    lines = txt.split("\n")
    for ln in (lines[1:] if off else lines[1:]):   # off 0: line 0 is the header; else line 0 is a partial line
        f = ln.split(",")
        if len(f) > 6 and len(f[5]) == 10:
            return f[5]
    return None


def _offset_of(url: str, size: int, day: str, lo: int = 0) -> int:
    """Smallest probe offset whose first whole line has acq_date >= day (binary search, file sorted by date)."""
    hi = size
    while hi - lo > PROBE:
        mid = (lo + hi) // 2
        d = _probe_date(url, mid, size)
        if d is None or d >= day:
            hi = mid
        else:
            lo = mid
    return lo


def _written_after(last_modified, day) -> bool:
    """The HTTP Last-Modified date is later than `day`; False when the header is absent or unreadable."""
    try:
        return parsedate_to_datetime(last_modified).date() > day
    except (TypeError, ValueError):
        return False


def archive_counts(iso: str, rows_iso: list, d_from: date, d_to: date) -> dict:
    """{row id or 'iso:ISO': {date: n}} from FIRMS's yearly NOAA-20 country file, every day d_from..d_to (one year)."""
    url = ARCHIVE.format(y=d_from.year, name=ARCHIVE_NAME[iso])
    import requests
    h = requests.head(url, timeout=40, headers={"User-Agent": "FoodShield data refresh"})
    if h.status_code != 200:
        raise RuntimeError(f"{url}: HTTP {h.status_code}")
    size = int(h.headers["Content-Length"])
    whole_year = _written_after(h.headers.get("Last-Modified"), date(d_from.year + 1, 1, 31))
    last = _probe_date(url, max(0, size - PROBE), size) or ""   # date of a line near the end of the file
    a = _offset_of(url, size, d_from.isoformat())
    b = size if whole_year and (d_to.month, d_to.day) == (12, 31) else _offset_of(url, size, (d_to + timedelta(days=1)).isoformat(), a)
    b = min(size, b + 2 * PROBE)
    r = http_get(url, timeout=120, headers={"Range": f"bytes={a}-{b - 1}", "Accept": "*/*"}, retries=3, backoff=3)
    days = [(d_from + timedelta(days=i)).isoformat() for i in range((d_to - d_from).days + 1)]
    out = {rr["id"]: {d: 0 for d in days} for rr in rows_iso}
    out["iso:" + iso] = {d: 0 for d in days}
    lo, hi = days[0], days[-1]
    seen_lo = seen_hi = False
    for ln in r.content.decode("utf-8", "replace").split("\n")[1:]:
        f = ln.split(",")
        if len(f) < 10 or len(f[5]) != 10:
            continue
        d = f[5]
        if d < lo:
            continue
        seen_lo = True
        if d > hi:
            seen_hi = True
            break
        if f[9].strip().lower() not in OK_CONF:
            continue
        try:
            la, lo_ = float(f[0]), float(f[1])
        except ValueError:
            continue
        hit = False
        for rr in rows_iso:
            if abs(la - rr["lat"]) <= HALF and abs(lo_ - rr["lon"]) <= HALF:
                out[rr["id"]][d] += 1
                hit = True
        if hit:
            out["iso:" + iso][d] += 1
    if not seen_lo and not whole_year:
        raise RuntimeError(f"{url}: no rows on or after {lo} in the byte range read")
    # the zeros above are real only when the file reaches the last day: a row after hi, or a tail probe at or after it.
    # Otherwise the file stops early and the missing days are unread, not quiet: leave the range uncached. A file written
    # after its year was over holds the whole year: a last row on 3 December then means no fire since (2026-12-26: dozens of
    # small or wintry countries failed on this every December).
    if not whole_year and not seen_hi and last < d_to.isoformat():
        raise RuntimeError(f"{url} ends {last or 'unknown'}, before {d_to}: days after it are not read, not zero")
    return out


def fill_last_year(cache: dict, rows: list, need_days: list[str]) -> tuple[list[str], list[str]]:
    """Read last year's NOAA-20 daily counts into cache['N20'] for the countries whose stored days do not cover
    need_days. -> (countries read, errors)."""
    cov = cache.setdefault("archive_cover", {})
    d0 = date.fromisoformat(need_days[0])
    span_to = d0 + timedelta(days=ARCHIVE_SPAN_DAYS - 1)
    if span_to.year != d0.year:
        span_to = date(d0.year, 12, 31)
    # A country is read again when any of its regions lacks these days. The old test asked whether the COUNTRY had been
    # read once, so regions added later never got last year's counts (822 of 1,613 on 2026-12-26).
    have = cache.get("N20") or {}
    todo = [iso for iso in sorted({r["iso"] for r in rows}, key=lambda i: (i not in {x["iso"] for x in rows if not have.get(x["id"])}, i))
            if iso in ARCHIVE_NAME and not (all(d in cov.get(iso, []) for d in need_days)
                                            and all(d in have.get(r["id"], {}) for r in rows if r["iso"] == iso for d in need_days))]
    deadline = time.monotonic() + ARCHIVE_BUDGET_S
    read, errs = [], []

    def job(iso):
        if time.monotonic() > deadline:
            raise TimeoutError("archive budget spent; next run")
        return iso, archive_counts(iso, [r for r in rows if r["iso"] == iso], d0, span_to)
    ex = ThreadPoolExecutor(4)
    try:
        futs = [ex.submit(job, iso) for iso in todo]
        for f in futs:
            try:
                iso, got = f.result()
            except Exception as e:  # noqa: BLE001
                errs.append(f"{type(e).__name__}: {str(e)[:140]}")
                continue
            n20 = cache.setdefault("N20", {})
            for key, byday in got.items():
                h = n20.setdefault(key, {})
                for d, n in byday.items():
                    h[d] = max(h.get(d, 0), n)
            cov[iso] = sorted(set(cov.get(iso, [])) | set(next(iter(got.values()))))
            read.append(iso)
    except BaseException:
        ex.shutdown(wait=False, cancel_futures=True)
        raise
    ex.shutdown(wait=True)
    keep = (date.today() - timedelta(days=KEEP_DAYS)).isoformat()
    for iso in cov:
        cov[iso] = [d for d in cov[iso] if d >= keep]
    return read, errs


FIRE_USUAL = DATA_DIR / "ref" / "fire_usual.json"
USUAL_BUDGET_S = 150


def usual_fires(rows: list, day: date) -> dict:
    """{region id: most NOAA-20 detections in one week of this half month over the five years before `day`}; absent when not
    all five years were read. One earlier year is not a normal: Ghana burns every December, but 2025 had a cloudy fortnight,
    so on 25 Dec 2026 its palm oil box stood at 65 times last year. Kept per half month in FIRE_USUAL."""
    half = f"{day.month:02d}{'a' if day.day < 16 else 'b'}"
    try:
        store = json.loads(FIRE_USUAL.read_text())
    except (OSError, ValueError):
        store = {}
    if store.get("half") != f"{day.year}-{half}":   # a new half month: the old one is not needed again this year
        store = {"half": f"{day.year}-{half}", "source": "NASA FIRMS yearly country files, NOAA-20 VIIRS", "regions": {}}
    got, years = store["regions"], [str(day.year - k) for k in range(1, 6)]
    jobs = sorted({(r["iso"], y) for r in rows for y in years if y not in got.get(r["id"], {}) and r["iso"] in ARCHIVE_NAME})
    end = time.monotonic() + USUAL_BUDGET_S

    def job(iso, y):
        if time.monotonic() > end:
            return {}
        a = date(int(y), day.month, 1 if day.day < 16 else 16)
        b = date(int(y), day.month, 15) if day.day < 16 else date(int(y) + day.month // 12, day.month % 12 + 1, 1) - timedelta(days=1)
        a = max(a - timedelta(days=6), date(int(y), 1, 1))
        try:
            return {k: v for k, v in archive_counts(iso, [r for r in rows if r["iso"] == iso], a, b).items() if not k.startswith("iso:")}
        except Exception as e:  # noqa: BLE001
            print(f"  [WARN] fire_usual {iso} {y}: {str(e)[:120]}")
            return {}
    with ThreadPoolExecutor(8) as ex:
        for (iso, y), res in zip(jobs, ex.map(lambda j: job(*j), jobs)):
            for k, byday in res.items():
                n = [byday[d] for d in sorted(byday)]
                got.setdefault(k, {})[y] = max(sum(n[i:i + 7]) for i in range(max(1, len(n) - 6)))
    FIRE_USUAL.write_text(json.dumps(store, indent=0, sort_keys=True))
    return {r["id"]: max(got[r["id"]][y] for y in years) for r in rows if all(y in got.get(r["id"], {}) for y in years)}


GEO = DATA_DIR / "geo" / "ne_50m_admin_0_countries.geojson"
_LAND = None


def _land() -> list:
    """[(ADM0_A3, (w, s, e, n), [rings])] from the Natural Earth country polygons (outer rings; holes are ignored)."""
    global _LAND
    if _LAND is None:
        out = []
        for f in json.loads(GEO.read_text())["features"]:
            g = f["geometry"]
            polys = g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
            rings = [p[0] for p in polys]
            xs = [x for ring in rings for x, _ in ring]
            ys = [y for ring in rings for _, y in ring]
            out.append((f["properties"]["ADM0_A3"], (min(xs), min(ys), max(xs), max(ys)), rings))
        _LAND = out
    return _LAND


def _in_ring(x: float, y: float, ring: list) -> bool:
    inside, j = False, len(ring) - 1
    for i in range(len(ring)):
        xi, yi, xj, yj = ring[i][0], ring[i][1], ring[j][0], ring[j][1]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def box_crosses_border(r: dict) -> bool:
    """True when any part of the region's box lies on another country's land (0.1 degree sample grid). The yearly
    country files hold only the row's own country, so such a box cannot be compared with last year."""
    others = _rings_near(r, lambda iso: iso != r["iso"])
    n = int(round(2 * HALF / 0.1))
    return any(_in_ring(r["lon"] - HALF + j * 0.1, r["lat"] - HALF + i * 0.1, ring)
               for ring in others for i in range(n + 1) for j in range(n + 1))


_RING_BOX: list = []


def _rings_near(r: dict, want) -> list:
    """The outer rings of the countries `want` accepts whose bounding box touches the region's box."""
    if not _RING_BOX:
        _RING_BOX.extend((iso, min(x for x, _ in g), max(x for x, _ in g), min(y for _, y in g), max(y for _, y in g), g)
                         for iso, _b, rings in _land() for g in rings)
    s, n, w, e = r["lat"] - HALF, r["lat"] + HALF, r["lon"] - HALF, r["lon"] + HALF
    return [g for iso, x0, x1, y0, y1, g in _RING_BOX if x0 <= e and x1 >= w and y0 <= n and y1 >= s and want(iso)]


def own_cells(r: dict) -> set:
    """The 0.1 degree cells (lat, lon index) of the region's box whose centre lies on the region's own country."""
    s, w = r["lat"] - HALF, r["lon"] - HALF
    rings = _rings_near(r, lambda iso: iso == r["iso"])
    return {(a, b) for a in range(int(s // 0.1), int((s + 2 * HALF) // 0.1) + 1) for b in range(int(w // 0.1), int((w + 2 * HALF) // 0.1) + 1)
            if any(_in_ring((b + .5) * 0.1, (a + .5) * 0.1, ring) for ring in rings)}


def window_sum(hist: dict, days: list[str]):
    """Sum over days, None unless every day is stored."""
    if not days or any(d not in hist for d in days):
        return None
    return sum(hist[d] for d in days)


def main() -> None:
    today = date.today()
    rows = R.rows()
    bx, grid = boxes(rows)
    cross = {r["id"]: box_crosses_border(r) for r in rows}   # {row id: its box holds another country's land}
    own = {i: c for i, b in enumerate(bx) if cross[b[0]["id"]] and (c := own_cells(b[0]))}   # none: an island the map lacks
    res, errs = {}, {}
    for sat, url in FILES.items():   # headline N20; N21, then NPP, are read only when the one before failed
        if res:
            break
        try:
            r = http_get(url, timeout=180, headers={"Accept": "text/csv"}, retries=3)
            res[sat] = count(r.text, bx, grid, own) + (url,)
            if res[sat][4] == 0:
                errs[sat] = "file has a header and no rows"
                del res[sat]
        except Exception as e:  # noqa: BLE001
            errs[sat] = f"{type(e).__name__}: {str(e)[:150]}"
    head = next(iter(res), None)
    if head is None:
        keep_last_good(OUT, f"no FIRMS VIIRS file read: {errs}")
    dates = res[head][3]
    if not dates or (today - date.fromisoformat(dates[-1])).days > 3:
        keep_last_good(OUT, f"FIRMS newest detection date {dates[-1] if dates else None}: feed looks frozen")

    for iso in {r["iso"] for r in rows}:
        cross["iso:" + iso] = any(cross[r["id"]] for r in rows if r["iso"] == iso)
    cache, cache_note = load_cache()
    moved = drop_moved(cache, rows)
    if moved:
        print(f"[sat_fires] {len(moved)} boxes moved since their counts were stored: their history starts again")
    for sat, (per, high, per_iso, ds, n_rows, own_per, url) in res.items():
        cs = cache.setdefault(sat, {})
        for (r, *_), byday in zip(bx, per):
            h = cs.setdefault(r["id"], {})
            for d in ds:   # every date in the file, zero where no detection
                h[d] = max(h.get(d, 0), byday.get(d, 0))
        for i, byday in own_per.items():
            h = cs.setdefault("own:" + bx[i][0]["id"], {})
            for d in ds:
                h[d] = max(h.get(d, 0), byday.get(d, 0))
        for iso in {r["iso"] for r in rows}:
            h = cs.setdefault("iso:" + iso, {})
            for d in ds:
                h[d] = max(h.get(d, 0), per_iso.get(iso, {}).get(d, 0))
    d1 = date.fromisoformat(dates[-1])
    # comparisons on whole UTC days from the stored history: the file's newest date is still filling
    cur = [(d1 - timedelta(days=i)).isoformat() for i in range(7, 0, -1)]
    prev = [(d1 - timedelta(days=i)).isoformat() for i in range(14, 7, -1)]
    ly = [(date.fromisoformat(d) - timedelta(days=364)).isoformat() for d in cur]
    arch_read, arch_err = [], []
    if head == "N20":
        if ly[0][:4] != ly[-1][:4]:   # a window across 1 January: two yearly files
            arch_read, arch_err = fill_last_year(cache, rows, [d for d in ly if d[:4] == ly[0][:4]])
            r2, e2 = fill_last_year(cache, rows, [d for d in ly if d[:4] == ly[-1][:4]])
            arch_read, arch_err = arch_read + r2, arch_err + e2
        else:
            arch_read, arch_err = fill_last_year(cache, rows, ly)
        print(f"[sat_fires] last-year archive: {len(arch_read)} countries read, {len(arch_err)} failed {arch_err[:2]}")
    save_cache(cache, today)
    nrt_start = min((d for k, h in (cache.get(head) or {}).items() for d in h if d >= (today - timedelta(days=60)).isoformat()),
                    default=dates[0])
    why = (f"this feed stores its own daily counts from {nrt_start}, so the prior-week comparison appears once those "
           "seven days are stored; last year comes from FIRMS's yearly NOAA-20 country file and is missing where that "
           "file was not read or does not reach these dates")

    try:   # crop stage from the last crop-signals run, to say whether fire can hurt what stands there now
        stages = {x["id"]: x.get("stage") for x in json.loads((DATA_DIR / "crop_signals.json").read_text())["data"]["regions"]}
    except (OSError, ValueError, KeyError) as e:
        print(f"[WARN] sat_fires: no crop stages ({e}); crop_risk is unknown this run")
        stages = {}
    try:
        steps = {k: v.get("ladder") for k, v in json.loads((DATA_DIR / OUT).read_text())["data"]["regions"].items() if k not in moved}      # a step of the old place does not carry over
    except (OSError, ValueError, KeyError):
        steps = {}

    def rec_for(key, cnt, hi, extra):
        hist = cache[head].get(key, {})
        c7, p7, l7 = window_sum(hist, cur), window_sum(hist, prev), window_sum(hist, ly)
        border = cross.get(key, False)
        both = c7   # what is compared with last year; for a box over a border only the detections on the row's own land
        if border:
            both = window_sum(cache[head].get("own:" + key, {}), cur) if extra.get("id") else None
            if both is None:
                l7 = None
        out = dict(extra, count_7d=cnt, satellite=SAT_NAME[head], window={"from": dates[0], "to": dates[-1]},
                   to=dates[-1], as_of=dates[-1],
                   days_7={"from": cur[0], "to": cur[-1], "count": c7},
                   prev_7d=p7, last_year_7d=l7,
                   change_vs_prev_pct=(round(100 * (c7 - p7) / p7) if p7 and c7 is not None else None),
                   label="observed (satellite)", approximate=True)
        if hi is not None:
            out["count_7d_high_conf"] = hi
        if p7 is None or l7 is None:
            out["baseline_note"] = why
        if l7 is not None:
            out["last_year_source"] = "FIRMS yearly country file, NOAA-20 VIIRS, row's own country only"
        cls = I.fire_class(both if border and l7 is not None else c7, l7)
        if c7 is None:
            cls["class_reason"] = f"no stored daily count for every day of {cur[0]}..{cur[-1]}"
        elif border and l7 is None:
            cls["class_reason"] = "box crosses a border"
            out["baseline_note"] = "box crosses a border: no comparison until seven whole days on the country's own side are stored"
        elif border:
            out["days_7"]["count_own_country"] = both
            out["baseline_note"] = "box crosses a border: compared with last year on the country's own side only"
        elif l7 is None:
            cls["class_reason"] = "last year's days not stored"
        out.update(cls)
        out["change_vs_last_year_pct"] = round(100 * (both - l7) / l7) if l7 and both is not None else None
        out["trend"] = I.fire_trend(c7, p7)
        out["data_date"] = cur[-1]
        if extra.get("area"):
            out["meaning"] = I.meaning_fire(extra["area"], extra.get("crop"), both if both is not None else c7 if c7 is not None else cnt, l7, cls)
            out["crop_risk"] = I.fire_risk(extra.get("crop"), stages.get(extra["id"]), cls["class"])
        for sat in res:
            if sat != head:
                out[f"count_7d_{sat.lower()}"] = sum(cache[sat].get(key, {}).get(d, 0) for d in res[sat][3])
        return out

    per, high, per_iso, ds, n_rows, _own, url = res[head]
    regions = {}
    for k, ((r, s, n, w, e), byday) in enumerate(zip(bx, per)):
        regions[r["id"]] = rec_for(r["id"], sum(byday.values()), high[k], {
            "id": r["id"], "iso": r["iso"], "crop": r["crop"], "area": r["area"], "lat": r["lat"], "lon": r["lon"],
            "box": {"s": s, "n": n, "w": w, "e": e}, "by_day": dict(sorted(byday.items())), "source_url": url})
    can_burn = {i for i, x in regions.items() if x["crop"] in I.TREE | I.DRY_STANDING and stages.get(i) not in HL.IDLE}
    ask = [r for r in rows if regions[r["id"]]["crop_risk"]["at_risk"] or (r["id"] in can_burn and regions[r["id"]]["class"] == "much_higher")]
    busiest = usual_fires(ask, date.fromisoformat(cur[-1]))
    for r in ask:
        x, top = regions[r["id"]], busiest.get(r["id"])
        now = x["days_7"].get("count_own_country", x["days_7"]["count"])
        x["busiest_week_5y"] = top
        if x["crop_risk"]["at_risk"] and top is None:
            x["crop_risk"] = {"at_risk": None, "why": "more fire than last year; earlier years not read yet"}
        elif x["crop_risk"]["at_risk"] and now <= top:
            x["crop_risk"] = {"at_risk": False, "why": "more fire than last year, but no more than in the busiest of the last five years"}
        x["ladder_today"] = HL.fire(x["crop_risk"]["at_risk"], now, top, r["id"] in can_burn)
    for i, x in regions.items():
        x["ladder"] = HL.carry(x.get("ladder_today"), cur[-1], steps.get(i), "fire")
    countries = {}
    for iso in sorted({r["iso"] for r in rows}):
        byday = per_iso.get(iso, {})
        countries[iso] = rec_for("iso:" + iso, sum(byday.values()), None, {
            "iso": iso, "boxes": [r["id"] for r in rows if r["iso"] == iso],
            "note": "unique detections inside this country's region boxes only, not the whole country",
            "source_url": url})
    write_json(OUT, {
        "regions": regions, "countries": countries,
        "files": {sat: {"url": FILES[sat], "rows": res[sat][4], "dates": [res[sat][3][0], res[sat][3][-1]]}
                  for sat in res},
        "files_failed": errs,
        "last_year_archive": {"read_this_run": arch_read, "errors": arch_err,
                              "covered": {k: [v[0], v[-1]] for k, v in (cache.get("archive_cover") or {}).items() if v}},
        "classes": I.RULES["fires"],
        "ladder": HL.legend("fire"),
        "data_date": cur[-1],
        **({"cache_note": cache_note} if cache_note else {}),
        "label": "observed (satellite)", "approximate": True, "as_of": dates[-1],
        "schema": {
            "regions": "row id (scripts/_sat_regions.rows()) -> record",
            "countries": "ISO3 -> unique detections across that country's region boxes",
            "record": "count_7d (headline satellite, confidence nominal+high, whole 7-day file), days_7 {from, to, count}, count_7d_high_conf, count_7d_<sat> "
                      "(other satellites, never summed with the headline), by_day, box {s,n,w,e}, window {from,to}, "
                      "prev_7d, last_year_7d, change_vs_prev_pct (null until stored history covers them), "
                      "baseline_note, satellite, to/as_of, source_url, approximate",
        },
        "notes": [
            "NASA FIRMS VIIRS 375 m active-fire detections, near real time, last seven days; nominal and high "
            "confidence only.",
            "APPROXIMATE: counted in a box of plus/minus one degree around each region's point, not on a cropland "
            "map, so the box also holds forest, grassland, flares and towns.",
            f"Headline satellite {SAT_NAME[head]}; the other satellites see many of the same fires and are shown "
            "apart, never added.",
            "count_7d is the whole 7-day file (the last 7 x 24 hours, so its first and last UTC dates are partial). "
            "The comparisons use whole UTC days from stored history: days_7 (the seven days before the newest date) "
            "against prev_7d (the seven before those) and last_year_7d (the same days 52 weeks earlier).",
            "Baseline: " + why + ".",
        ],
    }, source="NASA FIRMS (LANCE) VIIRS C2 active fires, global 7-day CSVs (keyless)",
        notes="Observed fire detections in boxes around crop regions; approximate; context only", status="ok")
    print(f"[sat_fires] headline {head}: {n_rows} rows, dates {dates[0]}..{dates[-1]}; failed: {errs or 'none'}")


if __name__ == "__main__":
    main()
