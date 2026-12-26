"""Daily record of the crop levels, and what changed against about a week ago.

data/ref/crop_level_history.json: {"version", "ids": [region id], "days": {date: one letter per id}, "missing": {date: [input]}}.
Levels are compared only under one rules version and between days that missed the same inputs, so a change to the rules, or a feed
that did not load, is never shown as news about a crop.
"""
import json
import os
from datetime import date

KEEP_DAYS, MIN_AGE, MAX_AGE = 35, 6, 13
LETTER = {"alert": "a", "warning": "w", "monitor": "m", "watch": "c", "none": "n", "season_result": "s", "winter_rest": "r", "not_in_season": "o", "no_data": "x"}
WORD = {v: k for k, v in LETTER.items()}
RANK = {"x": -1, "o": -1, "s": -1, "r": 0, "n": 0, "c": 1, "m": 2, "w": 3, "a": 4}      # below 0: a state, not a step
HOLD_DAYS = 21      # an upper-case letter is a level that was held because no reading came in: it is not a reading to hold from again


def last_levels(path, today, version):
    """{region id: (level, day)}: the newest step on file up to 21 days old, for a region whose reading fails to arrive."""
    try:
        old = json.loads(path.read_text())
        if old["version"] != version:
            return {}
        out = {}
        for d in sorted(old["days"]):
            if 0 < (today - date.fromisoformat(d)).days <= HOLD_DAYS:
                for i, a in zip(old["ids"], old["days"][d], strict=True):
                    if a in "so":          # the season closed since: nothing to hold
                        out.pop(i, None)
                    elif a.islower() and a != "x":
                        out[i] = WORD[a], d
        return out
    except (OSError, ValueError, KeyError, TypeError) as e:
        print(f"[WARN] level history {path.name} unreadable ({type(e).__name__}); no level can be held this run")
        return {}


def compare(path, today, regions, version, missing=()):
    """({"since", "raised", "lowered", "lost"}, the file to save or None); since is None until a day is old enough."""
    none = {"since": None, "first": None, "raised": [], "lowered": [], "lost": 0}
    now = {r["id"]: LETTER[r["level"]].upper() if r.get("held_from") else LETTER[r["level"]] for r in regions}
    try:
        old = json.loads(path.read_text()) if path.exists() else {}
        if old and old.get("version") != version:
            print(f"[INFO] level history starts again: rules {old.get('version')} became {version}")
        days = {d: dict(zip(old["ids"], row, strict=True)) for d, row in old["days"].items()} if old.get("version") == version else {}
        ages = {d: (today - date.fromisoformat(d)).days for d in days}
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as e:
        print(f"[WARN] level history {path.name} unreadable ({type(e).__name__}: {e}); left as it is, no changes this run")
        return none, None
    gone = {**(old.get("missing") or {}), today.isoformat(): sorted(missing)}
    past = [d for d, a in ages.items() if MIN_AGE <= a <= MAX_AGE and gone.get(d, []) == gone[today.isoformat()]]
    out = {**none, "first": min([*days, today.isoformat()])}
    if past:
        out["since"] = d = max(past)
        for i, b in now.items():
            a, b = (days[d].get(i) or "").lower(), b.lower()
            if not a or a == b:
                continue
            if RANK[a] < 0 or RANK[b] < 0:      # a season that closes or opens is not a level that moved
                out["lost"] += b == "x" and RANK[a] > 0   # a flag that went because the reading did is not good news
            else:
                out["raised" if RANK[b] > RANK[a] else "lowered"].append({"id": i, "from": WORD[a], "to": WORD[b]})
    days = {d: v for d, v in days.items() if 0 < ages[d] <= KEEP_DAYS} | {today.isoformat(): now}
    ids = sorted(now)
    return out, json.dumps({"version": version, "ids": ids, "days": {d: "".join(days[d].get(i, "x") for i in ids) for d in sorted(days)},
                            "missing": {d: gone[d] for d in sorted(days) if gone.get(d)}}, separators=(",", ":")) + "\n"


def save(path, text):
    """Atomic, and only after the levels themselves were written."""
    if text:
        tmp = path.with_suffix(".tmp")
        tmp.write_text(text)
        os.replace(tmp, path)
