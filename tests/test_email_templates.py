"""Polish e-mail templates and the e-mail language (docs/configuration.md#e-mails).

- every upstream e-mail template of the DSpace release has a Polish twin
  (images/backend/overlay/dspace/config/emails/<name>_pl) with the same
  parameters ($params[N]) and configuration keys ($config.get(...)), its own
  subject, and balanced Velocity directives; the build renders them all with
  DSpace's Velocity (images/backend/test/EmailTemplatesTest.java);
- apply-site.sh makes the translations the templates DSpace falls back to when
  MAIL_LANGUAGE (else default.locale) is pl, keeps upstream's for English sites
  and for MAIL_LANGUAGE=en, keeps an installation's own template, and restores
  upstream's when the setting goes away;
- with HANDLE_INTERNAL_ONLY=1 (site-env.sh: iplweb.handle.internal-only) the
  templates that get the item's handle leave it out
  (docs/handle-server.md#handles-internal-only).

The upstream side is tests/fixtures/dspace-10.1-emails.json, made from the
release tag in a DSpace checkout:

    python3 tests/test_email_templates.py --update ~/Programowanie/DSpace

python3 -m unittest discover -s tests
"""

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EMAILS = os.path.join(REPO, "images", "backend", "overlay", "dspace", "config", "emails")
APPLY_SITE = os.path.join(REPO, "images", "backend", "apply-site.sh")
MESSAGES_PL = os.path.join(REPO, "images", "backend", "overlay", "dspace", "modules", "additions", "src", "main",
                           "resources", "Messages_pl.properties")
DSPACE_TAG = "dspace-10.1"
FIXTURE = os.path.join(REPO, "tests", "fixtures", DSPACE_TAG + "-emails.json")

PARAM = re.compile(r"\$!?\{?params\[(\d+)\]")
CONFIG_KEY = re.compile(r"config\.get\(\s*['\"]([^'\"]+)['\"]\s*\)")
REFERENCE = re.compile(r"\$!?\{?([A-Za-z_]\w*)")
SUBJECT = re.compile(r"^#set\(\s*\$subject\s*=\s*(['\"])(.*)\1\s*\)\s*$", re.M)
# Local variables a translation may add (doi_maintenance_error_pl: the
# English action words of DOIOrganiser, translated).
EXTRA_REFERENCES = {"operation"}
# Configuration keys a translation may read besides upstream's: handles
# internal only (HANDLE_INTERNAL_ONLY, docs/handle-server.md#handles-internal-only)
# and the repository's address said instead of the handle (both in
# message.templates.allowed-config, the first added by the Dockerfile).
INTERNAL_ONLY_KEY = "iplweb.handle.internal-only"
EXTRA_CONFIG = {INTERNAL_ONLY_KEY, "dspace.ui.url"}
# The templates that get the item's handle (the parameter) and leave it out
# with HANDLE_INTERNAL_ONLY=1; request_item.admin keeps it (to administrators,
# the only identifier DSpace passes there).
HANDLE_PARAMS = {"submit_archive": 2, "request_item.granted": 1, "request_item.granted_token": 1,
                 "request_item.rejected": 1, "request_item.author": 3}
INTERNAL_ONLY_IF = "#if( \"$!config.get('iplweb.handle.internal-only')\" != \"true\" )"


def strip_comments(text):
    return "\n".join(line for line in text.split("\n") if not line.lstrip().startswith("##"))


def describe(text):
    body = strip_comments(text)
    subjects = SUBJECT.findall(body)
    return {
        "params": sorted({int(n) for n in PARAM.findall(body)}),
        "config": sorted(set(CONFIG_KEY.findall(body))),
        "references": sorted(set(REFERENCE.findall(body))),
        "subject": subjects[0][1] if len(subjects) == 1 else None,
        "subjects": len(subjects),
    }


def update_fixture(checkout):
    names = subprocess.run(
        ["git", "-C", checkout, "ls-tree", "--name-only", DSPACE_TAG, "dspace/config/emails/"],
        check=True, capture_output=True, text=True).stdout.split()
    data = {}
    for path in names:
        text = subprocess.run(["git", "-C", checkout, "show", DSPACE_TAG + ":" + path],
                              check=True, capture_output=True, text=True).stdout
        data[os.path.basename(path)] = describe(text)
    with open(FIXTURE, "w", encoding="utf-8") as fh:
        json.dump(data, fh, indent=1, sort_keys=True, ensure_ascii=False)
        fh.write("\n")
    print("{}: {} templates".format(FIXTURE, len(data)))


def read(path):
    with open(path, encoding="utf-8") as fh:
        return fh.read()


class PolishTemplatesTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.upstream = json.loads(read(FIXTURE))

    def test_one_polish_twin_per_upstream_template(self):
        self.assertGreaterEqual(len(self.upstream), 30)
        polish = sorted(n[:-3] for n in os.listdir(EMAILS) if n.endswith("_pl"))
        self.assertEqual(polish, sorted(self.upstream))
        self.assertEqual(sorted(os.listdir(EMAILS)), sorted(n + "_pl" for n in self.upstream))

    def test_same_parameters_and_configuration(self):
        for name, up in sorted(self.upstream.items()):
            with self.subTest(name=name):
                pl = describe(read(os.path.join(EMAILS, name + "_pl")))
                self.assertEqual(pl["params"], up["params"])
                self.assertTrue(set(up["config"]) <= set(pl["config"]), pl["config"])
                self.assertEqual(set(pl["config"]) - set(up["config"]) - EXTRA_CONFIG, set())
                self.assertEqual(set(pl["references"]) - EXTRA_REFERENCES, set(up["references"]))

    def test_subject_translated(self):
        for name, up in sorted(self.upstream.items()):
            with self.subTest(name=name):
                pl = describe(read(os.path.join(EMAILS, name + "_pl")))
                self.assertEqual(pl["subjects"], 1)
                self.assertTrue(pl["subject"])
                self.assertNotEqual(pl["subject"], up["subject"])
                # the English words of upstream's subjects are gone
                for word in ("Request", "Error", "Account", "Registration", "Submission", "Notification",
                             "Welcome", "task", "completed", "ready", "Feedback", "Service", "has "):
                    self.assertNotIn(word, pl["subject"])

    def test_body_translated(self):
        for name in sorted(self.upstream):
            with self.subTest(name=name):
                body = strip_comments(read(os.path.join(EMAILS, name + "_pl")))
                for phrase in (" Team", "Dear ", "please", "Best regards", "Date:", "Collection"):
                    self.assertNotIn(phrase, body)

    def test_balanced_directives(self):
        for name in sorted(self.upstream):
            with self.subTest(name=name):
                body = strip_comments(read(os.path.join(EMAILS, name + "_pl")))
                opened = len(re.findall(r"#(?:if|foreach|macro)\s*\(", body))
                self.assertEqual(opened, len(re.findall(r"#\{?end\}?", body)))

    def test_english_literals_of_the_code_translated(self):
        task = read(os.path.join(EMAILS, "submit_task_pl"))
        self.assertIn('#if( "$params[3]" == "New task available." )', task)
        doi = read(os.path.join(EMAILS, "doi_maintenance_error_pl"))
        for action in ("Register", "Reserve", "Update"):
            self.assertIn('"$params[0]" == "{}"'.format(action), doi)

    def test_handle_left_out_when_internal_only(self):
        for name in sorted(self.upstream):
            with self.subTest(name=name):
                body = strip_comments(read(os.path.join(EMAILS, name + "_pl")))
                if name not in HANDLE_PARAMS:
                    self.assertNotIn(INTERNAL_ONLY_KEY, body)
                    continue
                # every use of the handle parameter is inside the condition
                param = "${{params[{}]}}".format(HANDLE_PARAMS[name])
                self.assertIn(INTERNAL_ONLY_IF, body)
                outside = re.sub(re.escape(INTERNAL_ONLY_IF) + r".*?#(?:else|end)", "", body, flags=re.S)
                self.assertNotIn(param, outside)
                self.assertIn(param, body)
        archive = strip_comments(read(os.path.join(EMAILS, "submit_archive_pl")))
        self.assertIn("#else\n", archive)
        self.assertIn("${config.get('dspace.ui.url')}", archive.split("#else")[1])

    def test_header_comments_kept(self):
        # the parameter documentation of upstream's header stays (in English)
        self.assertIn("## {3}  Description of task", read(os.path.join(EMAILS, "submit_task_pl")))

    def test_messages_pl_has_only_upstream_keys(self):
        keys = re.findall(r"^([\w.-]+)\s*=", read(MESSAGES_PL), re.M)
        self.assertEqual(len(keys), 7)
        for key in keys:
            self.assertTrue(key.startswith("org.dspace.subscriptions.ContentGenerator."), key)


SUBSCRIPTIONS_XML = """<beans>
        <bean class="org.apache.commons.lang3.tuple.ImmutablePair">
            <constructor-arg value="dc.title"/>
            <constructor-arg value="Title"/>
        </bean>
        <bean class="org.apache.commons.lang3.tuple.ImmutablePair">
            <constructor-arg value="dc.contributor.author"/>
            <constructor-arg value="Author(s)"/>
        </bean>
</beans>
"""


@unittest.skipUnless(shutil.which("bash"), "bash is not available")
class MailLanguageTest(unittest.TestCase):
    NAMES = ("submit_task", "request_item.author", "healthcheck")

    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.tmp)
        self.dspace = os.path.join(self.tmp, "dspace")
        self.site = os.path.join(self.tmp, "site")
        for name in self.NAMES:
            self.write(self.dspace, "config/emails/" + name, "english " + name)
            self.write(self.dspace, "config/emails/" + name + "_pl", "polski " + name)
        self.write(self.dspace, "config/spring/api/subscriptions_email_configuration.xml", SUBSCRIPTIONS_XML)
        self.write(self.dspace, "config/submission-forms.xml", "<input-forms/>")
        os.makedirs(self.site)

    def write(self, base, rel, text):
        path = os.path.join(base, rel)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(text)

    def run_script(self, **env):
        full = {"PATH": os.environ["PATH"], "APPLY_SITE_DSPACE_DIR": self.dspace, "SITE_MOUNT": self.site}
        full.update(env)
        result = subprocess.run(["bash", APPLY_SITE], capture_output=True, text=True, env=full, timeout=60)
        self.assertEqual(result.returncode, 0, result.stderr)
        return result

    def template(self, name):
        return read(os.path.join(self.dspace, "config", "emails", name))

    def labels(self):
        return re.findall(r'value="([^"]+)"/>\s*</bean>',
                          read(os.path.join(self.dspace, "config/spring/api/subscriptions_email_configuration.xml")))

    def assert_upstream(self):
        for name in self.NAMES:
            self.assertEqual(self.template(name), "english " + name)
            self.assertEqual(self.template(name + "_pl"), "polski " + name)
        self.assertEqual(self.labels(), ["Title", "Author(s)"])

    def test_english_site_keeps_upstream(self):
        for env in ({}, {"default__P__locale": "en"}, {"default__P__locale": "en_US"},
                    {"default__P__locale": "pl", "MAIL_LANGUAGE": "en"}):
            with self.subTest(env=env):
                result = self.run_script(**env)
                self.assert_upstream()
                self.assertNotIn("e-mails", result.stdout)

    def test_polish_default_locale_makes_all_mail_polish(self):
        result = self.run_script(default__P__locale="pl")
        for name in self.NAMES:
            self.assertEqual(self.template(name), "polski " + name)
            self.assertEqual(self.template(name + "_pl"), "polski " + name)
        self.assertEqual(self.labels(), ["Tytuł", "Autor(zy)"])
        self.assertIn("site: e-mails in language 'pl': 3 template(s)", result.stdout)
        # next start: the same, from the saved originals
        self.run_script(default__P__locale="pl")
        self.assertEqual(self.template("submit_task"), "polski submit_task")
        # an English default again: upstream's templates and labels
        self.run_script(default__P__locale="en")
        self.assert_upstream()

    def test_mail_language_wins_over_default_locale(self):
        self.run_script(default__P__locale="en", MAIL_LANGUAGE="pl")
        self.assertEqual(self.template("submit_task"), "polski submit_task")
        self.run_script(default__P__locale="en", MAIL_LANGUAGE="PL_pl")
        self.assertEqual(self.template("healthcheck"), "polski healthcheck")

    def test_site_template_is_kept(self):
        self.write(self.site, "dspace-config/emails/submit_task", "own submit_task")
        result = self.run_script(default__P__locale="pl")
        self.assertEqual(self.template("submit_task"), "own submit_task")
        self.assertEqual(self.template("healthcheck"), "polski healthcheck")
        self.assertIn("kept for: submit_task", result.stdout)

    def test_site_translation_is_used(self):
        self.write(self.site, "dspace-config/emails/submit_task_pl", "własny submit_task")
        self.run_script(default__P__locale="pl")
        self.assertEqual(self.template("submit_task"), "własny submit_task")

    def test_language_without_templates_warns(self):
        result = self.run_script(default__P__locale="de")
        self.assert_upstream()
        self.assertIn("no e-mail templates in language 'de'", result.stderr)
        result = self.run_script(MAIL_LANGUAGE="polski!")
        self.assert_upstream()
        self.assertIn("is not a language code", result.stderr)


@unittest.skipUnless(shutil.which("bash"), "bash is not available")
class InternalOnlyEnvTest(unittest.TestCase):
    """site-env.sh: HANDLE_INTERNAL_ONLY -> iplweb.handle.internal-only (read by the templates)."""

    def key(self, **env):
        full = {"PATH": os.environ["PATH"], "GEOIP_SOURCE": "off"}
        full.update(env)
        script = ". {}; printf '%s' \"${{iplweb__P__handle__P__internal__D__only-unset}}\"".format(
            os.path.join(REPO, "images", "backend", "site-env.sh"))
        return subprocess.run(["bash", "-c", script], capture_output=True, text=True, env=full,
                              check=True, timeout=30).stdout

    def test_mapping(self):
        for value in ("1", "true", "YES", " on "):
            with self.subTest(value=value):
                self.assertEqual(self.key(HANDLE_INTERNAL_ONLY=value), "true")
        for value in ("0", "false", "no", ""):
            with self.subTest(value=value):
                self.assertEqual(self.key(HANDLE_INTERNAL_ONLY=value), "unset")
        self.assertEqual(self.key(), "unset")
        # an explicit key in .env wins
        self.assertEqual(self.key(HANDLE_INTERNAL_ONLY="1", iplweb__P__handle__P__internal__D__only="false"), "false")


class EntrypointOrderTest(unittest.TestCase):
    def test_site_env_before_apply_site(self):
        # apply-site.sh reads default.locale, which site-env.sh derives
        for path in ("images/backend/entrypoint.sh", "images/cron/entrypoint.sh", "handle/entrypoint.sh"):
            with self.subTest(path=path):
                text = read(os.path.join(REPO, path))
                self.assertLess(text.index(". /usr/local/lib/dspace-site-env.sh"), text.index("\ndspace-apply-site"))


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--update":
        update_fixture(sys.argv[2])
    else:
        unittest.main()
