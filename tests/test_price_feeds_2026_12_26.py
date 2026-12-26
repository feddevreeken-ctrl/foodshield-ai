"""FPMA incremental fetch and Comtrade double counting (2026-12-26). Mocked: no network, nothing written under data/.

Run: python3 tests/test_price_feeds_2026_12_26.py
"""
import contextlib
import io
import json
import sys
import tempfile
import time
import unittest
from datetime import date, timedelta
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import _common  # noqa: E402
import refresh_comtrade as ct  # noqa: E402
import refresh_fpma_prices as fpma  # noqa: E402
import validate_data as vd  # noqa: E402


def month(back, year_back=0):
    d = date.today().replace(day=1)
    for _ in range(back):
        d = (d - timedelta(days=1)).replace(day=1)
    return d.replace(year=d.year - year_back).isoformat()


def serie(uid, iso, end, ptype="RETAIL"):
    return {"uuid": uid, "iso3_country_code": iso, "price_type": ptype, "commodity_name": "Maize", "market": uid,
            "source_name": "x", "periodicity": [{"period": "monthly", "end_date": end}]}


def points(newest, pct=10, holes=()):
    """Months newest .. newest+14 back, price 100 before the last 12 months and 100+pct after; `holes` have no price."""
    return [{"date": month(b), "price_value": 100 + pct if b - newest < 12 else 100} for b in range(newest, newest + 15) if b not in holes]


class Fpma(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        (self.dir / "ref").mkdir()
        self.asked = []

    def run_feed(self, series, prices, budget_requests=None, batch=1):
        self.asked = []

        def get(url, params=None, **kw):
            r = mock.Mock()
            if url.endswith("FpmaSerieDomestic/"):
                r.json.return_value = {"results": series}
            else:
                ids = params["uuid__in"].split(",")
                self.asked += ids
                r.json.return_value = {"results": [{"uuid": u, "datapoints": prices[u]} for u in ids if u in prices], "next": None}
            return r

        now = time.time()      # a real date: date.today() reads time.time() too
        def clock():
            return now + (fpma.SOFT_BUDGET_S + 1 if budget_requests is not None and len(self.asked) >= budget_requests else 0)
        with mock.patch.object(_common, "DATA_DIR", self.dir), mock.patch.object(fpma, "DATA_DIR", self.dir), \
             mock.patch.object(fpma, "http_get", side_effect=get), mock.patch.object(fpma, "BATCH", batch), \
             mock.patch.object(fpma.time, "time", side_effect=clock), mock.patch.object(fpma.time, "sleep"), \
             contextlib.redirect_stdout(io.StringIO()):
            fpma.main()
        out = json.loads((self.dir / "fpma_prices.json").read_text())
        return out["data"], out["_meta"]

    def test_an_unchanged_series_is_not_read_again_the_same_day(self):
        s = [serie("a", "AAA", month(1)), serie("b", "BBB", month(1))]
        first, _ = self.run_feed(s, {"a": points(1), "b": points(1)})
        again, meta = self.run_feed(s, {})
        self.assertEqual(self.asked, [])
        self.assertEqual(first, again)
        self.assertEqual(meta["status"], "ok")

    def test_a_series_is_read_again_when_fao_adds_a_month(self):
        self.run_feed([serie("a", "AAA", month(2)), serie("b", "BBB", month(1))], {"a": points(2), "b": points(1)})
        out, _ = self.run_feed([serie("a", "AAA", month(1)), serie("b", "BBB", month(1))], {"a": points(1, 30)})
        self.assertEqual(self.asked, ["a"])
        self.assertEqual((out["AAA"]["staple_price_yoy_pct"], out["AAA"]["latest_month"]), (30.0, month(1)[:7]))

    def test_a_series_not_reached_keeps_its_own_month_and_is_counted(self):
        self.run_feed([serie("a", "AAA", month(2)), serie("b", "BBB", month(2))], {"a": points(2), "b": points(2)})
        new = [serie("a", "AAA", month(1)), serie("b", "BBB", month(1))]
        out, meta = self.run_feed(new, {"a": points(1, 30), "b": points(1, 30)}, budget_requests=1)
        self.assertEqual(self.asked, ["a"])
        self.assertEqual((out["BBB"]["staple_price_yoy_pct"], out["BBB"]["latest_month"]), (10.0, month(2)[:7]))
        self.assertEqual(out["BBB"]["n_series_behind"], 1)
        self.assertNotIn("n_series_behind", out["AAA"])
        self.assertEqual(meta["status"], "degraded_partial")
        self.assertIn("1 series keep an older reading", meta["reason"])

    def test_a_short_first_run_reaches_every_country_before_a_second_series(self):
        s = [serie(f"a{i}", "AAA", month(1)) for i in range(5)] + [serie("b", "BBB", month(1)), serie("c", "CCC", month(1))]
        out, _ = self.run_feed(s, {x["uuid"]: points(1) for x in s}, budget_requests=3)
        self.assertEqual(sorted(out), ["AAA", "BBB", "CCC"])

    def test_unchanged_series_are_read_again_in_turn_for_revisions(self):
        s = [serie("a", "AAA", month(1)), serie("b", "BBB", month(1))]
        self.run_feed(s, {"a": points(1), "b": points(1)})
        f = self.dir / "ref" / "fpma_series.json"
        st = json.loads(f.read_text())
        st["data"]["a"]["checked"], st["data"]["b"]["checked"] = "2020-01-02", "2020-01-01"
        f.write_text(json.dumps(st))
        with mock.patch.object(fpma, "RECHECK_PER_RUN", 1):
            out, _ = self.run_feed(s, {"a": points(1, 50), "b": points(1, 50)})
        self.assertEqual(self.asked, ["b"])
        self.assertEqual((out["AAA"]["staple_price_yoy_pct"], out["BBB"]["staple_price_yoy_pct"]), (10.0, 50.0))

    def test_a_kept_reading_expires(self):
        s = [serie("a", "AAA", month(1)), serie("b", "BBB", month(1))]
        self.run_feed(s, {"a": points(1), "b": points(1)})
        f = self.dir / "ref" / "fpma_series.json"
        st = json.loads(f.read_text())
        st["data"]["a"].update(month=month(7)[:7], ends="monthly:old")
        f.write_text(json.dumps(st))
        out, _ = self.run_feed(s, {}, budget_requests=0)
        self.assertEqual(sorted(out), ["BBB"])

    def test_a_hole_last_year_uses_the_newest_month_with_a_pair_and_says_which(self):
        s = [serie("a", "AAA", month(1)), serie("b", "BBB", month(1)), serie("z", "ZZZ", month(9))]
        gap = {13, 14, 15}   # BBB: no price for the same month last year, nor for the two before it
        out, meta = self.run_feed(s, {"a": points(1, holes={13}), "b": points(1, holes=gap)})
        self.assertEqual(out["AAA"]["latest_month"], month(2)[:7])
        self.assertNotIn("BBB", out)
        self.assertIn("none for the same month a year earlier", meta["no_reading"]["BBB"])
        self.assertIn(f"stop at {month(9)[:7]}", meta["no_reading"]["ZZZ"])

    def test_a_broken_deflator_gives_no_real_change(self):
        dps = lambda real: [{"date": month(1), "price_value": 105, "price_value_real": real},
                            {"date": month(13), "price_value": 100, "price_value_real": 100}]
        self.assertIsNone(fpma._series_yoy(dps(157))[2])           # implies consumer prices fell by a third
        self.assertAlmostEqual(fpma._series_yoy(dps(95))[2], -5)

    def test_one_early_series_does_not_date_the_country(self):
        s = [serie("a", "AAA", month(1)), serie("b", "AAA", month(2)), serie("c", "AAA", month(2))]
        out, _ = self.run_feed(s, {"a": points(1), "b": points(2), "c": points(2)})
        self.assertEqual((out["AAA"]["latest_month"], out["AAA"]["n_series"]), (month(2)[:7], 3))


def row(partner, usd, customs="C00", kt=1.0, cmd="1005", mot=0):
    return {"partnerCode": partner, "cmdCode": cmd, "customsCode": customs, "motCode": mot, "partner2Code": 0,
            "primaryValue": usd, "netWgt": kt * 1e6}


class Comtrade(unittest.TestCase):
    def test_customs_procedure_rows_are_not_added_to_their_total(self):
        rows = [row(784, 100), row(784, 60, "C01"), row(784, 40, "C04"), row(784, 100, mot=2100)]
        self.assertEqual([r["primaryValue"] for r in ct._clean_rows(rows)], [100])
        bare = {k: v for k, v in row(784, 100).items() if k != "customsCode"}
        self.assertEqual(ct._clean_rows([bare]), [bare])          # an answer without the field is the total

    def test_main_counts_once_and_stores_the_sources_own_total(self):
        class Session:
            headers = {}

            def get(self, url, params=None, **kw):
                rows = [row(0, 100), row(784, 70), row(784, 70, "C01"), row(842, 30), row(842, 30, "C01")]
                rows = [dict(r, cmdCode=params["cmdCode"]) for r in rows]
                return mock.Mock(status_code=200, json=lambda: {"data": rows})
        wrote = {}
        with mock.patch.object(ct.requests, "Session", Session), mock.patch.object(ct, "env", return_value=None), \
             mock.patch.object(ct.time, "sleep"), mock.patch.object(ct, "PRIORITY_IMPORTERS", {566: "NGA"}), \
             mock.patch.object(ct, "OUTPUT_PATH", Path("/nonexistent/x.json")), \
             mock.patch.object(ct, "write_json", side_effect=lambda f, d, **k: wrote.update(d)), \
             contextlib.redirect_stdout(io.StringIO()):
            ct.main()
        self.assertEqual((wrote["NGA"]["maize"]["total_value_usd"], wrote["NGA"]["maize"]["source_total_usd"]), (100, 100))

    @staticmethod
    def entry(usd_per_t, kt=100.0, year=2025):
        usd = usd_per_t * kt * 1000
        return {"year": year, "total_kt": kt, "total_value_usd": usd, "source_total_usd": usd,
                "top_suppliers": [{"iso3": "ARG", "value_usd": usd, "kt": kt}]}

    def test_flags_follow_one_rule_for_every_importer(self):
        final = {f"P{i:02d}": {"maize": self.entry(250 + i)} for i in range(9)}
        final["HIG"] = {"maize": self.entry(540)}
        final["OLD"] = {"maize": self.entry(540, year=2023)}      # another price year: no peers to compare with
        final["SED"] = {"maize": self.entry(5000, kt=2)}          # a small seed lot is not a bulk price
        final["LOW"] = {"maize": self.entry(260, kt=30)}
        for i, c in final.items():
            c["rice"] = self.entry(1400 if i == "HIG" else 700)   # dear rice is a type of rice, not a doubtful record
        psd = {"LOW": {"corn": {"imports_kt": 2900, "_year_imports_kt": 2026, "imports_kt_prev": 2865, "_year_imports_kt_prev": 2025}},
               "P00": {"corn": {"imports_kt": 9000, "_year_imports_kt": 2026}}}      # other year: not compared
        ct.add_quality_flags(final, psd)
        flags = {i: [f["code"] for f in c["maize"].get("quality_flags", [])] for i, c in final.items()}
        self.assertFalse(any(c["rice"].get("quality_flags") for c in final.values()))
        self.assertEqual({i: f for i, f in flags.items() if f},
                         {"HIG": ["declared_value_high"], "LOW": ["customs_record_incomplete"]})


class Validator(unittest.TestCase):
    PSD = {"imports_kt": 250, "_year_imports_kt": 2026, "imports_kt_prev": 100, "_year_imports_kt_prev": 2025}
    FLAG = [{"code": "declared_value_high", "reason": "customs declared it"}]

    def check(self, entry, psd=None):
        with tempfile.TemporaryDirectory() as d, mock.patch.object(vd, "DATA_DIR", Path(d)), \
             contextlib.redirect_stdout(io.StringIO()) as o:
            (Path(d) / "comtrade_staples.json").write_text(json.dumps({"data": {"AGO": {"maize": entry}}}))
            (Path(d) / "usda_psd.json").write_text(json.dumps({"data": {"AGO": {"corn": psd or self.PSD}}}))
            return vd.validate_comtrade_unit_prices(), o.getvalue()

    def test_partner_sum_above_the_sources_total_blocks_even_inside_the_price_band(self):
        bad, _ = self.check(dict(Comtrade.entry(400), source_total_usd=20e6))
        self.assertEqual(len(bad), 1)
        self.assertIn("over-counted", bad[0])

    def test_a_high_price_passes_only_with_a_flag_and_a_matching_total(self):
        e = Comtrade.entry(600)
        self.assertEqual(len(self.check(e)[0]), 1)                                              # no flag
        bad, printed = self.check(dict(e, quality_flags=self.FLAG))
        self.assertEqual(bad, [])
        self.assertIn("customs declared it", printed)
        self.assertEqual(len(self.check(dict(e, quality_flags=self.FLAG, source_total_usd=None))[0]), 1)
        self.assertEqual(len(self.check(dict(e, quality_flags=self.FLAG, source_total_usd=30e6))[0]), 1)


if __name__ == "__main__":
    unittest.main(verbosity=1)
