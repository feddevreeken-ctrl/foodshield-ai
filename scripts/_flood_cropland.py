"""_flood_cropland.py - how much of the cropland near a crop stood in water in the last 15 days (used by build_flood_hotspots.py).

For each 2-degree box: NASA's 3-day VIIRS flood pictures at zoom 8 (about 0.4 km2 a pixel at the equator, less towards the poles), read
only on pixels that NASA's yearly land-cover map (MODIS, IGBP classes) calls cropland or a mix of cropland and natural plants.
Five pictures that do not overlap (every third day, 15 days) are laid over each other, plus the newest one. So a field counts as seen when
one of them was free of cloud, and as wet when one of them shows water.

Files, all kept up by the scheduled run itself
  ref/flood_cropland.npz      the cropland of every tile read so far. A tile is asked once; the run looks each time if a newer yearly map is
                              out, and then renews at most MASK_RENEW tiles a run.
  ref/flood_days/<day>.xz     seen and wet cropland pixels per tile, one file for every third day, kept 15 days. A file is written once and only
                              grows when a new region is watched, so the repository does not take in 3 MB a day. The newest picture is
                              stored when it falls on such a day; on the other days it is read again in each run.
  ref/flood_crop_usual.json   the same share in the same half month of the last five years. Read only for a box that passes the Early sign line now,
                              then kept; a new half month or year is read when it is needed. Before June 2025 the pictures are from MODIS,
                              times MODIS_TO_VIIRS. A year in which half of the cropland was not seen is no comparison.
"""
from __future__ import annotations

import io
import json
import lzma
import math
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta

import numpy as np
import requests
from PIL import Image

from _common import DATA_DIR

TPL = "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/{layer}/default/{d}/GoogleMapsCompatible_Level{lv}/{z}/{y}/{x}.png"
AGENT = {"User-Agent": "data reader"}
VIIRS, MODIS, LAND = "VIIRS_Combined_Flood_3-Day", "MODIS_Combined_Flood_3-Day", "MODIS_Combined_L3_IGBP_Land_Cover_Type_Annual"
VIIRS_FROM, MODIS_FROM, MODIS_TO_VIIRS = date(2025, 6, 24), date(2021, 3, 22), 2.3
CROP_RGB = ((250, 239, 115), (153, 147, 86))         # croplands; cropland mixed with natural plants
WET_RGB = ((250, 30, 36), (255, 255, 0))             # flood; recurring flood
CLOUD_RGB, NODATA_RGB = (175, 175, 175), (0, 0, 0)
Z, N, SIDE = 8, 256, 256                             # zoom, tiles across, pixels a tile
STEP_DAYS, WINDOW = 3, 15
MIN_SEEN, MIN_CROP_KM2, MIN_YEARS = 50, 500, 3       # % of the cropland; km2; earlier years (our choice)
PICTURE_WET = 1.0                                    # % of the seen cropland: below it a picture does not count as wet (our choice)
WORKERS, MASK_RENEW = 16, 150
MASK, DAYS, USUAL = (DATA_DIR / "ref" / n for n in ("flood_cropland.npz", "flood_days", "flood_crop_usual.json"))
_LOCAL = threading.local()


# ---------- tiles ----------
def fetch(layer, day, xy):
    """RGBA array of one tile, or None when it could not be read. One retry."""
    s = getattr(_LOCAL, "s", None)
    if s is None:
        s = _LOCAL.s = requests.Session()
    for go in (0, 1):
        try:
            r = s.get(TPL.format(layer=layer, d=day, lv=8 if layer == LAND else 9, z=Z, x=xy[0], y=xy[1]), headers=AGENT, timeout=(10, 20))
            r.raise_for_status()
            a = np.asarray(Image.open(io.BytesIO(r.content)).convert("RGBA"))
            return a if a.shape == (SIDE, SIDE, 4) else None
        except Exception:   # counted by the caller; a tile that failed is never "no flood"
            if not go:
                time.sleep(1)
    return None


def fetch_many(jobs, deadline):
    """{(layer, day, xy): array} for what answered before `deadline` (time.monotonic())."""
    def one(j):
        return j, None if time.monotonic() > deadline else fetch(*j)
    with ThreadPoolExecutor(WORKERS) as ex:
        return {j: a for j, a in ex.map(one, jobs) if a is not None}


def is_rgb(a, colours):
    return np.any([(a[..., 0] == r) & (a[..., 1] == g) & (a[..., 2] == b) for r, g, b in colours], axis=0)


def crop_pixels(a):
    return is_rgb(a, CROP_RGB) & (a[..., 3] > 0)


def read_picture(a, crop):
    """(seen, wet) cropland pixels of one flood picture. "No water" is a clear colour of its own, not a missing value."""
    seen = crop & ~is_rgb(a, (CLOUD_RGB,)) & ~(is_rgb(a, (NODATA_RGB,)) & (a[..., 3] == 0))
    return seen, seen & is_rgb(a, WET_RGB) & (a[..., 3] > 0)


# ---------- boxes ----------
def _px(la, lo):
    t = math.radians(la)
    return (lo + 180) / 360 * N * SIDE, (1 - math.log(math.tan(t) + 1 / math.cos(t)) / math.pi) / 2 * N * SIDE


def box_parts(la, lo):
    """[((tile x, tile y), row slice, column slice)] of the 2-degree box."""
    x0, y0 = (int(v) for v in _px(la + 1, lo - 1))
    x1, y1 = (int(v) for v in _px(la - 1, lo + 1))
    return [((tx % N, ty), slice(max(0, y0 - ty * SIDE), min(SIDE, y1 - ty * SIDE + 1)), slice(max(0, x0 - tx * SIDE), min(SIDE, x1 - tx * SIDE + 1)))
            for tx in range(x0 // SIDE, x1 // SIDE + 1) for ty in range(y0 // SIDE, y1 // SIDE + 1)]


def km2_px(la):
    return (40075.0 * math.cos(math.radians(la)) / (N * SIDE)) ** 2


def pictures(newest: date) -> list[date]:
    """The newest picture and every third day in the 15 days up to it. The fixed grid of days makes a run reuse what earlier runs read."""
    out = {newest - timedelta(days=k) for k in range(WINDOW) if on_grid(newest - timedelta(days=k))}
    return sorted(out | {newest})


def half_month(d: date) -> str:
    return f"{d.month:02d}{'a' if d.day <= 15 else 'b'}"


def past_pictures(year: int, half: str) -> list[date]:
    m = int(half[:2])
    return [date(year, m, n) for n in ((3, 6, 9, 12, 15) if half[2] == "a" else (18, 21, 24, 27, 28 if m == 2 else 30))]


def measure(la, lo, crop, shots):
    """The cropland of one box over some pictures. crop: {xy: pixels}; shots: {date: {xy: (seen, wet)}}. None when a tile of the land map is missing.
    A picture with a missing tile is left out."""
    parts = box_parts(la, lo)
    if any(xy not in crop for xy, _r, _c in parts):
        return None
    cut = lambda m: np.concatenate([m[xy][r, c].ravel() for xy, r, c in parts])   # noqa: E731
    land, km = cut(crop), km2_px(la)
    n, seen, wet, days = int(land.sum()), np.zeros(land.size, bool), np.zeros(land.size, bool), []
    used = []
    for d in sorted(shots):
        if any(xy not in shots[d] for xy, _r, _c in parts):
            continue
        s, w = cut({k: v[0] for k, v in shots[d].items()}), cut({k: v[1] for k, v in shots[d].items()})
        used.append(d)
        seen |= s
        wet |= w
        if w.sum() and 100 * w.sum() / s.sum() >= PICTURE_WET:
            days.append(d)
    apart = []                       # two pictures under three days apart share a day of looking: they count once
    for d in days:
        if not apart or (d - apart[-1]).days >= STEP_DAYS:
            apart.append(d)
    return {"crop_mapped_km2": round(n * km), "crop_seen_km2": round(int(seen.sum()) * km), "crop_wet_km2": round(int(wet.sum()) * km, 1),
            "seen_pct": round(100 * seen.sum() / n, 1) if n else 0.0, "crop_wet_pct": round(100 * wet.sum() / seen.sum(), 2) if seen.any() else None,
            "pictures": len(used), "pictures_wet": len(apart), "days_wet": (days[-1] - days[0]).days + 1 if days else 0,
            "first_wet": days[0].isoformat() if days else None, "last_wet": days[-1].isoformat() if days else None}


# ---------- files ----------
def _no_picture(a):
    """All "no data" is a day GIBS has not drawn yet; "no water" is clear too, but in a colour of its own."""
    return bool((is_rgb(a, (NODATA_RGB,)) & (a[..., 3] == 0)).all())


def _pack(m):
    return np.packbits(m.ravel())


def _unpack(b):
    return np.unpackbits(b).astype(bool).reshape(SIDE, SIDE)


def _save(path, **arrays):
    tmp = path.with_suffix(".tmp.npz")
    np.savez_compressed(tmp, **arrays)
    tmp.replace(path)


def load_mask():
    """{xy: (map year, packed pixels)}"""
    try:
        with np.load(MASK, allow_pickle=False) as f:
            t, y, b = f["tile"], f["year"], f["bits"]
        return {(int(p[0]), int(p[1])): (int(yr), bits) for p, yr, bits in zip(t, y, b)}
    except (OSError, ValueError, KeyError):
        return {}


def on_grid(d: date) -> bool:
    return d.toordinal() % STEP_DAYS == 0


def load_day(d: date):
    """{xy: (packed seen, packed wet)} of one stored picture. An unreadable file counts as not stored: its tiles are read again."""
    try:
        raw = lzma.decompress((DAYS / f"{d.isoformat()}.xz").read_bytes())
        n = int.from_bytes(raw[:4], "little")
        t = np.frombuffer(raw, np.uint8, 2 * n, 4).reshape(n, 2)
        m = np.frombuffer(raw, np.uint8, 2 * n * SIDE * SIDE // 8, 4 + 2 * n).reshape(2, n, SIDE * SIDE // 8)
        return {(int(p[0]), int(p[1])): (m[0, i], m[1, i]) for i, p in enumerate(t)}
    except (OSError, ValueError, lzma.LZMAError, EOFError):
        return {}


def save_day(d: date, tiles):
    DAYS.mkdir(parents=True, exist_ok=True)
    ks = sorted(tiles)
    raw = len(ks).to_bytes(4, "little") + np.array(ks, np.uint8).tobytes() + b"".join(np.stack([tiles[k][i] for k in ks]).tobytes() for i in (0, 1))
    tmp = DAYS / f"{d.isoformat()}.tmp"
    tmp.write_bytes(lzma.compress(raw, preset=6))
    tmp.replace(DAYS / f"{d.isoformat()}.xz")


def cropland(tiles, today: date, deadline):
    """({xy: cropland pixels}, year of the newest map) for the tiles on file or read now."""
    have = load_mask()
    year = max((y for y, _b in have.values()), default=None)
    probe = max(sorted(tiles), key=lambda t: int(_unpack(have[t][1]).sum()) if t in have else -1)      # the tile with most cropland: a blank map fails on it
    for y in range(today.year, (year or today.year - 5), -1):        # is a newer yearly map out?
        if y < today.year:
            a = fetch(LAND, f"{y}-01-01", probe)
            if a is not None and (crop_pixels(a).any() or probe not in have):
                year = y
                break
    if year is None:
        return {}, None
    ask = [t for t in sorted(tiles) if t not in have] + [t for t in sorted(tiles) if t in have and have[t][0] < year][:MASK_RENEW]
    got = fetch_many([(LAND, f"{year}-01-01", t) for t in ask], deadline)
    if len(got) >= 5 and not any(crop_pixels(a).any() for a in got.values()):
        got = {}                 # no cropland on any new tile: the colours of the map changed, not the land
    if got:
        have.update({j[2]: (year, _pack(crop_pixels(a))) for j, a in got.items()})
        ks = sorted(have)
        _save(MASK, tile=np.array(ks, np.uint8), year=np.array([have[k][0] for k in ks], np.int16), bits=np.stack([have[k][1] for k in ks]))
    return {t: _unpack(have[t][1]) for t in tiles if t in have}, year


EMPTY = np.zeros((SIDE, SIDE), bool)


def recent(crop, newest: date, deadline):
    """{date: {xy: (seen, wet)}} for the pictures of the last 15 days; reads what is not on file. A tile without cropland needs no picture."""
    want = pictures(newest)
    have = {(d, t): v for d in want if on_grid(d) for t, v in load_day(d).items()}
    dry = {t for t, m in crop.items() if not m.any()}
    ask = [(VIIRS, d.isoformat(), t) for d in reversed(want) for t in crop if t not in dry and (d, t) not in have]      # newest first
    answered = fetch_many(ask, deadline)
    got = {j: a for j, a in answered.items() if not _no_picture(a)}
    for (_l, d, t), a in got.items():
        have[(date.fromisoformat(d), t)] = tuple(_pack(m) for m in read_picture(a, crop[t]))
    for d in {date.fromisoformat(j[1]) for j in got}:
        if on_grid(d):
            save_day(d, {t: v for (x, t), v in have.items() if x == d})
    for f in DAYS.glob("*.xz"):
        if f.stem < want[0].isoformat():
            f.unlink()
    failed_new = sum(1 for _l, d, t in ask if d == newest.isoformat() and (_l, d, t) not in got)
    shots = {d: {t: (EMPTY, EMPTY) for t in dry} for d in want}
    for (d, t), (s, w) in have.items():
        if t in crop:
            shots[d][t] = (_unpack(s), _unpack(w))
    # blank: NASA answered and has no picture there. 2026-12-28: six such tiles over Sulawesi on 21 Dec were asked again in every run and, being
    # the only ones asked, read as "6 of 6 failed". So a blank one is counted against all pictures in use, never against those asked this time.
    each = len(crop) - len(dry)
    return shots, {"asked": len(ask), "read": len(answered), "blank": len(answered) - len(got), "needed": each * len(want), "newest_failed": failed_new, "newest_needed": each}


def usual(boxes, newest: date, crop, deadline):
    """{(lat, lon): {year: % of the seen cropland under water}} for the same half month of the last five years; only years that were seen."""
    try:
        store = json.loads(USUAL.read_text())["boxes"]
    except (OSError, ValueError, KeyError):
        store = {}
    half, key = half_month(newest), lambda b: f"{b[0]},{b[1]}"   # noqa: E731
    need = {}
    for b in boxes:
        for y in range(newest.year - 5, newest.year):
            ds = [(VIIRS if d >= VIIRS_FROM else MODIS, d) for d in past_pictures(y, half) if d >= MODIS_FROM]
            if len(ds) >= 3 and str(y) not in store.get(key(b), {}).get(half, {}):
                need[(b, y)] = ds
    jobs = {(l, d.isoformat(), p[0]) for (b, _y), ds in need.items() for l, d in ds for p in box_parts(*b) if p[0] in crop and crop[p[0]].any()}
    got = {j: a for j, a in fetch_many(sorted(jobs), deadline).items() if not _no_picture(a)}
    for (b, y), ds in need.items():
        shots = {d: {p[0]: read_picture(got[(l, d.isoformat(), p[0])], crop[p[0]]) if crop[p[0]].any() else (EMPTY, EMPTY)
                     for p in box_parts(*b) if p[0] in crop and (not crop[p[0]].any() or (l, d.isoformat(), p[0]) in got)} for l, d in ds}
        m = measure(*b, crop, shots)
        if not m or m["pictures"] < len(ds):
            continue                 # read again next time: a year read in part would make "usual" too low for good
        pct = None if m["seen_pct"] < MIN_SEEN else round(min(100.0, m["crop_wet_pct"] * (MODIS_TO_VIIRS if ds[0][0] == MODIS else 1)), 2)
        store.setdefault(key(b), {}).setdefault(half, {})[str(y)] = {"pct": pct, "seen_pct": m["seen_pct"]}
    if need:
        USUAL.write_text(json.dumps({"_meta": {"what": "% of the seen cropland in a 2-degree box under water in one half month, per year; MODIS years times modis_to_viirs; "
                                               "pct null = under half of the cropland was seen", "modis_to_viirs": MODIS_TO_VIIRS, "source": f"NASA GIBS {VIIRS}, {MODIS}, {LAND}"},
                                     "boxes": store}, separators=(",", ":"), sort_keys=True))
    keep = {str(y) for y in range(newest.year - 5, newest.year)}
    return {b: {y: v["pct"] for y, v in store.get(key(b), {}).get(half, {}).items() if y in keep and v["pct"] is not None} for b in boxes}
