"""_trade_sources.py - which trade figure to show for a country and crop: the newest official one, with its limits said.
No network; read by build_crop_signals.py. (2026-12-26: "Algeria bought 783,000 MT of barley in 2024" was the sum of what
nine exporters declared, with Russia, which declares nothing, left out, while USDA's current season was already on file.)

Totals     USDA PSD, current marketing season and the one before (usda_psd.json, usda_psd_more.json). The newest season is
           a forecast, the one before an estimate. FAOSTAT or Comtrade totals only where PSD has no row.
Partners   the importer's (or exporter's) own declaration, newest year: UN Comtrade where it filed a later year than the
           FAOSTAT matrix has, or where the matrix has no declaration of it at all; else the FAOSTAT matrix.
Limits     basis "mirror": the importer declared nothing, so the row is the sum of what exporters declared. `missing` names
           the large exporters that declare nothing either: their sales are not in the row, so its total is a lower bound
           and a partner's share of it is not a share of the imports.
           thin: the declared tonnes are under half of USDA's figure, so the shares do not describe the imports.
One row holds one source and one year. A season total and the partner list beside it carry their own periods.
"""
from __future__ import annotations

import json

# product of the trade matrix -> (PSD file, PSD commodity). Oils pressed from seed and groundnuts (in shell in PSD) are not
# on one basis with the matrix, or not in the file, and stay on FAOSTAT.
PSD = {"maize": ("main", "corn"), "wheat": ("main", "wheat"), "rice": ("main", "rice"), "soybeans": ("main", "soybeans"),
       "barley": ("main", "barley"), "sorghum": ("main", "sorghum"), "millet": ("main", "millet"),
       "palmoil": ("more", "palm_oil"), "sugar": ("more", "sugar"), "coffee": ("more", "coffee")}
COMTRADE = {"palmoil": "palm_oil", "sunoil": "sunflower_oil", "rapeoil": "rapeseed_oil"}   # where Comtrade's key differs
WORLD = {"palmoil": "palm_oil"}                                                            # key in market_psd_world.json
THIN = 0.5
MIN_WORLD_T = 100_000         # a world total below this gives no meaningful share
SIDE = {"imp": ("imports_kt", "top_suppliers"), "exp": ("exports_kt", "top_destinations")}


def season(my):
    return f"{my}/{(my + 1) % 100:02d}"


def psd_total(iso, product, side, psd, world=None):
    """{t, season, kind, source, before, world_pct, harvest_t} from USDA PSD, or None. psd = {"main": data, "more": data}."""
    if product not in PSD:
        return None
    book, key = PSD[product]
    rows, field = {i: c[key] for i, c in (psd.get(book) or {}).items() if key in c}, SIDE[side][0]
    r = rows.get(iso) or {}
    newest = max((x.get("year") or 0 for x in rows.values()), default=0)
    if r.get("year") != newest or r.get("quality_flag") == "stale" or r.get("_year_" + field, newest) != newest or not r.get(field):
        return None
    out = {"t": round(r[field] * 1000), "season": season(newest), "kind": "forecast", "source": "USDA PSD"}
    if r.get(field + "_prev") is not None and r.get(f"_year_{field}_prev") == newest - 1:
        out["before"] = {"t": round(r[field + "_prev"] * 1000), "season": season(newest - 1), "kind": "estimate"}
    if r.get("production_kt") and r.get("_year_production_kt", newest) == newest:
        out["harvest_t"] = round(r["production_kt"] * 1000)
    if side == "exp":
        w = (((world or {}).get(WORLD.get(product, product)) or {}).get("years") or {}).get(str(newest)) or {}
        total = w.get("exports") or sum(x.get(field) or 0 for x in rows.values() if x.get("year") == newest)
        out["world_pct"] = round(100 * r[field] / total, 1) if total * 1000 >= MIN_WORLD_T else None
    return out


def from_matrix(tm, iso, product, side):
    """A row of data/tm/<ISO>.json in the common shape, or None."""
    m = ((tm.get(iso) or {}).get(side) or {}).get(product)
    if not m or not m.get("t"):
        return None
    ps = m.get("partners") or []
    mirror = side == "imp" and bool(ps) and not m.get("declared", any(p.get("basis") != "mirror" for p in ps))
    return {"t": m["t"], "year": m.get("year"), "source": "FAOSTAT", "basis": "mirror" if mirror else "reported",
            "missing": list(m.get("mix_incomplete") or []), "partners": [{"iso": p["iso"], "t": p["t"], "share_pct": p.get("share_pct")} for p in ps]}


def from_comtrade(book, iso, product, side):
    """A country's own declaration at Comtrade in the common shape, or None when absent or without weights."""
    c = (book.get(iso) or {}).get(COMTRADE.get(product, product))
    if not c or not c.get("total_kt") or sum(p.get("kt") or 0 for p in c.get(SIDE[side][1]) or []) > 1.05 * c["total_kt"]:
        return None     # partners that weigh more than the total: the total misses rows, so no share of it means anything
    ps = [{"iso": p["iso3"], "t": round(p["kt"] * 1000), "share_pct": p["share_t_pct"]} for p in c.get(SIDE[side][1]) or [] if p.get("kt")]
    return {"t": round(c["total_kt"] * 1000), "year": c["year"], "source": "UN Comtrade", "basis": "reported", "missing": [],
            "partners": sorted(ps, key=lambda p: -p["t"])}


def destinations(iso, commodity, comtrade, tm):
    """(buyers, basis, year) of what a country sells: its own Comtrade declaration, shares by value; else the FAOSTAT
    matrix, shares by weight. commodity: a key of comtrade_exports.json. ([], None, None) when neither has it.
    buyers: [{iso3, share_pct}], largest first."""
    c = (comtrade.get(iso) or {}).get(commodity) or {}
    if c.get("top_destinations"):
        return c["top_destinations"], f"UN Comtrade {c['year']} export shares by value", c["year"]
    key = next((k for k, v in COMTRADE.items() if v == commodity), commodity)
    m = from_matrix(tm, iso, key, "exp")
    if not m or not m["partners"]:
        return [], None, None
    return [{"iso3": p["iso"], "share_pct": p["share_pct"]} for p in m["partners"]], f"FAOSTAT trade matrix {m['year']} export shares by weight", m["year"]


def load_matrix_countries(folder):
    """{iso: {"imp", "exp"}} of data/tm/. An unreadable file is reported and left out."""
    out = {}
    for f in sorted(folder.glob("*.json")):
        try:
            out[f.stem] = json.loads(f.read_text(encoding="utf-8")).get("data") or {}
        except ValueError as ex:
            print(f"[WARN] trade sources: {f.name} unreadable, its trade is left out this run: {ex}")
    return out


class Trade:
    """tm: {iso: {"imp": {...}, "exp": {...}}}; comtrade: {"imp": data, "exp": data}; psd: {"main": data, "more": data};
    matrix: trade_matrix.json data; world: market_psd_world.json crops."""

    def __init__(self, tm, comtrade, psd, matrix=None, world=None):
        self.tm, self.ct, self.psd, self.matrix, self.world = tm, comtrade, psd, matrix or {}, world or {}

    def partners(self, iso, product, side):
        """The best partner row, with `thin` set where it covers under half of USDA's total (ref_t)."""
        a, b = from_matrix(self.tm, iso, product, side), from_comtrade(self.ct.get(side) or {}, iso, product, side)
        best = b if b and (not a or a["basis"] == "mirror" or (b["year"] or 0) > (a["year"] or 0)) else a
        if not best:
            return None
        ref = psd_total(iso, product, side, self.psd)
        # the season on file nearest to the calendar year of the partner row
        near = min((x["t"] for x in ((ref or {}).get("before"), ref) if x), default=None)
        thin = bool(near and near >= 50_000 and best["t"] < THIN * near)
        if thin and a and best is b and a["basis"] == "reported" and a["t"] > b["t"]:
            return {**a, "thin": a["t"] < THIN * near, "ref_t": near}
        return {**best, "thin": thin, "ref_t": near}

    def total(self, iso, product, side):
        """USDA's current season, or the partner row's own total: {t, season or year, kind, source, world_pct}."""
        p = psd_total(iso, product, side, self.psd, self.world)
        if p:
            return p
        row = self.partners(iso, product, side)
        if not row:
            return None
        out = {"t": row["t"], "season": None, "source": row["source"], "year": row["year"],
               "kind": "at_least" if row["basis"] == "mirror" else "declared"}
        if side == "exp":     # share and tonnes on one basis: the matrix's own row against the matrix's own world total
            m, w = from_matrix(self.tm, iso, product, side), (self.matrix.get(product) or {}).get("world_t")
            out["world_pct"] = None
            if m and w:
                out.update(t=m["t"], source=m["source"], year=m["year"], world_pct=round(100 * m["t"] / w, 1))
        return out

    def need(self, buyer, seller, product, t=None, year=None):
        """The part of `buyer`'s imports that comes from `seller`, in %, or None where its imports are not fully declared.
        t, year: the seller's own record of the flow, used when the seller is outside the buyer's list of largest suppliers."""
        row = self.partners(buyer, product, "imp")
        if not row or row["missing"] or row["thin"] or not row["t"]:
            return None
        hit = next((p for p in row["partners"] if p["iso"] == seller), None)
        if hit:
            return round(min(100.0, 100 * hit["t"] / row["t"]), 1)
        return round(min(100.0, 100 * t / row["t"]), 1) if t and year == row["year"] else None

    def exports(self, iso, product):
        """What a country sells and who buys it, or None."""
        tot, row = self.total(iso, product, "exp"), self.partners(iso, product, "exp")
        if not tot or not tot["t"]:
            return None
        silent = iso in ((self.matrix.get(product) or {}).get("exporters_not_reporting") or []) and (row or {}).get("source") == "FAOSTAT"
        # A partner list far below the season total describes something else (Egypt's wheat exports are flour, which USDA
        # counts as grain and customs do not): then no buyer is named.
        top = [] if not row or (row["thin"] and not silent) else [{**p, "need_pct": self.need(p["iso"], iso, product, p["t"], row["year"]), "need_year": (self.partners(p["iso"], product, "imp") or {}).get("year")} for p in row["partners"][:5]]
        return {**{k: v for k, v in tot.items() if k != "year"}, "total_year": tot.get("year"),
                "year": (row or {}).get("year"), "buyers_t": (row or {}).get("t"), "buyers_source": (row or {}).get("source"),
                # the matrix's own total, for a page that divides matrix flows (js/fs-gap.js): never the season total
                "matrix_t": (from_matrix(self.tm, iso, product, "exp") or {}).get("t"),
                # the seller declares nothing: the list holds only the buyers that filed
                "buyers_partial": bool(silent), "top": top}

    def imports(self, iso, product):
        """What a country buys and from whom, or None."""
        tot, row = self.total(iso, product, "imp"), self.partners(iso, product, "imp")
        if not tot or not tot["t"]:
            return None
        row = row or {}
        return {**{k: v for k, v in tot.items() if k != "year"}, "total_year": tot.get("year"), "year": row.get("year"),
                "sellers_t": row.get("t"), "sellers_source": row.get("source"), "basis": row.get("basis"), "missing": row.get("missing") or [],
                "shares_ok": bool(row) and not row["missing"] and not row["thin"], "top": (row.get("partners") or [])[:4]}

    def basket(self, iso, products):
        """{product: partner row} of what a country buys, for the exposure table."""
        return {p: r for p in products if (r := self.partners(iso, p, "imp"))}
