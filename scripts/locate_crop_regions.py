#!/usr/bin/env python3
"""Hand-run (numpy, shapely; network only for NOAA's province lists): place a crop region for every country x crop
calendar in data/crop_calendars.json that has none yet.

Method, the same for every pair:
  1. MIRCA2000 v1.1 harvested area (irrigated + rainfed, 5 arc-minutes, about 2000; Portmann, Siebert and Doell 2010,
     doi:10.1029/2008GB003435) of the crop class, inside the country (MIRCA's unit-code grid).
  2. Summed by admin-1 unit (Natural Earth 1:10m admin-1, public domain; its named regions where a country added from
     2026-12-22 has 40 or more units): the unit with the most harvested area of the
     crop is the region; a second region is added where that unit holds under 25% of the national area.
     share = the unit's area / the country's area of the crop. The point is the area-weighted centre of the unit's
     crop cells (rounded to 0.1 degree), or its densest cell when that centre falls outside the unit.
  3. The NOAA STAR province of the same name (NOAA's own list, folded) is its vegetation series. No match: the
     country's cropland series, which the satellite record then says.
  4. CHIRPS picks its 2.5-degree cell from the point (refresh_sat_rain.py).
Beans have no MIRCA class of their own: they sit in class 17 (pulses), and in Central America beans are most of it.
A pair with no MIRCA area in the country is not placed; the reason is written out and shipped by build_crop_signals.

Inputs: $FOODSHIELD_CACHE/mirca_harv.zip, mirca_unit.zip (Zenodo 10.5281/zenodo.7422506, CC-BY 4.0) and
ne/ne_10m_admin_1.geojson (github.com/nvkelso/natural-earth-vector).
Output: data/ref/crop_region_points.json (committed; read by scripts/_crop_regions.py). Run again when calendars grow.
Also places the tree, ratoon and root crops of data/ref/crop_region_targets.json, which need no calendar.
"""
from __future__ import annotations

import json
import os
from datetime import date

import numpy as np

import build_ew_area_share as A
import _crop_regions as CR
from refresh_ew_weather import EW_POINTS

OUT = os.path.join(A.ROOT, "data", "ref", "crop_region_points.json")
NE = os.path.join(A.CACHE, "ne", "ne_10m_admin_1.geojson")
CLASS = dict(A.CLASS, beans=17, sunflower=9, sugar_beet=13, rapeseed=15)
# Large European producers whose hand-listed rows cover one region per crop: this many further units, largest first,
# leaving out any unit that already holds a listed point of the pair (2026-12-22).
TOP_UP = {("ESP", "wheat"): 2, ("ESP", "barley"): 2, ("DEU", "wheat"): 2, ("DEU", "barley"): 1, ("POL", "wheat"): 1}
REGION_UNITS = 40   # countries with this many admin-1 units (UK, Spain, Italy, Latvia...) are summed by Natural Earth "region"


def _un_codes():
    """ISO3 -> UN numeric code (MIRCA2000 unit code // 1000): Natural Earth ISO_N3 (as build_crop_area.py), then the
    hand list in build_ew_area_share.py, which wins."""
    out = {}
    with open(os.path.join(A.ROOT, "data", "geo", "ne_50m_admin_0_countries.geojson")) as fh:
        for f in json.load(fh)["features"]:
            p = f["properties"]
            try:
                out.setdefault(p["ADM0_A3"], int(p["ISO_N3"]))
            except (KeyError, TypeError, ValueError):
                pass   # NE gives -99 or nothing for a few disputed units; they stay unplaced with that reason
    out.update({"FRA": 250, "NOR": 578, "TWN": 158})
    out.update(A.UN)
    out["SLV"] = 222
    return out


UN = _un_codes()
BOX = 24   # 2 degrees in 5 arc-minute cells


def missing_pairs():
    cals = json.load(open(os.path.join(A.ROOT, "data", "crop_calendars.json")))["data"]
    have = {(p[1], p[2]) for p in EW_POINTS} | {(t[1], t[2]) for t in CR.BASE_REGIONS}
    want = {(iso, crop) for iso, v in cals.items() for crop in v}
    # tree, ratoon and root crops of the target list need no calendar (year-round rule, scripts/_crop_regions.py)
    tg = json.load(open(os.path.join(A.ROOT, "data", "ref", "crop_region_targets.json")))["pairs"]
    want |= {(t["iso"], t["crop"]) for t in tg if t["crop"] in CR.YEAR_ROUND}
    return sorted({p for p in want if p not in have} | set(TOP_UP))


def _units(feats, iso):
    """[(properties, geometry)] of the country: its admin-1 units, or their named regions where the units are too small
    to stand for a growing area (only for countries placed from 2026-12-22 on; earlier rows keep their units)."""
    from shapely.geometry import shape
    from shapely.ops import unary_union
    adm = [(f["properties"], shape(f["geometry"])) for f in feats if f["properties"].get("adm0_a3") == iso]
    if len(adm) < REGION_UNITS or not all(p.get("region") for p, _g in adm):
        return adm
    by = {}
    for p, g in adm:
        by.setdefault(p["region"], []).append(g)
    return [({"name": k, "name_en": k, "region": k}, unary_union(v)) for k, v in sorted(by.items())]


# NOAA lists older or coarser provinces than Natural Earth here: the NOAA province that holds the placed point.
NOAA_ALIAS = {("FRA", "Hauts-de-France"): "Picardie", ("FRA", "Grand Est"): "Lorraine", ("FRA", "Centre-Val de Loire"): "Centre",
              ("FRA", "Nouvelle-Aquitaine"): "Poitou-Charentes", ("FIN", "Southern Ostrobothnia"): "Western Finland",
              ("FIN", "Finland Proper"): "Western Finland"}
UK_NAME = {"East": "East of England", "Eastern": "Eastern Scotland"}   # Natural Earth region -> a name that stands alone


def _noaa(V, nlist, cands):
    """NOAA province name (or '#id' where NOAA's page garbles the accents) for the first matching candidate."""
    clean = {V.fold(v[1].encode("latin-1", "ignore").decode("cp1252", "ignore")): v for v in nlist.values()}
    for cand in cands:
        for alt in str(cand or "").split("|"):
            hit = (nlist.get(V.fold(alt)) or clean.get(V.fold(alt))) if alt.strip() else None
            if hit:
                return hit[1] if hit[1].isprintable() else f"#{hit[0]}"
    return None


def _unit_at(feats, iso, la, lo):
    """Names of the admin-1 unit that holds the point (NOAA knows Hungary's counties, not its regions)."""
    from shapely.geometry import Point, shape
    for f in feats:
        if f["properties"].get("adm0_a3") == iso and shape(f["geometry"]).contains(Point(lo, la)):
            return [f["properties"].get(k) for k in ("name", "name_en", "name_alt")]
    return []


def noaa_for(V, feats, iso, props, la, lo, nlist):
    name = props.get("name_en") or props.get("name")
    if iso == "GBR":
        return "Scotland" if la > 55.8 else "England"
    return _noaa(V, nlist, [props.get(k) for k in ("name", "name_en", "name_alt", "gn_name", "woe_name", "region")]
                 + [NOAA_ALIAS.get((iso, name))]) or _noaa(V, nlist, _unit_at(feats, iso, la, lo))


def main():
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", default="", help="ISO3 codes, comma separated: place new pairs of these countries and keep every other row as it is")
    only = {x for x in ap.parse_args().only.split(",") if x}
    import zipfile
    import shapely
    from shapely.geometry import Point
    import refresh_sat_vegetation as V

    zh = zipfile.ZipFile(os.path.join(A.CACHE, "mirca_harv.zip"))
    zu = zipfile.ZipFile(os.path.join(A.CACHE, "mirca_unit.zip"))
    un = np.where((u := A.asc(zu, "unit_code_grid/unit_code.asc.gz")) > 0, u, 0).astype(np.int64) // 1000
    lat = 90 - (np.arange(2160) + 0.5) / 12.0
    lon = -180 + (np.arange(4320) + 0.5) / 12.0
    feats = [f for f in json.load(open(NE))["features"]]
    cache, nlists, placed, unplaced, list_err = {}, {}, [], [], {}
    old = json.load(open(OUT)) if only else {"rows": [], "unplaced": [], "warnings": []}
    done = {(t["iso"], t["crop"]) for t in old["rows"]}
    for iso, crop in missing_pairs():
        if only and (iso not in only or (iso, crop) in done):
            continue
        if crop not in CLASS or iso not in UN:
            unplaced.append({"iso": iso, "crop": crop, "reason": "no MIRCA2000 crop class (tea has none)" if crop not in CLASS else "no UN country code for MIRCA2000"})
            continue
        cls = CLASS[crop]
        if cls not in cache:
            a = sum(A.asc(zh, f"harvested_area_grids/ANNUAL_AREA_HARVESTED_{k}_CROP{cls}_HA.ASC.gz") for k in ("IRC", "RFC"))
            cache[cls] = np.where(a > 0, a, 0)
        nat = un == UN[iso]
        g = cache[cls] * nat
        tot = float(g.sum())
        if tot <= 0:
            unplaced.append({"iso": iso, "crop": crop, "reason": "MIRCA2000 maps no harvested area of this crop in the country (about 2000)"})
            continue
        ii, jj = np.nonzero(g)
        xs, ys, w = lon[jj], lat[ii], g[ii, jj]
        per = []
        for props, geom in _units(feats, iso):
            m = shapely.contains_xy(geom, xs, ys)
            if m.any():
                per.append((float(w[m].sum()), props, m, geom))
        per.sort(key=lambda t: -t[0])
        if not per:
            unplaced.append({"iso": iso, "crop": crop, "reason": "no admin-1 unit holds the MIRCA2000 area (border or coast cells only)"})
            continue
        # the main producing province; a second one where the first holds under 25% of the national area
        take = per[:2] if per[0][0] / tot < 0.25 and len(per) > 1 else per[:1]
        if (iso, crop) in TOP_UP:
            pts = [(p[4], p[5]) for p in EW_POINTS if p[1:3] == (iso, crop)] + [(t[4], t[5]) for t in CR.BASE_REGIONS if (t[1], t[2]) == (iso, crop)]
            take = [u for u in per if not any(u[3].contains(Point(o, a)) for a, o in pts)][:TOP_UP[(iso, crop)]]
        if iso not in nlists:
            try:
                nlists[iso] = V.province_ids(iso)
            except Exception as e:  # noqa: BLE001 - the row falls back to the country series, which the record says
                print(f"[WARN] {iso}: NOAA province list failed ({type(e).__name__}: {e})")
                nlists[iso] = {}
                list_err[iso] = f"NOAA province list failed: {type(e).__name__}: {str(e)[:120]}"
        for n, (a_ha, props, m, geom) in enumerate(take):
            # point: the area-weighted centre of the province's crop cells, or its densest cell when that centre
            # falls outside the province (crescent-shaped units)
            la, lo = float((ys[m] * w[m]).sum() / a_ha), float((xs[m] * w[m]).sum() / a_ha)
            if not geom.contains(Point(lo, la)):
                k = int(np.argmax(np.where(m, w, -1)))
                la, lo = float(ys[k]), float(xs[k])
            la, lo = round(la, 1), round(lo, 1)
            name = props.get("name_en") or props.get("name")
            noaa = noaa_for(V, feats, iso, props, la, lo, nlists[iso]) if nlists[iso] else None
            name = UK_NAME.get(name, name) if iso == "GBR" else name
            tried = sorted({str(props.get(k)) for k in ("name", "name_en") if props.get(k)})
            noaa_note = None if noaa else (list_err.get(iso) or f"no NOAA province name matches {' / '.join(tried)}; "
                                           "the region reads the country cropland series")
            rid = f"{iso.lower()}-{crop.replace('_', '')}-m" + (str(n + 1) if n else "")
            word = "pulses" if crop == "beans" else crop.replace("_", " ")
            rank = "main" if n == 0 and (iso, crop) not in TOP_UP else "second" if n == 1 and (iso, crop) not in TOP_UP else "further"
            placed.append({"id": rid, "iso": iso, "crop": crop, "area": f"{name} ({rank} MIRCA2000 {word} province)",
                           "lat": la, "lon": lo, "noaa_admin1": noaa, "noaa_note": noaa_note, "admin1_ne": name, "share": round(a_ha / tot, 3),
                           "share_basis": "harvested area in the admin-1 unit, MIRCA2000 (about 2000)",
                           "area_ha_admin1": round(a_ha), "area_ha_country": round(tot), "mirca_class": cls})
            print(f"  {rid:18s} {la:6.1f} {lo:7.1f} share {a_ha / tot:.3f} {name!s:24s} NOAA {noaa}")
    new = {(u["iso"], u["crop"]) for u in unplaced} | {(t["iso"], t["crop"]) for t in placed}
    placed = old["rows"] + placed
    unplaced = [u for u in old["unplaced"] if (u["iso"], u["crop"]) not in new] + unplaced
    tmp = OUT + ".tmp"   # atomic: scripts/_crop_regions.py reads this file at import
    with open(tmp, "w") as fh:
        json.dump({"built": date.today().isoformat(), "method": __doc__.split("Inputs:")[0].strip(), "rows": placed,
                   "unplaced": unplaced, "warnings": sorted(set(old["warnings"]) | {f"{k}: {v}" for k, v in list_err.items()})},
                  fh, indent=1, ensure_ascii=False)
    os.replace(tmp, OUT)
    print(f"[OK] {OUT}: {len(placed)} placed, {len(unplaced)} not placed")
    if list_err:
        # a transient NOAA outage would otherwise be baked into the committed file as unmatched provinces
        raise SystemExit(f"[FAIL] NOAA province lists failed for {sorted(list_err)}; rerun when NOAA answers")


if __name__ == "__main__":
    main()
