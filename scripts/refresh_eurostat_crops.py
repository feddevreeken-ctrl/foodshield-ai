"""
refresh_eurostat_crops.py - area, yield and harvested production per country and crop (data/eurostat_crops.json). Keyless.

Source: Eurostat apro_cpsh1 (crop production in EU standard humidity, annual), statistics API. Reported by national
statistical offices; Eurostat's own flags (e estimated, p provisional, b break in series) are kept per value.
Per crop: the newest year with an area or a yield, and that yield against the mean of the five years before it (needs 4+).
Reference statistics: they describe past harvests and never set a crop level.
"""
from __future__ import annotations

from datetime import date

from _common import http_get, keep_last_good, write_json
from refresh_eurostat import A2_TO_A3

OUT = "eurostat_crops.json"
DATASET = "apro_cpsh1"
URL = f"https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/{DATASET}"
CROPS = {"C1100": ("wheat", "wheat and spelt"), "C1300": ("barley", "barley"), "C1500": ("maize", "grain maize and corn-cob-mix"),
         "R1000": ("potatoes", "potatoes"), "R2000": ("sugar_beet", "sugar beet"), "I1110": ("rapeseed", "rape and turnip rape"),
         "I1120": ("sunflower", "sunflower seed"), "O1000": ("olives", "olives")}
MEASURES = {"AR_THS_HA": "area_1000_ha", "YLD_HUMD_EU_T_HA": "yield_mt_per_ha", "HPRD_HUMD_EU_THS_T": "production_1000_mt"}
GEO = dict(A2_TO_A3, EU27_2020="EU27", RS="SRB", MK="MKD", AL="ALB", BA="BIH", ME="MNE", TR="TUR", UA="UKR", MD="MDA")


def table(j: dict) -> dict:
    """{(geo, crop code, measure code, year): (value, flag)} from a JSON-stat response, by its own id and size."""
    ids, size, dims = j["id"], j["size"], j["dimension"]
    names = [sorted(dims[d]["category"]["index"], key=dims[d]["category"]["index"].get) for d in ids]
    at = {d: i for i, d in enumerate(ids)}
    out = {}
    for pos, v in (j.get("value") or {}).items():
        n, key = int(pos), [None] * len(ids)
        for i in range(len(ids) - 1, -1, -1):
            n, k = divmod(n, size[i])
            key[i] = names[i][k]
        out[(key[at["geo"]], key[at["crops"]], key[at["strucpro"]], int(key[at["time"]]))] = (v, (j.get("status") or {}).get(pos))
    return out


def record(cells: dict) -> dict | None:
    """cells: {measure name: {year: (value, flag)}} for one country and crop."""
    ar, yl, pr = (cells.get(m, {}) for m in ("area_1000_ha", "yield_mt_per_ha", "production_1000_mt"))
    years = [y for y in set(ar) | set(yl) if (ar.get(y) or (0,))[0] or (yl.get(y) or (0,))[0]]
    if not years:
        return None
    y = max(years)
    out = {"year": y}
    for name, s in (("area_1000_ha", ar), ("yield_mt_per_ha", yl), ("production_1000_mt", pr)):
        v, f = s.get(y, (None, None))
        out[name] = v
        if f:
            out[name + "_flag"] = f
    yy = max((k for k in yl if yl[k][0]), default=None)
    before = [yl[k][0] for k in range(yy - 5, yy) if k in yl and yl[k][0]] if yy else []
    if len(before) >= 4:
        m = sum(before) / len(before)
        out.update({"yield_year": yy, "yield_latest_mt_per_ha": yl[yy][0], "yield_5y_mean": round(m, 2), "yield_vs_5y_pct": round(100 * (yl[yy][0] / m - 1), 1)})
    return out


def main() -> int:
    r = http_get(URL, params=[("format", "JSON"), ("lang", "EN"), ("sinceTimePeriod", date.today().year - 8)]
                 + [("crops", c) for c in CROPS] + [("strucpro", m) for m in MEASURES], timeout=90)
    j = r.json()
    if not {"geo", "crops", "strucpro", "time"} <= set(j.get("id") or []) or not j.get("value"):
        keep_last_good(OUT, f"{DATASET} answered without the expected dimensions or values")
    by = {}
    for (g, c, m, y), cell in table(j).items():
        if g in GEO:
            by.setdefault(GEO[g], {}).setdefault(CROPS[c][0], {}).setdefault(MEASURES[m], {})[y] = cell
    labels = j["dimension"]["geo"]["category"]["label"]
    a3 = {v: labels.get(k) for k, v in GEO.items()}
    out = {}
    for iso, crops in sorted(by.items()):
        recs = {c: x for c, x in ((c, record(s)) for c, s in sorted(crops.items())) if x}
        if recs:
            out[iso] = {"country": a3.get(iso), "crops": recs}
    if len(out) < 20:
        keep_last_good(OUT, f"{DATASET} gave only {len(out)} countries")
    got = {c for v in out.values() for c in v["crops"]}
    lack = sorted({v[0] for v in CROPS.values()} - got) + [m for m in ("area_1000_ha", "yield_mt_per_ha", "production_1000_mt")
                                                            if not any(x.get(m) for v in out.values() for x in v["crops"].values())]
    if lack:
        keep_last_good(OUT, f"{DATASET} answered without {', '.join(lack)}")
    newest = max(x["year"] for v in out.values() for x in v["crops"].values())
    write_json(OUT, out, source=f"Eurostat {DATASET}, crop production in EU standard humidity (ec.europa.eu/eurostat)",
               notes=(f"Area (1000 ha), yield (MT per ha) and production (1000 MT) by country and crop; newest year {newest}. "
                      "Flags: e estimated, p provisional, b break in series. Annual statistics, never used to set a crop level."),
               status="ok", meta={"as_of": str(j.get("updated") or "")[:10], "newest_year": newest,
                                  "labels": {v[0]: v[1] for v in CROPS.values()},
                                  "url": f"https://ec.europa.eu/eurostat/databrowser/view/{DATASET}/default/table?lang=en"})
    print(f"[OK] eurostat_crops: {len(out)} countries, newest year {newest}, table updated {str(j.get('updated'))[:10]}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
