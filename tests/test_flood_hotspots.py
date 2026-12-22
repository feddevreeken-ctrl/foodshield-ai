"""The flood mark sits on a real flood pixel, and only regions with water in their box are listed."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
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


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
