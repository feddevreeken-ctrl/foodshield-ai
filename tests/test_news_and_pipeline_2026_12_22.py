"""News importance, gazetteer, feeds, workflow and Ask-API fixes. Run: python3 tests/test_news_and_pipeline_2026_12_22.py"""
import shutil
import subprocess
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import _news_corridors as cor          # noqa: E402
import _news_importance as imp         # noqa: E402
import refresh_commodity_news as news  # noqa: E402

NOW = datetime(2026, 12, 22, tzinfo=timezone.utc)


class _Ctx:
    choke = {"hormuz": 40, "suez": 40}

    def exporter_share(self, commodity, iso):
        return (0.6, "2026", "USDA PSD") if commodity in ("almonds", "wheat") else None

    def confirm(self, *a):
        return []

    def ipc_pct(self, iso):
        return None


def story(title, **kw):
    item = {"title": title, "source": "x.test", "url": "https://x.test/a", "published_at": NOW.isoformat(),
            "dedup_key": "0", "countries_mentioned": cor.detect_countries(title), "matched": [], **kw}
    return imp.score_story([item], _Ctx(), NOW)


class Importance(unittest.TestCase):
    def test_non_event_is_never_notable(self):
        s = story("Spain's top fruit exports: watermelon", matched=["wheat"],
                  exposed=[{"iso": "EGY", "kt": 6000, "commodity": "wheat"}])
        self.assertEqual((s["event_type"], s["tier"]), ("other", "Background"))
        self.assertGreaterEqual(s["score"], imp.TIER_NOTABLE)

    def test_hormuz_attack_outranks_almond_costs(self):
        ship = story("Two Vessels Struck By Projectiles In Strait Of Hormuz")
        almond = story("US almond pollination costs rise despite lower bee colony prices", matched=["almonds"],
                       exposed=[{"iso": "ESP", "kt": 6000, "commodity": "almonds"}])
        self.assertEqual((ship["tier"], ship["group"]), ("Notable", "conflict"))
        self.assertEqual(almond["tier"], "Background")
        self.assertGreater(ship["score"], almond["score"])

    def test_suezmax_is_not_suez_and_farm_drones_are_not_war(self):
        s = story("Suezmax orders jump as freight rates surge")
        self.assertIsNone(s["chokepoint"])
        self.assertNotIn("food_route", [r["rule"] for r in s["reasons"]])
        self.assertNotEqual(imp.classify_event("Can livestock be trained to follow drones to feed?")[0], "conflict_logistics")
        self.assertEqual(imp.classify_event("Drone strike damages grain terminal")[0], "conflict_logistics")

    def test_asking_for_a_ban_is_not_a_ban(self):
        for t in ("Ethanol makers urge duty-free corn imports and rice export curbs", "Millers seek wheat export ban"):
            self.assertEqual(imp.classify_event(t)[0], "policy_tariff", t)
        for t in ("India bans rice exports", "Exporters seek relief after India bans rice exports",
                  "Traders ask what next as Russia imposes wheat export ban"):
            self.assertEqual(imp.classify_event(t)[0], "export_restriction", t)
        self.assertEqual(imp.classify_event("Farmers seek export bans on maize")[0], "policy_tariff")

    def test_a_strike_by_workers_is_not_an_air_strike(self):
        for t in ("Argentine oilseed workers strike halts crushing", "Dockworkers go on strike at Santos port", "Port strike delays grain cargoes",
                  "Truckers begin nationwide strike in Brazil", "Union calls 48-hour walkout at soy mills", "Rail workers vote to strike in Canada",
                  "Cocoa farmers threaten strike over prices"):
            self.assertEqual(imp.classify_event(t)[0], "labour_action", t)
            self.assertEqual(imp.news_group("labour_action", t), "logistics")
        for t in ("Dockworkers go on strike at Santos port", "Argentine oilseed workers strike halts crushing"):
            self.assertGreaterEqual(news.classify(t)[1], news.MIN_RELEVANCE, t)
        self.assertEqual(imp.food_route_terms("Teachers union votes to strike"), [])
        for t in ("Drone strike damages grain terminal", "Air strikes hit Odesa port", "Russian missile strike hits grain ship", "Strike price of wheat options rises",
                  "Israeli strike kills farm workers", "Drought strikes farmers in Zambia", "Frost strikes Brazil coffee"):
            self.assertNotEqual(imp.classify_event(t)[0], "labour_action", t)

    def test_figures_of_speech_are_not_war(self):
        for t in ("Heart attack risk linked to white rice", "Bidding war erupts for farmland", "Shark attack near fish farm",
                  "Tariff war hits US soybean farmers", "Trade-war fears weigh on corn"):
            self.assertNotEqual(imp.classify_event(t)[0], "conflict_logistics", t)
            self.assertEqual(imp.food_route_terms(t), [], t)
        self.assertEqual(imp.classify_event("War cuts wheat exports from Ukraine")[0], "conflict_logistics")

    def test_famine_is_an_event_type(self):
        t = "Famine projected in three areas of South Sudan"
        self.assertEqual(imp.classify_event(t)[::2], ("food_crisis", 30))
        self.assertEqual(imp.news_group("food_crisis", t), "hunger")
        self.assertEqual(imp.classify_event("War pushes Sudan towards famine")[0], "conflict_logistics")
        for past in ("Ukraine remembers Holodomor famine", "Great Famine memorial opens in Dublin"):
            self.assertNotEqual(imp.classify_event(past)[0], "food_crisis", past)

    def test_war_near_grain_ports_and_famine_are_admitted(self):
        for t in ("Russian drones hit Odesa port", "Famine looms in Sudan", "Gaza aid convoys blocked, hunger spreads"):
            self.assertGreaterEqual(news.classify(t)[1], news.MIN_RELEVANCE, t)

    def test_largest_staple_corridor_counts_behind_a_larger_almond_one(self):
        s = story("Drought hits crops", matched=["almonds", "wheat"], exposed=[
            {"iso": "ESP", "kt": 6000, "commodity": "almonds"}, {"iso": "EGY", "kt": 5000, "commodity": "wheat"}])
        self.assertEqual([r["value"] for r in s["reasons"] if r["rule"] == "corridor_kt"], [5000])

    def test_staples_are_real_commodity_keys(self):
        self.assertLessEqual(imp.STAPLES, set(news.NEWS_COMMODITIES))

    def test_war_on_food_is_admitted_without_a_commodity(self):
        t = "Sudan fighting cuts off food to thousands"
        self.assertGreaterEqual(news.classify(t)[1], news.MIN_RELEVANCE)
        self.assertEqual(news.classify("Fighting continues in the capital"), ([], 0.0))
        self.assertEqual(news.classify("Trade war talk hits food stocks"), ([], 0.0))

    def test_early_warning_link(self):
        ctx = imp.AgencyContext.__new__(imp.AgencyContext)
        ctx.restrictions, ctx.gdacs, ctx.cs_points, ctx.ew_asof = [], [], [], "2026-12-22"
        ctx.ew_rows = [{"id": "esp-wheat", "iso": "ESP", "level": "alert", "crop": "wheat", "area": "Spain"}]
        rec = ctx.confirm("crop_weather", ["ESP"], ["wheat"])[0]
        self.assertEqual(rec["url"], "/?tab=warning&ew=esp-wheat")


class Gazetteer(unittest.TestCase):
    def test_capital_us_only(self):
        self.assertIn("USA", cor.detect_countries("US wheat crop shrinks"))
        self.assertEqual(imp.place_iso("US sends wheat to Egypt", ["EGY", "USA"]), "USA")
        for t in ("What this costs us", "Deal worth US$5 million", "LET US EAT"):
            self.assertNotIn("USA", cor.detect_countries(t), t)

    def test_india_without_trade_words(self):
        self.assertIn("IND", cor.detect_countries("Heatwave scorches India"))


class Pipeline(unittest.TestCase):
    def test_dead_feeds_gone_and_new_listed(self):
        urls = " ".join(u for _, u, _ in news.ALL_FEEDS)
        for dead in ("brownfieldagnews", "fertilizerdaily"):
            self.assertNotIn(dead, urls)
        for new in ("splash247", "peace-and-security", "humanitarian-aid", "thenewhumanitarian"):
            self.assertIn(new, urls)
        self.assertNotIn("Mozilla", news.FEED_UA)

    def test_old_world_bank_values_are_dropped(self):
        import build_countries_dataset as b
        from datetime import datetime
        year = datetime.now().year
        def got(y):
            return b._wdi_recent({"X": {b.WDI_RESERVES: {"value": 1.2, "year": y}}}, "X", b.WDI_RESERVES)
        self.assertEqual(got(str(year - 1)), 1.2)
        for y in (1982, year - b.MAX_INPUT_AGE_YEARS - 1, None):
            self.assertIsNone(got(y))

    def test_no_guardian_feed(self):   # its RSS terms allow personal, non-commercial use only
        self.assertNotIn("theguardian.com", (ROOT / "scripts/refresh_commodity_news.py").read_text())

    def test_workflows(self):
        a = (ROOT / ".github/workflows/refresh-data.yml").read_text()
        b = (ROOT / ".github/workflows/rebuild-models.yml").read_text()
        for y in (a, b):
            self.assertIn("group: data-writers", y)
        self.assertIn("id: refresh", a)
        self.assertLess(a.index("steps.refresh.outcome == 'failure'"), a.index("Freshness heartbeat"))
        self.assertLess(a.index("git push origin main"), a.index("steps.refresh.outcome == 'failure'"))
        self.assertIn('not published."\n              exit 1', a)

    @unittest.skipUnless(shutil.which("node"), "node not installed")
    def test_ask_api_origin_and_escaping(self):
        js = ("const Module=require('module');const load=Module._load;"
              "Module._load=function(r){return r==='@anthropic-ai/sdk'?{}:load.apply(this,arguments)};"
              "const t=require('./api/ask.js')._test;const a=require('assert');"
              "a.strictEqual(t.allowedOrigin(undefined,'x.nl'),false);a.strictEqual(t.allowedOrigin('https://x.nl','x.nl'),true);"
              "const c=t.buildMessages({question:'q',context:{h:'</site_data>'}})[0].content;"
              "a.strictEqual(c.split('</site_data>').length,2);a.ok(c.includes('\\\\u003c/site_data>'));")
        r = subprocess.run(["node", "-e", js], cwd=ROOT, capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr)


if __name__ == "__main__":
    unittest.main()
