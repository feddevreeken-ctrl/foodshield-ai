"""Crop condition now: a country-level 0-100 signal from the early-warning table and NOAA satellite
vegetation health. Read by build_countries_dataset.py, which stores it per country as `crop_condition`;
js/fdrs.js folds it into the Climate component of the displayed score.

Generic over whatever rows data/early_warning.json carries (no row list here). Formula, per country:

  points    none 0, watch 1, warning 2, alert 3 (no_data and unknown levels: row left out)
  ew_row    100 * points / 3
  sat_row   clip(2 * (50 - VHI percentile), 0, 100) from sat_vegetation.json regions[row id] (percentile for the
            same week in 1991-2020, vhi_pct_1991_2020; the all-years vhi_pct where that is missing), only when the
            file passes load_input's age limit and the record's as_of is at most SAT_RECORD_MAX_DAYS old;
            otherwise no satellite term for that row (never a 0)
  row weight  the row's share of its crop in the country, as early_warning.json gives it in production_share
            (read defensively). Its basis comes from production_share_basis and is carried into the provenance:
            today it is a share of national HARVESTED AREA (MIRCA2000 grid, about 2000), not of output, and is
            never called a production share. If any row of that crop in that country has no share, every row of
            that crop gets equal weight and the country is flagged "partial"
  per crop  EW_k = sum(w * ew_row) / sum(w); SAT_k the same over rows with a satellite term
  per country  EW = mean of EW_k over crops (equal crop weights: there is no per-crop calorie share for
            most of these crops), SAT = mean of SAT_k over crops that have one
  crop_condition = 0.75 * EW + 0.25 * SAT, or EW alone when no satellite term is fresh

Non-food crops (NON_FOOD_CROPS) are left out: the score measures food supply. A country with no
scorable row gets no entry (the page reads that as missing, never as 0)."""
from __future__ import annotations

from datetime import date, datetime, timezone

from _common import load_input

LEVEL_POINTS = {"none": 0, "watch": 1, "warning": 2, "alert": 3}
NON_FOOD_CROPS = {"cotton", "coffee", "cocoa", "cacao", "tobacco", "rubber"}
EW_SHARE = 0.75
SAT_SHARE = 0.25
EW_MAX_AGE_DAYS = 7
SAT_FILE_MAX_AGE_DAYS = 10
SAT_RECORD_MAX_DAYS = 21
SHARE_KEYS = ("production_share", "share_of_national_production", "national_production_share",
              "prod_share", "share_national")

SOURCE = ("FoodShield early-warning table (data/early_warning.json) + NOAA STAR Vegetation Health "
          "(data/sat_vegetation.json)")
METHOD_TEMPLATE = ("Rows of the early-warning table for this country: level points none 0, watch 1, warning 2, "
          "alert 3, scaled 0-100; weighted by each region's share of national {basis} of its crop "
          "(equal weights within a crop where a share is missing); crops averaged with equal weight. "
          "Satellite term: 2 x (50 - VHI percentile for the same week in 1991-2020), clipped 0-100, only for VHI readings at most "
          f"{SAT_RECORD_MAX_DAYS} days old. crop_condition = {EW_SHARE} x early warning + "
          f"{SAT_SHARE} x satellite (early warning alone without a fresh satellite reading).")


def _basis_label(bases):
    """Plain wording for the share basis, e.g. 'harvested area, MIRCA2000 (about 2000)'."""
    bases = sorted({str(b).strip() for b in bases if b})
    if not bases:
        return "crop area (basis not stated)"
    if all("harvested area" in b.lower() and "mirca2000" in b.lower() for b in bases):
        return "harvested area, MIRCA2000 (about 2000)"
    return "; ".join(bases)


def _num(v):
    return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) and v == v else None


def _share(row):
    """Production share as a fraction 0-1, or None. Accepts a number (fraction, or percent when > 1)
    or a dict carrying value/pct/share."""
    for k in SHARE_KEYS:
        v = row.get(k)
        if isinstance(v, dict):
            v = next((v.get(kk) for kk in ("value", "share", "pct", "fraction") if _num(v.get(kk)) is not None), None)
        v = _num(v)
        if v is None or v < 0:
            continue
        if v > 1:
            v = v / 100.0
        if 0 < v <= 1:
            return v
    return None


def _age_days(as_of, today):
    try:
        return (today - date.fromisoformat(str(as_of)[:10])).days
    except (TypeError, ValueError):
        return None


def compute(now=None):
    """Return ({iso: field_meta}, summary). field_meta follows countries.json's {value, source, ...}."""
    now = now or datetime.now(timezone.utc)
    today = now.date()
    ew, ew_meta, ew_prob = load_input("early_warning.json", EW_MAX_AGE_DAYS, now=now)
    if ew_prob is not None or not isinstance(ew, dict) or not isinstance(ew.get("rows"), list):
        return {}, {"status": f"early_warning.json {ew_prob or 'unreadable'}: crop condition left out for every country"}
    sat, sat_meta, sat_prob = load_input("sat_vegetation.json", SAT_FILE_MAX_AGE_DAYS, now=now)
    sat_regions = (sat or {}).get("regions") if sat_prob is None and isinstance(sat, dict) else None
    sat_regions = sat_regions if isinstance(sat_regions, dict) else {}
    ew_as_of = ew.get("as_of") or str(ew_meta.get("generated_at", ""))[:10]

    by_iso = {}
    for r in ew["rows"]:
        if not isinstance(r, dict):
            continue
        iso, crop, level = r.get("iso"), str(r.get("crop") or "").lower(), r.get("level")
        if not iso or level not in LEVEL_POINTS or not crop or crop in NON_FOOD_CROPS:
            continue
        pts = LEVEL_POINTS[level]
        rec = sat_regions.get(r.get("id")) if r.get("id") else None
        # same-week rank against 1991-2020, the base the early-warning VHI class rule uses (scripts/_sat_interpret.py);
        # the older all-years rank only where a record lacks it
        vhi_pct = _num((rec or {}).get("vhi_pct_1991_2020"))
        if vhi_pct is None:
            vhi_pct = _num((rec or {}).get("vhi_pct"))
        age = _age_days((rec or {}).get("as_of"), today) if rec else None
        sat_row = None
        if vhi_pct is not None and age is not None and 0 <= age <= SAT_RECORD_MAX_DAYS:
            sat_row = max(0.0, min(100.0, 2 * (50 - vhi_pct)))
        by_iso.setdefault(iso, {}).setdefault(crop, []).append({
            "id": r.get("id"), "crop": r.get("crop_label") or crop, "area": r.get("area"),
            "country": r.get("country"), "level": level, "points": pts, "ew": 100.0 * pts / 3,
            "share": _share(r), "share_basis": r.get("production_share_basis"),
            "share_source": r.get("production_share_source"), "sat": sat_row,
            "vhi_pct": vhi_pct if sat_row is not None else None,
            "vhi_as_of": (rec or {}).get("as_of") if sat_row is not None else None,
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
                "No fresh satellite reading: early-warning levels only" if sat_c is None else None,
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
    return out, {"status": "ok", "countries": len(out), "ew_as_of": ew_as_of,
                 "sat_status": sat_prob or "ok"}


if __name__ == "__main__":
    import json
    res, summary = compute()
    print(json.dumps(summary))
    for iso, m in res.items():
        print(iso, m["value"], m["quality_flag"], m["sub_provenance"]["ew_component"], m["sub_provenance"]["sat_component"])
