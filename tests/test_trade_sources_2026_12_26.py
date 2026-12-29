"""Trade totals, partner lists and their limits: what may be shown for a country that files nothing. Offline."""
import json
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT / "scripts"), str(ROOT / "scripts" / "trade_pipeline")]
import _common as C  # noqa: E402
import _crop_effect as CE  # noqa: E402
import _trade_sources as TS  # noqa: E402
import build_trade_matrix as TM  # noqa: E402
import refresh_comtrade_partners as RC  # noqa: E402
from build_fields import export_fields  # noqa: E402

FRA, DZA, RUS, TUR = 251, 12, 643, 792
row = lambda code, partner, usd, kg=1e6, **k: {"cmdCode": code, "partnerCode": partner, "primaryValue": usd, "netWgt": kg, "flowCode": "X", "motCode": 0, "partner2Code": 0, "customsCode": "C00", **k}


def raises(kind, fn, *a):
    try:
        fn(*a)
    except kind:
        return True
    raise AssertionError(f"{kind.__name__} expected")


# ---------- the Comtrade collector
def test_only_aggregate_rows_are_counted():
    rows = [row("1001", 0, 100, 1e6), row("1001", DZA, 100, 1e6), row("1001", DZA, 100, 1e6, motCode=2100), row("1001", DZA, 100, 1e6, customsCode="C04"), row("1001", DZA, 100, 1e6, partner2Code=643)]
    w = RC.shape(rows, 2025)["wheat"]
    assert (w["total_value_usd"], w["total_kt"], w["year"]) == (100, 1, 2025) and w["top_destinations"][0]["share_pct"] == 100, w


def test_partners_above_the_published_total_are_refused():
    raises(RC.DoubleCount, RC.shape, [row("1001", 0, 100), row("1001", DZA, 80), row("1001", TUR, 80)], 2025)


def test_partners_heavier_than_the_total_give_no_share():
    w = RC.shape([row("1001", 0, 100, 61e3), row("1001", DZA, 60, 5e6), row("1001", TUR, 40, 4e6)], 2025)["wheat"]
    assert w["total_kt"] is None and w["top_destinations"][0]["share_t_pct"] is None, w
    book = {"NZL": {"sunflower_oil": {"year": 2025, "total_kt": 0.061, "top_suppliers": [{"iso3": "CHN", "kt": 0.826, "share_t_pct": 100}]}}}
    assert TS.from_comtrade(book, "NZL", next(k for k, v in TS.COMTRADE.items() if v == "sunflower_oil"), "imp") is None


def test_a_half_weighed_total_gives_no_tonnes():
    w = RC.shape([row("1511", 0, 100, 5e6), row("1511", DZA, 60, 5e6), row("1511", TUR, 40, 0)], 2025)["palm_oil"]
    assert w["total_kt"] is None and w["top_destinations"][0]["share_t_pct"] is None and w["top_destinations"][0]["share_pct"] == 60


def test_a_full_answer_is_split():
    asked = []

    def ask(_url, p):
        asked.append(p["cmdCode"])
        assert p["customsCode"] == "C00" and p["motCode"] == 0 and p["partner2Code"] == 0
        return [{}] * (500 if "," in p["cmdCode"] else 3)
    assert len(RC.fetch(792, 2025, ["1001", "1005", "1006"], ask)) == 9 and asked == ["1001,1005,1006", "1001", "1005,1006", "1005", "1006"]


def test_newest_filed_year_wins_with_the_sources_own_code():
    got = RC.newest_filings({2024: [{"reporterCode": FRA, "lastReleased": "2025-01-01"}, {"reporterCode": DZA}], 2025: [{"reporterCode": FRA, "lastReleased": "2026-06-01"}]})
    assert got["FRA"][0] == 2025 and got["FRA"][2] == FRA and got["DZA"][0] == 2024


def test_a_refused_run_keeps_the_stored_file():
    keep = C.DATA_DIR, RC.http_get, RC.PAUSE_S
    with tempfile.TemporaryDirectory() as t:
        f = Path(t) / "comtrade_exports.json"
        f.write_text(json.dumps({"_meta": {"generated_at": "2026-12-01T00:00:00+00:00"}, "data": {"FRA": {"_filing": {"year": 2025}}}}))
        C.DATA_DIR = Path(t)

        def refuse(*_a, **_k):
            raise C.NoAnswer("403 Quota Exceeded")
        RC.http_get, RC.PAUSE_S = refuse, 0
        try:
            raises(RuntimeError, RC.main)
            assert json.loads(f.read_text())["data"] == {"FRA": {"_filing": {"year": 2025}}}
        finally:
            C.DATA_DIR, RC.http_get, RC.PAUSE_S = keep


def test_a_used_up_day_leaves_a_fresh_copy_unmarked():
    from datetime import datetime, timezone
    keep = C.DATA_DIR, RC.http_get, RC.PAUSE_S
    with tempfile.TemporaryDirectory() as t:
        f = Path(t) / "comtrade_exports.json"
        was = json.dumps({"_meta": {"generated_at": datetime.now(timezone.utc).isoformat(), "status": "ok"}, "data": {"FRA": {}}})
        f.write_text(was)
        C.DATA_DIR = Path(t)
        said = "403 Client Error: Quota Exceeded"

        def refuse(*_a, **_k):
            raise C.NoAnswer(said)
        RC.http_get, RC.PAUSE_S = refuse, 0
        try:
            RC.main()
            assert f.read_text() == was, "a daily limit is not a fault"
            said = "500 Server Error"
            raises(RuntimeError, RC.main)
            assert "kept_last_good" in json.loads(f.read_text())["_meta"], "a real failure is still marked"
        finally:
            C.DATA_DIR, RC.http_get, RC.PAUSE_S = keep


# ---------- which exporters are missing from a mirror row
def test_silent_suppliers():
    past = {("RUS", "IRN"): {"exp": 50}, ("BRA", "IRN"): {"exp": 50}}
    now = {("BRA", "IRN"): {"exp": 90}}
    by = {2021: past, 2024: now}
    f = lambda silent, pct: TM.silent_suppliers(by, TM.importer_totals(by), {2021: {"RUS", "BRA"}, 2024: {"BRA"}}, 2024, "IRN", silent, pct)
    assert f(["RUS"], {"RUS": 1.1}) == ["RUS"], "it sold here when it still filed"
    assert f(["VNM"], {"VNM": 0.2}) == [], "small, and never sold here"
    assert f(["VNM"], {"VNM": 13}) == ["VNM"], "large in the world"
    assert f(["IRN"], {"IRN": 50}) == [], "a country is not its own supplier"


# ---------- totals and partners
PSD = {"main": {"DZA": {"barley": {"year": 2026, "quality_flag": "sourced", "imports_kt": 400, "production_kt": 2000, "imports_kt_prev": 1000, "_year_imports_kt_prev": 2025}},
                "FRA": {"barley": {"year": 2026, "quality_flag": "stale", "imports_kt": 1}},
                "MNG": {"barley": {"year": 2024, "quality_flag": "sourced", "imports_kt": 9}}}, "more": {}}
MIRROR = {"DZA": {"imp": {"barley": {"t": 782939, "year": 2024, "declared": False, "mix_incomplete": ["RUS"], "partners": [{"iso": "ROU", "t": 213940, "share_pct": 27.3, "basis": "mirror"}]}}}}
CT = {"DZA": {"barley": {"year": 2024, "total_kt": 1500, "top_suppliers": [{"iso3": "RUS", "kt": 900, "share_t_pct": 60}, {"iso3": "ROU", "kt": 600, "share_t_pct": 40}]}}}


def test_the_total_is_the_season_and_names_what_it_is():
    b = TS.Trade(MIRROR, {}, PSD).imports("DZA", "barley")
    assert (b["t"], b["season"], b["kind"], b["before"]["t"], b["before"]["kind"], b["harvest_t"]) == (400000, "2026/27", "forecast", 1000000, "estimate", 2000000), b
    assert (b["sellers_t"], b["year"], b["missing"], b["shares_ok"]) == (782939, 2024, ["RUS"], False)


def test_a_stale_or_older_season_is_not_used():
    assert TS.psd_total("FRA", "barley", "imp", PSD) is None and TS.psd_total("MNG", "barley", "imp", PSD) is None


def test_a_declaration_beats_the_exporters_count():
    b = TS.Trade(MIRROR, {"imp": CT}, PSD).imports("DZA", "barley")
    assert (b["sellers_source"], b["basis"], b["shares_ok"], b["top"][0]["iso"], b["missing"]) == ("UN Comtrade", "reported", True, "RUS", []), b


def test_a_mirror_total_without_a_season_is_a_floor():
    b = TS.Trade(MIRROR, {}, {}).imports("DZA", "barley")
    assert (b["kind"], b["season"], b["total_year"], b["t"]) == ("at_least", None, 2024, 782939)


def test_no_share_of_imports_that_are_not_fully_known():
    assert TS.Trade(MIRROR, {}, PSD).need("DZA", "ROU", "barley") is None
    assert TS.Trade(MIRROR, {"imp": CT}, PSD).need("DZA", "ROU", "barley") == 40


def test_unknown_mixes_are_named_and_not_ranked():
    cc = {"ROU": [{"crop": "barley", "level": "warning", "effect": {"flagged_share_pct": 50}}]}
    t = TS.Trade(MIRROR, {}, PSD)
    ranked, unknown = CE.exposed(cc, {"DZA": t.basket("DZA", CE.FOOD)})
    assert ranked == [] and unknown == [{"iso": "DZA", "at_least_t": 782939, "missing": ["RUS"], "crops": ["barley"]}], (ranked, unknown)


def test_a_filing_far_below_usda_is_not_ranked():
    cc = {"RUS": [{"crop": "barley", "level": "warning", "effect": {"flagged_share_pct": 50}}]}
    small = {"DZA": {"barley": {"year": 2024, "total_kt": 150, "top_suppliers": [{"iso3": "RUS", "kt": 150, "share_t_pct": 100}]}}}
    big = {"DZA": {"barley": {**small["DZA"]["barley"], "total_kt": 900, "top_suppliers": [{"iso3": "RUS", "kt": 900, "share_t_pct": 100}]}}}
    row = lambda ct: {"DZA": {"barley": {**TS.Trade({}, {"imp": ct}, PSD).basket("DZA", ["barley"])["barley"]}, "wheat": {"t": 1e5, "year": 2024, "partners": []}}}
    assert [x["iso"] for x in CE.exposed(cc, row(big))[0]] == ["DZA"]
    ranked, unknown = CE.exposed(cc, row(small))
    assert ranked == [] and unknown[0]["iso"] == "DZA", (ranked, unknown)


# ---------- export lists of the country page
def test_export_list_by_value_else_by_weight_never_mixed():
    ct = {"_filing": {"year": 2025}, "coffee": {"year": 2025, "total_value_usd": 9, "top_destinations": [{"iso3": "FRA", "share_pct": 50}]}, "tea": {"year": 2025, "total_value_usd": 99, "top_destinations": [{"iso3": "FRA", "share_pct": 40}]}}
    m = {"palmoil": {"t": 5000, "year": 2024, "partners": [{"iso": "FRA"}]}, "wheat": {"t": 10, "year": 2024}}
    a, b = export_fields("KEN", ct, m, {"FRA": "France"}), export_fields("KEN", {}, m, {"FRA": "France"})
    assert a["exports"]["value"] == ["Tea", "Coffee"] and a["exports"]["as_of"] == "2025" and a["exportDests"]["value"] == ["France"] and "customsCode=C00" in a["exports"]["source_url"]
    assert b["exports"]["value"] == ["Palm oil"] and "weight" in b["exports"]["method"] and b["exports"]["source"].startswith("FAOSTAT")
    assert export_fields("KEN", {}, {}, {}) is None


# ---------- the published files
def test_no_mirror_row_with_a_silent_supplier_carries_a_share():
    m = json.loads((ROOT / "data" / "trade_matrix.json").read_text())["data"]
    tm = TS.load_matrix_countries(ROOT / "data" / "tm")
    for k, v in m.items():
        for f in v["flows"]:
            blind = (tm.get(f["to"], {}).get("imp", {}).get(k) or {}).get("mix_incomplete")
            assert not blind or f["share_of_importer_pct"] is None, (k, f)


def test_the_crop_file_never_shows_a_bare_mirror_total():
    d = json.loads((ROOT / "data" / "crop_signals.json").read_text())["data"]["country_crops"]
    rows = [(i, x["crop"], x["effect"]["imports"]) for i, r in d.items() for x in r if (x.get("effect") or {}).get("imports")]
    assert len(rows) > 300
    for i, c, m in rows:
        assert m["season"] or m["total_year"], (i, c)
        assert not (m["missing"] and m["shares_ok"]), (i, c)
        assert m["kind"] in ("forecast", "estimate", "declared", "at_least"), (i, c)


if __name__ == "__main__":
    bad = 0
    for name, fn in [x for x in globals().items() if x[0].startswith("test_")]:
        try:
            fn()
            print("ok  ", name)
        except Exception as e:  # noqa: BLE001
            bad += 1
            print("FAIL", name, type(e).__name__, str(e)[:300])
    print("all passed" if not bad else f"{bad} failed")
    sys.exit(bool(bad))
