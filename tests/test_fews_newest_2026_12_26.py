#!/usr/bin/env python3
"""FEWS NET: the newest report wins, projections come from the same report, and as_of is the report month, not the run day."""
import os
import sys
from datetime import date

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts"))
import refresh_fews as F  # noqa: E402


def row(scen, rep, start, end, phase, fnid="NG01"):
    return {"_scenario": scen, "reporting_date": rep, "projection_start": start, "projection_end": end, "value": phase, "fnid": fnid}


def test_newest_report_wins_over_older_and_worse():
    s = F._summarize_country([row("ML1", "2026-06-01", "2026-06-01", "2026-09-30", 4), row("ML1", "2026-10-01", "2026-11-01", "2027-01-31", 3),
                              row("ML1", "2026-10-01", "2026-11-01", "2027-01-31", 2),
                              row("CS", "2026-07-01", "2026-07-01", "2026-07-31", 4), row("CS", "2026-10-01", "2026-10-01", "2026-10-31", 3)])
    assert s["projected"]["phase"] == 3 and s["projected"]["areas"] == 2 and s["projected"]["areas_at_phase"] == 1, s
    assert s["current"]["phase"] == 3 and s["current"]["reporting_date"] == "2026-10-01", s
    assert "Nov 2026" in s["projected"]["period_label"] and "Jan 2027" in s["projected"]["period_label"]


def test_country_phase_needs_a_fifth_of_the_areas():
    cs = lambda phases: F._summarize_country([row("CS", "2026-10-01", "2026-10-01", "2026-10-31", p) for p in phases])["current"]
    nga = cs([4] * 5 + [3] * 90 + [2] * 210)
    assert (nga["phase"], nga["areas_at_phase"], nga["worst"], nga["areas_at_worst"], nga["areas"]) == (3, 95, 4, 5, 305), nga
    assert cs([4] * 2 + [2] * 8)["phase"] == 4 and cs([4] + [2] * 9)["phase"] == 2      # exactly 20% counts; 10% does not
    assert cs([4])["phase"] == 4        # a national row keeps its phase


def test_request_asks_for_areas_and_recent_periods():
    p = F._area_params("NG", "CS", date(2026, 12, 26))
    assert p["country_code"] == "NG" and p["start_date"] == "2026-08-23" and "fnid" not in p
    assert F._is_area({"fnid": "NG01"}) and not F._is_area({"fnid": "NG"})


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn(); print("ok", name)
