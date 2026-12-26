"""Rules of scripts/build_crop_signals.py: stage gating, and no level on modelled or published data alone."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import build_crop_signals as B  # noqa: E402

ND = {"basis": "no_data"}


def sig(vhi=None, rain=None, enso=None, forecast=None, price=None):
    return {"vhi": vhi or ND, "rain": rain or ND, "soil": ND, "heat": ND, "forecast": forecast, "enso": enso, "price": price}


VHI_SEVERE = {"basis": "observed", "value": 20, "pct": 5, "weeks_stressed": 4, "label": "severe drought", "as_of": "2026-12-09"}
RAIN_DRY = {"basis": "observed", "spi_30d": -1.7, "pct_of_normal": 35, "window": "since Oct 2026", "label": "severely dry", "as_of": "2026-12-10"}
RAIN_OK = {"basis": "observed", "spi_30d": 0.1, "pct_of_normal": 98, "window": "since Oct 2026", "as_of": "2026-12-10"}
ENSO_LOSS = {"basis": "modelled", "change_pct": -40.0, "tier": "moderate"}


def level(st, s):
    fam, mod = B.score(st, s)   # 2026-12-21: price is no longer scored (data.market), so score() returns two values
    return B.level_of(st, s, fam, mod)


def test_modelled_alone_never_sets_a_level():
    s = sig(vhi={"basis": "observed", "value": 60, "pct": 70, "weeks_stressed": 0}, rain=RAIN_OK, enso=ENSO_LOSS,
            forecast={"dry": {"fired": True}, "basis": "modelled"})
    assert level("grain fill", s) == "none"


def test_published_alone_never_sets_a_level():
    s = sig(rain=RAIN_OK, enso={"basis": "published", "change_pct": -20})
    assert level("growing", s) == "none"


def test_two_strong_observed_families_alert():
    assert level("grain fill", sig(vhi=VHI_SEVERE, rain=RAIN_DRY)) == "alert"


def test_modelled_lifts_one_step_only_with_observed():
    s = sig(rain={"basis": "observed", "spi_30d": -1.1, "pct_of_normal": 90, "window": "since Oct 2026"}, enso=ENSO_LOSS)
    assert level("growing", s) == "warning"
    s["enso"] = None
    assert level("growing", s) == "watch"


def test_off_season_stress_not_scored():
    assert level("off season", sig(vhi=VHI_SEVERE, rain=RAIN_DRY)) == "none"


def test_no_reading_is_no_data():
    assert level("growing", sig()) == "no_data"


def test_a_country_crop_stands_at_the_level_of_its_worst_region():
    d = json.loads((Path(__file__).resolve().parent.parent / "data" / "crop_signals.json").read_text())["data"]
    by = {r["id"]: r for r in d["regions"]}
    for iso, rows in d["country_crops"].items():
        for x in rows:
            assert B.RANK[x["level"]] == max(B.RANK[by[i]["level"]] for i in x["regions"]), (iso, x["crop"], x["level"])


# 2026-12-16: notable readings (rain under 70% / over 150% of normal; VHI 10+ points in 4 weeks or 4+ weeks stressed)
# are named in the reason even when they do not set the level, and never contradict the number beside them.
RAIN_LOW_USUAL = {"basis": "observed", "spi_30d": -0.7, "pct_of_normal": 46, "window": "last 30 days", "label": "near normal",
                  "as_of": "2026-12-10"}
VHI_OK_UP = {"basis": "observed", "value": 54, "trend_4w": 10.7, "weeks_stressed": 0, "label": "no stress",
             "basis_scope": "province", "as_of": "2026-12-09"}


def _reason(st, s):
    fam, mod = B.score(st, s)
    return B.reason("palm_oil", st, s, fam, B.level_of(st, s, fam, mod), None, mod)


def test_notable_rain_named_without_contradiction():
    s = sig(vhi=VHI_OK_UP, rain=RAIN_LOW_USUAL)
    assert level("growing", s) == "none"
    t = _reason("growing", s)
    assert "No stress signal" not in t
    assert "54% below normal over the last 30 days" in t
    assert "within the usual range" in t and "SPI -0.7" in t
    assert "near normal" not in t
    assert "up 11 points in 4 weeks" in t


def test_unremarkable_readings_say_no_stress():
    t = _reason("growing", sig(vhi={**VHI_OK_UP, "trend_4w": 2.0}, rain=RAIN_OK))
    assert t.startswith("No stress signal during growing")


def test_off_season_notable_is_context_only():
    s = sig(vhi={**VHI_OK_UP, "value": 37, "weeks_stressed": 9}, rain=RAIN_OK)
    t = _reason("off season", s)
    assert t.startswith("Off season, not scored: vegetation below the stress line (VHI 37, 9 weeks running)")
    assert level("off season", s) == "none"


def test_national_vhi_marked_and_not_named_as_local():
    rec = {"vhi": 54.0, "class": "normal", "class_label": "no stress", "vhi_pct_1991_2020": 60, "change_4w": 10.7,
           "trend": "rising", "series_key": "NGA:0", "as_of": "2026-12-09", "source_url": "x"}
    from datetime import date
    v = B.sig_vhi("nga-palm", "NGA", {"regions": {"nga-palm": rec}}, {}, date(2026, 12, 15))
    assert v["basis_scope"] == "national"
    t = _reason("growing", sig(vhi=v, rain=RAIN_OK))
    assert "up 11 points" not in t and "vegetation" not in t.lower()
    rec2 = dict(rec, series_key="NGA:12")
    assert B.sig_vhi("nga-palm", "NGA", {"regions": {"nga-palm": rec2}}, {}, date(2026, 12, 15))["basis_scope"] == "province"


def test_notable_boundaries_and_tags():
    r = lambda pct, win="last 30 days", spi=-0.5: {"basis": "observed", "spi_30d": spi, "pct_of_normal": pct, "window": win, "as_of": "2026-12-10"}
    assert "below normal" not in _reason("growing", sig(vhi={**VHI_OK_UP, "trend_4w": 0}, rain=r(70)))
    assert "31% below normal" in _reason("growing", sig(vhi={**VHI_OK_UP, "trend_4w": 0}, rain=r(69)))
    wet = _reason("planting", sig(vhi={**VHI_OK_UP, "trend_4w": 0}, rain=r(151, "since Oct 2026", 0.4)))
    assert "151% of normal since Oct 2026, not scored when wet for this crop now" in wet and "usual range" not in wet
    assert "points in 4 weeks" not in _reason("growing", sig(vhi={**VHI_OK_UP, "trend_4w": 9.9}, rain=RAIN_OK))
    assert "not scored at planting" in _reason("planting", sig(vhi={**VHI_OK_UP, "trend_4w": -12}, rain=RAIN_OK))
    usual = _reason("growing", sig(vhi={**VHI_OK_UP, "value": 35, "weeks_stressed": 6, "pct": 55}, rain=RAIN_OK))
    assert "below the stress line (VHI 35, 6 weeks running), usual for this region" in usual
    short = _reason("planting", sig(vhi={**VHI_OK_UP, "value": 34, "normal": 42, "weeks_stressed": 2}, rain=RAIN_OK))
    assert "VHI 34, normal 42 for the week, 2 weeks running), not scored at planting" in short
    grow = _reason("growing", sig(vhi={**VHI_OK_UP, "value": 34, "normal": 42, "weeks_stressed": 2, "pct": 25}, rain=RAIN_OK))
    assert "only 2 weeks so far, under the 3-week rule" in grow and "No stress signal" not in grow


def test_scored_national_vhi_says_national():
    v = {"basis": "observed", "value": 20, "pct": 5, "weeks_stressed": 4, "label": "severe drought", "basis_scope": "national", "as_of": "2026-12-09"}
    assert _reason("growing", sig(vhi=v, rain=RAIN_OK)).startswith("National vegetation average stressed")


def test_place_strips_own_crop_word_only():
    assert B.place("East Java maize", "corn") == "East Java"
    assert B.place("Ashanti cocoa belt", "cocoa") == "Ashanti"
    assert B.place("Corn Belt (central Iowa)", "corn") == "Corn Belt (central Iowa)"
    assert B.place("western Rajasthan pearl millet", "millet") == "western Rajasthan"


def test_outlook_modelled_then_published_then_none():
    eo = {"cases": {"observed": {"oni": 2.5, "label": "SON 2026 observed"}},
          "drill": [{"iso": "IDN", "crop": "corn", "change_pct_observed": 3.2, "harvest": "Feb\u2013Apr 2027", "tier": "moderate",
                     "where": "weak", "year_from": 1961, "year_to": 2024}]}
    o = B.sig_outlook("IDN", "corn", eo, [], "2026-12-16", None)
    assert o["basis"] == "modelled" and o["change_pct"] == 3.2 and o["oni"] == 2.5 and o["harvest"] == "Feb-Apr 2027"
    eo["drill"][0]["tier"] = "exploratory"      # its size did not beat "no effect": not shown as a figure
    assert B.sig_outlook("IDN", "corn", eo, [], None, None) is None
    pub = [{"iso": "IDN", "crop": "rice", "effect_text": "Paddy falls \u22127%", "source_name": "Naylor 2002", "source_url": "u"}]
    p = B.sig_outlook("IDN", "rice", eo, pub, None, "2026-12-15")
    assert p["basis"] == "published" and p["text"] == "Paddy falls -7%"
    assert B.sig_outlook("ESP", "wheat", eo, pub, None, None) is None


def test_every_calendar_pair_has_a_region_or_a_reason():
    import json
    root = Path(__file__).resolve().parent.parent / "data"
    cals = json.loads((root / "crop_calendars.json").read_text())["data"]
    out = json.loads((root / "crop_signals.json").read_text())["data"]
    regs = {(r["iso"], r["crop"]) for r in out["regions"]}
    told = {(u["iso"], u["crop"]) for u in out.get("unmonitored", []) if u.get("reason")}
    key = getattr(B, "CROP_KEY", {})
    gaps = [(i, c) for i, v in cals.items() for c in v
            if (i, key.get(c, c)) not in regs and (i, key.get(c, c)) not in told]
    assert not gaps, f"{len(gaps)} calendar pairs with neither a region nor a stated reason: {gaps[:10]}"


def test_us_shares_from_nass():
    shares = B.CR.us_shares()
    assert set(shares) == set(B.CR.US_AREA)
    crop = {"usa-corn": "corn", "usa-soy": "soybeans", "usa-wheat": "wheat", "usa-cotton": "cotton"}
    crop.update({t[0]: t[2] for t in B.CR.BASE_REGIONS if t[1] == "USA"})
    total = {}
    for rid, s in shares.items():
        total[crop[rid]] = total.get(crop[rid], 0) + s["share"]
    assert all(v <= 1.0 for v in total.values()), total
    assert 0.13 <= shares["usa-corn"]["share"] <= 0.15   # Iowa


# 2026-12-21 (owner: "make sure the logic is correct, when is something an early warning and when does it trigger")
PRICE_UP = {"change_pct": 45.0, "real_change_pct": 38.0, "basis": "observed"}


def test_price_never_sets_a_level():
    assert level("growing", sig(vhi={"basis": "observed", "value": 60, "pct": 70, "weeks_stressed": 0}, rain=RAIN_OK, price=PRICE_UP)) == "none"
    assert level("growing", sig(price=PRICE_UP)) == "no_data"
    assert "staple prices" not in _reason("growing", sig(vhi=VHI_OK_UP, rain=RAIN_OK, price=PRICE_UP))


def test_market_tag_flags_on_real_change():
    from datetime import date
    today = date(2026, 12, 21)
    m = B.market_tag({"NPL": {"staple_price_yoy_pct": 40.0, "staple_price_real_yoy_pct": 31.0, "latest_month": "2026-11",
                              "by_crop": {"rice": {"yoy_pct": 41.0, "real_yoy_pct": 32.0, "n_series": 4, "month": "2026-11"}}},
                      "KEN": {"staple_price_yoy_pct": 35.0, "staple_price_real_yoy_pct": 20.0, "latest_month": "2026-11"},
                      "XXX": {"staple_price_yoy_pct": None}}, None, today)
    assert m["NPL"]["flagged"] and m["NPL"]["flag_basis"] == "real" and not m["KEN"]["flagged"] and "XXX" not in m
    assert m["NPL"]["real_change_pct"] == 31.0 and m["NPL"]["nominal_change_pct"] == 40.0 and m["NPL"]["as_of"] == "2026-11"
    assert m["NPL"]["by_crop"]["rice"]["real_change_pct"] == 32.0


def test_market_tag_nominal_fallback_bad_deflator_and_staleness():
    from datetime import date
    today = date(2026, 12, 21)
    m = B.market_tag({"AAA": {"staple_price_yoy_pct": 33.0, "latest_month": "2026-11"},
                      "NPL": {"staple_price_yoy_pct": 5.0, "staple_price_real_yoy_pct": 56.9, "latest_month": "2026-10"},
                      "OLD": {"staple_price_yoy_pct": 50.0, "staple_price_real_yoy_pct": 45.0, "latest_month": "2026-08"}},
                     {"NPL": {"food_cpi_yoy_pct": 3.59, "month": "2026-03"}}, today)
    assert m["AAA"]["flag_basis"] == "nominal" and m["AAA"]["flagged"]
    assert m["NPL"]["flag_basis"] == "nominal" and not m["NPL"]["flagged"] and "unreliable" in m["NPL"]["note"]
    assert m["OLD"]["flag_basis"] == "none" and not m["OLD"]["flagged"] and m["OLD"]["stale"]


def test_one_signal_named_at_warning_and_rain_gap_said_apart():
    t = _reason("growing", sig(vhi=VHI_SEVERE))
    assert level("growing", sig(vhi=VHI_SEVERE)) == "warning"
    assert "rests on one signal (vegetation)" in t and "no rain reading" in t
    two = _reason("grain fill", sig(vhi=VHI_SEVERE, rain=RAIN_DRY))
    assert "rests on one signal" not in two and "no rain reading" not in two
    calm = _reason("growing", sig(vhi=VHI_OK_UP | {"trend_4w": 0}))
    assert calm.startswith("No stress signal during growing") and "no rain reading" in calm and "one signal" not in calm


def test_enso_fit_needs_same_harvest_year():
    eo = {"rows_all": [{"iso": "ZAF", "crop": "corn", "status": "shown", "headline": True, "change_pct_observed": -12.0, "harvest": "Apr-Jun 2026"}]}
    assert B.sig_enso("ZAF", "corn", eo, [], None, None, "Apr-Jun 2027") is None
    assert B.sig_enso("ZAF", "corn", eo, [], None, None, "Apr-Jun 2026")["change_pct"] == -12.0
    eo["rows_all"][0]["headline"] = False
    assert B.sig_enso("ZAF", "corn", eo, [], None, None, "Apr-Jun 2026") is None


def test_copied_vhi_series_keeps_the_largest_country():
    import refresh_sat_vegetation as SV
    rows = [[2026, 50, 40.0, 40.0, 40.0]]
    cache = {"CPV:10": {"rows": rows}, "LCA:10": {"rows": rows}, "MUS:12": {"rows": [[2026, 50, 1.0, 2.0, 3.0]]},
             "AFG:3": {"rows": [[2026, 50, 9.0, 9.0, 9.0]]}, "AFG:4": {"rows": [[2026, 50, 9.0, 9.0, 9.0]]},
             "AAA:1": {"rows": [[2026, 50, None, None, None]]}, "BBB:1": {"rows": [[2026, 50, None, None, None]]}}
    cp = SV.copied_series(cache, {"CPV": 4000, "LCA": 600})
    assert cp == {"LCA:10": "CPV:10"}   # same-country twins and all-null groups are not copies; the larger country keeps it
    assert SV.copied_series(cache, {}) == {"CPV:10": "LCA:10", "LCA:10": "CPV:10"}   # no area known: none kept
    from datetime import date
    rec = {"vhi": 40.0, "series_key": "LCA:10", "as_of": "2026-12-15"}
    v = B.sig_vhi("lca-x", "LCA", {"regions": {"lca-x": rec}, "countries": {}}, cache, date(2026, 12, 16), cp)
    assert v["basis"] == "no_data" and v["note"] == "copy of CPV:10 series; NOAA serves no separate series here"


def test_ew_undated_satellite_record_is_listed_not_scored():
    import build_early_warning as E
    from datetime import date
    assert "unknown" in E._age_problem("", date(2026, 12, 21)) and E._age_problem("2026-12-15", date(2026, 12, 21)) is None
    row = {"id": "x", "iso": "X", "crop": "corn", "lat": 0, "lon": 0}
    inds = E.satellite_indicators(row, {"sat_vegetation": ({"regions": {"x": {"vhi": 10.0, "class": "extreme"}}}, {})}, date(2026, 12, 21))
    assert inds[0]["value_text"].startswith("not computed") and not inds[0]["fired"]


def test_kept_last_good_but_fresh_is_used():
    from datetime import datetime, timezone
    import _common as C
    now = datetime(2026, 12, 21, tzinfo=timezone.utc)
    m = {"generated_at": "2026-12-20T21:00:00+00:00", "kept_last_good": {"since": "2026-12-21"}}
    assert C.kept_but_fresh(m, 14, now=now) and not C.kept_but_fresh(m, 0, now=now)
    assert not C.kept_but_fresh({"generated_at": "2026-12-20T21:00:00+00:00"}, 14, now=now)


# early_warning.json rules (scripts/build_early_warning.py decide): a forecast never sets a level alone
def _ew_ind(key, basis, direction, fired=True, strong=False, stage_ok=True, **kw):
    import build_early_warning as E
    return E._ind(key, key, basis, direction, "v", fired=fired, strong=strong, stage_ok=stage_ok, **kw)


def test_ew_forecast_alone_is_a_note_not_a_level():
    import build_early_warning as E
    row = {"stage_now": "flowering", "season": {"start": "2026-10-01"}}
    lvl, why, drv, notes = E.decide(row, [_ew_ind("fc_dry", "forecast", "dry", strong=True)], None)
    assert lvl == "none" and drv == [] and notes and notes[0].startswith("forecast note")


def test_ew_forecast_plus_one_observed_is_one_step_not_alert():
    import build_early_warning as E
    row = {"stage_now": "flowering", "season": {"start": "2026-10-01"}}
    inds = [_ew_ind("fc_dry", "forecast", "dry", strong=True), _ew_ind("soil", "observed", "soil_dry")]
    assert E.decide(row, inds, None)[0] == "monitor"      # these fallback rules read one moment: never confirmed
    enso = E._ind("enso", "El Niño", "modelled", "dry", "v", fired=True)
    assert E.decide(row, inds + [enso], None)[0] == "monitor"   # one step in all, never two
    mkt = E._ind("market_local", "Local price", "market", "context", "+40%", fired=True)
    lvl, _, _, notes = E.decide(row, [mkt], None)
    assert lvl == "none" and "never sets a level" in notes[-1]


def test_ew_takes_the_crop_signal_level():
    import build_early_warning as E
    rows = [{"id": "a", "level": "alert", "why": ["raw"], "what_would_change": ["x"]}, {"id": "b", "level": "watch", "why": []}]
    lf = E.apply_cs_levels(rows, {"regions": [{"id": "a", "level": "watch", "reason": "Rain 70% below normal."}]}, {}, None)
    assert rows[0]["level"] == "watch" and rows[0]["ew_level_raw"] == "alert" and rows[0]["why"] == ["Rain 70% below normal."]
    assert rows[1]["level"] == "no_data" and lf["rows_matched"] == 1
    keep = [{"id": "a", "level": "warning", "why": []}]
    lf = E.apply_cs_levels(keep, None, {}, "missing")
    assert keep[0] == {"id": "a", "level": "warning", "why": []}   # fallback: rows untouched, not relabelled
    assert lf["used"] is False and "missing" in lf["reason"]
    assert E.apply_cs_levels(keep, {"regions": [{"id": "zz", "level": "watch"}]}, {}, None)["used"] is False


def test_ew_alert_feed_reads_the_crop_signal_reason():
    import build_early_warning as E
    import json
    tmp = E.DATA_DIR / "_test_ew_feed.json"
    E.OUT, out0 = tmp.name, E.OUT
    try:
        rows = [{"id": "moz-corn", "iso": "MOZ", "crop": "corn", "crop_label": "maize", "area": "Manica", "lat": 1, "lon": 2,
                 "level": "warning", "why": ["Rain 32% below normal since Oct 2026"], "drivers": ["fc_dry"], "stage_now": "planting",
                 "field_outlook_point": True, "indicators": [{"key": "fc_dry", "fired": True, "basis": "forecast", "label": "F", "value_text": "v"}]},
                {"id": "b", "iso": "B", "crop": "corn", "crop_label": "maize", "area": "B", "lat": 3, "lon": 4, "level": "none",
                 "why": [], "drivers": [], "stage_now": "growing", "field_outlook_point": True, "indicators": []}]
        from datetime import datetime, timezone
        tmp.write_text(json.dumps({"_meta": {"generated_at": datetime.now(timezone.utc).isoformat()},
                                   "data": {"as_of": "2026-12-21", "rows": rows, "levels_from": {"used": True}}}))
        al, keys = E.feed_alerts()
        assert al[0]["title"].startswith("Warning:") and al[0]["kind"] == "observed"
        assert al[0]["detail"] == "Rain 32% below normal since Oct 2026." and keys == {"MOZ-corn-1"}
    finally:
        E.OUT = out0
        tmp.unlink(missing_ok=True)


def test_place_names_are_plain_and_source_kept():
    assert B.plain_area("Zambezia (main MIRCA2000 rice province)") == "Zambezia"
    assert B.plain_area("Farah (second MIRCA2000 corn province)") == "Farah"
    assert B.plain_area("Omsk (further peas province)") == "Omsk" and B.plain_area("Kano (main cowpeas province)") == "Kano"
    assert B.plain_area("Corn Belt (central Iowa)") == "Corn Belt (central Iowa)"   # other parentheses stay
    assert B.place(B.plain_area("Herat (main MIRCA2000 wheat province)"), "wheat") == "Herat"
    out = json.loads((Path(__file__).resolve().parents[1] / "data" / "crop_signals.json").read_text())["data"]["regions"]
    assert out and all("MIRCA" not in r["area"] and "MIRCA" not in r["place"] and "area_source" in r for r in out)
    assert not any("province)" in r["area"] for r in out)


# 2026-12-21 review P4: the reason names the rain sub-rule that set the level, with its value.
def test_reason_names_spi_when_spi_set_the_level():
    # season 68% of normal does not fire (60% line); SPI -1.1 does: the reason must not describe the season figure
    s = sig(rain={"basis": "observed", "spi_30d": -1.1, "pct_of_normal": 68, "window": "since Oct 2026",
                  "label": "moderately dry", "as_of": "2026-12-10"})
    assert B.rain_rule("growing", s["rain"]) == (1, "spi", -1.1)
    t = _reason("growing", s)
    assert "30-day rain moderately dry (SPI -1.1)" in t and "32% below normal" not in t, t


def test_reason_names_season_when_season_set_the_level():
    s = sig(rain={"basis": "observed", "spi_30d": -0.2, "pct_of_normal": 35, "window": "since Oct 2026", "as_of": "2026-12-10"})
    assert B.rain_rule("growing", s["rain"]) == (1, "season", 35)      # 2026-12-24: one point while the last 30 days are near normal
    t = _reason("growing", s)
    assert t.startswith("Rain 65% below normal since Oct 2026 (30-day SPI -0.2)"), t


def test_harvest_reason_always_states_the_spi():
    s = sig(rain={"basis": "observed", "spi_30d": 2.1, "pct_of_normal": 129, "window": "since May 2026", "as_of": "2026-12-10"})
    assert B.rain_rule("harvest", s["rain"]) == (1, "harvest_wet", 2.1)
    t = _reason("harvest", s)
    assert "30-day rain wet at harvest (SPI +2.1)" in t and "129%" not in t.split(";")[0], t


# P5: VHI under 36 scores only with a percentile on file at or below 20 (RULES, notable()).
def test_moderate_vhi_without_percentile_is_not_scored():
    s = sig(vhi={"basis": "observed", "value": 33, "pct": None, "weeks_stressed": 1, "as_of": "2026-12-09"}, rain=RAIN_OK)
    fam, _m = B.score("growing", s)
    assert "veg" not in fam and level("growing", s) == "none"
    s["vhi"]["pct"] = 15
    assert B.score("growing", s)[0].get("veg") == 1
    s["vhi"]["value"], s["vhi"]["pct"] = 22, None   # severe stays scored on the value alone
    assert B.score("growing", s)[0].get("veg") == 2


def test_plant_stress_counts_only_since_sowing():
    from datetime import date
    v = {"basis": "observed", "as_of": "2026-12-16", "weeks_stressed": 28}
    B.cap_weeks(v, {"start": date(2026, 10, 15)})
    assert v["weeks_stressed"] == 9 and v["weeks_run"] == 28      # 15 Oct to 16 Dec: 62 days, the ninth week is running
    short = {"basis": "observed", "as_of": "2026-12-16", "weeks_stressed": 4}
    B.cap_weeks(short, {"start": date(2026, 10, 15)})
    assert short["weeks_stressed"] == 4 and "weeks_run" not in short
    before = {"basis": "observed", "as_of": "2026-12-16", "weeks_stressed": 12}
    B.cap_weeks(before, {"start": date(2027, 4, 1)})
    assert before["weeks_stressed"] == 12                          # not sown yet: context keeps its length


def test_how_often_is_the_share_of_years_this_dry_or_drier():
    assert B.how_often(-1.0, "dry").endswith("1 year in 6") and B.how_often(-1.5, "dry").endswith("1 year in 15")
    assert B.how_often(1.3, "wet") == ", as wet as this about 1 year in 10" and B.how_often(-0.99, "dry") == ""
    assert B.how_often(-2.9, "dry") == ", as dry as this less than once in 40 years"


def test_no_percentage_of_a_handful_of_flags():
    by = json.loads((B.DATA_DIR / "crop_signals.json").read_text())["data"]["chance_record"]["by_crop"]
    assert by and all((v["right_pct"] is None) == (v["flags"] < 10) for v in by.values())


if __name__ == "__main__":   # plain `python3 tests/test_crop_signals.py` runs every test (no pytest needed)
    fails = 0
    for _n, _f in sorted(globals().items()):
        if _n.startswith("test_") and callable(_f):
            try:
                _f()
                print("ok  ", _n)
            except Exception as e:  # noqa: BLE001 - any error is a failed test
                fails += 1
                print("FAIL", _n, e)
    print(f"{fails} failed" if fails else "all passed")
    raise SystemExit(1 if fails else 0)
