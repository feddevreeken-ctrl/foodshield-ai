#!/usr/bin/env python3
"""build_trade_risk.py - which trade starts at a harvest in trouble, and who depends on it (data/trade_risk.json).

Joins files the scheduled run already keeps, no network:
  crop_signals.json     crop regions at Warning or Alert, with their share of the national crop area
  _trade_sources.py     who bought from whom: the newest declaration, UN Comtrade or the FAOSTAT trade matrix (the reader Crop signals uses)
  usda_psd*.json        this season's use and imports, to say how much of a crop a buyer has to import

A buyer is listed for a seller when it took at least MIN_BUY % of its imports of the crop there. `use_pct` is import share of use times
the seller's share of those imports: calculated, and only where USDA covers the buyer. `lean` lists, per crop, the countries that get at least half of what they use from one seller, flagged or not. `season` is USDA's world
trade for the running season, because the trade matrix is about two years behind.

Rows where a large seller is missing are left out (`share`), because every other share in them is too high.

A flag is a chance of a poor harvest, so a route
here is at risk, not lost. Sellers with no exports of the crop are left out: their trouble stays at home (listed in `at_home`).
"""
from __future__ import annotations

import json

import _trade_sources as TS
from _common import DATA_DIR, keep_last_good, write_json

OUT = "trade_risk.json"
STEP = {"warning": 3, "alert": 4}
MIN_BUY, MIN_USE, MIN_T, MIN_SOLD = 10, 5, 1000, 20000
MIN_LEAN_T, LEAN = 10000, 50      # "leans on one seller": at least half of what it uses, and 10,000 MT a year
# crop region name -> trade matrix name, USDA name; only where the traded good is the crop itself or its first product
TRADE = {"maize": ("maize", "corn"), "wheat": ("wheat", "wheat"), "rice": ("rice", "rice"), "soybeans": ("soybeans", "soybeans"), "barley": ("barley", "barley"),
         "sorghum": ("sorghum", "sorghum"), "millet": ("millet", "millet"), "palm_oil": ("palmoil", "palm_oil"), "sugarcane": ("sugar", "sugar"), "sugar_beet": ("sugar", "sugar"),
         "cocoa": ("cocoa", None), "coffee": ("coffee", None), "tea": ("tea", None), "bananas": ("bananas", None), "potatoes": ("potatoes", None), "groundnuts": ("groundnuts", None),
         "cassava": ("cassava", None), "apples": ("apples", None), "pears": ("pears", None), "strawberries": ("strawberries", None), "mangoes": ("mangoes", None),
         "pineapples": ("pineapples", None), "coconuts": ("coconuts", None), "dates": ("dates", None), "cashews": ("cashews", None), "grapefruit": ("grapefruit", None),
         "lemons_limes": ("lemons_limes", None)}


def sellers(regions):
    """{(iso, trade key): the flagged regions of that harvest}; sugarcane and beet are one good."""
    out = {}
    for r in regions:
        key = TRADE.get(r["crop"])
        if not key:
            continue
        s = out.setdefault((r["iso"], key[0]), {"crop": r["crop"], "psd": key[1], "regions": 0, "flagged": [], "level": None, "area_pct": 0.0, "area_known": True})
        s["regions"] += 1
        if r["level"] in STEP:
            s["flagged"].append(r["id"])
            s["level"] = max(filter(None, (s["level"], r["level"])), key=STEP.get)
            if r.get("share_of_national") is None:
                s["area_known"] = False
            else:
                s["area_pct"] += float(r["share_of_national"])
    return {k: v for k, v in out.items() if v["flagged"]}


def import_need(psd, iso, crop):
    """Imports as a share of what the country uses this season (USDA), or None."""
    b = ((psd.get(iso) or {}).get(crop) or {}) if crop else {}
    use, imp = b.get("consumption_kt"), b.get("imports_kt")
    if b.get("quality_flag") == "stale" or not use or imp is None:
        return None
    return min(100.0, 100.0 * float(imp) / float(use))


def share(book, buyer, key):
    """The buyer's newest usable import row, or None: not when a large seller is known to be missing from it, nor when it holds under half of
    the imports USDA counts (Sudan's wheat: 66,000 MT on record against some two million)."""
    row = book.partners(buyer, key, "imp")
    return row if row and row["t"] and not row["missing"] and not row["thin"] else None


def buyers(iso, key, crop, book, psd):
    out = []
    for b in book.tm:
        row = share(book, b, key) if b != iso else None
        p = next((q for q in row["partners"] if q["iso"] == iso), None) if row else None
        if not p or p["t"] < MIN_T or 100 * p["t"] / row["t"] < MIN_BUY:
            continue
        pct, need = 100 * p["t"] / row["t"], import_need(psd, b, crop)
        if need is not None and need * pct / 100 < MIN_USE:
            continue      # it hardly imports the crop
        out.append({"iso": b, "t": round(p["t"]), "share_pct": round(pct), "use_pct": None if need is None else round(need * pct / 100), "year": row["year"], "source": row["source"], "basis": row["basis"]})
    return sorted(out, key=lambda x: (-(x["use_pct"] if x["use_pct"] is not None else 0), -x["t"]))      # no figure of use: the largest buyers first


def lean(key, crop, book, psd):
    """Countries that get at least half of all they use of this crop from one seller."""
    out = []
    for b in book.tm:
        row, need = share(book, b, key), import_need(psd, b, crop)
        p = max((row or {}).get("partners") or [], key=lambda q: q["t"], default=None)
        pct = 100 * p["t"] / row["t"] if p else 0
        if need is None or not p or p["t"] < MIN_LEAN_T or need * pct / 100 < LEAN:
            continue
        out.append({"iso": b, "from": p["iso"], "t": round(p["t"]), "share_pct": round(pct), "use_pct": round(need * pct / 100), "year": row["year"], "source": row["source"]})
    return sorted(out, key=lambda x: (-x["use_pct"], -x["t"]))


def season(world, crop):
    """USDA's world exports of the running season and the one before, in 1000 MT."""
    w = (world.get({"corn": "maize"}.get(crop, crop)) or {}) if crop else {}
    y = w.get("current_my")
    now, was = ((w.get("years") or {}).get(str(n)) or {} for n in (y, (y or 0) - 1))
    return {"year": f"{y}/{str(y + 1)[2:]}", "kt": round(now["exports"]), "before_kt": round(was["exports"])} if now.get("exports") and was.get("exports") else None


def build(regions, book, psd):
    rows, home = [], []
    for (iso, key), s in sellers(regions).items():
        sold = book.total(iso, key, "exp") or {}
        row = {"iso": iso, "key": key, "crop": s["crop"], "level": s["level"], "flagged": s["flagged"], "regions": s["regions"], "area_pct": round(min(100.0, s["area_pct"])) if s["area_known"] else None}
        if (sold.get("t") or 0) < MIN_SOLD:
            home.append(row)
            continue
        row.update(sold_t=round(sold["t"]), world_pct=sold.get("world_pct"), season=sold.get("season"), year=sold.get("year"), source=sold["source"], buyers=buyers(iso, key, s["psd"], book, psd))
        rows.append(row)
    rows.sort(key=lambda r: (-((r["world_pct"] or 0) * (r["area_pct"] or 0)), r["iso"]))
    return rows, home


def main():
    try:
        load = lambda n: json.loads((DATA_DIR / n).read_text())["data"]     # noqa: E731
        regions, trade = load("crop_signals.json")["regions"], load("trade_matrix.json")
        main_, more = load("usda_psd.json"), load("usda_psd_more.json")
        matrix = TS.load_matrix_countries(DATA_DIR / "tm")
        ct = {"imp": load("comtrade_imports.json"), "exp": load("comtrade_exports.json")}
    except (OSError, KeyError, ValueError) as e:
        keep_last_good(OUT, f"an input is unreadable: {type(e).__name__}: {e}")
    try:
        world = json.loads((DATA_DIR / "ref" / "market_psd_world.json").read_text())["crops"]
    except (OSError, KeyError, ValueError) as e:
        world = {}
        print(f"[WARN] trade_risk: no season totals: {type(e).__name__}: {e}")
    if len(regions) < 1000 or len(matrix) < 150:
        keep_last_good(OUT, f"inputs too small: {len(regions)} regions, {len(matrix)} countries")
    book = TS.Trade(matrix, ct, {"main": main_, "more": more}, trade.get("commodities", trade), world)
    psd = {i: {**(main_.get(i) or {}), **(more.get(i) or {})} for i in {*main_, *more}}
    rows, home = build(regions, book, psd)
    write_json(OUT, {"sellers": rows, "at_home": home, "lean": {k: v for k, c in dict(TRADE.values()).items() for v in [lean(k, c, book, psd)] if v},
                     "season": {k: v for k, c in dict(TRADE.values()).items() for v in [season(world, c)] if v}, "min_buy_pct": MIN_BUY},
               source="UN Comtrade and FAOSTAT Detailed Trade Matrix; crop levels: FoodShield; use and imports this season: USDA PSD",
               notes="Each buyer row carries its own year and source. A flag is a raised chance of a poor harvest, so these routes are at risk, not lost.", compact=True)
    print(f"[OK] trade_risk: {len(rows)} sellers with a harvest at Warning or Alert, {sum(len(r['buyers']) for r in rows)} buyer links, {len(home)} harvests that are not exported")


if __name__ == "__main__":
    main()
