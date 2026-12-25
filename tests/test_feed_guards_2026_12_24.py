"""Bug hunt of 2026-12-24: year-long seasons, the New Year switch in Comtrade, an empty HAPI answer, today's forecast. Offline."""
import sys
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import refresh_comtrade as C  # noqa: E402
import refresh_ew_weather as W  # noqa: E402
import refresh_hapi_idps as H  # noqa: E402
import refresh_openmeteo as M  # noqa: E402
import validate_fdrs as V  # noqa: E402


class Resp:
    status_code = 200

    def __init__(self, body):
        self.body = body

    def json(self):
        return self.body


def test_sowing_in_the_last_harvest_month_is_a_year_long_season():
    s = W.season_for({"plant": [9, 10, 11], "harvest": [7, 8, 9]}, date(2026, 12, 24))
    assert (s["start"], s["end"], s["in_season"]) == (date(2026, 9, 1), date(2027, 8, 31), True), s
    assert [x["stage"] for x in s["stages"]] == ["planting", "mid-season", "harvest"], s


def test_normal_season_is_unchanged():
    s = W.season_for({"plant": [10, 11], "harvest": [6, 7]}, date(2026, 12, 24))
    assert (s["start"], s["end"]) == (date(2026, 10, 1), date(2027, 7, 31)), s


def test_comtrade_keeps_an_importer_that_last_reported_three_years_back():
    code, iso = next(iter(C.PRIORITY_IMPORTERS.items()))
    cmd, name = next(iter(C.COMMODITIES.items()))
    supplier = next(k for k, v in C.M49_TO_ISO3.items() if v != iso)
    asked, saved = [], {}

    class Session:
        headers = {}

        def get(self, url, params=None, **kw):
            asked.append(params["period"])
            rows = [{"cmdCode": cmd, "partnerCode": supplier, "primaryValue": 5e6, "motCode": 0, "partner2Code": 0}]
            return Resp({"data": rows if params["period"] == 2024 else []})

    class Jan(date):
        @classmethod
        def today(cls):
            return cls(2027, 1, 1)

    C.date, C.requests.Session, C.env = Jan, Session, lambda *a, **k: None
    C.PRIORITY_IMPORTERS, C.COMMODITIES, C.THROTTLE_SECONDS = {code: iso}, {cmd: name}, 0
    C._existing_coverage, C._existing_age_days = lambda: (1, 1), lambda: 0.1
    C.write_json = lambda f, data, **k: saved.update(data)
    C.main()
    assert asked == [2026, 2025, 2024], asked
    assert saved[iso][name]["year"] == 2024, saved


def test_comtrade_tonnage_is_read_from_netwgt_and_never_summed_short():
    code, iso = next(iter(C.PRIORITY_IMPORTERS.items()))
    cmd, name = next(iter(C.COMMODITIES.items()))
    a, b = [k for k, v in C.M49_TO_ISO3.items() if v != iso][:2]
    saved, weights = {}, {}

    class Session:
        headers = {}

        def get(self, url, params=None, **kw):
            return Resp({"data": [{"cmdCode": cmd, "partnerCode": p, "primaryValue": 5e6, "netWgt": w} for p, w in weights.items()]})

    C.requests.Session, C.env = Session, lambda *a, **k: None
    C.PRIORITY_IMPORTERS, C.COMMODITIES, C.THROTTLE_SECONDS = {code: iso}, {cmd: name}, 0
    C._existing_coverage, C._existing_age_days = lambda: (1, 1), lambda: 0.1
    C.write_json = lambda f, data, **k: saved.update(data)
    weights.update({a: 2_000_000, b: 3_000_000})
    C.main()
    row = saved[iso][name]
    assert row["total_kt"] == 5.0 and sorted(s["kt"] for s in row["top_suppliers"]) == [2.0, 3.0], row
    weights[b] = None
    C.main()
    row = saved[iso][name]
    assert row["total_kt"] is None and sorted((s["kt"] for s in row["top_suppliers"]), key=str) == [2.0, None], row


def test_score_check_counts_the_ipc_analyses_that_have_ended():
    out = {}
    V.write_json = lambda f, data, **k: out.update(data)
    V.main()
    ipc = V._load("ipc")
    got = out["tests"]["spearman_fdrs_vs_ipc_pct"]
    assert 0 < got["n_period_ended"] <= min(got["n"], sum(bool(r.get("period_ended")) for r in ipc.values())), got


def test_empty_hapi_answer_keeps_the_last_good_file():
    kept, wrote = [], []

    def keep(f, why):
        kept.append(f)
        raise RuntimeError(why)

    H.keep_last_good, H.write_json, H.env = keep, lambda *a, **k: wrote.append(a), lambda k, d=None: "test"
    H.http_get = lambda *a, **k: Resp({"data": []})
    try:
        H.main()
    except RuntimeError:
        pass
    assert kept == ["hapi_idps.json"] and not wrote, (kept, wrote)


def test_today_is_not_counted_as_observed_weather():
    d = {"time": ["2026-12-22", "2026-12-23", "2026-12-24"], "rain": [1.0, None, 99.0]}
    assert M._past_days(d, "rain", "2026-12-24") == [1.0]


if __name__ == "__main__":
    tests = [(n, f) for n, f in list(globals().items()) if n.startswith("test_")]
    for n, f in tests:
        f()
        print("ok -", n)
    print(len(tests), "feed guard checks passed")
