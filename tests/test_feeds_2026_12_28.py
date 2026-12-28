"""28 Dec 2026: three feeds that stayed on old data, or a run that turned red, for the wrong reason. No network.
Run: python3 tests/test_feeds_2026_12_28.py"""
import sys, tempfile
from datetime import date
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import _flood_cropland as FC
import build_sst_composites as sst
import run_all

# --- floods: a tile NASA has no picture for is an answer, not a failed read
newest = date(2026, 12, 27)
crop = {(x, 1): np.ones((FC.SIDE, FC.SIDE), bool) for x in range(20)}
blank, water = np.zeros((FC.SIDE, FC.SIDE, 4), np.uint8), np.full((FC.SIDE, FC.SIDE, 4), 175, np.uint8)
hole = (date(2026, 12, 21).isoformat(), (0, 1))
real = FC.fetch_many, FC.DAYS
with tempfile.TemporaryDirectory() as d:
    FC.DAYS = Path(d)
    FC.fetch_many = lambda jobs, _end: {j: (blank if (j[1], j[2]) == hole else water) for j in jobs}
    first = FC.recent(crop, newest, 0)[1]
    again = FC.recent(crop, newest, 0)[1]                       # only the hole is asked again
    FC.fetch_many = lambda jobs, _end: {}
    down = FC.recent({**crop, (99, 1): crop[(0, 1)]}, newest, 0)[1]
FC.fetch_many, FC.DAYS = real
assert first["read"] == first["asked"] == 100 and first["blank"] == 1
assert (again["asked"], again["read"], again["blank"], again["needed"], again["newest_failed"]) == (1, 1, 1, 100, 0)
assert down["read"] == 0 and down["newest_failed"] == 1 and down["newest_needed"] == 21     # no answer still counts as unread

# --- rain record: THREDDS down, the download host is read; both down, the cached copy; nothing at all, an error
real = sst._dap_months, sst._download_precl, sst.CACHE
def dead(*_a):
    raise RuntimeError("504")
with tempfile.TemporaryDirectory() as d:
    sst.CACHE, sst._dap_months = Path(d), dead
    sst._download_precl = lambda: Path(d) / "precl_2.5deg_947m_rows7-58.nc"
    assert sst._precl_path().name.startswith("precl_2.5deg_947m")
    sst._download_precl = dead
    try:
        sst._precl_path()
        raise AssertionError("no source and no cache must fail")
    except RuntimeError:
        pass
    (Path(d) / "precl_2.5deg_946m_rows7-58.nc").write_bytes(b"x")
    assert sst._precl_path().name.startswith("precl_2.5deg_946m")
sst._dap_months, sst._download_precl, sst.CACHE = real

# --- the run: files kept because FPMA had no prices are one failure; a crash in one of them is not grouped
real = run_all.stored
why = {"enso_price_analogs.json": "FPMA served no CPI-deflated prices for any analog series",
       "enso_price_counterfactual.json": "FPMA served real prices for 0 of the 8 committed series",
       "enso_price_risk.json": "refresh failed: TypeError: x"}
run_all.stored = lambda f: {"_meta": {"kept_last_good": {"reason": why[f]}}} if f in why else None
why["enso_price_outlook.json"] = "refresh failed: NoAnswer: GET https://fpma.fao.org/giews/v4/x failed after 5 attempts: 504"
labels = [s[0] for s in run_all.STEPS if s[2] in why]
assert len(labels) == 4 and len(run_all._fpma_down(labels)) == 3 and run_all._fpma_down([]) == []
run_all.stored = real
print("ok: flood holes, rain fallback, one source one failure")
