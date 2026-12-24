"""US drought, crop condition, crop production and the extra PSD commodities: parsers on small samples, unit factors,
the off-season pause, and a failed request keeping the last good file. Run: python3 tests/test_us_feeds_2026_12_22.py"""
import json
import sys
import tempfile
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import _common  # noqa: E402
import _nass  # noqa: E402
import refresh_us_crop_condition as C  # noqa: E402
import refresh_us_crop_production as P  # noqa: E402
import refresh_us_drought as D  # noqa: E402
import refresh_usda_psd as U  # noqa: E402


def raises(fn, *a):
    try:
        fn(*a)
    except Exception:
        return True
    return False


# -- drought: cumulative percentages, both services' key styles, year-ago week
row = {"mapDate": "2026-12-15T00:00:00", "stateAbbreviation": "TX", "d0": 59.43, "d1": 35.73, "d2": 11.88, "d3": 4.32, "d4": 1.75}
assert D.series([row], "stateAbbreviation")["TX"][0]["d1"] == 35.73
assert raises(D.week, {**row, "d1": 70})   # categorical, not cumulative
ag = lambda d, v: {"Date": d, "D0": v, "D1": v, "D2": 0, "D3": 0, "D4": 0}
rec = D.crop_record([ag("2026-12-15", 30), ag("2025-12-16", 32), ag("2026-12-08", 31)], "production")
assert rec["latest"]["date"] == "2026-12-15" and rec["year_ago"]["date"] == "2025-12-16"

# -- crop progress: condition and progress layouts of May, July and November issues
h = lambda *c: ("h", list(c))
d = lambda *c: ("d", list(c))
cond = [h("State", "Very poor", "Poor", "Fair", "Good", "Excellent"),
        d("Kansas", "3", "7", "25", "49", "16"), d("18 States", "3", "8", "32", "46", "11"),
        d("Previous week", "(NA)", "9", "34", "43", "11")]
got = C.parse_table("Winter Wheat Condition - Selected States: Week Ending November 29, 2026", cond)
assert got[0][:4] == ("KS", "Kansas", "winter_wheat", "condition") and got[0][4]["good_excellent"] == 65
assert got[1][4]["states"] == 18 and got[1][4]["previous_week"]["very_poor"] is None
assert got[1][4]["previous_week"]["poor_very_poor"] is None and got[1][4]["previous_week"]["good_excellent"] == 54
assert raises(C.parse_table, "Corn Condition - Selected States: Week Ending July 19, 2026",
              [cond[0], d("Iowa", "3", "7", "25", "49", "60")])


def progress(title, days, *rows):
    return C.parse_table(title, [h("", "Week ending", "Week ending", "Week ending", ""), h("State", *days, "2021-2025"),
                                 h("", "2025", "2026", "2026", "Average"), *rows])


may = progress("Corn Planted - Selected States", ("May 17,", "May 10,", "May 17,"), d("Iowa", "91", "80", "95", "88"))
assert may[0][3] == "planted" and may[0][4]["week_ending"] == "2026-05-17" and may[0][4]["average_5y"] == 88
jul = progress("Winter Wheat Harvested - Selected States", ("July 19,", "July 12,", "July 19,"), d("Kansas", "-", "(NA)", "96", "90"))
assert jul[0][4]["last_year"] == 0 and jul[0][4]["previous_week"] is None
nov = progress("Cotton Bolls Opening - Selected States", ("November 1,", "October 25,", "November 1,"), d("Texas", "72", "78", "84", "78"))
assert nov[0][3] == "bolls_opening" and nov[0][4]["pct"] == 84
assert C.parse_table("Days Suitable for Fieldwork - Selected States", []) == []
assert raises(C.parse_table, "Corn Planted - Selected States", [h("State", "May 17,")])
older = [("KS", "Kansas", "winter_wheat", "condition", {"week_ending": "2026-05-17", "good_excellent": 30})]
assert C.merge([got, older])["KS"]["crops"]["winter_wheat"]["condition"]["week_ending"] == "2026-11-29"

# -- the winter pause is not an outage
assert C.season_paused(date(2026, 11, 30), date(2026, 12, 22))
assert C.season_paused(date(2026, 11, 30), date(2027, 4, 5))
assert not C.season_paused(date(2026, 11, 30), date(2026, 12, 7))
assert not C.season_paused(date(2026, 7, 6), date(2026, 8, 20))
assert not C.season_paused(date(2026, 8, 10), date(2026, 12, 22))    # froze in August: an outage
assert not C.season_paused(date(2026, 11, 30), date(2027, 12, 22))   # last year's listing

# -- unit factors
close = lambda a, b: abs(a - b) < 1e-9
assert close(P.unit_kg("corn", "bushels"), 56 * P.LB) and close(P.unit_kg("sorghum", "bushels"), 56 * P.LB)
assert close(P.unit_kg("wheat", "bushels"), 60 * P.LB) and close(P.unit_kg("soybeans", "bushels"), 60 * P.LB)
assert close(P.unit_kg("barley", "bushels"), 48 * P.LB) and close(P.unit_kg("oats", "bushels"), 32 * P.LB)
assert close(P.unit_kg("cotton", "bales"), 217.7243376) or abs(P.unit_kg("cotton", "bales") - 217.72434) < 1e-4
assert close(P.unit_kg("rice", "cwt"), 45.359237) and close(P.unit_kg("sugarbeets", "tons"), 907.18474)
assert raises(P.unit_kg, "rice", "bushels")

# -- production: monthly layout (two forecasts for one year), footnoted year, typed table takes only "All"
title = "Corn for Grain Area Harvested, Yield, and Production - States and United States: 2025 and Forecasted November 1, 2026"
monthly = [h("", "Area harvested", "Area harvested", "Yield per acre", "Yield per acre", "Yield per acre", "Production", "Production"),
           h("State", "", "", "", "2026", "2026", "", ""), h("", "2025", "2026", "2025", "", "", "2025", "2026"),
           h("", "", "", "", "October 1", "November 1", "", ""),
           ("u", ["", "(1,000 acres)", "(1,000 acres)", "(bushels)", "(bushels)", "(bushels)", "(1,000 bushels)", "(1,000 bushels)"]),
           d("Iowa", "13,150", "12,800", "210.0", "219.0", "219.0", "2,761,500", "2,803,200"),
           d("Other States 1/", "1", "1", "1", "1", "1", "1", "1")]
values = [("corn", *v) for v in P.parse_table("corn", title, monthly)]
areas = P.combine([(date(2026, 11, 10), "Crop Production", values),
                   (date(2026, 1, 12), "Annual", [("corn", "Iowa", 2025, "production", 1.0, "bushels", False)])])
ia = areas["IA"]["crops"]["corn"]
assert set(areas) == {"IA"} and ia["latest"]["year"] == 2026 and ia["latest"]["forecast"] and not ia["previous"]["forecast"]
assert ia["latest"]["area_1000_ha"] == 5179.98 and ia["latest"]["yield_mt_per_ha"] == 13.746
assert ia["latest"]["production_1000_mt"] == 71204.57 and ia["previous"]["production_1000_mt"] == 70145.34
assert ia["latest"]["original"]["production_1000_units"] == 2803200
typed = [h("", "Production", "Production"), h("Varietal type", "", ""), h("and State", "2025", "2026 1/"),
         ("u", ["", "(1,000 pounds)", "(1,000 pounds)"]), d("Oil", "", ""), d("Kansas", "1", "2"), d("All", "", ""), d("Kansas", "3", "4")]
assert [(v[1], v[3]) for v in P.parse_table("sunflower", "Sunflower Area Harvested: 2025 and Forecasted", typed)] == [(2025, 3), (2026, 4)]
assert raises(P.parse_table, "corn", title, [monthly[0], monthly[2], ("u", ["", "(acres)"])])
assert P.combine([(date(2026, 1, 12), "A", [("sugarbeets", "California", 2025, "production", 0.0, "tons", False)])]) == {}
assert P.crop_of("Corn for Grain Plant Population per Acre - Selected States") is None
assert P.crop_of("Dry Edible Bean Area Planted and Harvested, Yield, and Production by Commercial Class - States") is None
assert _nass.zip_links('href="/a/crop1226.zip" href="/a/crop1226_0.zip" href="/a/cropan26.zip"', "crop") == {(2026, 12): _nass.SITE + "/a/crop1226_0.zip"}
assert list(_nass.zip_links('href="/a/cropan26.zip"', "cropan")) == [(2026, 0)]

# -- PSD: converted to 1000 MT, original kept, one marketing year
by = {}
base = {"Commodity_Code": "2631000", "Country_Code": "US", "Country_Name": "United States", "Unit_Description": "1000 480 lb. Bales"}
U.parse_more([{**base, "Attribute_Description": "Production", "Market_Year": y, "Value": v} for y, v in (("2025", "100"), ("2026", "12645"))], {"2631000": "cotton"}, by)
r = U.more_record(by["USA"]["cotton"])
assert r["production_kt"] == 2753.1 and r["production_kt_prev"] == 21.8 and r["original"]["production"] == 12645
assert U.MORE_UNITS["(1000 60 KG BAGS)"] == 0.06
assert raises(U.parse_more, [{**base, "Attribute_Description": "Production", "Market_Year": "2026", "Value": "1", "Unit_Description": "sacks"}], {"2631000": "cotton"}, {})

# -- one failed request keeps the last good file, for every feed
with tempfile.TemporaryDirectory() as tmp:
    real_dir, real_get, real_http, real_head = _common.DATA_DIR, _nass.get, U.http_get, U.http_head
    _common.DATA_DIR = Path(tmp)

    def down(*a, **k):
        raise RuntimeError("503")

    _nass.get, U.http_get = down, down
    U.http_head = lambda *a, **k: {}      # the host answers without a file date, then the download fails
    try:
        for name, fn in (("us_drought.json", D.main), ("us_crop_condition.json", C.main),
                         ("us_crop_production.json", P.main), ("usda_psd_more.json", U.main_more)):
            (Path(tmp) / name).write_text(json.dumps({"_meta": {"generated_at": "x"}, "data": {"kept": 1}}))
            assert raises(fn), name
            env = json.loads((Path(tmp) / name).read_text())
            assert env["data"] == {"kept": 1} and "503" in env["_meta"]["kept_last_good"]["reason"], name
    finally:
        _common.DATA_DIR, _nass.get, U.http_get, U.http_head = real_dir, real_get, real_http, real_head

print("OK: us feeds")
