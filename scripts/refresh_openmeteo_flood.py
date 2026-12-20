"""
Open-Meteo Flood API — river-discharge anomalies on major rivers in flood-prone countries.

No API key required.
Endpoint: https://flood-api.open-meteo.com/v1/flood

For each gauge point, fetches past-30-day daily river discharge (m³/s, GloFAS model) and computes:
  - discharge_7d_m3s and discharge_30d_m3s (calendar-day windows ending on data_date, the last past day)
  - discharge_anomaly_pct (7d vs 30d; null when off_channel)
  - flood_flag (anomaly > +75% and 7d mean at least 20 m³/s)

Output: data/openmeteo_flood.json
  {
    iso3: {
      "river": <name>, "lat": <deg>, "lon": <deg>, "data_date": <YYYY-MM-DD>,
      "discharge_7d_m3s": <mean>, "discharge_30d_m3s": <mean>,
      "series": [30 daily m³/s, oldest first, null for a missing day],
      "discharge_anomaly_pct": <%|null>, "flood_flag": <bool>,
      "off_channel": <bool: 30-day mean under 20 m³/s>,
    }
  }

Coverage: 30 flood-vulnerable countries chosen for food-system exposure.
"""
from _common import DATA_DIR, http_get, keep_last_good, write_json
from datetime import date, datetime, timedelta, timezone
import json
import time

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


def _prev_count(filename):
    """Entries in the last good data/<filename> payload (0 if absent or unreadable)."""
    try:
        return len(json.loads((DATA_DIR / filename).read_text()).get("data") or {})
    except Exception:
        return 0


class _ApiLimit(RuntimeError):
    """Open-Meteo answered with its daily (or hourly) request limit: the rest of the run would fail the same way."""


def _window(pairs, last, days):
    """Values whose date falls in the `days` calendar days ending on `last` (ISO dates), oldest first."""
    lo = (date.fromisoformat(last) - timedelta(days=days - 1)).isoformat()
    return [(t, v) for t, v in pairs if lo <= t <= last]


def main():
    out, failed = {}, []
    # One cut-off for the whole run: forecast_days=1 adds today, which is a forecast and is dropped (2026-12-15).
    today = datetime.now(timezone.utc).date()
    for iso3, river, lat, lon in RIVER_GAUGES:
        try:
            r = http_get(URL, params={
                "latitude": lat,
                "longitude": lon,
                "daily": "river_discharge",
                "past_days": 30,
                "forecast_days": 1,
            }, timeout=20, retries=2)
            j = r.json()
            if isinstance(j, dict) and j.get("error"):   # Open-Meteo can answer an error body, e.g. the daily request limit
                reason = str(j.get("reason") or "error body")
                if "limit" in reason.lower():
                    raise _ApiLimit(reason)
                raise RuntimeError(reason)
            daily = j.get("daily") or {}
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
            by_day = dict(w30)
            grid = [(date.fromisoformat(last) - timedelta(days=29 - i)).isoformat() for i in range(30)]
            out[iso3] = {
                "river": river,
                "lat": lat,   # gauge point, so the satellite map can draw it (2026-12-15)
                "lon": lon,
                "data_date": last,
                "discharge_7d_m3s": round(d7, 1),
                "discharge_30d_m3s": round(d30, 1),
                # daily m3/s on a fixed 30-day grid ending on data_date, oldest first, null for a missing day (sparkline)
                "series": [round(by_day[t], 1) if t in by_day else None for t in grid],
                "discharge_anomaly_pct": anom,
                "flood_flag": bool(anom is not None and anom > 75 and d7 >= 20),  # 2026-12-15: a dry-bed river (0.0 m3/s at +329%) is not a flood
                "off_channel": off,
            }
        except _ApiLimit as e:
            print(f"  [warn] Open-Meteo request limit at {iso3}/{river}: {e}; stopping the run")
            failed.extend(g[0] for g in RIVER_GAUGES if g[0] not in out)
            break
        except Exception as e:
            print(f"  [warn] {iso3}/{river} skipped: {e}")
            failed.append(iso3)
        time.sleep(0.2)

    prev = _prev_count("openmeteo_flood.json")
    # A full or a large partial outage (a request limit mid-run) must not publish a shrunken file that looks real.
    # A few missing gauges (a winter ice gap) still publish, and _meta names them.
    if not out or (prev and len(out) < 0.7 * prev):
        keep_last_good("openmeteo_flood.json", f"Open-Meteo flood gauges returned {len(out)} of {prev} previous entries"
                                               + (f"; failed: {', '.join(sorted(set(failed)))}" if failed else ""))

    write_json(
        "openmeteo_flood.json",
        out,
        source="Open-Meteo Flood API (flood-api.open-meteo.com/v1/flood)",
        notes=(
            "River discharge anomalies for 30 flood-exposed countries (GloFAS model). "
            "flood_flag = 7d mean discharge >+75% vs 30d baseline and at least 20 m3/s. "
            "off_channel = 30-day mean under 20 m3/s: no anomaly is given and the map does not draw it (a side cell, "
            "or a main channel at its dry-season low, as the Mangoky at Banian in December)."
        ),
        status="partial" if failed else "ok",
        meta={"failed": sorted(set(failed)), "n_ok": len(out), "n_points": len(RIVER_GAUGES)},
    )


if __name__ == "__main__":
    main()
