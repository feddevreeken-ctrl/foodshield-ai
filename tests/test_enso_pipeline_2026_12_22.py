"""El Niño pipeline fixes of 2026-12-22: the harvest total's baseline, one thread per event and country, and collectors
that wait out a quota, fall back, or stop in time, with a failed fetch still marked as failed.

No network; nothing is written under data/ (writes go to a temporary folder).
Run: python3 tests/test_enso_pipeline_2026_12_22.py
"""
import json
import sys
import tempfile
import time
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import _common  # noqa: E402
import _market_inputs  # noqa: E402
import build_enso_distribution as dist  # noqa: E402
import build_enso_event_threads as thr  # noqa: E402
import build_enso_price_outlook as price  # noqa: E402
import build_scenario_profiles as scen  # noqa: E402
import build_sst_composites as comp  # noqa: E402
import refresh_import_ports as ports  # noqa: E402
import refresh_sst_anomaly as sst  # noqa: E402
import requests  # noqa: E402


def data(name):
    return json.loads((ROOT / "data" / name).read_text())["data"]


class HarvestTotal(unittest.TestCase):
    def test_baseline_is_neutral_then_usda(self):
        self.assertEqual(dist.baseline_kt({"neutral_kt": 10, "production_kt": 7}), 10.0)
        self.assertEqual(dist.baseline_kt({"neutral_kt": None, "production_kt": 7}), 7.0)
        self.assertIsNone(dist.baseline_kt({}))

    def test_total_is_the_sum_of_the_rows(self):
        D, O = data("enso_distribution.json"), data("enso_outlook.json")
        rows = {f"{r['iso']}/{r['crop']}": r for r in O["rows_all"]}
        pairs = {p["key"]: p for p in D["pairs"]}
        T = D["total"]
        self.assertAlmostEqual(T["baseline_kt"], sum(dist.baseline_kt(rows[k]) for k in T["pairs"]), delta=0.5)
        for s in D["sensitivity"]["table"]:
            self.assertAlmostEqual(s["median_kt_linear"], dist.baseline_kt(rows[s["key"]]) * s["median_pct_linear"] / 100, delta=1)
        if not T["pairs"]:                          # no harvest passed the size test: no total, not a zero (2026-12-26)
            self.assertIsNone(T["change_kt"])
            return
        # the mean of a sum is the sum of the means, so the total can be read off the rows whatever the correlation
        by_rows = sum(dist.baseline_kt(rows[k]) * pairs[k]["change_pct"]["mean"] / 100 for k in T["pairs"])
        self.assertAlmostEqual(T["change_kt"]["mean"], by_rows, delta=0.0006 * T["baseline_kt"])


def rep(feed, iso, start, end=None, hazard="flood", title="Flood", loc=None, **k):
    s, e = date.fromisoformat(start), date.fromisoformat(end or start)
    return {"feed": feed, "id": title + start + feed, "title": title, "src_title": title, "url": f"https://x/{title}{start}{feed}",
            "publisher": k.pop("publisher", feed), "date": e, "start": s, "end": e, "hazard": hazard, "iso3": iso, "loc": loc,
            "place": "", "text": title, "link": None, "impact": "", **k}


def threads(*reps):
    with mock.patch.object(thr, "gather", lambda today: (list(reps), {}, len(reps), {})):
        return thr.build(date(2026, 12, 21))["threads"]


class EventThreads(unittest.TestCase):
    def test_same_country_hazard_and_dates_is_one_thread_with_every_source(self):
        got = threads(rep("news", ["PRY"], "2026-12-17", title="Heavy rainfall linked to El Niño", publisher="Plan", el_nino=True),
                      rep("news", ["PRY"], "2026-12-18", title="Desplazados por las inundaciones", publisher="El Comercio"),
                      rep("reliefweb", ["PRY"], "2026-12-20", title="Flash update", publisher="ReliefWeb"))
        self.assertEqual(len(got), 1)
        self.assertEqual({c["publisher"] for c in got[0]["chain"]}, {"Plan", "El Comercio", "ReliefWeb"})
        # a headline naming El Niño stays a mention
        self.assertEqual(got[0]["el_nino_attribution"]["status"], "not_assessed")
        self.assertEqual(got[0]["el_nino_attribution"]["mentions_in_headlines"], 1)

    def test_a_later_report_joins_two_threads(self):
        got = threads(rep("reliefweb", ["ECU"], "2026-12-10", title="Alpha"), rep("reliefweb", ["ECU"], "2026-12-16", title="Beta"),
                      rep("news", ["ECU"], "2026-12-13", title="Gamma"))
        self.assertEqual(len(got), 1)

    def test_what_stays_apart(self):
        far = rep("news", ["PRY"], "2026-12-05", title="Alpha")
        self.assertEqual(len(threads(far, rep("news", ["PRY"], "2026-12-12", title="Beta"))), 2)                       # dates
        self.assertEqual(len(threads(far, rep("news", ["ARG"], "2026-12-05", title="Beta"))), 2)                       # country
        self.assertEqual(len(threads(far, rep("news", ["PRY"], "2026-12-05", title="Beta", hazard="drought"))), 2)     # hazard
        self.assertEqual(len(threads(far, rep("news", ["PRY", "ARG"], "2026-12-05", title="Beta"))), 2)                # regional
        self.assertEqual(len(threads(rep("gdacs", ["IND"], "2026-12-01", "2026-12-09", title="Flood A"),
                                     rep("gdacs", ["IND"], "2026-12-02", "2026-12-08", title="Flood B"))), 2)          # two GDACS events
        self.assertEqual(len(threads(rep("news", ["USA"], "2026-12-05", title="Alpha"),
                                     rep("news", ["USA"], "2026-12-06", title="Beta"))), 2)                            # two states, one large country
        weekly = [rep("news", ["PRY"], f"2026-12-{d:02d}", title=t) for d, t in ((1, "Alpha"), (4, "Beta"), (7, "Gamma"), (10, "Delta"), (13, "Epsilon"))]
        self.assertGreater(len(threads(*weekly)), 1)                                                                   # no chain

    def test_two_storms_stay_two(self):
        a = rep("curated", ["USA"], "2026-09-05", "2026-09-08", "cyclone", "Surf from Hurricane Marie")
        b = rep("curated", ["USA"], "2026-09-07", "2026-09-08", "cyclone", "Hurricane Lowell batters Hawaii")
        c = rep("gdacs", ["USA"], "2026-09-06", "2026-09-08", "cyclone", "Tropical Cyclone LOWELL-26")
        self.assertEqual(sorted(t["n_reports"] for t in threads(a, b, c)), [1, 2])


class Resp:
    def __init__(self, body=None, status=200, headers=None, text=""):
        self._b, self.status_code, self.headers, self.text = body, status, headers or {}, text

    def json(self):
        return self._b

    def raise_for_status(self):
        if self.status_code >= 400:
            raise requests.HTTPError(f"{self.status_code} Client Error", response=self)


class Sst(unittest.TestCase):
    def setUp(self):
        sst._ERDDAP_DOWN = False
        sst.ERDDAP_ERRORS.clear()
        self.addCleanup(setattr, sst, "_ERDDAP_DOWN", False)

    def test_an_alarm_inside_the_request_marks_the_host_down(self):
        calls = []

        def hang(url, **k):
            calls.append(url)
            raise _common._StepTimeout("step exceeded")
        with mock.patch.object(sst, "http_get", hang), mock.patch.object(sst, "_ncei_last", lambda ds, deadline=None: "ncei"):
            with self.assertRaises(_common._StepTimeout):
                sst._last_time("ds")
            self.assertEqual(sst._last_time("ds"), "ncei")     # the next step does not wait on CoastWatch again
        self.assertEqual(len(calls), 1)
        self.assertTrue(sst.served_meta()["erddap_errors"])

    def test_an_answer_keeps_the_host_in_use(self):
        body = {"table": {"rows": [["2026-12-19T12:00:00Z"]]}}
        with mock.patch.object(sst, "http_get", lambda url, **k: Resp(body)):
            self.assertEqual(sst._last_time("ds").day, 19)
        self.assertFalse(sst._ERDDAP_DOWN)

    def test_composites_read_the_newest_month_at_ncei_and_fail_when_nobody_answers(self):
        page = "ersst.v5.202610.nc ersst.v5.202611.nc ersst.v5.195001.nc"
        with mock.patch.object(comp, "http_get", lambda url, **k: Resp(text=page)):
            self.assertEqual(comp.ersst_last(), (2026, 11))
        with mock.patch.object(comp, "http_get", side_effect=RuntimeError("down")), self.assertRaises(RuntimeError):
            comp.ersst_last()


class Quotas(unittest.TestCase):
    QUOTA = {"error": {"code": 429, "message": "Retry after 60 sec."}}

    def test_ports_wait_for_the_quota_and_page_one_combined_query(self):
        page = lambda pid, more: {"features": [{"attributes": {"portid": pid, "date": "2026-12-01"}}], "exceededTransferLimit": more}  # noqa: E731
        answers, waits = [self.QUOTA, page("port311", True), page("port702", False)], []
        with mock.patch.object(ports, "http_get", lambda *a, **k: Resp(answers.pop(0))), \
                mock.patch.object(ports.time, "sleep", waits.append):
            got = ports.fetch_all("date >= '2019-01-01'", time.time())
        self.assertEqual((set(got), waits), ({"port311", "port702"}, [ports.QUOTA_WAIT_S]))

    def test_ports_ask_for_every_day_the_summary_reads(self):
        """The short query gives the same numbers as the full history, also when the feed lags a month."""
        import re
        today = date(2026, 12, 22)
        sql = ports.needed_dates(today)
        first = re.search(r"^\(date >= '([\d-]+)'", sql).group(1)
        spans = re.findall(r"\(date >= '([\d-]+)' AND date <= '([\d-]+)'\)", sql)
        for lag in (5, 12, 30):
            last = today - timedelta(days=lag)
            full = [{"date": (last - timedelta(days=i)).isoformat(), "import_dry_bulk": i % 97, "portcalls_dry_bulk": i % 3}
                    for i in range(366 * 8 - lag)]
            short = [r for r in full if r["date"] >= first or any(a <= r["date"] <= b for a, b in spans)]
            self.assertLess(len(short), len(full) / 2)
            self.assertEqual(ports.summarise(short), ports.summarise(full))

    def test_ports_raise_when_the_quota_never_clears(self):
        with mock.patch.object(ports, "http_get", lambda *a, **k: Resp(self.QUOTA)), \
                mock.patch.object(ports.time, "sleep", lambda s: None), \
                mock.patch.object(ports, "write_json") as wrote, self.assertRaises(RuntimeError):
            ports.main()
        wrote.assert_not_called()

    def _get(self, answers, **k):
        waits = []
        with mock.patch.object(_common.requests, "get", lambda *a, **kw: answers.pop(0)), \
                mock.patch.object(_common.time, "sleep", waits.append):
            try:
                return _common.http_get("https://x", **k).status_code, waits
            except RuntimeError as e:
                return str(e), waits

    def test_http_get_follows_retry_after_only_when_asked(self):
        busy = lambda ra=None: Resp(status=429, headers={"Retry-After": ra} if ra else {})  # noqa: E731
        self.assertEqual(self._get([busy("20"), Resp()], max_wait_429=45), (200, [20.0]))
        self.assertEqual(self._get([busy(), Resp()], max_wait_429=45), (200, [15]))
        self.assertEqual(self._get([busy("20"), Resp()]), (200, [1]))                 # every other caller: unchanged
        why, waits = self._get([busy("600"), Resp()], max_wait_429=45)
        self.assertIn("429", why)
        self.assertEqual(waits, [])

    def test_retry_after_date(self):
        when = datetime.now(timezone.utc) + timedelta(seconds=30)
        self.assertAlmostEqual(_common.retry_after_s(when.strftime("%a, %d %b %Y %H:%M:%S GMT")), 30, delta=2)
        self.assertIsNone(_common.retry_after_s("soon"))


class PriceOutlookCpi(unittest.TestCase):
    def test_cached_cpi_is_used_and_said(self):
        import refresh_worldbank_pink_sheet as pink
        label = [v[0] for v in price.WORLD.values()]
        with mock.patch.object(pink, "resolve_workbook_url", lambda: "u"), mock.patch.object(pink, "load_workbook_rows", lambda u: []), \
                mock.patch.object(pink, "_find_header_block", lambda r: (["month"] + label, None, None, [["2026M10"] + [200.0] * len(label)], 0)):
            with mock.patch.object(_market_inputs, "us_cpi", lambda: ({"2026-10": 100.0}, "2026-10", {"reused_cache": True, "note": "FRED refused"})):
                world, note = price.world_real()
            self.assertEqual(note, "FRED refused")
            self.assertTrue(all(list(s.values()) == [2.0] for s in world.values()))
            with mock.patch.object(_market_inputs, "us_cpi", lambda: ({}, None, {"note": "no cache"})), self.assertRaises(RuntimeError):
                price.world_real()


class ScenarioWall(unittest.TestCase):
    def test_model_calls_stop_at_the_wall_and_templates_finish(self):
        facts = {"binding_constraint": "x", "precedent_records": []}
        clock = [0.0]

        def slow(*a):
            clock[0] += 100
            return "words", "llm", {}
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(scen, "DATA_DIR", Path(tmp)), \
                mock.patch.object(scen, "_load", lambda n: {}), mock.patch.object(scen.time, "time", lambda: clock[0]), \
                mock.patch.object(scen.time, "sleep", lambda s: None), mock.patch.object(scen, "generate_profile", slow), \
                mock.patch.object(scen, "resolve_provider", lambda: (next(iter(scen.PROVIDERS)), "k")), \
                mock.patch.object(scen, "safe_deterministic_text", lambda f: "template"), \
                mock.patch.object(scen, "iter_fact_pairs", lambda *a: [(f"C{i}", "wheat", facts) for i in range(8)]), \
                mock.patch.dict("os.environ", {"FOODSHIELD_STEP_DEADLINE": ""}):
            scen.main([])
            out = json.loads((Path(tmp) / scen.OUTPUT).read_text())
        self.assertEqual((out["_meta"]["llm_count"], out["_meta"]["deterministic_count"], out["_meta"]["status"]), (3, 5, "mixed"))
        self.assertIn("time limit", out["_meta"]["llm_stopped"])


if __name__ == "__main__":
    unittest.main()
