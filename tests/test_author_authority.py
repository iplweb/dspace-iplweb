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


SUGGEST_KEYS = {
    "choices.plugin.dc.contributor.author": "IplwebAuthor",
    "choices.plugin.dc.contributor.editor": "IplwebAuthor",
    "choices.presentation.dc.contributor.author": "suggest",
    "choices.presentation.dc.contributor.editor": "suggest",
    "choices.closed.dc.contributor.author": "false",
    "choices.closed.dc.contributor.editor": "false",
}
PLUGIN = (
    "plugin.named.org.dspace.content.authority.ChoiceAuthority",
    "pl.iplweb.dspace.authority.BppOrcidAuthorAuthority = IplwebAuthor",
)


class AuthorSuggest(AuthorAuthorityKeys):
    """AUTHOR_SUGGEST: the authority source of the form (overlay BppOrcidAuthorAuthority).

    docs/configuration.md#author-suggestions-bpp-and-orcid
    """

    ORCID = {"AUTHOR_SUGGEST_ORCID_CLIENT_ID": "APP-1", "AUTHOR_SUGGEST_ORCID_CLIENT_SECRET": "s3cret"}

    def test_bpp_sets_source_and_keys(self):
        result = self.run_script(AUTHOR_SUGGEST="bpp", BPP_URL="https://bpp.example.edu.pl/")
        settings = self.settings()
        for key in KEYS:
            self.assertEqual(settings.count((key, "true")), 1, key)
        for key, value in SUGGEST_KEYS.items():
            self.assertEqual(settings.count((key, value)), 1, key)
        self.assertEqual(settings.count(PLUGIN), 1)
        self.assertIn(("iplweb.author-suggest.bpp.url", "https://bpp.example.edu.pl"), settings)
        self.assertIn(("iplweb.author-suggest.bpp.employees-only", "true"), settings)
        self.assertIn(("iplweb.author-suggest.orcid", "false"), settings)
        self.assertIn("suggested from BPP", result.stdout)
        self.assertEqual(result.stderr, "")

    def test_bpp_all_authors_and_orcid(self):
        result = self.run_script(
            AUTHOR_SUGGEST=" BPP, orcid ", BPP_URL="https://bpp.example.edu.pl",
            AUTHOR_SUGGEST_BPP_AUTHORS="all", **self.ORCID)
        settings = self.settings()
        self.assertIn(("iplweb.author-suggest.bpp.employees-only", "false"), settings)
        self.assertIn(("iplweb.author-suggest.orcid", "true"), settings)
        self.assertIn("suggested from BPP and ORCID", result.stdout)
        with open(self.cfg, encoding="utf-8") as fh:
            text = fh.read()
        # the secret stays in the environment (the Java reads it there), not in a file
        self.assertNotIn("s3cret", text)
        self.assertNotIn("APP-1", text)

    def test_orcid_only(self):
        self.run_script(AUTHOR_SUGGEST="orcid", **self.ORCID)
        settings = self.settings()
        self.assertEqual(settings.count(PLUGIN), 1)
        self.assertIn(("iplweb.author-suggest.orcid", "true"), settings)
        self.assertFalse([k for k, _ in settings if k.startswith("iplweb.author-suggest.bpp")])

    def test_missing_settings_warn_and_leave_keys_alone(self):
        result = self.run_script(AUTHOR_SUGGEST="bpp,orcid,scopus")
        self.assertIn("BPP_URL is not set", result.stderr)
        self.assertIn("AUTHOR_SUGGEST_ORCID_CLIENT_ID", result.stderr)
        self.assertIn("unknown source 'scopus'", result.stderr)
        with open(self.cfg, encoding="utf-8") as fh:
            self.assertEqual(fh.read(), UPSTREAM)
        # with the keys on, only the keys
        self.run_script(AUTHOR_SUGGEST="bpp", AUTHOR_AUTHORITY_KEYS="true")
        settings = self.settings()
        self.assertIn(("authority.controlled.dc.contributor.author", "true"), settings)
        self.assertNotIn(PLUGIN, settings)

    def test_suggest_turns_keys_on_even_if_false(self):
        result = self.run_script(AUTHOR_SUGGEST="bpp", BPP_URL="https://bpp.example.edu.pl", AUTHOR_AUTHORITY_KEYS="false")
        self.assertIn(("authority.controlled.dc.contributor.author", "true"), self.settings())
        self.assertIn("needs authority keys", result.stderr)

    def test_off_restores_upstream_and_bad_authors_value(self):
        result = self.run_script(AUTHOR_SUGGEST="bpp", BPP_URL="https://bpp.example.edu.pl", AUTHOR_SUGGEST_BPP_AUTHORS="some")
        self.assertIn("AUTHOR_SUGGEST_BPP_AUTHORS='some'", result.stderr)
        self.assertIn(("iplweb.author-suggest.bpp.employees-only", "true"), self.settings())
        for value in ("", "off"):
            self.run_script(AUTHOR_SUGGEST=value, BPP_URL="https://bpp.example.edu.pl")
            with open(self.cfg, encoding="utf-8") as fh:
                self.assertEqual(fh.read(), UPSTREAM, value)

    def test_key_in_file_wins(self):
        with open(self.cfg, "a", encoding="utf-8") as fh:
            fh.write("choices.presentation.dc.contributor.author = lookup\n")
        self.run_script(AUTHOR_SUGGEST="bpp", BPP_URL="https://bpp.example.edu.pl")
        settings = self.settings()
        self.assertEqual([v for k, v in settings if k == "choices.presentation.dc.contributor.author"], ["lookup"])


class BrowsePatch(unittest.TestCase):
    def test_ignore_only_for_value_indexes(self):
        with open(PATCH, encoding="utf-8") as f:
            text = f.read()
        self.assertIn("SolrServiceMetadataBrowseIndexingPlugin.java", text)
        self.assertIn("+                                    if (!(ignoreAuthority && !bi.isAuthorityIndex())", text)


if __name__ == "__main__":
    unittest.main()
