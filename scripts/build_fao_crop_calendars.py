#!/usr/bin/env python3
"""Hand-run (network: FAO Crop Calendar API, keyless): fill crop calendars that data/crop_calendars.json lacks from
the FAO Crop Calendar database (https://cropcalendar.apps.fao.org), for the pairs in data/ref/crop_region_targets.json.

FAO publishes sowing and harvest windows per agro-ecological zone (AEZ) and season. Rule, the same for every pair:
take the first season listed for each AEZ (FAO lists the main season first), turn its early-to-late sowing dates and
early-to-late harvest dates into month lists, and keep the pattern most AEZs share. The note names the AEZ count and
the pattern; the source is the API URL for the country. Sessions marked all year are skipped. Existing calendars
(USDA IPAD and others) are never overwritten.

Output: new entries in data/crop_calendars.json (added: date, source_label "FAO Crop Calendar").
Cache: $FOODSHIELD_CACHE/fao_cropcal/<ID>.json.
"""
from __future__ import annotations

import json
import os
import re
from collections import Counter
from datetime import date

from _common import DATA_DIR, http_get

API = "https://api-cropcalendar.apps.fao.org/api/v1/countries/{cid}/cropCalendar?language=en"
COUNTRIES = "https://api-cropcalendar.apps.fao.org/api/v1/countries?language=en"
CACHE = os.path.join(os.environ.get("FOODSHIELD_CACHE", os.path.expanduser("~/.cache/foodshield")), "fao_cropcal")
# FAO crop name -> our crop key (first match wins; the excludes keep sweet corn, buckwheat, sweet potato out)
MATCH = [("corn", r"\bmaize\b|^corn$|\bcorn, ?grain"), ("wheat", r"(?<!buck)wheat"), ("rice", r"\brice\b|paddy"),
         ("sorghum", r"sorghum"), ("millet", r"millet"), ("barley", r"barley"), ("potatoes", r"^(irish )?potato"),
         ("groundnuts", r"groundnut|peanut"), ("soybeans", r"soy"), ("beans", r"^beans?\b|common bean|dry bean"),
         ("cotton", r"cotton")]


def _months(a, b):
    a, b = int(a), int(b)
    out = [a]
    while out[-1] != b and len(out) < 12:
        out.append(out[-1] % 12 + 1)
    return out


def fetch(cid):
    os.makedirs(CACHE, exist_ok=True)
    p = os.path.join(CACHE, f"{cid}.json")
    if os.path.exists(p):
        with open(p) as fh:
            d = json.load(fh)
        if isinstance(d, list):
            return d
    d = http_get(API.format(cid=cid), timeout=60).json()
    if not isinstance(d, list):   # FAO answers an error object for a country without calendars; not cached
        raise ValueError(f"no calendar list ({str(d)[:80]})")
    with open(p + ".tmp", "w") as fh:   # only a real list is cached, atomically
        json.dump(d, fh)
    os.replace(p + ".tmp", p)
    return d


def crop_key(name):
    n = name.lower()
    if re.search(r"sweet|bambara|emmer|barnyard|foxtail", n):   # other crops that share a word with ours
        return None
    for k, pat in MATCH:
        if re.search(pat, n):
            return k
    return None


def main():
    cal_path = DATA_DIR / "crop_calendars.json"
    doc = json.loads(cal_path.read_text())
    cals = doc["data"]
    targets = json.loads((DATA_DIR / "ref" / "crop_region_targets.json").read_text())["pairs"]
    want = {(t["iso"], t["crop"]) for t in targets}
    ids = {c["name"]: c["id"] for c in http_get(COUNTRIES, timeout=60).json()}
    iso2 = json.loads((DATA_DIR / "ref" / "iso2_iso3.json").read_text())
    added, failed = [], {}
    for cname, cid in sorted(ids.items()):
        iso = iso2.get(cid)
        if not iso:
            failed[cid] = f"{cname}: no ISO3 code in data/ref/iso2_iso3.json"
            continue
        try:
            rows = fetch(cid)
        except Exception as e:  # noqa: BLE001 - one country's error must not stop the rest; listed and exit 1 below
            failed[cid] = f"{cname}: {type(e).__name__}: {str(e)[:120]}"
            continue
        pats = {}
        for r in rows:
            k = crop_key(r["crop"]["name"])
            if not k or (iso, k) not in want or k in (cals.get(iso) or {}):
                continue
            ses = [s for s in r.get("sessions") or [] if s.get("all_year") != "yes"]
            if not ses:
                continue
            s = ses[0]
            try:
                pl = _months(s["early_sowing"]["month"], s["later_sowing"]["month"])
                hv = _months(s["early_harvest"]["month"], s["late_harvest"]["month"])
            except (KeyError, TypeError, ValueError):
                continue
            if set(pl) & set(hv):
                continue   # overlapping sowing and harvest (continuous cropping): no season window to read
            if any(z == r["aez"]["name"] for _, _, z, _ in pats.get(k, [])):
                continue   # one vote per zone (FAO lists e.g. bread and durum wheat in the same zone)
            pats.setdefault(k, []).append((tuple(pl), tuple(hv), r["aez"]["name"], r.get("lastUpdated")))
        for k, lst in pats.items():
            cnt = Counter((a, b) for a, b, _, _ in lst)
            (pl, hv), n = cnt.most_common(1)[0]   # ties: FAO's own zone order (the cached answer fixes it)
            tie = sum(1 for v in cnt.values() if v == n) > 1
            if tie:
                print(f"[WARN] {iso}/{k}: FAO zones split evenly between windows; took FAO's first zone's")
            zones = [z for a, b, z, _ in lst if (a, b) == (pl, hv)]
            cals.setdefault(iso, {})[k] = {
                "plant": list(pl), "harvest": list(hv), "added": date.today().isoformat(),
                "source": API.format(cid=cid), "source_label": "FAO Crop Calendar database",
                "note": (f"First season in {n} of {len(lst)} agro-ecological zones FAO lists ({'; '.join(zones[:3])}"
                         f"{'...' if len(zones) > 3 else ''}){'; other zones split evenly, so the first zone FAO lists sets it' if tie else ''}"
                         f"; FAO last updated {lst[0][3]}."),
            }
            added.append(f"{iso}/{k}")
    fao = [(i, k) for i, v in cals.items() for k, e in v.items()
           if isinstance(e, dict) and e.get("source_label") == "FAO Crop Calendar database"]
    doc.setdefault("_meta", {})["notes_2026_12_16"] = (   # recounted from the file, so a rerun keeps it true
        "Added from the FAO Crop Calendar database (scripts/build_fao_crop_calendars.py; most common first-season "
        f"window across FAO's agro-ecological zones): {len(fao)} pairs in {len({i for i, _ in fao})} "
        "countries, for top-3 staples by harvested area and top-15 exporters (data/ref/crop_region_targets.json).")
    tmp = cal_path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(doc, indent=1, ensure_ascii=False) + "\n")
    os.replace(tmp, cal_path)
    print(f"[OK] {len(added)} calendars added: {added}")
    if failed:
        print(f"[WARN] {len(failed)} FAO countries not read: {failed}")
        raise SystemExit(1)


if __name__ == "__main__":
    main()
