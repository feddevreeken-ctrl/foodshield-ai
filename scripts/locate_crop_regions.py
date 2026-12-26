#!/usr/bin/env python3
"""Hand-run (numpy, h5py, shapely; network only for NOAA's province lists): place the crop regions that are not listed by
hand, and measure what share of its country's crop every region stands for.

Method, the same for every crop and country (2026-12-24; it was MIRCA2000, about 2000, before):
  1. Harvested area about 2020 (CROPGRIDS v1.08, scripts/_crop_grid.py) summed by admin-1 unit (Natural Earth 1:10m).
     Where a statistics office gives newer area by province (data/ref/subnational_area.json), that figure is the unit's.
     Where a country has 40 or more units, its named regions are used instead, unless NOAA reports on the units themselves.
  2. The unit with the most area is the region. A second one is added where the first holds under 25% of the country.
     Countries with 1% or more of the world's area of the crop get more: the next largest units, up to MAX_UNITS, until
     the regions hold 60% of the country, each past the third with at least 0.4% of the world's area. A unit that holds a hand-listed
     point of the crop counts as covered.
  3. The point is the area-weighted centre of the unit's crop cells (0.1 degree), or its densest cell when that centre
     falls outside the unit.
  4. The NOAA STAR province of the same name is its vegetation series. No match: the country's cropland series, which the
     satellite record then says. CHIRPS picks its 2.5-degree cell from the point.
Share = the unit's area / the country's area of the crop; regions of one crop in one unit split it, so shares add up.

Which pairs: every calendar in data/crop_calendars.json, and the tree, ratoon and root crops of
data/ref/crop_region_targets.json, which need no calendar.
Output: data/ref/crop_region_points.json and, for the hand-listed rows, data/ref/ew_area_share.json (both committed).
Usage: locate_crop_regions.py [--dry]
"""
from __future__ import annotations

import json
import os
import sys
from collections import Counter, defaultdict
from datetime import date

import numpy as np

import _crop_grid as G
import _crop_regions as CR
import refresh_sat_vegetation as V
from _common import DATA_DIR
from refresh_ew_weather import EW_POINTS, EXTRA_CAL

REF = DATA_DIR / "ref"
REGION_UNITS = 40
WORLD_MIN, UNIT_MIN, COVER, MAX_UNITS = 0.01, 0.004, 0.60, 6

# NOAA lists older or coarser provinces than Natural Earth here: the NOAA province that holds the placed point.
NOAA_ALIAS = {("FRA", "Hauts-de-France"): "Picardie", ("FRA", "Grand Est"): "Lorraine", ("FRA", "Centre-Val de Loire"): "Centre",
              ("FRA", "Nouvelle-Aquitaine"): "Poitou-Charentes", ("FIN", "Southern Ostrobothnia"): "Western Finland",
              ("FIN", "Finland Proper"): "Western Finland"}
UK_NAME = {"East": "East of England", "Eastern": "Eastern Scotland"}   # Natural Earth region -> a name that stands alone


def noaa_lists(isos):
    """ISO3 -> NOAA province list, and the countries whose list failed. Kept for the day: a rerun asks nothing twice."""
    path = os.path.join(G.CACHE, f"noaa_provinces_{date.today():%Y%m%d}.json")
    got = json.load(open(path)) if os.path.exists(path) else {}
    bad = {}
    for iso in sorted(isos):
        if iso not in got:
            try:
                got[iso] = V.province_ids(iso)
            except Exception as e:  # noqa: BLE001 - the row falls back to the country series, which the record says
                bad[iso] = f"NOAA province list failed: {type(e).__name__}: {str(e)[:120]}"
                if iso in NOT_AT_NOAA:   # NOAA has no such country page: not an outage, so do not ask again today
                    got[iso] = {}
    with open(path, "w") as fh:
        json.dump(got, fh)
    return got, bad


def _noaa(nlist, cands):
    """NOAA province name (or '#id' where NOAA's page garbles the accents) for the first matching candidate."""
    clean = {V.fold(v[1].encode("latin-1", "ignore").decode("cp1252", "ignore")): v for v in nlist.values()}
    for cand in cands:
        for alt in str(cand or "").split("|"):
            hit = (nlist.get(V.fold(alt)) or clean.get(V.fold(alt))) if alt.strip() else None
            if hit:
                return hit[1] if hit[1].isprintable() else f"#{hit[0]}"
    return None


NOT_AT_NOAA = {"PYF", "SDS", "SSD", "SYC"}
NAMES = ("name", "name_en", "name_alt", "gn_name", "woe_name")


def units_of(iso, nlist):
    """[(unit name, [feature index], own name candidates)]: admin-1 units, or their named regions (see the method)."""
    adm = [(n, p) for n, (i, p) in enumerate(G.features(), 1) if i == iso]
    if len(adm) >= REGION_UNITS and all(p.get("region") for _n, p in adm):
        own = {m for _n, p in adm if (m := _noaa(nlist, [p.get(k) for k in NAMES]))}
        reg = {m for _n, p in adm if (m := _noaa(nlist, [p["region"]]))}
        if len(own) <= len(reg):
            by = defaultdict(list)
            for n, p in adm:
                by[p["region"]].append(n)
            return [(k, v, [k]) for k, v in sorted(by.items())]
    out = {}   # one entry per name: Natural Earth holds a few units in two features, and a few without a name
    twice = Counter(p.get("name_en") for _n, p in adm)   # Natural Earth calls both Altai units "Altai Republic" in English
    for n, p in adm:
        name = p.get("name_en") if twice[p.get("name_en")] == 1 else p.get("name")
        name = name or p.get("name")
        if name:
            out.setdefault(name, (name, [], [p.get(k) for k in NAMES] + [p.get("region")]))[1].append(n)
    return list(out.values())


def unit_at(la, lo):
    """Raster value at a point; the nearest unit within 0.5 degree where the point itself is on water."""
    u = G.raster()
    i, j = int((90 - la) * 20), int((lo + 180) * 20) % G.NX
    if u[i, j]:
        return int(u[i, j])
    box = u[max(0, i - 10):i + 11, max(0, j - 10):j + 11]
    y, x = np.nonzero(box)
    if not len(y):
        return 0
    k = int(((y - min(i, 10)) ** 2 + (x - min(j, 10)) ** 2).argmin())
    return int(box[y[k], x[k]])


def choose(per, total, world, covered):
    """Names of the units to add, largest first. per: [(ha, name)] sorted down; covered: names that hold a hand-listed point."""
    if not per:
        return []
    if total < WORLD_MIN * world:
        if covered:
            return []
        return [n for _a, n in per[:2 if per[0][0] < 0.25 * total else 1]]
    held, out = sum(a for a, n in per if n in covered), []
    for a, n in per:
        if n in covered:
            continue
        if held >= COVER * total or len(out) + len(covered) >= MAX_UNITS or (a < UNIT_MIN * world and len(out) + len(covered) >= 3):
            break
        out.append(n)
        held += a
    return out


def official(ua, stat, units):
    """Unit areas with a statistics office's figures (data/ref/subnational_area.json) in place of the grid's. A unit takes
    its own figure; a "*region" figure (Natural Earth region) is split over its units as the grid does. Unlisted = none."""
    out = ua.copy()
    for _name, idx, _c in units:
        for n in idx:
            out[n] = 0
    groups = {name: idx for name, idx, _c in units}
    for _name, idx, _c in units:
        for n in idx:
            groups.setdefault("*" + str(G.features()[n - 1][1].get("region")), []).append(n)
    for name, ha in stat["units"].items():
        idx = groups[name]
        grid = sum(ua[n] for n in idx)
        for n in idx:
            out[n] += ha * ua[n] / grid if grid else ha / len(idx)
    return out


def main():
    dry = "--dry" in sys.argv
    cals = json.loads((DATA_DIR / "crop_calendars.json").read_text())["data"]
    targets = json.loads((REF / "crop_region_targets.json").read_text())["pairs"]
    pairs = {(crop, iso) for iso, v in cals.items() for crop in v} | {(t["crop"], t["iso"]) for t in targets if t["crop"] in CR.YEAR_ROUND}
    hand = defaultdict(list)
    for r in [*EW_POINTS, *CR.BASE_REGIONS]:
        hand[(r[2], r[1])].append((r[0], r[4], r[5]))
    stats = json.loads((REF / "subnational_area.json").read_text())["rows"]
    us_state = {(p[2], p[1]) for p in [*EW_POINTS, *CR.BASE_REGIONS] if p[0] in CR.US_AREA}   # states by USDA NASS: no more units
    pairs |= {k for k in hand if k[1] != "USA" and (k[0] in CR.YEAR_ROUND or k in {(c, i) for i, c in EXTRA_CAL})}
    pairs -= CR.SOURCING_PAIRS                               # placed from cited reports (data/ref/sourcing_regions.json)
    lists, bad = noaa_lists({i for _c, i in pairs | set(hand)})
    ras, units, placed, unplaced, shares, odd, gaps = G.raster(), {}, [], [], {}, [], []
    lat, lon = 90 - (np.arange(G.NY) + 0.5) / 20, -180 + (np.arange(G.NX) + 0.5) / 20
    cover = defaultdict(lambda: [0.0, 0.0, 0.0, 0])
    for crop in sorted({c for c, _i in pairs | set(hand)}):
        a = G.area(crop)
        if a is None:
            unplaced += [{"iso": i, "crop": crop, "reason": "no CROPGRIDS map of this crop on file"} for c, i in sorted(pairs) if c == crop]
            continue
        ua, world = G.unit_area(a), float(a.sum())
        for iso in sorted({i for c, i in pairs | set(hand) if c == crop}):
            if iso not in units:
                units[iso] = units_of(iso, lists.get(iso, {}))
            stat = stats.get(f"{iso}|{crop}")
            va = official(ua, stat, units[iso]) if stat else ua
            src = {"share_basis": f"{stat.get('measure', 'harvested')} area {stat['year']}, {stat['source']}", "share_source": f"{stat['source']}, {stat['year']} ({stat['url']}). Area, not production."} if stat else {}
            per = sorted(((float(sum(va[n] for n in idx)), name) for name, idx, _c in units[iso]), reverse=True)
            total = sum(x for x, _n in per)
            of = {n: name for name, idx, _c in units[iso] for n in idx}
            here = {rid: of.get(unit_at(la, lo)) for rid, la, lo in hand.get((crop, iso), [])}
            if total <= 0:
                if (crop, iso) in pairs and not here:
                    unplaced.append({"iso": iso, "crop": crop, "reason": "CROPGRIDS maps no harvested area of this crop in the country (about 2020)"})
                continue
            size, same = {n: x for x, n in per}, Counter(here.values())
            for rid, name in here.items():
                s = size.get(name, 0) / total
                shares[rid] = {"share": round(s / same[name], 3) if name else None, "iso": iso, "crop": crop, "unit": name, "area_ha_unit": round(size.get(name, 0)),
                               "area_ha_country": round(total), **src}
                if s < 0.02:
                    odd.append(f"{rid} in {name}: {100 * s:.1f}% of the country; largest is {per[0][1]} {100 * per[0][0] / total:.0f}%")
            add = [] if (crop, iso) in us_state or (crop, iso) not in pairs else choose([p for p in per if p[0] > 0], total, world, set(here.values()) - {None})
            c = cover[crop]
            c[0] += total
            c[1] += sum(size[n] for n in set(here.values()) - {None})
            c[2] += sum(size[n] for n in add)
            c[3] += len(add)
            gap = total - sum(size[n] for n in (set(here.values()) - {None}) | set(add))
            gaps.append((gap / world, f"{crop} {iso}: {100 * total / world:.0f}% of the world, {100 - 100 * gap / total:.0f}% watched by {len(here)} + {len(add)} regions"))
            for k, name in enumerate(add):
                idx, cands = next((i, cc) for nm, i, cc in units[iso] if nm == name)
                y, x = G.cells(idx)
                w = a[y, x] if a[y, x].any() else np.ones(len(y))   # official area where the grid has none: the unit's middle
                la, lo = float((lat[y] * w).sum() / w.sum()), float((lon[x] * w).sum() / w.sum())
                if ras[int((90 - la) * 20), int((lo + 180) * 20) % G.NX] not in idx:
                    m = int(w.argmax())
                    la, lo = float(lat[y[m]]), float(lon[x[m]])
                la, lo = round(la, 1), round(lo, 1)
                nl = lists.get(iso, {})
                if iso == "GBR":
                    noaa, shown = "Scotland" if la > 55.8 else "England", UK_NAME.get(name, name)
                else:
                    at = unit_at(la, lo)
                    noaa, shown = _noaa(nl, cands + [NOAA_ALIAS.get((iso, name))] + ([G.features()[at - 1][1].get(q) for q in NAMES] if at else [])), name
                rank = "main" if k == 0 and not here else "further"
                placed.append({"id": f"{iso.lower()}-{crop.replace('_', '')}-m{k + 1 if k else ''}", "iso": iso, "crop": crop,
                               "area": f"{shown} ({rank} {crop.replace('_', ' ')} province)", "lat": la, "lon": lo,
                               "noaa_admin1": noaa, "noaa_note": None if noaa else bad.get(iso) or f"no NOAA province name matches {shown}; the region reads the country cropland series",
                               "admin1_ne": shown, "share": round(size[name] / total, 3), "area_ha_admin1": round(size[name]), "area_ha_country": round(total), **src})
    print("crop          countries' area watched: by hand + placed")
    for crop, (t, h, p, n) in sorted(cover.items(), key=lambda q: -q[1][0]):
        print(f"  {crop:15s}{t / 1e6:7.1f} Mha {100 * h / t:4.0f}% + {100 * p / t:3.0f}%  {n} placed")
    print(len(placed), "placed,", len(unplaced), "not placed; hand-listed points in a unit with under 2% of the crop:")
    print("  " + "\n  ".join(odd))
    print("largest areas still unwatched:\n  " + "\n  ".join(t for _g, t in sorted(gaps, reverse=True)[:45]))
    if bad:
        # a transient NOAA outage would otherwise be baked into the committed file as unmatched provinces
        print(f"[WARN] NOAA province lists failed for {sorted(bad)}")
    if dry:
        return
    method = __doc__.split("Usage:")[0].strip()
    for name, doc in (("crop_region_points.json", {"built": date.today().isoformat(), "method": method, "source": G.SOURCE, "rows": placed,
                                                   "unplaced": unplaced, "warnings": [f"{k}: {v}" for k, v in sorted(bad.items())]}),
                      ("ew_area_share.json", {"built": date.today().isoformat(), "source": G.SOURCE, "basis": "harvested area in the admin-1 unit, about 2020", "rows": shares})):
        tmp = REF / (name + ".tmp")   # atomic: scripts/_crop_regions.py reads these at import
        tmp.write_text(json.dumps(doc, indent=1, ensure_ascii=False))
        os.replace(tmp, REF / name)


if __name__ == "__main__":
    main()
