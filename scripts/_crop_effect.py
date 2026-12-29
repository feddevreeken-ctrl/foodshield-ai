"""_crop_effect.py - what a crop warning means for supply. No network; the past link itself is fitted by
scripts/build_crop_effects.py (monthly, data/ref/crop_effects.json) and joined to today's reading here.

Season index: NOAA VHI (vegetation health, 0-100) of the country's watched regions for the crop, averaged over the months
the crop grows and weighted by crop area. The same function gives the index of every past season and of this one, up to the
same month, so like is compared with like.
"""
from __future__ import annotations

from datetime import date, timedelta

MIN_WEEKS = 0.6   # share of the window's weeks that need a reading


def grow_months(cal, months_between):
    """Months between planting and harvest without winter dormancy; all year for tree and ratoon crops."""
    if cal.get("perennial") or not cal.get("plant"):
        return list(range(1, 13))
    mid = months_between(cal["plant"][-1], cal["harvest"][0])
    core = [m for m in mid[1:-1] if m not in (cal.get("dormant") or [])]
    return core or [m for m in mid if m not in cal["harvest"]] or [cal["plant"][-1]]


def harvest_year(cal, today):
    """The harvest year the standing (or next) crop counts for. FAOSTAT books a crop in the year its harvest starts."""
    if cal.get("perennial") or not cal.get("plant"):
        return today.year
    h = cal["harvest"][0]
    if today.month in cal["harvest"]:
        return today.year if today.month >= h else today.year - 1      # January of a Nov-Jan harvest: the crop that began in November
    return today.year if today.month < h else today.year + 1


def _month(year, week):
    return (date(year, 1, 1) + timedelta(days=(week - 1) * 7 + 3)).month


def by_month(rows):
    """{(year, month): [VHI, ...]} of one series ([year, week, vci, tci, vhi])."""
    out = {}
    for y, w, _vci, _tci, vhi in rows:
        if vhi is not None:
            out.setdefault((y, _month(y, w)), []).append(vhi)
    return out


def season_index(series, months, h_first, year, upto=None):
    """Weighted mean VHI of the season harvested in `year`, up to month `upto` (None = whole season), or None.
    series = [(by_month dict, weight)]."""
    use = months[: months.index(upto) + 1] if upto in months else months
    tot = wt = 0.0
    for bm, w in series:
        got = [v for m in use for v in bm.get((year if m <= h_first else year - 1, m), [])]
        if len(got) < MIN_WEEKS * 4.3 * len(use) and not (upto is not None and len(got) >= 3 and len(use) == 1):
            continue
        tot, wt = tot + w * sum(got) / len(got), wt + w
    full = sum(w for _bm, w in series)
    return tot / wt if wt and wt >= 0.5 * full else None


# ---- the effect object every tab shows (2026-12-24): harvest, volume, timing, buyers, routes, price ----

ROUTE_CROP = {"wheat": "wheat", "corn": "maize", "rice": "rice", "soybeans": "soybeans"}   # crops with importer shares per route on file
PORTWATCH = {"turkish_straits": "bosporus", "black_sea_ports": "kerch"}
# a passage counts only for crops that sail through it: Black Sea origins, the Sea of Azov, US Gulf grain to Asia, and
# every origin into the Persian Gulf. Other passages have no importer share on file.
ORIGIN = {"turkish_straits": {"RUS", "UKR", "ROU", "BGR", "KAZ", "MDA", "GEO"}, "black_sea_ports": {"RUS"}, "panama": {"USA"}, "hormuz": None}
PRODUCT = {"sugarcane": "sugar", "sugar_beet": "sugar", "palm_oil": "palm oil"}          # what is traded, where it is not the crop itself
# crop -> product of the trade matrix, and what that product covers when it is wider or narrower than the crop
TRADE = {"corn": ("maize", None), "wheat": ("wheat", None), "rice": ("rice", None), "soybeans": ("soybeans", None),
         "barley": ("barley", None), "sorghum": ("sorghum", None), "millet": ("millet", None), "palm_oil": ("palmoil", "palm oil"),
         "sugarcane": ("sugar", "sugar"), "coffee": ("coffee", None), "cocoa": ("cocoa", None), "tea": ("tea", None),
         "bananas": ("bananas", None), "potatoes": ("potatoes", None), "groundnuts": ("groundnuts", None), "cassava": ("cassava", None),
         "sunflower": ("sunoil", "sunflower oil"), "rapeseed": ("rapeoil", "rapeseed oil"), "oranges": ("citrus", "all citrus fruit"),
         **{c: (c, None) for c in ("apples", "pears", "strawberries", "lemons_limes", "grapefruit", "mangoes", "pineapples", "coconuts", "cashews", "dates")},
         **{c: ("pulses", "all pulses") for c in ("beans", "peas", "chickpeas", "lentils", "cowpeas")}}
GROWN = {"palm_oil": "oil palm fruit", "sugarcane": "cane", "sugar_beet": "beet"}        # what the harvest figure weighs
SIDE_WORD = {"dry": "dry", "wet": "wet", "hot": "hot", "cold": "cold"}


FOOD = {"wheat", "maize", "rice", "soybeans", "barley", "sorghum", "millet", "palmoil", "sugar", "sunoil", "rapeoil", "potatoes", "cassava", "groundnuts"}
MIN_IMPORTS_T = 200_000   # below this a share says little about a country's food


MAX_BLIND = 20            # % of the basket in rows that miss a large silent exporter: above this the share is not known


def exposed(country_crops, imports_of, ipc=None, limit=25):
    """(ranked, unknown). ranked: countries by the share of their staple imports that comes from flagged fields: tonnes from
    each supplier times the part of that supplier's crop area that is flagged. The partner list holds the largest suppliers,
    so this is a floor. unknown: countries where more than MAX_BLIND % of the basket is an exporters' count that leaves out a
    large exporter (Russia, Vietnam) or covers under half of USDA's figure: their total and their shares are not known, so they are named and not ranked.
    Pulses are left out: trade lists them as one product, the crop monitor as five."""
    flag = {}
    for iso, rows in country_crops.items():
        for x in rows:
            key, sh = (TRADE.get("corn" if x["crop"] == "maize" else x["crop"]) or [None])[0], (x.get("effect") or {}).get("flagged_share_pct")
            if key in FOOD and sh and x["level"] in ("watch", "monitor", "warning", "alert"):
                flag[iso, key] = (sh, x["level"], x["crop"])
    out, unknown = [], []
    for iso, imp in imports_of.items():
        basket = {k: v for k, v in imp.items() if k in FOOD and v.get("t")}
        total, links = sum(v["t"] for v in basket.values()), []
        if total < MIN_IMPORTS_T:
            continue
        # a row that misses a seller, or covers under half of what USDA counts, weighs as much as USDA says it should
        size = {k: max(v["t"], v.get("ref_t") or 0) if v.get("thin") or v.get("missing") else v["t"] for k, v in basket.items()}
        blind = {k: v for k, v in basket.items() if v.get("missing") or v.get("thin")}
        if 100 * sum(size[k] for k in blind) > MAX_BLIND * sum(size.values()):
            unknown.append({"iso": iso, "at_least_t": round(total), "missing": sorted({m for v in blind.values() for m in v.get("missing") or []}), "crops": sorted(blind)})
            continue
        for k, v in basket.items():
            for p in v.get("partners") or []:
                f = flag.get((p["iso"], k))
                if f and p["iso"] != iso:
                    links.append({"from": p["iso"], "crop": f[2], "key": k, "level": f[1], "t": round(p["t"]), "need_pct": None if v.get("missing") or v.get("thin") else p["share_pct"],
                                  "area_pct": f[0], "exposed_t": round(p["t"] * f[0] / 100), "year": v["year"]})
        t = sum(x["exposed_t"] for x in links)
        if t:
            links.sort(key=lambda x: -x["exposed_t"])
            i = (ipc or {}).get(iso) or {}
            out.append({"iso": iso, "imports_t": round(total), "exposed_t": t, "exposed_pct": round(100 * t / total, 1), "links": links[:3], "n_links": len(links),
                        "years": sorted({v["year"] for v in basket.values() if v.get("year")}), "declared": all(v.get("basis") != "mirror" for v in basket.values()),
                        "ipc_people": i.get("phase3plus_count"), "ipc_period": i.get("period"),
                        "ipc_partial_pct": round(100 * i["analysis_coverage_ratio"]) if i.get("count_scope") == "partial" else None})
    return sorted(out, key=lambda x: -x["exposed_pct"])[:limit], sorted(unknown, key=lambda x: -x["at_least_t"])


def mt(t):
    """Tonnes as text: 34.4 million MT, 820,000 MT."""
    return f"{t / 1e6:.1f} million MT" if t >= 999_500 else f"{round(t, -3 if t >= 10_000 else -2):,.0f} MT"


def when(x):
    """The period and standing of a trade total: "in season 2026/27 (USDA forecast)" or "in 2024"."""
    return f"in season {x['season']} (USDA {x['kind']})" if x.get("season") else f"in {x['total_year']}"


def season_now(ref, cal, vcache, today, months_cache):
    """This season's greenness against the line under which the weakest fifth of past seasons lay, up to the last full month."""
    if not ref.get("series"):
        return None
    series = [(months_cache.setdefault(k, by_month((vcache.get(k) or {}).get("rows") or [])), w) for k, w in ref["series"]]
    months, h1 = ref["months"], ref["harvest_first"]
    year = harvest_year(cal, today)
    done = [m for m in months if ((year if m <= h1 else year - 1), m) < (today.year, today.month)]
    if not done:
        return None
    upto = done[-1]
    cut = ref.get("link") if upto == months[-1] else (ref.get("cut") or {}).get(str(upto))
    idx = season_index(series, months, h1, year, None if upto == months[-1] else upto)
    if idx is None or not cut:
        return None
    return {"index": round(idx, 1), "line": cut["threshold"], "weak": idx <= cut["threshold"], "upto": f"{year if upto <= h1 else year - 1}-{upto:02d}", "harvest_year": year}


def routes(iso, crop, buyers, flows, watch):
    """Sea passages a buyer of this crop depends on (importer shares on file) with this month's ship counts."""
    com, out = ROUTE_CROP.get(crop), []
    for cid, c in (flows or {}).items():
        if cid not in ORIGIN or ORIGIN[cid] and iso not in ORIGIN[cid]:
            continue
        hit = [{"iso": e["iso"], "share_pct": round(e["share_of_imports_pct"])} for e in c.get("exposed") or []
               if com and e.get("commodity") == com and e.get("share_of_imports_pct") and e["iso"] in buyers]
        w = (watch or {}).get(PORTWATCH.get(cid, cid)) or {}
        if hit and w:
            out.append({"id": cid, "name": w.get("name"), "status": w.get("status"), "dry_bulk_pct": (w.get("yoy") or {}).get("dry_bulk_pct"),
                        "to": w.get("latest_date"), "buyers": sorted(hit, key=lambda x: -x["share_pct"])[:4]})
    return out


def effect(crop, ref, now, flagged_share, sells, buys, driver, price, rts, names, timing, warned_share=0):
    """One country and crop. Every figure is measured or published except `flagged_t`, which is output times area share.
    sells, buys: _trade_sources.Trade.exports() and .imports() of the traded product."""
    ref = ref or {}
    ln, out, export_share = ref.get("link") or {}, ref.get("output"), (sells or {}).get("world_pct")
    e = {"harvest": None, "record": None, "season": now, "output": out, "price": price, "routes": rts, "timing": timing}
    if ln:
        e["harvest"] = {k: ln.get(k) for k in ("linked", "low_n", "below", "mean_pct", "min_pct", "max_pct", "years", "q")}
        # The link was fitted on weak plants (greenness). Wet, flood and cold only count through plants that then stay weak;
        # rain on a ripe crop costs quality, which this record does not measure.
        side, st = (driver or {}).get("side"), (driver or {}).get("stage_label")
        e["harvest"]["fits"] = ("no" if side in ("wet", "flood") and st in ("grain fill", "harvest", "the last months before harvest")
                                else "if_weak" if side in ("wet", "flood", "cold") else "yes")
    t = (driver or {}).get("tested")
    if t and t.get("harmful"):
        e["record"] = {**t, "stage_label": driver["stage_label"]}
    if out and flagged_share:
        e["flagged_t"], e["flagged_share_pct"] = round(out["t"] * min(flagged_share, 100) / 100), round(min(flagged_share, 100))
        e["flagged_world_pct"] = round(out["world_pct"] * min(flagged_share, 100) / 100, 2)
    named = lambda top: [{**p, "name": names.get(p["iso"]) or p["iso"]} for p in top]
    if sells:
        e["exports"] = {**sells, "top": named(sells["top"])}
        e["stake"] = round((export_share or 0) * min(flagged_share or 0, 100) / 100, 2)   # % of world exports from flagged areas: sort key only
        if warned_share:   # exports times the crop area at Raised risk or higher: what is exposed, not a loss
            w = min(warned_share, 100) / 100
            e["at_stake"] = {"t": round(sells["t"] * w), "world_pct": round((export_share or 0) * w, 2), "area_pct": round(100 * w)}
    if buys:
        e["imports"] = {**buys, "top": named(buys["top"]), "missing_names": [names.get(m) or m for m in buys["missing"]]}
    # sentences
    if ln.get("linked") and e["harvest"]["fits"] == "no":
        h = "Rain this late mostly costs quality. The harvest record here measures weak plants, not late rain, so no loss is estimated."
    elif ln.get("linked"):
        n, b, m = ln["low_n"], ln["below"], abs(round(ln["mean_pct"]))
        past = f"{b} of the {n} weakest seasons since {ln['years'][0]} ended below trend, {m}% on average"
        if now and now["weak"]:
            h = f"This season ranks among the weakest fifth so far. {past[0].upper() + past[1:]}."
        elif now:
            h = f"Nationally the season is not among the weakest fifth so far. For scale: {past}."
        else:
            h = f"Too early to rank this season. For scale: {past}."
        if e["harvest"]["fits"] == "if_weak":
            h = "This counts only if the plants stay weak. " + h
    elif ln:
        h = "No proven link between weak seasons and the national harvest here, so no loss is estimated."
    else:
        h = "Too few official harvest figures to test what a weak season costs here."
    if e["record"]:
        t = e["record"]
        h += (f" In {t['countries']} countries, {t['cases']} seasons with a {t['side']} {t['stage_label']} ended {abs(t['mean_pct']):.0f}% below trend on average."
              if t["mean_pct"] <= -1 else "")
    e["product"], e["grown"] = PRODUCT.get(crop), GROWN.get(crop)
    say = {"harvest": h}
    if e.get("exports"):
        x = e["exports"]
        say["trade"] = (f"{'Exports' if x['season'] else 'Exported'} {mt(x['t'])}{' of ' + PRODUCT[crop] if crop in PRODUCT else ''} {when(x)}"
                        + (f", {export_share:.0f}% of world exports" if export_share and export_share >= 1 else "") + "."
                        + (f" {'Buyers that filed' if x['buyers_partial'] else 'Main buyers'} in {x['year']}: " + ", ".join(
                            f"{b['name']}" + ("" if x["buyers_partial"] else f" {b['share_pct']:.0f}%") + (f" ({min(b['need_pct'], 100):.0f}% of its imports{' in ' + str(b['need_year']) if b.get('need_year') and b['need_year'] != x['year'] else ''})" if b.get("need_pct") else "")
                            for b in x["top"][:3]) + "." if x["top"] else ""))
    elif out and crop not in TRADE:
        say["trade"] = f"Grows {mt(out['t'])}{' of ' + GROWN[crop] if crop in GROWN else ''} a year ({out['world_pct']:.1f}% of the world). Its trade is not in our trade file."
    elif out:
        say["trade"] = f"Grows {mt(out['t'])}{' of ' + GROWN[crop] if crop in GROWN else ''} a year and exports little of it: a loss means more imports."
    bad = [r for r in rts or [] if r["status"] != "normal"]
    if bad:
        say["shipping"] = " ".join(f"{r['name']}: dry-bulk ships {r['dry_bulk_pct']:+.0f}% on a year ago ({r['status']}); it carries {r['buyers'][0]['share_pct']}% of "
                                   f"the imports of {names.get(r['buyers'][0]['iso']) or r['buyers'][0]['iso']}." for r in bad if r["dry_bulk_pct"] is not None).replace("  ", " ")
    e["say"] = say
    return e
