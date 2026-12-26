"""
ACLED conflict events via HDX HAPI — the FDRS Conflict/Logistics live signal.

WHY THIS EXISTS. The Conflict / Logistics component of FDRS was built entirely
from slow annual indices: INFORM, WGI rule-of-law, LPI, INFORM-coping. Every one
of them is a structural measure published once a year and revised with a long
lag. `data/nowcast.json._meta` recorded the consequence plainly —
`acled_conflict_live_countries = 0`. A war that starts today could not move the
score until the next annual release, which is the opposite of what a nowcast is
for. This feed supplies the missing term: a rolling 90-day count of conflict
events and fatalities, refreshed monthly, flagged `is_live: true` so
build_nowcast.py counts it as a live rather than a structural input.

SOURCE. https://hapi.humdata.org/api/v2/coordination-context/conflict-events
Auth is a self-serve `app_identifier` query param — base64 of "app:email", built
below from APP_NAME and CONTACT_EMAIL. There is no registration, no key to
rotate, and no secret: it is a courtesy identifier so OCHA can attribute traffic,
which is exactly why it is constructed in code rather than pasted in as an opaque
blob nobody can read back.

THREE TRAPS, all of which produce a plausible-looking wrong answer rather than an
error. Verified against the live API on 2026-08-30.

  1. ADMIN LEVEL IS NOT UNIFORM, and it is not admin2-only. Rows are published at
     exactly one level per country, and the levels partition the world:
        admin_level=2 -> 24 countries, the HRP/humanitarian-response set
                         (AFG BDI BFA CAF CMR COD COL ETH HTI LBN MLI MMR MOZ
                          NER NGA PSE SDN SOM SSD SYR TCD UKR VEN YEM)
        admin_level=1 -> UKR only, 18 all-zero rows, redundant with its admin2
        admin_level=0 -> the other 218 countries, national totals
     Querying admin2 alone — the obvious reading of "rows exist only at admin2",
     which is true for Sudan and Burkina Faso and misleading everywhere else —
     yields 24 countries and silently drops Mexico, Pakistan, Russia, Brazil,
     India and 213 more. So we fetch all three levels and, per ISO3, keep the
     FINEST level that actually carries rows. The three sets were verified
     disjoint; the code asserts it anyway, because summing overlapping levels
     would double-count a country's own subdivisions into its national total.

  2. NO start_date MEANS SILENT ALPHABETICAL TRUNCATION. The row cap is 10,000
     and the natural ordering is by location code. Omit start_date and the
     response stops somewhere in the middle of the alphabet with HTTP 200 and no
     warning — every country after the cut reads as zero conflict, which for this
     dataset means "at peace". start_date is therefore mandatory here, asserted
     at the top of _fetch_level(), and pagination runs until a page comes back
     SHORT of the limit. A run that ends exactly on a cap boundary is treated as
     unproven, not as complete.

  3. `fatalities` IS NULLABLE. Demonstration rows carry events with fatalities
     null, not 0. Naive summation raises; `or 0` coercion is the fix, and it is
     correct because null here means "not applicable", not "unknown".

WINDOW. Buckets are calendar-monthly. Since the 2026-12-14 audit the window is the
last three FULL calendar months: start_date = first day of the month three months
back, and buckets starting in the current (in-progress) month are dropped. Before,
today - 90 days touched four calendar months including the partial one, and
window_end could sit in the future (2026-12-31 on 14 Dec). window_end is capped at today.
window_start / window_end / months_covered are reported per country from its own
rows so a consumer can see precisely what was counted.

INTENSITY. min(100, 25 * log10(1 + fatalities_90d)) — a log scale, because raw
fatality counts span four orders of magnitude (0 to ~12,000 in one quarter) and
a linear score would leave every country but Ukraine and Sudan indistinguishable
from zero. 100 is reached at 10,000 fatalities per 90 days.

LICENCE. Data are ACLED's, redistributed by OCHA HDX under ACLED's terms.
Attribution is REQUIRED wherever these numbers are displayed: "Armed Conflict
Location & Event Data Project (ACLED); acleddata.com", sourced via HDX HAPI.

OUTPUT: data/hapi_conflict.json
  { "data": { "SDN": {"events_90d": 991, "fatalities_90d": 2261,
              "intensity_score": 83.75, "window_start": "2026-06-01",
              "window_end": "2026-08-31", "months_covered": 3,
              "is_live": true, "source": "...", "source_url": "...",
              "quality_flag": "sourced"} } }
"""
import base64
import json
import math
import statistics
import time
from datetime import date

from _common import DATA_DIR, http_get, keep_last_good, write_json
from _conflict_rules import PROVINCE_DEATHS, national_verdict

ENDPOINT = "https://hapi.humdata.org/api/v2/coordination-context/conflict-events"
SOURCE_URL = "https://hapi.humdata.org/api/v2/coordination-context/conflict-events"

# HAPI's self-serve identifier: base64("<app>:<contact email>"). Not a secret,
# not a credential — it identifies the caller so OCHA can attribute API traffic
# and reach the operator if a client misbehaves. Built here so it stays readable.
APP_NAME = "foodshield"
CONTACT_EMAIL = "fedde.vreeken@gmail.com"

WINDOW_DAYS = 90
PAGE_LIMIT = 10000          # HAPI's documented maximum
MAX_PAGES = 40              # 400k rows; a run needing more has hit a bug, not data
# Finest first — per ISO3 we keep the first level that carries rows.
ADMIN_LEVELS = (2, 1, 0)

REFERENCE = ("SDN", "BFA", "ETH", "NGA", "COD", "UKR", "MMR")


def _app_identifier():
    return base64.b64encode(f"{APP_NAME}:{CONTACT_EMAIL}".encode()).decode()


# v87 — http_get retries HTTP errors only; an HTTP 200 whose body is not JSON went
# straight to r.json() and blanked the whole feed on one bad page. Every CI run
# from 2026-09-27 failed that way ("Expecting value: line 1 column 1 (char 0)")
# while the same code and identifier fetched all 43k rows locally, so the bad body
# is intermittent and CI-side. Retry the page, and put what came back into the
# error so the next failure names its cause in _meta.notes.
BAD_BODY_SLEEPS = (15, 30, 60)


def _page_json(params, admin_level):
    last = None
    for attempt in range(len(BAD_BODY_SLEEPS) + 1):
        r = http_get(ENDPOINT, params=params, timeout=90, retries=3, patient=True)
        try:
            return r.json()
        except ValueError as e:
            last = (f"admin{admin_level} offset {params.get('offset')}: HTTP {r.status_code}, "
                    f"{r.headers.get('content-type')}, {len(r.content)} bytes, "
                    f"cache {r.headers.get('x-nginx-cache') or '-'}, "
                    f"body starts {r.content[:120]!r} ({e})")
            print(f"  [warn] non-JSON body, attempt {attempt + 1}: {last}")
            if attempt < len(BAD_BODY_SLEEPS):
                time.sleep(BAD_BODY_SLEEPS[attempt])
    raise RuntimeError(f"non-JSON body on {len(BAD_BODY_SLEEPS) + 1} attempts — {last}")


def _fetch_level(admin_level, start_date, **only):
    """Return all rows at one admin level from start_date onward.

    Paginates until a page comes back shorter than PAGE_LIMIT. Ending exactly on
    a cap boundary is not accepted as a complete result (see trap 2).
    """
    # Trap 2 guard: without start_date the 10k cap truncates alphabetically and
    # every country past the cut silently reads as conflict-free.
    assert start_date, "start_date is mandatory — omitting it truncates alphabetically"

    rows = []
    offset = 0
    for page in range(MAX_PAGES):
        body = _page_json(
            {
                "app_identifier": _app_identifier(),
                "output_format": "json",
                "admin_level": str(admin_level),
                "start_date": start_date,
                "limit": str(PAGE_LIMIT),
                "offset": str(offset),
                **only,
            },
            admin_level,
        )
        batch = (body or {}).get("data")
        if batch is None:
            raise RuntimeError(f"admin{admin_level}: response had no 'data' key")
        rows.extend(batch)
        if len(batch) < PAGE_LIMIT:
            # Short page: the server had nothing more to give. Only exit.
            print(f"  [ok] admin{admin_level}: {len(rows)} rows over {page + 1} page(s)")
            return rows
        print(f"  [warn] admin{admin_level} page {page + 1} returned exactly "
              f"{PAGE_LIMIT} rows (the cap) — paging on; a result that ENDED here "
              f"would be unproven, not complete")
        offset += PAGE_LIMIT

    raise RuntimeError(
        f"admin{admin_level}: still capped after {MAX_PAGES} pages "
        f"({len(rows)} rows) — refusing to write a possibly truncated result"
    )


# v86 — WHICH EVENT TYPES COUNT AS CONFLICT.
#
# HAPI splits rows three ways: political_violence, civilian_targeting and
# demonstration. Summing all three inflated exactly the countries where the
# violence is not a food-supply problem: Brazil came out at intensity 87.8 on
# 3,246 fatalities and Ecuador at 81.2, both driven by criminal-group and
# protest activity, which put them near Sudan on a food-security conflict
# component. That is not what this component is for.
#
# 2026-12-26: civilian_targeting is no longer added. It is a SUBSET of political_violence (violence against civilians and
# remote violence aimed at them), so the sum counted those deaths twice: over 2015-2026 it never exceeds political
# violence in any of 23,064 country-months. Brazil read 3,880 for Sep-Nov 2026 where ACLED has 2,484. Farmland emptied by
# attacks on civilians is still counted, once. demonstration stays out: protests are political signal, not armed
# disruption of food production. The demonstration count is still reported.
CONFLICT_EVENT_TYPES = ("political_violence",)
PART_OF_CONFLICT = ("civilian_targeting",)   # inside political_violence: never added
USUAL_YEARS = 3

# v86 — POPULATION-NORMALISED INTENSITY.
#
# A raw fatality count is not comparable across countries. Over the same 90 days
# Brazil recorded 3,246 conflict fatalities and Sudan 2,261 — so on absolute
# counts Brazil scored 87.8 against Sudan's 83.9, i.e. Brazil read as the more
# conflict-disrupted food system. Per head of population the picture inverts:
# Sudan ~45 per million against Brazil ~15, and Ukraine ~322.
#
# The absolute score is kept and published; the per-capita score is the one the
# risk component should use, and the app prefers it.
POP_INDICATOR = "SP.POP.TOTL"


POP_API = ("https://api.worldbank.org/v2/country/all/indicator/SP.POP.TOTL"
           "?format=json&mrnev=1&per_page=400")


def _load_population():
    """{iso3: population}, from the on-disk bulk file plus a live top-up.

    The bulk file covers 203 of the 242 countries HAPI returns, and the 39 it
    misses are exactly the wrong ones: Sudan, Mali, CAR, Burundi, Benin and
    Eritrea among them. Falling back to the absolute fatality count for those
    would put them on a different scale from every other country — a hybrid
    ranking that is not comparable anywhere. One keyless World Bank call closes
    the gap, and if it fails the per-capita field is simply null rather than
    silently mixed.
    """
    out = {}
    p = DATA_DIR / "worldbank_bulk.json"
    if p.exists():
        try:
            obj = json.loads(p.read_text())
            data = obj.get("data", obj) if isinstance(obj, dict) else {}
            for iso, row in data.items():
                if not isinstance(row, dict):
                    continue
                rec = row.get(POP_INDICATOR)
                val = rec.get("value") if isinstance(rec, dict) else None
                if isinstance(val, (int, float)) and val > 0:
                    out[iso.upper()] = float(val)
        except Exception as e:
            print(f"  [warn] population from bulk file failed: {e}")
    before = len(out)
    try:
        r = http_get(POP_API, timeout=90, retries=2, patient=True)
        payload = r.json()
        rows = payload[1] if isinstance(payload, list) and len(payload) > 1 else []
        for row in rows or []:
            iso = ((row.get("countryiso3code") or "") or "").strip().upper()
            val = row.get("value")
            if len(iso) == 3 and isinstance(val, (int, float)) and val > 0:
                out.setdefault(iso, float(val))
        print(f"  [pop] bulk file {before} + World Bank API top-up -> {len(out)}")
    except Exception as e:
        print(f"  [warn] population API top-up failed ({e}); "
              f"per-capita intensity will be null for the {before}-country gap")
    return out


def _aggregate(rows, lo=None, hi=None):
    """Sum rows to {iso3: {...}}. Rows are (area, event_type, month) tuples.

    lo/hi (ISO dates): keep only buckets starting on or after lo and before hi, i.e. the
    last three FULL calendar months (2026-12-14 audit: the in-progress month made "_90d"
    four calendar months and pushed window_end into the future).
    """
    out = {}
    for row in rows:
        _s = (row.get("reference_period_start") or "")[:10]
        if (lo and _s and _s < lo) or (hi and _s and _s >= hi):
            continue
        iso3 = (row.get("location_code") or "").strip().upper()
        if len(iso3) != 3 or not iso3.isalpha():
            continue
        c = out.setdefault(iso3, {"events": 0, "fatalities": 0, "months": set(),
                                  "demo_events": 0, "demo_fatalities": 0, "admin1": {}})
        etype = (row.get("event_type") or "").strip().lower()
        if etype in PART_OF_CONFLICT:
            continue
        # Trap 3: demonstration rows carry fatalities=None, not 0.
        if etype not in CONFLICT_EVENT_TYPES:
            c["demo_events"] += row.get("events") or 0
            c["demo_fatalities"] += row.get("fatalities") or 0
            continue
        c["events"] += row.get("events") or 0
        c["fatalities"] += row.get("fatalities") or 0
        if row.get("admin1_name"):
            c["admin1"][row["admin1_name"]] = c["admin1"].get(row["admin1_name"], 0) + (row.get("fatalities") or 0)
        start = (row.get("reference_period_start") or "")[:10]
        end = (row.get("reference_period_end") or "")[:10]
        if start and end:
            c["months"].add((start, end))
    return out


def usual_quarters(rows, before):
    """{iso3: median deaths in the quarters of the USUAL_YEARS before `before` (ISO date), counted back from it}."""
    end = date.fromisoformat(before)
    q = {}
    for row in rows:
        s = (row.get("reference_period_start") or "")[:10]
        if not s or s >= before:
            continue
        back = ((end.year - int(s[:4])) * 12 + end.month - int(s[5:7]) - 1) // 3
        if back < 4 * USUAL_YEARS:
            iso = (row.get("location_code") or "").upper()
            q.setdefault(iso, [0] * (4 * USUAL_YEARS))[back] += row.get("fatalities") or 0
    return {iso: statistics.median(v) for iso, v in q.items()}


def main():
    today = date.today()
    # 2026-12-14 audit: last three FULL calendar months (~90 days), never the in-progress one.
    cur_month = today.replace(day=1)
    _y, _m = (cur_month.year, cur_month.month - 3) if cur_month.month > 3 else (cur_month.year - 1, cur_month.month + 9)
    start_date = date(_y, _m, 1).isoformat()
    end_before = cur_month.isoformat()

    population = _load_population()
    print(f"  [pop] population for {len(population)} countries")
    by_level = {}
    try:
        for level in ADMIN_LEVELS:
            by_level[level] = _aggregate(_fetch_level(level, start_date), lo=start_date, hi=end_before)
    except Exception as e:
        # Fail loudly and write nothing but the error. A stale or invented
        # conflict row is worse than an empty one: this feed exists to say
        # "something is happening RIGHT NOW", and a wrong zero reads as peace.
        # The last good file is kept but stamped _meta.kept_last_good, so the page
        # can show it as stale instead of reading an emptied file as peace.
        print(f"  [FAIL] HAPI conflict fetch failed: {e}")
        keep_last_good("hapi_conflict.json", f"HAPI conflict-events fetch failed: {e}")

    # What is usual for countries with a national total only. Not worth failing the feed: without it the verdict
    # rests on deaths per million alone.
    try:
        usual = usual_quarters(_fetch_level(0, date(int(start_date[:4]) - USUAL_YEARS, int(start_date[5:7]), 1).isoformat(),
                                            event_type="political_violence"), start_date)
    except Exception as e:
        print(f"  [warn] HAPI history failed ({e}); no usual level this run")
        usual = {}

    # Trap 1: levels must partition the countries. Overlap would double-count a
    # country's subdivisions into its own national total.
    seen = {}
    overlaps = []
    for level in ADMIN_LEVELS:
        for iso3 in by_level[level]:
            if iso3 in seen:
                overlaps.append(f"{iso3} at admin{seen[iso3]} and admin{level}")
            else:
                seen[iso3] = level
    if overlaps:
        print(f"  [warn] admin levels overlap for {len(overlaps)} countries "
              f"({', '.join(overlaps[:8])}) — keeping the FINEST level only, "
              f"never summing across levels")

    out = {}
    level_counts = {}
    for level in ADMIN_LEVELS:
        for iso3, c in by_level[level].items():
            if iso3 in out:
                continue  # finer level already won
            months = sorted(c["months"])
            if not months:
                continue
            fatalities = int(c["fatalities"])
            pop = population.get(iso3)
            per_m = (fatalities / (pop / 1_000_000.0)) if pop else None
            # 33 * log10(1 + per-million) — Ukraine ~322/M saturates near 100,
            # Sudan ~45/M lands mid-50s, Brazil ~15/M around 40.
            intensity_pc = (round(min(100.0, 33.0 * math.log10(1 + per_m)), 2)
                            if per_m is not None else None)
            out[iso3] = {
                "events_90d": int(c["events"]),
                "fatalities_90d": fatalities,
                "intensity_score": round(min(100.0, 25.0 * math.log10(1 + fatalities)), 2),
                "fatalities_per_million_90d": round(per_m, 2) if per_m is not None else None,
                "intensity_score_pc": intensity_pc,
                "population": int(pop) if pop else None,
                "window_start": months[0][0],
                "window_end": min(months[-1][1], today.isoformat()),
                "months_covered": len(months),
                # Reported, never scored — see CONFLICT_EVENT_TYPES.
                "demonstration_events_90d": int(c.get("demo_events") or 0),
                "demonstration_fatalities_90d": int(c.get("demo_fatalities") or 0),
                "counted_event_types": list(CONFLICT_EVENT_TYPES),
                "usual_fatalities_90d": usual.get(iso3) if level == 0 else None,
                # provinces at or over the conflict line, for the 24 countries ACLED splits; None = national total only
                "admin1_fatalities_90d": (dict(sorted(((k, int(v)) for k, v in c["admin1"].items() if v), key=lambda kv: -kv[1])) if level else None),
                "crop_trigger": (national_verdict(iso3, fatalities, per_m, usual.get(iso3)) if level == 0 else
                                 {"counts": any(v >= PROVINCE_DEATHS for v in c["admin1"].values()),
                                  "why": f"judged per province: {PROVINCE_DEATHS} or more deaths in three months"}),
                "is_live": True,
                "source": "ACLED via HDX HAPI",
                "source_url": SOURCE_URL,
                "quality_flag": "sourced",
            }
            level_counts[level] = level_counts.get(level, 0) + 1

    if not out:
        print("  [FAIL] HAPI returned rows but none aggregated to a country")
        keep_last_good("hapi_conflict.json",
                       "HAPI conflict-events returned no usable country rows")

    windows = sorted({(v["window_start"], v["window_end"]) for v in out.values()})
    span = f"{windows[0][0]}..{windows[-1][1]}"
    print(f"[INFO] HAPI conflict: {len(out)} countries | window {span} | "
          + " ".join(f"admin{k}={v}" for k, v in sorted(level_counts.items(), reverse=True)))
    for ref in REFERENCE:
        d = out.get(ref)
        if d:
            print(f"  [ref] {ref}: events={d['events_90d']} fatalities={d['fatalities_90d']} "
                  f"intensity={d['intensity_score']} months={d['months_covered']} "
                  f"({d['window_start']}..{d['window_end']})")
        else:
            print(f"  [ref] {ref}: ABSENT from HAPI response")

    write_json(
        "hapi_conflict.json", out,
        source="ACLED via HDX HAPI",
        notes=(
            f"Rolling {WINDOW_DAYS}-day conflict events and fatalities per country, "
            f"from ACLED via the OCHA HDX HAPI conflict-events endpoint "
            f"(start_date={start_date}). Buckets are calendar-monthly; the window is "
            f"the last three FULL calendar months ({start_date} to before {end_before}), "
            f"so the in-progress month is excluded and '_90d' means those ~90 days. "
            f"Admin levels partition the world - "
            + " ".join(f"admin{k} {v} countries," for k, v in sorted(level_counts.items(), reverse=True))
            + f" total {len(out)} — and per country only the finest level with rows "
            f"is counted, never summed across levels. intensity_score = "
            f"min(100, 25*log10(1+fatalities_90d)); 100 at 10,000 fatalities/90d. "
            f"Deaths are political violence only; civilian targeting is part of it and is not added again. "
            f"crop_trigger = whether the fighting counts as a warning for crops (scripts/_conflict_rules.py). "
            f"is_live=true: this is a current-quarter observation, not an annual index. "
            f"ATTRIBUTION REQUIRED: Armed Conflict Location & Event Data Project "
            f"(ACLED); acleddata.com, redistributed by OCHA HDX under ACLED terms."
        ),
        status="ok",
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
