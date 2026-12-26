"""
Open-Meteo Flood API — river-discharge anomalies on major rivers in flood-prone countries.

No API key required.
Endpoint: https://flood-api.open-meteo.com/v1/flood

For each gauge point, fetches past-30-day daily river discharge (m³/s, GloFAS model) and computes:
  - discharge_7d_m3s and discharge_30d_m3s (calendar-day windows ending on data_date, the last past day)
  - discharge_anomaly_pct (7d vs 30d; null when off_channel)
  - flood_flag: the highest day of the last 7 reached the point's 5-year flood level (see below)

FLOOD LEVEL (2026-12-26). The flag used to mean "7-day mean 75% above the 30-day mean". That is a rise, not a flood: replayed
over 1997-2025 it fired in all 29 years at Kotri, Cagayan, Solo and other monsoon rivers, when the rains begin, not
once in the Ganges flood of July-October 1998, and at Kotri in 2022 in June-July but not at the August-September peak. Now the flow is compared with the river's own history in the
same model: GloFAS warns on return periods of 2, 5 and 20 years (Copernicus EMS, GloFAS flood thresholds), fitted here the
same way (Gumbel, L-moments) on the yearly highest day of 1997-2020 at each point (the series starts in 1997). 5 years is used because a 2-year flow is
about bank-full and comes every other year. data/ref/river_flood_levels.json holds the levels and each month's median flow;
`python3 refresh_openmeteo_flood.py --levels` rebuilds it (30 long requests; only needed when a point is added or moved).

Output: data/openmeteo_flood.json
  {
    iso3: {
      "river": <name>, "lat": <deg>, "lon": <deg>, "data_date": <YYYY-MM-DD>,
      "discharge_7d_m3s": <mean>, "discharge_30d_m3s": <mean>,
      "series": [30 daily m³/s, oldest first, null for a missing day],
      "discharge_anomaly_pct": <%|null>, "pct_of_usual": <%|null>, "flood_flag": <bool>, "return_period_years": <2|5|20|null>,
      "off_channel": <bool: 30-day mean under 20 m³/s>,
    }
  }

Coverage: 30 flood-vulnerable countries chosen for food-system exposure.
"""
import _hazard_ladder as HL
from _common import DATA_DIR, UA, keep_last_good, step_budget_s, write_json
from datetime import date, datetime, timedelta, timezone
import json
import math
import statistics
import sys
import time

import requests

URL = "https://flood-api.open-meteo.com/v1/flood"

# (iso3, river_name, lat, lon) — coordinates near major downstream gauging points.
# 2026-12-15: re-snapped to the GloFAS main channel. Most points sat on small side cells (Yangtze at Wuhan read 12 m3/s,
# the Mississippi 1 m3/s). Each point moved to the cell with the largest 30-day mean discharge within 0.25 deg of the old
# point (0.5 deg for Patna, Irrawaddy, Mekong delta, Chao Phraya, Zambezi), checked against known flows: Mississippi
# about 10,000 m3/s, Yangtze at Wuhan about 16,000, Parana about 25,000.
# 2026-12-20: the last three re-snapped to the GloFAS cell centre (0.05 deg grid, centres at .025/.075) with the largest
# 30-day mean discharge within about 10 km of the named gauge or town (the script has no upstream-area layer; on these
# reaches the largest discharge is the main stem):
#   Amazon (Manaus)  -3.10, -60.00 (2.8 m3/s, a side cell)  -> -3.125, -59.925, the Amazon just below the Negro-Solimoes
#                    confluence, about 10 km east of Manaus: about 54,700 m3/s in Dec 2026.
#   Shire            -16.05, 35.13 (0.3 m3/s, ~35 km east of the river) -> -16.075, 34.775, the Shire at the Chikwawa
#                    gauge (-16.03, 34.80): about 1,600 m3/s.
#   Mangoky          -21.42, 43.66 (~40 km north of the river) -> -21.825, 44.025, the Mangoky at the Banian gauge
#                    (-21.9, 44.02, RivDIS/PANGAEA): about 17 m3/s at the end of the dry season. This is the main
#                    channel (every cell along the lower Mangoky reads 16-22 m3/s now), so it is still hidden under 20.
RIVER_GAUGES = [
    ("BGD", "Ganges/Padma",   23.60, 90.00),
    ("PAK", "Indus",           25.15, 68.25),
    ("IND", "Ganges (below Patna)", 25.45, 85.60),
    ("MMR", "Irrawaddy",       21.95, 96.00),
    ("VNM", "Mekong delta",    9.95, 105.85),
    ("KHM", "Mekong (Phnom Penh)", 11.40, 105.17),
    ("LAO", "Mekong (Vientiane)",  17.97, 102.85),
    ("THA", "Chao Phraya",     13.50, 100.55),
    ("CHN", "Yangtze (Wuhan)", 30.58, 114.55),
    ("SDN", "Nile (Khartoum)", 15.75, 32.50),
    ("EGY", "Nile (Cairo)",    30.20, 31.00),
    ("ETH", "Blue Nile (Bahir Dar)", 11.49, 37.59),
    ("SSD", "White Nile (Juba)",     4.75, 31.53),
    ("MOZ", "Zambezi",         -18.05, 35.52),
    ("ZMB", "Zambezi (Victoria Falls)", -17.82, 25.60),
    ("NGA", "Niger (Niamey downstream)", 8.85, 5.55),
    ("NER", "Niger (Niamey)",  13.51, 2.01),
    ("MLI", "Niger (Mopti)",   14.75, -4.15),
    ("USA", "Mississippi (Baton Rouge)", 30.70, -91.43),
    ("BRA", "Amazon (Manaus)", -3.125, -59.925),
    ("PER", "Amazon (Iquitos)", -3.65, -73.25),
    ("COL", "Magdalena",       4.40, -74.85),
    ("ARG", "Paraná",          -27.35, -58.73),
    ("PRY", "Paraguay",        -25.30, -57.73),
    ("VEN", "Orinoco",         8.52, -62.54),
    ("HTI", "Artibonite",      19.17, -72.75),
    ("PHL", "Cagayan",         17.87, 121.62),
    ("IDN", "Solo",            -7.50, 112.25),
    ("MWI", "Shire (Chikwawa)", -16.075, 34.775),
    ("MDG", "Mangoky (Banian)", -21.825, 44.025),
]


LEVELS = DATA_DIR / "ref" / "river_flood_levels.json"
FLOOD_YEARS = 5


def return_level(yearly_max, years):
    """Flow reached on average once in `years` years: Gumbel fitted with L-moments, as GloFAS does."""
    x = sorted(yearly_max)
    n = len(x)
    b0, b1 = sum(x) / n, sum(i * v for i, v in enumerate(x)) / (n * (n - 1))
    scale = (2 * b1 - b0) / math.log(2)
    return b0 - 0.5772157 * scale - scale * math.log(-math.log(1 - 1 / years))


def levels_from(days, flows):
    """{"rl2", "rl5", "rl20", "month_median": [12]} from daily flows of 1997-2020."""
    top, month = {}, {}
    for d, v in zip(days, flows):
        if isinstance(v, (int, float)) and "1997" <= d[:4] <= "2020":
            top[d[:4]] = max(top.get(d[:4], 0), v)
            month.setdefault(int(d[5:7]), []).append(v)
    if len(top) < 20 or len(month) < 12:
        raise RuntimeError(f"only {len(top)} years of history")
    return {**{f"rl{t}": round(return_level(top.values(), t), 1) for t in (2, 5, 20)},
            "month_median": [round(statistics.median(month[m]), 1) for m in range(1, 13)]}


def build_levels():
    out = {}
    for iso, river, lat, lon in RIVER_GAUGES:
        r = requests.get(URL, params={"latitude": lat, "longitude": lon, "daily": "river_discharge", "start_date": "1997-01-01",
                                      "end_date": "2020-12-31"}, headers={"User-Agent": UA}, timeout=120)
        r.raise_for_status()
        d = r.json()["daily"]
        out[f"{lat},{lon}"] = {"iso": iso, "river": river, **levels_from(d["time"], d["river_discharge"])}
        time.sleep(3)
    LEVELS.write_text(json.dumps({"_meta": {"source": "GloFAS v4 reanalysis via Open-Meteo Flood API, 1997-2020, m3/s",
                                            "method": "Gumbel (L-moments) on the yearly highest day; month_median = median daily flow of the month"},
                                  "points": out}, indent=1))


def load_levels():
    try:
        return json.loads(LEVELS.read_text())["points"]
    except (OSError, ValueError, KeyError) as e:
        print(f"  [warn] river flood levels unreadable ({e}): no flood flags this run")
        return {}


def _prev_count(filename):
    """Entries in the last good data/<filename> payload (0 if absent or unreadable)."""
    try:
        return len(json.loads((DATA_DIR / filename).read_text()).get("data") or {})
    except Exception:
        return 0


class _ApiLimit(RuntimeError):
    """Open-Meteo answered with its hourly or daily request limit: the rest of the run would fail the same way."""


# 2026-12-21: 6 of 30 points (ETH, IDN, MOZ, PHL, SSD, VEN: scattered through the list, and all answer 200 with a full
# 31-day series when fetched alone) failed in the cron run and the log kept no reason. They are transient failures, not
# bad coordinates. The old loop made 30 single-point requests, each with one retry after a 1 s sleep, which does not
# ride out the per-minute limit (600 weighted calls per 60 s, shared by every Open-Meteo feed that runs from the same
# runner address). Now: 10 points per request, a retry schedule that honours Retry-After and the minute window, a
# per-point fallback for a batch that still fails, and the reason of every failed point in _meta.failed_reasons.
BATCH = 10                      # points per request: 3 calls instead of 30 (cost 10 each of the 600 per minute)
ATTEMPTS = 4                    # tries per request
BACKOFF_S = (5, 15, 45)         # sleep before try 2, 3, 4 when the server gives no Retry-After
MAX_WAIT_S = 65                 # never sleep longer than one rate-limit window
SOFT_BUDGET_S = 210             # the whole run, retries and waits included; run_all.STEP_TIMEOUTS gives this step 240 s


class _OutOfTime(RuntimeError):
    """The run's own deadline came before the answer."""


def _wait_for(r, attempt):
    """Seconds to sleep before the next try: Retry-After if the server sent one, else the backoff schedule."""
    try:
        if r is not None and r.headers.get("Retry-After"):
            return min(MAX_WAIT_S, max(1, int(float(r.headers["Retry-After"]))))
    except (TypeError, ValueError):
        pass
    return min(MAX_WAIT_S, BACKOFF_S[min(attempt, len(BACKOFF_S) - 1)])


def _request(points, deadline):
    """One GET for len(points) gauge points -> list of per-point JSON objects, in request order.

    Retries 429, 5xx, timeouts and connection errors with backoff, all inside `deadline` (epoch seconds): no request
    or wait runs past it (_OutOfTime). Raises _ApiLimit for an hourly or daily limit and RuntimeError(reason) with
    the real HTTP status / API reason once the tries are used up (or at once for a 4xx that retrying cannot fix).
    """
    params = {
        "latitude": ",".join(str(p[2]) for p in points),
        "longitude": ",".join(str(p[3]) for p in points),
        "daily": "river_discharge",
        "past_days": 30,
        "forecast_days": 1,
    }
    last = "no attempt"
    for attempt in range(ATTEMPTS):
        r = None
        left = deadline - time.time()
        if left < 5:
            raise _OutOfTime(f"time budget used up ({last})" if attempt else "time budget used up")
        try:
            r = requests.get(URL, params=params, headers={"User-Agent": UA, "Accept": "application/json"},
                             timeout=min(30, left))
            try:
                body = r.json()
            except ValueError:
                body = None
            reason = str(body.get("reason") or "") if isinstance(body, dict) and body.get("error") else ""
            if r.status_code == 200 and not reason:
                if isinstance(body, dict):
                    body = [body]            # one point comes back as an object, several as a list
                if not isinstance(body, list) or len(body) != len(points):
                    raise RuntimeError(f"expected {len(points)} point(s) in the answer, got "
                                       f"{len(body) if isinstance(body, list) else type(body).__name__}")
                return body
            last = f"HTTP {r.status_code}" + (f": {reason}" if reason else "")
            low = reason.lower()
            if "limit" in low and ("hourly" in low or "daily" in low):
                raise _ApiLimit(last)
            if r.status_code < 500 and r.status_code != 429 and "minutely" not in low:
                raise RuntimeError(last)     # 400 etc.: the request itself is wrong, retrying cannot help
        except (requests.RequestException, ValueError) as e:
            last = f"{type(e).__name__}: {str(e)[:120]}"
        if attempt < ATTEMPTS - 1:
            wait = min(_wait_for(r, attempt), max(0.0, deadline - time.time()))
            print(f"  [retry] {last}; waiting {wait:.0f}s (try {attempt + 2} of {ATTEMPTS})")
            time.sleep(wait)
    raise RuntimeError(f"{last} after {ATTEMPTS} tries")


def _window(pairs, last, days):
    """Values whose date falls in the `days` calendar days ending on `last` (ISO dates), oldest first."""
    lo = (date.fromisoformat(last) - timedelta(days=days - 1)).isoformat()
    return [(t, v) for t, v in pairs if lo <= t <= last]


def _point(iso3, river, lat, lon, j, today, levels=None):
    """The published row for one gauge from its API answer; RuntimeError(reason) when the answer is unusable."""
    if isinstance(j, dict) and j.get("error"):          # a per-point error body keeps its own reason
        raise RuntimeError(str(j.get("reason") or "error body from Open-Meteo")[:160])
    daily = (j or {}).get("daily") or {}
    pairs = [(t, v) for t, v in zip(daily.get("time") or [], daily.get("river_discharge") or [])
             if isinstance(v, (int, float)) and isinstance(t, str) and t < today.isoformat()]
    if not pairs:
        raise RuntimeError("no daily values")
    last = pairs[-1][0]
    if (today - date.fromisoformat(last)).days > 3:
        raise RuntimeError(f"newest value is {last}, more than 3 days old")
    # Windows by calendar date, not by position, so a gap cannot stretch the "7 days" (2026-12-15).
    w7, w30 = _window(pairs, last, 7), _window(pairs, last, 30)
    if len(w7) < 5 or len(w30) < 20:
        raise RuntimeError(f"too many missing days ({len(w7)}/7, {len(w30)}/30)")
    d7 = sum(v for _, v in w7) / len(w7)
    d30 = sum(v for _, v in w30) / len(w30)
    # A point on a side channel reads a few m3/s while the named river carries thousands (2026-12-15: the old
    # Yangtze point read 12): it is published as off_channel with no anomaly and no flag, so no reader takes
    # its % change for the river's.
    off = d30 < 20
    anom = round((d7 - d30) / d30 * 100, 1) if d30 > 0 and not off else None
    lv = (levels or {}).get(f"{lat},{lon}") or {}
    peak = max(v for _, v in w7)
    usual = (lv.get("month_median") or [None] * 12)[int(last[5:7]) - 1]
    over = [t for t in (2, 5, 20) if lv.get(f"rl{t}") and peak >= lv[f"rl{t}"] and not off]
    by_day = dict(w30)
    grid = [(date.fromisoformat(last) - timedelta(days=29 - i)).isoformat() for i in range(30)]
    return {
        "river": river,
        "lat": lat,   # gauge point, so the satellite map can draw it (2026-12-15)
        "lon": lon,
        "data_date": last,
        "discharge_7d_m3s": round(d7, 1),
        "discharge_30d_m3s": round(d30, 1),
        # daily m3/s on a fixed 30-day grid ending on data_date, oldest first, null for a missing day (sparkline)
        "series": [round(by_day[t], 1) if t in by_day else None for t in grid],
        "discharge_anomaly_pct": anom,
        "peak_7d_m3s": round(peak, 1),
        "usual_month_m3s": usual,
        "pct_of_usual": round(100 * d7 / usual) if usual and not off else None,
        "flood_level_m3s": lv.get("rl5"),
        "return_period_years": over[-1] if over else None,   # highest of 2, 5, 20 that the last 7 days reached
        "ladder": HL.river(over[-1] if over else None),
        "flood_flag": bool(over and over[-1] >= FLOOD_YEARS),   # None of the levels known: no flag
        "off_channel": off,
    }


def _take(group, answers, today, out, failed, levels=None):
    """Fold one request's per-point answers (or one shared error string) into out / failed."""
    for g, ans in zip(group, answers):
        try:
            if isinstance(ans, str):
                raise RuntimeError(ans)
            out[g[0]] = _point(*g, ans, today, levels)
        except Exception as e:
            print(f"  [warn] {g[0]}/{g[1]} skipped: {e}")
            failed[g[0]] = str(e)[:160]


def main():
    out, failed, levels = {}, {}, load_levels()
    if not levels:
        keep_last_good("openmeteo_flood.json", "river flood levels unreadable: without them every gauge would read as no flood")
    # One cut-off for the whole run: forecast_days=1 adds today, which is a forecast and is dropped (2026-12-15).
    today = datetime.now(timezone.utc).date()
    started = time.time()
    deadline = started + step_budget_s(SOFT_BUDGET_S, started)   # the step's real alarm minus 30 s, when run_all sets one
    NO_TIME = "time budget used up before this point was answered"

    def give_up(groups, reason):
        for g in groups:          # never overwrite a reason an earlier request already recorded
            if g[0] not in out:
                failed.setdefault(g[0], reason[:160])

    for i in range(0, len(RIVER_GAUGES), BATCH):
        group = RIVER_GAUGES[i:i + BATCH]
        if time.time() >= deadline:
            give_up(group, NO_TIME)
            continue
        try:
            _take(group, _request(group, deadline), today, out, failed, levels)
        except _ApiLimit as e:
            print(f"  [warn] Open-Meteo request limit at {group[0][0]}: {e}; stopping the run")
            give_up(RIVER_GAUGES[i:], str(e))
            break
        except Exception as e:
            # A whole batch failed (a point the model rejects, or a long outage): ask for its points one by one so a
            # single bad point cannot take nine good ones with it. Out of time: no point of the batch is retried.
            if isinstance(e, _OutOfTime):
                give_up(group, str(e))
                continue
            print(f"  [warn] batch of {len(group)} from {group[0][0]} failed ({e}); trying its points one by one")
            stop = False
            for k, g in enumerate(group):
                if time.time() >= deadline:
                    give_up(group[k:], NO_TIME)
                    break
                try:
                    _take([g], _request([g], deadline), today, out, failed, levels)
                except _ApiLimit as e2:
                    give_up(RIVER_GAUGES[i + k:], str(e2))
                    stop = True
                    break
                except Exception as e2:
                    print(f"  [warn] {g[0]}/{g[1]} skipped: {e2}")
                    failed.setdefault(g[0], str(e2)[:160])
            if stop:
                break
        time.sleep(0.5)

    prev = _prev_count("openmeteo_flood.json")
    # A full or a large partial outage (a request limit mid-run) must not publish a shrunken file that looks real.
    # A few missing gauges (a winter ice gap) still publish, and _meta names them.
    if not out or (prev and len(out) < 0.7 * prev):
        keep_last_good("openmeteo_flood.json", f"Open-Meteo flood gauges returned {len(out)} of {prev} previous entries"
                                               + (f"; failed: {'; '.join(f'{k} ({v})' for k, v in sorted(failed.items()))}" if failed else ""))

    write_json(
        "openmeteo_flood.json",
        out,
        source="Open-Meteo Flood API (flood-api.open-meteo.com/v1/flood)",
        notes=(
            "River discharge anomalies for 30 flood-exposed countries (GloFAS model). "
            "flood_flag = the highest day of the last 7 reached the river's 5-year flood level at this point (flood_level_m3s, "
            "GloFAS 1997-2020, Gumbel fit; GloFAS itself warns at 2, 5 and 20 years). pct_of_usual = 7-day mean against the "
            "median flow of the month in 1997-2020. discharge_anomaly_pct (7 days against 30) says only that the river rises. "
            "off_channel = 30-day mean under 20 m3/s: no anomaly is given and the map does not draw it (a side cell, "
            "or a main channel at its dry-season low, as the Mangoky at Banian in December)."
            + (f" NOT UPDATED THIS RUN ({len(failed)} of {len(RIVER_GAUGES)}): "
               + "; ".join(f"{k}: {v}" for k, v in sorted(failed.items())) + "." if failed else "")
        ),
        status="partial" if failed else "ok",
        meta={"failed": sorted(failed), "failed_reasons": dict(sorted(failed.items())),
              "n_ok": len(out), "n_points": len(RIVER_GAUGES)},
    )


if __name__ == "__main__":
    build_levels() if "--levels" in sys.argv else main()
