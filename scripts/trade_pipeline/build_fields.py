"""
trade_pipeline/build_fields.py — JOB: turn sourced data into country fields.

Reads the sourced inputs already on disk (comtrade_staples.json + usda_psd.json)
and writes data/countries.json's trade-facing fields with honest provenance. It
does NOT fetch anything — pull.py does that. Run this after a pull (or any time
the sourced files change) to refresh the country fields.

Three tiers, honest by construction:
  TIER 1  country in comtrade_staples → suppliers+supPct+imports sourced (Comtrade)
  TIER 2  country in usda_psd only    → imports sourced (PSD tonnes); suppliers
                                         left legacy + flagged (PSD has no partners)
  TIER 3  neither                      → left legacy; recorded unavailable

Outputs:
  - patches data/countries.json (backup .bak)
  - writes data/reverify_records.json (audit trail, every country + verdict)
"""
import json
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path

DATA = Path(__file__).resolve().parents[2] / "data"
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from _trade_sources import load_matrix_countries  # noqa: E402
from refresh_comtrade_partners import C as CONFIG, HS  # noqa: E402
from trade_schema import COMTRADE_URL, PSD_URL, normalize_trade_surface

COMTRADE_API = CONFIG.ENDPOINT
# ISO3 -> the code a country files under. France, India, Norway, Switzerland and the USA have their own at Comtrade.
REPORTER = {**{v: k for k, v in CONFIG.M49_TO_ISO3.items()}, "FRA": 251, "IND": 699, "NOR": 579, "CHE": 757, "USA": 842}

STAPLE_LABEL = {
    "wheat": "Wheat", "maize": "Maize", "corn": "Maize", "rice": "Rice",
    "soybeans": "Soybeans", "palm_oil": "Palm oil", "sugar": "Sugar",
    "coffee": "Coffee", "cocoa": "Cocoa", "fertilizer": "Fertilizer", "beef": "Beef",
}


def _name_map(countries):
    m = {}
    for iso, row in countries.items():
        nm = row.get("name")
        if isinstance(nm, dict):
            nm = nm.get("value")
        if nm:
            m[iso] = nm
    m.update({"RUS": "Russia", "UKR": "Ukraine", "USA": "United States",
              "CIV": "Côte d'Ivoire"})
    return m


def _total_value_usd(rec):
    return rec.get("total_value_usd") or rec.get("total_usd_m") or 0


# What an export list may name: every product both sources carry. Without tea and barley Kenya's list opened with coffee.
EXPORT_LABEL = {**{k: v for k, v in STAPLE_LABEL.items() if k != "corn"}, "barley": "Barley", "sorghum": "Sorghum", "millet": "Millet", "groundnuts": "Groundnuts",
                "pulses": "Pulses", "sunflower_oil": "Sunflower oil", "rapeseed_oil": "Rapeseed oil", "tea": "Tea", "bananas": "Bananas",
                "potatoes": "Potatoes", "cassava": "Cassava"}
MATRIX_KEY = {"palmoil": "palm_oil", "sunoil": "sunflower_oil", "rapeoil": "rapeseed_oil", "urea": "fertilizer"}   # data/tm key -> commodity key
FAOSTAT_TM_URL = "https://www.fao.org/faostat/en/#data/TM"
MIN_EXPORT_T = 1000                        # below this a matrix row is a few truckloads, not an export product


def export_fields(iso, crow, mrow, names):
    """{"exports", "exportDests"} of one country, or None. crow: its row of comtrade_exports.json, ranked by value.
    mrow: its "exp" part of data/tm, ranked by weight, used only when it filed nothing with Comtrade in recent years."""
    ranked = sorted(((k, v) for k, v in crow.items() if k in EXPORT_LABEL and _total_value_usd(v)), key=lambda kv: -_total_value_usd(kv[1]))
    if ranked:
        key, top = ranked[0]
        year, src, by = str(top["year"]), "UN Comtrade", "value"
        code = REPORTER.get(iso)
        url = (f"{COMTRADE_API}?reporterCode={code}&period={year}&flowCode=X&cmdCode={','.join(HS)}"
               f"&motCode=0&partner2Code=0&customsCode=C00") if code else COMTRADE_URL
        dests = [d["iso3"] for d in sorted(top.get("top_destinations") or [], key=lambda d: -(d.get("share_pct") or 0))]
    else:
        ranked = sorted(((MATRIX_KEY.get(k, k), v) for k, v in mrow.items() if MATRIX_KEY.get(k, k) in EXPORT_LABEL and (v.get("t") or 0) >= MIN_EXPORT_T),
                        key=lambda kv: -kv[1]["t"])
        if not ranked:
            return None
        key, top = ranked[0]
        year, src, url, by = str(top["year"]), "FAOSTAT detailed trade matrix", FAOSTAT_TM_URL, "weight"
        dests = [p["iso"] for p in top.get("partners") or []]
    prov = {"source": f"{src} (HS6, {year}, exports)" if src == "UN Comtrade" else f"{src} ({year}, exports)", "source_url": url,
            "as_of": year, "quality_flag": "sourced"}
    return {"exports": {**prov, "value": [EXPORT_LABEL[k] for k, _ in ranked[:6]], "trade_scope": "staple_basket",
                        "method": f"Farm products and fertilizer ranked by export {by}, {src} {year}."},
            "exportDests": {**prov, "value": [names.get(i, i) for i in dests[:5]], "_export_basis": key, "trade_scope": "single_commodity_route",
                            "method": f"Top-5 destinations of {EXPORT_LABEL[key]} exports (largest export by {by}), {src} {year}."}}


def _load_optional(path):
    p = DATA / path
    if p.exists():
        try:
            return json.loads(p.read_text()).get("data", {}) or {}
        except Exception:
            pass
    return {}


def build():
    # Defensive load — if the sourced inputs are missing/empty (e.g. a failed
    # Comtrade run on CI), do NOT touch countries.json. Re-patching from empty
    # data would silently wipe the sourced supplier fields back to nothing.
    comtrade = _load_optional("comtrade_staples.json")
    psd = _load_optional("usda_psd.json")
    exports = _load_optional("comtrade_exports.json")
    matrix = load_matrix_countries(DATA / "tm")
    if not comtrade and not psd:
        print("[build_fields] SKIP — both comtrade_staples.json and usda_psd.json are "
              "empty/missing; leaving countries.json untouched to avoid wiping sourced fields.")
        return 0, 0, 0
    try:
        env = json.loads((DATA / "countries.json").read_text())
        countries = env["data"]["countries"]
    except Exception as e:
        print(f"[build_fields] SKIP — countries.json unreadable ({e}); nothing patched.")
        return 0, 0, 0
    names = _name_map(countries)

    records = []
    t1 = t2 = t3 = 0

    exp_sourced = 0
    for iso, row in countries.items():
        if iso.startswith("US-"):
            continue

        # ---- EXPORTS (independent of the import tiers): the country's own export declaration, newest year filed;
        # else the FAOSTAT matrix by weight. A country with neither keeps what it had.
        patch = export_fields(iso, exports.get(iso) or {}, (matrix.get(iso) or {}).get("exp") or {}, names)
        if patch:
            row.update(patch)
            exp_sourced += 1

        crow = comtrade.get(iso)
        has_ct = crow and any(_total_value_usd(v) for v in crow.values())

        if has_ct:
            ranked = sorted(((k, v) for k, v in crow.items() if _total_value_usd(v)),
                            key=lambda kv: -_total_value_usd(kv[1]))
            dom_key, dom = ranked[0]
            sup = sorted(dom.get("top_suppliers", []),
                         key=lambda s: -(s.get("share_pct") or 0))[:5]
            sup_names = [names.get(s["iso3"], s["iso3"]) for s in sup]
            sup_pct = [round(s["share_pct"]) for s in sup if s.get("share_pct") is not None]
            food_imports = [STAPLE_LABEL.get(k, k.title()) for k, _ in ranked[:6]]
            yr = str(dom.get("year") or 2024)  # per-pair year: 2025 where complete, else 2024
            prov = {"source": f"UN Comtrade (HS6, {yr})", "source_url": COMTRADE_URL,
                    "as_of": yr, "quality_flag": "sourced"}
            lbl = STAPLE_LABEL.get(dom_key, dom_key)
            row["suppliers"] = {**prov, "value": sup_names, "_supplier_basis": dom_key,
                "method": f"Top-5 suppliers of {lbl} (largest staple import, "
                          f"${_total_value_usd(dom)/1e9:.2f}B), UN Comtrade {yr}."}
            row["supPct"] = {**prov, "value": sup_pct, "_supplier_basis": dom_key,
                "method": f"Import-value shares of top-5 {lbl} suppliers, UN Comtrade {yr}."}
            row["imports"] = {**prov, "value": food_imports,
                "method": f"Food staples ranked by import value, UN Comtrade {yr}."}
            t1 += 1
            records.append({"iso3": iso, "tier": 1, "provenance": "sourced",
                "basis_commodity": dom_key, "verdict": "replace",
                "new_value": {"suppliers": sup_names, "supPct": sup_pct}})

        elif iso in psd:
            staples = sorted(((k, c.get("imports_kt") or 0)
                              for k, c in psd[iso].items()
                              if isinstance(c, dict) and (c.get("imports_kt") or 0) > 0),
                             key=lambda kv: -kv[1])
            if staples:
                row["imports"] = {"source": "USDA PSD", "source_url": PSD_URL,
                    "as_of": "2026 MY", "quality_flag": "sourced",
                    "value": [STAPLE_LABEL.get(k, k.title()) for k, _ in staples],
                    "method": "Staples imported (imports_kt>0) ranked by tonnage, USDA PSD."}
                verdict, note = "replace", ("Imports sourced from USDA PSD; suppliers need a "
                                            "Comtrade pull (run pull.py --only " + iso + ").")
            else:
                verdict, note = "flag_for_review", "PSD present, no positive imports_kt."
            t2 += 1
            records.append({"iso3": iso, "tier": 2, "provenance": "partial",
                "verdict": verdict, "suppliers_status": "needs Comtrade pull", "note": note})
        else:
            t3 += 1
            records.append({"iso3": iso, "tier": 3, "provenance": "unavailable",
                "verdict": "flag_for_review",
                "note": "No Comtrade/PSD coverage; trade fields remain legacy_curated."})

    changes = normalize_trade_surface(countries)
    shutil.copy(DATA / "countries.json", DATA / "countries.json.bak")
    env["data"]["countries"] = countries
    (DATA / "countries.json").write_text(json.dumps(env, indent=2, ensure_ascii=False))
    (DATA / "reverify_records.json").write_text(json.dumps(
        {"_meta": {"generated_at": datetime.now(timezone.utc).isoformat(),
                   "source": "trade_pipeline/build_fields.py (Comtrade 2025 where reported, else 2024 + USDA PSD)",
                   "version": "v23",
                   "tiers": {"tier1_comtrade_full": t1, "tier2_psd_imports": t2,
                             "tier3_unavailable": t3}},
         "data": records}, indent=2, ensure_ascii=False))

    print(f"[build_fields] Tier1 Comtrade full: {t1} · Tier2 PSD imports: {t2} · "
          f"Tier3 none: {t3}")
    print(f"[build_fields] exports sourced (Comtrade declaration, else FAOSTAT matrix): {exp_sourced} countries")
    print(f"[build_fields] trade schema normalized: {len(changes)} field updates")
    print(f"[build_fields] patched countries.json (.bak saved) + wrote reverify_records.json")
    return t1, t2, t3


if __name__ == "__main__":
    build()
