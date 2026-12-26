"""_conflict_rules.py - when fighting counts as a trigger for crops, and where. Used by refresh_hapi_conflict.py (which
writes the verdict into hapi_conflict.json) and _crop_disruption.py (which names the growing regions). 2026-12-26.

Why not one line for every country: 1,000 deaths in three months missed whole wars in small countries and fired on gang
war in cities. The lines now:
  province   ACLED gives provinces for 24 crisis countries. A growing region is in a conflict zone when its own province
             had PROVINCE_DEATHS or more deaths in three months. The Uppsala Conflict Data Program calls 25 battle deaths
             in a YEAR an armed conflict; the same number in a quarter is our stricter line.
  country    everywhere else only a national total exists. It counts at COUNTRY_DEATHS in three months (the pace of
             Uppsala's line for a war, 1,000 a year) AND only when it is also heavy for the country: PER_MILLION deaths per
             million people, or TIMES_USUAL times the country's own median quarter of the three years before.
  crime      countries where ACLED's deaths come mostly from gangs and police raids, largely in cities, are left out of
             crop warnings. The list is a FoodShield judgement; the deaths stay in the file.
Deaths are political violence only. ACLED's "civilian targeting" is a subset of it, not a second pile.
"""
from __future__ import annotations

import re
import unicodedata

PROVINCE_DEATHS = 25
COUNTRY_DEATHS = 250
PER_MILLION = 10
TIMES_USUAL = 2
CRIME = {"BRA", "MEX", "ECU", "GTM", "HND", "SLV", "JAM", "TTO"}

# Our region names that ACLED's province list spells or cuts differently.
ALIAS = {
    "UKR": {"cherkasy": ["Cherkaska"], "chernihiv": ["Chernihivska"], "dnipropetrovsk": ["Dnipropetrovska"], "kharkiv": ["Kharkivska"],
            "khmelnytskyi": ["Khmelnytska"], "kiev": ["Kyivska"], "kyiv": ["Kyivska"], "kirovohrad": ["Kirovohradska"], "lviv": ["Lvivska"],
            "mykolaiv": ["Mykolaivska"], "odesa": ["Odeska"], "odessa": ["Odeska"], "poltava": ["Poltavska"], "rivne": ["Rivnenska"],
            "ternopil": ["Ternopilska"], "vinnytsia": ["Vinnytska"], "volyn": ["Volynska"], "zaporizhzhia": ["Zaporizka"],
            "zhytomyr": ["Zhytomyrska"], "kherson": ["Khersonska"], "sumy": ["Sumska"], "donetsk": ["Donetska"], "luhansk": ["Luhanska"]},
    # Burkina Faso renamed its regions in 2025; ours are provinces.
    "BFA": {"boulgou": ["Nakambe"], "boulkiemde": ["Nando"], "centre ouest": ["Nando"], "centre nord": ["Koulse"], "sanmatenga": ["Koulse"],
            "comoe": ["Tannounyan"], "ganzourgou": ["Oubri"], "gnagna": ["Est"], "houet": ["Guiriko"], "kenedougou": ["Guiriko"], "tuy": ["Guiriko"],
            "kossi": ["Boucle du Mouhoun"], "mouhoun": ["Boucle du Mouhoun"], "soum": ["Sahel"], "yatenga": ["Yaadga"]},
    "CMR": {"southwest": ["South-West"]},
    "COD": {"bandundu": ["Kwango", "Kwilu", "Maï-Ndombe"], "katanga": ["Haut-Katanga", "Haut-Lomami", "Lualaba", "Tanganyika"],
            "north kivu": ["Nord-Kivu"], "orientale": ["Ituri", "Bas-Uele", "Haut-Uele", "Tshopo"]},
    "ETH": {"arsi and bale": ["Oromia"], "north shewa highlands": ["Amhara"], "southern nations": ["Central Ethiopia", "South West Ethiopia", "Sidama"]},
    "HTI": {"plateau central": ["Centre"]}, "LBN": {"beqaa": ["Bekaa", "Baalbek-El Hermel"]}, "MLI": {"wassoulou": ["Sikasso"]},
    "MMR": {"bago": ["Bago (East)", "Bago (West)"], "shan state": ["Shan (East)", "Shan (North)", "Shan (South)"]},
    "SDN": {"al jazirah": ["Aj Jazirah"], "kordofan": ["North Kordofan", "South Kordofan", "West Kordofan"]},
    "SOM": {"lower shebelle": ["Lower Shabelle"]}, "SYR": {"al hasakah": ["Al-Hasakeh"]}, "YEM": {"al hudaydah": ["Al Hodeidah"]},
}


def norm(s) -> str:
    return re.sub(r"[^a-z]+", " ", unicodedata.normalize("NFD", str(s or "")).encode("ascii", "ignore").decode().lower()).strip()


def provinces_of(iso, admin1, area, names) -> list[str]:
    """ACLED provinces a growing region lies in, from its own province or area name; [] when it cannot be placed."""
    text = f" {norm(admin1)} | {norm(area)} "
    got = [n for n in names if norm(n) and f" {norm(n)} " in text]
    # "South Kordofan" also contains our loose "Kordofan": the exact names win over the alias
    # and a longer name over one inside it ("North Darfur" over "North").
    got = [n for n in got if not any(n != m and f" {norm(n)} " in f" {norm(m)} " for m in got)]
    return got or [n for key, to in ALIAS.get(iso, {}).items() if f" {key} " in text for n in to if n in names]


def national_verdict(iso, deaths, per_million, usual) -> dict:
    """{"counts": bool, "why": str} for a country with only a national total."""
    if iso in CRIME:
        return {"counts": False, "why": "mostly organised crime, not a crop trigger (FoodShield judgement)"}
    if deaths < COUNTRY_DEATHS:
        return {"counts": False, "why": f"under {COUNTRY_DEATHS} deaths in three months"}
    if per_million is not None and per_million >= PER_MILLION:
        return {"counts": True, "why": f"{per_million:.0f} deaths per million people in three months"}
    if usual is not None and deaths >= TIMES_USUAL * max(usual, 1):
        return {"counts": True, "why": f"{deaths / max(usual, 1):.1f} times its usual quarter ({usual:,.0f})"}
    if usual is None:
        return {"counts": False, "why": "low for its population; its usual level could not be read, so that was not compared"}
    return {"counts": False, "why": "not above the country's own usual, and low for its population"}
