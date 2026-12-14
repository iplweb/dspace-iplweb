"""AUTHOR_AUTHORITY_KEYS: authors and editors take authority keys (BPP).

site-env.sh (sourced by the backend and cron entrypoints) turns the setting
into the DSpace keys that allow a key on dc.contributor.author/.editor and
keep search, facets and the author browse by name; keys set explicitly win,
an unknown value only warns. The browse key needs our patch, which must keep
the upstream default (false) and leave authority indexes alone.
docs/configuration.md#authors-with-authority-keys-bpp

python3 -m unittest discover -s tests
"""

import os
import subprocess
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE_ENV = os.path.join(REPO, "images", "backend", "site-env.sh")
PATCH = os.path.join(REPO, "images", "backend", "patches", "browse-authority-ignore.patch")

KEYS = (
    "authority__P__controlled__P__dc__P__contributor__P__author",
    "authority__P__controlled__P__dc__P__contributor__P__editor",
    "discovery__P__index__P__authority__P__ignore__P__dc__P__contributor__P__author",
    "discovery__P__index__P__authority__P__ignore__P__dc__P__contributor__P__editor",
    "discovery__P__browse__P__authority__P__ignore__P__author",
)


def source(**env):
    """Environment after sourcing site-env.sh with the given variables (and stderr)."""
    base = {"PATH": os.environ["PATH"]}
    base.update(env)
    result = subprocess.run(
        ["bash", "-c", f'. "{SITE_ENV}"; env -0'], env=base, capture_output=True, text=True, check=True
    )
    pairs = (item.split("=", 1) for item in result.stdout.split("\0") if "=" in item)
    return dict(pairs), result.stderr


class AuthorAuthorityKeys(unittest.TestCase):
    def test_on_sets_all_keys(self):
        for value in ("true", "1", "Yes", "ON"):
            env, err = source(AUTHOR_AUTHORITY_KEYS=value)
            for key in KEYS:
                self.assertEqual(env.get(key), "true", (value, key))
            self.assertEqual(err, "")

    def test_off_or_unset_sets_nothing(self):
        for value in (None, "", "false", "0", "no", "off"):
            env, err = source(**({} if value is None else {"AUTHOR_AUTHORITY_KEYS": value}))
            for key in KEYS:
                self.assertNotIn(key, env, (value, key))
            self.assertEqual(err, "")

    def test_explicit_key_wins(self):
        env, _ = source(AUTHOR_AUTHORITY_KEYS="true", discovery__P__browse__P__authority__P__ignore__P__author="false")
        self.assertEqual(env["discovery__P__browse__P__authority__P__ignore__P__author"], "false")
        self.assertEqual(env["authority__P__controlled__P__dc__P__contributor__P__author"], "true")

    def test_unknown_value_warns_and_sets_nothing(self):
        env, err = source(AUTHOR_AUTHORITY_KEYS="maybe")
        self.assertIn("AUTHOR_AUTHORITY_KEYS='maybe'", err)
        for key in KEYS:
            self.assertNotIn(key, env)


class BrowsePatch(unittest.TestCase):
    def test_ignore_only_for_value_indexes(self):
        with open(PATCH, encoding="utf-8") as f:
            text = f.read()
        self.assertIn("+                                    if (!(ignoreAuthority && !bi.isAuthorityIndex())", text)
        self.assertIn("SolrServiceMetadataBrowseIndexingPlugin.java", text)


if __name__ == "__main__":
    unittest.main()
