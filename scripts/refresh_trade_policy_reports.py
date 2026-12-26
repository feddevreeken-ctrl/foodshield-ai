"""refresh_trade_policy_reports.py - export measures as reported by the AMIS Market Monitor -> data/trade_policy_reports.json

Why: data/trade_restrictions.json is kept by hand, so a new ban showed only after a person typed it in. AMIS (the G20
Agricultural Market Information System at FAO) publishes each new farm trade measure once a month, ten issues a year (none
in January and August), as a keyless JSON page. This step reads the items about exports. They are REPORTS, not checked
legal texts: the page and the crop signals name AMIS and never call one "in force". A person can then confirm it and add
it to trade_restrictions.json.
Limits: a measure of late July is reported in September; only wheat, maize, rice, soybeans, vegetable oils, fertilizer and
biofuels are followed; the direction (tighter, looser) is read from the wording and left null when unclear.
Terms: FAO website content, use with credit in non-commercial products (fao.org/contact-us/terms). Short items, credited.

OUTPUT data: [{iso, country, group, crops, date, direction, text, issue_date, source, source_url}], newest first, kept KEEP_DAYS.
"""
from __future__ import annotations

import html
import json
import re
from datetime import date, datetime, timedelta, timezone

from _common import DATA_DIR, http_get, keep_last_good, write_json
from _news_gazetteer import ALIASES, COUNTRY_NAMES

URL = "https://www.amis-outlook.org/content/api/market-monitor-policy-developments?populate=*"
PAGE = "https://www.amis-outlook.org/amis-monitoring/market-monitor"
OUT = "trade_policy_reports.json"
KEEP_DAYS = 180
FIELDS = {"wheat": ["wheat"], "maize": ["maize"], "rice": ["rice"], "soybean": ["soybeans"],
          "vegetableOils": ["palm_oil", "soybeans", "sunflower", "rapeseed"], "fertilizers": [], "board": []}
OILS = {"palm": "palm_oil", "soybean": "soybeans", "soya": "soybeans", "sunflower": "sunflower", "rapeseed": "rapeseed", "canola": "rapeseed"}
NAMED = {**OILS, "wheat": "wheat", "maize": "maize", "corn": "maize", "rice": "rice", "barley": "barley", "sorghum": "sorghum", "sugar": "sugarcane"}
CURB = r"(?:ban|bans|quotas?|dut(?:y|ies)|tax(?:es)?|lev(?:y|ies)|restrictions?|licen[cs]\w*|permits?|prohibition|controls?|suspension|minimum price)"
EXPORT = re.compile(rf"\bexport (?:\w+ ){{0,2}}{CURB}\b|\b(?:bann?\w*|prohibit\w*|suspend\w*|restrict\w*|halt\w*|curb\w*|tax(?:es|ed)?|dut(?:y|ies)) (?:[\w,'-]+ ){{0,8}}exports?\b|\bexports? (?:[\w,'-]+ ){{0,6}}(?:banned|prohibited|suspended|restricted|resumed|allowed)\b", re.I)
LOOSER = re.compile(r"\b(lift\w*|remov\w*|eas(?:e|ed|es|ing)|resum\w*|abolish\w*|scrapp?\w*|eliminat\w*|end(?:ed|s) (?:the|its)|reduc\w* (?:the |its )?(?:\w+ ){0,3}export (?:dut|tax|lev)\w*|cut (?:the |its )?(?:\w+ ){0,3}export (?:dut|tax|lev)\w*|set (?:\w+ ){0,6}to zero)\b", re.I)
TIGHTER = re.compile(r"\b(impos\w*|introduc\w*|bann?\w*|prohibit\w*|suspend\w*|extend\w*|quota|rais\w* (?:the |its )?(?:\w+ ){0,3}export|increas\w* (?:the |its )?(?:\w+ ){0,3}export (?:dut|tax|lev)\w*|restrict\w*|halt\w*)\b", re.I)
MONTHS = {m: i for i, m in enumerate("January February March April May June July August September October November December".split(), 1)}
_NAMES = {**{str(n).lower(): iso for iso, ns in COUNTRY_NAMES.items() for n in ([ns] if isinstance(ns, str) else ns)}, "russian federation": "RUS", **ALIASES} \
    if COUNTRY_NAMES and len(next(iter(COUNTRY_NAMES))) == 3 else {**{k.lower(): v for k, v in COUNTRY_NAMES.items()}, "russian federation": "RUS", **ALIASES}


def country(text):
    """ISO3 of the first country named, or None."""
    low = text.lower()
    at = [(m.start(), -len(n), iso) for n, iso in _NAMES.items() if (m := re.search(rf"\b{re.escape(n)}\b", low))]
    return min(at)[2] if at else None


def items(field, body, issue):
    """The export measures in one section of an issue."""
    out = []
    for li in re.findall(r"<li>(.*?)</li>", body or "", re.S | re.I):
        text = re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", "", li))).strip()
        first = re.split(r"(?<=[a-z\d)])\. (?=[A-Z])", text)[0]
        d = re.match(r"(?:On|From|Effective) (\d{1,2}) (\w+)", text)
        iso = country(first)
        if not EXPORT.search(first) or not iso:
            continue
        when = None
        if d and d.group(2) in MONTHS:
            m = MONTHS[d.group(2)]
            when = date(issue.year - (m > issue.month), m, int(d.group(1))).isoformat()
        named = sorted({c for w, c in NAMED.items() if re.search(rf"\b{w}", first, re.I)})
        loose, tight = bool(LOOSER.search(first)), bool(TIGHTER.search(first))
        out.append({"iso": iso, "group": field, "crops": named if field in ("vegetableOils", "board") and named else FIELDS[field],
                    "date": when or issue.isoformat(), "direction": "looser" if loose and not tight else "tighter" if tight and not loose else None,
                    "text": first.rstrip(".")[:280], "issue_date": issue.isoformat(), "source": "AMIS Market Monitor (FAO)", "source_url": PAGE})
    return out


def merge(old, new, today):
    """Stored reports plus the new issue's, one per country, date and text, not older than KEEP_DAYS."""
    keep = {(r["iso"], r["date"], r["text"]): r for r in [*(old or []), *new]}
    lo = (today - timedelta(days=KEEP_DAYS)).isoformat()
    return sorted((r for r in keep.values() if r["date"] >= lo), key=lambda r: (r["date"], r["iso"]), reverse=True)


def main():
    try:
        d = http_get(URL, timeout=60).json()["data"]
        d = d[0] if isinstance(d, list) else d
        d = d.get("attributes", d)
        issue = date.fromisoformat(d["publishedAt"][:10])
        if not any(d.get(f"text_{f}") for f in FIELDS):
            raise RuntimeError("no section text in the answer")
    except Exception as e:
        print(f"[FAIL] AMIS policy developments: {e}")
        keep_last_good(OUT, f"AMIS policy developments fetch failed: {e}")
    try:
        old = json.loads((DATA_DIR / OUT).read_text())["data"]
    except (OSError, ValueError, KeyError):
        old = []
    new = [i for f in FIELDS for i in items(f, d.get(f"text_{f}"), issue)]
    rows = merge(old, new, datetime.now(timezone.utc).date())
    write_json(OUT, rows, source="AMIS Market Monitor, policy developments (FAO)", meta={"issue_date": issue.isoformat(), "in_issue": len(new)},
               notes="Export measures as AMIS reports them, once a month (no issue in January and August). Reports, not checked legal texts; "
                     "never shown as in force. direction is read from the wording, null when unclear.")
    print(f"[OK] trade policy reports: {len(new)} export items in the issue of {issue}, {len(rows)} kept")


if __name__ == "__main__":
    main()
