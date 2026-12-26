"""
IPC (Integrated Food Security Phase Classification) — acute food insecurity.

May 2026: IPC restricted their public `api.ipcinfo.org/population` endpoint to
authenticated callers. WFP's HungerMap re-publishes the IPC table at
`api.hungermapdata.org/v2/ipc.json`, no key required (per HungerMap docs).

We use HungerMap as the primary source; if it's down, we attempt the official
IPC endpoint as a fallback (may still 401 without IPC_API_KEY).

Output: data/ipc.json
  {
    iso3: {
      "phase3plus_pct": <%>,
      "phase3plus_count": <people>,
      "phase4_count": <people>,
      "phase5_count": <people>,
      "period": "Mon YYYY - Mon YYYY",
      "analysis_date": "YYYY-MM-DD",
      "source_via": "hungermap" or "ipcinfo"
    }
  }
"""
import csv
import io
import json
from datetime import date, datetime, timezone

from _common import DATA_DIR, http_get, write_json, env

# v35 (Jun 2026) — HungerMap migrated public IPC to the ew-tool API; the v2 path
# still answers but with older analyses. Primary = ew-tool, fallbacks = v2 + official.
URL_EWTOOL = "https://ew-tool-api.hungermapdata.org/ew/v1/ipc/food/insecurity/global/recent"
URL_HUNGERMAP = "https://api.hungermapdata.org/v2/ipc.json"
URL_OFFICIAL = "https://api.ipcinfo.org/population"
# IPC's own file of every national analysis since 2017 with all its periods, published on HDX, no key.
URL_HISTORY = ("https://data.humdata.org/dataset/7a7e7428-b8d7-4d2e-91d3-19100500e016/resource/"
               "913bd6ac-cdbc-4875-9b74-4ee1eaba000a/download/ipc_global_national_wide.csv")

# A count is the country's total only when the analysis covers at least this share of the population. 60% is the line
# the score, the validator and the daily summary already used for the percentage; it was not picked for its result.
MIN_COVERAGE = 0.6
MAX_AGE_DAYS = 730      # an older nationwide analysis is not used: the outer age bound of the nowcast


def _fetch_ewtool():
    """v35 primary: fresh IPC/CH analyses from the HungerMap ew-tool API."""
    r = http_get(URL_EWTOOL, timeout=45)
    rows = r.json()
    if isinstance(rows, dict) and isinstance(rows.get("body"), list):
        rows = rows["body"]
    if not isinstance(rows, list) or not rows:
        raise RuntimeError("ew-tool IPC returned no rows")
    out = {}
    for row in rows:
        if not isinstance(row, dict):
            continue
        iso3 = (row.get("iso3Alpha3") or "").upper()
        if len(iso3) != 3 or not iso3.isalpha():
            continue
        pct = row.get("phase35Percentage")
        out[iso3] = {
            "phase3plus_pct": round(pct * 100, 2) if isinstance(pct, (int, float)) else None,
            "phase3plus_count": _int(row.get("phase35Population")),
            "phase4_count": _int(row.get("phase45Population")),
            "phase5_count": _int(row.get("phase5Population")),
            "period": row.get("referencePeriod"),
            "analysis_date": row.get("analysisDate") or row.get("dateOfAnalysis"),
            # v79i — the ew-tool IPC payload carries no country name, and this
            # used to hardcode None, leaving all 56 rows nameless. Take the name
            # off the row when the feed does supply one; consumers resolve the
            # rest from inform_risk.json and fall back to the ISO code.
            "country": row.get("adm0_name") or row.get("countryName") or row.get("country") or None,
            "source_via": "hungermap (ew-tool-api)",
            "data_source": row.get("dataSource"),
        }
    if not out:
        raise RuntimeError("ew-tool IPC parsed to zero countries")
    return out


def _merge_palestine(out):
    """Aggregate Gaza (PSG) and the West Bank (PSW) into a single PSE row.

    The upstream feed keys the two Palestinian territories separately. Every
    consumer in this repo — build_nowcast, the country panel, the map — looks up
    PSE, the ISO3 code Palestine actually carries in countries.json. The result
    was that the worst food-security reading on the map (Gaza, 67% of the
    population in Phase 3+, the highest SHARE of any population tracked) reached
    nothing: PSE resolved to no IPC data at all, its nowcast confidence read
    "none", and the -1.0 no-signal adjustment LOWERED Palestine's score.

    Aggregated by population, reconstructing each territory's population from
    its own share and headcount, so the combined percentage is a true weighted
    figure rather than a mean of two percentages over unequal populations.
    Counts are summed. The worst (lowest) analysis date and the more severe
    period label are carried forward so the vintage stays honest.
    """
    parts = [(k, out[k]) for k in ("PSG", "PSW") if isinstance(out.get(k), dict)]
    if not parts:
        return out
    tot_pop = 0.0
    tot_p3 = 0
    tot_p4 = 0
    tot_p5 = 0
    for _k, row in parts:
        pct = row.get("phase3plus_pct")
        cnt = row.get("phase3plus_count")
        if isinstance(pct, (int, float)) and pct > 0 and isinstance(cnt, (int, float)):
            tot_pop += cnt / (pct / 100.0)
        tot_p3 += int(cnt or 0)
        tot_p4 += int(row.get("phase4_count") or 0)
        tot_p5 += int(row.get("phase5_count") or 0)
    if tot_pop <= 0:
        return out
    worst = max(parts, key=lambda kv: kv[1].get("phase3plus_pct") or 0)[1]
    # 2026-12-14 audit: the docstring promised the OLDEST analysis date, the code took
    # the worst part's date. Take min(analysis_date) and, when the parts differ in
    # period or vintage, say so: list both periods (worst first, so the period-ended
    # check reads the worst part's end month) and set mixed_vintage.
    _names = {"PSG": "Gaza", "PSW": "West Bank"}
    _dates = [str(r.get("analysis_date")) for _k, r in parts if r.get("analysis_date")]
    _periods = {k: r.get("period") for k, r in parts}
    _mixed = len({r.get("period") for _k, r in parts}) > 1 or len(set(_dates)) > 1
    _ordered = sorted(parts, key=lambda kv: -(kv[1].get("phase3plus_pct") or 0))
    _period = ("; ".join(f"{_names.get(k, k)}: {r.get('period')}" for k, r in _ordered)
               if _mixed else worst.get("period"))
    out["PSE"] = {
        "phase3plus_pct": round(tot_p3 / tot_pop * 100.0, 1),
        "phase3plus_count": tot_p3,
        "phase4_count": tot_p4,
        "phase5_count": tot_p5,
        "period": _period,
        "analysis_date": min(_dates) if _dates else worst.get("analysis_date"),
        "mixed_vintage": _mixed,
        "part_periods": _periods,
        "part_analysis_dates": {k: r.get("analysis_date") for k, r in parts},
        "country": "Palestine (Gaza + West Bank)",
        "source_via": worst.get("source_via"),
        "data_source": worst.get("data_source"),
        "_aggregated_from": [k for k, _ in parts],
    }
    print(f"  [ipc] PSE synthesised from {'+'.join(k for k, _ in parts)}: "
          f"{out['PSE']['phase3plus_pct']}% of {int(tot_pop):,}")
    return out


def _annotate_coverage(out):
    """Record what each IPC percentage is actually a percentage OF.

    v86 — the feed publishes `phase3plus_pct` against the population the IPC
    analysis COVERED, which is frequently a subset of the country. Nothing said
    so, and the nowcast read it as national prevalence. The distortion is large
    and it runs both ways:

        Uganda   24% of an assessed 1.47M  ->  0.7% of the country
        Ukraine  32% of an assessed 6.26M  ->  5.1%
        Sudan    67% of an assessed 8.3M   -> 10.8%
        Tanzania  5% of an assessed 10.1M  ->  0.7%

    Ten countries are affected. This does not decide which number is right —
    for a country with a partial analysis the national figure UNDERSTATES,
    because the uncounted areas are not known to be fine. It records both, plus
    the coverage ratio, so a consumer can choose knowingly instead of assuming.

    Population comes from the World Bank bulk file already on disk.
    """
    pop = {}
    p = DATA_DIR / "worldbank_bulk.json"
    if p.exists():
        try:
            obj = json.loads(p.read_text())
            data = obj.get("data", obj) if isinstance(obj, dict) else {}
            for iso, row in data.items():
                rec = (row or {}).get("SP.POP.TOTL") if isinstance(row, dict) else None
                v = rec.get("value") if isinstance(rec, dict) else None
                if isinstance(v, (int, float)) and v > 0:
                    pop[iso.upper()] = float(v)
        except Exception as e:
            print(f"  [warn] IPC coverage annotation: population unreadable ({e})")
    # Top up from the conflict feed, which already resolves population for 260
    # countries via a World Bank API call. Sudan in particular is absent from the
    # bulk file, and Sudan is the country this annotation matters most for.
    hp = DATA_DIR / "hapi_conflict.json"
    if hp.exists():
        try:
            obj = json.loads(hp.read_text())
            data = obj.get("data", obj) if isinstance(obj, dict) else {}
            for iso, row in data.items():
                v = (row or {}).get("population") if isinstance(row, dict) else None
                if isinstance(v, (int, float)) and v > 0:
                    pop.setdefault(iso.upper(), float(v))
        except Exception:
            pass

    flagged = 0
    for iso, row in out.items():
        if not isinstance(row, dict):
            continue
        pct = row.get("phase3plus_pct")
        cnt = row.get("phase3plus_count")
        if not isinstance(pct, (int, float)) or not isinstance(cnt, (int, float)) or pct <= 0:
            continue
        assessed = cnt / (pct / 100.0)
        row["assessed_population"] = int(round(assessed))
        national = pop.get(iso)
        if not national:
            continue
        row["national_population"] = int(national)
        row["analysis_coverage_ratio"] = round(min(1.0, assessed / national), 3)
        row["national_phase3plus_pct"] = round(cnt / national * 100.0, 1)
        # 2026-12-14 audit: an assessed population above the World Bank national
        # figure (South Sudan 14.2M vs 12.2M, PSE) is a denominator mismatch, not a
        # higher prevalence. Do not publish a national share above the analysed one:
        # the analysis covers the whole country, so national = analysed.
        if assessed > national:
            row["national_phase3plus_pct"] = pct
            row["coverage_note"] = (
                f"Assessed population {int(round(assessed)):,} exceeds the World Bank "
                f"national population {int(national):,}; the analysis is treated as "
                f"national (coverage 1.0) and national_phase3plus_pct = phase3plus_pct."
            )
        row["count_scope"] = "partial" if assessed / national < MIN_COVERAGE else "national"
        if row["count_scope"] == "partial":
            row["coverage_note"] = (
                f"phase3plus_pct is {pct}% of the {int(round(assessed)):,} people the IPC "
                f"analysis covered, not of {iso}'s {int(national):,} population. "
                f"National prevalence of the counted caseload is "
                f"{row['national_phase3plus_pct']}%. Areas outside the analysis are "
                f"unassessed, NOT known to be food-secure."
            )
            flagged += 1
    if flagged:
        print(f"  [ipc] {flagged} countries carry a subnational analysis denominator "
              f"— coverage annotated")
    return out


def _parse_history(text):
    """{iso3: [reading]} from the HDX file: one reading per analysis and period (current, first and second projection)."""
    hist = {}
    for r in csv.DictReader(io.StringIO(text.lstrip("\ufeff"))):
        try:
            day = datetime.strptime(r["Date of analysis"], "%b %Y").date().isoformat()
        except ValueError:
            continue
        for lab, name in (("current", "Current"), ("first projection", "Projection"), ("second projection", "2nd Projection")):
            head = lab.capitalize()
            start, end = r.get(f"{head} from"), r.get(f"{head} to")
            n = [_int(r.get(f"Phase {k} number {lab}")) for k in range(1, 6)]
            # "Population analyzed" can be the whole country while the phases add up to a sixth of it (Sudan, Jun-Sep 2026),
            # so the people analysed are the sum of the five phases, and a missing phase 1-3 means no reading.
            if not start or not end or None in n[:3]:
                continue
            p3 = sum(v or 0 for v in n[2:])
            total = sum(v or 0 for v in n)
            if total <= 0:
                continue
            f = lambda d: date.fromisoformat(d).strftime("%b %Y")
            hist.setdefault(r["Country"], []).append({
                "phase3plus_pct": round(100 * p3 / total, 1), "phase3plus_count": p3,
                "phase4_count": (n[3] or 0) + (n[4] or 0), "phase5_count": n[4] or 0,      # phase 4 or worse, as in the feed
                "period": f"{f(start)} - {f(end)} ({name})", "analysis_date": day,
                "source_via": "HDX (IPC global national file)", "data_source": f"IPC/CH - {f(day)}",
                "_start": start, "_end": end, "_assessed": total})
    return hist


def _nationwide(readings, national, at_least, today):
    """The newest nationwide reading, or None. Within one analysis: the period running today, else the last one that ran."""
    ok = [r for r in readings if r["_assessed"] / national >= MIN_COVERAGE and r["_start"] <= today.isoformat()
          and (today - date.fromisoformat(r["analysis_date"])).days <= MAX_AGE_DAYS
          and r["phase3plus_count"] >= at_least]      # a part of the country cannot hold more people than the whole
    return max(ok, key=lambda r: (r["analysis_date"], r["_end"]), default=None)


PARTIAL_KEYS = ("phase3plus_pct", "phase3plus_count", "phase4_count", "phase5_count", "period", "analysis_date", "data_source",
                "source_via", "assessed_population", "analysis_coverage_ratio", "national_phase3plus_pct")


def _prefer_nationwide(out, hist, today, previous=None):
    """Where the newest analysis covers under MIN_COVERAGE of the country, lead with the newest nationwide one.

    2026-12-26: Sudan read 4.9 million people in crisis from an analysis of 16% of the population, while the last
    nationwide analysis counts 19.5 million. The newer partial analysis stays in `partial_analysis`. Without a usable
    nationwide analysis the row keeps its numbers and `count_scope: partial`: a floor, never the country's total.
    `hist` None means the history could not be read: the nationwide figure of the previous file is kept.
    """
    for iso, row in list(out.items()):
        if not isinstance(row, dict) or row.get("count_scope") != "partial":
            continue
        if hist is None:
            old = (previous or {}).get(iso) or {}
            best = old if (old.get("partial_analysis") and (today - date.fromisoformat(old["analysis_date"])).days <= MAX_AGE_DAYS
                           and old["phase3plus_count"] >= row["phase3plus_count"]) else None
        else:
            best = _nationwide(hist.get(iso) or [], row["national_population"], row["phase3plus_count"], today)
        if not best:
            continue
        new = {k: v for k, v in best.items() if not k.startswith("_") and k != "partial_analysis"}
        new["country"] = row.get("country")
        _annotate_coverage({iso: new})
        new["partial_analysis"] = {k: row.get(k) for k in PARTIAL_KEYS}
        out[iso] = new
        print(f"  [ipc] {iso}: nationwide {new['phase3plus_count']:,} ({new['period']}) leads; "
              f"newest analysis covers {row['analysis_coverage_ratio']:.0%}")
    return out


def _history():
    try:
        hist = _parse_history(http_get(URL_HISTORY, timeout=60).text)
        if hist:
            return hist
        raise RuntimeError("no readings")
    except Exception as e:
        print(f"  [warn] IPC history on HDX failed ({e}); nationwide figures of the previous file are kept")
        return None


def main():
    out = {}
    try:
        out = _fetch_ewtool()
        source_label = "WFP HungerMap LIVE re-publishing IPC/CH (ew-tool-api .../ew/v1/ipc/food/insecurity/global/recent)"
    except Exception as e0:
        print(f"  [warn] ew-tool IPC failed ({e0}); trying legacy v2 endpoint")
        try:
            out = _fetch_hungermap()
            source_label = "WFP HungerMap re-publishes IPC (api.hungermapdata.org/v2/ipc.json)"
        except Exception as e:
            print(f"  [warn] HungerMap IPC failed ({e}); falling back to official endpoint")
            try:
                out = _fetch_official()
                source_label = "IPC Info official (api.ipcinfo.org)"
            except Exception as e2:
                print(f"  [warn] Official IPC also failed: {e2}")
                out = {}
                source_label = "IPC sources unavailable"

    out = _merge_palestine(out)
    out = _annotate_coverage(out)
    try:
        previous = json.loads((DATA_DIR / "ipc.json").read_text()).get("data") or {}
    except Exception:
        previous = {}
    out = _prefer_nationwide(out, _history(), date.today(), previous)
    # 2026-12-14 audit: mark rows whose validity period has ended, so consumers do
    # not have to re-parse the period string (same rule as build_daily_summary).
    from build_daily_summary import _ipc_period_ended
    for _row in out.values():
        if isinstance(_row, dict):
            _row["period_ended"] = bool(_ipc_period_ended(_row.get("period")))
            # 2026-12-25: "HNRP - Jan 2027" names the year of a response plan, not the day of an analysis
            if str(_row.get("analysis_date") or "")[:10] > datetime.now(timezone.utc).date().isoformat():
                _row["analysis_date"] = None
                _row["date_note"] = "the feed dates this figure in the future (the year of a response plan); its period is given instead"

    write_json(
        "ipc.json",
        out,
        source=source_label,
        notes=(
            "Phase 3 = Crisis, Phase 4 = Emergency, Phase 5 = Catastrophe/Famine. "
            "PSE is synthesised: the feed keys Gaza (PSG) and the West Bank (PSW) "
            "separately, and every consumer here looks up PSE. "
            f"Covered {len(out)} countries. count_scope 'partial': the analysis covers under {MIN_COVERAGE:.0%} of the "
            "population and no nationwide analysis of the last two years exists, so the count is a floor and not the country's total. "
            "partial_analysis: a newer analysis of part of the country, next to the nationwide figure that leads "
            "(IPC national file on HDX)."
        ),
    )


def _fetch_hungermap():
    r = http_get(URL_HUNGERMAP, timeout=45)
    raw = r.json()
    if isinstance(raw, dict) and isinstance(raw.get("body"), (list, dict)):
        raw = raw["body"]
    rows = raw if isinstance(raw, list) else (raw.get("countries") or [])

    out = {}
    for row in rows:
        if not isinstance(row, dict):
            continue
        iso3 = (row.get("iso3") or row.get("adm0_code") or "").upper()
        if not iso3 or len(iso3) != 3 or not iso3.isalpha():
            continue
        pop_aff = _int(row.get("ipc_population_affected") or row.get("phase3plus_population"))
        ipc_pct = _num(row.get("ipc_percent") or row.get("phase3plus_percentage"))
        out[iso3] = {
            "phase3plus_pct": ipc_pct,
            "phase3plus_count": pop_aff,
            "phase4_count": _int(row.get("phase_4_plus_population")),
            "phase5_count": _int(row.get("phase_5_population")),
            "period": row.get("analysis_period") or row.get("period"),
            "analysis_date": row.get("date_of_analysis"),
            "country": row.get("adm0_name") or row.get("country"),
            "source_via": "hungermap",
        }
    if not out:
        raise RuntimeError("HungerMap IPC returned zero rows")
    return out


def _fetch_official():
    """Original IPC endpoint — gated by IPC_API_KEY since May 2026."""
    key = env("IPC_API_KEY", required=False)
    headers = {"Authorization": f"Bearer {key}"} if key else {}
    out = {}
    for year in (date.today().year, date.today().year - 1):
        try:
            r = http_get(URL_OFFICIAL, params={"type": "A", "year": year, "format": "json"}, headers=headers)
        except Exception:
            continue
        for row in r.json():
            iso3 = (row.get("country") or row.get("iso3") or "").upper()
            if not iso3 or iso3 in out:
                continue
            out[iso3] = {
                "phase3plus_pct": _num(row.get("phase3plus_percentage") or row.get("p3_plus_pct")),
                "phase3plus_count": _int(row.get("phase3plus_population")),
                "phase4_count": _int(row.get("phase4_population")),
                "phase5_count": _int(row.get("phase5_population") or row.get("famine_population")),
                "period": row.get("period_dates") or row.get("period"),
                "analysis_year": year,
                "source_via": "ipcinfo",
            }
    if not out:
        raise RuntimeError("Official IPC returned zero rows")
    return out


def _num(v):
    try:
        return round(float(v), 2)
    except (TypeError, ValueError):
        return None


def _int(v):
    try:
        return int(float(v))
    except (TypeError, ValueError):
        return None


if __name__ == "__main__":
    main()
