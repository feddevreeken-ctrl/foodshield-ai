#!/usr/bin/env python3
"""Measured numbers inside the two hand-kept chokepoint files (no network; runs after IMF PortWatch).

data/chokepoints.json  -- geography, food role, re-routing options and the `recent` precedent are editorial and stay
    curated (Chatham House, IMF). How many ships went through is a measurement: each chokepoint gets a `live` block
    copied from data/portwatch.json (IMF PortWatch AIS transits, 28-day window against the same days of 2019-2023,
    the collector's status rule). The Black Sea ports have no PortWatch chokepoint, and `live` says so.
data/chokepoint_flows.json -- which importers sit behind a route is a geographic inference and stays as it is. For
    the two Black Sea routes the share of an importer's wheat that comes from Black Sea loaders is a measurement:
    it is recomputed from data/tm_staples.json (FAOSTAT Detailed Trade Matrix, the importer's top eight suppliers).
    Where the importer filed no import declaration AND Russia (which files no export declarations) is among its
    likely suppliers, FAOSTAT cannot see the Russian tonnes, so the curated share is kept and the row says why.

Schemas are unchanged; fields are only added (`live`, `share_source`, `share_year`, `curated_share_pct`).
_meta.generated_at keeps the date the curated text was last reviewed, so the hand-kept review window still bites;
_meta.live_refreshed_at is this builder's stamp.
"""
from __future__ import annotations

from datetime import datetime, timezone

from _common import DATA_DIR, keep_last_good, load_input
import _inplace

PW_MAX_AGE_DAYS = 14     # PortWatch releases weekly; two missed releases and the transit counts are no longer live
TM_MAX_AGE_DAYS = 400    # FAOSTAT trade matrix is annual (build_trade_matrix.py, checked twice a month)
MIN_LIVE_SHARE = 0.75    # floor: at least this share of PortWatch-backed chokepoints must get a row in a run

PW_KEY = {"turkish_straits": "bosporus"}           # PortWatch's id where it differs from ours
NO_PORTWATCH = {"black_sea_ports": "IMF PortWatch counts strait and canal transits; it has no chokepoint for the Black Sea ports, so no transit count is shown."}
LIVE_FIELDS = ("status", "transits_per_day", "baseline_transits_per_day", "yoy", "usual_transits_per_day", "ladder", "vs_usual", "usual_years", "window", "baseline_window",
               "latest_date", "data_lag_days", "low_volume", "portwatch_id", "source", "source_url")
BLACK_SEA_ORIGINS = {"RUS", "UKR", "ROU", "BGR", "MDA", "GEO"}   # wheat loaded at Black Sea ports
BLACK_SEA_ROUTES = ("turkish_straits", "black_sea_ports")


def _env(name):
    p = DATA_DIR / name
    if not p.exists():
        return None, {}
    obj, _ = _inplace.load(p)
    return (obj.get("data", obj), obj.get("_meta") or {}) if isinstance(obj, dict) else (obj, {})


def _problem(name, max_age):
    data, meta, problem = load_input(name, max_age)
    if problem is None and not data:
        problem = "empty"
    if problem == "kept_last_good":
        problem = f"kept_last_good ({((meta.get('kept_last_good') or {}).get('reason') or '')[:120]})"
    elif problem == "stale":
        problem = f"stale (generated {str(meta.get('generated_at'))[:10]}, older than {max_age} days)"
    return problem


def refresh_chokepoints(now: str) -> dict:
    """Copy PortWatch rows into each chokepoint's `live` block. Raises (file untouched) when portwatch.json is missing,
    kept from an earlier run or older than PW_MAX_AGE_DAYS, or when fewer than MIN_LIVE_SHARE of the PortWatch-backed
    chokepoints have a row: the previous `live` blocks and live_refreshed_at then stand, and the caller marks the file."""
    problem = _problem("portwatch.json", PW_MAX_AGE_DAYS)
    if problem:
        raise RuntimeError(f"data/portwatch.json {problem}; chokepoint live blocks left as they are")
    pw, pw_meta = _env("portwatch.json")
    path = DATA_DIR / "chokepoints.json"
    doc, style = _inplace.load(path)
    n_live = missing = 0
    expected = sum(1 for cp in doc["data"] if cp.get("id") not in NO_PORTWATCH)
    for cp in doc["data"]:
        cid = cp.get("id")
        if cid in NO_PORTWATCH:
            cp["live"] = {"status": None, "note": NO_PORTWATCH[cid], "source": "IMF PortWatch", "source_url": "https://portwatch.imf.org/"}
            continue
        row = pw.get(PW_KEY.get(cid, cid))
        if not isinstance(row, dict):
            missing += 1
            prev = cp.get("live") or {}
            if prev.get("collected_at"):   # a measured block from an earlier run: keep it, say it was not renewed
                prev["not_in_latest_run"] = now
            else:
                cp["live"] = {"status": None, "note": "No PortWatch row in this run.", "source": "IMF PortWatch", "source_url": "https://portwatch.imf.org/"}
            continue
        cp["live"] = {k: row.get(k) for k in LIVE_FIELDS if k in row}
        cp["live"]["collected_at"] = str(pw_meta.get("generated_at") or "")[:19]
        n_live += 1
    if expected and n_live < MIN_LIVE_SHARE * expected:
        raise RuntimeError(f"only {n_live} of {expected} PortWatch chokepoints have a row in portwatch.json; "
                           "chokepoint live blocks left as they are")
    m = doc["_meta"]
    m.pop("kept_last_good", None)
    m["live_refreshed_at"] = now
    m["live_source"] = "IMF PortWatch Daily_Chokepoints_Data via data/portwatch.json (scripts/build_chokepoints_live.py, every cron run)"
    m["live_fields"] = ("Each entry's `live` block is measured (AIS transits per day, change on the usual of 2019-2023 and on a year ago, status by the "
                        "collector's written rule). Everything else (food_role, recent, transits, sources) is curated "
                        "reference text, reviewed as of _meta.generated_at.")
    _inplace.save(path, doc, style)
    return {"chokepoints": len(doc["data"]), "with_live_transits": n_live, "not_in_run": missing,
            "portwatch_latest": max((r.get("latest_date") or "" for r in pw.values() if isinstance(r, dict)), default=None)}


def refresh_flows(now: str) -> dict:
    problem = _problem("tm_staples.json", TM_MAX_AGE_DAYS)
    tm, tm_meta = _env("tm_staples.json")
    imp = (tm or {}).get("imp") if isinstance(tm, dict) else None
    if problem or not imp:
        raise RuntimeError(f"data/tm_staples.json {problem or 'has no imp block'}; chokepoint_flows.json left as it is")
    path = DATA_DIR / "chokepoint_flows.json"
    doc, style = _inplace.load(path)
    changed = kept = 0
    for route in BLACK_SEA_ROUTES:
        for e in (doc["chokepoints"].get(route) or {}).get("exposed") or []:
            if e.get("commodity") != "wheat" or e.get("basis") != "geographic_inference":
                continue
            e.setdefault("curated_share_pct", e.get("share_of_imports_pct"))
            row = (imp.get(e["iso"]) or {}).get("wheat")
            if not row or not row.get("t"):
                e["share_of_imports_pct"] = e["curated_share_pct"]
                e["share_source"] = "curated (no FAOSTAT trade-matrix row for this importer)"
                e.pop("share_year", None)
                kept += 1
                continue
            silent = set(row.get("x") or []) & BLACK_SEA_ORIGINS
            if silent:
                e["share_of_imports_pct"] = e["curated_share_pct"]
                e["share_source"] = (f"curated: {e['iso']} filed no import declaration and {', '.join(sorted(silent))} files no export "
                                     "declarations, so FAOSTAT cannot see those tonnes")
                e.pop("share_year", None)
                kept += 1
                continue
            bs = sum(p[1] for p in row["p"] if p[0] in BLACK_SEA_ORIGINS)
            e["share_of_imports_pct"] = round(100 * bs / row["t"], 1)
            e["share_source"] = ("FAOSTAT Detailed Trade Matrix: wheat from Black Sea loaders (" + ", ".join(sorted(BLACK_SEA_ORIGINS))
                                 + ") over all wheat imports, top eight suppliers" + (", partly exporter-reported" if any(p[2] for p in row["p"]) else ""))
            e["share_year"] = row.get("y")
            changed += 1
    # Chatham House (2017) put a third of China's soybeans through Panama. Only its US purchases can take that canal, so they are the ceiling.
    row = (imp.get("CHN") or {}).get("soybeans")
    for e in (doc["chokepoints"].get("panama") or {}).get("exposed") or []:
        if row and row.get("t") and e.get("iso") == "CHN" and e.get("commodity") == "soybeans":
            e.setdefault("curated_share_pct", e.get("share_of_imports_pct"))
            us, was = 100 * sum(p[1] for p in row["p"] if p[0] == "USA") / row["t"], e["curated_share_pct"]
            if was is not None and us >= was:      # the older figure fits again: no ceiling
                e["share_of_imports_pct"] = was
                for k in ("share_year", "share_is_ceiling", "share_source"):
                    e.pop(k, None)
            else:
                e.update(share_of_imports_pct=round(us, 1), share_year=row.get("y"), share_is_ceiling=True,
                         share_source="FAOSTAT Detailed Trade Matrix: all soybeans bought from the United States, the most that can pass Panama")
    m = doc["_meta"]
    m.pop("kept_last_good", None)
    m["live_refreshed_at"] = now
    m["share_note"] = ("2026-12-14: Black Sea route shares are recomputed every cron run from data/tm_staples.json (FAOSTAT "
                       "Detailed Trade Matrix, generated " + str(tm_meta.get("generated_at") or "?")[:10] + "); curated_share_pct "
                       "keeps the earlier hand-derived value. Rows where FAOSTAT cannot see Russian tonnes keep the curated share "
                       "and say so in share_source. Which importers sit behind each route remains a geographic inference.")
    _inplace.save(path, doc, style)
    return {"black_sea_shares_from_faostat": changed, "kept_curated": kept}


def main():
    """Each half runs on its own; a half whose input is unusable leaves its file as it was and is marked
    _meta.kept_last_good (keep_last_good raises, so safe_run counts the step as failed). Returns None on success:
    safe_run reads a truthy int return (True included) as a failure."""
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    failed = {}
    for name, fn in (("chokepoints.json", refresh_chokepoints), ("chokepoint_flows.json", refresh_flows)):
        try:
            print(f"[OK] {name} {fn(now)}")
        except RuntimeError as e:
            failed[name] = str(e)
    for name, why in failed.items():
        if name != "chokepoints.json":
            try:
                keep_last_good(name, why)
            except RuntimeError as e:
                print(f"[KEEP] {e}")
    if "chokepoints.json" in failed:
        keep_last_good("chokepoints.json", failed["chokepoints.json"])
    if failed:
        raise RuntimeError(f"{failed}; keeping the last good chokepoint_flows.json")


if __name__ == "__main__":
    main()
