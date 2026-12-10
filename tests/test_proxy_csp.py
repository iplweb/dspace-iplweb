"""The web interface's Content-Security-Policy (proxy/Caddyfile).

script-src-attr must allow inline event handlers by hash only: exactly the
handlers in images/frontend/csp/inline-handlers.json (which the frontend image
build enforces), never 'unsafe-inline', which would let an injected
<img src=x onerror=...> run. The browser side is tested in headless Chromium
in images/frontend/csp.

python3 -m unittest discover -s tests
"""

import base64
import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CSP_DIR = os.path.join(REPO, "images", "frontend", "csp")


def read(*parts):
    with open(os.path.join(REPO, *parts), encoding="utf-8") as fh:
        return fh.read()


def csp_directives():
    """The UI policy of the Caddyfile, {$VAR:} slots left empty: {directive: [sources]}."""
    match = re.search(r'\?Content-Security-Policy "([^"]*)"', read("proxy", "Caddyfile"))
    policy = re.sub(r"\{\$[A-Z_]+:[^}]*\}", "", match.group(1))
    directives = {}
    for part in policy.split(";"):
        words = part.split()
        if words:
            directives[words[0]] = words[1:]
    return directives


def allowed_handlers():
    return json.loads(read("images", "frontend", "csp", "inline-handlers.json"))["allowed"]


def sha256_source(code):
    return "'sha256-{}'".format(base64.b64encode(hashlib.sha256(code.encode("utf-8")).digest()).decode())


class CaddyfileTest(unittest.TestCase):
    def test_script_src_attr_allows_only_the_listed_handlers(self):
        sources = csp_directives()["script-src-attr"]
        self.assertNotIn("'unsafe-inline'", sources)
        self.assertEqual(sources[0], "'unsafe-hashes'")
        self.assertEqual(sorted(sources[1:]), sorted(sha256_source(code) for code in allowed_handlers()))

    def test_the_async_stylesheet_handler_is_listed(self):
        # The Angular build's <link rel="stylesheet" media="print" onload="this.media='all'">:
        # blocked, the page would stay without its stylesheet.
        self.assertIn("this.media='all'", allowed_handlers())
        self.assertIn("'sha256-MhtPZXr7+LpJUY5qtMutB+qWfQtMaPccfe7QXtCcEYc='", csp_directives()["script-src-attr"])

    def test_no_unsafe_inline_for_scripts(self):
        directives = csp_directives()
        for name in ("script-src", "script-src-attr", "script-src-elem", "default-src"):
            self.assertNotIn("'unsafe-inline'", directives.get(name, []), name)


@unittest.skipUnless(shutil.which("node"), "node is not available")
class BuildCheckTest(unittest.TestCase):
    """check-inline-handlers.js, run on dist/browser in the frontend image build."""

    def run_check(self, html):
        tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, tmp)
        with open(os.path.join(tmp, "index.html"), "w", encoding="utf-8") as fh:
            fh.write(html)
        return subprocess.run(
            ["node", os.path.join(CSP_DIR, "check-inline-handlers.js"), tmp],
            capture_output=True, text=True, timeout=60,
        )

    def test_the_angular_index_passes(self):
        result = self.run_check(
            '<!doctype html><html><head><link rel="stylesheet" href="styles.css" media="print"'
            " onload=\"this.media='all'\"></head><body><ds-app></ds-app></body></html>"
        )
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_another_handler_fails_the_build(self):
        result = self.run_check('<html><body><img src=x onerror="alert(1)"></body></html>')
        self.assertEqual(result.returncode, 1)
        self.assertIn('onerror="alert(1)"', result.stderr)

    def test_unquoted_and_entity_encoded_handlers_are_seen(self):
        self.assertEqual(self.run_check("<body onload=go()>").returncode, 1)
        self.assertEqual(
            self.run_check('<link media="print" onload="this.media=&#39;all&#39;">').returncode, 0
        )
        self.assertEqual(
            self.run_check("<link media=\"print\" onload=\"this.media='all';alert(1)\">").returncode, 1
        )
