"""Flood water hotspots from NASA's VIIRS combined 3-day flood product (GIBS tiles).

Why: at world zoom GIBS thins the 375 m flood pixels away, so the satellite map's Floods layer looks empty even when
there is flood water somewhere. This step scans every zoom-6 tile between 60S and 72N for the newest date GIBS serves,
counts "flood" (rgb 250,30,36) and "recurring flood" (255,255,0) pixels, and publishes the tiles where flood water was
seen. Tiles without land are not fetched (about half), which keeps the scan well inside its 200 s cap. The page draws them as fixed-size marks on the densest patch of flood pixels in the tile (not the tile centre, which
can be 300 km from the water), so a click lands on real pixels.

Growing regions: this scan only finds candidates, regions with at least MIN_CROP_PX pixels of NASA's "flood" class in their 2-degree box now
or in the last 15 days. For each of them _flood_cropland.py reads how much of the mapped CROPLAND stood in water. Until 2026-12-27 all water
in the box counted: of 29 marked regions none had more than 0.5% of its cropland under water, and in 20 cloud hid over half of the box.
  state  level         passes a line of _hazard_ladder.flood(): 2, 5 or 15% of the seen cropland, twice every earlier year, in two pictures
         normal        cropland was seen, no line passed
         not_seen      under half of the cropland was seen in 15 days
         not_judged    a tree crop, or under 500 km2 of mapped cropland: the land map cannot show where this crop stands
         not_compared  passes a line, but fewer than three earlier years could be seen
flood_px, water_px and usual_max_px still count all water in the box at zoom 6. They set no level.

Observed (satellite), not modelled. Pixels at zoom 6 are already thinned by GIBS, so counts are an index, not km2.
Output: data/flood_hotspots.json
"""
import _flood_cropland as FC
import _hazard_ladder as HL
from _common import DATA_DIR, http_get, keep_last_good, step_budget_s, write_json
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeout, as_completed
from datetime import date, datetime, timedelta, timezone
import io
import json
import math
import time

import numpy as np
from PIL import Image, ImageDraw

LAYER = "VIIRS_Combined_Flood_3-Day"
TPL = "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/{layer}/default/{d}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.png"
Z = 6
FLOOD = (250, 30, 36)
RECUR = (255, 255, 0)
MIN_FLOOD_PX = 8   # below this a tile is noise at zoom 6
MIN_CROP_PX = 4    # flood pixels inside a growing region's 2-degree box before the region is listed
TREES = {"palm_oil", "cocoa", "coffee", "tea", "apples", "pears", "oranges", "lemons_limes", "grapefruit", "mangoes", "cashews", "coconuts",
         "dates", "bananas", "plantains"}      # the land map calls these forest or savanna, not cropland
BUDGET_S = 235     # the step is stopped after 300 s
MIN_PICTURES = 4   # of the 5 or 6 in 15 days; with fewer the region counts as not seen
MODIS_LAYER, VIIRS_FROM, MODIS_FROM = "MODIS_Combined_Flood_3-Day", date(2025, 6, 24), date(2021, 3, 22)
MODIS_TO_VIIRS = 2.3   # 2026-12-26: 80 box-days read by both in Aug 2025-Apr 2026 hold 4,195 VIIRS against 1,825 MODIS pixels
USUAL = DATA_DIR / "ref" / "flood_usual.json"
SEEN, CELL = DATA_DIR / "ref" / "flood_seen.npz", 8   # what cloud left open per tile, every third day of the last 15; px a cell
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
    """((flood, recurring, nonblank, flood pixel positions, recurring pixel positions, clear cells packed), None) for one tile, or (None, error class) when it could not be fetched or decoded."""
    try:
        r = http_get(TPL.format(layer=layer, d=day, z=Z, y=y, x=x), headers=FC.AGENT, timeout=20, retries=1)
        im = Image.open(io.BytesIO(r.content)).convert("RGBA")
    except Exception as e:  # counted and reported by main(), never treated as "no flood"
        return None, type(e).__name__
    cols = im.getcolors(65536) or []
    f = sum(n for n, c in cols if c[3] and c[:3] == FLOOD)
    rc = sum(n for n, c in cols if c[3] and c[:3] == RECUR)
    nb = sum(n for n, c in cols if c[3])
    raw, w = im.tobytes() if f or rc else b"", im.width
    return (f, rc, nb, _find(raw, w, FLOOD), _find(raw, w, RECUR), clear_cells(np.asarray(im))), None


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


def clear_cells(im):
    """CELL-px cells of a tile where at least half of the pixels were free of cloud, packed. Pixels without data count as hidden."""
    ok = ~FC.is_rgb(im, (FC.CLOUD_RGB,)) & ~(FC.is_rgb(im, (FC.NODATA_RGB,)) & (im[..., 3] == 0))
    k = im.shape[0] // CELL
    return np.packbits(ok.reshape(k, CELL, k, CELL).mean(axis=(1, 3)) >= .5)


def seen_store():
    """{day: {(x, y): packed clear cells}} of the days on file."""
    out = {}
    try:
        with np.load(SEEN, allow_pickle=False) as z:
            for d in {n[1:] for n in z.files if n[0] == "t"}:
                out[d] = {(int(a), int(b)): bits for (a, b), bits in zip(z["t" + d], z["b" + d])}
    except (OSError, ValueError, KeyError):
        return {}
    return out


def look_back(d0, res, tiles, deadline):
    """({(x, y): cells free of cloud in any picture of the last 15 days}, days read, {day: flood water found on days read now}).

    2026-12-27: a region was called hidden by cloud when the ONE newest picture was cloudy: 1,019 of 1,863, although the panel speaks of
    15 days. Every third day is kept on file (a picture holds three days, so those five hold them all); a day that is missing is read here.
    A day with over 5% of its tiles unread is left out: that can only make more regions "hidden", never fewer."""
    want = [d.isoformat() for d in FC.pictures(d0)]
    store = {d: t for d, t in seen_store().items() if d in want}
    water, new = {}, False
    now = {xy: c[5] for xy, c in res.items() if c and xy in tiles}
    if FC.on_grid(d0) and len(store.get(d0.isoformat(), {})) < len(now):
        store[d0.isoformat()], new = now, True
    for d in reversed(want[:-1]):
        ask = sorted(tiles - set(store.get(d, {})))
        if len(ask) <= 0.05 * len(tiles):
            continue
        got = {}
        with ThreadPoolExecutor(max_workers=16) as ex:
            for xy, (c, _err) in zip(ask, ex.map(lambda t, d=d: (None, "time") if time.monotonic() > deadline else _count(d, *t), ask)):
                if c:
                    got[xy] = c
        if len(ask) - len(got) > 0.05 * len(tiles):
            print(f"  [floods] {d}: {len(ask) - len(got)} of {len(ask)} tiles not read, day left out")
            continue
        store[d], new = {**store.get(d, {}), **{xy: c[5] for xy, c in got.items()}}, True
        water[d] = [_px_latlon(*xy, px, py) for xy, c in got.items() for px, py in c[3]]
    if new:
        FC._save(SEEN, **{k: v for d, t in store.items() for k, v in (("t" + d, np.array(sorted(t), np.uint8)), ("b" + d, np.stack([t[xy] for xy in sorted(t)])))})
    clear = dict(now)
    for t in store.values():
        for xy, bits in t.items():
            clear[xy] = clear[xy] | bits if xy in clear else bits
    return clear, sorted(set(store) | {d0.isoformat()}), water


def cloud_share(la, lo, clear):
    """Share of the 2-degree box that no picture of the last 15 days showed free of cloud (zoom 6), or None when a tile was not read."""
    n, hid, tot = 2 ** Z, 0, 0
    x0, x1 = ((lo + b + 180) / 360 * n * 256 for b in (-1, 1))
    y0, y1 = ((1 - math.log(math.tan(t) + 1 / math.cos(t)) / math.pi) / 2 * n * 256 for t in (math.radians(la + 1), math.radians(la - 1)))
    for tx in range(int(x0) // 256, int(x1) // 256 + 1):
        for ty in range(int(y0) // 256, int(y1) // 256 + 1):
            c = clear.get((tx % n, ty))
            if c is None:
                return None
            m = 1 - np.unpackbits(c).reshape(256 // CELL, 256 // CELL).repeat(CELL, 0).repeat(CELL, 1)[max(0, int(y0) - ty * 256):int(y1) - ty * 256 + 1, max(0, int(x0) - tx * 256):int(x1) - tx * 256 + 1]
            hid, tot = hid + int(m.sum()), tot + m.size
    return hid / tot


def judge(r, m, years):
    """(state, step, plain reason) of one region. m: _flood_cropland.measure(); years: {year: usual %}, or None when they were not asked."""
    if r.get("crop") in TREES:
        return "not_judged", None, "The land map does not show where this tree crop stands."
    if m is None or m["pictures"] < MIN_PICTURES:
        return "not_seen", None, "The pictures could not be read in this run."
    if m["crop_mapped_km2"] < FC.MIN_CROP_KM2:
        return "not_judged", None, f"The land map shows only {m['crop_mapped_km2']} km2 of cropland here."
    if m["seen_pct"] < FC.MIN_SEEN:
        return "not_seen", None, f"Cloud hid most of the cropland: {round(m['seen_pct'])}% was seen in 15 days."
    pct = f"{m['crop_wet_pct']:.1f}% of the cropland we could see stood in water"
    if HL.flood(m["crop_wet_pct"], 0, m["pictures_wet"], "growing") is None:
        return "normal", None, f"{pct}{', in one picture only' if m['crop_wet_pct'] >= HL.FLOOD_PCT['watch'] else ''}."
    if r.get("stage") in HL.IDLE:
        return "normal", None, f"{pct}, but this crop is not in the field now."
    if years is None or len(years) < FC.MIN_YEARS:
        return "not_compared", None, f"{pct}. Too few earlier years were read or seen to say if that is usual."
    step = HL.flood(m["crop_wet_pct"], max(years.values()), m["pictures_wet"], r.get("stage"), r.get("crop"))
    return ("level", step, f"{pct}. The most in earlier years was {max(years.values()):.1f}%.") if step else ("normal", None, f"{pct}. In an earlier year it was {max(years.values()):.1f}%.")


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


NEW_LAKES = ((10.95, 35.2, 90),)     # reservoirs younger than NASA's map of normal water, so it reads them as flood: Grand Ethiopian Renaissance Dam (lat, lon, km)


def compass(la, lo, la0, lo0):
    """Where (la, lo) lies seen from (la0, lo0), in eight directions."""
    a = math.degrees(math.atan2((lo - lo0) * math.cos(math.radians((la + la0) / 2)), la - la0))
    return ("north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest")[round(a / 45) % 8]


def largest_waters(spots, n=12, apart_km=250, near_km=400):
    """The largest flood waters of the newest picture, one per area, each with the nearest town. They say nothing about crops."""
    km = lambda a, b, c, d: 111.2 * math.hypot(a - c, (b - d) * math.cos(math.radians((a + c) / 2)))   # noqa: E731
    towns = [(f["properties"]["name"], f["properties"]["adm0name"], f["properties"]["latitude"], f["properties"]["longitude"])
             for f in json.loads((DATA_DIR / "geo" / "ne_50m_populated_places_simple.geojson").read_text())["features"]]
    out = []
    for s in spots:
        if len(out) == n:
            break
        if any(km(s["lat"], s["lon"], la, lo) < r for la, lo, r in NEW_LAKES) or any(km(s["lat"], s["lon"], o["lat"], o["lon"]) < apart_km for o in out):
            continue
        d, name, land, la, lo = min((km(s["lat"], s["lon"], la, lo), t, c, la, lo) for t, c, la, lo in towns)
        out.append({"lat": s["lat"], "lon": s["lon"], "flood_px": s["flood_px"], "near": name if d <= near_km else None, "country": {"United States of America": "United States"}.get(land, land) if d <= near_km else None, "km": round(d), "dir": compass(s["lat"], s["lon"], la, lo) if d <= near_km else None})
    return out


LISTS = ("crop_regions", "normal_water_regions", "uncompared_regions")


def main():
    t0, w0 = time.monotonic(), time.time()
    day, info = _newest_day()
    if not day:
        keep_last_good("flood_hotspots.json", f"no decodable VIIRS flood tiles in the last 4 days ({info})")
    m, land = int(day[5:7]), land_tiles()
    jobs = [(x, y) for y in range(_row(72), _row(-60) + 1) for x in range(2 ** Z)
            if (x, y) in land and not snow_season(_centre(x, y)[0], m)]
    end = t0 + step_budget_s(BUDGET_S, w0)
    deadline = min(time.monotonic() + 200, end)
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
    t_scan = time.monotonic() - t0
    try:
        old = json.loads((DATA_DIR / "flood_hotspots.json").read_text())["data"]
    except (OSError, ValueError, KeyError):
        old = {}
    # rows of the rule before 2026-12-27 have no "state": their steps are dropped, not carried on
    was = {x["id"]: x for k in LISTS for x in old.get(k) or [] if x.get("state") and x["id"] in by_id}
    found = {i: day for i in near}     # a cloud today does not end the watch on a region: it stays a candidate for 15 days
    box_tiles = {t for r in regions for t in _box_tiles(r["lat"], r["lon"])} & {xy for xy, c in res.items() if c}
    clear, looked, older = look_back(d0, res, box_tiles, min(time.monotonic() + 100, end - 60))
    for d in sorted(older, reverse=True):
        for h in crop_regions_hit(regions, older[d]):
            found.setdefault(h["id"], d)
    found.update({i: x["water_on"] for i, x in was.items() if found.get(i, "") < x["water_on"] and (d0 - date.fromisoformat(x["water_on"])).days < FC.WINDOW})
    at = lambda i: (by_id[i]["lat"], by_id[i]["lon"])   # noqa: E731
    boxes = sorted({at(i) for i in found if by_id[i].get("crop") not in TREES})
    parts = {b: {p[0] for p in FC.box_parts(*b)} for b in boxes}
    crop, map_year = FC.cropland(set().union(*parts.values()), d0, end) if boxes else ({}, None)
    if boxes and len(crop) < 0.9 * len(set().union(*parts.values())):
        keep_last_good("flood_hotspots.json", f"only {len(crop)} of {len(set().union(*parts.values()))} land-cover tiles read")
    shots, got = FC.recent(crop, d0, end) if boxes else ({}, {"newest_failed": 0, "newest_needed": 0, "asked": 0, "read": 0, "blank": 0, "needed": 0})
    if got["asked"] - got["read"] > 0.1 * max(20, got["asked"]):      # the older days count too: a run cut short must not read as dry
        keep_last_good("flood_hotspots.json", f"{got['asked'] - got['read']} of {got['asked']} zoom-8 flood tiles not read")
    if got["blank"] > 0.02 * got["needed"]:
        keep_last_good("flood_hotspots.json", f"NASA has no picture yet for {got['blank']} of {got['needed']} zoom-8 flood tiles")
    if got["newest_failed"] > 0.05 * max(1, got["newest_needed"]):
        keep_last_good("flood_hotspots.json", f"{got['newest_failed']} of {got['newest_needed']} zoom-8 flood tiles failed for {day}")
    size = {b: FC.measure(*b, crop, shots) for b in boxes}
    first = {i: judge(by_id[i], size.get(at(i)), None) for i in found}
    ask = sorted({at(i) for i, j in first.items() if j[0] == "not_compared"})
    past = FC.usual(ask, d0, crop, end) if ask else {}
    usual = usual_water(ask, d0, end) if time.monotonic() < end else {}
    out = {k: [] for k in LISTS}
    for i, seen_on in found.items():
        m, years, box = size.get(at(i)), past.get(at(i)), usual.get(f"{at(i)[0]},{at(i)[1]}") or {}
        state, step, why = judge(by_id[i], m, years) if years is not None else first[i]
        kept = HL.carry(step, day, was.get(i, {}).get("ladder"), "flood")
        carried = bool(kept and HL.rank(kept["level"]) > HL.rank(step))      # a step ends after a week under its line, not after one look
        row = {"id": i, "flood_px": near.get(i, 0), "water_px": total[i], "usual_max_px": max(box.values()) if box else None, "years_compared": sorted(years or {}),
               "state": "level" if kept else state, "why": why, **(m or {}), "usual_max_pct": max(years.values()) if years else None, "water_on": seen_on, "ladder": kept}
        if carried:
            row["carried"] = True
        out[LISTS[["level", "normal"].index(row["state"])] if row["state"] in ("level", "normal") else LISTS[2]].append(row)
    hit, normal, uncompared = (sorted(out[k], key=lambda x: (-HL.rank((x["ladder"] or {}).get("level")), -(x.get("crop_wet_pct") or 0), x["id"])) for k in LISTS)
    seen = {xy for xy, c in res.items() if c}
    tile = lambda la, lo: (int((lo + 180) / 360 * 2 ** Z) % 2 ** Z, _row(la))   # noqa: E731
    wet = set(found)
    cloudy = [r["id"] for r in regions if r["id"] not in wet and (cloud_share(r["lat"], r["lon"], clear) or 0) > 0.5]
    # A box can cross into a skipped tile: without water in the part that was read, nothing can be said about the rest.
    # Only tiles that hold land count (open sea is never scanned).
    unread = [r["id"] for r in regions if r["id"] not in wet and any(
        t not in seen and (t in land or t == tile(r["lat"], r["lon"])) for t in {tile(r["lat"] + a, r["lon"] + b) for a in (-1, 1) for b in (-1, 1)} | {tile(r["lat"], r["lon"])})]
    write_json(
        "flood_hotspots.json",
        {"date": day, "age_days": info, "zoom": Z, "tiles_scanned": len(jobs), "tiles_nonblank": nonblank,
         "tiles_failed": [list(xy) for xy in failed], "min_flood_px": MIN_FLOOD_PX,
         "min_crop_px": MIN_CROP_PX, "ladder": HL.legend("flood"), "crop_regions": hit, "normal_water_regions": normal, "uncompared_regions": uncompared, "unscanned_regions": unread,
         "cloud_regions": cloudy, "pictures_looked": looked, "states": dict(Counter(x["state"] for x in (*hit, *normal, *uncompared))), "land_map_year": map_year, "window_days": FC.WINDOW,
         "window_from": (FC.pictures(d0)[0] - timedelta(days=2)).isoformat(), "tested": {"flood": HL.TESTED["flood"]}, "spots": spots, "largest_waters": largest_waters(spots)},
        source=f"NASA GIBS {LAYER} (VIIRS NOAA-20 + NOAA-21), zoom-{Z} and zoom-{FC.Z} tiles; cropland: {FC.LAND}",
        notes=("Observed flood water over the 3 days ending on date. flood_px counts GIBS zoom-6 pixels (thinned), an index "
               "of extent, not km2. Tiles with fewer than min_flood_px flood pixels are left out, and so are tiles centred "
               "poleward of 50N (Oct-Apr) or 45S (Apr-Oct), where snow and lake ice read as flood water, "
               "and tiles without land. lat/lon is the flood pixel at the densest patch in the tile. crop_regions: enough of the cropland near the crop stood in "
               "water in the last 15 days (state level). normal_water_regions: no line passed. uncompared_regions: no answer; state and why say what is missing. "
               "crop_wet_pct is a share of the cropland that was seen, all crops together, not of this crop. days_wet runs from the first to the last wet picture. "
               "cloud_regions: no water seen, but in none of the pictures_looked (15 days) was over half of the box free of cloud. unscanned_regions: skipped for winter snow or failed. "
               "largest_waters: the areas with most flood_px in the newest picture, with the nearest town; in or outside cropland. flood_px and water_px count all water in the box, with rivers and wetlands."),
    )
    print(f"  [floods] {time.monotonic() - t0:.0f} s, scan {t_scan:.0f} s; {len(boxes)} boxes, {len(crop)} land tiles, {got['read']} of {got['asked']} new flood tiles answered ({got['blank']} without a picture), {len(ask)} boxes compared")


if __name__ == "__main__":
    main()
