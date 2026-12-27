"""The flood mark sits on a real flood pixel, and only regions with water in their box are listed."""
import sys
import tempfile
from datetime import date, timedelta
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import _flood_cropland as FC
import build_flood_hotspots as F


def test_densest_is_a_flood_pixel_in_the_biggest_patch():
    patch = [(x, y) for x in range(200, 210) for y in range(10, 20)]
    assert F.densest([(5, 250), (6, 250)] + patch) in patch


def test_pixel_position_matches_the_tile_centre():
    la, lo = F._px_latlon(37, 30, 127.5, 127.5)
    c = F._centre(37, 30)
    assert abs(la - c[0]) < 0.01 and abs(lo - c[1]) < 0.01


def test_crop_regions_need_enough_water_inside_the_box():
    regs = [{"id": "wet", "lat": 10.0, "lon": 20.0}, {"id": "far", "lat": 14.0, "lon": 20.0}, {"id": "thin", "lat": -5.0, "lon": 0.0}]
    water = [(10.9, 20.9)] * 3 + [(9.1, 19.1)] * 2 + [(11.2, 20.0)] * 9 + [(-5.0, 0.0)] * 3
    assert F.crop_regions_hit(regs, water) == [{"id": "wet", "flood_px": 5}]


def test_land_tiles_keep_deltas_and_skip_open_ocean():
    land = F.land_tiles()
    tile = lambda la, lo: (int((lo + 180) / 360 * 64), F._row(la))
    for la, lo in ((23.5, 90.0), (10.0, 105.5), (30.0, 31.0), (-17.8, 177.9), (-33.4, -59.1)):
        assert tile(la, lo) in land, (la, lo)
    assert tile(-30, -120) not in land and tile(35, -45) not in land
    assert len(land) < 2600


def test_clear_sky_cloud_and_missing_are_told_apart():
    a = np.zeros((256, 256, 4), np.uint8)
    a[:, :, 2] = 1                               # "no water": a clear colour of its own
    a[0, :64] = (175, 175, 175, 255)             # cloud
    a[0, 64:128] = (0, 0, 0, 0)                  # no data
    a[1, :10], a[1, 10:20], a[1, 20:30] = (250, 30, 36, 255), (255, 255, 0, 255), (50, 210, 245, 255)      # flood, recurring flood, a river
    crop = np.ones((256, 256), bool)
    crop[1, 0] = False
    seen, wet = FC.read_picture(a, crop)
    assert seen.sum() == 256 * 256 - 128 - 1 and wet.sum() == 19


def test_pictures_are_laid_over_each_other_and_overlap_counts_once():
    la, lo = 10.0, 20.0
    tiles = {p[0] for p in FC.box_parts(la, lo)}
    full, none = np.ones((256, 256), bool), np.zeros((256, 256), bool)
    crop = {t: full for t in tiles}
    left = none.copy()
    left[:, ::2] = True
    d = date(2026, 12, 24)
    shots = {d: {t: (left, left) for t in tiles}, d + timedelta(days=2): {t: (~left, none) for t in tiles}}
    m = FC.measure(la, lo, crop, shots)
    assert m["seen_pct"] == 100 and 49 < m["crop_wet_pct"] < 51 and m["pictures_wet"] == 1
    shots[d + timedelta(days=2)] = {t: (left, left) for t in tiles}
    assert FC.measure(la, lo, crop, shots)["pictures_wet"] == 1      # two days apart: the same water, seen on a shared day
    shots[d - timedelta(days=3)] = {t: (left, left) for t in tiles}
    m = FC.measure(la, lo, crop, shots)
    assert m["pictures_wet"] == 2 and m["first_wet"] == "2026-12-21" and m["days_wet"] == 6
    shots[d] = {}
    assert FC.measure(la, lo, crop, shots)["pictures"] == 2          # a picture with a missing tile is left out
    assert FC.measure(la, lo, {}, shots) is None


def test_a_stored_picture_reads_back_and_a_broken_one_is_read_again():
    keep = FC.DAYS
    with tempfile.TemporaryDirectory() as tmp:
        FC.DAYS = Path(tmp) / "d"
        try:
            m = np.random.default_rng(1).random((256, 256)) > 0.5
            FC.save_day(date(2026, 12, 24), {(3, 200): (FC._pack(m), FC._pack(~m))})
            got = FC.load_day(date(2026, 12, 24))
            assert list(got) == [(3, 200)] and (FC._unpack(got[(3, 200)][0]) == m).all() and (FC._unpack(got[(3, 200)][1]) == ~m).all()
            (FC.DAYS / "2026-12-24.xz").write_bytes(b"broken")
            assert FC.load_day(date(2026, 12, 24)) == {} and FC.load_day(date(2026, 12, 21)) == {}
        finally:
            FC.DAYS = keep


def test_a_blank_tile_is_no_picture_but_dry_land_is():
    a = np.zeros((FC.SIDE, FC.SIDE, 4), np.uint8)
    a[..., :3] = FC.NODATA_RGB
    assert FC._no_picture(a)
    a[..., :3] = [c ^ 1 for c in FC.NODATA_RGB]      # clear, but another colour: "no water"
    assert not FC._no_picture(a)


def test_a_run_cut_short_is_not_dry_land():
    m = {"pictures": F.MIN_PICTURES - 1, "crop_mapped_km2": 5000, "seen_pct": 90, "crop_wet_pct": 0, "pictures_wet": 0}
    assert F.judge({"crop": "corn"}, m, None)[0] == "not_seen"
    assert F.judge({"crop": "corn"}, {**m, "pictures": 6}, None)[0] == "normal"


def test_window_is_fifteen_days_on_a_fixed_grid():
    for k in range(3):
        d = date(2026, 12, 24) + timedelta(days=k)
        p = FC.pictures(d)
        assert p[-1] == d and (d - p[0]).days < 15 and sum(map(FC.on_grid, p)) == 5


def test_a_clear_day_in_fifteen_lifts_the_cloud():
    k = 256 // F.CELL
    x, y = 32, 31                                # zoom 6: the tile with 0 to 5.6 east, 0 to 5.6 north
    box = (2.8, 2.8)
    tile = lambda bits: {(x + i, y + j): np.packbits(np.full(k * k, bits, bool)) for i in range(-1, 2) for j in range(-1, 2)}
    assert F.cloud_share(*box, tile(False)) == 1 and F.cloud_share(*box, tile(True)) == 0
    assert F.cloud_share(*box, {}) is None, "a tile that was not read is not called clear or cloudy"
    im = np.zeros((256, 256, 4), np.uint8)
    im[:, :, 2] = 1
    im[:128] = (*FC.CLOUD_RGB, 255)
    c = np.unpackbits(F.clear_cells(im))[:k * k].reshape(k, k)
    assert not c[: k // 2].any() and c[k // 2:].all()


def test_the_largest_waters_are_one_per_area_with_a_town():
    s = lambda la, lo, n: {"lat": la, "lon": lo, "flood_px": n}
    got = F.largest_waters([s(9.5, 31.7, 90), s(9.6, 31.8, 80), s(15.5, 32.5, 70), s(-50, -140, 60)])
    assert [w["flood_px"] for w in got] == [90, 70, 60], "the second one is in the same area as the first"
    assert got[1]["near"] and got[1]["km"] < 50 and got[2]["near"] is None, "no town is named in mid-ocean"


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
