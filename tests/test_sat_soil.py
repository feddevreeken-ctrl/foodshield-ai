#!/usr/bin/env python3
"""The soil layer: how a reading is judged, how the usual is drawn, and that the published file is whole."""
import json
import sys
from datetime import date
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import refresh_sat_soil as S  # noqa: E402


def test_judge():
    past = [300 + 5 * n for n in range(31)]      # 300 to 450 mm, usual 375
    assert S.judge(250, past)["class"] == "driest"
    assert S.judge(306, past)["class"] == "dry"
    assert S.judge(375, past)["class"] == "usual"
    assert S.judge(449, past)["class"] == "wet"
    assert S.judge(499, [500 + n / 10 for n in range(31)])["class"] == "usual", "a millimetre is no dry soil"
    assert S.judge(300, past[:10]) is None and S.judge(float("nan"), past) is None


def test_around():
    assert S.around(date(2026, 12, 15)) == (12, 1, 0.0)
    a, b, w = S.around(date(2027, 1, 1))
    assert (a, b) == (12, 1) and 0.5 < w < 0.6
    assert S.around(date(2026, 3, 1))[:2] == (2, 3)


def test_usual_years():
    past = [[y * 100 + m for m in range(1, 13)] for y in range(3)]      # 2023, 2024, 2025
    got = S.usual_years(past, date(2026, 12, 25), 2023)
    assert len(got) == 2, "December 2025 has no January after it in the record"
    w = S.around(date(2026, 12, 25))[2]
    assert abs(got[0] - ((1 - w) * 12 + w * 101)) < 1e-9, "December goes with the January after it"
    assert len(S.usual_years(past, date(2026, 7, 1), 2023)) == 3


def test_cell():
    assert S.cell(89.75, 0.25) == (0, 0) and S.cell(-0.25, -0.25) == (180, 719)
    g = np.full((3, 720), np.nan)
    g[1, 719] = 7
    assert S.pick(g, (1, 0)) == 7, "a coast reads its land neighbour, also across 0 degrees"


def test_published():
    d = json.loads((ROOT / "data/sat_soil.json").read_text())["data"]
    regions = json.loads((ROOT / "data/crop_signals.json").read_text())["data"]["regions"]
    assert len(d["regions"]) > 0.9 * len(regions) and d["years"][0] == 1995
    assert all(r["dry"]["harvests"] > 100 for r in d["record"])
    assert sum(x["class"] == "usual" for x in d["regions"].values()) > 0.4 * len(d["regions"]), "half the world cannot be unusual"


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
