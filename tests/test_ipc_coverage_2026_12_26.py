#!/usr/bin/env python3
"""A count from part of a country never stands as the country's total; the newest nationwide IPC analysis leads instead."""
import os
import sys
from datetime import date

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts"))
import refresh_ipc as R  # noqa: E402

TODAY = date(2026, 12, 26)
LABS = ("current", "first projection", "second projection")
HEAD = "Date of analysis,Country," + ",".join(
    f"{l.capitalize()} from,{l.capitalize()} to,Population analyzed {l}," + ",".join(f"Phase {k} number {l}" for k in range(1, 6)) for l in LABS)


def line(day, iso, *periods):
    cells = [day, iso]
    for i in range(3):
        cells += [str(x) for x in periods[i]] if i < len(periods) else [""] * 8
    return ",".join(cells)


def hist(*lines):
    return R._parse_history("\ufeff" + "\n".join((HEAD,) + lines))


SUDAN = hist(
    line("Jan 2026", "SDN", ("2026-02-01", "2026-05-31", 47535794, 12069469, 15999822, 14316494, 5015231, 134808),
         # the file calls this one nationwide, its phases add up to a sixth of the country
         ("2026-06-01", "2026-09-30", 47535794, 737813, 1977719, 3126748, 2247617, 199713),
         ("2026-10-01", "2027-01-31", 8289603, 1028735, 2362250, 3077281, 1749927, 71424)),
    line("Sep 2025", "SDN", ("2025-09-01", "2025-09-30", 47490883, 11294046, 14955784, 14523011, 6342656, 375389)))


def partial(count=4898632, cov=0.161):
    return {"SDN": {"phase3plus_pct": 59.0, "phase3plus_count": count, "phase5_count": 71424, "period": "Oct 2026 - Jan 2027 (2nd Projection)",
                    "analysis_date": "2026-01-15", "national_population": 51662147, "analysis_coverage_ratio": cov,
                    "national_phase3plus_pct": 9.5, "count_scope": "partial", "country": None}}


def test_nationwide_analysis_leads_with_its_own_period():
    r = R._prefer_nationwide(partial(), SUDAN, TODAY)["SDN"]
    assert r["phase3plus_count"] == 19466533 and r["phase3plus_pct"] == 41.0 and r["phase5_count"] == 134808, r
    assert r["period"] == "Feb 2026 - May 2026 (Current)" and r["analysis_date"] == "2026-01-01"
    assert r["partial_analysis"]["phase3plus_count"] == 4898632 and r["partial_analysis"]["analysis_coverage_ratio"] == 0.161


def test_national_row_is_left_alone():
    d = partial(); d["SDN"]["count_scope"] = "national"
    assert R._prefer_nationwide(d, SUDAN, TODAY)["SDN"]["phase3plus_count"] == 4898632


def test_no_usable_nationwide_analysis_stays_partial():
    old = hist(line("Oct 2024", "SDN", ("2024-10-01", "2024-12-31", 47000000, 7388526, 15622067, 15894224, 8098590, 525029)))
    for h, d in (({}, partial()), (old, partial()), (SUDAN, partial(count=30_000_000))):   # none, over two years old, smaller than the part
        r = R._prefer_nationwide(d, h, TODAY)["SDN"]
        assert r["count_scope"] == "partial" and "partial_analysis" not in r, r


def test_history_down_keeps_the_previous_nationwide_figure():
    prev = R._prefer_nationwide(partial(), SUDAN, TODAY)
    r = R._prefer_nationwide(partial(count=5_000_000), None, TODAY, prev)["SDN"]
    assert r["phase3plus_count"] == 19466533 and r["partial_analysis"]["phase3plus_count"] == 5_000_000
    assert R._prefer_nationwide(partial(), None, TODAY, {})["SDN"]["count_scope"] == "partial"


def test_standing_crisis_names_the_part_and_the_last_nationwide_count():
    import build_standing_events as E
    row = R._prefer_nationwide(partial(), SUDAN, TODAY)["SDN"]
    row["partial_analysis"]["assessed_population"] = 8302766
    nga = {"current_phase": 3, "worst_area_phase": 4, "areas_rated": 305, "areas_at_current_phase": 90, "current_period": "Oct 2026"}
    feeds = {"ipc.json": {"SDN": row}, "fews.json": {"NGA": nga, "SOM": dict(nga, worst_area_phase=5, areas_at_worst_phase=1)}}
    E._load = lambda name: (feeds.get(name, {}), {})
    E.load_input = lambda name: (feeds.get(name, {}), {}, None)
    cards = {k: str(c) for c in E.build(TODAY) for k in ("Sudan", "Nigeria", "Somalia") if k in str(c)}
    assert "16% of the population" in cards["Sudan"] and "19.5" in cards["Sudan"] and "4.9" in cards["Sudan"], cards["Sudan"]
    assert "Nigeria" not in cards, "one area in Emergency is not a country in Emergency"
    assert "1 of 305 areas at Phase 5" in cards["Somalia"], "famine in one area always counts"


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn(); print("ok", name)
