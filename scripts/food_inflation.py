"""One food-inflation reading per country, in the same order the page uses.

The country panel (index.html calibrationAnchors) and the structural score used to
pick from different chains: the panel showed RTFP > Eurostat > IMF > FAOSTAT monthly,
while the score took a "WFP per-country" field that had been empty since HungerMap
went behind a login and then FAOSTAT's partial-year mean (a 3-month average against
a full prior year). A country could show one figure and be scored on another.

Order, first available wins:
  1. World Bank RTFP: monitored markets, monthly, dated (WFP market prices where their month is newer, see refresh_rtfp.py).
  2. Eurostat food HICP (EU/EEA), monthly.
  3. IMF food CPI, only when fresh (< 400 days) and no older than FAOSTAT's month.
  4. FAOSTAT food CPI, latest month against the same month a year earlier, fresh.
  5. FAOSTAT annual mean, only for a complete year no older than last year.
All-items CPI is not food inflation and is not used here.
Readings outside FI_MIN..FI_MAX do not enter the chain; if the newest fresh reading is one,
it is returned flagged outlier=True instead of an older value (see pick()).
"""
from datetime import date

FI_MIN, FI_MAX = -50.0, 1000.0


def _num(v):
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return f if f == f and FI_MIN <= f <= FI_MAX else None


def _fresh(month, today=None):
    try:
        y, m = int(str(month)[:4]), int(str(month)[5:7])
    except (TypeError, ValueError):
        return False
    today = today or date.today()
    return (today - date(y, m, 1)).days < 400


def _pick_chain(iso, rtfp, eurostat, imf, faostat, today=None):
    """The source chain inside the plausibility range; see pick()."""
    rt = rtfp.get(iso) or {}
    v = _num(rt.get("food_inflation_pct"))
    # 2026-12-14 audit: RTFP leads only while no other source has a newer month. Its HDX release stalled at Aug 2026
    # and outranked IMF September readings (Haiti -1.6% against 16.9%). Mirrored in index.html.
    es0, im0, fs0 = eurostat.get(iso) or {}, imf.get(iso) or {}, faostat.get(iso) or {}
    usable = ((es0.get("month"), _num(es0.get("food_hicp_yoy_pct")) is not None),
              (im0.get("month"), _num(im0.get("food_cpi_yoy_pct")) is not None),
              (fs0.get("food_cpi_latest_month"), _num(fs0.get("food_cpi_yoy_month_pct")) is not None))
    newer = [str(m)[:7] for m, ok in usable if ok and m and _fresh(m, today)]   # only months that carry a value
    if v is not None and newer and str(rt.get("as_of") or "")[:7] < max(newer):
        v = None
    # A row refresh_rtfp.py marked stale (RTFP stalled, WFP had no newer month) is not fresh: it, and any row older
    # than _fresh allows, does not lead; it stands only when no other source gives a value (see the end).
    stale_rt = v is not None and (rt.get("stale") or not _fresh(rt.get("as_of"), today))
    if stale_rt:
        v = None
    if v is not None:
        # 2026-12-14: refresh_rtfp.py puts the WFP market-price reading in rows where WFP's month is newer; the row says which.
        return {"value": round(v, 1), "source": rt.get("source") or "World Bank Real-Time Food Prices (RTFP) via HDX",
                "as_of": rt.get("as_of"), "label": "food inflation, monitored markets",
                "markets": rt.get("markets"), "confidence": rt.get("confidence")}
    es = eurostat.get(iso) or {}
    v = _num(es.get("food_hicp_yoy_pct"))
    if v is not None and _fresh(es.get("month"), today):
        return {"value": round(v, 1), "source": "Eurostat food HICP (yoy %)",
                "as_of": es.get("month"), "label": "food HICP YoY"}
    fs = faostat.get(iso) or {}
    im = imf.get(iso) or {}
    v = _num(im.get("food_cpi_yoy_pct"))
    if v is not None and _fresh(im.get("month"), today) and str(im.get("month")) >= str(fs.get("food_cpi_latest_month") or ""):
        return {"value": round(v, 1), "source": "IMF CPI, food and non-alcoholic beverages (yoy %)",
                "as_of": im.get("month"), "label": "food CPI YoY"}
    v = _num(fs.get("food_cpi_yoy_month_pct"))
    if v is not None and _fresh(fs.get("food_cpi_latest_month"), today):   # 0.0 is a reading (ARE 2026-06)
        return {"value": round(v, 1), "source": "FAOSTAT Consumer Price Indices (food CPI, month yoy)",
                "as_of": fs.get("food_cpi_latest_month"), "label": "food CPI YoY"}
    v = _num(fs.get("food_cpi_yoy_pct"))
    months = fs.get("months_in_latest_year")
    complete = not (isinstance(months, int) and 0 < months < 12)
    if v is not None and complete and (fs.get("year_latest") or 0) >= (today or date.today()).year - 1:
        return {"value": round(v, 1), "source": "FAOSTAT Consumer Price Indices (food CPI, annual mean)",
                "as_of": str(fs.get("year_latest")), "label": "food CPI, annual mean"}
    if stale_rt:
        return {"value": round(_num(rt.get("food_inflation_pct")), 1),
                "source": rt.get("source") or "World Bank Real-Time Food Prices (RTFP) via HDX",
                "as_of": rt.get("as_of"), "label": "food inflation, monitored markets (stale: upstream stalled)",
                "markets": rt.get("markets"), "confidence": rt.get("confidence"), "stale": True}
    return None


def _raw(v):
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return f if f == f else None


def pick(iso, rtfp, eurostat, imf, faostat, today=None):
    """-> {"value", "source", "as_of", "label"} or None; "outlier": True on a flagged reading.

    2026-12-14 audit decision: FI_MIN/FI_MAX still keep implausible readings out of the chain,
    but an out-of-range reading must not let an OLDER in-range value stand in for it (Palestine:
    IMF -56.3% for 2026-08 was dropped while -44.6% for 2026-05 stayed). When the newest fresh
    reading from any source is outside the range, it is returned unchanged with outlier=True,
    so the panel can show it flagged and the score leaves it out. Readings at or below -100%
    are impossible (prices cannot fall by all of their value) and are treated as garbage.
    """
    r = _pick_chain(iso, rtfp, eurostat, imf, faostat, today)
    rt, es, im, fs = (d.get(iso) or {} for d in (rtfp, eurostat, imf, faostat))
    cands = (
        ("" if rt.get("stale") else str(rt.get("as_of") or "")[:7], rt.get("food_inflation_pct"),   # stale: not fresh
         rt.get("source") or "World Bank Real-Time Food Prices (RTFP) via HDX", "food inflation, monitored markets"),
        (es.get("month"), es.get("food_hicp_yoy_pct"), "Eurostat food HICP (yoy %)", "food HICP YoY"),
        (im.get("month"), im.get("food_cpi_yoy_pct"),
         "IMF CPI, food and non-alcoholic beverages (yoy %)", "food CPI YoY"),
        (fs.get("food_cpi_latest_month"), fs.get("food_cpi_yoy_month_pct"),
         "FAOSTAT Consumer Price Indices (food CPI, month yoy)", "food CPI YoY"),
    )
    out = []
    for m, v, src, lab in cands:
        v = _raw(v)
        if v is None or FI_MIN <= v <= FI_MAX or v <= -100 or not m or not _fresh(m, today):
            continue
        out.append((str(m)[:7], v, src, lab))
    if out:
        m, v, src, lab = max(out, key=lambda x: x[0])
        if r is None or str(r.get("as_of") or "")[:7] < m:
            return {"value": round(v, 1), "source": src, "as_of": m, "outlier": True,
                    "label": f"{lab}, outside the {FI_MIN:g} to {FI_MAX:g}% plausibility range (not scored)"}
    return r
