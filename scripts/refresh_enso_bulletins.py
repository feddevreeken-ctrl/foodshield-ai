#!/usr/bin/env python3
"""Agency ENSO bulletins — the four sites, as dated items for the news view.

These are NOT press coverage. They are the monitoring agencies' own products, and
the news view keeps them in a separate strip for that reason: a WMO update and a
Reuters piece about a WMO update are different kinds of evidence.

Every item must carry a date the agency published, parsed from the page. An
undated item is dropped rather than stamped with the collection time, because
"when did the agency say this" is the only thing that makes a bulletin useful.

One source is deliberately recorded as UNAVAILABLE rather than wired in:
NOAA Climate.gov's ENSO blog returns HTTP 200 with a fresh Last-Modified header
while its newest post is over a year old. That is the same trap this project has
already hit twice (wksst8110.for, rel_wksst9120.txt). Detected, not trusted.
"""
from __future__ import annotations

import json
import re
import sys
from datetime import datetime, timezone
from html import unescape
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from _common import DATA_DIR, http_get, write_json  # noqa: E402

UA = {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36"}

BOM_RNINO = "https://www.bom.gov.au/clim_data/IDCK000072/rnino_3.4.txt"
BOM_SOI = "https://www.bom.gov.au/clim_data/IDCKGSM000/soi.txt"
IRI_URL = "https://iri.columbia.edu/our-expertise/climate/forecasts/enso/current/"
# 2026-12-14: the iri.columbia.edu Quick Look froze at the October 2026 issue and points readers to the
# CCSR/IRI forecast site below, where the November issue appeared. Both are read; the newer issue wins.
IRI_NEW_URL = "https://forecast.ccsr.columbia.edu/forecasts/enso/forecast"
WMO_THEME = "https://wmo.int/themes/el-nino-la-nina-phenomena"
CG_BLOG = "https://www.climate.gov/news-features/department/enso-blog"

STALE_DAYS = {"weekly": 21, "monthly": 75, "news": 240}
MONTHS = ("january february march april may june july august september "
          "october november december").split()


def get(url: str) -> str:
    return http_get(url, timeout=60, headers=UA, retries=3).text


def strip_tags(html: str) -> str:
    html = re.sub(r"<(script|style).*?</\1>", " ", html, flags=re.S | re.I)
    return re.sub(r"\s+", " ", unescape(re.sub(r"<[^>]+>", " ", html)))


def age_days(iso: str) -> int:
    d = datetime.fromisoformat(iso.replace("Z", "+00:00"))
    if d.tzinfo is None:
        d = d.replace(tzinfo=timezone.utc)
    return (datetime.now(timezone.utc) - d).days


def bom_weekly() -> dict:
    """BoM's own weekly ocean reading, from the two feeds that are machine-readable.

    The ENSO Wrap-Up page itself returns 403 to a bare request and loads its text
    from a JSON path that is not reachable, so this reports the numbers BoM
    publishes rather than scraping prose it will not serve.
    """
    def last(txt: str) -> tuple[str, str, float]:
        rows = []
        for line in txt.splitlines():
            f = [p.strip() for p in line.split(",")]
            if len(f) == 3 and re.fullmatch(r"\d{8}", f[0]):
                try:
                    rows.append((f[0], f[1], float(f[2])))
                except ValueError:
                    pass
        if not rows:
            raise RuntimeError("BoM feed shape changed")
        return max(rows, key=lambda r: r[1])

    _, r_end, r_val = last(get(BOM_RNINO))
    _, s_end, s_val = last(get(BOM_SOI))
    end = datetime.strptime(r_end, "%Y%m%d").replace(tzinfo=timezone.utc)
    # The two files end on different days (the SOI is a 30-day window), so the
    # title names the SOI's own window and the item is dated by the newer file.
    s_dt = datetime.strptime(s_end, "%Y%m%d").replace(tzinfo=timezone.utc)
    return {
        "agency": "BoM Australia",
        "kind": "weekly",
        "title": ("Weekly relative Niño 3.4 " + ("%+.2f" % r_val) + " °C (week to " + end.strftime("%-d %b") + "), Troup SOI "
                  + ("%+.1f" % s_val) + " (30 days to " + s_dt.strftime("%-d %b") + ")"),
        "summary": ("BoM's operational ocean index for the week ending "
                    + end.strftime("%-d %B %Y")
                    + ". Its El Niño threshold is +0.8 °C, higher than CPC's +0.5. The SOI is "
                    + ("negative, the El Niño-like sign" if s_val < 0 else "positive, the La Niña-like sign")
                    + ", so the atmosphere is "
                    + ("coupled to the ocean signal." if s_val < 0 else "not reinforcing it.")),
        "published": max(end, s_dt).isoformat(),
        "url": "https://www.bom.gov.au/climate/enso/",
        "data_urls": [BOM_RNINO, BOM_SOI],
    }


def _iri_quick_look() -> dict:
    html = get(IRI_URL)
    text = strip_tags(html)
    m = re.search(r"(" + "|".join(MONTHS) + r")\s+(20\d\d)\s+Quick\s+Look", text, re.I)
    if not m:
        raise RuntimeError("IRI 'Quick Look' heading not found -- page shape changed")
    month, year = m.group(1).lower(), int(m.group(2))
    # IRI dates the page "Published: September 21, 2026". The "21 September 2026"
    # form is kept as a fallback; with neither, the first of the month stands in,
    # which is how the September issue was carried as 1 Sep for three weeks.
    d = re.search(r"Published:\s*(" + "|".join(MONTHS) + r")\s+(\d{1,2}),\s*(20\d\d)", text, re.I)
    if d and d.group(1).lower() == month:
        pub = datetime(int(d.group(3)), MONTHS.index(month) + 1, int(d.group(2)), tzinfo=timezone.utc)
    else:
        d = re.search(r"\b(\d{1,2})\s+(" + "|".join(MONTHS) + r")\s+(20\d\d)\b", text, re.I)
        if d and d.group(2).lower() == month:
            pub = datetime(int(d.group(3)), MONTHS.index(month) + 1, int(d.group(1)), tzinfo=timezone.utc)
        else:
            pub = datetime(year, MONTHS.index(month) + 1, 1, tzinfo=timezone.utc)
    return {
        "agency": "IRI / Columbia",
        "kind": "monthly",
        "title": m.group(0).strip() + " · ENSO forecast",
        "summary": ("The IRI/CPC plume and the consensus probabilistic forecast, issued monthly. "
                    "This is the forecast the page's own outlook language is checked against."),
        "published": pub.isoformat(),
        "url": IRI_URL,
    }


def _iri_probs(text: str) -> dict:
    """El Niño odds per season from the issue's own sentences: "probability of El Niño falls to 97% in April-June and 69% in May-July".
    Empty when the wording changes; the page then leaves the comparison out."""
    out = {}
    s = re.search(r"probability of El Ni\S+o (?:falls|drops|declines|rises|decreases|increases) to ([^.]{5,200})\.", text)
    for pct, a, b in re.findall(r"(\d{1,3})% in ([A-Z][a-z]+)[\u2013\u2014-]([A-Z][a-z]+)", s.group(1) if s else ""):
        if a.lower() in MONTHS and b.lower() in MONTHS and int(pct) <= 100:
            out[f"{a[:3]}-{b[:3]}"] = int(pct)
    return out


def _iri_ccsr() -> dict:
    """The CCSR/IRI forecast site. It names the issue month ("Issued November 2026") but no day; the page
    states issues are "Released on or about the 19th of each month", and that stated day is used, read
    from the page, with date_precision "month" on the item. Without the sentence the 1st stands in."""
    text = strip_tags(get(IRI_NEW_URL))
    m = re.search(r"Issued\s+(" + "|".join(MONTHS) + r")\s+(20\d\d)", text, re.I)
    if not m:
        raise RuntimeError("CCSR/IRI 'Issued <Month> <Year>' heading not found -- page shape changed")
    month, year = m.group(1).lower(), int(m.group(2))
    d = re.search(r"Released on or about the (\d{1,2})(?:st|nd|rd|th)", text, re.I)
    day = int(d.group(1)) if d else 1
    pub = datetime(year, MONTHS.index(month) + 1, day, tzinfo=timezone.utc)
    return {
        "agency": "IRI / Columbia",
        "kind": "monthly",
        "title": f"{month.capitalize()} {year} CCSR/IRI ENSO forecast",
        "summary": ("The IRI/CPC plume and the consensus probabilistic forecast, issued monthly. "
                    "This is the forecast the page's own outlook language is checked against."),
        "published": pub.isoformat(),
        "date_precision": "month",
        "url": IRI_NEW_URL,
        "probs": {"el_nino": _iri_probs(text)},
    }


def iri_monthly() -> dict:
    got, errs = [], []
    for fn in (_iri_ccsr, _iri_quick_look):
        try:
            got.append(fn())
        except Exception as e:  # noqa: BLE001
            errs.append(f"{fn.__name__}: {type(e).__name__}: {e}"[:120])
    if not got:
        raise RuntimeError("; ".join(errs))
    # Newer issue wins; on the same month the old page's exact "Published:" day is kept.
    best = dict(max(got, key=lambda r: (r["published"][:7], "date_precision" not in r)))
    if errs:
        # one of the two IRI pages failed: say which, so a legacy quick-look item is not read as the current product
        best["source_errors"] = errs
        if "date_precision" not in best and any(e.startswith("_iri_ccsr") for e in errs):
            best["legacy_page_fallback"] = True
            best["legacy_note"] = "the current IRI ENSO forecast page failed; this item is from the legacy quick-look page"
    return best


def wmo_news(limit: int = 3) -> list[dict]:
    idx = get(WMO_THEME)
    slugs, seen = [], set()
    for m in re.finditer(r'href="(/media/news/[^"#?]+)"', idx):
        if m.group(1) not in seen:
            seen.add(m.group(1))
            slugs.append(m.group(1))
    items = []
    for slug in slugs[:10]:
        url = "https://wmo.int" + slug
        try:
            page = get(url)
        except Exception:
            continue
        pm = re.search(r'article:published_time"[^>]*content="([^"]+)"', page) \
            or re.search(r'content="([^"]+)"[^>]*property="article:published_time"', page)
        tm = re.search(r'<meta property="og:title" content="([^"]+)"', page)
        if not pm or not tm:
            continue          # undated: drop, never stamp with collection time
        items.append({
            "agency": "WMO",
            "kind": "news",
            "title": unescape(tm.group(1)).strip(),
            "summary": "",
            "published": pm.group(1),
            "url": url,
        })
    items.sort(key=lambda i: i["published"], reverse=True)
    if not items:
        raise RuntimeError("no dated WMO item found")
    return items[:limit]


JMA_URL = "https://www.data.jma.go.jp/tcc/tcc/products/elnino/outlook.html"


def jma_monthly() -> dict:
    """JMA's monthly El Niño Outlook, issued around the tenth. The page dates
    itself ("Last Updated: 9 September 2026") and states its conclusion in the
    first sentences after that line."""
    text = re.sub(r"\s+", " ", strip_tags(get(JMA_URL)))
    m_t = re.search(r"El Ni[ñn]o Outlook\s*\(\s*([A-Za-z]+ 20\d\d)\s*-\s*([A-Za-z]+ 20\d\d)\s*\)", text)
    m_d = re.search(r"Last Updated:\s*(\d{1,2}) (" + "|".join(MONTHS) + r") (20\d\d)", text, re.I)
    if not (m_t and m_d):
        raise RuntimeError("JMA outlook page shape changed")
    pub = datetime(int(m_d.group(3)), MONTHS.index(m_d.group(2).lower()) + 1, int(m_d.group(1)),
                   tzinfo=timezone.utc)
    m_s = re.search(r"\)\s*((?:El Ni[ñn]o|La Ni[ñn]a|ENSO)[^.]*\.(?:[^.]*\.)?)", text[m_d.end():])
    return {
        "agency": "JMA",
        "kind": "monthly",
        "title": "El Niño Outlook, " + m_t.group(1) + " to " + m_t.group(2),
        "summary": ((m_s.group(1).strip() + " ") if m_s else "") + "Japan's monthly outlook, issued around the tenth.",
        "published": pub.isoformat(),
        "url": JMA_URL,
    }


ENFEN_URL = "https://enfen.imarpe.gob.pe/"
ES_MONTHS = {"enero": 1, "febrero": 2, "marzo": 3, "abril": 4, "mayo": 5, "junio": 6, "julio": 7,
             "agosto": 8, "septiembre": 9, "setiembre": 9, "octubre": 10, "noviembre": 11, "diciembre": 12}


def enfen_monthly() -> dict:
    """Peru's ENSO committee, the desk that rates the coastal El Niño an east-based
    event lands on first. Its home page lists the official communiqués with their
    dates ("Comunicado Oficial Enfen N° 16-2026 … | 14 Septiembre, 2026"); the
    alert level is read from the newest post headline that states one."""
    html = get(ENFEN_URL)
    text = re.sub(r"\s+", " ", strip_tags(html))
    m = re.search(r"Comunicado Oficial Enfen N[°º]\s*(\d+)\s*-\s*(20\d\d)\s+[\d.,]+\s*[KM]B\s*\|\s*(\d{1,2})\s+("
                  + "|".join(ES_MONTHS) + r"),?\s*(20\d\d)", text, re.I)
    if not m:
        raise RuntimeError("ENFEN page shape changed")
    n, yr = m.group(1), m.group(2)
    pub = datetime(int(m.group(5)), ES_MONTHS[m.group(4).lower()], int(m.group(3)), tzinfo=timezone.utc)
    state = re.search(r"Estado de(?:l)? sistema de alerta:\s*([^.]*?)(?:\s+(?:La|Tras)\b|\s*\.)", text, re.I)
    link = re.search(r'href="([^"]*comunicado-oficial-enfen-n-' + n + r'-' + yr + r'[^"]*)"', html)
    return {
        "agency": "ENFEN (Peru)",
        "kind": "monthly",
        "title": "Comunicado Oficial ENFEN N° " + n + "-" + yr,
        "summary": ("Peru's multisectoral ENSO committee; the communiqué sets the coastal El Niño alert level"
                    + (", stated as “" + state.group(1).strip() + "” in the newest post on the site" if state else "")
                    + ". Coastal Peru is where an east-weighted event lands first."),
        "published": pub.isoformat(),
        "url": unescape(link.group(1)) if link else ENFEN_URL,
    }


CPC_DISC = "https://www.cpc.ncep.noaa.gov/products/analysis_monitoring/enso_advisory/ensodisc.shtml"


def cpc_monthly() -> dict:
    """NOAA CPC's ENSO Diagnostic Discussion: the primary monthly bulletin, and
    the same desk whose ONI and weekly Niño 3.4 drive the hero. Parsed from the
    page's own markers: the issue date after "issued by", the Alert System
    Status line, and the first two sentences of the Synopsis."""
    txt = re.sub(r"\s+", " ", strip_tags(get(CPC_DISC)))
    m_date = re.search(r"issued by CLIMATE PREDICTION CENTER/NCEP/NWS\s+(\d{1,2} [A-Z][a-z]+ \d{4})", txt)
    m_stat = re.search(r"ENSO Alert System Status:\s*(.+?)\s+Synopsis:", txt)
    m_syn = re.search(r"Synopsis:\s*((?:[^.]*?\.){1,2})", txt)
    if not (m_date and m_stat and m_syn):
        raise RuntimeError("CPC discussion page shape changed")
    issued = datetime.strptime(m_date.group(1), "%d %B %Y").replace(tzinfo=timezone.utc)
    return {
        "agency": "NOAA CPC",
        "kind": "monthly",
        "title": "ENSO Alert System Status: " + m_stat.group(1).strip(),
        "summary": m_syn.group(1).strip() + " The monthly ENSO Diagnostic Discussion, issued on the second Thursday.",
        "published": issued.isoformat(),
        "url": CPC_DISC,
    }


def climate_gov_probe() -> dict:
    """Returns an 'unavailable' record. Kept as a live check, not a wired source."""
    text = strip_tags(get(CG_BLOG))
    dates = []
    for m in re.finditer(r"\b(" + "|".join(MONTHS) + r")\s+(\d{1,2}),\s*(20\d\d)\b", text, re.I):
        dates.append(datetime(int(m.group(3)), MONTHS.index(m.group(1).lower()) + 1,
                              int(m.group(2)), tzinfo=timezone.utc))
    if not dates:
        raise RuntimeError("no post dates parsed")
    newest = max(dates)
    return {"newest_post": newest.date().isoformat(), "age_days": (datetime.now(timezone.utc) - newest).days}


def main() -> int:
    items, unavailable = [], []

    def attempt(key, fn, many=False):
        try:
            r = fn()
            items.extend(r if many else [r])
        except Exception as e:  # noqa: BLE001
            unavailable.append({"key": key, "reason": f"{type(e).__name__}: {e}"[:200]})

    attempt("cpc_monthly", cpc_monthly)
    attempt("bom_weekly", bom_weekly)
    attempt("iri_monthly", iri_monthly)
    attempt("jma_monthly", jma_monthly)
    attempt("enfen_monthly", enfen_monthly)
    attempt("wmo_news", wmo_news, many=True)

    # climate.gov is probed, reported, and deliberately NOT wired in.
    try:
        cg = climate_gov_probe()
        unavailable.append({
            "key": "climate_gov_enso_blog",
            "url": CG_BLOG,
            "reason": (
                "Serves HTTP 200 with a fresh Last-Modified header, but its newest post is "
                + cg["newest_post"] + ", " + str(cg["age_days"]) + " days old. Treated as a "
                "frozen feed and excluded rather than published as current."),
            "newest_post": cg["newest_post"],
            "age_days": cg["age_days"],
        })
    except Exception as e:  # noqa: BLE001
        unavailable.append({"key": "climate_gov_enso_blog", "url": CG_BLOG,
                            "reason": f"{type(e).__name__}: {e}"[:200]})

    if not items:
        raise RuntimeError(
            "no agency bulletin reachable -- refusing to overwrite the existing file. "
            "Tried: " + ", ".join(u["key"] for u in unavailable))

    # 2026-10-04: one agency's site failing for one run (ENFEN's DNS from the CI runner) marked the whole file partial
    # and the page's source count dropped. Its last bulletin is still that agency's latest product until its cadence
    # runs out (the stale flag below says so), so it is carried over and the miss is recorded on the item.
    agency_of = {"cpc_monthly": "NOAA CPC", "bom_weekly": "BoM Australia", "iri_monthly": "IRI / Columbia",
                 "jma_monthly": "JMA", "enfen_monthly": "ENFEN (Peru)", "wmo_news": "WMO"}
    try:
        prev = json.loads((DATA_DIR / "enso_bulletins.json").read_text()).get("data", {}).get("bulletins") or []
    except (OSError, ValueError):
        prev = []
    have = {i["agency"] for i in items}
    for u in unavailable:
        ag = agency_of.get(u["key"])
        if not ag or ag in have:
            continue
        carried = [dict(i, carried_over=True, fetch_failed=u["reason"][:120]) for i in prev if i.get("agency") == ag]
        if carried:
            items.extend(carried)
            u["carried_over"] = len(carried)

    for it in items:
        try:
            a = age_days(it["published"])
            it["age_days"] = a
            it["stale"] = a > STALE_DAYS.get(it["kind"], 240)
        except Exception:  # noqa: BLE001
            it["stale"] = None
    items.sort(key=lambda i: i["published"], reverse=True)

    write_json(
        "enso_bulletins.json",
        {"bulletins": items, "unavailable": unavailable,
         "stale_after_days": STALE_DAYS},
        source="NOAA CPC; BoM Australia; IRI/Columbia; JMA; ENFEN (Peru); WMO",
        notes=("Agency products, not press coverage — the news view keeps them in their own "
               "strip. Every item carries the date its agency published it, parsed from the "
               "page; an undated item is dropped rather than stamped with the collection "
               "time. Items past their cadence are flagged stale rather than hidden. "
               "NOAA Climate.gov's ENSO blog is probed every run and deliberately excluded: "
               "it returns 200 with a fresh Last-Modified while its newest post is more "
               "than a year old."),
        status="ok" if not [u for u in unavailable if u["key"] != "climate_gov_enso_blog" and not u.get("carried_over")] else "partial",
    )
    print(f"enso_bulletins: {len(items)} items, {len(unavailable)} unavailable")
    for i in items:
        print(f"  {i['published'][:10]}  {i['agency']:14s} {i['title'][:64]}"
              + ("  [STALE]" if i.get("stale") else ""))
    for u in unavailable:
        print(f"  SKIP {u['key']}: {u['reason'][:110]}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
