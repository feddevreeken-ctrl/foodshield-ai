#!/usr/bin/env python3
"""Reported crop losses: a dated news sentence that names one country, one crop and a fall of its harvest, output or deliveries in per cent.

Read every run from public feeds (allAfrica country and farming feeds, CNBC Africa's news sitemap, Cocoa Post) and from the site's own news
file. A sentence is kept for KEEP_DAYS. It is a claim by its publisher; _outside_witness.py decides what it may do to a crop level.
Prices, exports by value, stocks and rises are not losses of a crop and are left out, as is a sentence about an earlier year.
"""
import html
import re
import time
import xml.etree.ElementTree as ET
from datetime import date, datetime, timedelta, timezone
from email.utils import parsedate_to_datetime

import _news_corridors as NC
import _news_taxonomy as NT
from _common import http_get, keep_last_good, load_input, stored, write_json
from _crop_disruption import _crops

OUT, KEEP_DAYS = "crop_reports.json", 90
AA = "https://allafrica.com/tools/headlines/rdf/{}/headlines.rdf"
FEEDS = [("allAfrica", AA.format(x)) for x in ("agriculture", "cotedivoire", "ghana", "westafrica", "eastafrica", "southernafrica", "centralafrica")] + [
    ("CNBC Africa", "https://backend.cnbcafrica.com/api/feeds/content/news"), ("Cocoa Post", "https://thecocoapost.com/feed/")]
WHAT = r"(?:crops?|harvests?|production|output|deliveries|arrivals|yields?)"
DOWN = r"(?:plunge[sd]?|fell|falls?|fallen|drop(?:s|ped)?|down|declin(?:e|es|ed)|slump(?:s|ed)?|cut|shr[aiu]nk|slid(?:es)?|lower|below|decrease[sd]?|tumble[sd]?)"
PCT = r"(\d{1,2}(?:\.\d+)?)\s?(?:%|per ?cent|percent)"
LOSS = re.compile(rf"\b{WHAT}\b[^.;]{{0,90}}?\b{DOWN}\b[^.;]{{0,40}}?(?<!to )(?<!from ){PCT}(?! of\b)", re.I)
NOT_CROP = re.compile(r"\b(prices?|earnings|revenues?|value|stocks?|imports?|inflation|shares|profits?|cost|grind(?:ings?)?|processing|demand)\b", re.I)
HEDGE = re.compile(r"\b(could|might|would|will|risks?|risking|fears?|feared|threatens?|expect(?:s|ed)?|forecasts?|projected|likely|set to|not|never|no longer|denie[sd]|unless|if)\b|\bmay (?=[a-z])", re.I)   # what might happen, or did not, is no reported loss
NOT_FIELD = re.compile(r"\b(strikes?|smuggl\w+|blockade|protests?|boycott|hoard\w*|withh[eo]ld\w*|power cuts?|port closure)\b", re.I)      # fewer deliveries for another reason than the crop
UP = re.compile(r"\b(rise[sn]?|rose|up|higher|increas\w+|grow\w*|record high|recover\w*)\b", re.I)


def loss(text, today):
    """(per cent, sentence) of the first sentence that reports a fall of a crop, or None."""
    for s in re.split(r"(?<=[a-z)%]\.)\s+", " ".join(html.unescape(re.sub(r"<[^>]+>", " ", str(text or ""))).split())):
        m = LOSS.search(s)
        years = [int(y) for y in re.findall(r"\b(20\d\d)\b", s)]
        if m and not NOT_CROP.search(m.group(0)) and not UP.search(m.group(0)) and not HEDGE.search(s[:m.end()]) and not NOT_FIELD.search(s) and (not years or max(years) >= today.year - (today.month < 4)):
            return float(m.group(1)), re.sub(r"^\[[^\]]+\]\s*", "", s), s[:m.end()]
    return None


def crops_in(text):
    low = f" {NT.normalize_title(text)} "
    return _crops([k for k, words in NT.NEWS_SYNONYMS.items() if any(NT.contains_term(low, w) for w in words)])


def claim(title, body, source, url, day, today):
    """One row, or None. The country and the crop must be the only ones the headline or the sentence names."""
    got = loss(body, today) or loss(title, today)
    if not got:
        return None
    pct, text, upto = got
    isos = NC.detect_countries(text) or NC.detect_countries(title)      # the sentence with the loss says whose it is; the headline only where it is silent
    crops = crops_in(upto) or crops_in(text) or crops_in(title)
    if len(isos) != 1 or not crops or len(crops) > 2:
        return None
    return {"iso": isos[0], "crops": crops, "drop_pct": int(pct), "text": text[:260].rstrip() + ("..." if len(text) > 260 else ""), "title": html.unescape(title), "source": source, "url": url, "date": day}


def day_of(s):
    s = str(s or "").strip()
    try:
        return (parsedate_to_datetime(s) if "," in s else datetime.fromisoformat(s.replace("Z", "+00:00"))).date().isoformat()
    except (ValueError, TypeError):
        return None


def read_feed(body):
    """[(title, text, url, day)] of an RSS feed or a news sitemap."""
    out, root = [], ET.fromstring(body)
    tag = lambda e: e.tag.rsplit("}", 1)[-1]      # noqa: E731
    for it in (e for e in root.iter() if tag(e) in ("item", "url")):
        d = {tag(x): (x.text or "").strip() for x in it.iter() if x.text}
        url, day = d.get("link") or d.get("loc") or "", day_of(d.get("pubDate") or d.get("publication_date") or d.get("lastmod"))
        if d.get("title") and url.startswith("https://") and day:
            out.append((d["title"], d.get("description", ""), url.replace("https://cms.cnbcafrica.com/", "https://www.cnbcafrica.com/"), day))
    return out


def main():
    today, rows, bad = datetime.now(timezone.utc).date(), [], []
    for source, url in FEEDS:
        try:
            r = http_get(url, timeout=30, retries=2)
            rows += [c for t, b, u, d in read_feed(r.content) if (c := claim(t, b, source, u, d, today))]
        except Exception as e:      # one feed that is down does not stop the others; it is named in the file
            bad.append(f"{url}: {type(e).__name__}")
        time.sleep(1)               # allAfrica asks for one second between requests
    if len(bad) == len(FEEDS):
        keep_last_good(OUT, "no feed answered", *bad)
        return
    news, _m, problem = load_input("commodity_news.json", 7)
    for it in ([] if problem else (news or {}).get("items") or []):
        c = claim(it.get("title") or "", "", it.get("source"), it.get("url"), day_of(it.get("published_at")), today)
        rows += [c] if c and c["date"] and str(c["url"]).startswith("https://") else []
    old = ((stored(OUT) or {}).get("data") or {}).get("reports") or []
    first = (today - timedelta(days=KEEP_DAYS)).isoformat()
    keep = {r["url"]: r for r in [*old, *rows] if first <= r["date"] <= today.isoformat()}
    out = sorted(keep.values(), key=lambda r: (r["date"], r["url"]), reverse=True)
    write_json(OUT, {"as_of": today.isoformat(), "reports": out, "feeds_read": len(FEEDS) - len(bad), "feeds_failed": bad}, source="allAfrica, CNBC Africa and Cocoa Post news feeds; data/commodity_news.json",
               notes=f"Sentences that name one country, one crop and a fall in per cent, kept {KEEP_DAYS} days. Each is a claim by its publisher, not a measurement.", status="partial" if bad else "ok")
    print(f"[OK] crop reports: {len(out)} kept, {len(rows)} seen now, {len(bad)} feeds failed")


if __name__ == "__main__":
    main()
