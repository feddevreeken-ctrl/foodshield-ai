#!/usr/bin/env python3
"""Hand-run test: did El Niño winters come before poor harvests of tree crops and sugarcane? Writes data/ref/enso_tree_test.json, read by _enso_shift.py.

Plan, fixed before the first run (26 Dec 2026): groups from the literature; FAOSTAT official national yields off a nine-year mean; poor = 10% or more
below. An El Niño year is one whose winter (December) had an ONI of 0.5 or more; its harvest is that of the year after. It counts where poor harvests
were 1.5 times as common in 1983-2012 and again in 2013-2024, with five or more El Niño years to 2012. 14 groups were looked at, so one could pass by
luck, and the cases are few: alone it gives a Watch, and with a water shortage read in the field a Monitor. Never more.
"""
import json
from datetime import date

import numpy as np

import build_crop_effects as BC
import build_enso_model as M
import build_enso_shift as BS
from _common import DATA_DIR
from _enso_shift import TREES, WEAK

ERAS = {"1983-2012": (1983, 2012), "2013-2024": (2013, 2024)}


def main():
    oni = BS.oni_file()
    fao = M.load_faostat({**BC.ITEMS, "Oil palm fruit": "palm_oil", "Coffee, green": "coffee", "Cocoa beans": "cocoa", "Sugar cane": "sugarcane"})
    out = {}
    for key, g in TREES.items():
        cases = []
        for iso in g["iso"]:
            for crop in g["crops"]:
                d = (fao.get(iso) or {}).get(crop) or {}
                ys = [y for y in sorted(d) if d[y].get("yield") and d[y].get("official")]
                if len(ys) >= 15:
                    cases += [(y, 100 * (np.exp(v) - 1) <= -10) for y, v in zip(*M.detrend(ys, [d[y]["yield"] for y in ys]))]
        eras = {}
        for era, (a, b) in ERAS.items():
            on = [(y, p) for y, p in cases if a <= y <= b and oni.get((y - 1, 12), 0) >= WEAK]
            off = [p for y, p in cases if a <= y <= b and oni.get((y - 1, 12), 0) < WEAK]
            eras[era] = {"poor_pct": round(100 * float(np.mean([p for _, p in on]))) if on else None, "without_pct": round(100 * float(np.mean(off))) if off else None,
                         "harvests": len(on), "years": len({y for y, _ in on}), "harvests_without": len(off)}
        ok = all(e["harvests"] and e["poor_pct"] > 0 and e["poor_pct"] >= 1.5 * e["without_pct"] for e in eras.values()) and eras["1983-2012"]["years"] >= 5
        out[key] = {"name": g["name"], "used": bool(ok), "eras": eras}
        print(key, "USED" if ok else "-", eras)
    doc = {"built": date.today().isoformat(), "method": __doc__, "source": "FAOSTAT crop yields (official figures), NOAA CPC ONI", "groups": out}
    (DATA_DIR / "ref" / "enso_tree_test.json").write_text(json.dumps(doc, indent=1, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    main()
