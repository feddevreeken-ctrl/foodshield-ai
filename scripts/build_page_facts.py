#!/usr/bin/env python3
"""A few dated facts per page path, for readers that do not run JavaScript (AI search engines and link previews).

middleware.js puts them in the small text version of a page. Every line is a value already on the page, with its source and
date; a page without data gets no line. Runs at the end of run_all.py, after "Displayed FDRS".
OUTPUT: data/page_facts.json  {"data": {"as_of": ..., "home": [...], "elnino": [...], "country": {ISO: [...]}, "commodity": {slug: [...]}}}
"""
import json
from datetime import datetime

from _common import DATA_DIR, write_json

LEVELS = (("alert", "Alert"), ("warning", "Warning"), ("monitor", "Raised risk"), ("watch", "Early sign"))
CROP = {"sugar": ("sugarcane", "sugar_beet"), "palmoil": ("palm_oil",), "citrus": ("oranges", "lemons_limes", "grapefruit"), "oilseeds": ("rapeseed", "sunflower"), "pulses": ("beans", "peas", "lentils", "chickpeas", "cowpeas"), "sunoil": ("sunflower",), "rapeoil": ("rapeseed",), "soyoil": ("soybeans",)}


def load(name):
    return json.loads((DATA_DIR / name).read_text())["data"]


def day(iso):
    d = datetime.fromisoformat(iso[:10])
    return f"{d.day} {d:%b %Y}"


def band(s):
    """riskLabel() in index.html."""
    return "Low exposure" if s <= 25 else "Exposed" if s <= 50 else "Dependent" if s <= 75 else "Vulnerable" if s <= 88 else "Severe"


def places(rows, name):
    """The regions at Warning or Alert, worst first, at most six."""
    rows = sorted((r for r in rows if r["level"] in ("alert", "warning")), key=lambda r: (r["level"] != "alert", -((r.get("chance") or {}).get("pct") or 0)))
    out = []
    for r in rows[:6]:
        c = r.get("chance") or {}
        chance = f", {c['pct']}% chance of a poor harvest where {c['usual_pct']}% is usual" if c.get("tested") and c.get("pct") is not None and c.get("usual_pct") is not None else ""
        out.append(f"{name(r)}: {dict(LEVELS)[r['level']]}{chance}")
    return out + ([f"and {len(rows) - 6} more regions at Warning or Alert"] if len(rows) > 6 else [])


def counts(rows):
    n = [(label, sum(r["level"] == k for r in rows)) for k, label in LEVELS]
    return ", ".join(f"{v} at {label}" for label, v in n if v)


def up(s):
    return s[:1].upper() + s[1:]


def season(o):
    """SON 2026 -> Sep-Nov 2026."""
    i, m = "JFMAMJJASONDJF".index(o["season"]), "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec Jan Feb".split()
    return f"{m[i]}-{m[i + 2]} {o['year']}"


def build(crops, countries, enso, prices, seo):
    at, regions = crops["as_of_date"], crops["regions"]
    regions = regions if isinstance(regions, list) else list(regions.values())
    src = f"FoodShield crop levels, {day(at)}"
    where = lambda r: f"{r['crop_label']}, {r['area']}, {seo['countries'].get(r['iso'], r['country'])}"      # noqa: E731
    home = [f"{counts(regions)}, out of {len(regions):,} growing regions checked ({src})."] if counts(regions) else [f"No growing region is flagged ({src})."]
    home += [up(x) + "." for x in places(regions, where)]

    week, oni = enso["weekly_nino34"], enso["latest"]
    when = datetime.strptime(week["date"], "%d%b%Y")
    nino = [f"The Niño 3.4 sea surface was {week['anom']:+.1f} °C against normal in the week of {when.day} {when:%b %Y} (NOAA CPC).",
            f"The three-month Oceanic Niño Index for {season(oni)} was {oni['anom']:+.2f} °C (NOAA CPC)."]

    land = {}
    for iso, c in countries.items():
        lines, score = [], c.get("fdrs_displayed")
        if isinstance(score, (int, float)):
            lines.append(f"Food Disruption Risk Score: {round(score)} out of 100, {band(score)} (FoodShield, modelled, {day(c['fdrs_displayed_at'])}). It measures exposure to supply shocks, not hunger.")
        dep = c.get("import_dep") or {}
        if isinstance(dep.get("value"), (int, float)) and "FAOSTAT" in (dep.get("source") or ""):
            lines.append(f"Cereal import dependency: {dep['value']:.0f}% (FAOSTAT Food Balance Sheets, {dep['as_of']}).")
        mine = [r for r in regions if r["iso"] == iso]
        if mine:
            lines.append(f"Growing regions flagged: {counts(mine)}, out of {len(mine)} checked ({src})." if counts(mine) else f"None of its {len(mine)} growing regions is flagged ({src}).")
            lines += [up(x) + "." for x in places(mine, lambda r: f"{r['crop_label']}, {r['area']}")]
        if lines:
            land[iso] = lines

    goods = {}
    for slug in seo["commodities"]:
        lines, p = [], prices["series"].get(slug)
        if p and p.get("latest_value") is not None and p.get("latest_month"):
            month = datetime.strptime(p["latest_month"], "%Y-%m")
            lines.append(f"World price, {p['label']}: {p['latest_value']:,} {p['unit'].strip('()')} in {month:%b %Y} (World Bank Pink Sheet).")
        mine = [r for r in regions if r["crop"] in CROP.get(slug, (slug,))]
        if mine:
            lines.append(f"Growing regions flagged: {counts(mine)}, out of {len(mine)} checked ({src})." if counts(mine) else f"None of the {len(mine)} growing regions checked is flagged ({src}).")
            lines += [up(x) + "." for x in places(mine, lambda r: f"{r['area']}, {seo['countries'].get(r['iso'], r['country'])}")]
        if lines:
            goods[slug] = lines
    return {"as_of": at, "home": home, "elnino": nino, "country": land, "commodity": goods}


def main():
    seo = json.loads((DATA_DIR.parent / "seo.json").read_text())
    facts = build(load("crop_signals.json"), load("countries.json")["countries"], load("enso.json"), load("worldbank_pink_sheet.json"), seo)
    write_json("page_facts.json", facts, source="crop_signals.json, countries.json, enso.json, worldbank_pink_sheet.json", notes="Dated facts per page path for readers without JavaScript; used by middleware.js.", compact=True)


if __name__ == "__main__":
    main()
