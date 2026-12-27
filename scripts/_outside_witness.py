"""An outside witness beside our own reading: the European Commission's crop monitor naming a province (asap.json) and a reported loss of a
crop in a country (crop_reports.json). It moves a level by one step. It is not tested on past harvests; the reason text says who said it.

  monitor names the province     nothing of our own -> Early sign, our Early sign -> Raised risk. Never higher, and never for a crop that is only being sown, or tree crops: they are in leaf
                                 all year, and weak plants alone did not go with a poor harvest of them (perennial_test.json).
  a loss of 20% or more reported nothing of our own -> Early sign, our Early sign or Raised risk -> Warning. A report on a harvest that is still to be sown says nothing.
"""
import re
import unicodedata
from datetime import date

import _crop_ladder as CL

JRC_URL = "https://agricultural-production-hotspots.ec.europa.eu/"
ASAP_DAYS, REPORT_DAYS, LOSS = 75, 75, 20
TROUBLE = re.compile(r"deficit|below[- ]average|poor\b(?! house)|failure|drought|dryness|dry spell|flood|reduced|low (yield|productiv|biomass)", re.I)
CROP_WORD = re.compile(r"crop|biomass|harvest|yield|vegetation|sowing|planting|rain|growth|cereal|maize|wheat|sorghum|millet|rice", re.I)
GOOD = re.compile(r"favou?rable|good prospects|prospects are good|better than|not materiali[sz]ed|expected to (support|improve)|despite", re.I)


def plain(s):
    return " ".join(re.findall(r"[a-z0-9]+", "".join(ch for ch in unicodedata.normalize("NFKD", str(s or "")) if not unicodedata.combining(ch)).lower()))


def trouble(comment):
    """The sentences of the monitor's text that say a crop is in trouble."""
    said = re.split(r"(?<=[a-z)%]\.)\s+", " ".join(re.sub(r"\[?https?://[^\s\]]+\]?", "", str(comment or "")).split()))
    return [re.sub(r"^(However|Moreover|In addition|Additionally|Furthermore), (.)", lambda m: m[2].upper(), x).replace("dekads", "ten-day periods") for x in said if TROUBLE.search(x) and CROP_WORD.search(x) and not GOOD.search(x)]


def names_area(sentences, area):
    text = f" {plain(' '.join(sentences))} "
    parts = [plain(p) for p in re.split(r"[(),/;]|\band\b", str(area or ""))]
    return any(len(p) >= 4 and f" {p} " in text for p in parts)


def fresh(day, today, days):
    try:
        return 0 <= (today - date.fromisoformat(str(day)[:10])).days <= days
    except ValueError:
        return False


def report_for(reports, iso, crop, today):
    """The newest reported loss of this crop in this country, or None."""
    got = [r for r in reports or [] if r["iso"] == iso and crop in r["crops"] and r["drop_pct"] >= LOSS and fresh(r["date"], today, REPORT_DAYS)]
    return max(got, key=lambda r: r["date"]) if got else None


def lift(lad, r, asap, reports, today):
    """The level block after the outside witness. r: iso, crop, area, stage, perennial, disputed, running (the harvest being judged is still
    being brought in). A finished season, a disputed calendar and a level held from before are left alone."""
    closed = lad["level"] == "season_result"
    own = CL.STEP.get(lad["level"]) if lad["level"] in CL.STEP else CL.STEP.get(lad["result"]) if closed and r["running"] else None
    if own is None or own >= 3 or r["disputed"] or lad.get("held_from"):
        return lad
    step, say, who = own, "", None
    a = (asap or {}).get(r["iso"]) or {}
    if own < 2 and not r["perennial"] and r["stage"] != "planting" and a.get("hotspot_code") in (1, 2) and fresh(a.get("assessment_date"), today, ASAP_DAYS):
        said = trouble(a.get("comment"))
        if said and names_area(said, r["area"]):
            day = date.fromisoformat(str(a["assessment_date"])[:10])
            step, who = own + 1, "JRC ASAP"
            say = f"The European Commission's crop monitor names this province for weak crops ({day:%-d %b %Y})."
    got = report_for(reports, r["iso"], r["crop"], today) if r["perennial"] or r["stage"] not in ("planting", "off season") else None
    if got and (3 if own else 1) > step:
        step, who = 3 if own else 1, got["source"]
        say = f"{got['source']} reported on {date.fromisoformat(got['date']):%-d %b %Y}: \"{got['text']}\""
    if step == own:
        return lad
    ours = re.sub(r"\s*(One reading only, so it stops at Early sign\.|Not a warning: [^.]*\.)", "", str(lad["step_reason"] or "")).strip()
    text = f"{say} {'Our own reading agrees: ' + ours if own else 'Our own readings show no trouble here, so it is an Early sign.'}".strip()
    new = {**lad, "own": {"level": lad["level"], "step_reason": lad["step_reason"], "hazard": lad["hazard"]}, "witness": {"source": who, **({"url": got["url"], "date": got["date"]} if got and who == got["source"] else {"url": JRC_URL, "date": str(a.get("assessment_date"))[:10]})},
           "step_reason": text, "hazard": lad["hazard"] or "report", "one_signal": own == 0}
    if closed and step < 2:      # an Early sign closes when the harvest starts, as every Early sign does
        return {**new, "result": CL.STEPS[step]}
    return {**new, "level": CL.STEPS[step], "step": step, "result": None, "confirmed": step >= 3, "step_reason": ("The harvest is being brought in. " if closed else "") + text}
