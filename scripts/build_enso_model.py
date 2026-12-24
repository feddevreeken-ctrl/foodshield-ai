#!/usr/bin/env python3
"""
build_enso_model.py — measure each country's crop-yield response to ENSO.

v2. Rebuilt on FAOSTAT after the USDA PSD panel proved unusable; the failure is
recorded in git history and the reason is worth restating, because it is the
single design decision this script exists to get right.

THE PROBLEM THAT KILLED v1: SEASONAL ALIGNMENT
----------------------------------------------
ENSO peaks in DJF. To regress a crop's yield on it you must know WHICH DJF fell
inside that crop's growing season. Choose wrong and the sign inverts.

PSD indexes by MARKETING year, and its labelling is not consistent across
countries:

    South African maize -- plants Nov-Jan, harvests May-Jul  -> PSD labels it by
                           the PLANTING year, so the right index is DJF(t+1)
    Moroccan barley     -- plants Nov-Jan, harvests May-Jul  -> PSD labels it by
                           the HARVEST year, so the right index is DJF(t)

Identical agronomy, opposite answers. A crop calendar cannot resolve that,
because the ambiguity is in PSD's labelling, not in the field. USDA's per-crop
marketing-year table is not machine-retrievable (IPAD is retired; its calendars
survive only as archived images). Selecting the lag by best fit is a
specification search that flipped Australian wheat between -13.7%/ONI and
+13.2%. Splitting the sample to select it honestly discarded 1982/83 and
1991/92 -- the two events carrying most of the signal -- and left a model that
rejected South African maize while admitting Swiss barley.

THE FIX: INDEX BY HARVEST YEAR INSTEAD
--------------------------------------
FAOSTAT QCL is indexed by CALENDAR HARVEST YEAR. That dissolves the ambiguity
entirely, and the alignment reduces to a rule over the harvest month alone:

    harvest Jan-Aug  ->  the season spanned the PRECEDING Dec-Feb  ->  DJF(Y)
    harvest Sep-Dec  ->  the season ran Mar-Dec and the event peaks
                          afterwards, so the developing phase belongs to  DJF(Y+1)
    sown Mar-Aug and harvested by August (2026-09-24 amendment): the season
                          never spanned the preceding DJF, so  ->  DJF(Y+1)

Checked by hand against USDA/FAO-GIEWS calendars, and it reproduces every case:
ZAF maize (May-Jul -> DJF Y), Moroccan barley (May-Jul -> DJF Y), Australian
wheat (Nov-Dec -> DJF Y+1), US winter wheat (Jun -> DJF Y), Indian kharif rice
(Oct-Dec -> DJF Y+1). No lag is ever chosen by fit, and the full 1961-2023
history stays in the estimation window.

A pair with no verified harvest month gets NO coefficient. Coverage is limited
by the calendar, which is the honest constraint.

INFERENCE
---------
Two slopes, because La Nina is not negative El Nino -- the response is
asymmetric and one slope averages two physical regimes into a meaningless
number. Trend removed by a centred 9-year moving average of log yield. Standard
errors are Newey-West HAC: MA-detrended yield anomalies are serially correlated
and the detrend adds more, so OLS errors are too small and reward whichever
series is SMOOTHEST rather than whichever response is strongest. The joint test
is an HAC Wald. p is then passed through Benjamini-Hochberg across every pair,
because at a per-pair 0.10 threshold a panel this size hands back dozens of
passes on noise alone. That joint test sets `signal`.

The joint test can pass on one phase alone, so each phase also gets its own
test (2026-09-28 audit, F3/F7). Every fitted pair publishes both slopes, their
HAC SEs and p values, and two more Benjamini-Hochberg runs cover ALL fitted
pairs: one on the El Nino slope's p (`q_nino`, `nino_signal`) and one on the La
Nina slope's p (`q_nina`, `nina_signal`). The family is every fitted pair, not
the pairs the joint test already kept, so no pair is screened twice. What an El
Nino scenario shows reads `nino_signal`; what a La Nina scenario shows reads
`nina_signal`.

The Indian Ocean Dipole is fit alongside as a DIAGNOSTIC only, setting
`enso_specific`. It does not gate and it does not replace the coefficient: the
published number is the UNCONDITIONAL association, because the question this
dashboard asks is "an El Nino is forecast, what should this country expect?",
whose answer includes whatever the Indian Ocean typically does alongside one.
Conditioning is actively misleading under collinearity -- it flips Australian
wheat positive, offsetting a large ENSO slope against a large IOD slope.

Output: data/enso_model.json
"""
from __future__ import annotations

import csv
import io
import json
import os
import sys
import zipfile
from datetime import datetime, timezone

import numpy as np
from scipy import stats

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from refresh_faostat_fbs import FAO_AREA_TO_ISO3  # noqa: E402
from pipeline_dag import MATURITY  # noqa: E402

FAOSTAT_URL = ("https://bulks-faostat.fao.org/production/"
               "Production_Crops_Livestock_E_All_Data_(Normalized).zip")
ONI_URL = "https://www.cpc.ncep.noaa.gov/data/indices/oni.ascii.txt"
DMI_URL = "https://psl.noaa.gov/gcos_wgsp/Timeseries/Data/dmi.had.long.data"

ITEMS = {
    "Maize (corn)": "corn", "Wheat": "wheat", "Rice": "rice",
    "Sorghum": "sorghum", "Millet": "millet", "Barley": "barley",
    "Soya beans": "soybeans",
    # 2026-12-14: El Nino-sensitive non-grain crops. Fitted only where data/crop_calendars.json holds a sourced harvest
    # calendar for the pair. Yields are FAOSTAT's own units: sugar cane = cane, palm_oil = oil palm fresh fruit bunches (not oil), seed cotton =
    # unginned, cassava = fresh roots, groundnuts = in shell, coffee = green beans.
    "Sugar cane": "sugarcane", "Coffee, green": "coffee", "Cocoa beans": "cocoa", "Oil palm fruit": "palm_oil",
    "Groundnuts, excluding shelled": "groundnuts", "Cassava, fresh": "cassava", "Beans, dry": "beans",
    "Seed cotton, unginned": "cotton",
    # 2026-12-15 (owner: "look at the cocoa too and all regions ... add more commodities"): tea, in FAOSTAT's fresh-leaf unit.
    "Tea leaves": "tea",
}
FAO_ITEM = {v: k for k, v in ITEMS.items()}
# Two Benjamini-Hochberg families, declared before the 2026-12-14 fit: the staple grains and soybeans the model was built
# on, and the cash and root crops added that day. Separate so testing sugar cane cannot change which grain pairs pass, and
# so the tonnes of the second group (cane, fresh roots, fruit bunches) are never summed with grain tonnes downstream.
STAPLES = {"corn", "wheat", "rice", "sorghum", "millet", "barley", "soybeans"}


def crop_group(crop: str) -> str:
    return "staple" if crop in STAPLES else "cash_root"


# 2026-12-15 (owner: "for el nino look at the cocoa too and all regions ... add more commodities"): the pairs that gained a
# sourced calendar that day form their own Benjamini-Hochberg family, declared here before the fit and in the same way as
# the 2026-12-14 cash-root family, so adding them cannot change which earlier pairs pass. The q cut (0.10) is unchanged.
# crop_group still sets units and grouping on the page (Sahel sorghum stays a grain; cocoa, coffee, cane, tea are cash crops).
BATCH_2026_12_15 = {
    ("SLE", "cocoa"), ("BRA", "cocoa"),
    ("BRA", "coffee"), ("VNM", "coffee"), ("ETH", "coffee"), ("IDN", "coffee"),
    ("IND", "sugarcane"), ("THA", "sugarcane"), ("AUS", "sugarcane"),
    ("KEN", "tea"), ("LKA", "tea"), ("IND", "tea"),
    ("NER", "groundnuts"), ("MLI", "groundnuts"), ("BFA", "groundnuts"), ("TCD", "groundnuts"), ("NGA", "groundnuts"),
    ("SDN", "groundnuts"),
    ("SEN", "sorghum"), ("NER", "sorghum"), ("MLI", "sorghum"), ("BFA", "sorghum"), ("TCD", "sorghum"), ("SDN", "sorghum"),
}
FAMILY_LABEL = {"staple": "staple grains and soybeans", "cash_root": "cash and root crops (2026-12-14)",
                "batch_2026_12_15": "crops added 2026-12-15"}


def q_family(iso3: str, crop: str) -> str:
    return "batch_2026_12_15" if (iso3, crop) in BATCH_2026_12_15 else crop_group(crop)

MIN_YEARS = 30
P_GATE = 0.10
MA_WINDOW, MA_MIN = 9, 5

HEADERS = {"User-Agent": ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                          "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36")}


def _cache(name: str, url: str) -> bytes:
    d = os.environ.get("FOODSHIELD_CACHE") or "/tmp/foodshield-enso-cache"
    os.makedirs(d, exist_ok=True)
    p = os.path.join(d, name)
    if os.path.exists(p) and os.path.getsize(p) > 1024:
        return open(p, "rb").read()
    import urllib.request
    b = urllib.request.urlopen(urllib.request.Request(url, headers=HEADERS), timeout=900).read()
    open(p, "wb").write(b)
    return b


def load_oni() -> dict[int, float]:
    raw = _cache("oni.ascii.txt", ONI_URL).decode("utf-8", "replace")
    out = {}
    for line in raw.splitlines():
        f = line.split()
        if len(f) == 4 and f[0] == "DJF":
            try:
                out[int(f[1])] = float(f[3])
            except ValueError:
                pass
    if len(out) < 60:
        raise RuntimeError(f"ONI parse got {len(out)} DJF seasons -- feed shape changed")
    return out


def load_roni_djf() -> dict[int, float]:
    """DJF RONI keyed like load_oni (year of January), from the committed CPC cache that build_enso_distribution.py refreshes.
    Phases for the tercile frequencies are read on RONI because CPC's strength odds, which they are combined with, are RONI."""
    import gzip
    p = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "ref", "cpc_roni_ascii.txt.gz")
    out = {}
    with gzip.open(p, "rt", encoding="utf-8") as fh:
        for line in fh:
            f = line.split()
            if len(f) == 3 and f[0] == "DJF":
                try:
                    out[int(f[1])] = float(f[2])
                except ValueError:
                    pass
    if len(out) < 60:
        raise RuntimeError(f"RONI parse got {len(out)} DJF seasons -- cache shape changed")
    return out


# Anderson et al. 2024, Nat Commun 15:7262 (doi:10.1038/s41467-024-51555-8): the chance of a below-normal harvest is the
# phase-weighted sum of how often each ENSO phase came with a lowest-third harvest in the record. Empirical frequencies,
# so nothing is extrapolated past the strongest winter on record.
TERCILE_PHASES = ("la_nina", "neutral", "el_nino_weak_moderate", "el_nino_strong")   # RONI <= -0.5, < +0.5, < +1.5, >= +1.5


def tercile_counts(years, anom, roni, shift) -> dict | None:
    """Per RONI phase: [harvests in the lowest third, harvests]. The cutoff for each year is the 33rd percentile of the
    OTHER years' anomalies (leave-one-out), so a year cannot set its own threshold."""
    pts = [(y, a, roni.get(y + shift)) for y, a in zip(years, anom) if roni.get(y + shift) is not None]
    if len(pts) < MIN_YEARS:
        return None
    allv = np.array([a for _, a, _ in pts])
    out = {k: [0, 0] for k in TERCILE_PHASES}
    low_years = {k: [] for k in TERCILE_PHASES}
    for i, (y, a, r) in enumerate(pts):
        cut = float(np.percentile(np.delete(allv, i), 100 / 3))
        k = "la_nina" if r <= -0.5 else "neutral" if r < 0.5 else "el_nino_weak_moderate" if r < 1.5 else "el_nino_strong"
        out[k][1] += 1
        if a < cut:
            out[k][0] += 1
            low_years[k].append(y)
    return {"counts": out, "low_years_strong": low_years["el_nino_strong"], "n": len(pts)}


def load_dmi() -> dict[int, float]:
    """SON-mean DMI, keyed by SON year. The dipole co-occurring with a DJF-Y
    event peaked in SON of Y-1; callers must apply that offset."""
    raw = _cache("dmi.had.long.data", DMI_URL).decode("utf-8", "replace")
    out = {}
    for line in raw.splitlines():
        f = line.split()
        if len(f) != 13:
            continue
        try:
            y = int(f[0]); m = [float(v) for v in f[1:]]
        except ValueError:
            continue
        son = [v for v in m[8:11] if v > -900]
        if 1800 < y < 2100 and len(son) == 3:
            out[y] = sum(son) / 3.0
    if len(out) < 100:
        raise RuntimeError(f"DMI parse got {len(out)} years -- feed shape changed")
    return out


def load_calendars() -> dict:
    p = os.path.join(DATA, "crop_calendars.json")
    if not os.path.exists(p):
        return {}
    raw = json.load(open(p, encoding="utf-8"))
    return {k: v for k, v in (raw.get("data", raw)).items() if not k.startswith("_")}


def shift_for(cal_entry: dict) -> int | None:
    """DJF offset from the harvest month. See module docstring for the rule."""
    h = cal_entry.get("harvest") or []
    if not h:
        return None
    # A season harvested Jan-Aug was growing through the preceding DJF of its own
    # harvest year. One harvested Sep-Dec ran Mar-Dec, so the event that shaped it
    # peaks in the DJF that follows.
    # A harvest that wraps the year end (e.g. [12, 1]) starts in the late
    # months: judge it by its first month, or min() reads it as a January crop
    # and pairs it with the DJF that ended before it was sown (Uruguay wheat).
    first = h[0] if h[-1] < h[0] else min(h)
    # A crop sown in spring and harvested by August (US rice, spring barley)
    # never saw the preceding DJF: it grew through the summer in which the
    # next event develops, so it belongs with the DJF that follows. Only a
    # season sown before March spans the DJF of its own harvest year.
    p = cal_entry.get("plant") or []
    if first <= 8 and p:
        pfirst = p[0] if p[-1] < p[0] else min(p)
        if 3 <= pfirst <= 8 and pfirst < first:
            return 1
    return 0 if first <= 8 else 1


# 2026-12-15: FAOSTAT areas the shared FBS map leaves out, needed for the declared Sahel pairs. Sudan (276) starts in 2012,
# so its pairs stay too thin to fit; it is not spliced onto "Sudan (former)".
EXTRA_AREA = {133: "MLI", 39: "TCD", 276: "SDN"}


def load_faostat(items: dict | None = None) -> dict:
    """iso3 -> crop -> year -> {yield, prod, area, official}. Year = harvest year. items: FAOSTAT item name -> crop."""
    items = items or ITEMS
    blob = _cache("faostat_qcl.zip", FAOSTAT_URL)
    zf = zipfile.ZipFile(io.BytesIO(blob))
    name = next(n for n in zf.namelist() if "Normalized" in n and n.endswith(".csv"))
    panel: dict = {}
    field = {"Yield": "yield", "Production": "prod", "Area harvested": "area"}
    with zf.open(name) as fh:
        for row in csv.DictReader(io.TextIOWrapper(fh, encoding="utf-8-sig", errors="replace")):
            crop = items.get(row["Item"])
            if not crop:
                continue
            key = field.get(row["Element"])
            if not key:
                continue
            iso3 = (FAO_AREA_TO_ISO3.get(int(row["Area Code"])) or EXTRA_AREA.get(int(row["Area Code"]))) if row["Area Code"].isdigit() else None
            if not iso3:
                continue
            try:
                year = int(row["Year"]); val = float(row["Value"])
            except (ValueError, TypeError):
                continue
            if val <= 0:
                continue
            slot = panel.setdefault(iso3, {}).setdefault(crop, {}).setdefault(year, {})
            slot[key] = val
            if key == "yield":
                slot["official"] = (row.get("Flag") == "A")
    return panel


def detrend(years, vals):
    logy = np.log(np.array(vals, float))
    half = MA_WINDOW // 2
    oy, oa = [], []
    for i in range(len(logy)):
        lo, hi = max(0, i - half), min(len(logy), i + half + 1)
        if hi - lo < MA_MIN:
            continue
        oy.append(years[i]); oa.append(float(logy[i] - logy[lo:hi].mean()))
    return oy, oa


def fit(years, anom, djf, shift, dmi=None):
    x, y, d = [], [], []
    for yr, a in zip(years, anom):
        o = djf.get(yr + shift)
        if o is None:
            continue
        if dmi is not None:
            dv = dmi.get(yr + shift - 1)   # SON of Y-1 pairs with the DJF-Y event
            if dv is None:
                continue
            d.append(dv)
        x.append(o); y.append(a)
    n = len(x)
    if n < MIN_YEARS:
        return None
    o = np.array(x); Y = np.array(y)
    cols = [np.ones(n), np.maximum(o, 0.0), np.minimum(o, 0.0)]
    if dmi is not None:
        cols.append(np.array(d))
    X = np.column_stack(cols)
    k = X.shape[1]
    if np.linalg.matrix_rank(X) < k:
        return None
    beta, *_ = np.linalg.lstsq(X, Y, rcond=None)
    resid = Y - X @ beta
    dof = n - k
    if dof <= 0:
        return None
    try:
        XtX_inv = np.linalg.inv(X.T @ X)
    except np.linalg.LinAlgError:
        return None
    L = int(np.floor(4 * (n / 100.0) ** (2.0 / 9.0)))
    S = (resid[:, None] * X).T @ (resid[:, None] * X)
    for lag in range(1, max(L, 1) + 1):
        if lag >= n:
            break
        w = 1.0 - lag / (L + 1.0)
        A = (resid[lag:, None] * X[lag:]).T @ (resid[:-lag, None] * X[:-lag])
        S += w * (A + A.T)
    cov = XtX_inv @ S @ XtX_inv * (n / max(dof, 1))
    se = np.sqrt(np.maximum(np.diag(cov), 1e-30))
    R = np.zeros((2, k)); R[0, 1] = 1.0; R[1, 2] = 1.0
    Rb = R @ beta
    try:
        wald = float(Rb @ np.linalg.inv(R @ cov @ R.T) @ Rb)
    except np.linalg.LinAlgError:
        return None
    tot = float(((Y - Y.mean()) ** 2).sum())
    return {
        "n": n,
        "b_nino": float(beta[1]), "se_nino": float(se[1]),
        "p_nino": float(2 * stats.t.sf(abs(beta[1] / se[1]), dof)) if se[1] > 0 else 1.0,
        "b_nina": float(beta[2]), "se_nina": float(se[2]),
        "p_nina": float(2 * stats.t.sf(abs(beta[2] / se[2]), dof)) if se[2] > 0 else 1.0,
        "r2": 1.0 - float(resid @ resid) / tot if tot > 0 else 0.0,
        "p_joint": float(stats.f.sf(wald / 2.0, 2, dof)) if wald > 0 else 1.0,
        "b_iod": float(beta[3]) if dmi is not None else None,
        "p_iod": (float(2 * stats.t.sf(abs(beta[3] / se[3]), dof))
                  if dmi is not None and se[3] > 0 else None),
    }


def bh_q(pvals: dict) -> dict:
    """Benjamini-Hochberg q for every key, over the whole family passed in."""
    flat = sorted((p, k) for k, p in pvals.items())
    m, run, q = len(flat), 1.0, {}
    for rank in range(m, 0, -1):
        p, k = flat[rank - 1]
        run = min(run, p * m / rank)
        q[k] = run
    return q


def main() -> int:
    djf, dmi, cals = load_oni(), load_dmi(), load_calendars()
    roni = load_roni_djf()
    panel = load_faostat()
    print(f"[INFO] ONI DJF {len(djf)} | DMI SON {len(dmi)} | FAOSTAT countries {len(panel)}"
          f" | calendars {len(cals)}")
    if not cals:
        print("[WARN] no data/crop_calendars.json -- nothing can be aligned, so nothing is fit")

    results, n_fit, n_sig, n_thin, n_nocal = {}, 0, 0, 0, 0
    for iso3 in sorted(panel):
        for crop in sorted(panel[iso3]):
            cal = (cals.get(iso3) or {}).get(crop)
            shift = shift_for(cal) if cal else None
            if shift is None:
                n_nocal += 1
                continue
            series = panel[iso3][crop]
            years = sorted(y for y in series if series[y].get("yield"))
            if len(years) < MIN_YEARS:
                n_thin += 1
                continue
            vals = [series[y]["yield"] for y in years]
            ay, anom = detrend(years, vals)
            base = fit(ay, anom, djf, shift)
            if not base:
                n_thin += 1
                continue
            n_fit += 1
            adj = fit(ay, anom, djf, shift, dmi=dmi)
            recent = [series[y] for y in sorted(series)[-10:] if series[y].get("prod")]
            official = [series[y].get("official") for y in years]
            # 2026-12-15: the observed record the crop page draws (FAOSTAT production, t in FAOSTAT's unit), from 1990.
            hist = [[y, round(series[y]["prod"])] for y in sorted(series) if y >= 1990 and series[y].get("prod")]
            results.setdefault(iso3, {})[crop] = {
                "crop_group": crop_group(crop), "q_family": q_family(iso3, crop), "faostat_item": FAO_ITEM[crop],
                "production_history": hist,
                "calendar_source": cal.get("source"),
                "n_years": base["n"], "year_from": min(ay), "year_to": max(ay),
                "alignment": "djf_same_year" if shift == 0 else "djf_next_year",
                "alignment_basis": (f"harvest months {cal.get('harvest')} (USDA/FAO-GIEWS calendar)" if crop in STAPLES
                                    else f"harvest months {cal.get('harvest')} ({cal.get('source_label') or 'sourced calendar'})"),
                "official_share": round(sum(1 for o in official if o) / len(official), 2),
                "mean_production_t": round(float(np.mean([r["prod"] for r in recent])), 1) if recent else 0.0,
                "mean_production_kt": round(float(np.mean([r["prod"] for r in recent])) / 1000.0, 1) if recent else 0.0,
                "terciles": tercile_counts(ay, anom, roni, shift),
                "enso_specific": bool(adj and adj["p_joint"] < P_GATE),
                "p_incremental_over_iod": round(adj["p_joint"], 5) if adj else None,
                "iod_pct_per_dmi": round(adj["b_iod"] * 100, 3) if adj else None,
                "_p": base["p_joint"], "_pn": base["p_nino"], "_pa": base["p_nina"], "_pend": {
                    "yield_pct_per_oni_nino": round(base["b_nino"] * 100, 3),
                    "se_nino_pct": round(base["se_nino"] * 100, 3),
                    "p_nino": round(base["p_nino"], 5),
                    "yield_pct_per_oni_nina": round(base["b_nina"] * 100, 3),
                    "se_nina_pct": round(base["se_nina"] * 100, 3),
                    "p_nina": round(base["p_nina"], 5),
                    "r2": round(base["r2"], 4),
                },
            }

    # Three Benjamini-Hochberg runs per crop group, each over every fitted pair of the group: the
    # joint test (signal), the El Nino slope alone and the La Nina slope alone.
    pairs = [(i, c) for i, cs in results.items() for c in cs]
    q_of, qn_of, qa_of, fam = {}, {}, {}, {}
    for g in FAMILY_LABEL:
        gp = [k for k in pairs if q_family(*k) == g]
        if not gp:
            continue
        q_of.update(bh_q({k: results[k[0]][k[1]]["_p"] for k in gp}))
        qn_of.update(bh_q({k: results[k[0]][k[1]]["_pn"] for k in gp}))
        qa_of.update(bh_q({k: results[k[0]][k[1]]["_pa"] for k in gp}))
        fam.update({k: len(gp) for k in gp})
    fam_size = {g: sum(1 for k in pairs if q_family(*k) == g) for g in FAMILY_LABEL}
    n_nino = n_nina = 0
    for i, cs in results.items():
        for c, e in cs.items():
            q, qn, qa = q_of[(i, c)], qn_of[(i, c)], qa_of[(i, c)]
            m = fam[(i, c)]
            e["q_family_size"] = m
            pend = e.pop("_pend"); pv = e.pop("_p"); e.pop("_pn"); e.pop("_pa")
            e["p_value"] = round(pv, 5); e["q_value"] = round(q, 5)
            e["signal"] = bool(q < P_GATE)
            # Both slopes are published for every fitted pair; the flags say which may be used.
            e.update(pend)
            e["q_nino"] = round(qn, 5); e["q_nina"] = round(qa, 5)
            e["nino_signal"] = bool(qn < P_GATE); e["nina_signal"] = bool(qa < P_GATE)
            n_sig += e["signal"]; n_nino += e["nino_signal"]; n_nina += e["nina_signal"]
            if e["signal"] or e["nino_signal"] or e["nina_signal"]:
                if not e["enso_specific"]:
                    e["note"] = ("Reported, but not ENSO-specific: adding the Indian Ocean "
                                 "Dipole removes ENSO's incremental explanatory power. Treat "
                                 "as a shared Indo-Pacific teleconnection.")
                elif not e["signal"]:
                    e["note"] = (f"The joint test does not pass across the {m} pairs, but the "
                                 f"{'El Niño' if e['nino_signal'] else 'La Niña'} slope does on its own.")
            else:
                e["note"] = ("no ENSO signal surviving false-discovery control across the "
                             f"{m} pairs tested (joint, El Niño or La Niña test); slopes kept "
                             "for reference, not used")

    payload = {"_meta": {
        "generated_at": datetime.now(timezone.utc).isoformat(), "version": "v2-faostat",
        # 2026-10-01 audit: the single flag is replaced by maturity per surface. production_ready stays, false, because the
        # exposure file already says false and the model's documented limits (association, not forecast) contradict true.
        "maturity": MATURITY,
        "production_ready": False,
        "production_ready_note": ("Always false. Was 'any pair has a signal', which contradicted the limits below. Read maturity: "
                                  "the coefficients are historically fitted associations, tested held-out on direction only, "
                                  "and not a forecast of any harvest."),
        "method": ("Per country x crop OLS of detrended log-yield anomaly on DJF ONI with "
                   "separate El Nino and La Nina slopes. FAOSTAT QCL, indexed by CALENDAR "
                   "HARVEST YEAR. Alignment is set by the harvest month from USDA/FAO-GIEWS "
                   "crop calendars: harvest Jan-Aug uses DJF(Y) unless the crop is sown Mar-Aug, "
                   "harvest Sep-Dec and spring-sown summer crops use DJF(Y+1); never chosen by fit. Newey-West HAC errors and an HAC Wald joint test; "
                   "Benjamini-Hochberg across the panel with q<0.10 on the joint test (signal), and "
                   "separately on the El Nino slope's p and on the La Nina slope's p, each across all "
                   "fitted pairs (nino_signal, nina_signal). Both slopes are published for every fitted pair. "
                   "Since 2026-12-14 two families, declared before that fit: staple grains and soybeans (crop_group "
                   "'staple') and the cash and root crops added that day (crop_group 'cash_root': sugar cane, coffee, "
                   "cocoa, oil palm fruit, groundnuts, cassava, dry beans, seed cotton); each pair's q is within its own "
                   "family (q_family_size). Perennial and ratoon crops carry no sowing months, so their alignment is set "
                   "by the harvest months alone; a crop harvested all year aligns with DJF(Y). "
                   "Since 2026-12-15 a third family, declared before that fit: the pairs that gained a sourced calendar that day "
                   "(cocoa, coffee, sugar cane, tea, Sahel groundnuts and sorghum; q_family 'batch_2026_12_15')."),
        "sources": {"enso": ONI_URL, "iod": DMI_URL, "yields": FAOSTAT_URL,
                    "terciles_phase_index": "https://www.cpc.ncep.noaa.gov/data/indices/RONI.ascii.txt (cache data/ref/cpc_roni_ascii.txt.gz)"},
        "terciles_method": ("Anderson et al. 2024, Nat Commun 15:7262. For each fitted pair: how many harvests fell in the "
                            "lowest third of the detrended record, per DJF RONI phase (La Nina <= -0.5, neutral, El Nino "
                            "+0.5 to +1.5, strong El Nino >= +1.5). Each year's cutoff is the 33rd percentile of the other "
                            "years (leave-one-out). Counts, not a fit: nothing is extrapolated."),
        # Page-facing strings are written plain here, so a refit cannot undo the copy pass.
        "copy_pass": ("2026-09-07: prose fields rewritten for plain sentences (no em dashes or double "
                      "hyphens, no shouting caps); labels use ' · '; numbers and sources unchanged. "
                      "2026-09-24: kept in the builder itself."),
        "honesty": ("Coefficients are MEASURED, not taken from literature. Pairs without a "
                    "verified harvest month get NO coefficient; coverage is limited by the "
                    "crop calendar, which is the honest constraint. Absence of a reported "
                    "effect means no detectable signal, not zero effect. ENSO shifts the odds "
                    "of a yield outcome; it does not determine any single country-season."),
        "families": fam_size, "family_labels": FAMILY_LABEL,
        "counts": {"pairs_fitted": n_fit, "pairs_fitted_staple": fam_size["staple"],
                   "pairs_fitted_cash_root": fam_size["cash_root"], "pairs_fitted_batch_2026_12_15": fam_size["batch_2026_12_15"],
                   "pairs_with_signal": n_sig,
                   "pairs_with_el_nino_signal": n_nino, "pairs_with_la_nina_signal": n_nina,
                   "pairs_too_thin": n_thin, "pairs_without_calendar": n_nocal},
    }, "data": results}
    out = os.path.join(DATA, "enso_model.json")
    with open(out, "w", encoding="utf-8") as f:
        json.dump(payload, f, indent=1, sort_keys=True, ensure_ascii=False); f.write("\n")
    from pipeline_dag import stamp_file; stamp_file("enso_model.json")
    print(f"[OK] fitted {n_fit} | signal {n_sig} | El Nino {n_nino} | La Nina {n_nina} | thin {n_thin} | no-calendar {n_nocal}")
    print(f"[OK] wrote {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
