"""Synthetic-fixture tests for build_enso_price_outlook: event list, analog band, skill gate, leave-one-year-out
climatology baseline, seasonal normal, world pass-through gate, El Niño excess path, end-to-end null model."""
import json
import math
import random
import sys
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_enso_price_outlook as b  # noqa: E402


def hist(pairs):
    return [{"season": "DJF", "year": y, "anom": a} for y, a in pairs]


def test_events(fails):
    ev = b.el_nino_events(hist([(1998, 2.2), (2003, 0.9), (2004, 0.1), (2015, 0.7), (2016, 2.5), (2017, -0.3),
                                (2019, 0.99), (2020, 0.71), (2024, 1.8), (2027, 2.0)]))
    got = [(e["label"], e["oni"]) for e in ev]
    want = [("2002-03", 0.9), ("2015-16", 2.5), ("2018-19", 0.99), ("2023-24", 1.8)]
    if got != want:
        fails.append(f"events: back-to-back winters must merge at the stronger peak, pre-2000 and current dropped; got {got}")


def series(fn, start="2000-01", end="2026-08"):
    return {m: fn(m) for m in range(b.mi(start), b.mi(end) + 1)}


def test_analog_band(fails):
    p15, p23 = b.mi("2015-12"), b.mi("2023-12")
    # Flat 100 except: 2015-16 doubles from the peak on, 2023-24 rises 50% from the peak on.
    real = series(lambda m: 200.0 if p15 <= m <= p15 + 15 else 150.0 if p23 <= m <= p23 + 15 else 100.0)
    latest = b.mi("2026-08")
    k0 = latest - b.mi("2026-12")
    a = b.analog(real, latest, k0, {"2015-16": p15, "2023-24": p23})
    if not a or a["lo"] != 50.0 or a["hi"] != 100.0:
        fails.append(f"analog band: expected lo 50 / hi 100, got {a and (a['lo'], a['hi'])}")
        return
    if a["peak_month"] != "2026-12":
        fails.append(f"analog peak month: the higher path first peaks at the December peak, got {a['peak_month']}")
    if a["band"][0] != ["2026-08", 100.0, 100.0] or a["band"][-1][0] != "2028-03":
        fails.append(f"analog band must start at the latest month (=100) and end March after the peak: {a['band'][0]}, {a['band'][-1]}")
    dec = dict((m, (lo, hi)) for m, lo, hi in a["band"])["2026-12"]
    if dec != (150.0, 200.0):
        fails.append(f"analog band at the peak month: expected (150, 200), got {dec}")
    aft = b.aftermath(real, p15, k0)
    if not aft or aft["pct"] != 0.0 or aft["from"] != "2015-03" or aft["to"] != "2015-08":
        fails.append(f"aftermath at the matching offset: {aft}")


def samples(y_fn, analog_noise):
    rng = random.Random(7)
    out = []
    events = ["2002-03", "2006-07", "2009-10", "2015-16", "2023-24"]
    for k in range(6):
        ys = {}
        for e in events:
            x = [rng.uniform(-30, 0), rng.uniform(-30, 30)]
            ys[e] = (y_fn(x, rng), x)
        ay = {e: ys[e][0] + analog_noise(rng) for e in ("2015-16", "2023-24")}
        clim = {yr: 20.0 for yr in range(1995, 2026)}  # a flat climatology: neither near-perfect nor useless here
        for e, (y, x) in ys.items():
            out.append({"key": f"S{k}", "event": e, "y": y, "x": x, "analog_y": ay, "clim_y": clim, "clim_gap": 1})
    return out


def test_gate(fails):
    # Price rises unrelated to the predictors; the analog echoes each series' past closely: no skill.
    noise = samples(lambda x, r: 20 + r.gauss(0, 25), lambda r: r.gauss(0, 1))
    for s in noise:  # the analog baseline = the same series' own analog-event rise; make that the truth
        s["y"] = s["analog_y"]["2015-16"]
        s["analog_y"] = {"2015-16": s["y"], "2023-24": s["y"]}
    status = b.evaluate(noise)[3]
    if status != "no_skill":
        fails.append(f"gate: a model with no signal against a near-perfect analog must be no_skill, got {status}")
    # Price rise driven exactly by the predictors; the analog is noise: the model must pass.
    sig = samples(lambda x, r: 10 - 2 * x[0] - 0.5 * x[1], lambda r: r.gauss(0, 40))
    pooled, per_key, resid, status = b.evaluate(sig)
    if status != "ok" or pooled["mae_model"] > 0.5:
        fails.append(f"gate: an exact linear signal must pass with ~0 error, got {status} {pooled and pooled['mae_model']}")
    few = [s for s in sig if s["event"] in ("2015-16", "2023-24")]
    if b.evaluate(few)[3] != "insufficient_data":
        fails.append("gate: two events are not enough to judge skill")


def test_climatology(fails):
    """2026-10-05 court C4: p_clim is leave-one-year-out, and a model that only beats no change and the analog fails."""
    # Held-out 2015 and its window-sharing neighbours (gap 1) carry wild values; the baseline must not move with them.
    clim = {2008: 0.0, 2010: 10.0, 2014: 900.0, 2015: 1000.0, 2016: 900.0, 2020: 20.0, 2022: 30.0}
    s = {"event": "2015-16", "clim_y": clim, "clim_gap": 1}
    if b.p_clim(s) != 15.0:
        fails.append(f"p_clim: median of the other, non-overlapping years must be 15, got {b.p_clim(s)}")
    for v in (-1e6, 0.0, 1e6):
        if b.p_clim({**s, "clim_y": {**clim, 2015: v, 2014: v, 2016: v}}) != 15.0:
            fails.append("p_clim: the held-out year (and its overlapping neighbours) must never enter its own baseline")
    if b.p_clim({**s, "clim_gap": 0}) != 25.0:
        fails.append(f"p_clim: gap 0 leaves out only the held-out year, got {b.p_clim({**s, 'clim_gap': 0})}")
    if b.p_clim({**s, "clim_y": {2014: 1.0, 2015: 5.0, 2016: 2.0}}) is not None:
        fails.append("p_clim: no other non-overlapping year must give no baseline")
    # Each series sits at its own level (20..95) plus small noise; the predictors are noise. The pooled model beats no
    # change and a noisy analog, but the series' own climatology is near perfect: the gate must say no_skill.
    rng = random.Random(5)
    events = ["2002-03", "2006-07", "2009-10", "2015-16", "2023-24"]
    rows = []
    for k in range(6):
        lvl = 20.0 + 15 * k
        ys = {e: lvl + rng.gauss(0, 2) for e in events}
        ay = {e: ys[e] + rng.gauss(0, 80) for e in ("2015-16", "2023-24")}
        clim = {yr: lvl + rng.gauss(0, 2) for yr in range(1995, 2026)}
        clim.update({int(e[:4]): ys[e] for e in events})  # an event's own year is its sample's target
        for e in events:
            rows.append({"key": f"S{k}", "event": e, "y": ys[e], "x": [rng.uniform(-30, 0), rng.uniform(-30, 30)],
                         "analog_y": ay, "clim_y": clim, "clim_gap": 1})
    pooled, _pk, _res, status = b.evaluate(rows)
    wins, of = (int(t) for t in pooled["events_model_beats_analog"].split(" of "))
    if not (pooled["mae_climatology"] < pooled["mae_model"] < min(pooled["mae_nochange"], pooled["mae_analog"]) and 2 * wins >= of):
        fails.append(f"gate fixture: the model must pass every old condition and lose only to climatology: {pooled}")
    if status != "no_skill":
        fails.append(f"gate: a model that loses to the climatology must be no_skill, got {status}")
    # Same fixture through the replay table: the El Niño-effect replay (= the noisy analog) loses to climatology.
    for r in rows:
        r.update(adj_y=r["analog_y"], normal_y=0.0)
    rp, _ = b.evaluate_replay(rows)
    if rp["best"] != "climatology" or rp["beats_climatology"] or rp["verdict"] != b.REPLAY_NO_SKILL:
        fails.append(f"replay: losing to climatology must be labelled: best {rp['best']}, beats {rp['beats_climatology']}, {rp['verdict']}")


SEASON = [0.04, 0.03, -0.02, -0.06, -0.05, -0.02, 0.0, 0.01, 0.02, 0.02, 0.01, 0.02]  # log step into each month


def seasonal_series(shock_years, shock=0.2, start="2000-01", end="2026-08"):
    lv, out = 0.0, {}
    for m in range(b.mi(start), b.mi(end) + 1):
        lv += SEASON[m % 12] + (shock if (m // 12) in shock_years else 0.0)
        out[m] = 100 * math.exp(lv)
    return out


def test_seasonal_normal(fails):
    enso_hist = hist([(2003, 0.9), (2010, 1.5), (2016, 2.5), (2024, 1.8), (2012, -0.5)])
    bad = b.nino_years(enso_hist)
    if bad != {2002, 2003, 2009, 2010, 2015, 2016, 2023, 2024, 2026}:
        fails.append(f"nino_years: El Niño year (DJF year - 1), the year after, and the current year; got {sorted(bad)}")
    # Every El Niño year carries a big monthly jump; the normal must ignore it and recover SEASON exactly.
    real = seasonal_series({2002, 2009, 2015, 2023})
    med, n = b.seasonal_normal(real, bad)
    if any(abs(med[c] - SEASON[c]) > 1e-9 for c in range(12)):
        fails.append(f"seasonal normal must recover the non-El-Niño step per calendar month: {med}")
    if min(n.values()) < 10:
        fails.append(f"seasonal normal: expected >= 10 non-El-Niño years per month, got {n}")
    # A steady real trend on top is not season: the steps are centred, so they still recover SEASON.
    trend = {m: v * math.exp(0.01 * (m - b.mi("2000-01"))) for m, v in real.items()}
    med_t, _ = b.seasonal_normal(trend, bad)
    if any(abs(med_t[c] - SEASON[c]) > 1e-9 for c in range(12)):
        fails.append(f"seasonal normal must be centred (a trend is not season): {med_t}")
    path = b.normal_path(med, b.mi("2026-08"), 12)
    if abs(path[12] - sum(SEASON)) > 1e-9 or path[0] != 0.0 or abs(path[1] - SEASON[8]) > 1e-9:
        fails.append(f"normal path must cumulate the steps from the month after the origin: {path[:3]} .. {path[12]}")
    few, _ = b.seasonal_normal({m: v for m, v in real.items() if m >= b.mi("2022-01")}, bad)
    if few:
        fails.append(f"seasonal normal: fewer than {b.SEASON_MIN_YEARS} years in any month must give no normal year, got {few}")


def test_beta_gate(fails):
    rng = random.Random(11)
    bad = {2002, 2003, 2009, 2010, 2015, 2016, 2023, 2024, 2026}
    months = range(b.mi("2000-01"), b.mi("2026-08") + 1)
    wl, world = 0.0, {}
    for m in months:
        wl += rng.gauss(0, 0.05)
        world[m] = 200 * math.exp(wl)

    def dom(beta, noise, rng2):
        lv, out = 0.0, {}
        for m in months:
            lv += (beta * math.log(world[m] / world[m - 1]) if (m - 1) in world else 0.0) + rng2.gauss(0, noise)
            out[m] = 100 * math.exp(lv)
        return out
    pt = b.pass_through(dom(0.6, 0.01, random.Random(1)), world, {}, bad)
    if not pt["used"] or abs(pt["beta"] - 0.6) > 0.05 or pt["n_months"] < b.BETA_MIN_MONTHS:
        fails.append(f"beta: a clean 0.6 pass-through must be kept near 0.6, got {pt}")
    if b.pass_through(dom(1.6, 0.01, random.Random(2)), world, {}, bad)["beta"] != 1.0:
        fails.append("beta: a pass-through above 1 must be clipped to 1")
    if b.pass_through(dom(-0.8, 0.01, random.Random(4)), world, {}, bad)["beta"] != 0.0:
        fails.append("beta: a negative pass-through must be clipped to 0")
    pt = b.pass_through(dom(0.0, 0.05, random.Random(3)), world, {}, bad)
    if pt["beta"] != 0.0 or pt["used"]:
        fails.append(f"beta: an unrelated series must not be significant, got {pt}")
    short = {m: v for m, v in dom(0.6, 0.01, random.Random(1)).items() if m >= b.mi("2020-01")}
    pt = b.pass_through(short, world, {}, bad)
    if pt["beta"] != 0.0 or pt["n_months"] >= b.BETA_MIN_MONTHS:
        fails.append(f"beta: fewer than {b.BETA_MIN_MONTHS} non-El-Niño months must give 0, got {pt}")
    if b.pass_through(short, None, {}, bad)["why"] != "no world benchmark for this staple":
        fails.append("beta: no benchmark must say so")
    # Excess path: an event whose domestic path is exactly normal + 0.5 x world has zero El Niño excess.
    o, n = b.mi("2015-08"), 19
    norm = [0.01 * j for j in range(n + 1)]
    real = {o + j: 100 * math.exp(norm[j] + 0.5 * math.log(world[o + j] / world[o])) for j in range(n + 1)}
    ex = b.excess_path(real, world, 0.5, norm, o, n)
    if len(ex) != n + 1 or max(abs(v) for v in ex.values()) > 1e-9:
        fails.append(f"excess path must be 0 when the event is a normal year plus world pass-through: {ex}")
    real[o + 5] *= 1.3
    if abs(b.excess_path(real, world, 0.5, norm, o, n)[5] - math.log(1.3)) > 1e-9:
        fails.append("excess path must keep a local 30% jump")


def test_build_null_model(fails):
    """End to end on one synthetic series: too few samples, so no model numbers anywhere, analog still present."""
    uid = "u-zaf"
    listing = [{"uuid": uid, "iso3_country_code": "ZAF", "country_name": "South Africa", "market_name": "Randfontein",
                "commodity_name": "Maize (white)", "price_type": "WHOLESALE", "currency": "ZAR", "measure_unit_label": "tonne",
                "source_name": "SAFEX", "periodicity": [{"period": "monthly", "start_date": "2000-01-01", "end_date": "2026-08-01"}]},
               {"uuid": "u-x", "iso3_country_code": "ZWE", "country_name": "Zimbabwe", "market_name": "Epworth",
                "commodity_name": "Maize meal", "price_type": "RETAIL",
                "periodicity": [{"period": "monthly", "start_date": "2024-04-01", "end_date": "2026-07-01"}]}]
    rng = random.Random(3)
    dps = [{"date": f"{b.month(m)}-01", "price_value": 3000 + rng.uniform(-300, 300), "price_value_real": 1500 + rng.uniform(-200, 200)}
           for m in range(b.mi("2000-01"), b.mi("2026-08") + 1)]
    enso_hist = hist([(2003, 0.9), (2010, 1.47), (2016, 2.5), (2019, 0.99), (2024, 1.84)])
    model = {"ZAF": {"corn": {"yield_pct_per_oni_nino": -21.0}}}
    outlook = {"cases": {"observed": {"oni": 1.8, "label": "JJA 2026 observed"}},
               "rows_all": [{"iso": "ZAF", "crop": "corn", "status": "shown", "slope_pct_per_oni": -21.0, "q_nino": 0.02},
                            {"iso": "ZWE", "crop": "corn", "status": "shown", "slope_pct_per_oni": -27.0, "q_nino": 0.02}]}
    out = b.build(listing, {uid: dps}, enso_hist, model, outlook, [], [], today=date(2026, 9, 29))
    json.dumps(out, allow_nan=False)
    if len(out["rows"]) != 1 or out["rows"][0]["iso3"] != "ZAF":
        fails.append(f"build: expected the one ZAF row, got {[r['iso3'] for r in out['rows']]}")
        return
    r = out["rows"][0]
    if out["model_status"] == "ok" or out["coefficients"] is not None or r["model"] is not None:
        fails.append(f"build: 5 samples must not publish model numbers (status {out['model_status']})")
    if not r["analog"] or r["analog"]["n_paths"] != 2 or r["latest"]["month"] != "2026-08":
        fails.append("build: the analog path must still be published")
    if not any(e["iso3"] == "ZWE" and "2024-04" in e["reason"] for e in out["excluded"]):
        fails.append(f"build: ZWE (harm documented, series starts 2024) must be listed as excluded: {out['excluded']}")
    for k in ("iso3", "country", "commodity", "series", "latest", "aftermath", "analog", "effect_replay", "model", "skill"):
        if k not in r:
            fails.append(f"build: row lacks {k}")
    er = r.get("effect_replay") or {}
    if er.get("world", {}).get("beta") != 0.0 or not er.get("normal", {}).get("available") or er.get("n_paths") != 2:
        fails.append(f"build: effect replay must be published with beta 0 when no world series is passed: {er.get('world')}")
    for lab, v in (er.get("paths") or {}).items():
        a = dict(er["normal"]["points"])[v["peak_month"]]
        if round(a - 100, 1) != v["normal_at_peak_pct"]:
            fails.append(f"build: normal_at_peak_pct must be the normal path at the replay's peak month ({lab})")
    rs = out.get("replay_skill") or {}
    if not all(k in rs for k in ("mae_adjusted", "mae_climatology", "beats_climatology", "verdict")):
        fails.append(f"build: pooled replay skill must be published with its climatology verdict: {sorted(rs)}")
    # With beta 0 the normal year cancels: normal + excess must equal the plain real replay.
    for lab, v in (er.get("paths") or {}).items():
        plain = dict(r["analog"]["paths"][lab]["points"])
        if any(abs(plain[mo] - ix) > 0.11 for mo, ix in v["points"]):
            fails.append(f"build: with no world pass-through the El Niño-effect path must equal the plain replay ({lab})")


def test_fetch_failure(fails):
    """2026-12-20: a connection reset must not file ZAF/THA as "no current CPI-deflated monthly series". The batch
    error is retried one by one; a series that stays empty is a failed fetch, kept from the last good file as stale."""
    calls, waits = [], []
    real_fetch = b._fetch_into

    def fake(out, uuids, timeout=120, retries=3):
        calls.append(tuple(uuids))
        if len(uuids) > 1:
            raise ConnectionResetError("Connection reset by peer")
        if uuids == ["u-ok"]:
            out["u-ok"] = [{"date": "2026-11-01", "price_value": 1, "price_value_real": 1}]
        elif uuids == ["u-empty"]:
            out["u-empty"] = []
        else:
            raise TimeoutError("read timed out")
    b._fetch_into = fake
    try:
        prices, failed = b.fetch_prices(["u-ok", "u-empty", "u-dead"], sleeps=(1, 2), sleep=waits.append)
    finally:
        b._fetch_into = real_fetch
    if set(prices) != {"u-ok"} or set(failed) != {"u-empty", "u-dead"}:
        fails.append(f"fetch: expected u-ok fetched, u-empty and u-dead failed; got {sorted(prices)} / {failed}")
    if "empty" not in failed.get("u-empty", "") or "TimeoutError" not in failed.get("u-dead", ""):
        fails.append(f"fetch: failure reasons must say what happened: {failed}")
    if waits != [1, 2] or calls.count(("u-dead",)) != 2:
        fails.append(f"fetch: failed series must be retried once per backoff step: waits {waits}, calls {calls}")
    if set(b.hard_failures(failed)) != {"u-dead"}:
        fails.append(f"fetch: an empty answer is not a hard failure, a raised request is: {failed}")
    ticks = iter([0, 0, 500])
    b._fetch_into = fake
    try:
        _p, f2 = b.fetch_prices(["u-dead", "u-ok"], sleeps=(1, 2), sleep=lambda w: None, deadline_s=100, clock=lambda: next(ticks))
    finally:
        b._fetch_into = real_fetch
    if "u-dead" not in f2 or "batch request failed" not in f2.get("u-ok", "batch request failed") and "u-ok" in f2:
        fails.append(f"fetch: past the deadline the retries stop and the series stay failed: {f2}")
    if b.failed_countries([{"uuid": "u-empty", "iso3_country_code": "zaf"}], failed) != ["?", "ZAF"]:
        fails.append("fetch: failed_countries must map uuids to ISO3 and keep unknown ones")

    uid = "u-zaf"
    listing = [{"uuid": uid, "iso3_country_code": "ZAF", "country_name": "South Africa", "market_name": "Randfontein",
                "commodity_name": "Maize (white)", "price_type": "WHOLESALE",
                "periodicity": [{"period": "monthly", "start_date": "2000-01-01", "end_date": "2026-11-01"}]}]
    enso_hist = hist([(2003, 0.9), (2010, 1.47), (2016, 2.5), (2019, 0.99), (2024, 1.84)])
    outlook = {"cases": {"observed": {"oni": 1.8, "label": "x"}},
               "rows_all": [{"iso": "ZAF", "crop": "corn", "status": "shown", "slope_pct_per_oni": -21.0, "q_nino": 0.02}]}
    prev = {"iso3": "ZAF", "country": "South Africa", "commodity": "Maize (white)", "series": {}, "aftermath": {},
            "analog": None, "skill": None, "model": {"p50": 9.9}, "latest": {"month": "2026-11", "real_value": 1.0}}
    args = (listing, {}, enso_hist, {}, outlook, [], [])
    out = b.build(*args, today=date(2026, 12, 20), failed={uid: "ConnectionResetError"}, previous=[prev])
    rows = out["rows"]
    if len(rows) != 1 or not rows[0].get("stale") or rows[0]["stale"]["as_of"] != "2026-11" or rows[0]["model"] is not None:
        fails.append(f"build: a failed fetch must keep the last good row, stale, as of its own month, no model: {rows}")
    elif "_stale" in rows[0] or "fetch failed" not in rows[0]["stale"]["reason"]:
        fails.append(f"build: stale row must say the fetch failed and carry no internal flag: {rows[0]}")
    old = {**prev, "latest": {"month": "2026-01", "real_value": 1.0}}
    out = b.build(*args, today=date(2026, 12, 20), failed={uid: "ConnectionResetError"}, previous=[old])
    zx = [e for e in out["excluded"] if e.get("iso3") == "ZAF" and e.get("fetch_failed")]
    if out["rows"] or not zx or "age limit" not in zx[0]["reason"] or out["fit_excluded"] != ["ZAF:Maize (white)"]:
        fails.append(f"build: a last good row past the age limit is dropped, named, and listed as left out of the fit: {zx}")
    out = b.build(*args, today=date(2026, 12, 20), failed={uid: "ConnectionResetError"}, previous=[])
    ex = [e for e in out["excluded"] if e.get("iso3") == "ZAF"]
    if out["rows"] or not ex or not ex[0].get("fetch_failed") or "CPI-deflated" in ex[0]["reason"]:
        fails.append(f"build: a failed fetch with no earlier row is a failed fetch, never 'no series': {ex}")


def main():
    fails = []
    for t in (test_events, test_analog_band, test_gate, test_climatology, test_seasonal_normal, test_beta_gate,
              test_build_null_model, test_fetch_failure):
        t(fails)
    for f in fails:
        print("FAIL", f)
    print("PASS — El Niño price outlook" if not fails else f"{len(fails)} failure(s)")
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
