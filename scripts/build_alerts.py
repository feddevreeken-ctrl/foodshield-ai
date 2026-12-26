"""
build_alerts.py - "what needs a decision this week": rule-based alerts from feeds FoodShield already collects.

Sourcing-risk tools (Finches, Nala) open on an alert feed: severity, place, what it affects, the source. This builder
does the same without a model: every alert is one written rule applied to one feed row, and carries that feed's
source, URL and date. Nothing is inferred or weighted, and modelled inputs say so in `kind`.

Rules (threshold -> alert):
  forecast  crop_stress.json   dry-spell share of EC46 runs >= 0.40 (twice the 0.20 normal) or extra-heat share
                               >= 0.30 (three times the 0.10 normal) at an in-season growing area      [modelled]
  forecast  crop_stress.json   excess-rain share >= 0.40 (wetter than the wettest fifth of 1991-2020)  [modelled]
  observed  crop_stress.json   season so far (ERA5) drier than 90% of 1991-2020 seasons on the same days, or more
                               heat-limit days than 90% of them
  observed  asap.json          JRC ASAP "major hotspot"
  observed  gdacs.json         current GDACS drought at Orange or Red; any current Red event
  observed  ipc.json           any population in IPC Phase 5 (analysis within 365 days), or Phase 3+ at 25% or more
                               (analysis within 180 days); older analyses are standing context, not news
  policy    trade_restrictions.json  a measure on record as official, end date not passed and, when open-ended,
                               reconfirmed within the last 90 days; or one that takes effect within 30 days
  observed  early_warning.json a region at Alert or Warning, by the crop-signal rules
Order: high rows that rest on observations, policy or analyses first, then regions at Warning (observed readings), then
  high forecast-only rows, then watch rows; newest first inside each group.
  composite daily_summary.json nowcast adjustment of +10 or more against the structural baseline
  el_nino   enso_changes.json  the 7-day changes the change ranker scored 0.5 or higher

Outputs: data/alerts.json and data/alerts.xml (Atom, so a buyer can subscribe in any feed reader).
"""
from __future__ import annotations

import json
import re
from datetime import date, datetime, timedelta, timezone
from xml.sax.saxutils import escape

from _common import DATA_DIR, keep_last_good, write_json
from build_daily_summary import _ipc_period_ended
from _policy_rules import restriction_in_force

SITE = "https://www.foodshield.nl"
CROP = {"corn": "maize"}
NAMES = {"PSG": "Gaza Strip", "PSW": "West Bank"}   # IPC splits Palestine; INFORM has no row for either


def _load(name: str):
    """-> (data, _meta). (None, {}) when the file is absent, so one missing feed drops only its own rule."""
    p = DATA_DIR / name
    if not p.exists():
        return None, {}
    try:
        env = json.loads(p.read_text())
    except (OSError, ValueError) as e:
        print(f"[WARN] alerts: {name} unreadable ({e}); its rule is skipped")
        return None, {}
    data, meta = (env.get("data", env), env.get("_meta") or {}) if isinstance(env, dict) else (env, {})
    if not data:   # safe_run's empty stub is not a feed with nothing to report
        return None, meta
    return data, meta


def _day(s) -> str:
    return str(s or "")[:10]


def _iso_day(s, end: bool = False) -> str | None:
    """'2026-05' -> '2026-05-01' (or '-31' for an end date); full dates pass; anything else -> None."""
    d = _day(s)
    if re.fullmatch(r"\d{4}-\d{2}", d):
        return d + ("-31" if end else "-01")
    return d if re.fullmatch(r"\d{4}-\d{2}-\d{2}", d) else None


def _age_days(s, today: date) -> int | None:
    d = _iso_day(s)
    try:
        return (today - date.fromisoformat(d)).days if d else None
    except ValueError:
        return None


def build(today: date | None = None) -> dict:
    today = today or datetime.now(timezone.utc).date()
    inform, _ = _load("inform_risk.json")

    def name_of(iso, *rows):
        for r in rows:
            if isinstance(r, dict) and r.get("country"):
                return r["country"]
        r = inform.get(iso) if isinstance(inform, dict) else None
        return (r or {}).get("country") or NAMES.get(iso) or iso

    alerts: list[dict] = []
    used: list[str] = []
    skipped: dict[str, str] = {}   # feed -> why its rule did not run

    def add(**a):
        a.setdefault("commodity", None)
        alerts.append(a)

    cs, csm = _load("crop_stress.json")
    cs_age = _age_days(cs.get("issued"), today) if isinstance(cs, dict) else None
    if isinstance(cs, dict) and (csm.get("kept_last_good") or cs_age is None or cs_age > 10):
        skipped["crop_stress.json"] = "forecast older than 10 days or kept from an earlier run"
        cs = None
    if isinstance(cs, dict):
        used.append("crop_stress.json")
        for p in cs.get("points") or []:
            if p.get("status") != "ok" or (p.get("window") or {}).get("to", "") < today.isoformat():
                continue
            crop = CROP.get(p["crop"], p["crop"])
            w = p["window"]
            dry = p["dry"]["share_members_below_history_p20"]
            heat = (p.get("heat") or {}).get("share_members_above_history_p90")
            base = dict(kind="forecast", iso=p["iso"], country=name_of(p["iso"]), commodity=crop,
                        source="ECMWF EC46 via Open-Meteo, against ERA5 1991-2020", url=f"{SITE}/elnino/harvests",
                        as_of=_day(cs.get("issued") or csm.get("generated_at")))
            if dry >= 0.4:
                add(id=f"dry-{p['iso']}-{p['crop']}-{p['lat']}", severity="high" if dry >= 0.6 else "watch",
                    title=f"Dry spell likely for {crop} in {p['area']} ({name_of(p['iso'])})",
                    detail=(f"{round(dry * 100)}% of {p.get('members', 51)} forecast runs bring less rain than the driest fifth of 1991-2020 "
                            f"for {w['from']} to {w['to']} (20% in a normal year). Modelled, raw ensemble."), **base)
            wet = (p.get("wet") or {}).get("share_members_above_history_p80")
            if wet is not None and wet >= 0.4:
                add(id=f"wet-{p['iso']}-{p['crop']}-{p['lat']}", severity="high" if wet >= 0.6 else "watch",
                    title=f"Excess rain likely for {crop} in {p['area']} ({name_of(p['iso'])})",
                    detail=(f"{round(wet * 100)}% of {p.get('members', 51)} forecast runs bring more rain than the wettest fifth "
                            f"of 1991-2020 for {w['from']} to {w['to']} (20% in a normal year). Modelled, raw ensemble."), **base)
            so = p.get("observed") or {}
            if so.get("share_years_drier") is not None and so["share_years_drier"] <= 0.1:
                add(id=f"obsdry-{p['iso']}-{p['crop']}-{p['lat']}", kind="observed", severity="watch", iso=p["iso"],
                    country=name_of(p["iso"]), commodity=crop, title=f"Driest season start in decades for {crop} in {p['area']}",
                    detail=(f"{so['rain_mm']:g} mm from {so['from']} to {so['to']}; normal {so['history_rain_mm']['p50']:g} mm. "
                            f"Only {round(so['share_years_drier'] * so['history_rain_mm']['years'])} of "
                            f"{so['history_rain_mm']['years']} seasons in 1991-2020 were drier on the same days."),
                    source="ERA5 reanalysis via Open-Meteo", url=f"{SITE}/elnino/harvests", as_of=so["to"])
            soh = so.get("heat") or {}
            if soh.get("share_years_hotter") is not None and soh["share_years_hotter"] <= 0.1 and soh["days"] > soh["history_mean"]:
                add(id=f"obsheat-{p['iso']}-{p['crop']}-{p['lat']}", kind="observed", severity="watch", iso=p["iso"],
                    country=name_of(p["iso"]), commodity=crop, title=f"Unusually many hot days so far for {crop} in {p['area']}",
                    detail=(f"{soh['days']} days at or above {soh['threshold_c']:g}°C since {so['from']}, against "
                            f"{soh['history_mean']:g} on average in 1991-2020."),
                    source="ERA5 reanalysis via Open-Meteo", url=f"{SITE}/elnino/harvests", as_of=so["to"])
            if heat is not None and heat >= 0.3:
                h = p["heat"]
                add(id=f"heat-{p['iso']}-{p['crop']}-{p['lat']}", severity="high" if heat >= 0.5 else "watch",
                    title=f"Extra heat likely for {crop} in {p['area']} ({name_of(p['iso'])})",
                    detail=(f"{round(heat * 100)}% of runs bring more days at or above {h['threshold_c']:g}°C than the hottest "
                            f"tenth of 1991-2020 (10% normally); median {h['forecast_days']['p50']:g} days against "
                            f"{h['history_days']['mean']:g} on average. Modelled, raw ensemble."), **base)

    asap, _ = _load("asap.json")
    if isinstance(asap, dict):
        used.append("asap.json")
        for iso, r in asap.items():
            if (r or {}).get("hotspot_code") == 2:
                add(id=f"asap-{iso}-{r.get('assessment_date')}", kind="observed", severity="high", iso=iso,
                    country=name_of(iso, r), title=f"Major agricultural hotspot: {name_of(iso, r)}",
                    detail=(r.get("comment") or "").split("\n")[0][:320],
                    source="JRC ASAP hotspot assessment", url="https://agricultural-production-hotspots.ec.europa.eu/",
                    as_of=_day(r.get("assessment_date")))

    gd, _ = _load("gdacs.json")
    if isinstance(gd, dict):
        used.append("gdacs.json")
        _pop = {}
        _wb, _ = _load("worldbank_bulk.json")
        for _iso, _row in (_wb or {}).items():
            _rec = (_row or {}).get("SP.POP.TOTL") if isinstance(_row, dict) else None
            if isinstance(_rec, dict) and isinstance(_rec.get("value"), (int, float)):
                _pop[_iso.upper()] = _rec["value"]
        for eid, r in gd.items():
            lvl, typ = r.get("alert_level"), r.get("event_type")
            if not r.get("is_current") or not (lvl == "Red" or (typ == "DR" and lvl == "Orange")):
                continue
            # 2026-12-14 audit: GDACS pins multi-country events to the alphabetically
            # first ISO3 ("Drought in Aruba +7 more"). Lead with the most populous
            # affected countries (World Bank population) and list the rest by count.
            aff = [a for a in (r.get("affected_iso3") or []) if a] or [r.get("iso3")]
            if len(aff) > 1:
                aff = sorted(aff, key=lambda a: -(_pop.get(a) or 0))
                lead = aff[0]
                names = ", ".join(name_of(a) for a in aff[:3])
                rest = len(aff) - 3
                label = r.get("event_type_label") or f"GDACS {typ}"
                title = f"{label} in {names}" + (f" +{rest} more countries" if rest > 0 else "")
                cname = name_of(lead)
            else:
                lead, title, cname = r.get("iso3"), r.get("title") or f"GDACS {typ} alert", name_of(r.get("iso3"), r)
            add(id=f"gdacs-{eid}-{r.get('episode_id')}", kind="observed", severity="high" if lvl == "Red" else "watch",
                iso=lead, country=cname, affected_iso3=aff, title=title,
                detail=f"GDACS {lvl} alert. {r.get('severity_text') or ''}".strip(), source="GDACS",
                url=r.get("url") or "https://www.gdacs.org/", as_of=_day(r.get("to_date")))

    ipc, _ = _load("ipc.json")
    if isinstance(ipc, dict):
        used.append("ipc.json")
        for iso, r in ipc.items():
            if not isinstance(r, dict):
                continue
            # 2026-12-14 audit: PSE already aggregates Gaza (PSG) and the West Bank (PSW);
            # and a projection whose period has ended is not a current crisis.
            r = r.get("partial_analysis") or r       # the running analysis; the lapsed nationwide one is not news
            if iso in ("PSG", "PSW") or r.get("period_ended") or _ipc_period_ended(r.get("period"), today):
                continue
            p5, p3 = int(r.get("phase5_count") or 0), r.get("phase3plus_pct")
            age = _age_days(r.get("analysis_date"), today)
            if age is None:
                age = 9999   # undated analysis: not news
            if (p5 > 0 and age <= 365) or (isinstance(p3, (int, float)) and p3 >= 25 and age <= 180):
                share = f"{round(p3)}% of the analysed population in IPC Phase 3 or worse" if isinstance(p3, (int, float)) else "IPC Phase 3 or worse"
                cov = r.get("analysis_coverage_ratio")
                if isinstance(cov, (int, float)) and cov < 0.6:
                    share += f" (the analysis covers {cov:.0%} of the population)"
                add(id=f"ipc-{iso}-{r.get('data_source')}", kind="observed", severity="high" if p5 > 0 else "watch",
                    iso=iso, country=name_of(iso), title=f"Food crisis: {name_of(iso)}",
                    detail=share + (f"; {p5:,} people in Phase 5" if p5 else "") + f" ({r.get('period') or 'period not stated'}).",
                    source=f"IPC/CH via WFP HungerMap ({r.get('data_source') or 'source not stated'})",
                    url="https://www.ipcinfo.org/", as_of=_day(r.get("analysis_date")))

    tr, _ = _load("trade_restrictions.json")
    if isinstance(tr, list):
        used.append("trade_restrictions.json")
        soon = (today + timedelta(days=30)).isoformat()
        for r in tr:
            eff, st, ends = _day(r.get("effective_date")), str(r.get("status") or ""), _iso_day(r.get("ends_date"), end=True)
            upcoming = bool(eff) and today.isoformat() < eff <= soon
            live = st in ("official", "in force", "active") and restriction_in_force(dict(r, ends_date=ends), today)
            if not (live or upcoming):
                continue
            cname = r.get("country") or name_of(r.get("iso"))
            add(id=f"policy-{r.get('iso')}-{r.get('commodity')}-{eff}", kind="policy", severity="watch",
                iso=r.get("iso"), country=cname, commodity=str(r.get("commodity") or "").lower() or None,
                title=f"{cname}: {r.get('commodity')} {r.get('measure')}" + (f" from {eff}" if upcoming else ""),
                detail=(r.get("note") or "")[:320], source=r.get("source_name") or "trade_restrictions.json",
                url=r.get("source_url") or f"{SITE}/", as_of=eff or _day(r.get("announced_date")))

    ds, _ = _load("daily_summary.json")
    if isinstance(ds, dict):
        used.append("daily_summary.json")
        for h in ds.get("highlights") or []:
            if h.get("kind") == "fdrs_mover" and isinstance(h.get("value"), (int, float)) and h["value"] >= 10:
                add(id=f"nowcast-{h['iso']}-{ds.get('as_of')}", kind="composite", severity="watch", iso=h["iso"],
                    country=h.get("country") or name_of(h["iso"]), title=f"Risk score rising: {h.get('country') or h['iso']}",
                    detail=f"Nowcast adjustment +{h['value']:g} points against the structural baseline.",
                    source="FoodShield nowcast composite", url=f"{SITE}/", as_of=_day(ds.get("as_of")))

    ch, _ = _load("enso_changes.json")
    if isinstance(ch, dict):
        used.append("enso_changes.json")
        w = (ch.get("windows") or {}).get("7d") or {}
        for c in w.get("changes") or []:
            if (c.get("score") or 0) >= 0.5:
                add(id=f"enso-{c.get('key')}-{_day(ch.get('now'))}", kind="el_nino", severity="watch", iso=None, country=None,
                    title=c.get("text"), detail=c.get("food_link") or "", source=c.get("source") or "FoodShield El Niño feeds",
                    url=f"{SITE}/elnino", as_of=_day(ch.get("now")))

    # Early-warning table: one alert per Warning or Alert row; crop_stress alerts at a point the table rates are
    # folded into that row instead of listed twice (scripts/build_early_warning.py feed_alerts / covered).
    try:
        import build_early_warning as _ew
        ew_alerts, ew_keys = _ew.feed_alerts(today)
        if ew_keys or ew_alerts:
            alerts[:] = [a for a in alerts if not _ew.covered(a, ew_keys)] + ew_alerts
            used.append("early_warning.json")
    except (OSError, ValueError) as e:   # unreadable, kept or stale table: the rest of the feed stands without it
        print(f"[WARN] alerts: early_warning.json skipped ({type(e).__name__}: {e})")
        skipped["early_warning.json"] = f"{type(e).__name__}: {str(e)[:120]}"

    # an observed Warning outranks a forecast-only row, whose region has no public level (2026-12-22)
    def rank(a):
        if a.get("level") == "warning":
            return 1
        return {"high": 2 if a.get("kind") == "forecast" else 0}.get(a["severity"], 3)
    alerts.sort(key=lambda a: a.get("as_of") or "", reverse=True)    # newest first within a severity
    alerts.sort(key=lambda a: rank(a))   # stable
    for a in alerts:
        a["id"] = re.sub(r"[^A-Za-z0-9._-]+", "-", a["id"])
    missing = [f for f in ("crop_stress.json", "asap.json", "gdacs.json", "ipc.json", "trade_restrictions.json",
                           "daily_summary.json", "enso_changes.json") if f not in used and f not in skipped]
    return {"as_of": today.isoformat(), "alerts": alerts, "feeds": used, "feeds_skipped": skipped, "feeds_missing": missing,
            "rules": __doc__.split("Rules (threshold -> alert):")[1].split("Outputs:")[0].strip()}


_CTRL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")


def _x(s) -> str:
    return escape(_CTRL.sub("", str(s)))


def atom(payload: dict) -> str:
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    items = []
    for a in payload["alerts"]:
        upd = (_iso_day(a.get("as_of")) or payload["as_of"]) + "T00:00:00Z"
        href = escape(a["url"] or SITE, {'"': "&quot;"})
        items.append(
            "<entry><id>tag:foodshield.nl,2026-12-14:" + escape(a["id"]) + "</id>"
            f"<title>{_x('[' + a['severity'] + '] ' + str(a['title']))}</title><updated>{upd}</updated>"
            f"<link href=\"{href}\"/>"
            f"<summary>{_x(str(a['detail']) + ' Source: ' + str(a['source']) + ' (' + a['kind'] + ').')}</summary></entry>")
    return ('<?xml version="1.0" encoding="utf-8"?>\n<feed xmlns="http://www.w3.org/2005/Atom">'
            "<title>FoodShield alerts</title><id>https://www.foodshield.nl/data/alerts.xml</id>"
            f"<link rel=\"self\" href=\"{SITE}/data/alerts.xml\"/><updated>{now}</updated>"
            "<author><name>FoodShield</name></author>" + "".join(items) + "</feed>\n")


def main() -> int:
    payload = build()
    if not {"asap.json", "gdacs.json", "ipc.json"} & set(payload["feeds"]):
        keep_last_good("alerts.json", f"core feeds unreadable or empty: {payload['feeds_missing']}")
    xml = atom(payload)
    write_json("alerts.json", payload, status="ok", source="FoodShield rule-based alerts over its own feeds (see data.rules)",
               notes="Deterministic. One written rule per alert; every alert carries its feed's source and date. No LLM.")
    (DATA_DIR / "alerts.xml").write_text(xml, encoding="utf-8")
    print(f"[OK] alerts: {len(payload['alerts'])} ({sum(a['severity'] == 'high' for a in payload['alerts'])} high) "
          f"from {len(payload['feeds'])} feeds")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
