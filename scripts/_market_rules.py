"""Written rules for the market briefs (build_market_briefs.py) and the per-region rows.

A driver is {rule, direction, evidence, number, source, as_of, basis}. direction is 'upward' or 'downward' (pressure
on the world price) or 'watch' (a condition that often comes before a turn, with no direction of its own). The
balance of drivers counts the rules that fired. It is not a forecast and carries no weights.
"""
import statistics

RULES = [
    {"id": "stu_low", "direction": "upward", "when": "World stocks-to-use for the current marketing year is 5% or more below its average of the previous 5 marketing years (USDA)."},
    {"id": "stu_high", "direction": "downward", "when": "World stocks-to-use is 5% or more above its 5-year average (USDA)."},
    {"id": "stu_cut", "direction": "upward", "when": "USDA cut world stocks-to-use by 0.5 points or more against its previous monthly estimate for the same marketing year."},
    {"id": "stu_raised", "direction": "downward", "when": "USDA raised world stocks-to-use by 0.5 points or more against its previous monthly estimate."},
    {"id": "deficit", "direction": "upward", "when": "World use exceeds world production this marketing year (stocks are drawn down)."},
    {"id": "surplus", "direction": "downward", "when": "World production exceeds use by 2% or more this marketing year."},
    {"id": "exporter_warning", "direction": "upward", "when": "An origin with 5% or more of world exports has an early-warning Alert or Warning on this crop."},
    {"id": "export_measure", "direction": "upward", "when": "An export ban, quota or permit regime is in force (official or reported) at an origin with 1% or more of world exports."},
    {"id": "el_nino_loss", "direction": "upward", "when": "FoodShield's El Niño harvest model (headline rows only, modelled) puts a loss at an origin with 1% or more of world exports."},
    {"id": "el_nino_gain", "direction": "downward", "when": "The El Niño harvest model (headline rows only, modelled) puts a gain at an origin with 5% or more of world exports."},
    {"id": "fert_up", "direction": "upward", "when": "Urea (World Bank) is 20% or more above a year earlier: next season's growing costs rise (wheat, maize, rice only)."},
    {"id": "fert_down", "direction": "downward", "when": "Urea is 20% or more below a year earlier (wheat, maize, rice only)."},
    {"id": "price_top_decile", "direction": "watch", "when": "Price is in the top tenth of its last 10 years of monthly values: watch for demand rationing and a planting response."},
    {"id": "price_bottom_decile", "direction": "watch", "when": "Price is in the bottom tenth of its last 10 years: low prices can cut next season's planting."},
    {"id": "concentrated", "direction": "watch", "when": "The 3 largest exporters ship 60% or more of world exports: a problem at one of them reaches the world price."},
]
_DIR = {r["id"]: r["direction"] for r in RULES}


def _drv(rule, evidence, number, source, as_of, basis="observed"):
    return {"rule": rule, "direction": _DIR[rule], "evidence": evidence, "number": number, "source": source,
            "as_of": as_of, "basis": basis}


def crop_drivers(b):
    out = []
    p, bal, conc, risk, fert = b["price"], b["balance"], b["concentration"], b["flagged"], b["inputs"]
    if bal and bal.get("stocks_to_use_5y_avg_pct") and bal.get("stocks_to_use_pct") is not None:
        now, avg = bal["stocks_to_use_pct"], bal["stocks_to_use_5y_avg_pct"]
        rel = (now / avg - 1) * 100
        ev = f"World stocks-to-use {now}% in {bal['marketing_year']} against a 5-year average of {avg}%"
        if rel <= -5:
            out.append(_drv("stu_low", ev, now, bal["source"], bal["as_of"], "USDA estimate"))
        elif rel >= 5:
            out.append(_drv("stu_high", ev, now, bal["source"], bal["as_of"], "USDA estimate"))
        rv = bal.get("revision")
        if rv and rv.get("stocks_to_use_change_pts") is None:
            pass
        elif rv and rv["stocks_to_use_change_pts"] <= -0.5:
            out.append(_drv("stu_cut", f"Cut by {abs(rv['stocks_to_use_change_pts'])} points since USDA's {rv['vs_vintage']} file",
                            rv["stocks_to_use_change_pts"], bal["source"], bal["as_of"], "USDA estimate"))
        elif rv and rv["stocks_to_use_change_pts"] >= 0.5:
            out.append(_drv("stu_raised", f"Raised by {rv['stocks_to_use_change_pts']} points since USDA's {rv['vs_vintage']} file",
                            rv["stocks_to_use_change_pts"], bal["source"], bal["as_of"], "USDA estimate"))
        gap = (bal["production"] / bal["consumption"] - 1) * 100 if bal.get("production") and bal.get("consumption") else None
        if gap is None:
            pass
        elif gap < 0:
            out.append(_drv("deficit", f"Use {bal['consumption'] / 1000:,.1f} million MT against production {bal['production'] / 1000:,.1f} million MT in {bal['marketing_year']}",
                            round(gap, 1), bal["source"], bal["as_of"], "USDA estimate"))
        elif gap >= 2:
            out.append(_drv("surplus", f"Production {bal['production'] / 1000:,.1f} million MT against use {bal['consumption'] / 1000:,.1f} million MT in {bal['marketing_year']}",
                            round(gap, 1), bal["source"], bal["as_of"], "USDA estimate"))
    by_type = {}
    for r in risk["rows"]:
        for f in r["flags"]:
            by_type.setdefault(f["type"], []).append((r, f))
    ew = [(r, f) for r, f in by_type.get("early_warning", []) if (r["share_pct"] or 0) >= 5]
    seen = set()
    for r, f in ew:
        if r["iso"] in seen:
            continue
        seen.add(r["iso"])
        lv = sorted({ff["level"] for rr, ff in ew if rr["iso"] == r["iso"]})
        hit = [ff["area"] for rr, ff in ew if rr["iso"] == r["iso"]]
        out.append(_drv("exporter_warning", f"{r['name']} ({r['share_pct']}% of world exports, USDA forecast): {' and '.join(lv)} in "
                        + ", ".join(hit) + f"; {len(hit)} of {f.get('rated_areas', len(hit))} rated areas, one point per area, not area-weighted",
                        r["share_pct"], f["source"], f["as_of"], "rules over observed and forecast weather"))
    for r, f in by_type.get("restriction", []):
        if (r["share_pct"] or 0) >= 1:
            out.append(_drv("export_measure", f"{r['name']} ({r['share_pct']}% of world exports): {f['text']}",
                            r["share_pct"], f["source"], f["as_of"], "policy on record"))
    for r, f in by_type.get("el_nino", []):
        if (r["share_pct"] or 0) >= 1:
            out.append(_drv("el_nino_loss", f"{r['name']} ({r['share_pct']}% of world exports): {f['text']}",
                            f["change_kt"], f["source"], f["as_of"], "modelled"))
    for g in risk.get("enso_gains", []):
        if (g["share_pct"] or 0) >= 5:
            out.append(_drv("el_nino_gain", f"{g['name']} ({g['share_pct']}% of world exports): {g['text']}",
                            g["change_kt"], g["source"], g["as_of"], "modelled"))
    if fert and fert.get("urea") and fert["urea"]["change_12m_pct"] is not None:
        u = fert["urea"]
        if u["change_12m_pct"] >= 20:
            out.append(_drv("fert_up", f"Urea ${u['value']:,}/MT in {u['month']}, {u['change_12m_pct']}% on the year",
                            u["change_12m_pct"], u["source"], u["as_of"]))
        elif u["change_12m_pct"] <= -20:
            out.append(_drv("fert_down", f"Urea ${u['value']:,}/MT in {u['month']}, {u['change_12m_pct']}% on the year",
                            u["change_12m_pct"], u["source"], u["as_of"]))
    if p.get("percentile_10y") is None:
        pass
    elif p["percentile_10y"] >= 90:
        out.append(_drv("price_top_decile", f"{p['percentile_10y']}th percentile of {p['n_months']} months", p["percentile_10y"], p["source"], p["as_of"]))
    elif p["percentile_10y"] <= 10:
        out.append(_drv("price_bottom_decile", f"{p['percentile_10y']}th percentile of {p['n_months']} months", p["percentile_10y"], p["source"], p["as_of"]))
    if not conc.get("unavailable") and conc["top3_share_pct"] >= 60:
        out.append(_drv("concentrated", "Top 3: " + ", ".join(f"{t['name']} {t['share_pct']}%" for t in conc["top"][:3]),
                        conc["top3_share_pct"], conc["source"], conc["as_of"]))
    n = {d: sum(1 for x in out if x["direction"] == d) for d in ("upward", "downward", "watch")}
    text = f"{n['upward']} upward, {n['downward']} downward" + (f", {n['watch']} to watch" if n["watch"] else "")
    return out, {**n, "text": text, "note": "Count of written rules that fired. Not a forecast; rules carry no weights."}


# --------------------------------------------------------------------------------------------- regions
REGIONS = [
    ("mena", "North Africa and Middle East", "importing", ["DZA", "EGY", "MAR", "TUN", "LBY", "SAU", "IRQ", "IRN", "YEM", "JOR", "LBN", "SYR", "ARE", "KWT", "OMN", "QAT"]),
    ("west_africa", "West Africa", "importing", ["NGA", "GHA", "CIV", "SEN", "MLI", "BFA", "NER", "BEN", "TGO", "GIN", "SLE", "LBR", "MRT", "GMB", "GNB"]),
    ("east_africa", "East Africa", "importing", ["ETH", "KEN", "TZA", "UGA", "RWA", "BDI", "SOM", "SSD", "SDN", "DJI", "ERI"]),
    ("southern_africa", "Southern Africa", "importing", ["ZAF", "ZWE", "ZMB", "MWI", "MOZ", "AGO", "NAM", "BWA", "LSO", "SWZ", "MDG"]),
    ("south_asia", "South Asia", "importing", ["IND", "PAK", "BGD", "LKA", "NPL", "AFG"]),
    ("southeast_asia", "Southeast Asia", "importing", ["IDN", "PHL", "VNM", "THA", "MYS", "MMR", "KHM", "LAO"]),
    ("latin_america", "Latin America and Caribbean", "importing", ["MEX", "BRA", "ARG", "COL", "PER", "CHL", "VEN", "ECU", "GTM", "HND", "NIC", "SLV", "DOM", "HTI", "CUB", "BOL", "PRY"]),
    ("black_sea", "Black Sea", "exporting", ["RUS", "UKR", "KAZ"]),
    ("north_america", "North America", "exporting", ["USA", "CAN"]),
    ("south_america", "South America (Mercosur)", "exporting", ["BRA", "ARG", "PRY", "URY"]),
    ("eu", "European Union", "exporting", ["EU"]),
    ("oceania", "Australia", "exporting", ["AUS"]),
    ("asia_exporters", "Asian rice and palm oil exporters", "exporting", ["IND", "THA", "VNM", "PAK", "IDN", "MYS"]),
]
_EU = {"AUT", "BEL", "BGR", "HRV", "CYP", "CZE", "DNK", "EST", "FIN", "FRA", "DEU", "GRC", "HUN", "IRL", "ITA", "LVA",
       "LTU", "LUX", "MLT", "NLD", "POL", "PRT", "ROU", "SVK", "SVN", "ESP", "SWE"}
_PSD_SRC = "USDA PSD bulk file"
# staples in the import-bill total (the note in _region_row names them); the oils, cotton and groundnuts added
# 2026-12-14 still show their trade rows but stay out of the bill so the total keeps its meaning
BILL_CROPS = {"wheat", "maize", "rice", "soybeans", "palm_oil", "soybean_oil", "sugar"}


def _med(xs):
    xs = [x for x in xs if isinstance(x, (int, float))]
    return round(statistics.median(xs), 1) if xs else None


def _price_per_t(p):
    k = 1000 if "kg" in p["unit"] else 1
    return p["value"] * k, (p["value_12m_ago"] * k if p.get("value_12m_ago") is not None else None)


def region_rows(crops, psd, ew_rows, restr, names, tms, fx, fx_asof, fpma, rtfp, enso_rows, unavailable=None):
    """One row per region. A region whose inputs break gets {id, name, kind, status: 'error', error} instead of
    sinking the file; a required input that is unavailable marks its block unavailable (with the reason)."""
    unavailable = unavailable or {}
    out = []
    for rid, name, kind, isos in REGIONS:
        try:
            out.append(_region_row(rid, name, kind, isos, crops, psd, ew_rows, restr, names, tms, fx, fx_asof, fpma,
                                   rtfp, enso_rows, unavailable))
        except Exception as e:  # noqa: BLE001
            out.append({"id": rid, "name": name, "kind": kind, "countries": isos, "status": "error",
                        "error": f"{type(e).__name__}: {str(e)[:200]}"})
    return out


def _region_row(rid, name, kind, isos, crops, psd, ew_rows, restr, names, tms, fx, fx_asof, fpma, rtfp, enso_rows,
                unavailable):
    members = set(isos) | (_EU if "EU" in isos else set())
    row = {"id": rid, "name": name, "kind": kind, "countries": isos,
           "country_names": {i: names.get(i, i) for i in sorted(set(isos) | (_EU if "EU" in isos else set()))}}
    # trade: imports (importing) or export shares (exporting), current USDA marketing year
    trade = []
    for ck, b in crops.items():
        d = psd.get(ck if ck != "maize" else "maize")
        if not d or not b.get("balance"):
            continue
        rows = [r for r in d["countries"] if r.get("iso") in isos]
        imp = round(sum(r.get("imports") or 0 for r in rows), 1)
        exp = round(sum(r.get("exports") or 0 for r in rows), 1)
        now_t, ago_t = _price_per_t(b["price"])
        t = {"crop": ck, "label": b["label"], "marketing_year": b["balance"]["marketing_year"],
             "imports_kt": imp, "exports_kt": exp,
             "export_share_pct": round(100 * exp / b["balance"]["exports"], 1) if b["balance"]["exports"] else None,
             "source": _PSD_SRC, "as_of": b["balance"]["as_of"]}
        if ago_t is not None and imp and ck in BILL_CROPS:
            t["bill_now_usd_m"] = round(imp * now_t / 1000, 1)
            t["bill_change_usd_m"] = round(imp * (now_t - ago_t) / 1000, 1)
            t["price_basis"] = f"{b['price']['series']}, {b['price']['month']} vs a year earlier"
        # dependence on this crop's stressed origins (FAOSTAT partner shares, top 8 partners per importer)
        risky = {r["iso"] for r in b["flagged"]["rows"]}
        tk = {"wheat": "wheat", "maize": "maize", "rice": "rice", "soybeans": "soybeans", "palm_oil": "palmoil",
              "soybean_oil": "vegoils", "sugar": "sugar"}.get(ck)
        if tk and kind == "importing":
            tot = frm = 0
            yr = None
            for iso in isos:
                e = (((tms or {}).get("imp") or {}).get(iso) or {}).get(tk)
                if not e or not e.get("t"):
                    continue
                tot += e["t"]
                yr = e.get("y")
                frm += sum(pt for p, pt, *_ in e["p"] if p in risky or ("EU" in risky and p in _EU))
            if tot:
                t["from_flagged_pct"] = round(100 * frm / tot, 1)
                t["from_flagged_basis"] = f"FAOSTAT {yr} imports by partner (largest 8 per country)"
        trade.append(t)
    row["trade"] = trade
    if kind == "importing":
        tot = [t["bill_change_usd_m"] for t in trade if "bill_change_usd_m" in t]
        row["import_bill_change_usd_m"] = round(sum(tot), 1) if tot else None
        row["import_bill_note"] = ("Current-year USDA import volumes times the change in the World Bank benchmark "
                                   "price over 12 months, for wheat, maize, rice, soybeans, palm oil, soybean oil and sugar. Constant volumes; "
                                   "landed costs, freight and contracts differ.")
    look = sorted(members - {"EU"})
    fxv = {i: ((fx.get(i) or {}).get("structural") or {}).get("depr_12m_pct") for i in look}
    row["fx"] = {"median_depr_12m_pct": _med(fxv.values()), "n": sum(1 for v in fxv.values() if v is not None),
                 "by_country": {i: v for i, v in fxv.items() if v is not None},
                 "note": "Local currency against the US dollar over 12 months; positive = local currency weaker.",
                 "source": "open.er-api.com + Frankfurter (data/fx_rates.json)", "as_of": fx_asof}
    fp = {i: fpma.get(i) for i in look if fpma.get(i)}
    rt = {i: rtfp.get(i) for i in look if rtfp.get(i)}
    row["inflation"] = {
        "staple_nominal_yoy_median_pct": _med(v.get("staple_price_yoy_pct") for v in fp.values()),
        "staple_real_yoy_median_pct": _med(v.get("staple_price_real_yoy_pct") for v in fp.values()),
        "food_yoy_median_pct": _med(v.get("food_inflation_pct") for v in rt.values()),
        "n_fpma": len(fp), "n_food": len(rt),
        "by_country": {i: {"staple_yoy_pct": (fp.get(i) or {}).get("staple_price_yoy_pct"),
                           "staple_real_yoy_pct": (fp.get(i) or {}).get("staple_price_real_yoy_pct"),
                           "staple_month": (fp.get(i) or {}).get("latest_month"),
                           "food_yoy_pct": (rt.get(i) or {}).get("food_inflation_pct"),
                           "food_as_of": (rt.get(i) or {}).get("as_of")} for i in look if i in fp or i in rt},
        "source": "FAO GIEWS FPMA (staple prices); World Bank RTFP / WFP via HDX (food prices)",
        "basis": "observed, median across countries with data",
    }
    ews = [r for r in ew_rows if r.get("iso") in members and r.get("level") in ("alert", "warning", "monitor", "watch")]
    row["warnings"] = {"alert": sum(1 for r in ews if r["level"] == "alert"),
                       "warning": sum(1 for r in ews if r["level"] == "warning"),
                       "monitor": sum(1 for r in ews if r["level"] == "monitor"),
                       "watch": sum(1 for r in ews if r["level"] == "watch"),
                       "rows": [{"id": r["id"], "iso": r["iso"], "country": r.get("country"), "crop": r.get("crop_label"),
                                 "area": r.get("area"), "level": r["level"]} for r in ews],
                       "source": "FoodShield early warning",
                       "as_of": ews[0]["_as_of"] if ews else None}
    row["restrictions"] = [{"iso": r["iso"], "country": r.get("country"), "commodity": r.get("commodity"), "measure": r.get("measure"),
                            "status": r["status"], "source": r.get("source_name"), "url": r.get("source_url")}
                           for r in restr if r.get("iso") in members and r.get("status") in ("official", "reported")]
    row["el_nino"] = [{"iso": r["iso"], "crop": r.get("crop"), "change_kt": r["change_kt_observed"], "harvest": r.get("harvest"),
                       "tier": (r.get("model_quality") or {}).get("tier"), "basis": "modelled"}
                      for r in enso_rows if r.get("iso") in members and r.get("status") == "shown" and r.get("change_kt_observed")]
    gone = {blk: unavailable[f] for blk, f in (("warnings", "early_warning.json"), ("restrictions", "trade_restrictions.json"),
                                               ("el_nino", "enso_outlook.json")) if f in unavailable}
    if gone:
        row["unavailable"] = gone
        if "warnings" in gone:
            row["warnings"].update(unavailable=True, reason=gone["warnings"])
    row["headline"] = _region_headline(row)
    return row


def _region_headline(r):
    w = r["warnings"]
    parts = []
    if r["kind"] == "importing" and r.get("import_bill_change_usd_m") is not None:
        v = r["import_bill_change_usd_m"]
        parts.append(f"Staple import bill ${abs(v):,.0f} m {'higher' if v >= 0 else 'lower'} than at prices a year ago "
                     f"(this year's USDA volumes)")
    if r["kind"] == "exporting":
        top = sorted((t for t in r["trade"] if t.get("export_share_pct")), key=lambda t: -t["export_share_pct"])[:2]
        if top:
            parts.append("Ships " + " and ".join(f"{t['export_share_pct']}% of world {t['label'].lower()} exports" for t in top))
    if r["fx"]["median_depr_12m_pct"] is not None and r["kind"] == "importing":
        v = r["fx"]["median_depr_12m_pct"]
        parts.append(f"median currency {abs(v)}% {'weaker' if v >= 0 else 'stronger'} against the dollar")
    flagged = w["alert"] + w["warning"]
    if w.get("unavailable"):
        parts.append("early-warning feed unavailable")
    else:
        parts.append(f"{flagged} growing area{'s' if flagged != 1 else ''} at Alert or Warning" if flagged else "no growing area at Alert or Warning")
    s = parts[0] + ("; " + "; ".join(parts[1:]) if len(parts) > 1 else "") + "."
    return s[0].upper() + s[1:]
