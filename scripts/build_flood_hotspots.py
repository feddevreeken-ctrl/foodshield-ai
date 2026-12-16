"""Flood water hotspots from NASA's VIIRS combined 3-day flood product (GIBS tiles).

Why: at world zoom GIBS thins the 375 m flood pixels away, so the satellite map's Floods layer looks empty even when
there is flood water somewhere. This step scans every zoom-6 tile between 60S and 72N for the newest date GIBS serves,
counts "flood" (rgb 250,30,36) and "recurring flood" (255,255,0) pixels, and publishes the tiles where flood water was
seen. The page draws them as fixed-size marks; a click zooms to the tile, where the real pixels show.

Observed (satellite), not modelled. Pixels at zoom 6 are already thinned by GIBS, so counts are an index, not km2.
Output: data/flood_hotspots.json
"""
from _common import http_get, keep_last_good, write_json
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeout, as_completed
from datetime import datetime, timedelta, timezone
import io
import math
import time

from PIL import Image

LAYER = "VIIRS_Combined_Flood_3-Day"
TPL = "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/" + LAYER + "/default/{d}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.png"
Z = 6
FLOOD = (250, 30, 36)
RECUR = (255, 255, 0)
MIN_FLOOD_PX = 8   # below this a tile is noise at zoom 6


def _row(lat):
    n = 2 ** Z
    r = math.radians(lat)
    return int((1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2 * n)


def _centre(x, y):
    n = 2 ** Z
    lon = (x + 0.5) / n * 360 - 180
    lat = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * (y + 0.5) / n))))
    return round(lat, 3), round(lon, 3)


def _count(day, x, y):
    """((flood, recurring, nonblank), None) for one tile, or (None, error class) when it could not be fetched or decoded."""
    try:
        r = http_get(TPL.format(d=day, z=Z, y=y, x=x), timeout=20, retries=1)
        im = Image.open(io.BytesIO(r.content)).convert("RGBA")
    except Exception as e:  # counted and reported by main(), never treated as "no flood"
        return None, type(e).__name__
    cols = im.getcolors(65536) or []
    f = sum(n for n, c in cols if c[3] and c[:3] == FLOOD)
    rc = sum(n for n, c in cols if c[3] and c[:3] == RECUR)
    nb = sum(n for n, c in cols if c[3])
    return (f, rc, nb), None


def _newest_day():
    """Newest date whose tiles decode and carry pixels, probing back up to 4 days (UTC) over three river deltas."""
    probes = [(23.5, 90.0), (10.0, 105.5), (30.0, 31.0)]
    last = "no probe ran"
    today = datetime.now(timezone.utc).date()
    for back in range(1, 5):
        d = (today - timedelta(days=back)).isoformat()
        ok = 0
        for lat, lon in probes:
            c, err = _count(d, int((lon + 180) / 360 * 2 ** Z), _row(lat))
            if c is None:
                last = f"{d}: {err}"
            elif c[2] > 0:
                ok += 1
        if ok >= 2:
            return d, back
    return None, last


def main():
    day, info = _newest_day()
    if not day:
        keep_last_good("flood_hotspots.json", f"no decodable VIIRS flood tiles in the last 4 days ({info})")
    jobs = [(x, y) for y in range(_row(72), _row(-60) + 1) for x in range(2 ** Z)]
    deadline = time.monotonic() + 200
    ex = ThreadPoolExecutor(max_workers=8)
    futs = {ex.submit(_count, day, x, y): (x, y) for x, y in jobs}
    res, errs = {}, Counter()
    try:
        for fu in as_completed(futs, timeout=max(1, deadline - time.monotonic())):
            c, err = fu.result()
            res[futs[fu]] = c
            if err:
                errs[err] += 1
    except BaseException as e:
        ex.shutdown(wait=False, cancel_futures=True)
        if isinstance(e, FuturesTimeout):
            keep_last_good("flood_hotspots.json", f"flood tile scan passed 200 s with {len(res)} of {len(jobs)} tiles read")
        raise
    ex.shutdown(wait=False)
    failed = [xy for xy in jobs if res.get(xy) is None]
    if len(failed) > 0.02 * len(jobs):
        keep_last_good("flood_hotspots.json", f"{len(failed)} of {len(jobs)} flood tiles failed for {day} ({dict(errs.most_common(3))})")
    nonblank = sum(1 for c in res.values() if c and c[2])
    if nonblank < 200:   # land tiles always carry grey/cyan pixels; fewer means a blank day or a palette change
        keep_last_good("flood_hotspots.json", f"only {nonblank} non-blank flood tiles for {day}: blank day or GIBS palette change")
    spots, dropped = [], []
    m = int(day[5:7])
    for (x, y), c in res.items():
        if not c or c[0] < MIN_FLOOD_PX:
            continue
        lat, lon = _centre(x, y)
        # Winter snow and lake ice read as flood water in this product (2026-12-15: 60N Canada topped the list in
        # December), so tiles centred poleward of 50N (Oct-Apr) or 45S (Apr-Oct) are dropped and listed.
        if (lat > 50 and m in (10, 11, 12, 1, 2, 3, 4)) or (lat < -45 and m in (4, 5, 6, 7, 8, 9, 10)):
            dropped.append([lat, lon, c[0]])
            continue
        spots.append({"lat": lat, "lon": lon, "z": Z, "x": x, "y": y, "flood_px": c[0], "recurring_px": c[1]})
    spots.sort(key=lambda s: -s["flood_px"])
    write_json(
        "flood_hotspots.json",
        {"date": day, "age_days": info, "zoom": Z, "tiles_scanned": len(jobs), "tiles_nonblank": nonblank,
         "tiles_failed": [list(xy) for xy in failed], "min_flood_px": MIN_FLOOD_PX, "dropped_winter_snow_ice": dropped, "spots": spots},
        source=f"NASA GIBS {LAYER} (VIIRS NOAA-20 + NOAA-21), zoom-{Z} tiles",
        notes=("Observed flood water over the 3 days ending on date. flood_px counts GIBS zoom-6 pixels (thinned), an index "
               "of extent, not km2. Tiles with fewer than min_flood_px flood pixels are left out, and so are tiles centred "
               "poleward of 50N (Oct-Apr) or 45S (Apr-Oct), where snow and lake ice read as flood water (listed in "
               "dropped_winter_snow_ice). Includes reservoirs and wetlands above their usual extent."),
    )


if __name__ == "__main__":
    main()
