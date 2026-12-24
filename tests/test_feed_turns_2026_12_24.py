"""2026-12-24: live ERA5 readings come before the history download, a failed point keeps its last reading for a while,
and the vegetation series take turns instead of being asked for four times a day in a fixed order. Offline."""
import copy
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import refresh_ew_weather as W  # noqa: E402
import refresh_sat_vegetation as V  # noqa: E402

TODAY = date(2026, 12, 24)
SEASON = {"start": "2026-10-01"}


def test_a_failed_point_keeps_a_recent_reading_of_the_same_season():
    ok = {"status": "ok", "latest_day": "2026-12-10", "soil": {"value": 0.2}}
    got = W.carry((ok, "2026-10-01"), SEASON, TODAY, "timeout")
    assert got["carried"] and got["latest_day"] == "2026-12-10" and got["soil"] == ok["soil"], got
    assert "carried" not in ok, "the block on file is not changed"


def test_an_old_or_other_season_reading_is_not_carried():
    old = {"status": "ok", "latest_day": "2026-12-09"}
    assert W.carry((old, "2026-10-01"), SEASON, TODAY, "x") is None, "15 days old"
    assert W.carry((dict(old, latest_day="2026-12-20"), "2025-10-01"), SEASON, TODAY, "x") is None, "last season"
    assert W.carry(({"status": "error"}, "2026-10-01"), SEASON, TODAY, "x") is None
    assert W.carry(None, SEASON, TODAY, "x") is None


def test_readings_are_written_before_history_is_downloaded():
    order = []
    keep = {k: getattr(W, k) for k in ("load_era5", "era5_recent_batch", "write_json", "fetch_forecast", "load_clim", "forecast_block")}
    W.load_era5 = lambda pts, n, deadline=None: order.append(("history", n)) or {}
    W.era5_recent_batch = lambda *a: order.append(("readings", None)) or {}
    W.write_json = lambda *a, **k: order.append(("written", None))
    W.fetch_forecast = lambda pts: (["2026-12-24", "2027-02-07"], [{} for _ in pts])
    W.load_clim = lambda pts, n: {f"{p[4]},{p[5]}": {} for p in pts}
    W.forecast_block = lambda *a: {"status": "ok"}
    try:
        W.main()
    finally:
        for k, v in keep.items():
            setattr(W, k, v)
    assert order[0] == ("history", 0) and order[-2:] == [("written", None), ("history", W.MAX_NEW_ERA5)], order


def _veg(series, fetch, rows=("aaa", "bbb", "ccc")):
    """Run the collector on a small world; returns (order asked, cache, written data)."""
    asked, wrote, cache = [], {}, {"series": copy.deepcopy(series)}
    old = {k: getattr(V, k) for k in ("load_cache", "save_cache", "province_ids", "fetch_series", "write_json", "keep_last_good")}
    olds = V.R.rows, V.R.countries, V.ThreadPoolExecutor
    V.R.rows = lambda: []
    V.R.countries = lambda: [x.upper() for x in rows]
    V.load_cache, V.save_cache = lambda: cache, lambda c: None
    pool = V.ThreadPoolExecutor
    V.ThreadPoolExecutor = lambda n: pool(1)

    def one(iso, pid, cached, year):
        asked.append(iso)
        return fetch(iso)

    def kept(f, why):
        raise RuntimeError(why)
    V.fetch_series, V.write_json, V.keep_last_good = one, lambda f, d, **k: wrote.update(d), kept
    try:
        V.main()
    finally:
        for k, v in old.items():
            setattr(V, k, v)
        V.R.rows, V.R.countries, V.ThreadPoolExecutor = olds
    return asked, cache["series"], wrote


def _series(n, hours):
    y, w, _ = (date.today() - timedelta(days=10)).isocalendar()
    rows = [[yy, w, 50.0 + n, 50.0 + n + yy % 7, 50.0 + n] for yy in range(1990, y + 1)]
    return {"rows": rows, "mask": "crop", "name": "x", "checked": (datetime.now(timezone.utc) - timedelta(hours=hours)).isoformat()}


def test_vegetation_asks_the_longest_waiting_series_first_and_skips_fresh_ones():
    s = {"AAA:0": _series(1, 2), "BBB:0": _series(2, 30), "CCC:0": _series(3, 90)}
    asked, cache, _ = _veg(s, lambda iso: (s[f"{iso}:0"]["rows"], "crop"))
    assert asked == ["CCC", "BBB"], asked
    assert cache["BBB:0"]["checked"] > s["BBB:0"]["checked"] and cache["AAA:0"]["checked"] == s["AAA:0"]["checked"]


def test_vegetation_with_nothing_due_still_writes_every_series():
    s = {f"{k}:0": _series(i, 1) for i, k in enumerate(("AAA", "BBB", "CCC"))}
    asked, _, wrote = _veg(s, None)
    assert asked == [] and len(wrote["countries"]) == 3, (asked, list(wrote))


ISO24 = [f"A{chr(65 + i)}{chr(65 + i)}" for i in range(24)]


def _down(iso):
    raise OSError("down")


def test_vegetation_keeps_the_last_good_file_in_an_outage():
    s = {f"{k}:0": _series(i, 40) for i, k in enumerate(ISO24)}
    try:
        _veg(s, _down, ISO24)
    except RuntimeError as e:
        assert "0 of 24" in str(e), e
    else:
        raise AssertionError("a full outage must keep the last good file")


def test_a_few_series_that_keep_failing_do_not_freeze_the_fresh_ones():
    s = {f"{k}:0": _series(i, 40 if i < 3 else 1) for i, k in enumerate(ISO24)}
    asked, _, wrote = _veg(s, _down, ISO24)
    assert len(asked) == 3 and len(wrote["countries"]) == 24, (asked, len(wrote["countries"]))


if __name__ == "__main__":
    tests = [(n, f) for n, f in list(globals().items()) if n.startswith("test_")]
    for n, f in tests:
        f()
        print("ok -", n)
    print(len(tests), "feed turn checks passed")
