"""Levels are compared under one rules version only, and a lost reading is not a recovery."""
import sys
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import _level_history as H


def update(p, *a, **k):
    out, text = H.compare(p, *a, **k)
    H.save(p, text)
    return out


def test_a_missing_feed_is_not_news(tmp_path):
    p = tmp_path / "h.json"
    update(p, date(2026, 12, 1), rows(a="alert"), "1")
    assert update(p, date(2026, 12, 8), rows(a="none"), "1", ["sat_rain.json"])["since"] is None     # the rain feed went, not the drought
    assert update(p, date(2026, 12, 15), rows(a="none"), "1", ["sat_rain.json"])["since"] == "2026-12-08"
    assert not (tmp_path / "h.tmp").exists()


def rows(**lv):
    return [{"id": k, "level": v} for k, v in lv.items()]


def test_changes(tmp_path):
    p = tmp_path / "h.json"
    assert update(p, date(2026, 12, 1), rows(a="watch", b="alert", c="warning", d="none"), "1")["since"] is None
    r = update(p, date(2026, 12, 8), rows(a="warning", b="watch", c="no_data", d="none", e="alert"), "1")
    assert r["since"] == "2026-12-01"
    assert r["raised"] == [{"id": "a", "from": "watch", "to": "warning"}]     # e was not monitored then: not news
    assert r["lowered"] == [{"id": "b", "from": "alert", "to": "watch"}] and r["lost"] == 1
    assert update(p, date(2026, 12, 15), rows(a="alert"), "2")["since"] is None      # new rules: nothing to compare


def test_unreadable_file_is_kept(tmp_path):
    p = tmp_path / "h.json"
    p.write_text("{broken")
    assert update(p, date(2026, 12, 1), rows(a="watch"), "1")["since"] is None
    assert p.read_text() == "{broken"


if __name__ == "__main__":
    import tempfile
    for f in (test_changes, test_unreadable_file_is_kept, test_a_missing_feed_is_not_news):
        with tempfile.TemporaryDirectory() as t:
            f(Path(t))
    print("level history OK")
