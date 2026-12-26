"""
UN Comtrade — bilateral trade in cereal staples (wheat, maize, rice, soy).

PUBLIC PREVIEW ENDPOINT (v20.8, May 2026) — no API key required.

Earlier versions used /data/v1/get/C/A/HS which requires a paid Comtrade subscription
(the "Free APIs" subscription doesn't actually grant access; both header- and
query-string auth modes returned HTTP 403). The free public preview endpoint
/public/v1/preview/C/A/HS works without authentication for read access. Verified
May 19 2026 against Egypt 2024 wheat (HS 1001) → 16 supplier rows returned.

Endpoint: https://comtradeapi.un.org/public/v1/preview/C/A/HS

v90 (Sep 2026) — when COMTRADE_API_KEY is set (it is, as a CI secret) and a probe
call is accepted, the authenticated /data/v1/get/C/A/HS endpoint is used instead,
with header Ocp-Apim-Subscription-Key. It takes a comma-separated cmdCode, so the
run is one call per importer (~29) instead of one per importer x commodity (~290),
which is what kept the step past its 2700 s budget once 429 backoffs piled up. A
rejected key (401/403) falls back to the public preview path above, and _meta says
which endpoint produced the file.

Rate limits on the public endpoint appear less strict than the v1/get path, but
we still throttle conservatively (~1 req/sec).

Output: data/comtrade_staples.json
  {
    iso3_importer: {
      commodity_name: {
        "total_kt": <thousand tonnes imported>,
        "total_value_usd": <USD value>,
        "top_suppliers": [{"iso3", "share_pct", "value_usd"}, ...]
      }
    }
  }

Commodity HS codes:
  1001  Wheat
  1005  Maize / corn
  1006  Rice
  1201  Soybeans
  1511  Palm oil
  1701  Sugar (cane / beet, raw or refined)
  0901  Coffee
  1801  Cocoa beans (raw)
  3102  Nitrogenous fertilizers (covers urea)
  0201  Bovine meat, fresh/chilled
"""
import json
import statistics
import time
from collections import defaultdict, deque
from datetime import date
from pathlib import Path

import requests
from _common import env, write_json, keep_last_good, UA

URL = "https://comtradeapi.un.org/public/v1/preview/C/A/HS"
URL_AUTH = "https://comtradeapi.un.org/data/v1/get/C/A/HS"

# M49 numeric → ISO3 — needed because the public preview endpoint returns
# partnerCode (numeric) but partnerISO is null.
#
# CANONICAL SOURCE (v23): the single source of truth for this map is
# trade_pipeline/config.py (M49_TO_ISO3), which includes the corrected USA code
# (842, not 840), the alternate codes Comtrade uses (699=IND, 251=FRA, 757=CHE),
# and deliberately EXCLUDES non-country aggregates (490/899). We import it so this
# legacy refresher and the trade_pipeline can never diverge — the bug that made
# the same country resolve differently in two scripts. The inline dict below is a
# fallback only, used if the import fails (e.g. run from an odd CWD).
try:
    import os as _os, sys as _sys
    _sys.path.insert(0, _os.path.join(_os.path.dirname(__file__), "trade_pipeline"))
    from config import M49_TO_ISO3 as _CANON_M49
except Exception:
    _CANON_M49 = None

_M49_TO_ISO3_FALLBACK = {
    4:"AFG",8:"ALB",12:"DZA",24:"AGO",32:"ARG",36:"AUS",40:"AUT",50:"BGD",
    51:"ARM",56:"BEL",68:"BOL",70:"BIH",72:"BWA",76:"BRA",84:"BLZ",90:"SLB",
    96:"BRN",100:"BGR",104:"MMR",108:"BDI",112:"BLR",116:"KHM",120:"CMR",124:"CAN",
    132:"CPV",140:"CAF",144:"LKA",148:"TCD",152:"CHL",156:"CHN",158:"TWN",170:"COL",
    178:"COG",180:"COD",188:"CRI",191:"HRV",192:"CUB",196:"CYP",203:"CZE",208:"DNK",
    214:"DOM",218:"ECU",222:"SLV",226:"GNQ",231:"ETH",232:"ERI",233:"EST",242:"FJI",
    246:"FIN",250:"FRA",262:"DJI",266:"GAB",268:"GEO",270:"GMB",276:"DEU",288:"GHA",
    300:"GRC",320:"GTM",324:"GIN",328:"GUY",332:"HTI",340:"HND",344:"HKG",348:"HUN",
    352:"ISL",356:"IND",360:"IDN",364:"IRN",368:"IRQ",372:"IRL",376:"ISR",380:"ITA",
    384:"CIV",388:"JAM",392:"JPN",398:"KAZ",400:"JOR",404:"KEN",408:"PRK",410:"KOR",
    414:"KWT",417:"KGZ",418:"LAO",422:"LBN",426:"LSO",428:"LVA",430:"LBR",434:"LBY",
    440:"LTU",442:"LUX",446:"MAC",450:"MDG",454:"MWI",458:"MYS",462:"MDV",466:"MLI",
    470:"MLT",478:"MRT",480:"MUS",484:"MEX",496:"MNG",498:"MDA",499:"MNE",504:"MAR",
    508:"MOZ",512:"OMN",516:"NAM",524:"NPL",528:"NLD",548:"VUT",554:"NZL",558:"NIC",
    562:"NER",566:"NGA",578:"NOR",586:"PAK",591:"PAN",598:"PNG",600:"PRY",604:"PER",
    608:"PHL",616:"POL",620:"PRT",624:"GNB",626:"TLS",634:"QAT",642:"ROU",643:"RUS",
    646:"RWA",682:"SAU",686:"SEN",688:"SRB",694:"SLE",702:"SGP",703:"SVK",704:"VNM",
    705:"SVN",706:"SOM",710:"ZAF",716:"ZWE",724:"ESP",728:"SSD",729:"SDN",732:"ESH",
    740:"SUR",748:"SWZ",752:"SWE",756:"CHE",760:"SYR",762:"TJK",764:"THA",768:"TGO",
    780:"TTO",784:"ARE",788:"TUN",792:"TUR",795:"TKM",800:"UGA",804:"UKR",818:"EGY",
    826:"GBR",834:"TZA",840:"USA",854:"BFA",858:"URY",860:"UZB",862:"VEN",882:"WSM",
    887:"YEM",894:"ZMB",
}
# Use the canonical map when available; otherwise the fallback above.
M49_TO_ISO3 = _CANON_M49 if _CANON_M49 else _M49_TO_ISO3_FALLBACK

COMMODITIES = {
    "1001": "wheat",
    "1005": "maize",
    "1006": "rice",
    "1201": "soybeans",
    # v21 expansion (May 2026): six more commodities so the drilldown can
    # show observed bilateral trade for palm oil, sugar, coffee, cocoa, fertilizer
    # and beef. ~25 importers × 10 commodities = 250 calls/day, still under the
    # free-tier 500/day quota.
    "1511": "palm_oil",
    "1701": "sugar",
    "0901": "coffee",
    "1801": "cocoa",
    "3102": "fertilizer",
    "0201": "beef",
}

# Free tier rate limit: appears to be ~1 request per second.
# Sleep generously between calls and back off hard on 429.
THROTTLE_SECONDS = 1.5

# Priority importers (M.49 codes), chosen for high import dependency or strategic
# relevance to FoodShield's nowcast layer. ~25 countries × 4 commodities = 100 calls/day,
# well under the 500/day quota.
PRIORITY_IMPORTERS = {
    818: "EGY",  # Egypt — largest wheat importer
    360: "IDN",  # Indonesia
    156: "CHN",  # China
    792: "TUR",  # Turkey
    50:  "BGD",  # Bangladesh
    231: "ETH",  # Ethiopia
    566: "NGA",  # Nigeria
    24:  "AGO",  # Angola
    646: "RWA",  # Rwanda
    729: "SDN",  # Sudan
    682: "SAU",  # Saudi Arabia
    784: "ARE",  # UAE
    400: "JOR",  # Jordan
    422: "LBN",  # Lebanon
    887: "YEM",  # Yemen
    332: "HTI",  # Haiti
    862: "VEN",  # Venezuela
    192: "CUB",  # Cuba
    192: "CUB",
    608: "PHL",  # Philippines
    458: "MYS",  # Malaysia
    704: "VNM",  # Vietnam
    410: "KOR",  # South Korea
    392: "JPN",  # Japan
    826: "GBR",
    276: "DEU",
    250: "FRA",
    380: "ITA",
    724: "ESP",
    528: "NLD",
}


# A 429 is a temporary "come back later", not an answer. Re-queue it instead of
# dropping the call (see the requeue loop in main()).
MAX_RETRIES_PER_CALL = 3
BACKOFF_SECONDS = 30

OUTPUT_PATH = Path(__file__).resolve().parent.parent / "data" / "comtrade_staples.json"


def _coverage(payload):
    """(importers, importer×commodity pairs) in a comtrade_staples data dict."""
    if not isinstance(payload, dict):
        return 0, 0
    pairs = sum(len(v) for v in payload.values() if isinstance(v, dict))
    return len(payload), pairs


# A KEEP protects good data from our own rate-limiting. But it must never be
# able to hold a stale snapshot forever: if the source genuinely shrinks, every
# subsequent run would also shrink, and (because 429s are routine here — 65-69
# skipped calls is typical) every run would KEEP. Past this age we publish
# whatever we have, loudly, rather than serving a file that can never refresh.
MAX_KEEP_AGE_DAYS = 7


def _existing_age_days():
    """Age of the file on disk in days, or None if absent/unreadable/undated."""
    if not OUTPUT_PATH.exists():
        return None
    try:
        from datetime import datetime, timezone
        meta = json.loads(OUTPUT_PATH.read_text()).get("_meta") or {}
        stamp = meta.get("generated_at")
        if not stamp:
            return None
        then = datetime.fromisoformat(str(stamp).replace("Z", "+00:00"))
        if then.tzinfo is None:
            then = then.replace(tzinfo=timezone.utc)
        return (datetime.now(timezone.utc) - then).total_seconds() / 86400.0
    except Exception as e:
        print(f"  [warn] could not read age of {OUTPUT_PATH.name} ({e})")
        return None


def _existing_coverage():
    """Coverage of the file already on disk, or (0, 0) if there is none."""
    if not OUTPUT_PATH.exists():
        return 0, 0
    try:
        return _coverage(json.loads(OUTPUT_PATH.read_text()).get("data") or {})
    except Exception as e:
        print(f"  [warn] could not read existing {OUTPUT_PATH.name} ({e}); "
              f"treating existing coverage as zero")
        return 0, 0


def _is_aggregate(row, key):
    """True when `key` marks this row as the un-broken-out aggregate.

    Absent/null/empty counts as aggregate: the endpoint omits the field entirely
    when it returns no breakdown. An unparseable value counts as a breakout and
    is dropped — double-counting is a silent correctness bug, while dropping one
    odd row shows up plainly in the totals.
    """
    v = row.get(key)
    if v in (None, "", 0, "0"):
        return True
    try:
        return int(v) == 0
    except (TypeError, ValueError):
        return False


def _clean_rows(rows):
    """Drop Comtrade breakout rows so the same trade is not counted twice.

    The public preview endpoint returns the same trade three ways: once as an
    aggregate (motCode=0, partner2Code=0), again split per transport mode
    (motCode=1,2,...), and again per second partner (partner2Code=899). The
    per-mode rows sum exactly to the motCode=0 total, so summing every returned
    row multiplies the real figure.

    Measured inflation before this filter (2024 wheat imports, saved vs clean):
    GBR 3,548,448,325 vs 887,112,081 (4.00x); ESP 10,021,151,433 vs 942,444,829
    (~11x); DEU 3.05x — while EGY/ITA/NLD were already 1.00x. The saved file
    therefore mixed correct and inflated importers, which is worse than being
    uniformly wrong: no single scale factor corrects it.

    Cross-check: UKR wheat exports 2024 clean = 20.66 Mt / $3.74bn = $181/t,
    consistent with reality (~16-20 Mt at ~$200/t). The naive sum gave $7.47bn,
    exactly 2x.

    2026-12-26: the authenticated endpoint also breaks trade out by customs procedure
    (customsCode C01, C04, ...) next to the all-procedures total C00. Turkey, Nigeria,
    Germany and Spain report that breakdown, so every value of theirs was published at
    2.00x the public Comtrade total (NGA maize 2025: 149,350,595 vs 74,675,298 USD);
    the other 19 importers matched it. Only C00 is counted.
    """
    return [
        row for row in rows
        if _is_aggregate(row, "motCode") and _is_aggregate(row, "partner2Code")
        and row.get("customsCode") in (None, "", "C00")
    ]


# Quality flags: a value that is what the source says, but should not be read at face value.
PSD_KEY = {"wheat": "wheat", "maize": "corn", "rice": "rice", "soybeans": "soybeans"}
BULK = ("wheat", "maize", "soybeans")   # one world price; rice is left out, basmati or retail packs cost twice the usual
HIGH_VALUE_RATIO = 1.75      # declared USD per tonne against the median of the other importers in the same year. On the
                             # 2026-12-25 file Angola wheat (2.5x) and maize (2.0x) stand out, the next one is 1.6x
MIN_FLAG_KT, MIN_PEERS = 20.0, 8   # small lots are seed or samples; a median needs peers
LOW_RECORD_SHARE = 0.25      # customs tonnage below a quarter of USDA's import figure: most of the trade is not in the record
MIN_PSD_KT = 50.0


def _weighed(entry):
    """(USD, thousand tonnes) of the listed suppliers that have a weight."""
    sup = [s for s in entry["top_suppliers"] if s.get("kt")]
    return sum(s["value_usd"] for s in sup), sum(s["kt"] for s in sup)


def add_quality_flags(final, psd):
    """Set entry['quality_flags'] = [{code, reason}] by the same two rules for every importer."""
    for cmd, psd_key in PSD_KEY.items():
        rows = {imp: c[cmd] for imp, c in final.items() if cmd in c}
        unit = {}
        for imp, e in rows.items():
            usd, kt = _weighed(e)
            if kt >= MIN_FLAG_KT:
                unit[imp] = usd / (kt * 1000)
        for imp, e in rows.items():
            flags = []
            peers = [v for i, v in unit.items() if i != imp and rows[i]["year"] == e["year"]]
            if cmd in BULK and imp in unit and len(peers) >= MIN_PEERS and unit[imp] >= HIGH_VALUE_RATIO * statistics.median(peers):
                flags.append({"code": "declared_value_high", "reason": (
                    f"{imp} customs declared {unit[imp]:,.0f} USD per tonne of {cmd} ({e['year']}), "
                    f"{unit[imp] / statistics.median(peers):.1f} times the median of {len(peers)} other importers that year "
                    f"({statistics.median(peers):,.0f}); the value or the weight in the source is doubtful")})
            row = (psd.get(imp) or {}).get(psd_key) or {}
            by_year = {row.get("_year_imports_kt" + x): row.get("imports_kt" + x) for x in ("", "_prev")}
            ref = by_year.get(e["year"])
            if e["total_kt"] is not None and ref and ref >= MIN_PSD_KT and e["total_kt"] < LOW_RECORD_SHARE * ref:
                flags.append({"code": "customs_record_incomplete", "reason": (
                    f"{imp} customs recorded {e['total_kt']:,.0f} thousand tonnes of {cmd} in {e['year']}, USDA PSD estimates "
                    f"{ref:,.0f}; most of this trade is missing from the customs record, so the value and the supplier "
                    f"shares cover only a small part of it")})
            if flags:
                e["quality_flags"] = flags


def _auth_ok(session, key, year):
    """One probe call: does the authenticated endpoint accept this key?"""
    try:
        r = session.get(URL_AUTH, headers={"Ocp-Apim-Subscription-Key": key},
                        params={"cmdCode": "1001", "flowCode": "M",
                                "reporterCode": 818, "period": year}, timeout=45)
    except Exception as e:
        print(f"  [warn] authenticated Comtrade probe failed ({e}); using public preview")
        return False
    # 429 means the key was accepted and merely throttled.
    if r.status_code in (200, 429):
        return True
    print(f"  [warn] authenticated Comtrade probe returned HTTP {r.status_code}; "
          f"using public preview")
    return False


def main():
    # v90: the authenticated endpoint when COMTRADE_API_KEY is set and accepted,
    # batching all commodities per importer; otherwise the keyless public preview.
    key = env("COMTRADE_API_KEY", required=False)

    out = defaultdict(lambda: defaultdict(lambda: {"total_kt": 0, "total_value_usd": 0, "by_supplier": defaultdict(lambda: {"kt": 0, "value_usd": 0, "no_wgt": False})}))
    # 2025 is partly released: each importer-commodity call asks for 2025 first
    # and falls back one year at a time (2024, then 2023) for any commodity whose
    # answer is missing or truncated. A pair's rows always come from one year, never a mix.
    # Derived from today (2026 -> 2025/2024) so the pair does not freeze on a past year.
    year = date.today().year - 1
    fallback_year = year - 1
    oldest_year = year - 2   # slow reporters (JOR, LBN, YEM) would drop out every 1 January without a third year
    world = {}   # (importer, commodity) -> USD total of the source itself
    skipped = 0
    succeeded = 0
    dropped_rows = 0   # v45: breakout rows filtered by _clean_rows()

    session = requests.Session()
    session.headers.update({"User-Agent": UA, "Accept": "application/json"})
    use_auth = bool(key) and _auth_ok(session, key, fallback_year)
    url = URL_AUTH if use_auth else URL
    auth_headers = {"Ocp-Apim-Subscription-Key": key} if use_auth else None
    print(f"  [info] Comtrade endpoint: {'authenticated data/v1/get' if use_auth else 'public preview'}")

    # v20.8: public preview endpoint, no auth needed.
    # Note: omit partnerCode parameter entirely — leaving it blank returns 0 rows on the
    # public endpoint; omitting it returns the full supplier breakdown.

    # Work queue rather than a nested for-loop, so a rate-limited call can go to
    # the BACK of the queue instead of being abandoned. Previously a 429 hit
    # `skipped += 1; continue` and that importer/commodity pair simply vanished
    # from the run. Because which calls get throttled is effectively arbitrary,
    # consecutive runs lost and gained different pairs (a verified rerun churned
    # 24 pairs each way), so the published coverage wandered at random.
    # Authenticated: one call per importer carrying every commodity code.
    # Public preview: one call per importer x commodity (500-row cap per call).
    cmd_groups = ([tuple(COMMODITIES.items())] if use_auth
                  else [((c, n),) for c, n in COMMODITIES.items()])
    pairs_per_call = len(cmd_groups[0])
    row_cap = 100000 if use_auth else 500
    queue = deque(
        (reporter_code, importer_iso, cmds, 0, year)
        for reporter_code, importer_iso in PRIORITY_IMPORTERS.items()
        for cmds in cmd_groups
    )
    total_calls = len(queue)
    requeued = 0
    exhausted = []
    fell_back = 0

    while queue:
        reporter_code, importer_iso, cmds, attempt, period = queue.popleft()
        cmd_names = dict(cmds)
        cmd_name = "+".join(cmd_names.values())
        # Throttle to stay polite to the public endpoint (~1 req/sec).
        time.sleep(THROTTLE_SECONDS)
        params = {
            "cmdCode": ",".join(cmd_names),
            "flowCode": "M",
            "reporterCode": reporter_code,
            "period": period,
        }
        if use_auth:
            params["maxRecords"] = row_cap
        else:
            params["max"] = 500

        def _retry(reason):
            """Send this call to the back of the queue, or give up on it."""
            nonlocal requeued, skipped
            if attempt + 1 < MAX_RETRIES_PER_CALL:
                requeued += 1
                queue.append((reporter_code, importer_iso, cmds, attempt + 1, period))
                print(f"    {importer_iso}/{cmd_name}: {reason} — re-queued "
                      f"(attempt {attempt + 2}/{MAX_RETRIES_PER_CALL})")
            else:
                skipped += 1
                exhausted.append(f"{importer_iso}/{cmd_name}")
                print(f"    {importer_iso}/{cmd_name}: {reason} — giving up after "
                      f"{MAX_RETRIES_PER_CALL} attempts")

        try:
            r = session.get(url, params=params, headers=auth_headers, timeout=90)
        except Exception as e:
            _retry(f"network: {e}")
            continue
        if r.status_code == 429:
            # Temporary, not an answer. Back off, then retry this exact call
            # later in the run rather than dropping it from coverage.
            time.sleep(BACKOFF_SECONDS)
            _retry("429 rate-limited")
            continue
        if r.status_code in (500, 502, 503, 504):
            time.sleep(BACKOFF_SECONDS)
            _retry(f"HTTP {r.status_code}")
            continue
        if r.status_code != 200:
            # 4xx other than 429 is a real answer ("no such series"): not retryable.
            if period > oldest_year:
                fell_back += 1
                queue.append((reporter_code, importer_iso, cmds, 0, period - 1))
                continue
            print(f"    {importer_iso}/{cmd_name}: HTTP {r.status_code}")
            skipped += 1
            continue
        try:
            payload = r.json()
        except Exception as e:
            _retry(f"unparseable body: {e}")
            continue
        raw_rows = payload.get("data", []) or []
        if period > oldest_year:
            # A capped response may be cut mid-commodity: drop it and use the year before.
            if len(raw_rows) >= row_cap:
                fell_back += 1
                queue.append((reporter_code, importer_iso, cmds, 0, period - 1))
                continue
            have = {str(x.get("cmdCode")) for x in raw_rows}
            missing = tuple((c, n) for c, n in cmds if c not in have)
            if missing:
                fell_back += 1
                queue.append((reporter_code, importer_iso, missing, 0, period - 1))
                cmd_names = {c: n for c, n in cmd_names.items() if c in have}
                if not cmd_names:
                    continue
        # v45: filter transport-mode / second-partner breakouts before any
        # accumulation. Without this the same trade is summed several times.
        rows = _clean_rows(raw_rows)
        dropped_rows += len(raw_rows) - len(rows)
        succeeded += 1
        for row in rows:
            # Public preview endpoint returns partnerISO as null; only partnerCode
            # (numeric M49) is populated. Resolve to ISO3 via the reverse lookup.
            # primaryValue is stored as raw USD in total_value_usd/value_usd, with the
            # legacy total_usd_m/usd_m aliases. netWgt (kg) comes in the same row on the
            # authenticated endpoint and is null on the public preview.
            p_code = row.get("partnerCode")
            if p_code == 0 and cmd_names.get(str(row.get("cmdCode"))):
                # The source's own all-partners total: validate_data.py compares our partner sum with it.
                world[importer_iso, cmd_names[str(row.get("cmdCode"))]] = row.get("primaryValue")
            if not p_code or p_code == 0:
                continue
            sup = M49_TO_ISO3.get(int(p_code))
            if not sup:
                continue
            value_usd = row.get("primaryValue") or 0
            if value_usd <= 0:
                continue
            row_cmd = cmd_names.get(str(row.get("cmdCode")))
            if not row_cmd:
                continue
            # Public preview values in current saved files are stored as raw USD.
            # Example: Egypt 2024 wheat total is ~4.44e9 in data/comtrade_staples.json.
            entry = out[importer_iso][row_cmd]
            entry["year"] = period
            entry["total_value_usd"] += value_usd
            s = entry["by_supplier"][sup]
            s["value_usd"] += value_usd
            # A row without a weight makes its supplier and the total unknown (null), never a short sum.
            wgt = row.get("netWgt") or 0
            if wgt > 0:
                s["kt"] += wgt / 1e6
            else:
                s["no_wgt"] = True

    print(f"  Fetched {succeeded}/{total_calls} commodity-importer combos; "
          f"re-queued {requeued}; {fell_back} year fallbacks; skipped {skipped}; "
          f"dropped {dropped_rows} breakout rows (mot/partner2 duplicates)")
    if exhausted:
        print(f"  Calls exhausted after {MAX_RETRIES_PER_CALL} attempts "
              f"({len(exhausted)}): {', '.join(exhausted[:20])}"
              + (" ..." if len(exhausted) > 20 else ""))

    # share_pct is USD-based on both endpoints.
    # Top-5 suppliers per (importer, commodity), ranked by USD value.
    final = {}
    for imp, commodities in out.items():
        final[imp] = {}
        for cmd_name, e in commodities.items():
            total_usd = e["total_value_usd"]
            suppliers = [
                {"iso3": s, "value_usd": round(v["value_usd"], 2),
                 "usd_m": round(v["value_usd"], 2),
                 "kt": None if v["no_wgt"] else round(v["kt"], 3),
                 "share_pct": round(v["value_usd"] / total_usd * 100, 1) if total_usd else 0}
                for s, v in e["by_supplier"].items()
            ]
            suppliers.sort(key=lambda x: -x["value_usd"])
            final[imp][cmd_name] = {
                "year": e.get("year"),
                # tonnes of the partners named here, the same set as total_value_usd (areas without an ISO code are in neither)
                "total_kt": (None if any(v["no_wgt"] for v in e["by_supplier"].values())
                             else round(sum(v["kt"] for v in e["by_supplier"].values()), 3)),
                "total_value_usd": round(total_usd, 2),
                "total_usd_m": round(total_usd, 2),
                "source_total_usd": world.get((imp, cmd_name)),
                "top_suppliers": suppliers[:5],
                "value_basis": ("USD (primaryValue, aggregate rows only: "
                                "motCode=0 AND partner2Code=0 AND customsCode=C00)"),
            }
    try:
        psd = json.loads((OUTPUT_PATH.parent / "usda_psd.json").read_text()).get("data") or {}
    except (OSError, ValueError):
        psd = {}
    add_quality_flags(final, psd)

    # ── Coverage-regression guard ────────────────────────────────────────────
    # The old guard only refused to overwrite when this run produced FEWER THAN
    # FIVE importers. That number has no relationship to what is already on disk,
    # so a run returning 19 of 29 importers with 69 calls lost to rate-limiting
    # sailed straight through and replaced a more complete file. Because
    # throttling hits arbitrary calls, reruns churned coverage in both directions
    # (a verified rerun lost 24 pairs and gained 24 others).
    #
    # The comparison is now against the EXISTING FILE, at importer×commodity pair
    # granularity — the level at which the churn actually happened; importer count
    # alone stays flat while pairs rotate underneath it.
    #
    # A genuine upstream shrink still gets through: when nothing was lost to
    # retryable failures (skipped == 0), a smaller result is real news about the
    # source rather than an artefact of our own rate-limiting, and is published.
    by_year = defaultdict(int)
    for commodities in final.values():
        for e in commodities.values():
            by_year[e.get("year")] += 1
    print(f"  Pairs by year: {dict(by_year)}")
    new_importers, new_pairs = _coverage(final)
    old_importers, old_pairs = _existing_coverage()
    print(f"  Coverage: {new_importers} importers / {new_pairs} pairs this run "
          f"vs {old_importers} / {old_pairs} on disk")

    shrank = new_pairs < old_pairs or new_importers < old_importers
    lost_pairs = max(0, old_pairs - new_pairs)
    age_days = _existing_age_days()

    # Each failed call can account for AT MOST pairs_per_call importer-commodity
    # pairs (1 on the public path, every commodity on the batched authenticated
    # path). If we lost more than that, our own rate-limiting cannot explain the
    # shrink and it is real news about the source.
    explained_by_our_failures = lost_pairs <= skipped * pairs_per_call

    # Backstop against permanent freeze. The previous guard only published a
    # shrink when skipped == 0, but 429s are routine here (65-69 skipped calls is
    # typical), so that branch was effectively unreachable: a genuine upstream
    # shrink would have been rejected on every future run, forever, while the
    # stale file kept being served.
    too_old_to_keep = age_days is not None and age_days > MAX_KEEP_AGE_DAYS

    # A zero or halved result is an outage, not upstream news, whatever the file's
    # age: the too_old_to_keep backstop must never publish an empty or gutted file.
    if new_pairs == 0 or (old_pairs and new_pairs < 0.5 * old_pairs):
        keep_last_good("comtrade_staples.json",
                       f"coverage collapsed ({old_pairs} -> {new_pairs} pairs, "
                       f"{skipped} call(s) failed)")

    if shrank and skipped and explained_by_our_failures and not too_old_to_keep:
        age_note = f"{age_days:.1f}d old" if age_days is not None else "age unknown"
        print(f"  [KEEP] coverage regressed ({old_pairs} -> {new_pairs} pairs, "
              f"{old_importers} -> {new_importers} importers) while {skipped} call(s) "
              f"failed after retries, so our rate-limiting explains it "
              f"({lost_pairs} pairs lost <= {skipped} calls failed). Keeping the "
              f"existing file ({age_note}) rather than churning coverage.")
        return   # routine 429 churn: keep the file quietly; a real collapse is caught by the 0.5x guard above

    if shrank:
        if not skipped:
            why = "zero failed calls"
        elif not explained_by_our_failures:
            why = (f"{lost_pairs} pairs lost exceeds {skipped} failed call(s), so "
                   f"rate-limiting cannot explain it")
        else:
            why = (f"the file on disk is {age_days:.1f}d old (limit "
                   f"{MAX_KEEP_AGE_DAYS}d) and must not freeze indefinitely")
        print(f"  [WARN] coverage shrank ({old_pairs} -> {new_pairs} pairs, "
              f"{old_importers} -> {new_importers} importers) — publishing anyway: "
              f"{why}.")

    write_json(
        "comtrade_staples.json",
        final,
        source=(f"UN Comtrade Plus (comtradeapi.un.org, "
                f"{'authenticated data/v1/get' if use_auth else 'public preview'}) — HS6, {year} where reported, else {fallback_year}, else {oldest_year}"),
        notes=(f"Each importer-commodity carries its own 'year': {year} when that year's answer "
               f"was complete, otherwise {fallback_year} or {oldest_year} (pairs this run: "
               f"{', '.join(f'{k}: {v}' for k, v in sorted(by_year.items(), key=lambda kv: str(kv[0])))}). "
               f"Top 5 suppliers per importer-commodity. ~25 priority importers (free-tier quota). "
               f"Endpoint: {'authenticated data/v1/get (COMTRADE_API_KEY), one call per importer' if use_auth else 'public preview (no key accepted), one call per importer-commodity'}. "
               f"Succeeded: {succeeded}/{total_calls}, re-queued: {requeued}, skipped: {skipped}. "
               f"Coverage this run: {new_importers} importers / {new_pairs} importer-commodity "
               f"pairs (previous file: {old_importers} / {old_pairs}). "
               f"Rate-limited (429) calls are re-queued up to {MAX_RETRIES_PER_CALL} times rather "
               f"than dropped, and a coverage regression caused by failed calls keeps the previous "
               f"file instead of overwriting it. "
               f"Values count Comtrade aggregate rows only (motCode=0, partner2Code=0, customsCode=C00). "
               f"The API also returns per-transport-mode, per-second-partner and per-customs-procedure "
               f"copies of the same trade; until 2026-12-26 the last kind was not removed and doubled "
               f"every value of TUR, NGA, DEU and ESP. source_total_usd is the source's own all-partners "
               f"total; quality_flags marks values the source reports but that should not be read at face value. "
               f"Dropped {dropped_rows} breakout rows this run. Values are raw USD despite the "
               f"legacy usd_m / total_usd_m field names."),
    )


if __name__ == "__main__":
    main()
