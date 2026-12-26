"""Crop condition now: a country-level 0-100 signal from the crop-signal regions (data/crop_signals.json) and their
NOAA satellite vegetation health. Read by build_countries_dataset.py, which stores it per country as `crop_condition`;
js/fdrs.js folds it into the Climate component of the displayed score.

2026-12-20: built from the same regions the satellite report, Country & Flows and the risk panel show
(crop_signals.json regions), not from the 56-row early-warning table: Brazil's score read 6 crops while the reports
showed 10. Formula, per country:

  points    region level none 0, watch 1, monitor 2, warning 3, alert 4 (no_data and unknown levels: region left out); in the
            harvest months the points of the season result, after them and before planting 0
  ew_row    100 * points / 4
  sat_row   clip(2 * (50 - VHI percentile), 0, 100) from the region's own signals.vhi (same-week percentile against
            1991-2020), only at growing and grain fill (the stages where crop_signals scores vegetation), only for a
            province reading (a national cropland average is not the region's own) and only when the reading is at
            most SAT_RECORD_MAX_DAYS old; otherwise no satellite term for that region (never a 0)
  row weight  the region's share_of_national, its share of national HARVESTED AREA of that crop (statistics office or CROPGRIDS,
            about 2000), not of output, and never called a production share. If any region of that crop in that
            country has no share, every region of that crop gets equal weight and the country is flagged "partial"
  per crop  EW_k = sum(w * ew_row) / sum(w); SAT_k the same over regions with a satellite term
  per country  EW = mean of EW_k over crops (equal crop weights: there is no per-crop calorie share for
            most of these crops), SAT = mean of SAT_k over crops that have one
  crop_condition = 0.75 * EW + 0.25 * SAT, or EW alone when no satellite term is fresh

Off-season regions carry no step in crop_signals.json and count as 0 here, by area share: the term
reads the whole national crop area, so a stressed region in season weighs only its own share of it.

Non-food crops (NON_FOOD_CROPS) are left out: the score measures food supply. A country with no
scorable region gets no entry (the page reads that as missing, never as 0). A stale, missing or kept-last-good
crop_signals.json leaves every country out (a stale "now" reading must drop out, not linger)."""
from __future__ import annotations

from datetime import date, datetime, timezone

from _common import load_input

LEVEL_POINTS = {"none": 0, "watch": 1, "monitor": 2, "warning": 3, "alert": 4, "not_in_season": 0, "season_result": 0, "winter_rest": 0}
NON_FOOD_CROPS = {"cotton", "coffee", "cocoa", "cacao", "tobacco", "rubber"}
SAT_STAGES = {"growing", "grain fill"}
EW_SHARE = 0.75
SAT_SHARE = 0.25
EW_MAX_AGE_DAYS = 7
SAT_FILE_MAX_AGE_DAYS = 10
SAT_RECORD_MAX_DAYS = 21

SOURCE = ("FoodShield crop signals (data/crop_signals.json: region levels and NOAA STAR Vegetation Health), "
          "the regions the satellite report and Country & Flows show")
METHOD_TEMPLATE = ("Crop-signal regions for this country: level points none 0, watch 1, monitor 2, warning 3, "
          "alert 4, scaled 0-100; weighted by each region's share of national {basis} of its crop "
          "(equal weights within a crop where a share is missing); crops averaged with equal weight. "
          "Satellite term: 2 x (50 - VHI percentile for the same week in 1991-2020), clipped 0-100, at growing and "
          f"grain fill only, for province VHI readings at most {SAT_RECORD_MAX_DAYS} days old. crop_condition = "
          f"{EW_SHARE} x region levels + {SAT_SHARE} x satellite (levels alone without a fresh satellite reading).")


def _basis_label(bases):
    """Plain wording for the share basis, e.g. 'harvested area in the admin-1 unit, about 2020'."""
    bases = sorted({str(b).strip() for b in bases if b})
    if not bases:
        return "crop area (basis not stated)"
    if len(bases) > 2:   # one basis per statistics office: say what they share
        return "harvested or sown area by province, latest published year"
    return "; ".join(bases)


def _num(v):
    return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) and v == v else None


def _share(row):
    """The region's share of national crop area as a fraction 0-1, or None. crop_signals.json gives share_of_national
    in percent always (0.8 means 0.8%, not 80%)."""
    v = _num(row.get("share_of_national"))
    return v / 100.0 if v is not None and 0 < v <= 100 else None


def _age_days(as_of, today):
    try:
        return (today - date.fromisoformat(str(as_of)[:10])).days
    except (TypeError, ValueError):
        return None


def compute(now=None):
    """Return ({iso: field_meta}, summary). field_meta follows countries.json's {value, source, ...}."""
    now = now or datetime.now(timezone.utc)
    today = now.date()
    cs, cs_meta, cs_prob = load_input("crop_signals.json", EW_MAX_AGE_DAYS, now=now)
    if cs_prob is not None or not isinstance(cs, dict) or not isinstance(cs.get("regions"), list):
        return {}, {"status": f"crop_signals.json {cs_prob or 'unreadable'}: crop condition left out for every country"}
    ew_as_of = cs.get("as_of_date") or str(cs_meta.get("generated_at", ""))[:10]

    by_iso = {}
    for r in cs["regions"]:
        if not isinstance(r, dict):
            continue
        iso, crop, level = r.get("iso"), str(r.get("crop") or "").lower(), r.get("level")
        if not iso or level not in LEVEL_POINTS or not crop or crop in NON_FOOD_CROPS:
            continue
        pts = LEVEL_POINTS[r.get("result") if level == "season_result" and r.get("stage") == "harvest" else level]
        vhi = ((r.get("signals") or {}).get("vhi") or {})
        vhi_pct = _num(vhi.get("pct"))
        age = _age_days(vhi.get("as_of"), today) if vhi else None
        sat_row = None
        if (vhi_pct is not None and age is not None and 0 <= age <= SAT_RECORD_MAX_DAYS
                and r.get("stage") in SAT_STAGES and vhi.get("basis_scope", vhi.get("scope")) == "province"):
            sat_row = max(0.0, min(100.0, 2 * (50 - vhi_pct)))
        by_iso.setdefault(iso, {}).setdefault(crop, []).append({
            "id": r.get("id"), "crop": r.get("crop_label") or crop, "area": r.get("place") or r.get("area"),
            "country": r.get("country"), "level": level, "points": pts, "ew": 100.0 * pts / 4,
            "share": _share(r), "share_basis": r.get("share_basis"),
            "share_source": r.get("share_source"), "sat": sat_row,
            "vhi_pct": vhi_pct if sat_row is not None else None,
            "vhi_as_of": vhi.get("as_of") if sat_row is not None else None,
        })

    out = {}
    for iso, crops in sorted(by_iso.items()):
        ew_k, sat_k, rows_out, equal_crops = [], [], [], []
        for crop, rows in crops.items():
            have = all(x["share"] is not None for x in rows)
            for x in rows:
                x["weight"] = x["share"] if have else 1.0 / len(rows)
            if not have:
                equal_crops.append(crop)
            tw = sum(x["weight"] for x in rows)
            ew_k.append(sum(x["weight"] * x["ew"] for x in rows) / tw)
            srows = [x for x in rows if x["sat"] is not None]
            if srows:
                sw = sum(x["weight"] for x in srows)
                sat_k.append(sum(x["weight"] * x["sat"] for x in srows) / sw if sw > 0 else
                             sum(x["sat"] for x in srows) / len(srows))
            for x in rows:
                # Row weight inside the country: crop weight (1 / number of crops) x weight within the crop.
                x["weight_in_country"] = round(x["weight"] / tw / len(crops), 4)
                rows_out.append(x)
        ew_c = sum(ew_k) / len(ew_k)
        sat_c = sum(sat_k) / len(sat_k) if sat_k else None
        value = EW_SHARE * ew_c + SAT_SHARE * sat_c if sat_c is not None else ew_c
        partial = bool(equal_crops)
        basis = _basis_label(x["share_basis"] for x in rows_out if x["share"] is not None)
        rows_out.sort(key=lambda x: (-(x["weight_in_country"] * (x["ew"] * EW_SHARE + (x["sat"] or 0) * SAT_SHARE)),
                                     str(x["id"])))
        sat_dates = sorted({x["vhi_as_of"] for x in rows_out if x["vhi_as_of"]})
        out[iso] = {
            "value": round(value, 1),
            "source": SOURCE,
            "source_url": None,
            "as_of": ew_as_of,
            "method": METHOD_TEMPLATE.format(basis=basis),
            "quality_flag": "partial" if partial else "modeled",
            "note": "; ".join(filter(None, [
                ("No area share on file for " + ", ".join(sorted(equal_crops)) +
                 ": its rows weigh equally") if equal_crops else None,
                "No fresh in-season satellite reading: region levels only" if sat_c is None else None,
            ])) or None,
            "sub_provenance": {
                "ew_component": round(ew_c, 1),
                "sat_component": round(sat_c, 1) if sat_c is not None else None,
                "ew_as_of": ew_as_of,
                "sat_as_of": sat_dates[-1] if sat_dates else None,
                "n_rows": len(rows_out),
                "n_crops": len(crops),
                "equal_weight_crops": sorted(equal_crops),
                "share_basis": basis,
                "share_sources": sorted({str(x["share_source"]) for x in rows_out if x["share_source"]}),
            },
            "rows": [{k: (round(v, 4) if isinstance(v, float) else v) for k, v in x.items()
                      if k in ("id", "crop", "area", "level", "share", "share_basis", "vhi_pct", "vhi_as_of",
                               "weight_in_country")}
                     for x in rows_out],
        }
    return out, {"status": "ok", "countries": len(out), "as_of": ew_as_of,
                 "regions": sum(m["sub_provenance"]["n_rows"] for m in out.values())}


if __name__ == "__main__":
    import json
    res, summary = compute()
    print(json.dumps(summary))
    for iso, m in res.items():
        print(iso, m["value"], m["quality_flag"], m["sub_provenance"]["ew_component"], m["sub_provenance"]["sat_component"])
