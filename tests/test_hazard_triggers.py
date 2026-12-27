"""The hazard triggers: for every hazard one normal seasonal event that must not fire and one real event that must.
Numbers in the events were read from the sources on 26 Dec 2026 (PortWatch, ACLED via HDX, NASA FIRMS, NASA flood product)."""
import sys
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import _conflict_rules as C  # noqa: E402
import _hazard_ladder as HL  # noqa: E402
import _sat_interpret as I  # noqa: E402
import build_flood_hotspots as F  # noqa: E402
import build_storm_regions as S  # noqa: E402
import refresh_openmeteo_flood as R  # noqa: E402
import refresh_portwatch as P  # noqa: E402
import refresh_trade_policy_reports as T  # noqa: E402


# --- rivers
def _river(peak):
    """A monsoon river: 1,000 m3/s in the dry months, a peak in August whose size differs a little by year."""
    days, flows, d = [], [], date(1997, 1, 1)
    while d < date(2021, 1, 1):
        days.append(d.isoformat())
        top = peak * (1 + 0.1 * ((d.year * 7) % 5 - 2) / 2)
        flows.append(1000 + (top if d.month in (7, 8, 9) else 0) * (1 - abs((d - date(d.year, 8, 15)).days) / 50 if abs((d - date(d.year, 8, 15)).days) < 50 else 0))
        d += timedelta(days=1)
    return days, flows



def test_paddy_licences_and_moved_boxes():
    assert HL.flood(40, 1, 3, "planting", "rice") == "watch" and HL.flood(40, 1, 3, "harvest", "rice") == "warning"
    assert HL.trade("in_force", "export licence needed", 4.7) == "monitor" and HL.trade("in_force", "export permits", 58.8) == "warning"
    import refresh_sat_fires as F
    keep, F.FIRE_USUAL = F.FIRE_USUAL, Path("/nonexistent")
    c = {"N20": {"a": {"d": 9}, "own:a": {"d": 9}, "b": {"d": 1}, "iso:X": {"d": 9}, "iso:Y": {"d": 1}}, "boxes": {"a": [1, 1], "b": [2, 2]}}
    got = F.drop_moved(c, [{"id": "a", "iso": "X", "lat": 1, "lon": 5}, {"id": "b", "iso": "Y", "lat": 2, "lon": 2}, {"id": "new", "iso": "Y", "lat": 3, "lon": 3}])
    F.FIRE_USUAL = keep
    assert got == ["a"] and set(c["N20"]) == {"b", "iso:Y"} and c["boxes"]["a"] == [1, 5]

def test_river_monsoon_rise_is_not_a_flood():
    lv = R.levels_from(*_river(20000))
    assert 21000 < lv["rl5"] < 26000, lv          # an ordinary year peaks near 21,000: below the line
    today = date(2026, 8, 16)
    ask = lambda top: R._point("BGD", "r", 1, 2, {"daily": {"time": [(today - timedelta(days=30 - i)).isoformat() for i in range(30)],   # noqa: E731
                                                          "river_discharge": [4000 + (top - 4000) * (i / 29) ** 4 for i in range(30)]}}, today, {"1,2": lv})
    usual, flood = ask(20500), ask(30000)
    assert usual["discharge_anomaly_pct"] > 75     # the old rule called this ordinary rise a flood
    assert not usual["flood_flag"] and flood["flood_flag"] and flood["ladder"] in ("monitor", "warning")


# --- routes
def test_route_small_change_and_quiet_strait_do_not_fire():
    usual = {"total": 60.0, "dry_bulk": 18.0}
    assert P._status({"total_pct": -4.0, "dry_bulk_pct": -9.0}, usual) == "normal" and HL.route(-4, -9, 60, 18, False) is None
    assert P._pct(7 / 28, 11 / 28) is None         # Bering: under one usual ship a day, so no percentage
    assert P._status({"total_pct": -5.0, "dry_bulk_pct": -44.0}, {"total": 30.0, "dry_bulk": 1.5}) == "normal"   # dry bulk too thin


def test_route_dry_bulk_alone_is_never_an_alert_and_an_old_level_settles():
    assert HL.route(-18.6, -58.6, 30, 12, True) == "warning" and HL.route(10.0, -30.0, 30, 12, False) != "warning"
    old = {"level": "alert", "since": "2024-01-28", "met": "2026-12-20", "action": ""}
    fresh = HL.carry("alert", "2026-12-20", {"level": "watch", "since": "2024-01-28", "met": "2026-12-13"})
    assert HL.settled(fresh, "2026-12-20", 5.2)["level"] == "alert", "a year of Early sign is not a year of Alert"
    again = HL.settled(HL.carry("warning", "2026-12-27", HL.settled({**old, "high_since": old["since"]}, "2026-12-20", 5.2)), "2026-12-27", 5.2)
    assert again["level"] == "monitor" and again["since"] == "2024-01-28", "it stays settled in the next run"
    assert HL.settled(old, "2026-12-20", 5.2)["level"] == "monitor" and HL.settled(old, "2026-12-20", -17.2)["level"] == "alert"


def test_route_red_sea_fires_against_the_usual():
    assert P._status({"total_pct": -27.3, "dry_bulk_pct": -48.0}, {"total": 60.2, "dry_bulk": 17.9}) == "disrupted"
    assert HL.route(-54.7, -55.2, 60.9, 17.6, True) == "alert"


def test_percentages_come_from_raw_means():
    rows = [{"portid": "x", "n_total": 1, "n_dry_bulk": 0, "n_tanker": 0, "n_container": 0}] * 9 + \
           [{"portid": "x", "n_total": 2, "n_dry_bulk": 0, "n_tanker": 0, "n_container": 0}] * 19
    m = P._means(rows)["x"]
    assert m["total"] == 47 / 28 and P._pct(m["total"], 40 / 28) == 17.5


def test_new_year_window_keeps_its_year():
    assert P._in_year(date(2024, 2, 29), 2023) == date(2023, 2, 28)


# --- conflict
def test_conflict_ordinary_level_and_crime_do_not_fire():
    assert not C.national_verdict("KEN", 247, 4.3, 200)["counts"]
    assert not C.national_verdict("BRA", 2484, 11.7, 1500)["counts"]
    assert HL.conflict(6, "harvest", C.PROVINCE_DEATHS) is None


def test_conflict_war_in_a_crop_province_fires_by_field_work():
    assert C.national_verdict("PAK", 2407, 9.6, 1070)["counts"]
    assert [HL.conflict(d, s, 25) for d, s in ((12, "harvest"), (60, "growing"), (60, "harvest"), (498, "planting"))] == ["watch", "monitor", "warning", "alert"]
    assert C.provinces_of("SDN", None, "South Kordofan", ["North Kordofan", "South Kordofan"]) == ["South Kordofan"]


# --- flood water
SEEN = {"crop_mapped_km2": 19751, "seen_pct": 100.0, "crop_wet_pct": 45.4, "pictures": 5, "pictures_wet": 5}      # Sindh, 1-15 Sep 2022


def _judge(years, crop="maize", stage="growing", **m):
    return F.judge({"crop": crop, "stage": stage}, {**SEEN, **m}, years)[:2]


def test_flood_wet_season_water_does_not_fire():
    usual = dict(zip("abc", (12.0, 9.0, 3.0)))
    assert _judge(usual, crop_wet_pct=20.0) == ("normal", None)            # an earlier year had 12%: not twice as much
    assert _judge(None, crop_wet_pct=1.9) == ("normal", None)
    assert _judge(usual, pictures_wet=1) == ("normal", None)               # one picture can be a cloud shadow
    assert _judge(usual, stage="off season") == ("normal", None)


def test_flood_without_an_answer_says_so():
    assert _judge({"a": 1.0, "b": 0.0}) == ("not_compared", None)          # two earlier years: no answer, not "flood"
    assert _judge(None, seen_pct=9.0, crop_wet_pct=96.0) == ("not_seen", None)      # Sylhet 2022: water is what shows through the clouds
    assert _judge(None, crop="cocoa") == ("not_judged", None) and _judge(None, crop_mapped_km2=460) == ("not_judged", None)
    assert F.judge({"crop": "maize", "stage": "growing"}, None, None)[0] == "not_seen"


def test_flood_pakistan_2022_fires_and_never_as_an_alert():
    dry = dict(zip("abc", (0.4, 0.2, 0.0)))
    assert _judge(dry) == ("level", "warning")
    assert [HL.flood(p, 0, 2, "growing") for p in (1.9, 2, 5, 15, 100)] == [None, "watch", "monitor", "warning", "warning"]
    old = {"level": "alert", "since": "2026-12-20", "met": "2026-12-25"}
    assert HL.carry(None, "2026-12-27", old, "flood")["level"] == "warning" and HL.carry(None, "2026-12-27", old)["level"] == "alert"


# --- fire
def test_fire_straw_burning_does_not_fire():
    cls = I.fire_class(9415, 11170)["class"]                              # Punjab, first week of Nov 2023
    assert not I.fire_risk("wheat", "planting", cls)["at_risk"]
    assert not I.fire_risk("maize", "harvest", "higher")["at_risk"] and not I.fire_risk("rice", "grain fill", "much_higher")["at_risk"]


def test_fire_yearly_dry_season_burning_does_not_fire():
    assert HL.fire(True, 1908, 9000, True) is None                        # over last year, not over the last five
    assert HL.fire(True, 1908, None, True) is None                        # earlier years not read: no step
    assert HL.fire(False, 300, 100, True) == "watch" and HL.fire(False, 300, 100, False) is None


def test_fire_indonesia_2019_fires():
    cls = I.fire_class(17160, 237)["class"]                               # Central Kalimantan, Sep 2019
    risk = I.fire_risk("palm_oil", "growing", cls)["at_risk"]
    assert risk and HL.fire(risk, 17160, 2313, True) == "watch" and HL.fire(True, 111, 109, True) == "watch"      # an Early sign at most: HL.TESTED


# --- storms
def test_storm_only_counts_over_a_standing_crop():
    box = {"type": "Polygon", "coordinates": [[[100, 10], [110, 10], [110, 20], [100, 20], [100, 10]]]}
    names = {v: k for k, v in S.WIND.items()}
    at = lambda **k: {"id": "r", "lat": 15, "lon": 105, **k}   # noqa: E731
    gale = [{"properties": {"Class": names[min(names)]}, "geometry": box}]
    assert S.winds_over([at(crop="maize", stage="off season"), at(crop="maize", stage="growing", lat=30)], gale) == {}
    hurricane = [{"properties": {"Class": names[max(names)]}, "geometry": box}]
    assert set(S.winds_over([at(crop="bananas", stage="growing")], hurricane)) == {"r"}


# --- trade measures
def test_trade_import_or_easing_news_is_not_a_curb():
    iss = date(2023, 9, 7)
    assert T.items("rice", "<li>On 3 August, the Philippines cut the import tariff on rice to 15 percent.</li>", iss) == []
    eased = T.items("wheat", "<li>On 2 August, India removed the export ban on wheat.</li>", iss)
    assert not eased or eased[0]["direction"] != "tighter"


def test_trade_india_rice_ban_2023_is_read():
    got = T.items("rice", "<li>On 20 July, India prohibited exports of non-basmati white rice with immediate effect.</li>", date(2023, 9, 7))
    assert got and got[0]["iso"] == "IND" and got[0]["date"] == "2023-07-20" and got[0]["crops"] == ["rice"] and got[0]["direction"] == "tighter"
    assert HL.trade("reported") == "monitor" and HL.trade("in_force", "Export ban", 40) == "alert"
    assert HL.trade("in_force", "Export ban", 0.3) == "monitor" and HL.trade("in_force", "Export ban", 2) == "warning" and HL.trade("in_force", "Export duty suspended", 40) == "warning" and HL.trade("in_force", "Export quota", 40) == "warning"


# --- the ladder itself
def test_step_holds_a_week_then_falls_and_keeps_its_start():
    a = HL.carry("alert", "2026-12-01", None)
    assert HL.carry(None, "2026-12-08", a) == a                            # one good week does not switch it off
    assert HL.carry(None, "2026-12-09", a) is None
    b = HL.carry("watch", "2026-12-09", a)
    assert (b["level"], b["since"]) == ("watch", "2026-12-01")
    assert HL.carry("watch", "2027-03-01", a)["since"] == "2027-03-01"     # after a gap in the data the count starts again
    assert HL.carry("alert", "2026-12-10", b)["since"] == "2026-12-01"


def test_every_step_has_one_meaning_and_one_action():
    for kind in ("conflict", "trade", "route", "flood", "fire"):
        lg = HL.legend(kind)
        assert [s["level"] for s in lg["steps"]] == list(HL.STEPS[:HL.rank(HL.TOP.get(kind, "alert"))]) and lg["ends"] and all(s["meaning"] and s["action"] for s in lg["steps"])


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
