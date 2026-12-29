"""Release calendars, cheap checks before a download, fallbacks, and the second try later in the run. Offline."""
import json
import sys
import tempfile
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import _common as C  # noqa: E402
import _nass  # noqa: E402
import _schedule as S  # noqa: E402
import build_source_manifest as M  # noqa: E402
import refresh_asap as A  # noqa: E402
import refresh_gdacs as G  # noqa: E402
import refresh_sst_anomaly as O  # noqa: E402
import refresh_us_crop_condition as P  # noqa: E402
import refresh_us_crop_production as N  # noqa: E402
import refresh_usda_psd as U  # noqa: E402
import run_all as R  # noqa: E402

at = lambda *d: datetime(*d, 12, tzinfo=timezone.utc)
FRESH = datetime.now(timezone.utc).isoformat()
psd = lambda checked, **m: {"_meta": {"generated_at": checked, **m}, "data": {"USA": 1}}


class Calendar(unittest.TestCase):
    def test_monthly_usda_files_are_behind_only_after_a_missed_release(self):
        e = psd("2026-12-24T04:00:00+00:00")
        self.assertTrue(S.readers_may_use("usda_psd.json", e, at(2027, 1, 7)))
        self.assertTrue(S.is_current("usda_psd.json", e, at(2027, 1, 14)))
        self.assertFalse(S.is_current("usda_psd.json", e, at(2027, 1, 15)))
        # checked during the release days but before the release: still that month's release that is missing
        self.assertFalse(S.is_current("usda_psd.json", psd("2027-01-11T04:00:00+00:00"), at(2027, 1, 15)))
        got = psd("2027-01-12T18:00:00+00:00", last_modified={"x": "Tue, 12 Jan 2027 17:00:00 GMT"})
        self.assertTrue(S.is_current("usda_psd.json", got, at(2027, 2, 1)))

    def test_coffee_and_sugar_have_their_own_days(self):
        e = psd("2027-06-13T04:00:00+00:00")
        self.assertTrue(S.is_current("usda_psd.json", e, at(2027, 7, 1)))
        self.assertFalse(S.is_current("usda_psd_more.json", e, at(2027, 7, 1)))

    def test_nass(self):
        e = {"_meta": {"generated_at": "2026-12-24", "newest_listed": "2026-12-10"}, "data": {"areas": 1}}
        self.assertTrue(S.is_current("us_crop_production.json", e, at(2027, 1, 13)))
        self.assertFalse(S.is_current("us_crop_production.json", e, at(2027, 1, 16)))
        week = lambda d: {"_meta": {}, "data": {"released": d, "season_paused": d == "2026-11-30"}}
        self.assertTrue(S.is_current("us_crop_condition.json", week("2026-11-30"), at(2027, 3, 30)))   # winter pause
        self.assertFalse(S.is_current("us_crop_condition.json", week("2026-11-30"), at(2027, 4, 12)))
        self.assertTrue(S.is_current("us_crop_condition.json", week("2027-07-06"), at(2027, 7, 14)))
        self.assertFalse(S.is_current("us_crop_condition.json", week("2027-07-06"), at(2027, 7, 17)))

    def test_a_late_november_report_is_not_the_last_one_until_the_listing_says_so(self):
        env = lambda paused: {"_meta": {}, "data": {"released": "2027-11-22", "season_paused": paused}}
        self.assertFalse(S.is_current("us_crop_condition.json", env(False), at(2027, 12, 2)))
        self.assertTrue(S.is_current("us_crop_condition.json", env(False), at(2027, 11, 30)))
        self.assertTrue(S.is_current("us_crop_condition.json", env(True), at(2028, 2, 1)))
        self.assertFalse(P.season_paused(date(2027, 11, 22), date(2027, 12, 1)), "nine days on is not enough")

    def test_small_grains_summary_is_a_release_of_the_production_file_only(self):
        e = {"_meta": {"generated_at": "2027-09-20", "newest_listed": "2027-09-10"}, "data": {"areas": 1}}
        self.assertEqual(S.schedule("us_crop_production.json", e)["next_to"], "2027-09-30")
        self.assertFalse(S.is_current("us_crop_production.json", e, at(2027, 10, 3)))
        self.assertTrue(S.is_current("usda_psd.json", psd("2027-09-20T04:00:00+00:00"), at(2027, 10, 3)))
        e["_meta"].update(generated_at="2027-09-30", newest_listed="2027-09-30")
        self.assertEqual(S.schedule("us_crop_production.json", e)["next_from"], "2027-10-08")

    def test_an_early_upload_does_not_stand_in_for_the_release(self):
        early = psd("2027-12-09T04:00:00+00:00", last_modified={"psd_grains_pulses_csv.zip": "Wed, 08 Dec 2027 17:00:00 GMT"})
        self.assertFalse(S.is_current("usda_psd.json", early, at(2027, 12, 13)))
        out = psd("2027-12-10T20:00:00+00:00", last_modified={"psd_grains_pulses_csv.zip": "Fri, 10 Dec 2027 17:00:00 GMT"})
        self.assertTrue(S.is_current("usda_psd.json", out, at(2027, 12, 28)))
        # a year without a published list: a date inside the window counts once the window is over
        for checked, ok in (("2028-02-09", False), ("2028-02-13", True)):
            e = psd(checked + "T04:00:00+00:00", last_modified={"x": "Tue, 08 Feb 2028 17:00:00 GMT"})
            self.assertEqual(S.is_current("usda_psd.json", e, at(2028, 2, 20)), ok, checked)

    def test_inside_a_release_window_a_new_one_may_be_out(self):
        e = psd("2027-01-11T04:00:00+00:00")
        self.assertEqual([S.may_be_out("usda_psd.json", e, at(2027, 1, d)) for d in (11, 12)], [False, True])
        self.assertTrue(S.readers_may_use("usda_psd.json", e, at(2027, 1, 13)))

    def test_asap_sst_gdacs(self):
        a = lambda d: {"_meta": {}, "data": {"SDN": {"assessment_date": d}}}
        self.assertTrue(S.is_current("asap.json", a("2026-11-11"), at(2027, 1, 14)))
        self.assertFalse(S.is_current("asap.json", a("2026-11-11"), at(2027, 1, 15)))
        self.assertEqual(S.schedule("asap.json", a("2026-10-11"))["next_from"], "2026-12-01")
        sst = {"_meta": {}, "data": {"time_end": "2026-12-22"}}
        self.assertTrue(S.is_current("sst_anomaly.json", sst, at(2026, 12, 26)))
        self.assertFalse(S.is_current("sst_anomaly.json", sst, at(2026, 12, 27)))
        self.assertFalse(S.readers_may_use("sst_anomaly.json", sst, at(2026, 12, 23)), "a newer day may exist")
        self.assertTrue(S.is_current("gdacs.json", psd("2026-12-24T04:00:00+00:00"), at(2026, 12, 24)))
        self.assertFalse(S.is_current("gdacs.json", psd("2026-12-24T04:00:00+00:00"), at(2026, 12, 25)))

    def test_any_doubt_is_not_current(self):
        for env in (None, {}, {"_meta": {}, "data": {}}, {"_meta": {}, "data": {"x": 1}}, {"_meta": {"generated_at": "soon"}, "data": {"x": 1}}):
            for f in S.FEEDS:
                self.assertFalse(S.is_current(f, env), (f, env))
        self.assertFalse(S.is_current("other.json", psd(FRESH)))


class Files(unittest.TestCase):
    """Each test runs against its own data folder; nothing reaches the network."""
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        for s in (C._HOSTS_DOWN, C._NEWER_SEEN, C.MISSED_ANSWERS):
            s.clear()
            self.addCleanup(s.clear)
        for m in (C, _nass, G):
            mock.patch.object(m, "DATA_DIR", self.dir).start()
        mock.patch.object(C.time, "sleep").start()
        self.get = mock.patch.object(C.requests, "get", side_effect=AssertionError("network")).start()
        self.head = mock.patch.object(C.requests, "head", side_effect=AssertionError("network")).start()
        self.addCleanup(mock.patch.stopall)

    def put(self, name, data, **meta):
        (self.dir / name).write_text(json.dumps({"_meta": {"generated_at": FRESH, **meta}, "data": data}))

    def read(self, name):
        return json.loads((self.dir / name).read_text())

    def headers(self, **h):
        return mock.Mock(status_code=200, headers=h)


class CheapChecks(Files):
    def stamps(self):
        return {u.rsplit("/", 1)[-1]: "Thu, 10 Dec 2026 16:44:04 GMT" for _, u in U.URLS}

    def test_unchanged_psd_is_confirmed_without_a_download(self):
        self.put("usda_psd.json", {"USA": {"wheat": 1}}, last_modified=self.stamps(), parser=U.PARSER,
                 check_missed={"since": "x", "reason": "y"})
        self.head.side_effect = lambda *a, **k: self.headers(**{"Last-Modified": "Thu, 10 Dec 2026 16:44:04 GMT"})
        U.main()
        e = self.read("usda_psd.json")
        self.assertEqual((self.get.call_count, e["data"]), (0, {"USA": {"wheat": 1}}))
        self.assertNotIn("check_missed", e["_meta"])
        self.assertGreater(e["_meta"]["generated_at"], FRESH)

    def test_a_new_or_undated_psd_file_is_downloaded(self):
        for h in ({"Last-Modified": "Tue, 12 Jan 2027 17:00:00 GMT"}, {}):
            self.put("usda_psd.json", {"USA": 1}, last_modified=self.stamps(), parser=U.PARSER)
            self.head.side_effect = lambda *a, **k: self.headers(**h)
            self.get.reset_mock()
            self.get.side_effect = [mock.Mock(status_code=200, content=b"", headers={})]
            with self.assertRaises(RuntimeError):      # an empty body: tried, refused, and the file stays
                U.main()
            self.assertEqual((self.get.call_count, self.read("usda_psd.json")["data"]), (1, {"USA": 1}))

    def test_dead_psd_host_costs_one_question_and_marks_the_miss(self):
        self.put("usda_psd.json", {"USA": 1})
        self.head.side_effect = C.requests.ConnectTimeout("no route")
        self.assertFalse(C.safe_run("USDA PSD", U.main, "usda_psd.json"))
        e = self.read("usda_psd.json")
        self.assertEqual((self.head.call_count, self.get.call_count, e["data"]), (1, 0, {"USA": 1}))
        self.assertIn("ConnectTimeout", e["_meta"]["check_missed"]["reason"])
        self.assertNotIn("kept_last_good", e["_meta"])
        self.assertIsNone(C.DATA_DIR and C.load_input("usda_psd.json")[2], "readers go on using the newest release")

    def test_a_copy_behind_its_schedule_is_kept_last_good(self):
        self.put("usda_psd.json", {"USA": 1}, generated_at="2026-08-01T00:00:00+00:00", check_missed={"since": "2026-08-02", "reason": "old"})
        C._stamp_kept("usda_psd.json", "down")
        m = self.read("usda_psd.json")["_meta"]
        self.assertEqual((m["kept_last_good"], "check_missed" in m), ({"since": "2026-08-02", "reason": "down", "kind": "fault"}, False))

    def test_crop_progress_asks_one_page_when_nothing_is_new(self):
        url = lambda n: f"{_nass.SITE}/files/prog{n}26.zip"
        areas = {"US": {"crops": {"winter_wheat": {"condition": {}}}}}
        self.put(P.OUT, {"season": 2026, "released": date.today().isoformat(), "week_ending": "2026-11-29", "areas": areas},
                 status="ok", parser=P.PARSER, release_urls=[url(47), url(48)])
        page = lambda *n: mock.Mock(status_code=200, text="".join(f'<a href="{url(i)}">' for i in n))
        self.get.side_effect = [page(47, 48)]
        self.assertEqual((P.main(), self.get.call_count), (0, 1))
        self.assertEqual(self.read(P.OUT)["_meta"]["release_urls"], [url(47), url(48)])
        stored = {(2026, 47): url(47), (2026, 49): url(49)}
        self.assertIsNone(_nass.nothing_new(P.OUT, stored, P.PARSER), "issue 49 is new")
        self.assertIsNone(_nass.nothing_new(P.OUT, {}, P.PARSER), "an empty page confirms nothing")

    def test_nothing_stored_is_never_confirmed(self):
        self.put("usda_psd.json", {}, last_modified=self.stamps(), parser=U.PARSER)
        self.assertIsNone(C.stored("usda_psd.json"))
        with self.assertRaises(RuntimeError):
            C.confirm_unchanged("usda_psd.json", {"_meta": {}, "data": {}})


class OnlyAMissedAnswerIsExcused(Files):
    def fail(self, error, name="usda_psd.json"):
        def step():
            raise error
        self.assertFalse(C.safe_run("x", step, name))
        m = self.read(name)["_meta"]
        return "check_missed" in m, (m.get("check_missed") or m.get("kept_last_good"))["kind"], name in C.MISSED_ANSWERS

    def test_kinds(self):
        for error, want in ((C.NoAnswer("silent"), (True, "no_answer", True)), (C._StepTimeout("cap"), (True, "no_answer", True)),
                            (ValueError("unknown layout"), (False, "fault", False)), (RuntimeError("no rows, timed out"), (False, "fault", False))):
            self.put("usda_psd.json", {"USA": 1})
            self.assertEqual(self.fail(error), want, error)

    def test_http_answers(self):
        def answer(code):
            r = C.requests.Response()
            r.status_code = code
            return r
        for code, silent in ((403, True), (429, True), (500, True), (503, True), (404, False), (410, False)):
            self.get.side_effect = lambda *a, **k: answer(code)
            with self.assertRaises(RuntimeError) as got:
                C.http_get("https://x.example/f")
            self.assertEqual(isinstance(got.exception, C.NoAnswer), silent, code)
        self.get.side_effect = C.requests.ReadTimeout("slow")
        with self.assertRaises(C.NoAnswer):
            C.http_get("https://x.example/f")

    def test_a_fault_stays_a_fault_when_the_host_goes_silent_after_it(self):
        self.put("usda_psd.json", {"USA": 1})
        self.fail(ValueError("unknown layout"))
        self.assertEqual(self.fail(C.NoAnswer("silent")), (False, "fault", False))
        self.assertIn("unknown layout", self.read("usda_psd.json")["_meta"]["kept_last_good"]["reason"])

    def test_every_cause_must_be_a_missed_answer(self):
        for causes, kind in (((C.NoAnswer("a"),), "check_missed"), ((C.NoAnswer("a"), ValueError("b")), "kept_last_good"), ((), "kept_last_good")):
            self.put("asap.json", {"SDN": {"assessment_date": date.today().isoformat()}})
            with self.assertRaises(RuntimeError):
                C.keep_last_good("asap.json", "why", *causes)
            self.assertIn(kind, self.read("asap.json")["_meta"])

    def test_a_newer_file_that_was_seen_is_never_excused(self):
        old, new = "Thu, 10 Dec 2026 16:44:04 GMT", "Tue, 12 Jan 2027 17:00:00 GMT"
        self.put("usda_psd.json", {"USA": 1}, parser=U.PARSER, last_modified={u.rsplit("/", 1)[-1]: old for _, u in U.URLS})
        self.head.side_effect = [self.headers(**{"Last-Modified": new}), C.requests.ConnectTimeout("no route")]
        self.assertFalse(C.safe_run("USDA PSD", U.main, "usda_psd.json"))
        m = self.read("usda_psd.json")["_meta"]["kept_last_good"]
        self.assertEqual((m["kind"], m["reason"][:23]), ("fault", "a newer file was seen b"[:23]))
        self.put(P.OUT, {"season": 2026}, release_urls=["a"])
        _nass.note_new(P.OUT, ["a"])
        self.assertNotIn(P.OUT, C._NEWER_SEEN)
        _nass.note_new(P.OUT, ["a", "b"])
        self.assertIn(P.OUT, C._NEWER_SEEN)

    def test_run_all_leaves_a_fault_red(self):
        for error, code in ((C.NoAnswer("silent"), 0), (ValueError("unknown layout"), 1)):
            self.put("usda_psd.json", {"USA": 1})
            def step():
                raise error
            with mock.patch.object(R, "STEPS", [("USDA PSD", step, "usda_psd.json")]), mock.patch.object(R, "FAIL_THRESHOLD", 0), \
                    mock.patch.object(R, "DATA_DIR", self.dir), mock.patch.dict(sys.modules, {"check_consistency": mock.Mock(check_all=lambda: [])}):
                with self.assertRaises(SystemExit) as end:
                    R.main()
            self.assertEqual(end.exception.code, code, error)


class Fallbacks(Files):
    COLS = "asap0_name;date;hs_code;g1_w_crop;g1_w_range;g1_w_any;comment;ISO3"

    def hdx(self, day, modified="2026-12-07"):
        csv = self.COLS.replace(";", ",") + "\n" + f"Sudan,{day},2,3,0,3,{'x' * 100_000},SDN\n"
        pkg = {"result": {"resources": [{"format": "CSV", "url": "https://hdx.example/a.csv", "last_modified": modified}]}}
        return [mock.Mock(status_code=200, json=lambda: pkg), mock.Mock(status_code=200, content=csv.encode())]

    def test_dead_jrc_host_goes_straight_to_its_mirror(self):
        self.head.side_effect = C.requests.ConnectTimeout("no route")
        self.get.side_effect = self.hdx("2026-11-11")
        A.main()
        e = self.read("asap.json")
        self.assertEqual((e["data"]["SDN"]["hotspot_code"], e["_meta"]["upstream"]), (2, {"via": "HDX", "last_modified": "2026-12-07"}))
        self.get.side_effect = self.hdx("2026-11-11")[:1]        # next run: the same mirror file, no download
        with self.assertRaises(C.NoAnswer):                      # and it is not JRC's word that nothing is newer
            A.main()
        again = self.read("asap.json")
        self.assertEqual((again["data"], again["_meta"]["generated_at"]), (e["data"], e["_meta"]["generated_at"]))
        self.assertIn("check_missed", again["_meta"])
        with mock.patch.object(A, "PARSER", 2):                  # a change of ours is applied to the same file
            self.get.side_effect = self.hdx("2026-11-11")
            A.main()
        self.assertEqual(self.read("asap.json")["_meta"]["parser"], 2)

    def test_a_newer_jrc_file_is_not_forgotten_when_the_mirror_still_has_the_old_one(self):
        self.put("asap.json", {"SDN": {"assessment_date": "2026-11-11"}}, parser=A.PARSER,
                 upstream={"via": "JRC", "last_modified": "Sat, 05 Dec 2026 08:00:00 GMT"})
        self.head.side_effect = lambda *a, **k: self.headers(**{"Last-Modified": "Tue, 05 Jan 2027 08:00:00 GMT"})
        with mock.patch.object(A, "_download_csv_text", side_effect=C.NoAnswer("silent")):
            self.get.side_effect = self.hdx("2026-11-11", "2099-01-01")
            with self.assertRaises(RuntimeError):
                A.main()
        self.assertEqual(self.read("asap.json")["_meta"]["kept_last_good"]["kind"], "fault")

    def test_a_mirror_copy_is_never_confirmed_by_a_jrc_date_from_before_it(self):
        self.put("asap.json", {"SDN": {"assessment_date": "2026-11-11"}}, parser=A.PARSER, generated_at="2026-12-06T04:00:00+00:00",
                 upstream={"via": "HDX", "last_modified": "2026-12-06"})
        jrc = {"via": "JRC", "last_modified": "Sat, 05 Dec 2026 08:00:00 GMT"}
        self.assertEqual(A._compare(jrc), (None, True))

    def test_sst_does_not_call_the_copy_newest_after_seeing_a_newer_day(self):
        day = datetime.now(timezone.utc).replace(hour=12, minute=0, second=0, microsecond=0) - timedelta(days=20)
        nrt, final = O.DATASETS[0][0], O.DATASETS[1][0]
        self.put("sst_anomaly.json", {"dataset": final, "time_end": day.date().isoformat(), "days_averaged": O.DAYS, "anom": [1]})
        with mock.patch.object(O, "_last_time", side_effect=lambda ds, *_: day + timedelta(days=18 if ds == nrt else 0)), \
                mock.patch.object(O, "_fetch", side_effect=C.NoAnswer("silent")):
            before = self.read("sst_anomaly.json")
            with self.assertRaises(RuntimeError) as end:
                O.main()
        self.assertNotIsInstance(end.exception, C.NoAnswer)
        self.assertEqual(self.read("sst_anomaly.json"), before)      # not re-dated as confirmed
        self.assertIn("sst_anomaly.json", C._NEWER_SEEN)

    def test_a_new_annual_summary_is_remembered_when_the_next_page_is_silent(self):
        self.put("us_crop_production.json", {"released": "2026-12-10"}, release_urls=["old.zip"], parser=N.PARSER)
        pages = [mock.Mock(text="annual"), C.NoAnswer("silent")]
        with mock.patch.object(_nass, "get", side_effect=pages), mock.patch.object(_nass, "zip_links", return_value={(2027, 1): "new.zip"}):
            with self.assertRaises(RuntimeError):
                N.main()
        self.assertEqual(self.read("us_crop_production.json")["_meta"]["kept_last_good"]["kind"], "fault")

    def test_jrc_outage_page_is_no_answer(self):
        self.get.side_effect = [mock.Mock(status_code=200, content=b"<html>", url="https://x.example/temporary-unavailability-services_en")]
        with self.assertRaises(C.NoAnswer):
            A._download_csv_text()

    def test_every_ncei_listing_request_has_the_deadline(self):
        seen = []
        with mock.patch.object(O, "_ncei_index", side_effect=lambda ym, deadline=None: seen.append(deadline) or {}):
            with self.assertRaises(RuntimeError):
                O._ncei_fetch(O.DATASETS[0][0], at(2026, 12, 1), at(2026, 12, 3), 99.0)
        self.assertEqual(set(seen), {99.0})

    def test_an_older_mirror_never_replaces_a_newer_copy(self):
        self.put("asap.json", {"SDN": {"assessment_date": "2026-12-11"}})
        self.head.side_effect = C.requests.ConnectTimeout("no route")
        self.get.side_effect = self.hdx("2026-11-11")
        with self.assertRaises(RuntimeError):
            A.main()
        self.assertEqual(self.read("asap.json")["data"], {"SDN": {"assessment_date": "2026-12-11"}})

    def test_sst_uses_ncei_and_skips_a_week_it_already_has(self):
        day = datetime.now(timezone.utc).replace(hour=12, minute=0, second=0, microsecond=0) - timedelta(days=2)
        ds = O.DATASETS[0][0]
        rows = [{"time": (day - timedelta(days=i)).isoformat(), "latitude": la, "longitude": lo, "anom": 1.0}
                for i in range(7) for la in range(-40, 40, 4) for lo in range(-40, 40, 4)]
        with mock.patch.object(O, "_ERDDAP_DOWN", True), mock.patch.object(O, "_ncei_last", return_value=day), \
                mock.patch.object(O, "_ncei_fetch", return_value=rows) as fetch, mock.patch.dict(O.SERVED, clear=True):
            self.assertEqual((O.main(), O.main(), fetch.call_count), (0, 0, 1))
        e = self.read("sst_anomaly.json")
        self.assertEqual((e["data"]["dataset"], e["data"]["time_end"]), (ds, day.date().isoformat()))
        self.assertIn("NCEI THREDDS", e["_meta"]["source"])

    def test_a_day_already_read_is_not_asked_for_again(self):
        line = "-" * 45
        txt = f"{line}\nanom.anom[1][1][1][1]\n[0][0][0], 12\nlat[1]\n0.125\nlon[1]\n0.125\n"
        self.get.side_effect = [mock.Mock(status_code=200, text=txt)]
        with mock.patch.dict(O._NCEI_TEXT, clear=True):
            a, b = (O._ncei_day("f.nc", date(2026, 12, 20)) for _ in range(2))
            self.assertEqual((a, self.get.call_count), (b, 1))
            self.get.side_effect = [mock.Mock(status_code=200, text="an error page")]
            with self.assertRaises(RuntimeError):
                O._ncei_day("g.nc", date(2026, 12, 21))
            self.assertNotIn("g.nc", O._NCEI_TEXT)

    def test_empty_gdacs_answer_never_reaches_the_file(self):
        self.put("gdacs.json", {"DR1": {"event_type": "DR"}})
        self.get.side_effect = lambda *a, **k: mock.Mock(status_code=204, text="")
        with self.assertRaises(RuntimeError):
            G.main()
        self.assertEqual(self.read("gdacs.json")["data"], {"DR1": {"event_type": "DR"}})


class Manifest(unittest.TestCase):
    SPEC = {"key": "usda_psd", "file": "usda_psd.json", "label": "PSD", "mode": "trade", "cadence": "monthly"}

    def infer(self, **meta):
        return M.infer_status(self.SPEC, {"_meta": meta, "data": {"USA": 1}}, 1, None)

    def test_a_missed_check_is_healthy_until_a_release_is_missed(self):
        miss = {"since": "2026-12-24", "reason": "down", "kind": "no_answer"}
        for mark in ("check_missed", "kept_last_good"):
            self.assertEqual(self.infer(generated_at=FRESH, **{mark: miss}), ("ok", "healthy"))
            for kind in ({"kind": "fault"}, {"kind": None}):
                self.assertEqual(self.infer(generated_at=FRESH, **{mark: {**miss, **kind}})[0], "degraded")
            self.assertEqual(self.infer(generated_at="2026-08-01T00:00:00+00:00", **{mark: {"since": "2026-08-02", "reason": "down"}}),
                             ("degraded", "last refresh failed since 2026-08-02: down"))
        self.assertEqual(self.infer(generated_at=FRESH, status="partial", check_missed={"reason": "down", "kind": "no_answer"})[0], "degraded",
                         "a copy that was incomplete stays reported")


class SecondTry(unittest.TestCase):
    def run_it(self, failed, works, left=5000):
        ran = []
        got = R.retry_missed(failed, lambda label, t: ran.append(label) or label in works, lambda: left)
        return got, ran

    def test_a_recovered_feed_reruns_its_readers_in_order(self):
        got, ran = self.run_it(["GDACS hazard events", "IPC"], {"GDACS hazard events", "Standing crises", "El Niño auto marks", "El Niño event threads"})
        self.assertEqual(ran, ["GDACS hazard events", "Standing crises", "El Niño auto marks", "El Niño event threads"])
        self.assertEqual(got, ["GDACS hazard events"])

    def test_us_crop_production_checks_itself_against_both_psd_files(self):
        for label in ("USDA PSD", "USDA PSD more crops"):
            ran = self.run_it([label], {label, "US crop production", "Trade atlas live numbers"})[1]
            self.assertEqual(ran[:2], [label, "US crop production"])
        ran = self.run_it(["USDA PSD", "US crop production"], {"USDA PSD", "US crop production", "Trade atlas live numbers"})[1]
        self.assertEqual(ran.count("US crop production"), 1)

    def test_still_dead_runs_nothing_else_and_no_time_means_no_try(self):
        self.assertEqual(self.run_it(["USDA PSD"], set()), ([], ["USDA PSD"]))
        self.assertEqual(self.run_it(["USDA PSD"], {"USDA PSD"}, left=R.RETRY_LEAVES_SECONDS), ([], []))

    def test_a_reader_that_breaks_on_the_second_try_counts_as_failed(self):
        failed = ["USDA PSD"]
        self.assertEqual(self.run_it(failed, {"USDA PSD"})[0], ["USDA PSD"])
        self.assertIn("Trade atlas live numbers", failed)

    def test_portwatch_is_asked_again_after_the_quota_minute(self):
        import refresh_portwatch as P
        calls = []

        class Refused:
            status_code, text, headers = 429, "Retry after 60 sec.", {}
        with mock.patch.object(P.requests, "get", lambda *a, **k: calls.append(1) or Refused()), \
                mock.patch.object(P.time, "sleep", lambda s: None), mock.patch.object(P, "_THROTTLED", None):
            for _ in range(2):   # the second call comes at once: skipped without asking
                self.assertRaises(P.Throttled, P._arcgis, "u", {})
            self.assertEqual(len(calls), P.RETRIES)
            with mock.patch.object(P, "_THROTTLED_AT", P._THROTTLED_AT - P.THROTTLE_HOLD_S):
                self.assertRaises(P.Throttled, P._arcgis, "u", {})
            self.assertEqual(len(calls), 2 * P.RETRIES)
            # too little of the step left for another wait: go to the Hub CSV now, before the alarm ends the step
            with mock.patch.object(P, "_THROTTLED", None), mock.patch.dict("os.environ", {"FOODSHIELD_STEP_DEADLINE": str(P.time.time() + 140)}):
                self.assertRaises(P.Throttled, P._arcgis, "u", {})
            self.assertEqual(len(calls), 2 * P.RETRIES + 1)
        got, ran = self.run_it(["IMF PortWatch straits", "Chokepoints (PortWatch join)"],
                               {"IMF PortWatch straits", "Chokepoints (PortWatch join)"})
        self.assertEqual(got, ["IMF PortWatch straits", "Chokepoints (PortWatch join)"])

    def test_import_ports_skip_the_download_only_when_nothing_is_newer(self):
        import refresh_import_ports as I
        prev = {"ports": [{"portid": p[0], "serves": p[4], "window_days": I.WINDOW, "lat": 0, "latest_date": "2026-12-18"} for p in I.PORTS], "unavailable": []}

        def ask(day):
            return mock.patch.object(I, "http_get", lambda *a, **k: mock.Mock(
                json=lambda: {"features": [{"attributes": {"maxd": day}}]} if day else {"error": {"code": 429}}))
        for day, want in (("2026-12-18", True), ("2026-12-25", False), (None, False)):
            with ask(day):
                self.assertIs(I.unchanged(prev), want)
        with ask("2026-12-18"):
            self.assertIs(I.unchanged(None), False)
            self.assertIs(I.unchanged({**prev, "ports": prev["ports"][1:]}), False)

    def test_panama_advisories_are_read_from_the_table_and_the_old_cards(self):
        import refresh_shipping_gauges as g
        table = ('<tr><th>No</th></tr><tr data-row_id="1"> <td>A-44-2026</td><td>2026</td><td>Draft &#8211; Locks</td><td>Booking</td>'
                 '<td><a class="nt_btn " href="https://x/a44.pdf">View PDF</a></td></tr>'
                 '<tr><td>A-43-2026</td><td>2026</td><td>Second Round</td><td>Booking</td><td>no file</td></tr>')
        self.assertEqual(g._advisory_rows(table), [("https://x/a44.pdf", "A-44-2026", "Draft &#8211; Locks")])
        cards = '<a href="https://x/a1.pdf" target="_blank"><h3>A-1-2026</h3><div class="d_des">Title</div></a>'
        self.assertEqual(g._advisory_rows(cards), [("https://x/a1.pdf", "A-1-2026", "Title")])
        with mock.patch.object(g, "get", lambda *a, **k: mock.Mock(text=table)), mock.patch.object(g, "extract_advisory", lambda *a: {}):
            self.assertEqual(g.acp_advisories(date(2026, 12, 29))["latest"]["title"], "Draft - Locks")

    def test_labels_exist_and_run_before_the_second_try(self):
        order = [s[0] for s in R.STEPS]
        for label in [*R.RETRY, *(r for v in R.RETRY.values() for r in v)]:
            self.assertLess(order.index(label), order.index(R.RETRY_BEFORE), label)


if __name__ == "__main__":
    unittest.main()
