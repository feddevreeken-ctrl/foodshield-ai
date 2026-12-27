"""A missing or partial reading never crashes the level build, never gives an untested level, and never takes a flag away in silence."""
import datetime as dt
import gzip
import json
from pathlib import Path

import _conflict_rules as CR
import _crop_ladder_live as LL
import _hazard_ladder as HL
import _perennial_stress as PS

DATA = Path(__file__).resolve().parent.parent / "data"
TODAY = dt.date(2026, 12, 26)
ref = json.loads(gzip.decompress((DATA / "ref" / "harvest_chance.json.gz").read_bytes()))
base = {"rid": "x", "today": TODAY, "raw": "off season", "ref": ref, "z": {}, "sensitive": set(), "sig": {"sens": {}}, "fam": set(), "rows": None, "rain_rec": {}, "temps": None,
        "lat": 10, "lon": 0, "cell": (0, 0), "mb": None, "humid": False, "proven_country": True, "season_start": None, "last": None, "closed": None, "veg_day": None}
cal = {"perennial": False, "plant": [6, 7], "harvest": [10, 11]}
no = {"tested": False, "why": "no_reading"}

# a closed season without a plant reading: a crop or a country without a tested chance stays untested (this raised KeyError)
for iso, crop in (("IND", "rice"), ("BRA", "cotton"), ((ref["no_skill_countries"] or ["ZZZ"])[0], "corn")):
    got = LL.assess({**base, "iso": iso, "crop": crop, "cal": cal, "stage": "off season", "ch": no, "rule": "none"})
    assert got["tested"] is False and got["result"] is None, (iso, crop, got)

# the rain file is gone: a Raised risk of last week stands, and says since when
sig = {"sens": {"dry": 2}, "vhi": {"basis": "observed"}}
rows = [[y, w, 0, 0, 50.0 if y == 2026 else 30.0 + (y * 7) % 40] for y in range(1995, 2027) for w in range(1, 52)]
grow = {**base, "iso": "IND", "crop": "rice", "cal": {"perennial": False, "plant": [10, 11], "harvest": [2, 3]}, "stage": "growing", "raw": "growing", "ch": {"tested": False, "why": "no_skill_crop"},
        "rule": "none", "sig": sig, "rows": rows, "veg_day": TODAY, "season_start": dt.date(2026, 10, 1)}
got = LL.assess({**grow, "last": ("monitor", "2026-12-20")})
assert (got["level"], got["held_from"]) == ("monitor", "2026-12-20"), got
assert LL.assess({**grow, "last": None})["level"] == "none"

# a hazard step ends after a week under its line, not after one cloudy picture
step = {"level": "warning", "since": "2026-12-10", "met": "2026-12-22", "action": "x"}
assert HL.carry(None, "2026-12-26", step) == step and HL.carry(None, "2027-01-05", step) is None

# a month that missed one pentad is filled as soon as the pentad is there
n = (2026 * 12 + 10) - PS.FIRST       # months January 1981 to October 2026
store = {"rain": {"a": [10] * n, "b": [10] * (n - 1) + [None], **{str(i): [10] * n for i in range(8)}}, "regions": {}}
pent = {f"2026_{9 * 6 + k}": {c: 5.0 for c in store["rain"]} for k in range(1, 7)}
assert PS.update_store(store, pent, None, None, dt.date(2026, 11, 3)) and store["rain"]["b"][-1] == 30

# an unread usual level is said, not passed off as "not above usual"
assert "could not be read" in CR.national_verdict("XXX", CR.COUNTRY_DEATHS + 1, 0.1, None)["why"]
print("[OK] missing inputs")
