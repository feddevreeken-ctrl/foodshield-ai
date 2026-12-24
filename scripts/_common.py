"""
FoodShield AI — Common utilities for data refresh scripts.

All refresh scripts share these helpers for HTTP fetching, retries, and JSON output.
Designed to run in GitHub Actions (Ubuntu, Python 3.11+).
"""
import json
import os
import re
import signal
import sys
import threading
import time
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from urllib.parse import urlsplit

import requests

import _schedule

# Repo root: scripts/_common.py -> ../
ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
DATA_DIR.mkdir(parents=True, exist_ok=True)

UA = "FoodShield-AI/21 (+https://www.foodshield.nl)"
DEFAULT_TIMEOUT = 30
CONNECT_TIMEOUT = 12     # a server that is up accepts a connection within this; reading keeps the caller's own timeout
_HOSTS_DOWN: set = set()  # hosts that used up their attempts in this run; see http_get

# v40 — per-feed wall-clock cap for safe_run(). http_get has a per-REQUEST
# timeout, but a feed doing many sequential requests or a retry loop (the
# documented FEWS read-timeout failure mode) can still run for many minutes
# in-process with nothing to stop it — long enough to blow the 50-min job
# cap in refresh-data.yml before the commit step runs, so the live site goes
# stale. This cap bounds ANY single feed's wall-clock time. 15 min is generous
# headroom for the heaviest legit feeds (FAOSTAT TCL ~250MB, WB WFSO ~60 pages)
# while still letting ~40 feeds finish well under the 50-min job budget even if
# one hangs and burns its full cap. Lowering Actions-minutes burn is a bonus.
# v79 — 900s -> 300s. The reasoning above assumed ONE feed hangs and burns its
# cap. The real 2026-08 failure had several hanging at once, and 9 x 15min
# overruns the 120-min job ceiling on its own. The workflow was then killed
# before validate / QA / commit, so nothing shipped and every dataset aged
# together with no error naming a cause — the refresh silently stopped
# committing on 2026-08-03 and surfaced only as failure emails.
#
# Five minutes is still generous: the heaviest legitimate feeds finish inside
# it, and the one that genuinely needs longer already carries an explicit
# override (run_all.STEP_TIMEOUTS = {"Comtrade": 2700}). A feed still silent
# after five minutes is not about to answer — it is a hung socket or a
# throttling upstream, and waiting three times longer buys nothing but a dead
# job. run_all.RUN_BUDGET_SECONDS bounds the SUM as the second guard.
DEFAULT_STEP_TIMEOUT = int(os.environ.get("FOODSHIELD_STEP_TIMEOUT", "300"))


def step_budget_s(own_s, started, margin=30):
    """Seconds, counted from `started` (time.time()), a collector may spend: its own budget, cut to the step's real
    alarm minus `margin`. safe_run publishes the alarm as FOODSHIELD_STEP_DEADLINE (epoch seconds), and run_all clamps
    the alarm to the remaining global budget, so an absolute number in a collector can outlive it (2026-12-21)."""
    try:
        deadline = float(os.environ.get("FOODSHIELD_STEP_DEADLINE", ""))
    except ValueError:
        return own_s
    return max(0.0, min(own_s, deadline - started - margin))


def retry_after_s(value):
    """Seconds asked for by a Retry-After header (a number or an HTTP date), or None when absent or unreadable."""
    if not value:
        return None
    try:
        return max(0.0, float(value))
    except ValueError:
        pass
    try:
        when = parsedate_to_datetime(value)
        return max(0.0, (when - datetime.now(timezone.utc)).total_seconds())
    except (TypeError, ValueError):
        return None


def _net_cause(e):
    """The reason under requests' wrapper text ("Max retries exceeded with url: <long path> (Caused by ...)"), so a
    stored reason cut at 300 characters still says what went wrong (24 Dec 2026: eight feeds, no cause readable)."""
    root = getattr(e.args[0], "reason", None) if e.args else None
    if root is not None and len(root.args) > 1:   # urllib3 passes (connection object, message)
        root = root.args[-1]
    return f"{type(e).__name__}: " + re.sub(r"^.*?<[^>]*>: |^HTTPS?Connection[^:]*: ", "", str(root or e))


def http_get(url, *, params=None, headers=None, timeout=DEFAULT_TIMEOUT, retries=3, backoff=2, patient=False, max_wait_429=0, deadline=None):
    """GET with retries and a polite User-Agent. Returns requests.Response or raises.

    Args:
        retries:  number of attempts before raising.
        backoff:  exponential base — sleep = backoff ** attempt seconds.
        patient:  if True, override retries/backoff with a much more patient
                  schedule (5 attempts, sleeps of 15s / 30s / 60s / 120s) for
                  big bulk downloads from flaky mirrors. Workflow run #17
                  (May 21 2026) saw 7 simultaneous bulk-download failures
                  from CCKP, ND-GAIN, INFORM, Aqueduct, WGI, WDI, FAOSTAT TCL
                  in the same 30-min window — short retries don't ride out
                  partial-outage windows that long. Patient mode covers
                  ~4 minutes of upstream flapping.
        max_wait_429: opt-in. When above 0, an HTTP 429 waits for the server's Retry-After (15 s per attempt when
                  it sends none), never longer than this many seconds. A longer Retry-After raises at once.
        deadline: time.monotonic() value that no attempt or wait may pass.

    A host that used up two or more attempts without any answer is marked down for the rest of the run: later calls to
    it get one attempt, and the first answer (an HTTP error counts) clears the mark. Several feeds share a host, and on
    23 and 24 Dec 2026 repeated waits on dead hosts helped spend the whole 90-minute run.
    """
    host = urlsplit(url).netloc
    if patient:
        retries = max(retries, 5)
        sleeps = [15, 30, 60, 120]  # used for attempts 1..4 (attempt 0 has no sleep before)
    else:
        sleeps = None  # falls back to backoff**attempt
    if host in _HOSTS_DOWN:
        retries = 1
    answered = False
    hdrs = {"User-Agent": UA, "Accept": "application/json"}
    if headers:
        hdrs.update(headers)
    last_exc = None
    left = (lambda: deadline - time.monotonic()) if deadline is not None else (lambda: float("inf"))
    for attempt in range(retries):
        try:
            wait = min(timeout, max(1, left())) if deadline is not None else timeout
            r = requests.get(url, params=params, headers=hdrs, timeout=(min(CONNECT_TIMEOUT, wait), wait))
            answered = True
            _HOSTS_DOWN.discard(host)
            r.raise_for_status()
            return r
        except Exception as e:
            last_exc = e
            if attempt < retries - 1:
                if sleeps is not None:
                    delay = sleeps[min(attempt, len(sleeps) - 1)]
                else:
                    delay = backoff ** attempt
                resp = getattr(e, "response", None)
                if max_wait_429 > 0 and getattr(resp, "status_code", None) == 429:
                    ask = retry_after_s(resp.headers.get("Retry-After"))
                    if ask is not None and ask > max_wait_429:
                        break
                    delay = min(max_wait_429, 15 * (attempt + 1) if ask is None else max(ask, 1))
                if delay + 1 > left():
                    break
                time.sleep(delay)
    silent = isinstance(last_exc, (requests.ConnectionError, requests.Timeout))
    code = getattr(getattr(last_exc, "response", None), "status_code", None)
    if silent:
        if attempt > 0 and not answered:
            _HOSTS_DOWN.add(host)
        last_exc = _net_cause(last_exc)
    refused = isinstance(code, int) and (code in (403, 429) or code >= 500)
    raise (NoAnswer if silent or refused else RuntimeError)(f"GET {url} failed after {attempt + 1} attempts: {last_exc}")


def stamp_inputs(filename):
    """Record _meta.inputs {input: its generated_at} (and hand-run review fields) from scripts/pipeline_dag.py."""
    import pipeline_dag
    pipeline_dag.stamp_file(filename)


def keep_last_good(filename, reason, *causes):
    """An upstream outage: leave data/<filename> as it is, record why in its _meta.kept_last_good (data and
    generated_at untouched; scripts/check_consistency.py and the page read the marker), and raise so safe_run keeps
    the file. A later successful write_json replaces _meta and clears the marker.
    causes: the exceptions behind it. Only when every one is a NoAnswer does the failure count as a missed answer."""
    missed = bool(causes) and all(isinstance(e, NoAnswer) for e in causes)
    _stamp_kept(filename, reason, missed)
    raise (NoAnswer if missed else RuntimeError)(f"{reason}; keeping the last good {filename}")


_NEWER_SEEN: set = set()     # files whose publisher showed something newer than our copy in this run
MISSED_ANSWERS: set = set()  # files whose last failure in this run was a missed answer, with the copy still good (run_all)


def newer_seen(filename):
    """The publisher has a newer file than our copy: until it is read, no failure of this feed is excused."""
    _NEWER_SEEN.add(filename)


def _stamp_kept(filename, reason, no_answer=False):
    """Write _meta.kept_last_good onto an existing data file, atomically (a step alarm mid-write must not truncate the
    last good file). For a feed with a release calendar (_schedule.py) the marker also carries kind: "no_answer" (the
    source was silent or refused, or the step ran out of time) or "fault" (it answered and we could not use it, or a
    newer file was seen). A fault stays one until a clean run, whatever fails after it. A "no_answer" on a copy that is
    not behind its calendar is written as _meta.check_missed instead: readers go on using the file. Never
    raises: an unreadable or non-dict file is left exactly as it is, and a [WARN] says so."""
    path = DATA_DIR / filename
    MISSED_ANSWERS.discard(filename)
    try:
        env = json.loads(path.read_text())
        if not isinstance(env, dict):
            print(f"[WARN] _stamp_kept {filename}: not a JSON object, kept_last_good not stamped (reason: {str(reason)[:200]})")
            return
        meta = env.setdefault("_meta", {})
        before = meta.pop("kept_last_good", None) or meta.get("check_missed")
        meta.pop("check_missed", None)
        since = before.get("since") if isinstance(before, dict) else None
        mark = {"since": since or datetime.now(timezone.utc).isoformat(), "reason": str(reason)[:300]}
        if filename in _schedule.FEEDS:
            if filename in _NEWER_SEEN:
                no_answer, mark["reason"] = False, f"a newer file was seen but not read: {reason}"[:300]
            elif no_answer and isinstance(before, dict) and before.get("kind") == "fault":
                no_answer, mark["reason"] = False, before.get("reason") or mark["reason"]
            mark["kind"] = "no_answer" if no_answer else "fault"
        missed = no_answer and _schedule.readers_may_use(filename, env)
        meta["check_missed" if missed else "kept_last_good"] = mark
        tmp = path.with_suffix(path.suffix + ".tmp")
        tmp.write_text(json.dumps(env, ensure_ascii=False, indent=2))
        os.replace(tmp, path)
        if missed:
            MISSED_ANSWERS.add(filename)
    except (OSError, ValueError, AttributeError) as e:
        print(f"[WARN] _stamp_kept {filename}: kept_last_good not stamped ({type(e).__name__}: {str(e)[:160]}); "
              f"reason: {str(reason)[:200]}")


def load_input(name, max_age_days=None, *, now=None):
    """Read data/<name> as an input to a builder. Returns (data, meta, problem).

    problem is None for a healthy input, else one of:
      "missing"         no file
      "unreadable"      not JSON, or not a dict envelope with a "data" key and no payload
      "kept_last_good"  the producer failed and kept its last good file (_meta.kept_last_good)
      "stale"           _meta.generated_at older than max_age_days (only checked when max_age_days is given;
                        a missing or unparseable generated_at counts as stale then)
    data and meta are returned whenever the file parses, so a caller may still read a kept/stale file on purpose.
    Files without an envelope (bare JSON) come back as (obj, {}, None)."""
    p = DATA_DIR / name
    if not p.exists():
        return None, {}, "missing"
    try:
        env = json.loads(p.read_text())
    except (OSError, ValueError):
        return None, {}, "unreadable"
    if isinstance(env, dict) and "data" in env:
        data, meta = env.get("data"), (env.get("_meta") or {})
    else:
        data, meta = env, {}
    if not isinstance(meta, dict):
        meta = {}
    if meta.get("kept_last_good"):
        return data, meta, "kept_last_good"
    if max_age_days is not None:
        ts = str(meta.get("generated_at") or "")
        try:
            gen = datetime.fromisoformat(ts.replace("Z", "+00:00"))
            if gen.tzinfo is None:
                gen = gen.replace(tzinfo=timezone.utc)
        except ValueError:
            return data, meta, "stale"
        if ((now or datetime.now(timezone.utc)) - gen).total_seconds() > max_age_days * 86400:
            return data, meta, "stale"
    return data, meta, None


def file_age_days(meta, *, now=None):
    """Days since _meta.generated_at (one decimal), or None when it is missing or unreadable."""
    try:
        gen = datetime.fromisoformat(str((meta or {}).get("generated_at") or "").replace("Z", "+00:00"))
    except ValueError:
        return None
    if gen.tzinfo is None:
        gen = gen.replace(tzinfo=timezone.utc)
    return round(((now or datetime.now(timezone.utc)) - gen).total_seconds() / 86400, 1)


def kept_but_fresh(meta, max_age_days, *, now=None):
    """True when a kept_last_good file is still within max_age_days of its generated_at: the producer failed this run,
    but the file it kept is recent enough to use (2026-12-21: a 429 on one refresh no longer drops a day-old feed).
    The caller's own per-record age checks still apply."""
    if not isinstance(meta, dict) or not meta.get("kept_last_good") or max_age_days is None:
        return False
    try:
        gen = datetime.fromisoformat(str(meta.get("generated_at") or "").replace("Z", "+00:00"))
    except ValueError:
        return False
    if gen.tzinfo is None:
        gen = gen.replace(tzinfo=timezone.utc)
    return ((now or datetime.now(timezone.utc)) - gen).total_seconds() <= max_age_days * 86400


class NoAnswer(RuntimeError):
    """No answer about the file: no connection, silence past a time limit, or HTTP 403, 429 or 5xx. An answer we cannot
    use (404, an odd layout, no rows) is never this: it may hide a newer release."""


def http_head(url, *, headers=None, timeout=20):
    """One cheap question before a big download: the response headers. An HTTP error or a page instead of a file gives
    {} (unknown, so the caller downloads as usual); no answer raises NoAnswer and marks the host down for http_get."""
    host = urlsplit(url).netloc
    try:
        r = requests.head(url, headers={"User-Agent": UA, **(headers or {})}, timeout=(CONNECT_TIMEOUT, timeout), allow_redirects=True)
    except (requests.ConnectionError, requests.Timeout) as e:
        _HOSTS_DOWN.add(host)
        raise NoAnswer(f"HEAD {url} failed: {_net_cause(e)}") from e
    _HOSTS_DOWN.discard(host)
    if r.status_code != 200 or "text/html" in str(r.headers.get("Content-Type") or ""):
        return {}
    return r.headers


def stored(filename):
    """data/<filename> as an envelope when it holds data, else None."""
    try:
        env = json.loads((DATA_DIR / filename).read_text())
        return env if env.get("data") and isinstance(env.get("_meta"), dict) else None
    except (OSError, ValueError, AttributeError):
        return None


def confirm_unchanged(filename, env):
    """The publisher confirmed that `env`, our stored copy, is still its newest: only generated_at moves."""
    _NEWER_SEEN.discard(filename)
    if not env.get("data"):
        raise RuntimeError(f"{filename}: nothing stored to confirm")
    meta = env["_meta"]
    meta["generated_at"] = datetime.now(timezone.utc).isoformat()
    meta.pop("kept_last_good", None)
    meta.pop("check_missed", None)
    path = DATA_DIR / filename
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(env, ensure_ascii=False, indent=2))
    os.replace(tmp, path)
    print(f"[OK] {filename}: the publisher has nothing newer, no download")


def write_json(filename, payload, *, source=None, notes=None, status=None, meta=None, compact=False):
    """Write JSON to data/<filename> with a standard envelope.

    status: optional machine-readable _meta.status (e.g. 'ok',
            'insufficient_ground_truth') so downstream consumers can
            distinguish an honest skip from a real result without parsing notes.
    meta:   optional extra _meta fields (e.g. {"served_by": ...}); never overrides the standard keys.
    compact: write without indentation (big grids).
    2026-12-15: the write is atomic (temp file + os.replace), so a step alarm mid-write cannot truncate the file.
    """
    out = {
        "_meta": {
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "source": source or "unknown",
            "notes": notes or "",
            "version": "v23",
        },
        "data": payload,
    }
    _NEWER_SEEN.discard(filename)
    if status:
        out["_meta"]["status"] = status
    for k, v in (meta or {}).items():
        out["_meta"].setdefault(k, v)
    path = DATA_DIR / filename
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) if compact
                   else json.dumps(out, indent=2, ensure_ascii=False))
    os.replace(tmp, path)
    print(f"[OK] wrote {path} ({len(json.dumps(payload))} bytes payload)")
    return path


class _StepTimeout(BaseException):
    """Raised by safe_run's SIGALRM handler when a feed exceeds its wall-clock cap.

    v79 — inherits BaseException, NOT Exception, and that is the whole point.

    As an Exception this cap silently did nothing on any collector with a broad
    catch. refresh_wfp_country loops over 195 ISO3 codes with
    `except Exception: continue` around each one — a perfectly reasonable guard
    for territories whose endpoint 404s. The alarm fired on schedule, that
    handler swallowed it, and the loop carried straight on to the next country.
    Every subsequent iteration could be interrupted and swallowed the same way,
    so the "wall-clock cap" was decorative: observed locally still running 13
    minutes into a 300-second cap.

    That is how the 2026-08 workflow failures happened. The cap existed, looked
    correct, and had never once stopped a feed.

    BaseException sits outside `except Exception`, so a timeout now unwinds
    through collector error handling and reaches safe_run's explicit
    `except _StepTimeout` at the bottom of this file. The only code that can
    intercept it is code that deliberately names it — which is the intent.
    """


def _has_existing_data(filename):
    """True if data/<filename> already exists with a non-trivial payload.

    Used so a transient timeout preserves last-good data (goes honestly stale)
    instead of blanking it. A payload is "trivial" if absent, empty, or an
    empty list/dict — i.e. nothing worth preserving.
    """
    try:
        obj = json.loads((DATA_DIR / filename).read_text())
    except Exception:
        return False
    payload = obj.get("data") if isinstance(obj, dict) else obj
    if payload is None and isinstance(obj, dict):
        # Some files keep their payload under another key (scenario_profiles: "profiles").
        # Checking only "data" let a timeout stub overwrite 140 good profiles on 2026-09-16.
        payload = {k: v for k, v in obj.items() if k != "_meta" and v not in (None, {}, [], "")}
    if payload is None:
        return False
    if isinstance(payload, (list, dict, str)) and len(payload) == 0:
        return False
    return True


def safe_run(label, fn, output_name=None, timeout=DEFAULT_STEP_TIMEOUT):
    """Run a refresh function and never crash the workflow.

    Returns True if fn() completed, False if it failed or timed out — so the
    orchestrator (run_all.py) can count real failures and exit non-zero past
    its threshold instead of always reporting green.

    Args:
        label: human-readable step name printed in workflow logs
        fn:    the refresh function to run
        timeout: per-feed wall-clock cap in seconds (SIGALRM, main-thread/POSIX
                 only; no-op elsewhere). On timeout, last-good output is
                 preserved if present (see DEFAULT_STEP_TIMEOUT).
        output_name: canonical data file the script is supposed to produce
                     (e.g. 'lpi.json'). If the function raises AND the feed has
                     never produced a non-trivial output, we write an empty
                     envelope to data/<output_name> so the frontend gets a
                     graceful empty payload instead of a 404. If a previous
                     good file exists it is PRESERVED (goes honestly stale via
                     the freshness SLA) — a failure stub must never clobber
                     real data. If omitted, falls back to the legacy
                     label-based stub name — but every step in run_all.py
                     should now pass an explicit output_name.

    Why this matters: prior versions wrote 'wb_lpi_logistics_FAILED.json'
    when refresh_lpi.py crashed, but the frontend fetches 'lpi.json'. Users
    saw silent 404s instead of an empty 'no data yet' state.
    """
    print(f"\n=== {label} ===")
    started = time.time()

    # v40 — bound this feed's wall-clock time so one hung feed can't eat the
    # whole 50-min job budget. SIGALRM is POSIX-only and fires on the main
    # thread only; run_all.py is single-threaded on Linux CI, so this applies.
    # On any other platform/thread it's a no-op and behaviour is unchanged.
    use_alarm = (
        timeout
        and hasattr(signal, "SIGALRM")
        and threading.current_thread() is threading.main_thread()
    )
    prev_handler = None
    if use_alarm:
        def _on_alarm(signum, frame):
            raise _StepTimeout(f"step exceeded {int(timeout)}s wall-clock cap")
        prev_handler = signal.signal(signal.SIGALRM, _on_alarm)
        signal.alarm(int(timeout))
        os.environ["FOODSHIELD_STEP_DEADLINE"] = str(time.time() + int(timeout))   # read by step_budget_s

    try:
        rv = fn()
        # v43 — a step that RETURNS a non-zero int (e.g. honesty_remediation's
        # "ASSERTION FAILED — refusing to write" → 1) is a FAILURE even though it
        # never raised. Treat a truthy int return as failure so the run summary and
        # the failure-threshold logic don't read a refused write as success.
        if isinstance(rv, int) and rv != 0:
            print(f"  [FAIL] {label} returned exit code {rv} (non-zero return, not an exception)")
            return False
        return True
    except _StepTimeout as e:
        print(f"[TIMEOUT] {label}: {e} after {time.time()-started:.0f}s", file=sys.stderr)
        # A timeout is a transient network stall, NOT a data-quality signal.
        # Preserve the last-good file if one exists (it goes honestly stale via
        # the freshness SLA) instead of blanking real data. Only stub if the
        # feed has never produced output.
        if output_name and not _has_existing_data(output_name):
            write_json(output_name, {}, source=label,
                       notes=f"Last refresh timed out after {int(timeout)}s")
        elif output_name:
            print(f"[KEEP] {label}: preserved existing {output_name} "
                  f"(will show as stale, not empty)", file=sys.stderr)
            _stamp_kept(output_name, f"refresh timed out after {int(timeout)}s", no_answer=True)
        return False
    except Exception as e:
        print(f"[FAIL] {label}: {e}", file=sys.stderr)
        # Same preserve-last-good rule as the timeout branch: a crash must not
        # blank a previously good file. Only write the graceful empty stub when
        # the feed has never produced a non-trivial output (so the frontend
        # gets an empty payload instead of a 404 on first-ever failure).
        if output_name and not _has_existing_data(output_name):
            write_json(output_name, {}, source=label, notes=f"Last refresh failed: {e}")
        elif output_name:
            print(f"[KEEP] {label}: preserved existing {output_name} "
                  f"(will show as stale, not empty)", file=sys.stderr)
            if "keeping the last good" not in str(e):   # keep_last_good already stamped its own reason
                _stamp_kept(output_name, f"refresh failed: {type(e).__name__}: {e}", isinstance(e, NoAnswer))
        else:
            # Legacy fallback — keeps older callers working but logs a warning
            stub_name = label.lower().replace(" ", "_").replace("/", "_") + "_FAILED.json"
            print(f"[WARN] {label}: no output_name passed to safe_run; "
                  f"writing legacy stub {stub_name} (frontend will still 404 on "
                  f"the real path)", file=sys.stderr)
            write_json(stub_name, {}, source=label, notes=f"Last refresh failed: {e}")
        return False
    finally:
        if use_alarm:
            signal.alarm(0)
            os.environ.pop("FOODSHIELD_STEP_DEADLINE", None)
            if prev_handler is not None:
                signal.signal(signal.SIGALRM, prev_handler)


def env(key, default=None, required=False):
    val = os.environ.get(key, default)
    if required and not val:
        print(f"[SKIP] {key} not set in environment; skipping")
        return None
    return val


# ISO3 → (lat, lon) of the capital. Used by Open-Meteo, NASA FIRMS, OpenAQ for
# country-level point queries. Coordinates are intentionally simple — capital city
# centroids — not crop-belt centroids. Good enough for nowcast signals.
COUNTRY_COORDS = {
    "AFG": (34.53, 69.17), "ALB": (41.33, 19.82), "DZA": (36.75, 3.06), "AND": (42.51, 1.52),
    "AGO": (-8.84, 13.23), "ATG": (17.12, -61.85), "ARG": (-34.61, -58.38), "ARM": (40.18, 44.51),
    "AUS": (-35.28, 149.13), "AUT": (48.21, 16.37), "AZE": (40.41, 49.87), "BHS": (25.06, -77.35),
    "BHR": (26.23, 50.59), "BGD": (23.81, 90.41), "BRB": (13.10, -59.62), "BLR": (53.90, 27.57),
    "BEL": (50.85, 4.35), "BLZ": (17.25, -88.77), "BEN": (6.50, 2.60), "BTN": (27.47, 89.63),
    "BOL": (-16.50, -68.15), "BIH": (43.86, 18.41), "BWA": (-24.65, 25.91), "BRA": (-15.79, -47.88),
    "BRN": (4.90, 114.94), "BGR": (42.70, 23.32), "BFA": (12.37, -1.52), "BDI": (-3.38, 29.36),
    "KHM": (11.56, 104.92), "CMR": (3.85, 11.50), "CAN": (45.42, -75.70), "CPV": (14.92, -23.51),
    "CAF": (4.36, 18.56), "TCD": (12.13, 15.04), "CHL": (-33.45, -70.65), "CHN": (39.90, 116.41),
    "COL": (4.71, -74.07), "COM": (-11.70, 43.26), "COG": (-4.27, 15.27), "COD": (-4.32, 15.31),
    "CRI": (9.93, -84.08), "CIV": (6.83, -5.28), "HRV": (45.81, 15.98), "CUB": (23.13, -82.38),
    "CYP": (35.17, 33.37), "CZE": (50.08, 14.44), "DNK": (55.68, 12.57), "DJI": (11.59, 43.15),
    "DMA": (15.31, -61.39), "DOM": (18.49, -69.90), "ECU": (-0.18, -78.47), "EGY": (30.04, 31.23),
    "SLV": (13.69, -89.22), "GNQ": (3.75, 8.78), "ERI": (15.32, 38.93), "EST": (59.44, 24.75),
    "SWZ": (-26.31, 31.13), "ETH": (9.03, 38.74), "FJI": (-18.12, 178.42), "FIN": (60.17, 24.94),
    "FRA": (48.85, 2.35), "GAB": (0.41, 9.45), "GMB": (13.45, -16.58), "GEO": (41.72, 44.78),
    "DEU": (52.52, 13.41), "GHA": (5.60, -0.19), "GRC": (37.98, 23.73), "GRD": (12.06, -61.75),
    "GTM": (14.63, -90.51), "GIN": (9.51, -13.71), "GNB": (11.86, -15.59), "GUY": (6.81, -58.16),
    "HTI": (18.55, -72.34), "HND": (14.07, -87.19), "HUN": (47.50, 19.04), "ISL": (64.15, -21.94),
    "IND": (28.61, 77.21), "IDN": (-6.21, 106.85), "IRN": (35.69, 51.39), "IRQ": (33.31, 44.37),
    "IRL": (53.35, -6.26), "ISR": (31.78, 35.22), "ITA": (41.90, 12.50), "JAM": (17.97, -76.79),
    "JPN": (35.68, 139.69), "JOR": (31.95, 35.93), "KAZ": (51.16, 71.47), "KEN": (-1.29, 36.82),
    "KIR": (1.45, 173.04), "KWT": (29.38, 47.99), "KGZ": (42.87, 74.59), "LAO": (17.97, 102.60),
    "LVA": (56.95, 24.11), "LBN": (33.89, 35.50), "LSO": (-29.31, 27.49), "LBR": (6.30, -10.80),
    "LBY": (32.89, 13.19), "LIE": (47.14, 9.52), "LTU": (54.69, 25.28), "LUX": (49.61, 6.13),
    "MDG": (-18.88, 47.51), "MWI": (-13.96, 33.79), "MYS": (3.14, 101.69), "MDV": (4.18, 73.51),
    "MLI": (12.64, -8.00), "MLT": (35.90, 14.51), "MHL": (7.09, 171.38), "MRT": (18.07, -15.98),
    "MUS": (-20.16, 57.50), "MEX": (19.43, -99.13), "FSM": (6.92, 158.16), "MDA": (47.01, 28.84),
    "MCO": (43.74, 7.42), "MNG": (47.92, 106.92), "MNE": (42.44, 19.26), "MAR": (34.02, -6.83),
    "MOZ": (-25.97, 32.58), "MMR": (19.74, 96.08), "NAM": (-22.56, 17.07), "NRU": (-0.55, 166.92),
    "NPL": (27.71, 85.32), "NLD": (52.37, 4.89), "NZL": (-41.29, 174.78), "NIC": (12.11, -86.27),
    "NER": (13.51, 2.11), "NGA": (9.06, 7.49), "PRK": (39.02, 125.75), "MKD": (41.99, 21.43),
    "NOR": (59.91, 10.75), "OMN": (23.59, 58.41), "PAK": (33.69, 73.05), "PLW": (7.50, 134.62),
    "PSE": (31.78, 35.22), "PAN": (8.98, -79.52), "PNG": (-9.44, 147.18), "PRY": (-25.26, -57.58),
    "PER": (-12.05, -77.04), "PHL": (14.60, 120.98), "POL": (52.23, 21.01), "PRT": (38.72, -9.14),
    "QAT": (25.29, 51.53), "ROU": (44.43, 26.10), "RUS": (55.75, 37.62), "RWA": (-1.94, 30.06),
    "KNA": (17.30, -62.72), "LCA": (14.01, -60.99), "VCT": (13.16, -61.22), "WSM": (-13.83, -171.77),
    "SMR": (43.94, 12.45), "STP": (0.34, 6.73), "SAU": (24.71, 46.68), "SEN": (14.69, -17.45),
    "SRB": (44.79, 20.45), "SYC": (-4.62, 55.45), "SLE": (8.46, -13.23), "SGP": (1.35, 103.82),
    "SVK": (48.15, 17.11), "SVN": (46.06, 14.51), "SLB": (-9.43, 159.96), "SOM": (2.04, 45.34),
    "ZAF": (-25.75, 28.19), "KOR": (37.57, 126.98), "SSD": (4.85, 31.58), "ESP": (40.42, -3.70),
    "LKA": (6.93, 79.86), "SDN": (15.50, 32.56), "SUR": (5.85, -55.20), "SWE": (59.33, 18.07),
    "CHE": (46.95, 7.45), "SYR": (33.51, 36.28), "TWN": (25.04, 121.56), "TJK": (38.56, 68.79),
    "TZA": (-6.79, 39.21), "THA": (13.75, 100.50), "TLS": (-8.56, 125.58), "TGO": (6.13, 1.22),
    "TON": (-21.14, -175.20), "TTO": (10.66, -61.52), "TUN": (36.81, 10.18), "TUR": (39.92, 32.85),
    "TKM": (37.95, 58.38), "TUV": (-8.52, 179.20), "UGA": (0.32, 32.58), "UKR": (50.45, 30.52),
    "ARE": (24.45, 54.38), "GBR": (51.51, -0.13), "USA": (38.91, -77.04), "URY": (-34.90, -56.19),
    "UZB": (41.30, 69.24), "VUT": (-17.73, 168.32), "VEN": (10.50, -66.92), "VNM": (21.03, 105.85),
    "YEM": (15.37, 44.19), "ZMB": (-15.42, 28.28), "ZWE": (-17.83, 31.05),
}
