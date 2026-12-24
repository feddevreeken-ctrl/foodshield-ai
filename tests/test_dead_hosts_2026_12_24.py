"""A host that does not answer must not eat the run, and the stored reason must name the cause (scripts/_common.py)."""
import socket
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import _common as C  # noqa: E402


class Ok:
    status_code = 200
    def raise_for_status(self): pass


class Bad(Ok):
    status_code = 503
    def raise_for_status(self): raise C.requests.HTTPError("503 Server Error")


class DeadHosts(unittest.TestCase):
    def setUp(self):
        C._HOSTS_DOWN.clear()
        self.sleep = mock.patch.object(C.time, "sleep").start()
        self.addCleanup(mock.patch.stopall)

    def calls(self, effect, url="https://a.example/x", **kw):
        with mock.patch.object(C.requests, "get", side_effect=effect) as g:
            try:
                C.http_get(url, **kw)
            except RuntimeError:
                pass
        return g

    def test_a_dead_host_gets_one_try_until_it_answers(self):
        down = C.requests.ConnectTimeout("no route")
        self.assertEqual(self.calls(down, timeout=180).call_count, 3)
        self.assertEqual(self.calls(down, patient=True).call_count, 1, "second feed on the dead host")
        self.assertEqual(self.calls(down, url="https://b.example/x").call_count, 3, "another host is untouched")
        self.calls([Ok()])
        self.assertEqual(self.calls(down).call_count, 3, "an answer clears the mark")

    def test_an_http_error_is_an_answer(self):
        self.calls([Bad(), Bad(), Bad()])
        self.assertFalse(C._HOSTS_DOWN)
        self.calls([Bad(), Bad(), C.requests.ReadTimeout("slow")])
        self.assertFalse(C._HOSTS_DOWN, "it answered twice before the last wait")

    def test_one_single_try_does_not_condemn_a_host(self):
        self.calls(C.requests.ReadTimeout("slow"), retries=1)
        self.assertFalse(C._HOSTS_DOWN)

    def test_connecting_is_capped_and_reading_is_not(self):
        self.assertEqual(self.calls([Ok()], timeout=180).call_args.kwargs["timeout"], (C.CONNECT_TIMEOUT, 180))
        self.assertEqual(self.calls([Ok()], timeout=5).call_args.kwargs["timeout"], (5, 5))

    def test_the_cause_survives_a_long_url(self):
        s = socket.socket(); s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]; s.close()   # a port nobody listens on
        with self.assertRaises(RuntimeError) as e:
            C.http_get(f"http://127.0.0.1:{port}/" + "long/" * 20, retries=2)
        self.assertIn("refused", str(e.exception)[:300])
        self.assertNotIn("Max retries", str(e.exception))
        self.assertNotIn("object at 0x", str(e.exception))


if __name__ == "__main__":
    unittest.main()
