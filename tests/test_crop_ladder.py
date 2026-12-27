"""The four steps of a crop level (scripts/_crop_ladder.py, _crop_ladder_live.py): common sense for every crop, no look-ahead, the published
record, and today's file. Run: python3 tests/test_crop_ladder.py [-v]"""
import gzip
import json
import sys
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import _crop_ladder as CL
import _enso_shift as NS  # noqa: E402
import _crop_ladder_live as LL  # noqa: E402
import _harvest_chance as H  # noqa: E402
import _level_history as LH  # noqa: E402
import build_crop_signals as B  # noqa: E402
import build_ladder_record as BL  # noqa: E402
import _outside_witness as OW  # noqa: E402
import refresh_crop_reports as RP  # noqa: E402

REG = json.loads((ROOT / "data/crop_signals.json").read_text())["data"]["regions"]
BY = {r["id"]: r for r in REG}
CAL = {"plant": [4], "harvest": [9], "perennial": False}
S = CL.STEP


def weeks(*recent):
    """Weekly plant health from 1982; recent = values of the last reads, four weeks apart, oldest first."""
    rows = [[y, w, None, None, 40 + (7 * y + w) % 20] for y in range(1982, 2027) for w in range(1, 53) if y < 2026 or w <= 33]
    for n, v in enumerate(reversed(recent)):
        for r in rows[-4 * n - 4:len(rows) - 4 * n]:
            r[4] = v
    return rows


def spell(end, spi, mm, normal):
    return {"from": (date.fromisoformat(end) - timedelta(days=29)).isoformat(), "to": end, "spi": spi, "mm": mm, "normal_mm": normal}


def region(crop, rows, *, now=(0.0, 100, 100), july=None, day=date(2026, 8, 18), cal=CAL, stage="growing", sens=None, **more):
    c = {"rid": "x", "iso": "XXX", "crop": crop, "cal": cal, "today": day, "stage": stage, "raw": stage, "ch": {"tested": False, "why": "no_skill_crop"}, "ref": {}, "sensitive": {7, 8}, "z": {},
         "sig": {"sens": sens or {"dry": 1, "hot": 2, "cold": 2, "wet": 1}, "vhi": {}}, "fam": {}, "rule": "none", "rows": rows, "temps": None, "lat": 45.0, "lon": 5.0, "cell": None, "mb": B.EW._months_between,
         "humid": False, "proven_country": True, "season_start": date(2026, 4, 1), "last": None, "closed": None, "veg_day": date(2026, 8, 18),
         "rain_rec": {"d30": spell(day.isoformat(), *now), "stages": [{"to": "2026-08-31", "driest": spell("2026-07-20", *july)}] if july else []}}
    for k, v in more.items():
        (c["sig"] if k in ("irrigated_pct", "hot_days", "cold_nights", "flood", "soil") else c)[k] = v
    return c


level = lambda *a, **k: LL.assess(region(*a, **k))["level"]   # noqa: E731
DRY, WEAK, FINE = (-2.0, 20, 90), weeks(5, 5, 5), weeks()
ANNUAL = sorted(CL.KEY)


def test_a_normal_season_gives_no_step():
    assert {level(c, FINE) for c in ANNUAL} == {"none"}


def test_drought_seen_twice_is_a_warning_only_where_such_readings_proved_themselves():
    for c in ANNUAL:
        most = "watch" if c in CL.MONITOR_UNPROVEN else "monitor"
        assert level(c, WEAK, now=DRY, july=DRY) == ("warning" if c in CL.SHOWN else most), c
        assert level(c, WEAK, now=DRY, july=DRY, proven_country=False) == most, c


def test_rain_alone_over_healthy_plants_is_no_level_and_small_rain_is_no_drought():
    for c in [*ANNUAL, "chia"]:                 # chia has no key months on file
        assert level(c, FINE, now=(-3.0, 0, 90), july=(-3.0, 0, 90)) == "none", c
        assert level(c, None, now=(-3.0, 0, 90)) == "watch", (c, "plants not read: the rain is all there is")
        assert level(c, FINE, now=(-3.0, 0, 90), stage="planting") == "watch", (c, "seed needs a moist bed")
        assert level(c, FINE, now=(-2.5, 230, 400)) == "none", (c, "less than usual, more than the crop uses")
        assert level(c, FINE, now=(-2.5, 2.6, 12.4)) == "none", (c, "desert: 2.6 mm against 12.4 mm")


def test_worse_readings_never_give_a_lower_step():
    seq = [(FINE, (0, 90, 90)), (FINE, (-1.2, 50, 90)), (weeks(50, 50, 5), (-1.2, 50, 90)), (WEAK, (-2, 20, 90))]
    for c in ANNUAL:
        got = [S[level(c, r, now=n, july=n)] for r, n in seq]
        assert got == sorted(got), (c, got)


def test_irrigated_land():
    for c in ANNUAL:
        assert level(c, FINE, now=DRY, july=DRY, irrigated_pct=95) == "none", c
        assert level(c, WEAK, now=DRY, july=DRY, irrigated_pct=95) == "watch", (c, "weak plants alone said nothing on irrigated land")


def test_planting_dispute_heat_and_frost():
    hot = {"points": 2}
    for c in ANNUAL:
        assert S[level(c, WEAK, now=DRY, july=DRY, stage="planting")] <= 2, c
        assert S[level(c, WEAK, now=DRY, july=DRY, cal={**CAL, "disputed": "x"})] == 1, c
        assert level(c, FINE, hot_days=hot) == "watch", (c, "heat alone")
        assert level(c, FINE, cold_nights={"points": 2}) == ("warning" if c in CL.SHOWN else "monitor"), (c, "a killing frost needs no second reading")


def test_flood_water_never_sets_a_step():
    for c in ANNUAL:
        assert level(c, FINE, flood={"fired": True}, sens={"flood": 2}) == "none", c


def test_an_alert_needs_two_witnesses():
    weak, strong = (0.2, 0.2), (0.6, 0.25)
    assert CL.route_a([weak, strong]) == 3 and CL.route_a([strong, strong]) == 4, "a second reading confirms the first"
    assert CL.route_a([strong, strong], here=False) == 3, "no harvest record here: never an Alert"
    assert CL.route_a([(0.6, 0.25, 0.4)]) == 4, "weak plants and an El Nino"
    assert CL.route_a([(0.6, 0.25, 0.25)] * 2) == 3, "an El Nino over normal plants is one sign, however often it is read"


def test_el_nino_counts_only_where_it_passed():
    doc = json.loads((ROOT / "data/ref/enso_shift.json").read_text())
    used = {(g, s) for g, x in doc["groups"].items() for s in ("weak", "strong") if x[s]["used"]}
    assert used == {("southern_africa_south", "weak"), ("southern_africa_south", "strong"), ("southern_africa_north", "weak"), ("brazil_north", "strong")}
    for g, s in used:
        for era, x in doc["groups"][g][s]["eras"].items():
            assert x["poor_pct"] >= 1.5 * doc["groups"][g]["without"][era]["poor_pct"], (g, s, era)
        assert doc["groups"][g][s]["shift"] > 0
    assert NS.live(doc, "ZAF", "maize", -27, 2.7) and not NS.live(doc, "ZAF", "wheat", -33, 2.7), "winter wheat is not a summer crop"
    assert not NS.live(doc, "ZAF", "maize", -27, 0.3) and not NS.live(doc, "ZAF", "maize", -27, None) and not NS.live(doc, "IDN", "rice", -7, 2.7)
    assert NS.known({(2026, 10): 2.7, (2026, 11): 9.0}, 2026, 12) == 2.7, "never a month that was not out yet"
    assert [NS.group("MOZ", "corn", y) for y in (-15, -14.9)] == ["southern_africa_south", "southern_africa_north"]


def test_far_ahead_the_record_of_el_nino_years_counts_itself():
    assert CL.nino_step(0, 5, 0, clear=True) == 3 and CL.nino_step(0, 5, 0) == 2 and CL.nino_step(0, 4, 0, clear=True) == 2 and CL.nino_step(0, 7, 0, clear=True) == 0
    assert CL.nino_step(0, 3, 0, own=False) == 0 and CL.nino_step(1, 3, 0, own=False) == 1, "a crop that was never hurt more often in such years is not moved"


def test_plain_monitors_follow_their_record():
    for c in ANNUAL:
        assert level(c, weeks(50, 50, 5), now=DRY) == ("watch" if c in CL.MONITOR_UNPROVEN else "monitor"), c


def test_outside_sources_move_a_level_by_the_stated_step():
    today, base = date(2026, 12, 26), {"result": None, "step_reason": "x", "hazard": None, "one_signal": None, "held_from": None}
    r = {"iso": "CIV", "crop": "cocoa", "area": "south-west cocoa belt (Soubre)", "stage": "growing", "perennial": True, "disputed": False, "running": False}
    rep = [{"iso": "CIV", "crops": ["cocoa"], "drop_pct": 48, "text": "t", "source": "s", "url": "u", "date": "2026-12-10"}]
    asap = {"CIV": {"hotspot_code": 1, "assessment_date": "2026-11-11", "comment": "Poor crop biomass is seen in Soubre and Borgou."}}
    lv = lambda own, reps=rep, a=None, **k: OW.lift({**base, "level": own}, {**r, **k}, a, reps, today)["level"]   # noqa: E731
    assert [lv(x) for x in ("none", "watch", "monitor", "warning", "alert")] == ["watch", "warning", "warning", "warning", "alert"]
    assert lv("watch", [{**rep[0], "date": "2026-09-01"}]) == "watch" and lv("watch", [{**rep[0], "drop_pct": 12}]) == "watch" and lv("watch", crop="coffee") == "watch"
    assert lv("watch", [], asap) == "watch", "never on a tree crop"
    assert [lv(x, [], asap, perennial=False) for x in ("none", "watch", "monitor")] == ["watch", "monitor", "monitor"]
    assert lv("watch", [], asap, perennial=False, area="Abidjan") == "watch" and lv("none", [], asap, perennial=False, stage="planting") == "none" and lv("watch", disputed=True) == "watch"
    over = OW.lift({**base, "level": "season_result", "result": "watch"}, {**r, "perennial": False, "stage": "harvest", "running": True}, asap, [], today)
    assert over["level"] == "monitor" and over["result"] is None and over["own"]["level"] == "season_result"
    assert OW.lift({**base, "level": "season_result", "result": "watch"}, {**r, "perennial": False, "stage": "off season"}, asap, rep, today)["level"] == "season_result"


def test_only_a_reported_loss_of_one_crop_in_one_country_counts():
    c = lambda t: RP.claim(t, "", "s", "https://x", "2026-12-10", date(2026, 12, 26))   # noqa: E731
    assert c("Ivory Coast cocoa deliveries plunge 48 percent")["iso"] == "CIV" and c("Zambia maize production falls by 54%")["drop_pct"] == 54
    two = RP.claim("Ghana cocoa outlook", "Ivory Coast cocoa production fell 30%.", "s", "https://x", "2026-12-10", date(2026, 12, 26))
    assert two["iso"] == "CIV" and c("Ghana cocoa production fell 30% while maize was unchanged")["crops"] == ["cocoa"] and c("Ghana cocoa output fell 19.6%")["drop_pct"] == 19
    for t in ("Ghana cocoa prices fell 30% as production rises", "Ghana cocoa output fell 40% in 2022", "Kenya maize harvest up 20%", "Brazil soybean crop down to 12% of world output",
              "Drought could cut Ghana cocoa output 25%", "Nigeria: food prices drop 25 percent", "Kenya tea earnings drop 22%", "Maize production falls 30%",
              "Ghana cocoa production did not fall 30%", "Fears that Ghana cocoa production will fall 30%", "Ivory Coast cocoa deliveries fell 48% because a port strike delayed trucks"):
        assert not c(t), t


def test_el_nino_alone_needs_the_record_of_the_crop_itself():
    rec = json.loads((ROOT / "data" / "ref" / "enso_shift.json").read_text())
    own = lambda iso, crop, lat: NS.own((NS.live(rec, iso, crop, lat, 1.8) or {}).get("crop"))   # noqa: E731
    assert own("ZAF", "corn", -27) and own("ZAF", "sorghum", -27) and own("ZAF", "millet", -27) and own("BRA", "beans", -12)
    assert not own("BRA", "cotton", -13) and not own("MOZ", "cowpeas", -18) and not own("MOZ", "groundnuts", -18)


def test_el_nino_and_the_harvest():
    nino = {"state": "strong", "name": "x", "record": {"poor_pct": 49, "years": 10, "without_pct": 17}, "crop": {"poor": 5, "harvests": 10, "poor_without": 5, "harvests_without": 30}}
    got = lambda day, stage, **k: LL.assess({**region("beans", WEAK, now=DRY, july=DRY, stage=stage, day=day), "nino": nino, **k})   # noqa: E731
    assert got(date(2026, 8, 18), "growing")["level"] == "warning"
    after = got(date(2026, 9, 5), "harvest")
    assert after["level"] == "warning" and "second sign" in after["step_reason"], "a Warning does not end because the harvest starts"
    wet = LL.assess({**region("corn", FINE, now=(2.2, 400, 100), sens={"dry": 1, "hot": 2, "cold": 2, "wet": 2}), "nino": nino})
    assert wet["level"] in ("watch", "monitor"), "too much water is no sign of a dry El Nino"


def test_a_rounding_error_is_no_witness():
    assert CL.route_a([(NS.move(0.518, 0), 0.2)]) == 3


def test_el_nino_in_a_region_without_a_tested_chance():
    nino = {"state": "strong", "name": "x", "record": {"poor_pct": 49, "years": 10, "without_pct": 17}, "crop": {"poor": 5, "harvests": 10, "poor_without": 5, "harvests_without": 30}}
    r = lambda **k: LL.assess({**region("corn", FINE), "nino": nino, **k})   # noqa: E731
    alone = r()
    assert alone["level"] == "monitor" and alone["nino"] == "alone" and alone["one_signal"] and "49% of the regional harvests" in alone["step_reason"]
    assert LL.assess({**region("corn", WEAK, now=DRY), "nino": nino})["level"] == "warning"
    assert LL.assess({**region("corn", FINE, irrigated_pct=90), "nino": nino})["level"] == "none", "watered by canals"
    assert r(nino={**nino, "crop": None})["level"] == "none", "this crop was never hurt more often by one"


def test_bad_plain_readings_give_a_watch_beside_a_usual_chance():
    dry = {"plants": 30, "dry_now": 2, "irrigated": 0}
    assert CL.looks_bad(0, dry) and CL.looks_bad(2, None)
    assert not CL.looks_bad(1, {**dry, "plants": 60}) and not CL.looks_bad(1, {**dry, "irrigated": 0.9})


def test_a_level_from_plain_readings_stands_two_weeks():
    day, now = date(2026, 12, 26), {"route": "B", "level": "none", "step": 0, "year": 2027, "step_reason": None, "hazard": None, "months_of_effect": None}
    old = {"route": "B", "level": "monitor", "level_year": 2027, "level_met": "2026-12-15", "step_reason": "The plants are weaker.", "hazard": "plants"}
    assert LL.settle(now, old, day)["level"] == "monitor" and LL.settle(now, old, day)["met"] == "2026-12-15"
    assert LL.settle(now, old, date(2026, 12, 30))["level"] == "none", "it runs out"
    assert LL.settle(now, {**old, "level_year": 2026}, day)["level"] == "none", "last season says nothing about this one"
    assert LL.settle({**now, "route": "A"}, {**old, "route": "A"}, day)["level"] == "none", "the tested chance has its own walk"


def test_a_lost_reading_holds_and_never_raises():
    for last, want in ((None, "no_data"), (("watch", "2026-08-10"), "watch"), (("warning", "2026-08-10"), "warning")):
        got = LL.assess(region("corn", None, rule="no_data", last=last))
        assert got["level"] == want and got["held_from"] == (last and last[1])


def test_a_held_level_runs_out(tmp=None):
    import tempfile
    p = Path(tempfile.mkdtemp()) / "h.json"
    day = date(2026, 8, 1)
    LH.save(p, LH.compare(p, day, [{"id": "a", "level": "warning"}], "1")[1])
    for n in range(1, 30):      # the reading never comes back: the level is held, and the held days do not count as readings
        got = LH.last_levels(p, day + timedelta(days=n), "1").get("a")
        assert (got == ("warning", "2026-08-01")) == (n <= LH.HOLD_DAYS), n
        LH.save(p, LH.compare(p, day + timedelta(days=n), [{"id": "a", "level": got[0] if got else "no_data", "held_from": got and got[1]}], "1")[1])


def test_a_poor_harvest_stands_until_it_is_in():
    got = LL.assess(region("corn", WEAK, july=DRY, now=DRY, stage="harvest", day=date(2026, 9, 5)))
    assert got["level"] == "warning" and got["result"] is None and "being brought in" in got["step_reason"]
    fine = LL.assess(region("corn", FINE, july=(0.0, 100, 100), stage="harvest", day=date(2026, 9, 5)))
    assert fine["level"] == "season_result" and fine["step"] is None and fine["result"] == "none"
    d, cal = {"result": "alert", "step_reason": "x"}, {"harvest": [9, 10, 11, 12]}
    assert [LL.at_harvest(d, "harvest", cal, date(2026, m, 5))["level"] for m in (9, 11, 12)] == ["alert"] * 3
    assert LL.at_harvest({**d, "result": "monitor"}, "harvest", cal, date(2026, 10, 5))["level"] == "monitor" and LL.at_harvest({**d, "result": "watch"}, "harvest", cal, date(2026, 10, 5))["level"] == "season_result"
    assert LL.at_harvest(d, "harvest", {"harvest": [1, 2, 3, 4, 5, 6, 7, 8]}, date(2026, 7, 5))["level"] == "season_result", "six months at most"
    assert LL.assess(region("corn", WEAK, july=DRY, now=DRY, stage="off season", raw="dormant"))["level"] == "winter_rest"


def test_the_chance_reads_no_later_week():
    ref = json.load(gzip.open(ROOT / "data/ref/harvest_chance.json.gz", "rt"))
    z = {(y, m): [((y * m) % 7 - 3) / 2] * 3 for y in range(2020, 2027) for m in range(1, 13)}
    cal = {"plant": [4], "harvest": [9], "perennial": False}
    whole = H.season_reads(ref, z, cal, {7, 8}, 2025, 0, "corn", "usa-corn")
    for n in range(5):
        cut = {k: v for k, v in z.items() if k <= (2025, 9 - n)}
        assert H.season_reads(ref, cut, cal, {7, 8}, 2025, n, "corn", "usa-corn") == whole[:5 - n], n


def test_the_published_record_is_the_replay_of_this_rule():
    doc = json.load(gzip.open(ROOT / "data/ref/ladder_cases.json.gz", "rt"))
    BL.read_nino(doc["rows"])
    got = json.loads(json.dumps({**BL.record(doc["rows"]), "signs": BL.signs(doc["rows"]), "page": BL.for_page(doc["rows"]), "by_place": BL.by_place(doc["rows"])}))
    old = json.loads((ROOT / "data/ref/ladder_record.json").read_text())
    assert {k: v for k, v in old.items() if k != "_meta"} == got
    a = old["a"]["eras"]
    for era in a.values():
        s = era["all"]["steps"]
        got = [s[k]["poor_pct"] for k in ("none", "watch", "monitor", "warning", "alert")]
        assert got == sorted(got) and got[3] > got[2] > got[0], got                    # no step is a better sign than the one below it
        assert s["warning"]["poor_pct"] >= 2 * s["warning"]["usual_pct"], "at least twice as often as usual there"
    both = [sum(e["all"]["steps"][k]["harvests"] * e["all"]["steps"][k]["poor_pct"] for e in a.values()) / sum(e["all"]["steps"][k]["harvests"] for e in a.values()) for k in ("none", "watch", "monitor", "warning", "alert")]
    assert both == sorted(set(both)), both                                             # both periods together: every step a worse sign (an Early sign and a Raised risk were equal in 2013-2024)
    w = [era["all"]["steps"]["warning"] for era in a.values()]
    assert sum(x["harvests"] * x["poor_pct"] for x in w) > 50 * sum(x["harvests"] for x in w), "MEANING says more than half, taken together"


def test_a_warning_on_the_chance_needs_a_cause_or_a_high_chance():
    assert [CL.firm(3, p, c) for p, c in ((.30, True), (.36, True), (.36, False), (.46, False))] == [2, 3, 2, 3]
    was = [None, (.46, .2)]
    assert CL.firm(3, .40, False, .2, was) == CL.firm(2, .26, False, .2, was) == 3, "a Warning that stood stays while the chance is 1.3 times usual"
    assert CL.firm(2, .25, False, .2, was) == 2 and CL.firm(3, .44, False, .2, [(.30, .2)]) == 2 and CL.firm(1, .4, True, .2, was) == 1
    assert CL.firm(2, .30, False, .2, [(.36, .2)]) == 2 and CL.firm(2, .30, False, .2, [(.36, .2, .3)]) == 3, "35% counts only with a cause, such as an El Nino at that reading"
    assert CL.firm(4, .36, False) == 4 and CL.firm(1, .9, True) == 1


def test_a_closed_season_is_judged_on_its_own_rain():
    r = region("corn", WEAK, now=(0.0, 100, 100), stage="off season", day=date(2026, 11, 5))
    r["rain_rec"] = {"d30": r["rain_rec"]["d30"], "last_season": [{"to": "2026-08-31", "driest": spell("2026-07-20", *DRY)}]}
    got = LL.assess(r)
    assert got["level"] == "season_result" and got["result"] in ("monitor", "warning"), got


def test_a_closed_tested_season_reads_its_saved_rain():
    import inspect
    src = inspect.getsource(LL.assess)
    assert src.index("last_season") < src.index('ch["tested"]'), "both routes judge a closed season on its own rain"
    assert LL.close(.3496, .2, 2).startswith("34%"), "34.96 is under a line of 35"


def test_todays_file():
    for r in REG:
        assert r["level"] in CL.LEVELS and r["step"] == S.get(r["level"]) and r["confirmed"] == ((r["step"] or 0) >= 3), r["id"]
        assert r["level"] != "alert" or r["route"] == "A" and (r["stage"] == "harvest" or r["chance"]["here"] and r["chance"]["p"] >= CL.LINES[4][0] - CL.UNDER), r["id"]
        assert r["level"] != "warning" or r["route"] != "B" or r["level_by_nino"] or r["crop"].replace("maize", "corn") in CL.SHOWN, r["id"]
        assert not r["step"] or r["event"] and r["reason"], r["id"]
        assert (r["result"] is not None) == (r["level"] == "season_result"), r["id"]
        assert r["perennial"] == (r["route"] == "C") and not (r["perennial"] and r["tested"]), r["id"]
        assert not r["dormant"] or r["level"] in ("winter_rest", "watch"), r["id"]
        if r["route"] == "A" and r["step"] and not r["held_from"]:
            assert r["chance"]["p"] > r["chance"]["usual_p"] if "usual_p" in r["chance"] else r["chance"]["pct"] >= r["chance"]["usual_pct"], r["id"]


def test_second_seasons_close_by_their_own_harvest():
    cal = {"plant": [4], "harvest": [7], "perennial": False, "others": [{"name": "Deyr", "plant": [10], "harvest": [1, 2]}]}
    assert B.last_harvest(cal, date(2026, 3, 5))["name"] == "Deyr" and "name" not in B.last_harvest(cal, date(2026, 9, 5))
    for i in [r["id"] for r in REG if r["iso"] == "SOM" and r["crop"] in ("maize", "sorghum")] + [r["id"] for r in REG if r["iso"] == "IND" and r["crop"] == "sorghum" and "Maharashtra" in r["area_source"]]:
        r = BY[i]
        if r["season_name"]:
            assert r["route"] != "A" and r["level"] != "not_in_season", i


if __name__ == "__main__":
    bad = 0
    for name, fn in [x for x in globals().items() if x[0].startswith("test_")]:
        try:
            fn()
            print("ok  ", name)
        except AssertionError as e:
            bad += 1
            print("FAIL", name, e)
    if "-v" in sys.argv:
        for c in ANNUAL:
            print(c.ljust(15), {n: level(c, r, now=d, july=d) for n, r, d in (("normal", FINE, (0, 90, 90)), ("rain only", FINE, DRY), ("plants only", WEAK, (0, 90, 90)), ("drought", WEAK, DRY))})
    print("all passed" if not bad else f"{bad} failed")
    sys.exit(bool(bad))
