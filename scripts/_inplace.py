"""Read a hand-kept JSON file and write it back in its own formatting.

The in-place builders (build_chokepoints_live, build_commodity_flows_live, build_enso_reference_numbers) refresh the
measured numbers inside files that also carry curated prose. Writing them back with the file's own indent, separators
and escaping keeps each cron diff to the numbers that changed, so a reviewer can still see the curated text untouched.
"""
from __future__ import annotations

import json
from pathlib import Path


def _style(text: str) -> dict:
    """Guess json.dumps arguments that reproduce `text` (indent, separators, ascii escaping, trailing newline)."""
    obj = json.loads(text)
    body = text.rstrip("\n")
    for indent in (None, 1, 2, 4):
        for ascii_ in (False, True):
            for seps in ((", ", ": "), (",", ":"), (",", ": ")):
                kw = {"indent": indent, "ensure_ascii": ascii_, "separators": seps if indent is None else (",", ": ")}
                if json.dumps(obj, **kw) == body:
                    return {**kw, "_nl": text.endswith("\n")}
    return {"indent": 2, "ensure_ascii": False, "separators": (",", ": "), "_nl": True}


def load(path: Path):
    """-> (object, style) where style reproduces the file's formatting on save()."""
    text = path.read_text()
    return json.loads(text), _style(text)


def save(path: Path, obj, style: dict) -> bool:
    """Write obj with the original style. Returns True when the bytes changed."""
    kw = {k: v for k, v in style.items() if not k.startswith("_")}
    out = json.dumps(obj, **kw) + ("\n" if style.get("_nl") else "")
    if path.exists() and path.read_text() == out:
        return False
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(out)
    tmp.replace(path)
    return True
