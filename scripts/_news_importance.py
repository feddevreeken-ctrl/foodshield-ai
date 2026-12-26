"""News importance: stories, event types, a written score table, agency confirmation.

WHAT THIS DOES
  Takes the headline items refresh_commodity_news.py has already filtered and
  annotated, and:
    1. clusters headlines about the same event into STORIES
       (title similarity, or a looser title match plus the same country,
       commodity and event type, all within 72 h of each other);
    2. classifies each story into one event type by keyword rules;
    3. scores it with the rule table below, every point traceable to a number;
    4. checks it against agency feeds already in data/ and marks it
       "agency-confirmed" (with the agency record) or "publisher claim".

WHY THE SCORE IS PUBLISHED NOW (and the old internal relevance score is not)
  The internal relevance/trust/recency score in refresh_commodity_news.py stays
  internal: it is a measurement of our keyword list. This score is different in
  kind. It is a sum of named rules over sourced inputs (corridor tonnage from
  the trade atlas, exporter share from USDA PSD balances, a count of outlets,
  a match against an agency record), and every story carries the list of rules
  that fired with the number that drove each. Nothing here is a black box, and
  the UI shows the reasons, not just the total.

RULE TABLE  (points; the UI and validate_data.py read RULES_DOC verbatim)
  event_type      export restriction 30, conflict/port/logistics 22,
                  crop damage/weather 20, disease/pest 18, policy/tariff 15,
                  harvest estimate revision 12, price spike 12,
                  famine or hunger crisis 30, demand/import tender 8, other 0
  corridor_kt     largest trade corridor the story touches (atlas, kt):
                  >=5,000 -> 25, >=1,000 -> 18, >=250 -> 12, >=50 -> 6
  exporter_share  named country's share of world exports of the crop
                  (USDA PSD via the atlas): >=20% -> 20, >=10% -> 14,
                  >=5% -> 8, >=2% -> 4
  chokepoint      a named chokepoint, by importing countries whose food
                  imports route through it (chokepoint_flows.json):
                  30+ -> 18, 10+ -> 12, 1+ -> 6
  sources         independent outlets carrying the story:
                  2 -> 8, 3-4 -> 14, 5+ -> 20
  agency          an agency record matches (trade_restrictions, GDACS
                  Orange/Red, early-warning alert/warning, crop-stress flag):
                  +25
  ipc_context     a named country has >=20% of the IPC-analysed population in
                  Phase 3+: +6 (context, NOT confirmation)
  regional        an outlet based in a named country carries it: +6
  food_route      conflict/port/logistics story on a food route (names food,
                  feed, fertiliser or grain, a staple, or a chokepoint 10+
                  countries import food through): +20
  corridor_kt and exporter_share count staples and inputs only (STAPLES).
  recency         total x 0.5^(hours since last seen / 72)
  tiers           Major >= 55, event type not "other", and at least one of: agency-confirmed,
                  2+ outlets, corridor >= 1,000 kt.
                  Notable >= 30 and event type not "other". Background otherwise.
"""
import json
import math
import re
from datetime import datetime, timezone
from pathlib import Path

try:
    from _news_corridors import headline_frame, _SURFACE_FORMS, US_TOKEN
except Exception:  # pragma: no cover
    headline_frame = None
    _SURFACE_FORMS = []
    US_TOKEN = re.compile(r"(?!)")

# Agency acronyms the gazetteer maps to a country ("USDA" -> USA). They name the
# reporter, not the place, so they never decide where a story sits on the map.
_REPORTER_ACRONYMS = re.compile(r"\b(usda|fas|conab|abares|ifpri)\b")


def place_iso(title, countries):
    """The country a story is ABOUT: the named country appearing earliest in the
    headline, ignoring agency acronyms. Falls back to the first named country."""
    if not countries:
        return None
    low = " " + _REPORTER_ACRONYMS.sub(" ", (title or "").lower()) + " "
    best, pos = None, 10 ** 9
    for form, iso in _SURFACE_FORMS:
        if iso not in countries:
            continue
        m = re.search(r"\b" + re.escape(form) + r"\b", low)
        if m and m.start() < pos:
            best, pos = iso, m.start()
    us = US_TOKEN.search(title or "")
    # +1 lines the position up with the space padded onto `low`
    if us and "USA" in countries and not (title or "").isupper() and us.start() + 1 < pos:
        best = "USA"
    return best or countries[0]

DATA_DIR = Path(__file__).resolve().parents[1] / "data"

CLUSTER_WINDOW_H = 72.0
HALF_LIFE_H = 72.0
TIER_MAJOR = 55.0
TIER_NOTABLE = 30.0

RULES_DOC = [
    {"rule": "event_type", "text": "Event type: export restriction 30, famine or hunger crisis 30, conflict/port/logistics 22, strike or walkout 20, crop damage/weather 20, disease/pest 18, policy/tariff 15, harvest estimate revision 12, price spike 12, demand/import tender 8, other 0"},
    {"rule": "corridor_kt", "text": "Largest trade corridor touched (trade atlas, kt; staples and inputs only): 5,000+ = 25, 1,000+ = 18, 250+ = 12, 50+ = 6"},
    {"rule": "exporter_share", "text": "Named country's share of world exports of a staple or input (USDA PSD): 20%+ = 20, 10%+ = 14, 5%+ = 8, 2%+ = 4"},
    {"rule": "chokepoint", "text": "Named chokepoint, by importing countries whose food imports route through it (chokepoint_flows): 30+ = 18, 10+ = 12, 1+ = 6"},
    {"rule": "sources", "text": "Independent outlets carrying the story: 2 = 8, 3-4 = 14, 5+ = 20"},
    {"rule": "agency", "text": "Matching agency record (export-restriction tracker, GDACS Orange/Red, early-warning alert/warning, crop-stress flag): +25"},
    {"rule": "ipc_context", "text": "Named country with 20%+ of the IPC-analysed population in Phase 3+: +6 (context, not confirmation)"},
    {"rule": "regional", "text": "Carried by an outlet based in a named country: +6"},
    {"rule": "food_route", "text": "Conflict, port or logistics story on a food route (names food, feed, fertiliser or grain, a staple, or a chokepoint 10+ countries import food through): +20"},
    {"rule": "recency", "text": "Total halves every 72 hours since the story was last seen"},
    {"rule": "tier", "text": "Major: 55+, a classified event type, and agency-confirmed, 2+ outlets or a 1,000+ kt corridor. Notable: 30+ and a classified event type. Background: the rest"},
]

# ── Event types: first matching rule wins, in this order ─────────────────────
_LOGI = r"(ports?|shipping|freight|convoys?|rail|canal|strait|corridor|vessels?|tankers?|ships?|cargo(es)?|terminals?)"
_DISR = r"(disrupt\w*|halt\w*|clos(e|ed|es|ure)\w*|congest\w*|delay\w*|strikes?|attack\w*|block\w*|suspend\w*|divert\w*|reroute\w*|mines?|seiz\w*|stuck|stranded)"
_REVISE = r"(cuts?|raises?|lowers?|trims?|revises?|slashes?|ups|boosts?|downgrades?|upgrades?)"
# A drone is only conflict when it hits something; farm drones are not war.
_HIT = r"(hits?|struck|strikes?|attack\w*|damag\w+|destroy\w*)"
_DRONE = r"\bdrones?\b.{0,40}\b" + _HIT + r"\b|\b" + _HIT + r"\b.{0,40}\bdrones?\b"
# 2026-12-24 (owner: "labour walkouts"): a work stoppage needs a worker, a union or a walkout word; "strike" alone is an
# attack, a lightning strike or a strike price.
_WORK = (r"(workers?|labou?r(ers)?|unions?|dock(er|work(er)?)s?|longshore\w*|stevedores?|port|truck(er)?s?|lorry drivers?|drivers?|rail(way|road)?|"
         r"farm(er)?s?|farmworkers?|plantation|mill(er)?s?|pilots?|customs|inspectors?|crews?|staff|employees?|general|national|nationwide|grain)")
_STOP = r"(strikes?|striking|walk ?outs?|walk off|lock ?outs?|stoppages?|picket\w*)"
EVENT_TYPES = [
    ("export_restriction", "Export restriction", 30, [
        r"export (ban|bans|banned|restriction|restrictions|curb|curbs|quota|quotas|tax|taxes|levy|duty|duties|permit|permits|licen[cs]e)",
        r"(bans?|banned|halts?|halted|suspends?|suspended|restricts?|curbs?|limits?|caps?) \w*\s*exports?",
        r"minimum export price", r"exports? (halted|suspended|banned|curbed)",
    ]),
    ("labour_action", "Strike or walkout", 20, [
        r"\b" + _WORK + r"('s?)?\s+(\w+\s+)?" + _STOP + r"\b(?! (price|zone|on|hits?|kills?))", r"\b" + _WORK + r"\b.{0,25}\b(go|goes|going|went|vote|votes|voted|threaten\w*|plan\w*|call\w*|end|ends|ended|begin|began|start\w*|launch\w*|extend\w*|suspend\w*)\b.{0,20}\b" + _STOP + r"\b",
        r"\bon strike\b", r"\bindustrial action\b", r"\bwork stoppages?\b", r"\bwalk ?outs?\b", r"\bstrike (action|ballot|notice|vote|threat)\b",
    ]),
    ("disease_pest", "Disease or pest", 18, [
        r"outbreak", r"bird flu", r"avian (flu|influenza)", r"\bh5n1\b", r"swine fever", r"\basf\b",
        r"foot and mouth", r"\blocusts?\b", r"armyworm", r"\bpests?\b", r"\bblight\b", r"\bdisease\b",
        r"\bculled?\b", r"\bculls?\b", r"\bscrewworm\b", r"\bfungus\b",
    ]),
    ("harvest_revision", "Harvest estimate revision", 12, [
        _REVISE + r" .{0,50}(forecast|estimate|outlook|production|crop|harvest|output|yields?)",
        r"(forecast|estimate|outlook|production|crop|harvest|output)s? .{0,20}(cut|raised|lowered|revised|trimmed|slashed|downgraded|upgraded)",
        r"\bwasde\b", r"\bconab\b", r"\babares\b",
    ]),
    ("conflict_logistics", "Conflict, port or logistics", 22, [
        _LOGI + r"\b.{0,50}\b" + _DISR, _DISR + r"\b.{0,50}\b" + _LOGI,
        r"blockade", r"(?<!trade )(?<!price )\bwar\b", r"\bconflict\b", r"\bfighting\b", r"\bshelling\b",
        r"\bair ?strikes?\b", r"\bprojectiles?\b", r"\bhouthis?\b", r"\bmilitia\w*", r"\bsiege\b", r"\binvasion\b",
        r"freight rates?", r"container rates?", r"\bmissiles?\b", _DRONE, r"\battacks?\b",
        r"red sea", r"black sea", r"\bhormuz\b", r"\bsuez\b", r"\bbosporus\b", r"bab el",
    ]),
    # After conflict: a war story that also names famine keeps its conflict and food-route points.
    ("food_crisis", "Famine or hunger crisis", 30, [
        r"\bfamine\b", r"\bstarvation\b", r"\b(acute|severe|extreme|mass|catastrophic) (hunger|food insecurity|malnutrition)\b",
        r"\b(hunger|food) (crisis|emergency|catastrophe)\b",
    ]),
    ("crop_weather", "Crop damage or weather", 20, [
        r"drought", r"\bfloods?\b", r"flooding", r"\bfrost\b", r"heat ?wave", r"\bcyclone", r"\btyphoon",
        r"\bhurricane", r"el ni[nñ]o", r"la ni[nñ]a", r"dry (weather|spell|conditions)", r"\brains?\b",
        r"crop (damage|failure|losses|loss)", r"harvest failure", r"wildfires?", r"\bmonsoon\b", r"\bweather\b",
    ]),
    ("policy_tariff", "Policy or tariff", 15, [
        r"\btariffs?\b", r"\bduty\b", r"\bduties\b", r"import ban", r"\bquotas?\b", r"\bsubsid", r"price (cap|control)",
        r"\bsanctions?\b", r"trade (deal|pact|agreement|talks|war)", r"\bpolicy\b", r"minimum support price",
        r"reserve release", r"stockpile", r"\bregulat", r"\bembargo", r"\binspections?\b", r"\bpermits?\b",
        r"\bpropos\w*", r"\bmandat\w*", r"suspends? .{0,30}imports?", r"(delays?|approves?|rejects?) .{0,20}decision",
        r"\bcaps?\b.{0,25}\bprices?\b", r"\bimport (curbs?|restrictions?|licen[cs]es?)", r"\bnorms?\b", r"\bban\b", r"\blaw\b", r"\bbill\b", r"government (to|will|plans)",
    ]),
    ("demand_tender", "Demand or import tender", 8, [
        r"\btenders?\b", r"\bbuys?\b", r"\bbought\b", r"\bpurchases?\b", r"books? cargo", r"import demand",
        r"\bimports? (rise|jump|surge|record|up)",
    ]),
    ("price_spike", "Price move", 12, [
        r"prices? (surge|soar|spike|jump|rally|climb|rise|hit|plunge|slump|fall|drop|tumble|declin\w*|slide)",
        r"\bprices?\b.{0,30}\b(lower|higher|falls?|drops?|rises?|declin\w*|range-bound|weaken\w*|firm\w*)\b",
        r"\b(declin\w*|lower|higher|weak\w*)\b.{0,30}\bprices?\b",
        r"(surge|soar|spike|jump|rally|record|plunge|slump) in \w* ?prices?",
        r"prices?.{0,30}record high", r"record high.{0,30}prices?", r"\b\d+[- ](year|month|week) (high|low)\b",
        r"\bprice spike\b", r"price index", r"\bfutures\b", r"\bsnipes?\b.{0,20}prices?",
        r"\b(corn|wheat|soybeans?|soymeal|rice|maize|sugar|cocoa|coffee|palm oil|hogs?|cattle|cotton)\b (sinks?|slides?|tumbles?|plunges?|soars?|surges?|rall(y|ies)|slumps?|jumps?|climbs?|falls?)",
    ]),
    ("harvest_revision", "Harvest estimate revision", 12, [
        r"\bforecasts?\b", r"\bestimates?\b", r"(crop|harvest|production|supply) outlook",
        r"\b(planting|sowing|plantings)\b.{0,20}\b(lags?|trails?|behind|deficit|delay\w*|ahead)", r"\bacreage\b",
        r"\bharvest (begins|starts|delayed|underway|ends|complete\w*)",
    ]),
]
OTHER = ("other", "Other", 0)

_EVENT_RE = [(k, lab, w, [re.compile(p) for p in pats]) for k, lab, w, pats in EVENT_TYPES]


# Somebody asking for a ban is not a ban: it is a policy story until a government acts.
_REQUEST = re.compile(r"\b(seek(s|ing)?|sought|urg(e|es|ed|ing)|ask(s|ed|ing)?|call(s|ed|ing)? for|lobb\w+|petition\w*)\b"
                      r".{0,80}\b(ban|bans|curbs?|restrictions?|quotas?|dut(y|ies)|tax(es)?|levy|limits?)\b")


# ... unless the same headline says a government already acted ("seek relief after India bans rice exports").
_ENACTED = re.compile(r"(?<!export )(?<!import )\b(bans|banned|imposes|imposed|halts|halted|suspends|suspended|extends|extended)\b")
# Wars and attacks that are not armed conflict.
_NOT_WAR = re.compile(r"\b(trade|price|tariff|bidding|turf)[- ]wars?\b|\b(heart|shark|asthma|panic)[- ]attacks?\b")


_LABOUR_WORD = re.compile(r"\b(" + _STOP[1:-1] + r"|industrial action)\b")
_ARMED = re.compile(r"\b(drones?|air ?strikes?|missiles?|shelling|rockets?|bomb\w*|troops|houthis?|military|kill(s|ed)?|strikes? (hits?|kills?|on))\b")


# A famine that is remembered is not one that is happening.
_PAST_FAMINE = re.compile(r"\b(holodomor|great famine|remember\w*|commemorat\w*|anniversary|memorial|survivors?|histor\w+)\b")


def classify_event(title):
    full = (title or "").lower()
    peace = _NOT_WAR.sub(" ", full)
    for key, label, weight, pats in _EVENT_RE:
        low = peace if key == "conflict_logistics" else full
        if key == "labour_action" and _ARMED.search(low):
            continue
        if key == "food_crisis" and _PAST_FAMINE.search(low):
            continue
        if any(p.search(low) for p in pats):
            if key == "export_restriction" and _REQUEST.search(low) and not _ENACTED.search(low):
                return "policy_tariff", "Policy or tariff", 15
            return key, label, weight
    return OTHER


# ── Food routes: conflict or a blocked port/road that touches food ──────────
_FOOD = re.compile(r"\b(food|grains?|wheat|maize|corn|rice|soy\w*|fertili[sz]ers?|urea|potash|feed|farm(s|ers|land|ing)?|"
                   r"crops?|harvests?|famine|hunger|livestock|odes+a|chornomorsk|novorossiysk|port sudan|hodeidah)\b")
_CONFLICT = re.compile(r"(?<!trade )(?<!price )\bwar\b|\b(conflict|fighting|shelling|air ?strikes?|attack\w*|missiles?|"
                       r"projectiles?|struck|blockade\w*|militia\w*|houthis?|siege|invasion|hijack\w*|pirac\w*|troops|ceasefire)\b|" + _DRONE)
_BLOCKED = re.compile(_LOGI + r"\b.{0,50}\b" + _DISR + "|" + _DISR + r"\b.{0,50}\b" + _LOGI)


def food_route_terms(title):
    """The words that make a headline a conflict or logistics story about food, or []."""
    low = _NOT_WAR.sub(" ", (title or "").lower())
    if re.search(r"\bfamine\b", low):
        return ["famine"]
    food = _FOOD.search(low)
    if classify_event(title)[0] == "labour_action":   # a stoppage at a port, on the railway or on the road holds up grain too
        food = food or re.search(r"\b(ports?|dock\w*|rail\w*|truckers?|farm\w*|mills?|oilseeds?|cocoa|coffee|sugar|palm)\b", low)
        return [_LABOUR_WORD.search(low).group(0), food.group(0)] if food and _LABOUR_WORD.search(low) else []
    hit = _CONFLICT.search(low) or _BLOCKED.search(low)
    return [hit.group(0), food.group(0)] if food and hit else []


# Commodities whose trade decides a country's food supply. Only these earn corridor and exporter-share points:
# a large almond or grape corridor is trade, not food security.
STAPLES = {"wheat", "maize", "rice", "soybeans", "palm_oil", "fertilizer", "barley", "sorghum", "sugar",
           "oilseeds", "sunoil", "rapeoil", "soyoil", "vegoils", "urea", "dap", "potash"}
FOOD_ROUTE_POINTS = 20
FOOD_ROUTE_MIN_IMPORTERS = 10


def news_group(event_type, title):
    """The page's filter group for a story."""
    if event_type == "conflict_logistics":
        return "conflict" if _CONFLICT.search(_NOT_WAR.sub(" ", (title or "").lower())) else "logistics"
    if event_type == "export_restriction":
        return "export_curbs"
    if event_type == "labour_action":
        return "logistics"
    if event_type in ("crop_weather", "disease_pest"):
        return "weather_pests"
    if event_type == "food_crisis":
        return "hunger"
    return "markets"


# ── Step tables ─────────────────────────────────────────────────────────────
CORRIDOR_STEPS = [(5000, 25), (1000, 18), (250, 12), (50, 6)]
SHARE_STEPS = [(0.20, 20), (0.10, 14), (0.05, 8), (0.02, 4)]
CHOKE_STEPS = [(30, 18), (10, 12), (1, 6)]
CHOKE_KEYS = [
    ("suez", "suez", "Suez Canal"), ("red sea", "bab_el_mandeb", "Bab el-Mandeb / Red Sea"),
    ("bab el", "bab_el_mandeb", "Bab el-Mandeb / Red Sea"), ("gulf of aden", "bab_el_mandeb", "Bab el-Mandeb / Red Sea"),
    ("hormuz", "hormuz", "Strait of Hormuz"), ("bosphorus", "turkish_straits", "Turkish Straits"),
    ("dardanelles", "turkish_straits", "Turkish Straits"), ("turkish straits", "turkish_straits", "Turkish Straits"),
    ("black sea", "black_sea_ports", "Black Sea ports"), ("malacca", "malacca", "Strait of Malacca"),
    ("panama canal", "panama", "Panama Canal"), ("gibraltar", "gibraltar", "Strait of Gibraltar"),
]
AGENCY_POINTS = 25
IPC_POINTS = 6
IPC_MIN_PCT = 20.0
REGIONAL_POINTS = 6


def _step(value, steps):
    for floor, pts in steps:
        if value >= floor:
            return pts
    return 0


def _source_points(n):
    return 20 if n >= 5 else 14 if n >= 3 else 8 if n == 2 else 0


# Outlets with a home country, for the regional-source rule. Only outlets in
# the publisher list (or GDELT's own sourcecountry) qualify; a wire service
# with no national base gets no bonus.
OUTLET_COUNTRY = {
    "thehindubusinessline.com": "IND", "economictimes.indiatimes.com": "IND", "thehindu.com": "IND",
    "graincentral.com": "AUS", "beefcentral.com": "AUS",
    "farmersweekly.co.za": "ZAF", "foodformzansi.co.za": "ZAF",
    "agriland.ie": "IRL", "aa.com.tr": "TUR", "scmp.com": "CHN", "channelnewsasia.com": "SGP",
    "cbc.ca": "CAN", "brownfieldagnews.com": "USA", "farmprogress.com": "USA",
}
GDELT_COUNTRY = {
    "India": "IND", "Pakistan": "PAK", "Bangladesh": "BGD", "Nigeria": "NGA", "Kenya": "KEN",
    "Philippines": "PHL", "Indonesia": "IDN", "Malaysia": "MYS", "Thailand": "THA", "Vietnam": "VNM",
    "Australia": "AUS", "South Africa": "ZAF", "Egypt": "EGY", "Ghana": "GHA", "Ethiopia": "ETH",
    "Ukraine": "UKR", "Russia": "RUS", "Brazil": "BRA", "Argentina": "ARG", "Canada": "CAN",
    "Turkey": "TUR", "China": "CHN", "Japan": "JPN", "Uganda": "UGA", "Tanzania": "TZA",
    "Zambia": "ZMB", "Zimbabwe": "ZWE", "Malawi": "MWI", "Sri Lanka": "LKA", "Nepal": "NPL",
}


def outlet_country(domain, gdelt_country=None):
    if gdelt_country and gdelt_country in GDELT_COUNTRY:
        return GDELT_COUNTRY[gdelt_country]
    d = (domain or "").lower()
    if d.startswith("www."):
        d = d[4:]
    for k, iso in OUTLET_COUNTRY.items():
        if d == k or d.endswith("." + k):
            return iso
    return None


# ── Clustering ──────────────────────────────────────────────────────────────
_STOP = set("""a an the and or but of in on at to for from by with as is are was were be been it its this that
these those over under after before amid says say said new news more most than into about up down out will
could may might would should can how why what who whose which while""".split())
_TOK = re.compile(r"[a-z0-9]+")


def _tokens(title):
    return {t for t in _TOK.findall((title or "").lower()) if t not in _STOP and len(t) > 2}


def _jaccard(a, b):
    if not a or not b:
        return 0.0
    return len(a & b) / len(a | b)


def _ts(item):
    v = item.get("published_at")
    if isinstance(v, datetime):
        return v
    try:
        return datetime.fromisoformat(str(v).replace("Z", "+00:00"))
    except Exception:
        return None


def cluster(items):
    """Group items into stories. Returns a list of lists of items, newest-first input order kept.

    Same story when, within CLUSTER_WINDOW_H:
      title Jaccard >= 0.5                                         (near-same headline), or
      title Jaccard >= 0.2 AND same event type AND a shared country AND a shared commodity
    """
    groups = []
    for it in items:
        tok = _tokens(it.get("title"))
        ts = _ts(it)
        ev = classify_event(it.get("title"))[0]
        cs = set(it.get("countries_mentioned") or [])
        ms = set(it.get("matched") or [])
        placed = False
        for g in groups:
            if ts and g["ts_min"] and g["ts_max"]:
                lo = min(ts, g["ts_min"]); hi = max(ts, g["ts_max"])
                if (hi - lo).total_seconds() / 3600.0 > CLUSTER_WINDOW_H:
                    continue
            j = max(_jaccard(tok, t) for t in g["toks"])
            same = j >= 0.5 or (j >= 0.2 and ev == g["ev"] and ev != "other"
                                and (cs & g["cs"]) and (ms & g["ms"]))
            if same:
                g["items"].append(it); g["toks"].append(tok)
                g["cs"] |= cs; g["ms"] |= ms
                if ts:
                    g["ts_min"] = min(ts, g["ts_min"]) if g["ts_min"] else ts
                    g["ts_max"] = max(ts, g["ts_max"]) if g["ts_max"] else ts
                placed = True
                break
        if not placed:
            groups.append({"items": [it], "toks": [tok], "ev": ev, "cs": set(cs), "ms": set(ms),
                           "ts_min": ts, "ts_max": ts})
    return [g["items"] for g in groups]


# ── Agency context, loaded once ─────────────────────────────────────────────
_CROP_ALIASES = {
    "maize": {"maize", "corn"}, "soybeans": {"soy", "soybean", "soybeans"}, "palm_oil": {"palm", "palm oil"},
    "wheat": {"wheat"}, "rice": {"rice"}, "sugar": {"sugar"}, "sorghum": {"sorghum"},
    "fertilizer": {"fertilizer", "fertiliser", "urea", "potash"}, "barley": {"barley"},
}


# agency files the importance rules read: days after which a file counts as stale (None = kept-last-good check only;
# chokepoint_flows / commodity_flows are hand-built reference files without a daily generated_at)
_AGENCY_MAX_AGE = {"trade_restrictions.json": 14, "gdacs.json": 7, "early_warning.json": 3, "crop_stress.json": 10,
                   "ipc.json": 14, "chokepoint_flows.json": None, "commodity_flows.json": None}
LAST_SKIPPED: dict = {}   # name -> why, from the most recent AgencyContext (refresh_commodity_news stores it)


def _load_file(name, skipped=None):
    """The whole envelope of data/<name>, or None. Unreadable files are logged; kept-last-good or stale ones are
    skipped (their rule does not run) and recorded in `skipped`. A missing file is a quiet None as before."""
    p = DATA_DIR / name
    try:
        env = json.loads(p.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None
    except (OSError, ValueError) as e:
        print(f"[WARN] news importance: {name} unreadable ({type(e).__name__}: {e}); its rule is skipped")
        if skipped is not None:
            skipped[name] = f"unreadable: {type(e).__name__}"
        return None
    meta = (env.get("_meta") or {}) if isinstance(env, dict) else {}
    why = None
    if isinstance(meta, dict) and meta.get("kept_last_good"):
        why = "kept_last_good"
    elif _AGENCY_MAX_AGE.get(name) is not None:
        from _common import load_input
        _d, _m, prob = load_input(name, _AGENCY_MAX_AGE[name])
        why = prob if prob == "stale" else None
    if why:
        print(f"[WARN] news importance: {name} {why}; its rule is skipped")
        if skipped is not None:
            skipped[name] = why
        return None
    return env


class AgencyContext:
    def __init__(self):
        self.skipped = {}
        _load = lambda name: _load_file(name, self.skipped)   # noqa: E731 - record skips on this context
        tr = _load("trade_restrictions.json") or {}
        self.restrictions = [r for r in (tr.get("data") or []) if isinstance(r, dict)]
        gd = _load("gdacs.json") or {}
        gdd = gd.get("data") or {}
        self.gdacs = [e for e in (gdd.values() if isinstance(gdd, dict) else gdd) if isinstance(e, dict)]
        ew = (_load("early_warning.json") or {}).get("data") or {}
        self.ew_rows = ew.get("rows") or []
        self.ew_asof = ew.get("as_of")
        cs = (_load("crop_stress.json") or {}).get("data") or {}
        self.cs_points = cs.get("points") or []
        self.cs_issued = cs.get("issued")
        self.ipc = (_load("ipc.json") or {}).get("data") or {}
        cf = (_load("chokepoint_flows.json") or {}).get("chokepoints") or {}
        self.choke = {k: len({e.get("iso") for e in (v or {}).get("exposed") or [] if e.get("iso")}) for k, v in cf.items()}
        flows = (_load("commodity_flows.json") or {}).get("commodities") or {}
        self.share = {}
        for key, block in flows.items():
            g = (block or {}).get("global") or {}
            ex = g.get("exports") or []
            world = ex[-1] if ex and isinstance(ex[-1], (int, float)) and ex[-1] > 0 else None
            if not world:
                continue
            for iso, b in ((block or {}).get("balances") or {}).items():
                e = (b or {}).get("exp")
                if isinstance(e, (int, float)) and e > 0 and e <= world:
                    self.share[(key, iso)] = (e / world, b.get("year"), b.get("src"))
        LAST_SKIPPED.clear()
        LAST_SKIPPED.update(self.skipped)

    def exporter_share(self, commodity, iso):
        key = "palmoil" if commodity == "palm_oil" else commodity
        return self.share.get((key, iso))

    @staticmethod
    def _crop_hits(text, commodities):
        low = (text or "").lower()
        for c in commodities:
            for a in _CROP_ALIASES.get(c, {c.replace("_", " ")}):
                if a in low:
                    return True
        return False

    def confirm(self, event_type, countries, commodities):
        """Agency records that independently report the same kind of event, same country (and crop where the feed has one)."""
        recs = []
        cset = set(countries)
        if event_type in ("export_restriction", "policy_tariff"):
            for r in self.restrictions:
                if r.get("iso") in cset and r.get("status") in ("official", "reported") \
                        and self._crop_hits(r.get("commodity"), commodities):
                    recs.append({"feed": "trade_restrictions", "label": f"{r.get('country')}: {r.get('commodity')} {r.get('measure')} ({r.get('status')})",
                                 "url": r.get("source_url"), "date": r.get("effective_date") or r.get("announced_date")})
        if event_type in ("crop_weather", "conflict_logistics"):
            for e in self.gdacs:
                if not e.get("is_current") or e.get("alert_level") not in ("Orange", "Red"):
                    continue
                if event_type == "conflict_logistics" and e.get("event_type") not in ("TC", "FL"):
                    continue
                aff = set(e.get("affected_iso3") or [e.get("iso3")])
                # A multi-country GDACS polygon ("Drought in Belize +9 more") is too coarse to
                # confirm a headline about one of the nine: primary country, or a small event only.
                if e.get("iso3") in cset or (len(aff) <= 3 and cset & aff):
                    recs.append({"feed": "gdacs", "label": f"GDACS {e.get('alert_level')} {e.get('event_type_label') or e.get('event_type')}: {e.get('title')}",
                                 "url": e.get("url"), "date": (e.get("date_modified") or e.get("to_date") or "")[:10]})
        if event_type in ("crop_weather", "harvest_revision", "disease_pest"):
            for r in self.ew_rows:
                if r.get("iso") in cset and r.get("level") in ("alert", "warning") \
                        and self._crop_hits(r.get("crop") or r.get("crop_label"), commodities):
                    recs.append({"feed": "early_warning", "label": f"Early warning {r.get('level')}: {r.get('crop_label') or r.get('crop')}, {r.get('area')}",
                                 "url": f"/?tab=warning&ew={r.get('id')}", "date": self.ew_asof, "row_id": r.get("id")})
            for p in self.cs_points:
                if p.get("iso") in cset and p.get("status") not in (None, "ok") \
                        and self._crop_hits(p.get("crop"), commodities):
                    recs.append({"feed": "crop_stress", "label": f"Crop-stress flag ({p.get('status')}): {p.get('crop')}, {p.get('area')}",
                                 "url": "?tab=warning", "date": self.cs_issued})
        # crop-specific agency records first; one per feed+label, max 4
        order = {"early_warning": 0, "crop_stress": 1, "trade_restrictions": 2, "gdacs": 3}
        recs.sort(key=lambda r: order.get(r["feed"], 9))
        seen, out = set(), []
        for r in recs:
            k = (r["feed"], r["label"])
            if k in seen:
                continue
            seen.add(k); out.append(r)
        return out[:4]

    def ipc_pct(self, iso):
        row = self.ipc.get(iso) if isinstance(self.ipc, dict) else None
        v = (row or {}).get("national_phase3plus_pct" if (row or {}).get("count_scope") == "partial" else "phase3plus_pct")
        return (v, row.get("period"), row.get("data_source")) if isinstance(v, (int, float)) else None


# ── Scoring ─────────────────────────────────────────────────────────────────
def _fmt_kt(kt):
    return f"{kt / 1000:.1f} million MT" if kt >= 1000 else f"{int(round(kt)) * 1000:,} MT"


def score_story(members, ctx, now):
    """members: items of one cluster (already annotated). Returns the story dict."""
    # Lead = the item touching the largest corridor, then the earliest.
    lead = sorted(members, key=lambda m: (-(m.get("exposure_kt") or 0), _ts(m) or now))[0]
    ev_key, ev_label, ev_pts = classify_event(lead.get("title"))
    # If the lead says nothing classifiable, take the strongest type any member names.
    if ev_key == "other":
        best = max((classify_event(m.get("title")) for m in members), key=lambda t: t[2])
        ev_key, ev_label, ev_pts = best

    countries = []
    for m in members:
        for c in m.get("countries_mentioned") or []:
            if c not in countries:
                countries.append(c)
    commodities = []
    for m in members:
        for c in m.get("matched") or []:
            if c not in commodities:
                commodities.append(c)
    exposed = max((m.get("exposed") or [] for m in members), key=lambda e: (e[0]["kt"] if e else 0))
    top = max((e for m in members for e in m.get("exposed") or [] if e.get("commodity") in STAPLES),
              key=lambda e: e["kt"], default=None)
    kt = top["kt"] if top else 0

    domains = []
    for m in members:
        d = m.get("source")
        if d and d not in domains:
            domains.append(d)
    n_src = len(domains)

    reasons = []
    reasons.append({"rule": "event_type", "points": ev_pts, "value": ev_label,
                    "text": f"{ev_label}: {ev_pts} points"})
    cpts = _step(kt, CORRIDOR_STEPS)
    if cpts:
        reasons.append({"rule": "corridor_kt", "points": cpts, "value": kt,
                        "text": f"Touches a {_fmt_kt(kt)} {top.get('commodity', '').replace('_', ' ')} corridor"
                                f"{' from ' + top['via'] if top.get('via') else ''} into {top.get('iso')} (trade atlas)"})
    best_share = None
    # Exporter weight only when the headline is not about the named country BUYING.
    frame = headline_frame(lead.get("title")) if headline_frame else None
    for c in ([c for c in commodities if c in STAPLES] if frame != "import" else []):
        for iso in countries:
            s = ctx.exporter_share(c, iso)
            if s and (best_share is None or s[0] > best_share[0]):
                best_share = (s[0], c, iso, s[1], s[2])
    if best_share:
        spts = _step(best_share[0], SHARE_STEPS)
        if spts:
            reasons.append({"rule": "exporter_share", "points": spts, "value": round(best_share[0] * 100, 1),
                            "text": f"{best_share[2]} ships {best_share[0] * 100:.0f}% of world {best_share[1].replace('_', ' ')} exports"
                                    f" ({best_share[4] or 'USDA PSD'}{', ' + best_share[3] if best_share[3] else ''})"})
    low = " ".join((m.get("title") or "").lower() for m in members)
    best_ck = None
    best_ck_key = None
    for term, key, label in CHOKE_KEYS:
        n = ctx.choke.get(key)
        if re.search(r"\b" + term + r"\b", low) and n and (best_ck is None or n > best_ck[0]):
            best_ck = (n, label)
            best_ck_key = key
    if best_ck:
        ckp = _step(best_ck[0], CHOKE_STEPS)
        reasons.append({"rule": "chokepoint", "points": ckp, "value": best_ck[0],
                        "text": f"Names the {best_ck[1]}: {best_ck[0]} importing countries route food through it (chokepoint_flows)"})
    if ev_key in ("conflict_logistics", "labour_action") and (STAPLES & set(commodities) or _FOOD.search(low)
                                           or (best_ck and best_ck[0] >= FOOD_ROUTE_MIN_IMPORTERS)):
        reasons.append({"rule": "food_route", "points": FOOD_ROUTE_POINTS, "value": True,
                        "text": "Conflict or logistics disruption on a food, feed, fertiliser or grain route"})
    sp = _source_points(n_src)
    if sp:
        reasons.append({"rule": "sources", "points": sp, "value": n_src,
                        "text": f"{n_src} independent outlets carry it"})
    records = ctx.confirm(ev_key, countries, commodities) if countries else []
    if records:
        reasons.append({"rule": "agency", "points": AGENCY_POINTS, "value": len(records),
                        "text": f"Matches {len(records)} agency record{'s' if len(records) > 1 else ''}: {records[0]['label']}"})
    ipc_best = None
    for iso in countries:
        v = ctx.ipc_pct(iso)
        if v and v[0] >= IPC_MIN_PCT and (ipc_best is None or v[0] > ipc_best[1]):
            ipc_best = (iso, v[0], v[1], v[2])
    if ipc_best:
        reasons.append({"rule": "ipc_context", "points": IPC_POINTS, "value": ipc_best[1],
                        "text": f"{ipc_best[0]}: {ipc_best[1]:.0f}% of the IPC-analysed population in Phase 3+ ({ipc_best[3] or ipc_best[2]})"})
    regional = [d for m in members for d in [m.get("source")]
                if outlet_country(m.get("source"), m.get("_gdelt_country")) in countries]
    if regional:
        reasons.append({"rule": "regional", "points": REGIONAL_POINTS, "value": regional[0],
                        "text": f"Reported by {regional[0]}, an outlet based in a named country"})

    raw = sum(r["points"] for r in reasons)
    times = [t for t in (_ts(m) for m in members) if t]
    first = min(times) if times else None
    last = max(times) if times else None
    age_h = max(0.0, (now - last).total_seconds() / 3600.0) if last else 24 * 14
    decay = 0.5 ** (age_h / HALF_LIFE_H)
    score = round(raw * decay, 1)
    reasons.append({"rule": "recency", "points": round(score - raw, 1), "value": round(age_h, 1),
                    "text": f"Last seen {age_h:.0f} h ago: {raw} points x {decay:.2f}"})

    gate = ev_key != "other" and (bool(records) or n_src >= 2 or kt >= 1000)
    tier = ("Major" if score >= TIER_MAJOR and gate
            else "Notable" if score >= TIER_NOTABLE and ev_key != "other" else "Background")

    sources = []
    for m in sorted(members, key=lambda m: _ts(m) or now):
        sources.append({"source": m.get("source"), "url": m.get("url"), "title": m.get("title"),
                        "published_at": m.get("published_at") if isinstance(m.get("published_at"), str)
                        else (_ts(m).isoformat() if _ts(m) else None)})
    return {
        "id": "s_" + (lead.get("dedup_key") or ""),
        "lead_key": lead.get("dedup_key"),
        "title": lead.get("title"),
        "url": lead.get("url"),
        "source": lead.get("source"),
        "event_type": ev_key,
        "event_label": ev_label,
        "group": news_group(ev_key, lead.get("title")),
        "countries": countries,
        # Where the map pins it: the country the headline is about (see place_iso).
        "place_iso": place_iso(lead.get("title"), countries),
        "commodities": commodities,
        "exposed": exposed[:3],
        "exposure_kt": kt,
        # Named chokepoint key (chokepoint_flows.json), so a story naming no country can still be placed.
        "chokepoint": best_ck_key,
        "first_seen": first.isoformat() if first else None,
        "last_seen": last.isoformat() if last else None,
        "n_sources": n_src,
        "sources": sources[:8],
        "confirmation": {"status": "agency-confirmed" if records else "publisher claim", "records": records},
        "score": score,
        "tier": tier,
        "reasons": reasons,
        "_lead": lead,
        "_members": members,
    }


def build_stories(items, now=None):
    """items: annotated candidate items. Returns stories sorted by score (internal keys _lead/_members kept)."""
    now = now or datetime.now(timezone.utc)
    ctx = AgencyContext()
    stories = [score_story(g, ctx, now) for g in cluster(items)]
    stories.sort(key=lambda s: (-s["score"], s["last_seen"] or ""))
    return stories


def public_story(s):
    return {k: v for k, v in s.items() if not k.startswith("_")}


TIER_RANK = {"Major": 0, "Notable": 1, "Background": 2}
