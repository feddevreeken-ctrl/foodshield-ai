#!/usr/bin/env python3
"""Hand-run: official harvested crop area by province -> data/ref/subnational_area.json.

CROPGRIDS scales each country to about 2020, but the pattern inside a country can be from about 2000. Where a statistics
office publishes newer area by province, scripts/locate_crop_regions.py uses these figures for the units and keeps the
grid only for the place inside the unit.
  Brazil  IBGE, Producao Agricola Municipal, SIDRA table 5457 (harvested area by state, latest year)
  EU      Eurostat apro_cpshr (area by NUTS region; the latest of the last three years with 90% of the country's area)
  others  files read from the statistics offices by hand: --add FILE.json, rows {"ISO|crop": {year, measure, source, url,
          country_total_ha, units: {Natural Earth name: ha}, note}}
A row is kept only if its units cover 80% of the country total and every unit name exists.
Usage: build_subnational_area.py [--api] [--add FILE.json ...]
"""
from __future__ import annotations

import json
import os
import sys
from collections import Counter
from datetime import date

import locate_crop_regions as L
from _common import DATA_DIR, http_get

OUT = DATA_DIR / "ref" / "subnational_area.json"
IBGE = "https://apisidra.ibge.gov.br/values/t/5457/n3/all/v/216/p/last/c782/{}?formato=json"
IBGE_CODE = {"soybeans": 40124, "corn": 40122, "sugarcane": 40106, "wheat": 40127, "beans": 40112, "cotton": 40099, "coffee": 40139,
             "rice": 40102, "sorghum": 40125, "cassava": 40119, "cocoa": 40138, "oats": 40103, "groundnuts": 40101, "palm_oil": 40146,
             "rapeseed": 83390, "potatoes": 40105, "barley": 40109, "sweet_potatoes": 40104, "sunflower": 40114, "bananas": 40136}
BR_NAME = {"Distrito Federal": "Federal"}
EURO = "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/apro_cpshr"
EURO_CODE = {"wheat": ["C1110", "C1120"], "barley": ["C1300"], "corn": ["C1500"], "rapeseed": ["I1110"], "sunflower": ["I1120"], "potatoes": ["R1000"],
             "sugar_beet": ["R2000"], "rye": ["C1210"], "oats": ["C1410"], "peas": ["P1100"], "soybeans": ["I1130"], "rice": ["C2000"]}
# NUTS code -> Natural Earth unit, or its region (*) where NUTS is coarser: the grid then splits the region's figure
NUTS = {
    "FRA": {"FR1": "Île-de-France", "FRB": "Centre-Val de Loire", "FRC": "Bourgogne-Franche-Comté", "FRD": "Normandie", "FRE": "Hauts-de-France",
            "FRF": "Grand Est", "FRG": "Pays de la Loire", "FRH": "Bretagne", "FRI": "Nouvelle-Aquitaine", "FRJ": "Occitanie",
            "FRK": "Auvergne-Rhône-Alpes", "FRL": "Provence-Alpes-Côte-d'Azur", "FRM": "Corse"},
    "DEU": {"DE1": "Baden-Württemberg", "DE2": "Bavaria", "DE3": "Berlin", "DE4": "Brandenburg", "DE5": "Free Hanseatic Bremen", "DE6": "Hamburg", "DE7": "Hesse",
            "DE8": "Mecklenburg-Western Pomerania", "DE9": "Lower Saxony", "DEA": "North Rhine-Westphalia", "DEB": "Rhineland-Palatinate",
            "DEC": "Saarland", "DED": "Saxony", "DEE": "Saxony-Anhalt", "DEF": "Schleswig-Holstein", "DEG": "Thuringia"},
    "POL": {"PL21": "Lesser Poland Voivodeship", "PL22": "Silesian Voivodeship", "PL41": "Greater Poland Voivodeship", "PL42": "West Pomeranian Voivodeship",
            "PL43": "Lubusz Voivodeship", "PL51": "Lower Silesian Voivodeship", "PL52": "Opole Voivodeship", "PL61": "Kuyavian-Pomeranian Voivodeship",
            "PL62": "Warmian-Masurian Voivodeship", "PL63": "Pomeranian Voivodeship", "PL71": "Łódź Voivodeship", "PL72": "Świętokrzyskie Voivodeship",
            "PL81": "Lublin Voivodeship", "PL82": "Podkarpackie Voivodeship", "PL84": "Podlaskie Voivodeship", "PL9": "Masovian Voivodeship"},
    "ESP": {"ES11": "*Galicia", "ES12": "*Asturias", "ES13": "*Cantabria", "ES21": "*País Vasco", "ES22": "*Foral de Navarra", "ES23": "*La Rioja",
            "ES24": "*Aragón", "ES30": "*Madrid", "ES41": "*Castilla y León", "ES42": "*Castilla-La Mancha", "ES43": "*Extremadura", "ES51": "*Cataluña",
            "ES52": "*Valenciana", "ES53": "*Islas Baleares", "ES61": "*Andalucía", "ES62": "*Murcia"},
    "HUN": {"HU1": "*Central Hungary", "HU21": "*Central Transdanubia", "HU22": "*Western Transdanubia", "HU23": "*Southern Transdanubia",
            "HU31": "*Northern Hungary", "HU32": "*Northern Great Plain", "HU33": "*Great Southern Plain"},
}


def brazil():
    out, by = {}, {}
    for r in http_get(IBGE.format(",".join(map(str, IBGE_CODE.values()))), timeout=60).json()[1:]:
        by.setdefault(int(r["D4C"]), []).append(r)
    for crop, code in IBGE_CODE.items():
        rows = by.get(code) or []
        u = {BR_NAME.get(r["D1N"], r["D1N"]): int(r["V"]) for r in rows if str(r["V"]).isdigit() and int(r["V"])}
        if u:
            out[f"BRA|{crop}"] = {"year": int(rows[0]["D3N"]), "measure": "harvested", "source": "IBGE, Produção Agrícola Municipal (SIDRA table 5457)",
                                  "url": "https://sidra.ibge.gov.br/tabela/5457", "country_total_ha": sum(u.values()), "units": u}
    return out


def eurostat():
    out, y1 = {}, date.today().year
    for crop, codes in EURO_CODE.items():
        got = Counter()   # (nuts, year) -> 1,000 ha
        for code in codes:
            d = http_get(EURO, params={"format": "JSON", "lang": "EN", "crops": code, "strucpro": "AR_THS_HA", "sinceTimePeriod": y1 - 3}, timeout=60).json()
            geo, yrs = d["dimension"]["geo"]["category"]["index"], d["dimension"]["time"]["category"]["index"]
            g, y = {v: k for k, v in geo.items()}, {v: k for k, v in yrs.items()}
            for k, v in d["value"].items():
                got[(g[int(k) // len(yrs)], y[int(k) % len(yrs)])] += v
        for iso, names in NUTS.items():
            cc = next(iter(names))[:2]
            for yr in sorted({k[1] for k in got}, reverse=True):
                nat = got.get((cc, yr), 0)
                u = {}
                for code, name in names.items():
                    v = got.get((code, yr)) or sum(x for (n, t), x in got.items() if t == yr and n.startswith(code) and len(n) == 4)
                    if v:
                        u[name] = round(1000 * v)
                if nat and sum(u.values()) >= 900 * nat:
                    out[f"{iso}|{crop}"] = {"year": int(yr), "measure": "harvested", "source": "Eurostat, crop production by NUTS region (apro_cpshr)",
                                            "url": "https://ec.europa.eu/eurostat/databrowser/view/apro_cpshr/default/table", "country_total_ha": round(1000 * nat), "units": u}
                    break
    return out


def problems(key, row, known):
    """Why a row cannot be used, or None."""
    iso = key.split("|")[0]
    names, regions = known(iso)
    odd = [n for n in row["units"] if (n[1:] not in regions if n.startswith("*") else n not in names)]
    if odd:
        return f"unknown unit names {odd[:4]}"
    if any(not isinstance(v, (int, float)) or v < 0 for v in row["units"].values()):
        return "a unit without a number"
    s, t = sum(row["units"].values()), row.get("country_total_ha") or 0
    if not s or (t and not 0.8 <= s / t <= 1.02):
        return f"units sum to {s:,.0f} ha of {t:,.0f}"
    return None if row.get("year") and str(row.get("url", "")).startswith("http") else "no year or link"


def main():
    lists, _bad = L.noaa_lists(set())
    cache = {}

    def known(iso):
        if iso not in cache:
            u = L.units_of(iso, lists.get(iso, {}))
            cache[iso] = ({x[0] for x in u}, {L.G.features()[n - 1][1].get("region") for x in u for n in x[1]})
        return cache[iso]

    rows = json.loads(OUT.read_text())["rows"] if OUT.exists() else {}
    new = {}
    if "--api" in sys.argv:
        new.update(brazil())
        new.update(eurostat())
    for path in sys.argv[sys.argv.index("--add") + 1:] if "--add" in sys.argv else []:
        for k, v in json.load(open(path)).items():
            if not k.startswith("_"):
                new[k] = {x: v[x] for x in ("year", "measure", "source", "url", "country_total_ha", "units", "note", "seasons", "types") if v.get(x)}
    for k, v in sorted(new.items()):
        why = problems(k, v, known)
        if why:
            print(f"  left out {k}: {why}")
        else:
            rows[k] = v
            top = max(v["units"].items(), key=lambda q: q[1])
            print(f"  {k} {v['year']}: {len(v['units'])} units, {sum(v['units'].values()) / 1e6:.2f} Mha, most in {top[0]} {100 * top[1] / sum(v['units'].values()):.0f}%")
    tmp = str(OUT) + ".tmp"
    with open(tmp, "w") as fh:
        json.dump({"built": date.today().isoformat(), "about": __doc__.split("Usage:")[0].strip(), "rows": dict(sorted(rows.items()))}, fh, indent=1, ensure_ascii=False)
    os.replace(tmp, OUT)
    print(f"[OK] {len(rows)} rows")


if __name__ == "__main__":
    main()
