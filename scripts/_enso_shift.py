"""What El Nino adds to the chance of a poor harvest, region group by region group. One module for the test (build_enso_shift.py), the
replay (build_ladder_record.py) and the live run, so the record is that of the rule on the page.

A shift is a step on the log-odds of the chance, one for a weak (0.5-1.0) and one for a strong (1.0 or more) El Nino. It does not grow
with the strength beyond that: in 1983-2024 a weak one did as much harm in southern Africa as a strong one. ONI is NOAA CPC's
three-month mean that was out in the month of the reading (centred two months earlier).
"""
import math

WEAK, STRONG = 0.5, 1.0
SUMMER = ("corn", "sorghum", "millet", "soybeans", "sunflower", "groundnuts", "beans", "cowpeas", "cotton")
# Groups with a published dry signal and official yields on file. Latitude splits them where the literature puts the edge of the signal.
GROUPS = {
    "southern_africa_south": {"name": "Africa south of 15°S", "iso": ("ZAF", "ZWE", "ZMB", "MWI", "MOZ", "BWA", "NAM", "LSO", "SWZ", "MDG"), "lat": (-90, -15), "crops": SUMMER},
    "southern_africa_north": {"name": "Zambia, Malawi, Mozambique and Madagascar north of 15°S", "iso": ("ZMB", "MWI", "MOZ", "MDG"), "lat": (-15, 0), "crops": SUMMER},
    "brazil_north": {"name": "Brazil north of 18°S", "iso": ("BRA",), "lat": (-18, 10), "crops": (*SUMMER, "rice")},
    "brazil_south": {"name": "Brazil south of 18°S", "iso": ("BRA",), "lat": (-90, -18), "crops": (*SUMMER, "rice")},
    "sahel": {"name": "the Sahel", "iso": ("SEN", "MLI", "BFA", "NER", "TCD", "MRT", "NGA"), "lat": (-90, 90), "crops": SUMMER},
    "ethiopia": {"name": "Ethiopia", "iso": ("ETH",), "lat": (-90, 90), "crops": SUMMER},
    "india": {"name": "India", "iso": ("IND",), "lat": (-90, 90), "crops": (*SUMMER, "rice")},
}


def group(iso, crop, lat):
    crop = "corn" if crop == "maize" else crop
    return next((k for k, g in GROUPS.items() if iso in g["iso"] and g["lat"][0] < lat <= g["lat"][1] and crop in g["crops"]), None)


def state(oni):
    return None if oni is None or oni < WEAK else "strong" if oni >= STRONG else "weak"


def known(oni, year, month):
    """The ONI that was out in that month. oni: {(year, middle month): value}."""
    t = year * 12 + month - 3
    return oni.get((t // 12, t % 12 + 1))


def move(p, shift):
    """The chance after the shift."""
    q = math.log(p / (1 - p)) + shift
    return min(0.95, 1 / (1 + math.exp(-q)))


def own(rec):
    """Has this crop itself suffered? 7 or more harvests in such years, poor ones 1.5 times as common as without (build_enso_shift.by_crop)."""
    return bool(rec) and rec["harvests"] >= 7 and rec["poor"] / rec["harvests"] >= 1.5 * rec["poor_without"] / rec["harvests_without"]


def live(ref, iso, crop, lat, oni):
    """{shift, state, name, record} for a region today, or None where El Nino has no proven effect or is not on."""
    g, s = group(iso, crop, lat), state(oni)
    got = ((ref["groups"].get(g) or {}).get(s) or {}) if g and s else {}
    return {"group": g, "state": s, "name": GROUPS[g]["name"], "oni": oni, **{k: got[k] for k in ("shift", "record")}, "crop": (got.get("crops") or {}).get(crop)} if got.get("used") else None
