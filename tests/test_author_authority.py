"""AUTHOR_AUTHORITY_KEYS: authors and editors take authority keys (BPP).

apply-site.sh (run at every start of backend and cron) appends to
config/modules/authority.cfg the DSpace keys that allow a key on
dc.contributor.author/.editor and keep search, facets and the author browse by
name. In a file rather than the environment, so the CLI run with
"docker compose exec" sees them too. Turning it off restores upstream's file;
a key the file already sets is not repeated (it would become a list); an
unknown value only warns. The browse key needs our patch.
docs/configuration.md#authors-with-authority-keys-bpp

python3 -m unittest discover -s tests
"""

import os
import shutil
import subprocess
import tempfile
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APPLY_SITE = os.path.join(REPO, "images", "backend", "apply-site.sh")
PATCH = os.path.join(REPO, "images", "backend", "patches", "browse-authority-ignore.patch")
UPSTREAM = "# upstream authority.cfg\nauthority.minconfidence = ambiguous\n"

KEYS = (
    "authority.controlled.dc.contributor.author",
    "authority.controlled.dc.contributor.editor",
    "discovery.index.authority.ignore.dc.contributor.author",
    "discovery.index.authority.ignore.dc.contributor.editor",
    "discovery.browse.authority.ignore.author",
)


class AuthorAuthorityKeys(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.tmp)
        self.dspace = os.path.join(self.tmp, "dspace")
        self.site = os.path.join(self.tmp, "site")
        self.cfg = os.path.join(self.dspace, "config", "modules", "authority.cfg")
        os.makedirs(os.path.dirname(self.cfg))
        os.makedirs(self.site)
        with open(self.cfg, "w", encoding="utf-8") as fh:
            fh.write(UPSTREAM)
        with open(os.path.join(self.dspace, "config", "submission-forms.xml"), "w", encoding="utf-8") as fh:
            fh.write("<input-forms/>")

    def run_script(self, **env):
        full = {"PATH": os.environ["PATH"], "APPLY_SITE_DSPACE_DIR": self.dspace, "SITE_MOUNT": self.site}
        full.update(env)
        result = subprocess.run(["bash", APPLY_SITE], capture_output=True, text=True, env=full, timeout=60)
        self.assertEqual(result.returncode, 0, result.stderr)
        return result

    def settings(self):
        with open(self.cfg, encoding="utf-8") as fh:
            lines = [line.strip() for line in fh if "=" in line and not line.lstrip().startswith("#")]
        return [tuple(part.strip() for part in line.split("=", 1)) for line in lines]

    def test_on_sets_all_keys_once(self):
        for value in ("true", "1", "Yes", " ON "):
            result = self.run_script(AUTHOR_AUTHORITY_KEYS=value)
            settings = self.settings()
            for key in KEYS:
                self.assertEqual(settings.count((key, "true")), 1, (value, key))
            self.assertIn(("authority.minconfidence", "ambiguous"), settings)
            self.assertIn("AUTHOR_AUTHORITY_KEYS=true", result.stdout)
            self.assertEqual(result.stderr, "")

    def test_off_restores_upstream(self):
        self.run_script(AUTHOR_AUTHORITY_KEYS="true")
        for value in (None, "", "false", "0", "no", "off"):
            result = self.run_script(**({} if value is None else {"AUTHOR_AUTHORITY_KEYS": value}))
            with open(self.cfg, encoding="utf-8") as fh:
                self.assertEqual(fh.read(), UPSTREAM, value)
            self.assertEqual(result.stderr, "")

    def test_key_already_in_file_not_repeated(self):
        with open(self.cfg, "a", encoding="utf-8") as fh:
            fh.write("discovery.browse.authority.ignore.author = false\n")
        self.run_script(AUTHOR_AUTHORITY_KEYS="true")
        settings = self.settings()
        self.assertEqual([v for k, v in settings if k == "discovery.browse.authority.ignore.author"], ["false"])
        self.assertIn(("authority.controlled.dc.contributor.author", "true"), settings)

    def test_unknown_value_warns_and_sets_nothing(self):
        result = self.run_script(AUTHOR_AUTHORITY_KEYS="maybe")
        self.assertIn("AUTHOR_AUTHORITY_KEYS='maybe'", result.stderr)
        with open(self.cfg, encoding="utf-8") as fh:
            self.assertEqual(fh.read(), UPSTREAM)


class BrowsePatch(unittest.TestCase):
    def test_ignore_only_for_value_indexes(self):
        with open(PATCH, encoding="utf-8") as f:
            text = f.read()
        self.assertIn("SolrServiceMetadataBrowseIndexingPlugin.java", text)
        self.assertIn("+                                    if (!(ignoreAuthority && !bi.isAuthorityIndex())", text)


if __name__ == "__main__":
    unittest.main()
