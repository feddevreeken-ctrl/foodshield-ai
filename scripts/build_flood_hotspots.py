"""Flood water hotspots from NASA's VIIRS combined 3-day flood product (GIBS tiles).

Why: at world zoom GIBS thins the 375 m flood pixels away, so the satellite map's Floods layer looks empty even when
there is flood water somewhere. This step scans every zoom-6 tile between 60S and 72N for the newest date GIBS serves,
counts "flood" (rgb 250,30,36) and "recurring flood" (255,255,0) pixels, and publishes the tiles where flood water was
seen. Tiles without land are not fetched (about half), which keeps the scan well inside its 200 s cap. The page draws them as fixed-size marks on the densest patch of flood pixels in the tile (not the tile centre, which
can be 300 km from the water), so a click lands on real pixels.

Growing regions (crop_regions): water in the 2-degree box is not news by itself. Lake shores, wetlands and paddies are wet
every year, and the minimum of 4 pixels alone listed Lake Victoria's shore on every clear day (2026-12-26). So a region
counts as flooded only when its box holds more water than in the same two weeks of each earlier year we can read:
  - at least MIN_CROP_PX pixels of NASA's "flood" class (its "recurring flood" class is water that comes back most years);
  - all flood water (both classes; the split exists only since late 2025) at least MIN_CROP_PX pixels above the wettest of
    the last five years, and for rice, which grows in water, at least twice that wettest year;
  - MIN_YEARS or more earlier years read. Otherwise the region is listed in uncompared_regions, never as flooded.
Earlier years: the VIIRS product from June 2025, before that the MODIS twin of the same NASA product, whose counts are
multiplied by MODIS_TO_VIIRS (measured on boxes both read). Read once per box and half month, kept in ref/flood_usual.json.

Observed (satellite), not modelled. Pixels at zoom 6 are already thinned by GIBS, so counts are an index, not km2.
Output: data/flood_hotspots.json
"""
import _hazard_ladder as HL
from _common import DATA_DIR, http_get, keep_last_good, write_json
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeout, as_completed
from datetime import date, datetime, timedelta, timezone
import io
import json
import math
import time

from PIL import Image, ImageDraw

LAYER = "VIIRS_Combined_Flood_3-Day"
TPL = "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/{layer}/default/{d}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.png"
Z = 6
FLOOD = (250, 30, 36)
RECUR = (255, 255, 0)
MIN_FLOOD_PX = 8   # below this a tile is noise at zoom 6
MIN_CROP_PX = 4    # flood pixels inside a growing region's 2-degree box before the region is listed
MIN_YEARS = 3      # earlier years needed before a region can be called flooded
RICE_TIMES = 2     # rice grows in standing water: FoodShield rule, twice the wettest earlier year
MODIS_LAYER, VIIRS_FROM, MODIS_FROM = "MODIS_Combined_Flood_3-Day", date(2025, 6, 24), date(2021, 3, 22)
MODIS_TO_VIIRS = 2.3   # 2026-12-26: 80 box-days read by both in Aug 2025-Apr 2026 hold 4,195 VIIRS against 1,825 MODIS pixels
USUAL = DATA_DIR / "ref" / "flood_usual.json"
USUAL_BUDGET_S = 90   # a new half month needs about 15 tiles per wet box; what does not fit is read in the next run
WIN = 48           # px: side of the window that locates the densest patch (about 1 degree)


def _row(lat):
    n = 2 ** Z
    r = math.radians(lat)
    return int((1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2 * n)


def _centre(x, y):
    n = 2 ** Z
    lon = (x + 0.5) / n * 360 - 180
    lat = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * (y + 0.5) / n))))
    return round(lat, 3), round(lon, 3)


def _px_latlon(x, y, px, py):
    n = 2 ** Z
    lon = (x + (px + 0.5) / 256) / n * 360 - 180
    return math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * (y + (py + 0.5) / 256) / n)))), lon


def densest(pts):
    """The flood pixel nearest the middle of the WIN-px cell that holds the most of them: always a real flood pixel."""
    cell = Counter((px // WIN, py // WIN) for px, py in pts).most_common(1)[0][0]
    inside = [p for p in pts if (p[0] // WIN, p[1] // WIN) == cell]
    mx, my = sum(p[0] for p in inside) / len(inside), sum(p[1] for p in inside) / len(inside)
    return min(inside, key=lambda p: (p[0] - mx) ** 2 + (p[1] - my) ** 2)


def crop_regions_hit(regions, water, floor=MIN_CROP_PX):
    """Growing regions with at least `floor` flood pixels in their 2-degree box, most pixels first."""
    grid = Counter()
    by = {}
    for la, lo in water:
        by.setdefault((math.floor(la), math.floor(lo)), []).append((la, lo))
    for r in regions:
        la, lo = r["lat"], r["lon"]
        for a in range(math.floor(la - 1), math.floor(la + 1) + 1):
            for b in range(math.floor(lo - 1), math.floor(lo + 1) + 1):
                grid[r["id"]] += sum(1 for p in by.get((a, b), ()) if abs(p[0] - la) <= 1 and abs(p[1] - lo) <= 1)
    return [{"id": k, "flood_px": n} for k, n in grid.most_common() if n >= floor]


def land_tiles():
    """Zoom-6 tiles that touch land: the country outlines drawn at 8 px a tile, any painted pixel in the tile or one pixel around it."""
    k, n = 8, 2 ** Z
    im = Image.new("1", (n * k, n * k))
    dr = ImageDraw.Draw(im)

    def px(lon, lat):
        lat = max(-85.0, min(85.0, lat))
        t = math.radians(lat)
        return (lon + 180) / 360 * n * k, (1 - math.log(math.tan(t) + 1 / math.cos(t)) / math.pi) / 2 * n * k

    for f in json.loads((DATA_DIR / "geo" / "ne_50m_admin_0_countries.geojson").read_text())["features"]:
        g = f["geometry"]
        for poly in ([g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]):
            dr.polygon([px(c[0], c[1]) for c in poly[0]], fill=1, outline=1)
    return {(x, y) for x in range(n) for y in range(n)
            if im.crop((x * k - 1, y * k - 1, x * k + k + 1, y * k + k + 1)).getbbox()}


def snow_season(lat, month):
    """Winter snow and lake ice read as flood water in this product (2026-12-15: 60N Canada topped the list in December)."""
    return (lat > 50 and month in (10, 11, 12, 1, 2, 3, 4)) or (lat < -45 and month in (4, 5, 6, 7, 8, 9, 10))


def _count(day, x, y, layer=LAYER):
    """((flood, recurring, nonblank, flood pixel positions, recurring pixel positions), None) for one tile, or (None, error class) when it could not be fetched or decoded."""
    try:
        r = http_get(TPL.format(layer=layer, d=day, z=Z, y=y, x=x), timeout=20, retries=1)
        im = Image.open(io.BytesIO(r.content)).convert("RGBA")
    except Exception as e:  # counted and reported by main(), never treated as "no flood"
        return None, type(e).__name__
    cols = im.getcolors(65536) or []
    f = sum(n for n, c in cols if c[3] and c[:3] == FLOOD)
    rc = sum(n for n, c in cols if c[3] and c[:3] == RECUR)
    nb = sum(n for n, c in cols if c[3])
    raw, w = im.tobytes() if f or rc else b"", im.width
    return (f, rc, nb, _find(raw, w, FLOOD), _find(raw, w, RECUR)), None


def _find(raw: bytes, w: int, colour) -> list:
    """(x, y) of every opaque pixel of one colour in RGBA bytes."""
    out, want, i = [], bytes(colour), raw.find(bytes(colour))
    while i >= 0:
        if i % 4 == 0 and raw[i + 3]:
            out.append((i // 4 % w, i // 4 // w))
        i = raw.find(want, i + 1)
    return out


# ---------- what is usual here at this time of year ----------
def half_month(d: date) -> str:
    return f"{d.month:02d}{'a' if d.day <= 15 else 'b'}"


def _past_days(year: int, half: str) -> list[date]:
    """Three days spread over the half month: each picture holds three days, and cloud can spoil one."""
    return [date(year, int(half[:2]), n) for n in ((4, 9, 14) if half[2] == "a" else (19, 24, 28))]


def _box_tiles(la, lo):
    n = 2 ** Z
    xs = {int((lo + b + 180) / 360 * n) % n for b in (-1, 1)}
    return {(x, y) for x in xs for y in {_row(la - 1), _row(la + 1)}}


def _in_box(pts_ll, la, lo):
    return sum(1 for a, b in pts_ll if abs(a - la) <= 1 and abs(b - lo) <= 1)


def usual_water(boxes, day: date, deadline) -> dict:
    """{"lat,lon": {year: most flood water in the box on three days of the same half month}} for the last five years.

    A year is stored only when at least one of its days was read in full. The file keeps what it has read, so a run only
    asks for boxes, half months and years that are new."""
    try:
        store = json.loads(USUAL.read_text())["boxes"]
    except (OSError, ValueError, KeyError):
        store = {}
    half = half_month(day)
    want: dict = {}   # (layer, day, x, y) -> [(key, year, la, lo)]
    for la, lo in boxes:
        key = f"{la},{lo}"
        have = store.setdefault(key, {}).setdefault(half, {})
        for yr in range(day.year - 5, day.year):
            if str(yr) in have:
                continue
            for d in _past_days(yr, half):
                layer = LAYER if d >= VIIRS_FROM else MODIS_LAYER if d >= MODIS_FROM else None
                if layer:
                    for xy in _box_tiles(la, lo):
                        want.setdefault((layer, d.isoformat(), *xy), []).append((key, yr, la, lo))
    got: dict = {}
    read: set = set()   # past tiles that answered, blank ones too
    if want:
        ex = ThreadPoolExecutor(max_workers=16)
        futs = {ex.submit(_count, t[1], t[2], t[3], t[0]): t for t in want}
        try:
            for fu in as_completed(futs, timeout=max(1, deadline - time.monotonic())):
                c, _err = fu.result()
                t = futs[fu]
                if c:
                    read.add(t)
                if c and c[2]:   # a blank tile is a day without a picture, not a dry day
                    ll = [_px_latlon(t[2], t[3], px, py) for px, py in c[3] + c[4]]
                    for key, yr, la, lo in want[t]:
                        got.setdefault((key, yr, t[0], t[1]), []).append(_in_box(ll, la, lo))
        except FuturesTimeout:
            print(f"  [flood usual] time is up: {sum(f.done() for f in futs)} of {len(futs)} past tiles read; the rest in the next run")
        ex.shutdown(wait=False, cancel_futures=True)
    cut = {(key, yr) for t, boxed in want.items() if t not in read for key, yr, _la, _lo in boxed}   # a year read in part would make "usual" too low for good
    for (key, yr, layer, _d), parts in got.items():
        la, lo = map(float, key.split(","))
        if (key, yr) in cut:
            continue            # read again in the next run
        if len(parts) < len(_box_tiles(la, lo)):
            continue
        n = round(sum(parts) * (MODIS_TO_VIIRS if layer == MODIS_LAYER else 1))
        cell = store[key][half]
        cell[str(yr)] = max(cell.get(str(yr), 0), n)
    USUAL.write_text(json.dumps({"_meta": {"what": "most flood water (flood + recurring flood pixels, GIBS zoom 6) in a growing region's 2-degree box "
                                           "on three days of the same half month, per year; MODIS years scaled to VIIRS", "modis_to_viirs": MODIS_TO_VIIRS,
                                           "source": f"NASA GIBS {LAYER} and {MODIS_LAYER}"},
                                 "boxes": {k: {h: v for h, v in hs.items() if v} for k, hs in sorted(store.items()) if any(hs.values())}},
                                separators=(",", ":"), sort_keys=True))
    return {k: dict(hs.get(half) or {}) for k, hs in store.items()}


def judge(crop, flood_px, water_px, years: dict):
    """(flooded, wettest earlier year's pixels) or (None, None) when too few earlier years were read. See the module text."""
    past = [v for v in years.values()]
    if len(past) < MIN_YEARS:
        return None, None
    top = max(past)
    need = max(top + MIN_CROP_PX, RICE_TIMES * top if crop == "rice" else 0)
    return flood_px >= MIN_CROP_PX and water_px >= need, top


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
    m, land = int(day[5:7]), land_tiles()
    jobs = [(x, y) for y in range(_row(72), _row(-60) + 1) for x in range(2 ** Z)
            if (x, y) in land and not snow_season(_centre(x, y)[0], m)]
    deadline = time.monotonic() + 200
    ex = ThreadPoolExecutor(max_workers=16)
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
    spots, water, wet_all = [], [], []
    for (x, y), c in res.items():
        if not c:
            continue
        water += [_px_latlon(x, y, px, py) for px, py in c[3]]
        wet_all += [_px_latlon(x, y, px, py) for px, py in c[4]]
        if c[0] < MIN_FLOOD_PX:
            continue
        la, lo = _px_latlon(x, y, *densest(c[3]))
        spots.append({"lat": round(la, 3), "lon": round(lo, 3), "z": Z, "x": x, "y": y, "flood_px": c[0], "recurring_px": c[1]})
    spots.sort(key=lambda s: -s["flood_px"])
    # The growing regions are the points of the last crop-signal build (positions do not change between runs).
    regions = [r for r in json.loads((DATA_DIR / "crop_signals.json").read_text())["data"]["regions"]
               if r.get("lat") is not None and r.get("lon") is not None]
    near = {h["id"]: h["flood_px"] for h in crop_regions_hit(regions, water)}   # some flood water near the crop area
    total = Counter(near)
    total.update({h["id"]: h["flood_px"] for h in crop_regions_hit(regions, wet_all, 1)})
    by_id = {r["id"]: r for r in regions}
    d0 = date.fromisoformat(day)
    usual = usual_water(sorted({(by_id[i]["lat"], by_id[i]["lon"]) for i in near}), d0, time.monotonic() + USUAL_BUDGET_S)
    try:
        old = json.loads((DATA_DIR / "flood_hotspots.json").read_text())["data"]
    except (OSError, ValueError, KeyError):
        old = {}
    before = {x["id"]: x.get("ladder") for k in ("crop_regions", "normal_water_regions") for x in old.get(k) or []}
    hit, uncompared, normal = [], [], []
    for i, px in near.items():
        r = by_id[i]
        years = usual.get(f"{r['lat']},{r['lon']}") or {}
        flooded, top = judge(r.get("crop"), px, total[i], years)
        row = {"id": i, "flood_px": px, "water_px": total[i], "usual_max_px": top, "years_compared": sorted(years)}
        if flooded is not None:
            row["ladder"] = HL.carry(HL.flood(flooded, total[i], top, r.get("stage"), r.get("crop")), day, before.get(i), "flood")
        (uncompared if flooded is None else hit if flooded else normal).append(row)
    was = {x["id"]: x for k in ("crop_regions", "normal_water_regions") for x in old.get(k) or [] if x.get("ladder")}
    judged = {x["id"] for x in (*hit, *normal)}
    for i, x in was.items():      # no water today, or cloud, or a failed tile: a step ends after a week under its line, not after one look
        if i in by_id and i not in judged and (step := HL.carry(None, day, x["ladder"])):
            uncompared = [u for u in uncompared if u["id"] != i]
            hit.append({**x, "ladder": step, "carried": True})
    seen = {xy for xy, c in res.items() if c}
    tile = lambda la, lo: (int((lo + 180) / 360 * 2 ** Z) % 2 ** Z, _row(la))   # noqa: E731
    wet = set(near)
    # A box can cross into a skipped tile: without water in the part that was read, nothing can be said about the rest.
    # Only tiles that hold land count (open sea is never scanned).
    unread = [r["id"] for r in regions if r["id"] not in wet and any(
        t not in seen and (t in land or t == tile(r["lat"], r["lon"])) for t in {tile(r["lat"] + a, r["lon"] + b) for a in (-1, 1) for b in (-1, 1)} | {tile(r["lat"], r["lon"])})]
    write_json(
        "flood_hotspots.json",
        {"date": day, "age_days": info, "zoom": Z, "tiles_scanned": len(jobs), "tiles_nonblank": nonblank,
         "tiles_failed": [list(xy) for xy in failed], "min_flood_px": MIN_FLOOD_PX,
         "min_crop_px": MIN_CROP_PX, "ladder": HL.legend("flood"), "crop_regions": hit, "normal_water_regions": normal, "uncompared_regions": uncompared, "unscanned_regions": unread, "spots": spots},
        source=f"NASA GIBS {LAYER} (VIIRS NOAA-20 + NOAA-21), zoom-{Z} tiles",
        notes=("Observed flood water over the 3 days ending on date. flood_px counts GIBS zoom-6 pixels (thinned), an index "
               "of extent, not km2. Tiles with fewer than min_flood_px flood pixels are left out, and so are tiles centred "
               "poleward of 50N (Oct-Apr) or 45S (Apr-Oct), where snow and lake ice read as flood water, "
               "and tiles without land. lat/lon is the flood pixel at the densest patch in the tile. crop_regions: growing regions "
               "whose 2-degree box holds more flood water than in the same two weeks of each of the last five years (usual_max_px = the wettest of them; rice: at least twice that); the water is near the crop area, not proven on fields. "
               "normal_water_regions: water is there, but no more than in an earlier year. uncompared_regions: water is there, earlier years not read yet. unscanned_regions: growing regions whose tile was skipped for winter snow or failed; nothing is known about flood water there. Includes reservoirs and wetlands above their usual extent."),
    )


if __name__ == "__main__":
    main()
