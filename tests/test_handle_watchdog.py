"""The watchdog of the handle service (handle/entrypoint.sh supervise CMD...).

Docker only marks a container unhealthy; the entrypoint itself stops a server
that stops answering, so that restart: unless-stopped brings it back. Runs the
script's "supervise" mode with a fake server (a shell loop) and a fake curl
(the health check), no Docker, no Java.

    python3 -m unittest tests.test_handle_watchdog
"""

import os
import signal
import subprocess
import tempfile
import time
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ENTRYPOINT = os.path.join(REPO, "handle", "entrypoint.sh")

# A server that runs until SIGTERM and notes that it got it.
SERVER = 'trap "echo term > {d}/server-term; exit 0" TERM; echo $$ > {d}/server-pid; while :; do sleep 0.1; done'


class HandleWatchdogTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.d = self.tmp.name
        bindir = os.path.join(self.d, "bin")
        os.mkdir(bindir)
        # curl: succeeds while <d>/healthy exists, counts its calls
        with open(os.path.join(bindir, "curl"), "w") as fh:
            fh.write('#!/bin/sh\necho x >> "{d}/curl-calls"\n[ -e "{d}/healthy" ]\n'.format(d=self.d))
        os.chmod(os.path.join(bindir, "curl"), 0o755)
        health = os.path.join(self.d, "health")
        with open(health, "w") as fh:
            fh.write("12345/0\n")
        self.env = dict(
            os.environ,
            PATH=bindir + os.pathsep + os.environ["PATH"],
            HANDLE_HEALTH_FILE=health,
            HANDLE_WATCHDOG_INTERVAL="1",
            HANDLE_WATCHDOG_GRACE="0",
            HANDLE_WATCHDOG_FAILURES="2",
        )

    def tearDown(self):
        self.tmp.cleanup()

    def start(self, *cmd, **env):
        e = dict(self.env, **env)
        return subprocess.Popen(
            ["bash", ENTRYPOINT, "supervise", *cmd],
            env=e,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
        )

    def server(self):
        return ("bash", "-c", SERVER.format(d=self.d))

    def path(self, name):
        return os.path.join(self.d, name)

    def calls(self):
        try:
            with open(self.path("curl-calls")) as fh:
                return len(fh.readlines())
        except FileNotFoundError:  # no health check yet
            return 0

    def test_exit_status_of_the_server_is_kept(self):
        for status in (0, 3):
            p = self.start("sh", "-c", "exit {}".format(status))
            out, _ = p.communicate(timeout=10)
            self.assertEqual(p.returncode, status, out)

    def test_exits_soon_after_the_server(self):
        # e.g. delete_this_to_stop_server removed: the container must end at once
        p = self.start("sh", "-c", "sleep 0.5", HANDLE_WATCHDOG_INTERVAL="30")
        t = time.monotonic()
        p.communicate(timeout=10)
        self.assertLess(time.monotonic() - t, 5)
        self.assertEqual(p.returncode, 0)

    def test_unhealthy_server_is_stopped(self):
        p = self.start(*self.server())
        out, _ = p.communicate(timeout=20)
        self.assertEqual(p.returncode, 1, out)
        self.assertTrue(os.path.exists(self.path("server-term")), out)
        self.assertIn("health check failed (1/2)", out)
        self.assertIn("stopping the server", out)

    def test_healthy_server_keeps_running_and_sigterm_is_passed_on(self):
        open(self.path("healthy"), "w").close()
        p = self.start(*self.server())
        try:
            for _ in range(100):
                if self.calls() >= 3:
                    break
                time.sleep(0.1)
            self.assertGreaterEqual(self.calls(), 3)
            self.assertIsNone(p.poll())
            p.send_signal(signal.SIGTERM)
            out, _ = p.communicate(timeout=10)
        finally:
            if p.poll() is None:
                p.kill()
        self.assertEqual(p.returncode, 0, out)
        self.assertTrue(os.path.exists(self.path("server-term")), out)

    def test_one_failure_is_forgiven(self):
        open(self.path("healthy"), "w").close()
        p = self.start(*self.server(), HANDLE_WATCHDOG_FAILURES="3")
        try:
            for _ in range(100):
                if self.calls() >= 1:
                    break
                time.sleep(0.1)
            os.remove(self.path("healthy"))
            for _ in range(100):
                if self.calls() >= 3:
                    break
                time.sleep(0.1)
            open(self.path("healthy"), "w").close()
            n = self.calls()
            for _ in range(100):
                if self.calls() >= n + 3:
                    break
                time.sleep(0.1)
            self.assertIsNone(p.poll(), "stopped after fewer failures in a row than the limit")
            p.send_signal(signal.SIGTERM)
            out, _ = p.communicate(timeout=10)
        finally:
            if p.poll() is None:
                p.kill()
        self.assertIn("health check passes again", out)

    def test_grace_period_and_no_watchdog(self):
        for env in ({"HANDLE_WATCHDOG_GRACE": "60"}, {"HANDLE_WATCHDOG_FAILURES": "0"}):
            with self.subTest(env=env):
                p = self.start(*self.server(), **env)
                try:
                    time.sleep(3.5)
                    self.assertIsNone(p.poll())
                    self.assertEqual(self.calls(), 0)
                    p.send_signal(signal.SIGTERM)
                    p.communicate(timeout=10)
                finally:
                    if p.poll() is None:
                        p.kill()
                self.assertEqual(p.returncode, 0)

    def test_bad_settings_are_refused(self):
        p = self.start("true", HANDLE_WATCHDOG_FAILURES="six")
        out, _ = p.communicate(timeout=10)
        self.assertEqual(p.returncode, 1)
        self.assertIn("whole numbers", out)


if __name__ == "__main__":
    unittest.main()
