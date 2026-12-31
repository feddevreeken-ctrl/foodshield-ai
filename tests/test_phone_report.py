#!/usr/bin/env python3
"""Phone gate for the report that opens from an alert or warning (js/fs-region-view.js, js/fs-sat-report.js).

Owner, 2026-12-31: "on phone when clicking on an alert warning etc the design looks off and hard to see. remember throughout
the entry points". From each page a landing question leads to, a tap on a flagged region must open a report that stands on
the screen, names its level at a readable size, opens to full height, and leads back to the same page at the same place.
    python3 tests/test_phone_report.py
"""
from __future__ import annotations

import http.server
import re
import sys
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
FAILURES: list[str] = []
COUNT = 0
ENTRIES = [("early warning", "?tab=warning", "#tab-warning .ew-dl [data-satgo]"),
           ("crop page", "commodities/maize", "#tab-commodities [data-satgo]"),
           ("country page", "?tab=country&country=MOZ", "#tab-country [data-satgo]")]
STATE = """() => { const e = document.getElementById('sat-report'), r = e.getBoundingClientRect(), n = document.getElementById('primary-nav').getBoundingClientRect(),
  l = e.querySelector('.frv-top'), a = e.querySelector('.frv-ans'), q = a.getBoundingClientRect(), x = e.querySelector('.fsr-x').getBoundingClientRect(),
  top = document.elementFromPoint(r.left + r.width / 2, q.top + 4);
  return { top: r.top, bottom: r.bottom, nav: n.top, h: r.height, vh: innerHeight, level: parseFloat(getComputedStyle(l.querySelector('.fsc-lv')).fontSize), word: l.innerText,
    answerIn: q.top > r.top && q.bottom <= n.top, onTop: e.contains(top), x: Math.min(x.width, x.height), wide: document.documentElement.scrollWidth <= innerWidth }; }"""
SCROLL = "() => { const t = document.querySelector('.tab-page.active'); return [t.id, Math.max(t.scrollTop, ...[...t.querySelectorAll('.content-page')].map(e => e.scrollTop), document.getElementById('main').scrollTop)]; }"


def check(name: str, ok: bool, detail: str = "") -> None:
    global COUNT
    COUNT += 1
    print(("  ok   " if ok else "  FAIL ") + name + ("" if ok else f" — {detail}"))
    if not ok:
        FAILURES.append(name)


class Handler(http.server.SimpleHTTPRequestHandler):
    """The two rewrites of vercel.json: a clean path is the page, and data/js/img under it come from the root."""
    def __init__(self, *a, **k):
        super().__init__(*a, directory=str(ROOT), **k)

    def log_message(self, *a):
        pass

    def do_GET(self):
        path = self.path.split("?")[0]
        nested = re.search(r"/(?:data|js|img|assets)/.*", path)
        if nested:
            self.path = nested.group(0)
        elif "." not in path.rsplit("/", 1)[-1]:
            self.path = "/index.html"
        super().do_GET()


def main() -> int:
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{srv.server_port}/"
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome")
        for (w, h) in ((390, 664), (375, 553)):
            for name, url, sel in ENTRIES:
                tag = f"{w}px {name}"
                ctx = browser.new_context(viewport={"width": w, "height": h}, is_mobile=True, has_touch=True)
                page = ctx.new_page()
                errors: list[str] = []
                page.on("pageerror", lambda e: errors.append(str(e)))
                page.add_init_script("try{localStorage.setItem('foodshield_skip_intro','1');localStorage.setItem('foodshield_hint_shown','1')}catch(e){}")
                try:
                    page.goto(base + url, wait_until="load")
                    if name == "early warning":
                        page.locator("#tab-warning [data-ewo]").first.click(timeout=20000)
                    page.wait_for_selector(sel, state="attached", timeout=20000)
                    page.wait_for_timeout(1500)
                    link = page.locator(sel).first
                    link.scroll_into_view_if_needed()
                    before = page.evaluate(SCROLL)
                    link.dispatch_event("click")
                    page.wait_for_selector("#sat-report .frv-ans", timeout=20000)
                    page.wait_for_timeout(1200)
                    s = page.evaluate(STATE)
                    check(f"{tag}: the report stands on the screen, just above the bottom bar, with its answer in view", abs(s["bottom"] - s["nav"]) <= 1.5
                          and 0.45 * s["vh"] <= s["h"] <= 0.62 * s["vh"] and s["answerIn"] and s["onTop"] and s["wide"], str(s))
                    check(f"{tag}: the level is named at 16 px or more and Close is a 44 px target", s["level"] >= 16 and s["x"] >= 44, str(s))
                    page.locator(".frv-grab").click()
                    page.wait_for_timeout(500)
                    f = page.evaluate(STATE)
                    check(f"{tag}: full height runs from the tabs to the bottom bar", 90 <= f["top"] <= 110 and abs(f["bottom"] - f["nav"]) <= 1.5, str(f))
                    page.locator(".fsr-back").click()
                    page.wait_for_timeout(1500)
                    after = page.evaluate(SCROLL)
                    check(f"{tag}: Back leads to the same page at the same place", after[0] == before[0] and abs(after[1] - before[1]) <= 40, f"{before} {after}")
                    check(f"{tag}: no page errors", not errors, "; ".join(errors)[:300])
                except Exception as e:  # noqa: BLE001 - one broken entry must not hide the others
                    check(f"{tag}: opens a report", False, str(e)[:300])
                ctx.close()
        browser.close()
    srv.shutdown()
    print(f"\n{COUNT - len(FAILURES)}/{COUNT} passed")
    return 1 if FAILURES else 0


if __name__ == "__main__":
    sys.exit(main())
