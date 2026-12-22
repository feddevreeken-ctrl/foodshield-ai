"""Regression tests for the three feeds that read "degraded" on 2026-12-21.

  openmeteo_flood  6 of 30 single-point requests failed with no reason logged (rate limit, one short retry).
  rtfp             HDX stopped mirroring RTFP after 2026-08-01; the World Bank Microdata Library still publishes.
  fpma_prices      the step ran past the 300 s cap, so the status carried no reason.

Everything runs against mocks: no network, nothing written under data/.
Run: python3 tests/test_refresh_sources_2026_12_21.py
"""
import csv
import io
import os
import sys
import time
import unittest
import zipfile
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import _common  # noqa: E402
import refresh_fpma_prices as fpma  # noqa: E402
import refresh_openmeteo_flood as flood  # noqa: E402
import refresh_rtfp as rtfp  # noqa: E402
import build_source_manifest as manifest  # noqa: E402


# ---------------------------------------------------------------- openmeteo_flood
def _answer(today, level=100.0):
    days = [(today - timedelta(days=30 - i)).isoformat() for i in range(31)]   # 30 past days + today (a forecast)
    return {"daily": {"time": days, "river_discharge": [level] * 31}}


class _Resp:
    def __init__(self, status, body, headers=None):
        self.status_code, self._body, self.headers = status, body, headers or {}

    def json(self):
        if self._body is None:
            raise ValueError("no json")
        return self._body


FAR = time.time() + 10_000   # a deadline that never comes


class FloodRequest(unittest.TestCase):
    def test_429_is_retried_then_succeeds(self):
        today = datetime.now(timezone.utc).date()
        seq = [_Resp(429, {"error": True, "reason": "Minutely API request limit exceeded. Please try again in one minute."}),
               _Resp(200, [_answer(today)])]
        with mock.patch.object(flood.requests, "get", side_effect=seq) as g, mock.patch.object(flood.time, "sleep") as sl:
            out = flood._request(flood.RIVER_GAUGES[:1], FAR)
        self.assertEqual(len(out), 1)
        self.assertEqual(g.call_count, 2)
        self.assertTrue(sl.called)

    def test_retry_after_header_is_honoured_and_capped(self):
        self.assertEqual(flood._wait_for(_Resp(429, None, {"Retry-After": "12"}), 0), 12)
        self.assertEqual(flood._wait_for(_Resp(429, None, {"Retry-After": "9999"}), 0), flood.MAX_WAIT_S)
        self.assertEqual(flood._wait_for(None, 1), flood.BACKOFF_S[1])

    def test_daily_limit_stops_without_retrying(self):
        seq = [_Resp(429, {"error": True, "reason": "Daily API request limit exceeded."})]
        with mock.patch.object(flood.requests, "get", side_effect=seq) as g, mock.patch.object(flood.time, "sleep"):
            with self.assertRaises(flood._ApiLimit):
                flood._request(flood.RIVER_GAUGES[:1], FAR)
        self.assertEqual(g.call_count, 1)

    def test_400_is_not_retried_and_keeps_the_reason(self):
        seq = [_Resp(400, {"error": True, "reason": "Latitude must be in range of -90 to 90"})]
        with mock.patch.object(flood.requests, "get", side_effect=seq) as g, mock.patch.object(flood.time, "sleep"):
            with self.assertRaises(RuntimeError) as cm:
                flood._request(flood.RIVER_GAUGES[:1], FAR)
        self.assertIn("Latitude must be in range", str(cm.exception))
        self.assertEqual(g.call_count, 1)

    def test_exhausted_tries_name_the_status(self):
        seq = [_Resp(503, None)] * flood.ATTEMPTS
        with mock.patch.object(flood.requests, "get", side_effect=seq), mock.patch.object(flood.time, "sleep"):
            with self.assertRaises(RuntimeError) as cm:
                flood._request(flood.RIVER_GAUGES[:1], FAR)
        self.assertIn("HTTP 503", str(cm.exception))


class FloodMain(unittest.TestCase):
    def _run(self, request):
        written = {}
        with mock.patch.object(flood, "_request", side_effect=request), \
             mock.patch.object(flood, "_prev_count", return_value=30), \
             mock.patch.object(flood, "write_json", side_effect=lambda f, o, **kw: written.update(out=o, **kw)), \
             mock.patch.object(flood.time, "sleep"):
            flood.main()
        return written

    def test_all_points_ok_is_ok_in_three_requests(self):
        today = datetime.now(timezone.utc).date()
        calls = []

        def req(points, deadline):
            calls.append(len(points))
            return [_answer(today)] * len(points)
        w = self._run(req)
        self.assertEqual(calls, [10, 10, 10])
        self.assertEqual(w["status"], "ok")
        self.assertEqual(len(w["out"]), 30)
        self.assertEqual(w["meta"]["failed"], [])

    def test_failed_batch_falls_back_to_single_points_and_names_the_bad_one(self):
        today = datetime.now(timezone.utc).date()

        def req(points, deadline):
            if len(points) > 1:
                raise RuntimeError("HTTP 500")
            if points[0][0] == "ETH":
                raise RuntimeError("HTTP 429: Minutely API request limit exceeded after 4 tries")
            return [_answer(today)]
        w = self._run(req)
        self.assertEqual(w["status"], "partial")
        self.assertEqual(w["meta"]["failed"], ["ETH"])
        self.assertIn("429", w["meta"]["failed_reasons"]["ETH"])
        self.assertEqual(len(w["out"]), 29)
        self.assertIn("ETH: HTTP 429", w["notes"])

    def test_a_stale_series_is_a_failure_with_its_reason(self):
        today = datetime.now(timezone.utc).date()
        old = _answer(today - timedelta(days=10))

        def req(points, deadline):
            return [old if p[0] == "SSD" else _answer(today) for p in points]
        w = self._run(req)
        self.assertEqual(w["meta"]["failed"], ["SSD"])
        self.assertIn("more than 3 days old", w["meta"]["failed_reasons"]["SSD"])


class FloodDeadline(unittest.TestCase):
    def test_request_never_starts_or_sleeps_past_the_deadline(self):
        with mock.patch.object(flood.requests, "get") as g:
            with self.assertRaises(flood._OutOfTime):
                flood._request(flood.RIVER_GAUGES[:1], time.time() + 1)     # under the 5 s floor
        g.assert_not_called()

    def test_wait_is_cut_to_the_deadline(self):
        seq = [_Resp(429, {"error": True, "reason": "Minutely API request limit exceeded"})] * 4
        slept = []
        with mock.patch.object(flood.requests, "get", side_effect=seq), \
             mock.patch.object(flood.time, "sleep", side_effect=slept.append):
            with self.assertRaises(RuntimeError):
                flood._request(flood.RIVER_GAUGES[:1], time.time() + 8)
        self.assertTrue(all(w <= 8 for w in slept))

    def test_out_of_time_marks_the_rest_with_a_reason_and_skips_the_single_point_fallback(self):
        calls = []

        def req(points, deadline):
            calls.append(len(points))
            raise flood._OutOfTime("time budget used up")
        with mock.patch.object(flood, "_request", side_effect=req), \
             mock.patch.object(flood, "_prev_count", return_value=0), \
             mock.patch.object(flood, "keep_last_good", side_effect=RuntimeError("kept")), \
             mock.patch.object(flood.time, "sleep"):
            with self.assertRaises(RuntimeError):      # nothing fetched: keep_last_good, naming every point
                flood.main()
        self.assertEqual(calls, [10, 10, 10])          # one request per batch, no per-point retries

    def test_api_limit_keeps_earlier_reasons(self):
        today = datetime.now(timezone.utc).date()
        seen = []

        def req(points, deadline):
            seen.append(len(points))
            if len(seen) == 1:
                return [_answer(today) if p[0] != "BGD" else {"error": True, "reason": "Latitude out of range"} for p in points]
            raise flood._ApiLimit("HTTP 429: Hourly API request limit exceeded")
        written = {}
        with mock.patch.object(flood, "_request", side_effect=req), \
             mock.patch.object(flood, "_prev_count", return_value=0), \
             mock.patch.object(flood, "write_json", side_effect=lambda f, o, **kw: written.update(out=o, **kw)), \
             mock.patch.object(flood.time, "sleep"):
            flood.main()
        reasons = written["meta"]["failed_reasons"]
        self.assertEqual(reasons["BGD"], "Latitude out of range")        # the per-point error body is the reason
        self.assertIn("Hourly", reasons["ETH"])                           # not yet requested: the limit's reason
        self.assertEqual(len(written["out"]), 9)


# ---------------------------------------------------------------- rtfp
def _wb_zip(rows):
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["Open", "High", "Low", "Close", "Inflation", "country", "ISO3", "price_date"])
    for iso3, when, infl in rows:
        w.writerow([1, 1, 1, 1, infl, iso3, iso3, when])
    zb = io.BytesIO()
    with zipfile.ZipFile(zb, "w") as z:
        z.writestr("WLD_RTFP_country_2026-12-14.csv", buf.getvalue())
    return zb.getvalue()


class _Http:
    def __init__(self, content=None, js=None, url="https://microdata.worldbank.org/x", history=(), headers=None):
        self.content, self._js, self.url, self.history, self.headers = content, js, url, list(history), headers or {}

    def json(self):
        return self._js

    def raise_for_status(self):
        pass

    def iter_content(self, n):
        for i in range(0, len(self.content), n):
            yield self.content[i:i + n]

    def close(self):
        pass


GOOD = "https://microdata.worldbank.org/catalog/4509/download/9/new.zip"


def _listing(url=GOOD):
    return {"resources": [
        {"resource_id": 5, "dctype": "[dat/micro]", "filename": "old.zip", "url": "https://microdata.worldbank.org/old.zip"},
        {"resource_id": 9, "dctype": "[dat/micro]", "filename": "new.zip", "url": url},
        {"resource_id": 99, "dctype": "[web]", "filename": "page", "url": "https://x/page"},
    ]}


def _hdx(pairs):
    """{iso3: {date: [(market, value, conf)]}} like _collect()."""
    out = {}
    for iso3, when, v in pairs:
        out.setdefault(iso3, {}).setdefault(when, []).append(("m", v, None))
    return out


class RtfpWorldBank(unittest.TestCase):
    def _fetch(self, rows=None, content=None, listing=None, zip_resp=None):
        content = content if content is not None else _wb_zip(rows or [])
        calls = []

        def fake_get(url, **kw):
            calls.append(url)
            if url == rtfp.WB_RESOURCES:
                return _Http(js=listing or _listing())
            return zip_resp or _Http(content=content, url=url)
        with mock.patch.object(rtfp.requests, "get", side_effect=fake_get):
            got = rtfp._wb_country_series(time.time() + 60)
        return got, calls

    def test_newest_zip_is_read_and_dates_are_kept(self):
        (series, reason), calls = self._fetch([("COG", "2026-11-01", "9.26"), ("COG", "2026-12-01", "9.16"), ("XXX", "2026-11-01", "")])
        self.assertIsNone(reason)
        self.assertEqual(calls[-1], GOOD)
        self.assertEqual(series, {"COG": {"2026-11-01": 9.26, "2026-12-01": 9.16}})

    def test_utf8_bom_header_is_read(self):
        raw = ("\ufeff" + _wb_zip_text([("COG", "2026-11-01", "1.5")])).encode("utf-8")
        (series, reason), _ = self._fetch(content=_zip_bytes(raw))
        self.assertIsNone(reason)
        self.assertEqual(series["COG"]["2026-11-01"], 1.5)

    def test_non_https_or_foreign_host_is_refused_before_any_download(self):
        for bad in ("http://microdata.worldbank.org/a.zip", "https://evil.example/a.zip", "https://microdata.worldbank.org.evil.example/a.zip"):
            (series, reason), calls = self._fetch([("COG", "2026-11-01", "1")], listing=_listing(bad))
            self.assertEqual(series, {})
            self.assertIn("refusing non-World-Bank url", reason)
            self.assertNotIn(bad, calls)

    def test_redirect_to_another_host_is_refused(self):
        hop = _Http(url="https://microdata.worldbank.org/a")
        resp = _Http(content=b"x", url="https://evil.example/a.zip", history=[hop])
        (series, reason), _ = self._fetch([("COG", "2026-11-01", "1")], zip_resp=resp)
        self.assertEqual(series, {})
        self.assertIn("redirected away", reason)

    def test_oversize_download_is_refused(self):
        resp = _Http(content=b"x" * 10, url=GOOD, headers={"Content-Length": str(rtfp.WB_ZIP_MAX + 1)})
        (series, reason), _ = self._fetch(zip_resp=resp)
        self.assertEqual(series, {})
        self.assertIn("download cap", reason)
        with mock.patch.object(rtfp, "WB_ZIP_MAX", 5):
            (series, reason), _ = self._fetch([("COG", "2026-11-01", "1")])     # no Content-Length: counted while reading
        self.assertIn("download cap", reason)

    def test_oversize_decompressed_csv_is_refused(self):
        with mock.patch.object(rtfp, "WB_CSV_MAX", 10):
            (series, reason), _ = self._fetch([("COG", "2026-11-01", "1")])
        self.assertEqual(series, {})
        self.assertIn("decompressed cap", reason)

    def test_missing_header_column_is_refused(self):
        (series, reason), _ = self._fetch(content=_zip_bytes(b"ISO3,price_date,Value\nCOG,2026-11-01,1\n"))
        self.assertEqual(series, {})
        self.assertIn("Inflation", reason)

    def test_rows_with_a_bad_date_are_dropped(self):
        (series, reason), _ = self._fetch([("COG", "Nov 2026", "1"), ("COG", "2026-11", "1"), ("HTI", "2026-11-01", "2")])
        self.assertIsNone(reason)
        self.assertEqual(list(series), ["HTI"])

    def test_unit_check_drops_a_series_that_is_not_yoy_percent(self):
        hdx = _hdx([(f"C{i:02d}", "2026-08-01", 5.0) for i in range(25)])
        same = {f"C{i:02d}": {"2026-08-01": 6.0} for i in range(25)}
        ratio = {f"C{i:02d}": {"2026-08-01": 1.05} for i in range(25)}        # an index level, not a percent change... gap 4 points
        far = {f"C{i:02d}": {"2026-08-01": 105.0} for i in range(25)}
        self.assertIsNone(rtfp._wb_check(same, hdx))
        self.assertIsNone(rtfp._wb_check(ratio, hdx))
        self.assertIn("not the same measure", rtfp._wb_check(far, hdx))
        self.assertIn("too few", rtfp._wb_check({"C00": {"2026-08-01": 5.0}}, hdx))

    def test_failure_is_recorded_as_wb_fallback_and_rows_stay(self):
        out = {"COG": {"food_inflation_pct": -8.6, "as_of": "2026-08-01", "markets": 5}}
        with mock.patch.object(rtfp, "_wb_country_series", return_value=({}, "HTTP 503")):
            replaced, info = rtfp._wb_fallback(out, {})
        self.assertEqual(replaced, [])
        self.assertEqual(info, {"used": False, "reason": "HTTP 503"})
        self.assertEqual(out["COG"]["as_of"], "2026-08-01")

    def test_merge_precedence_is_by_month(self):
        series = {"COG": {"2026-11-01": 9.26, "2026-12-01": 7.0}, "HTI": {"2026-08-01": 1.0},
                  "ETH": {"2026-10-01": 40.0, "2026-11-01": 43.0}, "SOM": {"2026-11-01": 1.5}, "ZZZ": {"2026-11-01": 1.0}}
        old = lambda: {"food_inflation_pct": -1.0, "as_of": "2026-08-01", "markets": 5}
        out = {"COG": old(), "HTI": old(), "ETH": {"food_inflation_pct": 25.0, "as_of": "2026-10-15", "source": rtfp.WFP_SOURCE,
                                                    "rtfp_superseded": {"food_inflation_pct": 3.0, "as_of": "2026-08-01", "markets": 7}},
               "SOM": {"food_inflation_pct": 7.0, "as_of": "2026-11-15", "source": rtfp.WFP_SOURCE}}
        replaced = rtfp._merge_wb_country(out, series, "2026-12")
        self.assertEqual(sorted(replaced), ["COG", "ETH"])
        self.assertEqual(out["COG"]["as_of"], "2026-11-01")              # December is the month in progress: not used
        self.assertEqual(out["COG"]["food_inflation_pct"], 9.3)
        self.assertEqual(out["COG"]["quality_flag"], "published")
        self.assertIsNone(out["COG"]["confidence"])
        self.assertEqual(out["ETH"]["as_of"], "2026-11-01")              # a newer WB month beats the older WFP row
        self.assertEqual(out["ETH"]["rtfp_superseded"]["as_of"], "2026-08-01")   # and keeps the HDX reading it began from
        self.assertEqual(out["SOM"]["source"], rtfp.WFP_SOURCE)          # WFP month 2026-11 is as new: kept
        self.assertEqual(out["HTI"]["as_of"], "2026-08-01")
        self.assertNotIn("ZZZ", out)

    def test_wb_phase_is_skipped_when_hdx_is_current(self):
        # main() only calls _wb_fallback when stale_reason is set: the call site is the guard
        src = Path(rtfp.__file__).read_text()
        self.assertIn("if stale_reason:\n        wb_replaced, wb_info = _wb_fallback(out, by_country)", src)


def _wb_zip_text(rows):
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["Open", "High", "Low", "Close", "Inflation", "country", "ISO3", "price_date"])
    for iso3, when, infl in rows:
        w.writerow([1, 1, 1, 1, infl, iso3, iso3, when])
    return buf.getvalue()


def _zip_bytes(raw):
    zb = io.BytesIO()
    with zipfile.ZipFile(zb, "w") as z:
        z.writestr("WLD_RTFP_country_2026-12-14.csv", raw)
    return zb.getvalue()


# ---------------------------------------------------------------- fpma_prices
def _serie(uuid, iso3, ptype, end, name="Maize"):
    return {"uuid": uuid, "iso3_country_code": iso3, "price_type": ptype, "commodity_name": name, "market": uuid,
            "source_name": "x", "periodicity": [{"period": "monthly", "end_date": end}]}


def _dps(v_now, v_before, month="2026-11-01", prev="2025-11-01"):
    return [{"date": month, "price_value": v_now, "price_value_real": None}, {"date": prev, "price_value": v_before, "price_value_real": None}]


class FpmaFetchOrder(unittest.TestCase):
    def test_retail_preferred_wholesale_and_old_series_go_last(self):
        keep = {"r1": _serie("r1", "AAA", "RETAIL", "2026-11-30"), "w1": _serie("w1", "AAA", "WHOLESALE", "2026-11-30"),
                "r2": _serie("r2", "AAA", "RETAIL", "2026-06-30"), "w2": _serie("w2", "BBB", "WHOLESALE", "2026-11-30")}
        first, rest = fpma._split_preferred(keep)
        self.assertEqual(sorted(first), ["r1", "w2"])          # BBB has no retail: its wholesale series is the pool
        self.assertEqual(sorted(rest), ["r2", "w1"])


class FpmaMain(unittest.TestCase):
    def _run(self, keep_series, price_pages, clock=None):
        written = {}

        def fake_get(url, params=None, **kw):
            return _Http(js={"results": keep_series} if url.endswith("FpmaSerieDomestic/") else price_pages(params))
        with mock.patch.object(fpma, "http_get", side_effect=fake_get), \
             mock.patch.object(fpma, "write_json", side_effect=lambda f, o, **kw: written.update(out=o, **kw)), \
             mock.patch.object(fpma.time, "sleep"):
            if clock:
                with mock.patch.object(fpma.time, "time", side_effect=clock):
                    fpma.main()
            else:
                fpma.main()
        return written

    def _series(self):
        today = date.today().replace(day=1) - timedelta(days=1)
        end = today.isoformat()
        return [_serie("a1", "AAA", "RETAIL", end), _serie("b1", "BBB", "RETAIL", end), _serie("b2", "BBB", "WHOLESALE", end)]

    def _month(self):
        d = date.today().replace(day=1) - timedelta(days=1)
        return d.strftime("%Y-%m-01"), d.replace(year=d.year - 1).strftime("%Y-%m-01")

    def test_complete_run_is_ok_and_falls_back_for_a_country_without_a_pair(self):
        m, p = self._month()

        def pages(params):
            ids = params["uuid__in"].split(",")
            res = []
            for u in ids:
                # BBB's retail series has no same-month-last-year point: the wholesale series must be fetched and used.
                res.append({"uuid": u, "datapoints": _dps(110, 100, m, p) if u != "b1" else [{"date": m, "price_value": 5}]})
            return {"results": res, "next": None}
        w = self._run(self._series(), pages)
        self.assertEqual(w["status"], "ok")
        self.assertEqual(sorted(w["out"]), ["AAA", "BBB"])
        self.assertEqual(w["out"]["BBB"]["price_type"], "wholesale")
        self.assertIsNone(w["meta"])

    def test_a_failed_request_gives_degraded_partial_with_the_real_reason(self):
        m, p = self._month()

        def pages(params):
            raise RuntimeError("GET failed after 1 attempts: 503 Server Error")
        # one series answers nothing: nothing to publish -> raises, with the cause in the message
        with self.assertRaises(RuntimeError) as cm:
            self._run(self._series(), pages)
        self.assertIn("503", str(cm.exception))

    def test_time_budget_exhausted_names_what_was_fetched(self):
        m, p = self._month()
        served = []
        fpma.BATCH, old = 1, fpma.BATCH
        try:
            def pages(params):
                served.append(1)
                return {"results": [{"uuid": params["uuid__in"], "datapoints": _dps(110, 100, m, p)}], "next": None}
            # the clock reads 0 s until one price request was served, then past the soft budget
            w = self._run(self._series(), pages, clock=lambda: 0 if not served else fpma.SOFT_BUDGET_S + 1)
        finally:
            fpma.BATCH = old
        self.assertEqual(w["status"], "degraded_partial")
        self.assertIn("time budget ran out", w["meta"]["reason"])
        self.assertIn("fetched 1 of 2 staple price series", w["meta"]["reason"])
        self.assertIn("1 of 2 listed countries", w["meta"]["reason"])
        self.assertIn("missing: BBB", w["meta"]["reason"])

    def test_get_json_never_starts_a_request_past_the_deadline(self):
        with mock.patch.object(fpma.time, "time", return_value=95), mock.patch.object(fpma, "http_get") as g:
            with self.assertRaises(RuntimeError):
                fpma._get_json("u", {}, 100)          # 5 s left, under the 10 s floor
        g.assert_not_called()

    def test_get_json_does_not_sleep_after_the_last_failed_attempt(self):
        slept = []
        with mock.patch.object(fpma, "http_get", side_effect=RuntimeError("503")), \
             mock.patch.object(fpma.time, "sleep", side_effect=slept.append):
            with self.assertRaises(RuntimeError):
                fpma._get_json("u", {}, time.time() + 1000)
        self.assertEqual(slept, [2, 4])               # between the 3 tries only

    def test_series_the_api_returned_no_rows_for_make_the_run_partial(self):
        m, p = self._month()

        def pages(params):                             # a1 answers, b1 gets no row at all
            ids = [u for u in params["uuid__in"].split(",") if u != "b1"]
            return {"results": [{"uuid": u, "datapoints": _dps(110, 100, m, p)} for u in ids], "next": None}
        w = self._run(self._series(), pages)
        self.assertEqual(w["status"], "degraded_partial")
        self.assertIn("no price rows for 1 series", w["meta"]["reason"])

    def test_done_counts_successful_requests_only(self):
        m, p = self._month()
        state = {"n": 0}

        def pages(params):
            state["n"] += 1
            if state["n"] <= 3:                      # the first request's three tries all fail
                raise RuntimeError("503")
            return {"results": [{"uuid": u, "datapoints": _dps(110, 100, m, p)} for u in params["uuid__in"].split(",")], "next": None}
        fpma.BATCH, old = 1, fpma.BATCH
        try:
            w = self._run(self._series(), pages)
        finally:
            fpma.BATCH = old
        self.assertEqual(w["status"], "degraded_partial")
        self.assertIn("1 price request(s) failed", w["meta"]["reason"])


class ManifestReasons(unittest.TestCase):
    """2026-12-21: the source-health panel must say WHY a feed is degraded, never "the collector gave no reason"."""
    SPEC = {"key": "x", "label": "X", "file": "x.json", "mode": "auto", "cadence": "daily"}

    def _infer(self, meta):
        return manifest.infer_status(self.SPEC, {"_meta": meta, "data": {"AAA": {}}}, 1, None)

    def test_collector_reason_wins_without_a_kept_marker(self):
        st, why = self._infer({"status": "degraded_partial", "reason": "fetched 3 of 9 series"})
        self.assertEqual((st, why), ("degraded", "fetched 3 of 9 series"))

    # P11: the kept marker is newer than the kept file's own reason, so it leads and the old reason follows.
    def test_newer_kept_failure_leads_the_older_reason(self):
        st, why = self._infer({"status": "degraded_partial", "reason": "fetched 3 of 9 series",
                               "kept_last_good": {"since": "2026-12-21T01:00:00", "reason": "refresh timed out after 300s"}})
        self.assertEqual((st, why), ("degraded", "last refresh failed since 2026-12-21: refresh timed out after 300s; "
                                                 "previous file: fetched 3 of 9 series"))

    def test_kept_reason_is_not_hidden_by_stale_rows(self):
        st, why = self._infer({"status": "partial", "stale_rows": [{"iso3": "ETH", "as_of": "2026-08-01"}],
                               "kept_last_good": {"since": "2026-12-21T01:00:00", "reason": "HTTP 503"}})
        self.assertEqual(st, "degraded")
        self.assertTrue(why.startswith("last refresh failed since 2026-12-21: HTTP 503; previous file: 1 country"), why)
        self.assertIn("ETH 2026-08", why)

    # P12: a kept file whose own status is ok is not healthy.
    def test_kept_file_with_status_ok_is_degraded(self):
        st, why = self._infer({"status": "ok", "kept_last_good": {"since": "2026-12-20T05:00:00", "reason": "HTTP 429"}})
        self.assertEqual((st, why), ("degraded", "last refresh failed since 2026-12-20: HTTP 429"))
        st, _ = self._infer({"kept_last_good": {"reason": "HTTP 429"}})
        self.assertEqual(st, "degraded")

    # P13: odd markers are said plainly.
    def test_kept_marker_without_reason_or_as_true(self):
        self.assertEqual(self._infer({"kept_last_good": {"since": "2026-12-19T00:00:00"}}),
                         ("degraded", "previous file kept since 2026-12-19 (no reason recorded)"))
        st, why = self._infer({"status": "degraded_partial", "kept_last_good": True})
        self.assertEqual((st, why), ("degraded", "previous file kept (no reason recorded)"))
        self.assertNotIn("True", why)

    def test_stale_rows_without_iso_print_no_empty_brackets(self):
        st, why = self._infer({"status": "partial", "stale_rows": [{"as_of": "2026-08-01"}, {"name": "x"}]})
        self.assertEqual(st, "degraded")
        self.assertNotIn("()", why)
        self.assertIn("2 countries still show an older month", why)

    def test_killed_step_reason_is_shown(self):
        st, why = self._infer({"status": "degraded_partial",
                               "kept_last_good": {"since": "2026-12-21T14:25:57", "reason": "refresh timed out after 300s"}})
        self.assertEqual(st, "degraded")
        self.assertIn("refresh timed out after 300s", why)
        self.assertIn("2026-12-21", why)
        self.assertNotIn("no reason", why)

    def test_no_reason_anywhere_still_says_so(self):
        self.assertEqual(self._infer({"status": "degraded_partial"}),
                         ("degraded", "incomplete result; the collector gave no reason"))

    def test_stale_rows_name_country_and_month(self):
        st, why = self._infer({"status": "partial", "stale_rows": [{"iso3": "ETH", "as_of": "2026-08-01"}, {"iso3": "SSD", "as_of": "2026-08-01"}]})
        self.assertEqual(st, "degraded")
        self.assertIn("ETH 2026-08", why)
        self.assertIn("2 countries", why)

    def test_failed_world_bank_fetch_is_not_called_upstream_lag(self):
        st, why = self._infer({"status": "partial", "stale_rows": [{"iso3": "ETH", "as_of": "2026-08-01"}],
                               "wb_fallback": {"used": False, "reason": "ConnectionError: no route"}})
        self.assertIn("not used (ConnectionError", why)
        self.assertNotIn("no newer upstream month", why)

    def test_failed_points_are_named(self):
        st, why = self._infer({"status": "partial", "failed": ["ETH", "IDN"]})
        self.assertEqual(st, "degraded")
        self.assertIn("ETH, IDN", why)


class StepDeadline(unittest.TestCase):
    def tearDown(self):
        os.environ.pop("FOODSHIELD_STEP_DEADLINE", None)

    def test_budget_is_the_collectors_own_when_no_alarm_is_published(self):
        os.environ.pop("FOODSHIELD_STEP_DEADLINE", None)
        self.assertEqual(_common.step_budget_s(400, time.time()), 400)

    def test_budget_is_cut_to_the_alarm_minus_the_margin(self):
        now = time.time()
        os.environ["FOODSHIELD_STEP_DEADLINE"] = str(now + 120)     # run_all clamped the step to 120 s
        self.assertAlmostEqual(_common.step_budget_s(400, now), 90, delta=1)
        self.assertAlmostEqual(_common.step_budget_s(50, now), 50, delta=1)   # own budget already smaller
        os.environ["FOODSHIELD_STEP_DEADLINE"] = str(now + 10)
        self.assertEqual(_common.step_budget_s(400, now), 0.0)
        os.environ["FOODSHIELD_STEP_DEADLINE"] = "garbage"
        self.assertEqual(_common.step_budget_s(400, now), 400)

    def test_safe_run_publishes_and_clears_the_deadline(self):
        seen = {}

        def fn():
            seen["deadline"] = float(os.environ["FOODSHIELD_STEP_DEADLINE"])
        before = time.time()
        self.assertTrue(_common.safe_run("t", fn, output_name="x.json", timeout=200))
        self.assertAlmostEqual(seen["deadline"], before + 200, delta=5)
        self.assertNotIn("FOODSHIELD_STEP_DEADLINE", os.environ)

    def test_collectors_use_the_clamped_budget(self):
        now = time.time()
        os.environ["FOODSHIELD_STEP_DEADLINE"] = str(now + 100)     # 70 s usable
        got = {}

        def req(points, deadline):
            got["left"] = deadline - time.time()
            raise flood._OutOfTime("x")
        with mock.patch.object(flood, "_request", side_effect=req), mock.patch.object(flood, "_prev_count", return_value=0), \
             mock.patch.object(flood, "keep_last_good", side_effect=RuntimeError("kept")), mock.patch.object(flood.time, "sleep"):
            with self.assertRaises(RuntimeError):
                flood.main()
        self.assertLess(got["left"], 71)


if __name__ == "__main__":
    unittest.main(verbosity=2)
