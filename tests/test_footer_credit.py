"""The footer credit after "DSpace software copyright © 2002-… LYRASIS".

The Angular frontend: images/frontend/site/patch-templates.js adds "with
dspace-iplweb improvements" ("wraz z poprawkami dspace-iplweb") after the
LYRASIS link, run here on dspace-angular 10.2's footer template
(tests/fixtures, a copy of src/app/footer/footer.component.html) and skipped
without node. dspace-plain: docker-compose.yml sets CREDIT_DSPACE_IPLWEB=1,
so plain says "with dspace-iplweb improvements and the dspace-plain front end".

python3 -m unittest discover -s tests
"""

import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FOOTER = "src/app/footer/footer.component.html"
PRIVACY = "src/app/info/privacy/privacy-content/privacy-content.component.html"
EUA = "src/app/info/end-user-agreement/end-user-agreement-content/end-user-agreement-content.component.html"
LINK = '<a class="text-white" href="https://dspace.iplweb.pl" rel="noopener">dspace-iplweb{{ iplwebVersionSuffix }}</a>'


def read(*parts):
    with open(os.path.join(REPO, *parts), encoding="utf-8") as fh:
        return fh.read()


def write(root, rel, text):
    path = os.path.join(root, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(text)


def overrides(lang):
    """The flat "key": "value" lines of an i18n overrides file (JSON5 with comments)."""
    text = read("images", "frontend", "i18n", f"{lang}.overrides.json5")
    return {k: json.loads(f'"{v}"') for k, v in re.findall(r'(?m)^\s*"([^"]+)":\s*"((?:[^"\\]|\\.)*)",?\s*$', text)}


class PlainTest(unittest.TestCase):
    def test_compose_turns_the_dspace_iplweb_credit_on(self):
        plain = read("docker-compose.yml").split("\n  plain:\n", 1)[1].split("\n  cron:\n", 1)[0]
        self.assertRegex(plain, r"(?m)^      - CREDIT_DSPACE_IPLWEB=1$")

    def test_compose_passes_the_versions(self):
        plain = read("docker-compose.yml").split("\n  plain:\n", 1)[1].split("\n  cron:\n", 1)[0]
        version = read("VERSION").strip()
        self.assertRegex(plain, r"(?m)^      - CREDIT_VERSIONS=\$\{CREDIT_VERSIONS:-1\}$")
        self.assertIn(f"\n      - DSPACE_IPLWEB_VERSION={version}\n", plain)
        dspace = re.search(r'(?m)^  DSPACE_VERSION: "([^"]+)"$', read("docker-compose.yml")).group(1)
        self.assertIn(f"\n      - DSPACE_VERSION={dspace}\n", plain)


class AngularTest(unittest.TestCase):
    def test_texts(self):
        self.assertEqual(overrides("en")["iplweb.footer.credit.before"], "with")
        self.assertEqual(overrides("en")["iplweb.footer.credit.after"], "improvements")
        self.assertEqual(overrides("pl")["iplweb.footer.credit.before"], "wraz z poprawkami")
        self.assertNotIn("iplweb.footer.credit.after", overrides("pl"))

    @unittest.skipIf(shutil.which("node") is None, "node not installed")
    def test_template_patch(self):
        with tempfile.TemporaryDirectory() as root:
            write(root, FOOTER, read("tests", "fixtures", "dspace-angular-10.2-footer.component.html"))
            write(root, PRIVACY, "<h1>{{ 'info.privacy.head' | translate }}</h1>\n<p>Upstream</p>\n")
            write(root, EUA, "<h1>{{ 'info.end-user-agreement.head' | translate }}</h1>\n\n"
                  "@if (userAgreementText$ | async; as text) {\n  <p>{{ text }}</p>\n} @else {\n  <p>Upstream</p>\n}\n")
            for html in (FOOTER, PRIVACY, EUA):
                ts = html.replace(".html", ".ts")
                write(root, ts, read("images", "frontend", "overlay", ts))
            subprocess.run(["node", os.path.join(REPO, "images", "frontend", "site", "patch-templates.js"), root],
                           check=True, capture_output=True)
            with open(os.path.join(root, FOOTER), encoding="utf-8") as fh:
                out = fh.read()
        stock = out.split("} @else {", 1)[1]
        lyrasis = stock.index("{{ 'footer.link.lyrasis' | translate}}</a>")
        credit = stock.index('<span class="iplweb-credit">')
        self.assertLess(lyrasis, credit, "after the LYRASIS link")
        self.assertLess(credit, stock.index("</p>"), "in the copyright paragraph")
        self.assertEqual(out.count(LINK), 1)
        self.assertIn('href="https://www.lyrasis.org/"', out, "the LYRASIS credit stays")
        self.assertIn("'iplweb.footer.credit.before' | translate", out)
        self.assertIn("'iplweb.footer.credit.after' | translate", out)
        self.assertEqual(out.count("{{ 'footer.link.dspace' | translate}}{{ dspaceVersionSuffix }}</a>"), 1,
                         "the DSpace version after the link text")

    def test_image_passes_the_versions(self):
        dockerfile = read("images", "frontend", "Dockerfile")
        self.assertIn("IPLWEB_STACK_VERSION=${STACK_VERSION}", dockerfile)
        self.assertIn("IPLWEB_DSPACE_VERSION=${DSPACE_VERSION}", dockerfile)
        self.assertIn("config.footerVersions = footerVersions(process.env);",
                      read("images", "frontend", "site", "apply-site.js"))


if __name__ == "__main__":
    unittest.main()
