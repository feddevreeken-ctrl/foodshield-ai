"""
IMF PortWatch — daily chokepoint transit counts, measured not narrated.

WHY THIS EXISTS. data/chokepoints.json is hand-written and was last touched
2026-06-15. Its prose has since gone wrong in the two places that matter most:
it calls the Strait of Hormuz an "April 2026 tensions" story while transits
there are down ~95% year-on-year, and it describes Panama's 2023-24 drought as
resolved while Panama's DRY BULK transits — the grain-relevant segment — are
down ~40%. A hand-edited chokepoint layer cannot track a moving disruption.
This feed replaces the measurable half of that file. The editorial half
(why it matters, which commodities, what to watch) stays hand-written.

SOURCE. IMF PortWatch, anonymous ArcGIS FeatureServer, no key:
  daily    Daily_Chokepoints_Data/FeatureServer/0
  metadata PortWatch_chokepoints_database/FeatureServer/0
28 chokepoints, daily AIS-derived transit counts from 2019-01-01. IMF terms
permit redistribution with attribution.

THE QUERY. (2026-12-15: when the FeatureServer is throttled -- ArcGIS 429, an
org-wide units/minute quota shared with every PortWatch user -- the same rows are
read from ArcGIS Hub's cached CSV export of this layer instead; see HUB_CSV.)
History is 78k+ rows (~32 MB) and we need 56 days of it, so this
does NOT download the archive. It sends ONE where clause covering both windows:

    (date >= DATE '2026-07-27' AND date <= DATE '2026-08-23')
 OR (date >= DATE '2025-07-27' AND date <= DATE '2025-08-23')

`date` is esriFieldTypeDateOnly and accepts the `DATE 'YYYY-MM-DD'` literal.
That is 28 chokepoints x 56 days = 1568 rows, so it still pages past the
maxRecordCount of 1000 — resultOffset/resultRecordCount pagination is real,
not decorative. The window end is not hardcoded: it is read from a max(date)
outStatistics call, because PortWatch publishes with a ~7-day lag that drifts.

YEAR-ON-YEAR, NOT ROLLING. The baseline is the SAME CALENDAR WINDOW one year
earlier, not a trailing average. Shipping seasonality is real (grain harvest
timing, monsoon, Northern Hemisphere winter), and a rolling baseline would
launder a seasonal trough into a "disruption" and, worse, would slowly absorb
a genuine collapse into its own baseline until Hormuz at -95% looked normal.

STATUS THRESHOLDS (a judgement call, stated so it can be argued with):
  collapsed  total transits down >= 50% YoY.
             Half the traffic gone is not congestion, it is rerouting or
             closure. Hormuz at -94.6% lands here and cannot land anywhere
             else — no other rule can override a collapsed verdict.
  disrupted  total down >= 10% YoY, OR any single vessel segment
             (dry bulk / tanker / container) down >= 25% YoY.
             The segment clause exists FOR Panama: total -4.8% reads calm
             while dry bulk is -39.8%, and dry bulk is the food-security
             segment. A total-only rule would have missed the thing this
             dashboard is for. 10% is set just below Bab el-Mandeb's -13.5%
             deliberately: the Red Sea diversion is a real disruption and a
             15% threshold would have called it normal.
  normal     everything else.
  unknown    no usable baseline (chokepoint absent from last year's window).
A non-normal status additionally requires a baseline of >= 1.0 transits/day.
Below that, percentage change is noise: Bering Strait averages ~0.1/day and a
single extra vessel is a "+900% surge". Those stay `normal` and carry
`low_volume: true` plus their baseline so the caller can see the denominator.

FAILS LOUDLY. Any fetch or parse failure writes an EMPTY payload with the
error in _meta.notes rather than a partial or stale-looking one.

OUTPUT: data/portwatch.json
  { "data": { "hormuz": {"name": "Strait of Hormuz",
                         "portwatch_id": "chokepoint6", "window_days": 28,
                         "transits_per_day": {"total": 5.1, ...},
                         "baseline_transits_per_day": {...},
                         "yoy": {"total_pct": -94.6, ...},
                         "window": "2026-07-27..2026-08-23",
                         "baseline_window": "2025-07-27..2025-08-23",
                         "latest_date": "2026-08-23", "data_lag_days": 7,
                         "status": "collapsed", "low_volume": false,
                         "source": "IMF PortWatch", ...} } }
"""
import json
import re
import time
from datetime import date, datetime, timedelta, timezone
from email.utils import parsedate_to_datetime

import requests

from _common import DATA_DIR, UA, keep_last_good, write_json

ARCGIS = "https://services9.arcgis.com/weJ1QsnbMYJlCHdG/ArcGIS/rest/services"
DAILY_URL = f"{ARCGIS}/Daily_Chokepoints_Data/FeatureServer/0/query"
META_URL = f"{ARCGIS}/PortWatch_chokepoints_database/FeatureServer/0/query"

SOURCE = "IMF PortWatch"
SOURCE_URL = "https://portwatch.imf.org/"

WINDOW_DAYS = 28          # four whole weeks — kills day-of-week effects
# 2026-12-15: the layer's maxRecordCount is 10000 (layer metadata), so one 5000-row page covers every incremental
# query below. The 15 Dec run died on ArcGIS 429 "API calls quota exceeded (10315 request units)" (the IMF org's
# shared quota); the old code spent ~35 paged calls a run re-reading 2019..today for ten chokepoints every six hours.
# Now: one max(date) call per run (shared by both steps), nothing more when PortWatch has not published since the
# stored files, else only the new days (where-filtered, outFields only, no geometry).
PAGE = 5000
# 429s seen 2026-12-15 say "maximum allowed request units (6000) per Minute. Retry after 60 sec." -- the quota is the
# IMF organisation's, shared with every PortWatch user, so a wait of one window is honest; a second refusal ends the
# run (last good files kept, reason stamped) instead of hammering.
RETRIES = 2               # attempts per call; one wait of Retry-After (header or JSON text, else 20 s), then the
                          # Hub CSV fallback below (2026-12-15: the quota stayed spent for 30+ minutes while probed)
MAX_RETRY_AFTER = 120     # a longer Retry-After skips the run rather than waiting it out
_THROTTLED = None         # set on the first unrecovered 429: every later call in this process is skipped
_LATEST = None            # max(date), read once per process
# Fallback when the FeatureServer is throttled: the same layer as ArcGIS Hub's CSV export (one cached ~9 MB file,
# every row and field, served by Hub storage rather than the rate-limited query endpoint). Probed 2026-12-15: the
# query endpoint refused even 3-unit queries for minutes (org-wide units/minute climbing without us), while the CSV
# downloaded in ~3 s with max(date) equal to the FeatureServer's.
HUB_CSV = ("https://hub.arcgis.com/api/download/v1/items/3da2b9ca97684916b75c4013f95d18ab/csv"
           "?redirect=true&layers=0")
_HUB = None
SERVED = {}               # {"latest": host, "rows": host}, written to _meta.fetch.served_by
COLLAPSE_PCT = -50.0      # total YoY at or below this => "collapsed"
DISRUPT_PCT = -10.0       # total YoY at or below this => "disrupted"
SEGMENT_PCT = -25.0       # any one segment at or below this => "disrupted"
MIN_BASELINE_PER_DAY = 1.0  # below this, YoY % is noise; stay "normal"

SEGMENTS = (("total", "n_total"), ("dry_bulk", "n_dry_bulk"),
            ("tanker", "n_tanker"), ("container", "n_container"))

# portid -> the slug a human would write, so rows join to the hand-curated
# data/chokepoints.json by name. portwatch_id ships alongside so the join is
# verifiable rather than trusted.
SLUGS = {
    "chokepoint1": "suez",              "chokepoint2": "panama",
    "chokepoint3": "bosporus",          "chokepoint4": "bab_el_mandeb",
    "chokepoint5": "malacca",           "chokepoint6": "hormuz",
    "chokepoint7": "cape_of_good_hope", "chokepoint8": "gibraltar",
    "chokepoint9": "dover",             "chokepoint10": "oresund",
    "chokepoint11": "taiwan",           "chokepoint12": "korea",
    "chokepoint13": "tsugaru",          "chokepoint14": "luzon",
    "chokepoint15": "lombok",           "chokepoint16": "ombai",
    "chokepoint17": "bohai",            "chokepoint18": "torres",
    "chokepoint19": "sunda",            "chokepoint20": "makassar",
    "chokepoint21": "magellan",         "chokepoint22": "yucatan",
    "chokepoint23": "windward_passage", "chokepoint24": "mona_passage",
    "chokepoint25": "balabac",          "chokepoint26": "bering",
    "chokepoint27": "mindoro",          "chokepoint28": "kerch",
}

FIELDS = "date,portid," + ",".join(f for _, f in SEGMENTS)

REFERENCE = ["suez", "panama", "bosporus", "bab_el_mandeb", "malacca", "hormuz"]


class Throttled(RuntimeError):
    """ArcGIS said 429 and did not recover within MAX_RETRY_AFTER: skip, keep the last good files."""


def _retry_after(r, body=""):
    """Seconds from a Retry-After header (delta-seconds or HTTP date), or from ArcGIS's JSON 429 text
    ("... per Minute. Retry after 60 sec."), else None."""
    v = (r.headers.get("Retry-After") or "").strip()
    if not v:
        m = re.search(r"[Rr]etry after (\d+) ?s", body or "")
        return int(m.group(1)) if m else None
    try:
        return max(0, int(float(v)))
    except ValueError:
        pass
    try:
        return max(0, int((parsedate_to_datetime(v) - datetime.now(timezone.utc)).total_seconds()))
    except (TypeError, ValueError):
        return None


def _arcgis(url, params):
    """One ArcGIS query. Raises on a JSON-level 'error' the HTTP layer let past; backs off on 429 (HTTP or in the
    JSON body), honouring Retry-After, and gives up the whole run (Throttled) rather than hammering a spent quota."""
    global _THROTTLED
    if _THROTTLED:
        raise Throttled(_THROTTLED)
    p = {"f": "json", "returnGeometry": "false"}
    p.update(params)
    last = None
    for attempt in range(RETRIES):
        wait = None
        try:
            r = requests.get(url, params=p, headers={"User-Agent": UA, "Accept": "application/json"}, timeout=90)
        except requests.RequestException as e:
            last = f"{type(e).__name__}: {e}"
            if attempt < RETRIES - 1:
                time.sleep(5 * 3 ** attempt)
                continue
            raise RuntimeError(f"{url}: {last}")
        throttled = r.status_code == 429
        if not throttled:
            if r.status_code >= 500 and attempt < RETRIES - 1:
                last = f"HTTP {r.status_code}"
                time.sleep(5 * 3 ** attempt)
                continue
            r.raise_for_status()
            try:
                d = r.json()
            except Exception as e:
                raise RuntimeError(f"{url}: response was not JSON ({e}); "
                                   f"first 200 bytes: {(r.text or '')[:200]!r}")
            # ArcGIS returns HTTP 200 with an {"error": {...}} body. raise_for_status
            # never sees it, so it must be checked here or a bad query
            # silently becomes "zero chokepoints".
            if isinstance(d, dict) and "error" in d:
                if (d["error"] or {}).get("code") != 429:
                    raise RuntimeError(f"{url}: ArcGIS error {json.dumps(d['error'])[:300]}")
                throttled = True
                last = json.dumps(d["error"])[:300]
            else:
                return d
        else:
            last = f"HTTP 429 {(r.text or '')[:200]}"
        wait = _retry_after(r, last)
        if wait is None:
            wait = 20 * 2 ** attempt
        wait += 2   # land just past the server's one-minute window
        if attempt == RETRIES - 1 or wait > MAX_RETRY_AFTER:
            _THROTTLED = (f"ArcGIS 429 (quota/rate limit; Retry-After {wait}s) -- run skipped, retried next run: "
                          f"{last}")
            raise Throttled(_THROTTLED)
        print(f"  [429] PortWatch throttled; waiting {wait}s (attempt {attempt + 1}/{RETRIES})")
        time.sleep(wait)
    raise RuntimeError(f"{url}: {last}")


def _paged(url, where, out_fields, order_by):
    """Every row matching `where`, paging past maxRecordCount."""
    rows, offset = [], 0
    while True:
        d = _arcgis(url, {"where": where, "outFields": out_fields,
                          "orderByFields": order_by,
                          "resultOffset": offset, "resultRecordCount": PAGE})
        feats = d.get("features") or []
        rows.extend(f.get("attributes", {}) for f in feats)
        if not feats or not d.get("exceededTransferLimit"):
            break
        offset += len(feats)
        if offset > 200000:  # guard against a server that always says "more"
            raise RuntimeError(f"{url}: pagination exceeded 200k rows — "
                               f"suspect a where clause the server ignored")
    return rows


def _latest_date():
    """Newest published day. Read, never assumed — the publication lag drifts. Read once per process."""
    global _LATEST
    if _LATEST is None:
        _LATEST = _latest_date_uncached()
    return _LATEST


def _stored(name):
    """(data, meta) of data/<name>, or (None, {}) when absent or unreadable."""
    try:
        env = json.loads((DATA_DIR / name).read_text())
        return env.get("data"), env.get("_meta") or {}
    except (OSError, ValueError, AttributeError):
        return None, {}


def _hub_rows():
    """Every daily row from the Hub CSV export, as {date: 'YYYY-MM-DD', portid, portname, n_*: int}. Once per process."""
    global _HUB
    if _HUB is None:
        import csv
        import io
        r = requests.get(HUB_CSV, headers={"User-Agent": UA}, timeout=180)
        r.raise_for_status()
        rows = []
        for x in csv.DictReader(io.StringIO(r.content.decode("utf-8-sig"))):
            d = (x.get("date") or "").replace("/", "-")[:10]
            if not d or not x.get("portid"):
                continue
            row = {"date": d, "portid": x["portid"], "portname": x.get("portname")}
            for _, f in SEGMENTS:
                v = (x.get(f) or "").strip()
                row[f] = int(float(v)) if v else None
            rows.append(row)
        if len(rows) < 50000 or len({x["portid"] for x in rows}) < 28:
            raise RuntimeError(f"Hub CSV export looks truncated ({len(rows)} rows)")
        _HUB = rows
        print(f"  [hub] PortWatch Hub CSV: {len(rows)} rows, newest {max(x['date'] for x in rows)}")
    return _HUB


def _daily(windows, pids=None):
    """Daily rows with date inside any (start, end) window (and portid in pids): one where-filtered ArcGIS query,
    or the Hub CSV when the query endpoint refuses or fails."""
    if not _THROTTLED:
        where = " OR ".join(f"(date >= DATE '{a}' AND date <= DATE '{b}')" for a, b in windows)
        if pids:
            where = f"({where}) AND {_in(pids)}"
        try:
            rows = _paged(DAILY_URL, where, FIELDS, "portid,date")
            SERVED["rows"] = "arcgis-featureserver"
            return rows
        except Exception as e:  # noqa: BLE001
            print(f"  [WARN] PortWatch FeatureServer query failed ({type(e).__name__}); using the Hub CSV export")
    hub = _hub_rows()
    newest = max(r["date"] for r in hub)
    stored, _m = _stored("portwatch.json")
    n_stored = len([r for r in (stored or {}).values() if isinstance(r, dict) and r.get("portwatch_id")])
    n_newest = len({r["portid"] for r in hub if r["date"] == newest})
    if n_newest < n_stored:   # a release still being written: its newest day holds only some of the ports
        raise RuntimeError(f"Hub CSV export's newest day {newest} holds {n_newest} ports, the stored file has "
                           f"{n_stored}; a partial day is not used")
    if newest < max(str(b) for _, b in windows):   # the export lags a release: its windows would miss days
        raise RuntimeError(f"Hub CSV export ends {newest}, before the FeatureServer's newest day "
                           f"{max(str(b) for _, b in windows)}; not mixing releases")
    rows = [r for r in hub if any(str(a) <= r["date"] <= str(b) for a, b in windows)
            and (not pids or r["portid"] in pids)]
    SERVED["rows"] = "arcgis-hub-csv"
    return rows


def _latest_date_uncached():
    try:
        d = _latest_date_arcgis()
        SERVED["latest"] = "arcgis-featureserver"
        return d
    except Exception as e:  # noqa: BLE001
        print(f"  [WARN] PortWatch max(date) failed ({type(e).__name__}: {str(e)[:160]}); using the Hub CSV export")
    SERVED["latest"] = "arcgis-hub-csv"
    return date.fromisoformat(max(r["date"] for r in _hub_rows()))


def _latest_date_arcgis():
    d = _arcgis(DAILY_URL, {"where": "1=1", "outStatistics": json.dumps([
        {"statisticType": "max", "onStatisticField": "date",
         "outStatisticFieldName": "maxd"}])})
    feats = d.get("features") or []
    raw = (feats[0].get("attributes") or {}).get("maxd") if feats else None
    if not raw:
        raise RuntimeError("Daily_Chokepoints_Data returned no max(date)")
    # DateOnly comes back as 'YYYY-MM-DD'; epoch-ms is the legacy Date shape.
    if isinstance(raw, (int, float)):
        return datetime.fromtimestamp(raw / 1000, tz=timezone.utc).date()
    return date.fromisoformat(str(raw)[:10])


def _day(row):
    raw = row.get("date")
    if isinstance(raw, (int, float)):
        return datetime.fromtimestamp(raw / 1000, tz=timezone.utc).date().isoformat()
    return str(raw)[:10] if raw else None


def _means(rows):
    """{portid: {segment: mean per day}} plus the day count actually seen."""
    acc = {}
    for r in rows:
        pid = r.get("portid")
        if not pid:
            continue
        a = acc.setdefault(pid, {"days": 0, **{k: 0 for k, _ in SEGMENTS}})
        a["days"] += 1
        for key, field in SEGMENTS:
            a[key] += (r.get(field) or 0)
    out = {}
    for pid, a in acc.items():
        n = a["days"]
        if not n:
            continue
        out[pid] = {"days": n,
                    **{k: round(a[k] / n, 2) for k, _ in SEGMENTS}}
    return out


def _pct(cur, base):
    if base is None or base <= 0:
        return None
    return round(100.0 * (cur - base) / base, 1)


def _status(yoy, base_total):
    """See the threshold block in the module docstring."""
    total = yoy.get("total_pct")
    if total is None:
        return "unknown"
    if total <= COLLAPSE_PCT:
        return "collapsed"            # nothing may override a collapse
    if base_total < MIN_BASELINE_PER_DAY:
        return "normal"               # percentage change on ~0 traffic is noise
    if total <= DISRUPT_PCT:
        return "disrupted"
    for key in ("dry_bulk_pct", "tanker_pct", "container_pct"):
        v = yoy.get(key)
        if v is not None and v <= SEGMENT_PCT:
            return "disrupted"        # Panama: calm total, gutted dry bulk
    return "normal"


def _names(known):
    """portid -> full name. The stored file already carries every name; the metadata layer is read only when a
    chokepoint is new (or on a first run), to spare the shared ArcGIS quota."""
    names = dict(known or {})
    if names:
        return names
    try:
        meta_rows = _paged(META_URL, "1=1", "portid,portname,fullname", "portid")
    except Exception as e:  # noqa: BLE001
        print(f"  [WARN] PortWatch metadata layer failed ({type(e).__name__}); names from the Hub CSV portname")
        meta_rows = [{"portid": r["portid"], "portname": r["portname"]} for r in _hub_rows()]
    for row in meta_rows:
        pid = row.get("portid")
        if pid:
            names[pid] = row.get("fullname") or row.get("portname") or pid
    if not names:
        raise RuntimeError("chokepoint metadata layer returned 0 rows")
    return names


def build(latest=None, known_names=None):
    latest = latest or _latest_date()
    names = dict(known_names or {})
    cur_start = latest - timedelta(days=WINDOW_DAYS - 1)
    base_end = latest.replace(year=latest.year - 1)
    base_start = cur_start.replace(year=cur_start.year - 1)

    where = (f"(date >= DATE '{cur_start}' AND date <= DATE '{latest}')"
             f" OR (date >= DATE '{base_start}' AND date <= DATE '{base_end}')")
    rows = _daily([(cur_start, latest), (base_start, base_end)])
    if not rows:
        raise RuntimeError(f"daily layer returned 0 rows for window {where}")

    cur_rows, base_rows = [], []
    lo, hi = cur_start.isoformat(), latest.isoformat()
    for r in rows:
        d = _day(r)
        if d is None:
            continue
        (cur_rows if lo <= d <= hi else base_rows).append(r)

    cur, base = _means(cur_rows), _means(base_rows)
    lag = (datetime.now(timezone.utc).date() - latest).days
    if any(pid not in names for pid in cur):
        names = _names(None)

    out = {}
    for pid, c in sorted(cur.items(), key=lambda kv: int(kv[0].replace("chokepoint", ""))):
        b = base.get(pid)
        yoy = {f"{k}_pct": _pct(c[k], (b or {}).get(k)) for k, _ in SEGMENTS}
        base_total = (b or {}).get("total", 0.0)
        slug = SLUGS.get(pid) or pid
        if pid not in SLUGS:
            print(f"  [warn] {pid} ({names.get(pid)}) has no slug — keyed by portid. "
                  f"PortWatch has added a chokepoint; add it to SLUGS.")
        out[slug] = {
            "name": names.get(pid, pid),
            "portwatch_id": pid,
            "window_days": WINDOW_DAYS,
            "days_observed": c["days"],
            "transits_per_day": {k: c[k] for k, _ in SEGMENTS},
            "baseline_transits_per_day": ({k: b[k] for k, _ in SEGMENTS} if b else None),
            "yoy": yoy,
            "window": f"{cur_start}..{latest}",
            "baseline_window": f"{base_start}..{base_end}",
            "latest_date": latest.isoformat(),
            "data_lag_days": lag,
            "status": _status(yoy, base_total),
            "low_volume": base_total < MIN_BASELINE_PER_DAY,
            "source": SOURCE,
            "source_url": SOURCE_URL,
            "quality_flag": "sourced",
        }
    return out, latest, lag, cur_start, base_start, base_end, where


# v84 -- daily history for the chokepoints the El Nino Shipping view draws, so
# a lane can show a year of observed transits rather than one 28-day mean. The
# same daily layer; the 28-day summary above is untouched.
# 2026-12-15: incremental. The stored file is extended with only the days after its end (one where-filtered query
# for the daily series, one for the months those days touch); a full rebuild (since 2019, ~6 pages of 5000 rows)
# happens only when no usable stored file exists.
HISTORY_DAYS = 365
OVERLAP_DAYS = 14     # incremental re-read: this many days before the stored end are read again and replaced
HISTORY_KEYS = ["suez", "panama", "bosporus", "bab_el_mandeb", "malacca", "hormuz",
                "cape_of_good_hope", "gibraltar"]
ARCHIVE_START = date(2019, 1, 1)

# Panama since the start of the archive (Jan 2019), as monthly means of the daily
# counts: long enough to hold the whole 2023-24 El Nino and the months either side,
# small enough (about 90 rows) to ship. Months with fewer than 20 observed days are
# dropped rather than averaged over a gap.
# The chokepoints the El Niño Shipping map draws (lane chokepoints and the other grain-route rings).
MAP_SLUGS = {"panama", "suez", "bab_el_mandeb", "bosporus", "malacca", "hormuz", "cape_of_good_hope", "gibraltar", "yucatan"}


def _in(pids):
    return "portid IN (" + ",".join(f"'{p}'" for p in sorted(pids)) + ")"


def _months_from_rows(rows):
    """{slug: [{month, days, total, dry_bulk, tanker, container}]} -- months with >= 20 observed days only."""
    acc = {}
    for r in rows:
        d, slug = _day(r), SLUGS.get(r.get("portid"))
        if d is None or not slug:
            continue
        a = acc.setdefault(slug, {}).setdefault(d[:7], {"days": 0, **{k: 0 for k, _ in SEGMENTS}})
        a["days"] += 1
        for k, f in SEGMENTS:
            v = r.get(f)
            a[k] += v if isinstance(v, (int, float)) else 0
    return {slug: [{"month": m, "days": a["days"], **{k: round(a[k] / a["days"], 1) for k, _ in SEGMENTS}}
                   for m, a in sorted(by.items()) if a["days"] >= 20]
            for slug, by in acc.items()}


def _merge_months(old, new, since):
    """Stored months before `since` (YYYY-MM) plus the recomputed months from `since` on."""
    return [m for m in (old or []) if m["month"] < since] + [m for m in (new or []) if m["month"] >= since]


def build_history(latest, stored=None):
    start = latest - timedelta(days=HISTORY_DAYS - 1)
    hist_pids = {pid for pid, slug in SLUGS.items() if slug in HISTORY_KEYS}
    map_pids = {pid for pid, slug in SLUGS.items() if slug in MAP_SLUGS}
    st = stored if isinstance(stored, dict) else {}
    try:
        st_end = date.fromisoformat(st.get("end") or "")
    except ValueError:
        st_end = None
    old_series = st.get("chokepoints") or {}
    old_monthly = dict(st.get("monthly") or {})
    if "panama" not in old_monthly and st.get("panama_monthly"):
        old_monthly["panama"] = st["panama_monthly"]
    # Incremental only from a complete stored file; otherwise the full archive.
    if st_end is not None and st_end > latest:
        raise RuntimeError(f"upstream newest day {latest} is older than the stored history end {st_end}")
    usable = (st_end is not None and st_end <= latest and (latest - st_end).days < HISTORY_DAYS
              and all(SLUGS[p] in old_series for p in hist_pids)
              and all(old_monthly.get(SLUGS[p]) for p in map_pids))
    if usable:
        # re-read the last OVERLAP_DAYS stored days and replace them: the newest days of a release get revised
        day_from = latest + timedelta(days=1) if st_end == latest else st_end - timedelta(days=OVERLAP_DAYS)
        last_full = min(old_monthly[SLUGS[p]][-1]["month"] for p in map_pids)
        y, m = int(last_full[:4]), int(last_full[5:7])
        month_from = date(y + (m == 12), m % 12 + 1, 1)   # first month not yet stored as complete
        month_from = min(month_from, date(day_from.year, day_from.month, 1))
    else:
        day_from, month_from = start, ARCHIVE_START
    rows = []
    end = latest
    if day_from <= latest:
        rows = _daily([(month_from, latest)], map_pids | hist_pids)
        if not rows and not usable:
            raise RuntimeError("daily layer returned 0 rows for the history window")
        present = [d for d in (_day(r) for r in rows if SLUGS.get(r.get("portid")) in HISTORY_KEYS)
                   if d and day_from.isoformat() <= d <= latest.isoformat()]
        if usable and not present:   # an incremental run with nothing at or after day_from: not "no change", a gap
            raise RuntimeError(f"no daily rows between {day_from} and {latest}; keeping the stored history")
        if present:
            end = date.fromisoformat(max(present))   # the newest day actually present, never an assumed one
    start = end - timedelta(days=HISTORY_DAYS - 1)
    # Daily series: stored days, plus the new ones, trimmed to the last HISTORY_DAYS.
    by_slug = {}
    if usable:
        for slug, sr in old_series.items():
            for i, d in enumerate(sr.get("dates") or []):
                by_slug.setdefault(slug, {})[d] = {k: sr[k][i] for k, _ in SEGMENTS}
    lo, hi = start.isoformat(), end.isoformat()
    for r in rows:
        d, slug = _day(r), SLUGS.get(r.get("portid"))
        if d is None or slug not in HISTORY_KEYS or not (max(lo, day_from.isoformat()) <= d <= hi):
            continue
        by_slug.setdefault(slug, {})[d] = {k: (int(r[f]) if isinstance(r.get(f), (int, float)) else None)
                                           for k, f in SEGMENTS}
    series = {}
    for slug in sorted(by_slug, key=HISTORY_KEYS.index):
        days = sorted(d for d in by_slug[slug] if lo <= d <= hi)
        series[slug] = {"dates": days, **{k: [by_slug[slug][d][k] for d in days] for k, _ in SEGMENTS}}
    # Monthly means: stored complete months, the rest recomputed from the rows just read.
    since = month_from.isoformat()[:7] if day_from <= latest else "9999-99"   # nothing new: keep every stored month
    fresh = _months_from_rows(rows)
    monthly = {}
    for pid, slug in SLUGS.items():
        if slug in MAP_SLUGS:
            merged = _merge_months(old_monthly.get(slug) if usable else None, fresh.get(slug), since)
            monthly[slug] = [{"month": r["month"], "days": r["days"], "total": r["total"], "dry_bulk": r["dry_bulk"]}
                             for r in merged]
    pan_old = st.get("panama_monthly") if usable else None
    panama = _merge_months(pan_old, fresh.get("panama"), since)
    if not panama:
        raise RuntimeError("no Panama months in the history window")
    return {"days": HISTORY_DAYS, "start": start.isoformat(), "end": end.isoformat(),
            "segments": [k for k, _ in SEGMENTS], "chokepoints": series,
            "panama_monthly": panama,
            "monthly": monthly}, {"incremental": usable, "rows_read": len(rows), "from": str(month_from),
                                  "served_by": dict(SERVED)}


def main_history():
    stored, smeta = _stored("portwatch_history.json")
    try:
        latest = _latest_date()
        hist, diag = build_history(latest, stored)
    except Exception as e:
        # Keep the last good file: a failed history pull must not blank a year
        # of observations. keep_last_good stamps the reason and raises, so
        # run_all's safe_run counts the failure and preserves what is on disk.
        print(f"[FAIL] PortWatch history: {e}")
        keep_last_good("portwatch_history.json", f"PortWatch history fetch failed: {e}")
    n = sum(len(s["dates"]) for s in hist["chokepoints"].values())
    write_json("portwatch_history.json", hist, source=SOURCE,
               meta={"fetch": diag},
               notes=(f"Daily transit counts (total, dry bulk, tanker, container) for "
                      f"{len(hist['chokepoints'])} chokepoints over the last {HISTORY_DAYS} days, "
                      "from the same PortWatch daily layer as portwatch.json. Counts are "
                      "vessel transits per calendar day as PortWatch publishes them; "
                      "no smoothing is applied here."))
    print(f"[OK] PortWatch history: {len(hist['chokepoints'])} chokepoints, {n} daily rows, "
          f"{hist['start']}..{hist['end']} | {'incremental' if diag['incremental'] else 'full'} "
          f"from {diag['from']}, {diag['rows_read']} rows read")
    return 0


def _reuse(stored, latest):
    """The stored rows when PortWatch has published nothing newer than them (only data_lag_days moves), else None."""
    if not isinstance(stored, dict) or len(stored) < 20:
        return None
    rows = [r for r in stored.values() if isinstance(r, dict)]
    if not rows or any(r.get("latest_date") != latest.isoformat() for r in rows):
        return None
    lag = (datetime.now(timezone.utc).date() - latest).days
    return {k: dict(r, data_lag_days=lag) for k, r in stored.items()}


def main():
    stored, smeta = _stored("portwatch.json")
    try:
        latest = _latest_date()
        out = _reuse(stored, latest)
        if out is not None:
            cur_start = latest - timedelta(days=WINDOW_DAYS - 1)
            base_end, base_start = latest.replace(year=latest.year - 1), cur_start.replace(year=cur_start.year - 1)
            lag = (datetime.now(timezone.utc).date() - latest).days
            where = f"(unchanged: PortWatch max(date) is still {latest}; no daily rows read)"
            fetch = {"rows_read": 0, "upstream_latest_date": latest.isoformat(), "reused_stored_rows": True,
                     "served_by": dict(SERVED)}
        else:
            known = {r.get("portwatch_id"): r.get("name") for r in (stored or {}).values()
                     if isinstance(r, dict) and r.get("portwatch_id") and r.get("name")}
            old_latest = max((r.get("latest_date") or "" for r in (stored or {}).values() if isinstance(r, dict)),
                             default="")
            if old_latest and latest.isoformat() < old_latest:
                raise RuntimeError(f"upstream newest day {latest} is older than the stored {old_latest}")
            out, latest, lag, cur_start, base_start, base_end, where = build(latest, known)
            fetch = {"upstream_latest_date": latest.isoformat(), "reused_stored_rows": False,
                     "served_by": dict(SERVED)}
    except Exception as e:
        print(f"[FAIL] PortWatch: {e}")
        keep_last_good("portwatch.json", f"PortWatch chokepoint fetch failed: {e}")

    counts = {}
    for row in out.values():
        counts[row["status"]] = counts.get(row["status"], 0) + 1
    print(f"[INFO] PortWatch: {len(out)} chokepoints | latest {latest} "
          f"(lag {lag}d) | window {WINDOW_DAYS}d | "
          + " ".join(f"{k}={v}" for k, v in sorted(counts.items())))
    print(f"  [where] {where}")

    print(f"  [ref] {'slug':<14} {'total/day':>9} {'base':>7} {'YoY%':>7} "
          f"{'dry_bulk':>8} {'db YoY%':>8}  status")
    for slug in REFERENCE:
        r = out.get(slug)
        if not r:
            print(f"  [ref] {slug:<14} MISSING FROM FEED")
            continue
        b = r["baseline_transits_per_day"] or {}
        print(f"  [ref] {slug:<14} {r['transits_per_day']['total']:>9.1f} "
              f"{b.get('total', 0):>7.1f} {r['yoy']['total_pct']:>7.1f} "
              f"{r['transits_per_day']['dry_bulk']:>8.1f} "
              f"{r['yoy']['dry_bulk_pct']:>8.1f}  {r['status']}")

    write_json(
        "portwatch.json", out,
        source=f"{SOURCE} (Daily_Chokepoints_Data, ArcGIS FeatureServer)",
        meta={"fetch": fetch},
        notes=(
            f"Daily AIS-derived transit counts for {len(out)} maritime chokepoints. "
            f"Each row is the mean transits/day over the {WINDOW_DAYS} days ending "
            f"{latest} ({cur_start}..{latest}), compared with the SAME calendar "
            f"window one year earlier ({base_start}..{base_end}) — a calendar "
            "baseline, not a rolling average, because shipping seasonality is real. "
            "PortWatch releases weekly (Tuesdays, 9 AM ET), each release ending the "
            f"previous Sunday; this run is {lag} days behind. "
            f"Status: collapsed = total down >={abs(COLLAPSE_PCT):.0f}% YoY; "
            f"disrupted = total down >={abs(DISRUPT_PCT):.0f}% or any of dry bulk / "
            f"tanker / container down >={abs(SEGMENT_PCT):.0f}%; else normal. "
            f"Chokepoints averaging under {MIN_BASELINE_PER_DAY:.0f} transits/day "
            "in the baseline are never flagged (percentage change on near-zero "
            "traffic is noise) and carry low_volume=true. "
            "Counts are transits, not tonnage or cargo value. "
            "Source: IMF PortWatch (portwatch.imf.org), redistributed with "
            "attribution under IMF terms."
        ),
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
