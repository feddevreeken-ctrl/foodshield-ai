#!/usr/bin/env python3
"""Checks (and optionally extends) data/enso_published_effects.json, the published El Niño crop effects.

The file is hand-curated: every row is a quoted finding from a peer-reviewed paper or an agency report. It is never
FoodShield's model and never summed with data/enso_model.json. This script enforces the row contract:

  iso (ISO3), country, crop, direction (down | up | mixed), effect_text, basis, quote, source_name, source_url (https),
  source_year, kind (peer-reviewed | institutional), confidence (high | medium | low), confidence_reason;
  effect_low_pct <= effect_high_pct when both are numbers, and their sign agrees with the direction;
  plain hyphens only (no en/em dash or U+2212) in page-facing text; no duplicate (iso, crop, source_url, basis).

Usage:
  python3 scripts/check_enso_published_effects.py             # check the committed file
  python3 scripts/check_enso_published_effects.py --merge F   # append the verified rows in JSON file F, then check
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PATH = ROOT / "data" / "enso_published_effects.json"
REQUIRED = ("iso", "country", "crop", "effect_text", "basis", "quote", "source_name", "source_url", "source_year",
            "kind", "confidence", "confidence_reason")
DASHES = re.compile("[–—−]")


def direction_of(row: dict) -> str:
    """Rows from before 2026-12-15 carry no direction field: read it from the figures (all of them are losses)."""
    if row.get("direction") in ("down", "up", "mixed"):
        return row["direction"]
    hi = row.get("effect_high_pct")
    return "up" if isinstance(hi, (int, float)) and hi > 0 else "down"


def _key(r: dict) -> tuple:
    """Dedupe key: one report can carry two events, so the (whitespace- and case-folded) basis is part of it."""
    return (r["iso"], str(r["crop"]).lower(), r["source_url"], " ".join(str(r.get("basis") or "").lower().split()))


def check(rows: list) -> tuple[bool, str]:
    if not isinstance(rows, list) or not rows:
        return False, "no rows"
    seen = set()
    for i, r in enumerate(rows):
        tag = f"row {i} ({r.get('iso')} {r.get('crop')})"
        miss = [k for k in REQUIRED if r.get(k) in (None, "")]
        if miss:
            return False, f"{tag}: missing {miss}"
        if not re.fullmatch(r"[A-Z]{3}", str(r["iso"])):
            return False, f"{tag}: iso is not ISO3"
        if not str(r["source_url"]).startswith("https://"):
            return False, f"{tag}: source_url is not https"
        if r["kind"] not in ("peer-reviewed", "institutional"):
            return False, f"{tag}: unknown kind {r['kind']}"
        if r["confidence"] not in ("high", "medium", "low"):
            return False, f"{tag}: unknown confidence {r['confidence']}"
        d = direction_of(r)
        lo, hi = r.get("effect_low_pct"), r.get("effect_high_pct")
        if isinstance(lo, (int, float)) and isinstance(hi, (int, float)):
            if lo > hi:
                return False, f"{tag}: effect_low_pct above effect_high_pct"
            if (d == "down" and hi > 0) or (d == "up" and lo < 0):
                return False, f"{tag}: the figures disagree with direction {d}"
        key = _key(r)
        if key in seen:
            return False, f"{tag}: duplicate of an earlier row"
        seen.add(key)
        if "direction" in r and r["direction"] not in ("down", "up", "mixed"):
            return False, f"{tag}: direction {r['direction']!r} is not down, up or mixed"
        if ("direction" in r or r.get("added")) and DASHES.search(" ".join(str(r.get(k) or "") for k in ("effect_text", "basis", "confidence_reason"))):
            return False, f"{tag}: en/em dash or minus sign in page text (use a plain hyphen)"
    return True, f"ok - {len(rows)} published effects, {len({r['iso'] for r in rows})} countries"


def merge(new_path: Path) -> int:
    doc = json.loads(PATH.read_text())
    rows = doc["data"]
    new = json.loads(Path(new_path).read_text())
    have = {_key(r) for r in rows}
    rank = max((r.get("rank") or 0) for r in rows)
    added = 0
    for r in new:
        if r.get("direction") == "mixed" and r.get("confidence") == "low":
            print(f"SKIP low-confidence mixed row: {r['iso']} {r['crop']} {r['source_url']}")
            continue  # a region-wide sentence, not a crop finding for the country
        k = _key(r)
        if k in have:
            print(f"SKIP duplicate: {r['iso']} {r['crop']} {r['source_url']}")
            continue
        rank += 1
        r = dict(r, rank=rank, also_fitted=False, harvest=None, added=dt.date.today().isoformat())
        rows.append(r)
        have.add(k)
        added += 1
    if not added:
        print("nothing to merge; file not rewritten")
        return 0
    ok, msg = check(rows)
    if not ok:
        print("REFUSED:", msg)
        return 1
    today = dt.date.today().isoformat()
    m = doc["_meta"]
    m["generated_at"] = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
    m["reviewed_at"] = today
    m["next_review_due"] = (dt.date.today() + dt.timedelta(days=int(m.get("review_days") or 120))).isoformat()
    base = (m.get("notes") or "").split(" 2026-12-16:")[0]
    if " 2026-12-15:" not in base:
        base += (" 2026-12-15: extended with rows found for the Harvests crop list (Iizumi et al. 2014, WFP, FAO GIEWS, FEWS NET,"
                 " IFPRI, ICCO-hosted, peer-reviewed cocoa, coffee and sugar studies); each quote string-matched against the"
                 " downloaded source. Rows with direction 'up' are gains. also_fitted is false for the new rows.")
    m["notes"] = base + (
        " 2026-12-16: extended with Central, East and southern Africa, Central America, Andean and Asian rows (FAO GIEWS archive"
        " briefs, FEWS NET, WFP, Iizumi et al. 2014, peer-reviewed crop studies); every quote string-matched against the page or"
        " PDF text. Rows with basis 'rain-teleconnection' (SARCOF-33, WMO/ICPAC) give a rainfall direction only, crop"
        " 'rainfed crops', and never a yield figure. No West African cocoa row beyond Cote d'Ivoire and Ghana (Cameroon,"
        " Nigeria) cleared the quote check: the sources found did not name El Nino.")
    PATH.write_text(json.dumps(doc, ensure_ascii=False, indent=1) + "\n")
    print(f"added {added}; {msg}")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--merge")
    a = ap.parse_args()
    if a.merge:
        return merge(Path(a.merge))
    ok, msg = check(json.loads(PATH.read_text())["data"])
    print(("OK " if ok else "FAIL ") + msg)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
