#!/usr/bin/env python3
"""Hand-run (no network): merge verified, quoted crop calendars into data/crop_calendars.json.

Usage: add_sourced_crop_calendars.py CANDIDATES.json [--note-key notes_2026_12_20] [--note "text"]

CANDIDATES.json is a list of {iso, crop, plant, harvest, source_url, source_label, quote, note}. Each quote was
string-matched against the fetched source page by hand before the file was passed here; this script only checks the
shape and refuses to overwrite. Months come from the source text only; a candidate with a start or an end alone is
never passed in (it is listed as "partial source" in the run report instead).

Rules, the same for every row: iso is 3 letters; crop is a key of data/ref/crop_region_targets.json; plant and
harvest are non-empty lists of months 1-12; the two lists share no month (continuous cropping has no season window
to read); source_url is http(s); quote and note are non-empty. An existing (iso, crop) entry is never replaced.
Output: new entries (added: date, source, source_label, note, quote) and one _meta note. Exit 1 when any row is
rejected, after the good rows are written, so the rejects are never silent.
"""
from __future__ import annotations

import argparse
import json
import os
import re
from datetime import date, datetime, timezone

from _common import DATA_DIR


def _months_ok(v):
    """Non-empty months 1-12, each the month after the one before it (a wrap such as [11, 12, 1] is fine)."""
    return (isinstance(v, list) and bool(v) and all(isinstance(m, int) and not isinstance(m, bool) and 1 <= m <= 12 for m in v)
            and all(b == a % 12 + 1 for a, b in zip(v, v[1:])))


def reject_reason(c, crops, have):
    """Why a candidate row cannot be written, or None."""
    if not isinstance(c, dict):
        return "row is not an object"
    iso, crop = c.get("iso"), c.get("crop")
    if not (isinstance(iso, str) and re.fullmatch(r"[A-Z]{3}", iso)):
        return "iso is not 3 capital letters A-Z"
    if crop not in crops:
        return f"crop {crop!r} is not a target crop"
    if crop in have.get(iso, {}):
        return "calendar already exists; never overwritten"
    for k in ("plant", "harvest"):
        if not _months_ok(c.get(k)):
            return f"{k} is not a non-empty run of consecutive months 1-12"
    if set(c["plant"]) & set(c["harvest"]):
        return "plant and harvest windows share a month (no season window to read)"
    if not str(c.get("source_url", "")).startswith(("http://", "https://")):
        return "source_url is not http(s)"
    for k in ("source_label", "quote", "note"):
        if not str(c.get(k) or "").strip():
            return f"{k} is empty"
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("candidates")
    ap.add_argument("--note-key", default="notes_2026_12_20")
    ap.add_argument("--note", default="")
    a = ap.parse_args()
    path = DATA_DIR / "crop_calendars.json"
    doc = json.loads(path.read_text(encoding="utf-8"))
    cals = doc["data"]
    crops = set(json.loads((DATA_DIR / "ref" / "crop_region_targets.json").read_text())["crops"])
    with open(a.candidates, encoding="utf-8") as fh:
        cands = json.load(fh)
    if not isinstance(cands, list):
        raise SystemExit("[FAIL] candidates file must hold a JSON list")
    added, rejected = [], []
    for c in cands:
        why = reject_reason(c, crops, cals)
        if why:
            rejected.append(f"{c.get('iso')}/{c.get('crop')}: {why}")
            continue
        cals.setdefault(c["iso"], {})[c["crop"]] = {
            "plant": list(c["plant"]), "harvest": list(c["harvest"]), "added": date.today().isoformat(),
            "source": c["source_url"], "source_label": c["source_label"], "note": c["note"], "quote": c["quote"]}
        added.append(f"{c['iso']}/{c['crop']}")
    if added:
        doc.setdefault("_meta", {})["generated_at"] = datetime.now(timezone.utc).isoformat()   # downstream builds compare it
    if a.note and not added:
        print("[WARN] --note not written: no calendar was added")
    if added and a.note:
        doc.setdefault("_meta", {})[a.note_key] = a.note
    if added:   # no rewrite (and no mtime bump for downstream builds) when every row was rejected
        tmp = path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(doc, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
        os.replace(tmp, path)
    print(f"[OK] {len(added)} calendars added: {added}")
    if rejected:
        print(f"[WARN] {len(rejected)} candidates rejected: {rejected}")
        raise SystemExit(1)


if __name__ == "__main__":
    main()
