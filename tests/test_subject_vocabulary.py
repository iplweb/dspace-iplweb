"""SUBJECT_VOCABULARY: the Polish fields and disciplines instead of srsc (docs/site.md#subject-vocabulary).

- dyscypliny.xml holds exactly the classification in force: the annex of the
  regulation of 11 October 2022 (Dz.U. 2022 poz. 2202) as amended in 2023,
  consolidated text Dz.U. 2025 poz. 211 (copied below from that text);
- apply-site.sh swaps the vocabulary of the stock form at start, keeps the
  installation's own form, restores upstream's when the setting goes away and
  refuses unknown names;
- docker-compose.yml passes the setting to backend and cron (unset = srsc) and
  points the UI's subject "browse tree" at the same vocabulary;
- a new installation gets dyscypliny, an adopted one keeps srsc (test_adopt.py).

python3 -m unittest discover -s tests
"""

import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest
import xml.etree.ElementTree as ET

from test_frontend_choice import BASE_ENV, compose_available

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
VOCABULARIES = os.path.join(REPO, "images", "backend", "overlay", "dspace", "config", "controlled-vocabularies")
APPLY_SITE = os.path.join(REPO, "images", "backend", "apply-site.sh")

# Dz.U. 2025 poz. 211, annex: "Klasyfikacja dziedzin nauki i dyscyplin naukowych
# oraz dyscyplin artystycznych", in its order (point 2.11 repealed in 2023).
REGULATION = [
    ("Dziedzina nauk humanistycznych", [
        "archeologia", "etnologia i antropologia kulturowa", "filozofia", "historia", "językoznawstwo",
        "literaturoznawstwo", "nauki o kulturze i religii", "nauki o sztuce", "polonistyka"]),
    ("Dziedzina nauk inżynieryjno-technicznych", [
        "architektura i urbanistyka", "automatyka, elektronika, elektrotechnika i technologie kosmiczne",
        "informatyka techniczna i telekomunikacja", "inżynieria bezpieczeństwa", "inżynieria biomedyczna",
        "inżynieria chemiczna", "inżynieria lądowa, geodezja i transport", "inżynieria materiałowa",
        "inżynieria mechaniczna", "inżynieria środowiska, górnictwo i energetyka"]),
    ("Dziedzina nauk medycznych i nauk o zdrowiu", [
        "biologia medyczna", "nauki farmaceutyczne", "nauki medyczne", "nauki o kulturze fizycznej",
        "nauki o zdrowiu"]),
    ("Dziedzina nauk o rodzinie", ["nauki o rodzinie"]),
    ("Dziedzina nauk rolniczych", [
        "nauki leśne", "rolnictwo i ogrodnictwo", "technologia żywności i żywienia", "zootechnika i rybactwo"]),
    ("Dziedzina nauk społecznych", [
        "ekonomia i finanse", "geografia społeczno-ekonomiczna i gospodarka przestrzenna",
        "nauki o bezpieczeństwie", "nauki o komunikacji społecznej i mediach", "nauki o polityce i administracji",
        "nauki o zarządzaniu i jakości", "nauki prawne", "nauki socjologiczne", "pedagogika", "prawo kanoniczne",
        "psychologia", "stosunki międzynarodowe"]),
    ("Dziedzina nauk ścisłych i przyrodniczych", [
        "astronomia", "biotechnologia", "informatyka", "matematyka", "nauki biologiczne", "nauki chemiczne",
        "nauki fizyczne", "nauki o Ziemi i środowisku"]),
    ("Dziedzina nauk teologicznych", ["nauki biblijne", "nauki teologiczne"]),
    ("Dziedzina nauk weterynaryjnych", ["weterynaria"]),
    ("Dziedzina sztuki", [
        "sztuki filmowe i teatralne", "sztuki muzyczne", "sztuki plastyczne i konserwacja dzieł sztuki"]),
]

# The two subject fields of upstream's submission-forms.xml (dspace-10.2), as
# patch-submission-forms.sh expects them.
STOCK_FORM = """<?xml version="1.0"?>
<input-forms>
    <form-definitions>
        <form name="traditionalpagetwo">
            <row>
                <field>
                    <dc-schema>dc</dc-schema>
                    <dc-element>subject</dc-element>
                    <vocabulary>srsc</vocabulary>
                </field>
            </row>
        </form>
        <form name="openairePublicationPagetwoForm">
            <row>
                <field>
                    <dc-schema>dc</dc-schema>
                    <dc-element>subject</dc-element>
                    <vocabulary>srsc</vocabulary>
                </field>
            </row>
        </form>
    </form-definitions>
</input-forms>
"""
VOCABULARY = '<?xml version="1.0" encoding="UTF-8"?>\n<node id="x" label="x"/>\n'


def read(*parts):
    with open(os.path.join(REPO, *parts), encoding="utf-8") as fh:
        return fh.read()


def note(node):
    child = node.find("hasNote")
    return child.text.strip() if child is not None and child.text else ""


class VocabularyTest(unittest.TestCase):
    def setUp(self):
        self.root = ET.parse(os.path.join(VOCABULARIES, "dyscypliny.xml")).getroot()

    def fields(self):
        return self.root.findall("isComposedBy/node")

    def test_matches_the_regulation(self):
        found = [
            (field.get("label"), [d.get("label") for d in field.findall("isComposedBy/node")])
            for field in self.fields()
        ]
        self.assertEqual(found, REGULATION)
        self.assertEqual(sum(len(d) for _, d in found), 55)
        # repealed by Dz.U. 2023 poz. 1958
        labels = [node.get("label") for node in self.root.iter("node")]
        self.assertNotIn("ochrona dziedzictwa i konserwacja zabytków", labels)

    def test_ids_unique_and_valid(self):
        ids = [node.get("id") for node in self.root.iter("node")]
        self.assertEqual(len(ids), len(set(ids)))
        for value in ids:
            self.assertRegex(value, r"^[A-Za-z_][\w.-]*$")  # xs:ID (controlledvocabulary.xsd)
        for field in self.fields():
            self.assertRegex(field.get("id"), r"^dziedzina-\d\d$")
            for discipline in field.findall("isComposedBy/node"):
                self.assertRegex(discipline.get("id"), r"^DS\d{6}N$")  # POL-on code

    def test_every_entry_has_its_english_name(self):
        self.assertEqual(note(self.fields()[1]), "Engineering and technology")
        self.assertEqual(note(self.fields()[1].findall("isComposedBy/node")[3]), "safety engineering")
        for node in self.root.iter("node"):
            self.assertTrue(note(node), node.get("label"))
            self.assertNotEqual(note(node), node.get("label"))

    def test_one_file_for_all_languages(self):
        # A dyscypliny_<lang>.xml would make DSpace store and filter by other
        # labels in that language (docs/site.md#subject-vocabulary).
        self.assertEqual([f for f in os.listdir(VOCABULARIES) if f.startswith("dyscypliny")], ["dyscypliny.xml"])

    def test_upstream_form_still_has_srsc_twice(self):
        # apply-site.sh replaces these; the build checks the real file.
        self.assertIn("expect \"$forms\" '                    <vocabulary>srsc</vocabulary>' 2",
                      read("images", "backend", "patch-submission-forms.sh"))


@unittest.skipUnless(shutil.which("bash"), "bash is not available")
class ApplySiteTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.tmp)
        self.dspace = os.path.join(self.tmp, "dspace")
        self.site = os.path.join(self.tmp, "site")
        self.write(self.dspace, "config/submission-forms.xml", STOCK_FORM)
        for name in ("srsc", "nsi", "dyscypliny"):
            self.write(self.dspace, "config/controlled-vocabularies/{}.xml".format(name), VOCABULARY)
        os.makedirs(self.site)

    def write(self, base, rel, text):
        path = os.path.join(base, rel)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(text)

    def run_script(self, vocabulary=None):
        env = {"PATH": os.environ["PATH"], "APPLY_SITE_DSPACE_DIR": self.dspace, "SITE_MOUNT": self.site}
        if vocabulary is not None:
            env["SUBJECT_VOCABULARY"] = vocabulary
        return subprocess.run(["bash", APPLY_SITE], capture_output=True, text=True, env=env, timeout=60)

    def form(self):
        with open(os.path.join(self.dspace, "config", "submission-forms.xml"), encoding="utf-8") as fh:
            return fh.read()

    def vocabularies(self):
        return re.findall(r"<vocabulary>(.*)</vocabulary>", self.form())

    def test_unset_and_srsc_keep_upstream(self):
        for value in (None, "", "srsc"):
            with self.subTest(value=value):
                result = self.run_script(value)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(self.form(), STOCK_FORM)

    def test_dyscypliny_replaces_both_fields_and_comes_back(self):
        result = self.run_script("dyscypliny")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.vocabularies(), ["dyscypliny", "dyscypliny"])
        self.assertIn("site: config/submission-forms.xml from SUBJECT_VOCABULARY=dyscypliny (2 field(s))",
                      result.stdout)
        # the next start applies it again, from the saved original
        self.assertEqual(self.run_script("dyscypliny").returncode, 0)
        self.assertEqual(self.vocabularies(), ["dyscypliny", "dyscypliny"])
        # setting removed: upstream's form again
        self.assertEqual(self.run_script().returncode, 0)
        self.assertEqual(self.form(), STOCK_FORM)

    def test_own_vocabulary_from_site(self):
        self.write(self.site, "dspace-config/controlled-vocabularies/own.xml", VOCABULARY)
        result = self.run_script("own")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.vocabularies(), ["own", "own"])

    def test_own_form_is_left_alone(self):
        own = STOCK_FORM.replace("srsc", "nsi")
        self.write(self.site, "dspace-config/submission-forms.xml", own)
        result = self.run_script("dyscypliny")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.form(), own)
        self.assertIn("not applied: site/dspace-config/submission-forms.xml", result.stdout)

    def test_bad_values_stop_the_start(self):
        for value, message in (("missing", "missing.xml does not exist"), ("../x", "is not a vocabulary name"),
                               ("a|b", "is not a vocabulary name")):
            with self.subTest(value=value):
                result = self.run_script(value)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(message, result.stderr)
                self.assertEqual(self.form(), STOCK_FORM)

    def test_works_without_site(self):
        shutil.rmtree(self.site)
        result = self.run_script("dyscypliny")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("not mounted", result.stdout)
        self.assertEqual(self.vocabularies(), ["dyscypliny", "dyscypliny"])


class FilesTest(unittest.TestCase):
    def test_new_installation_gets_dyscypliny(self):
        self.assertRegex(read(".env.example"), r"(?m)^SUBJECT_VOCABULARY=dyscypliny$")

    def test_translations(self):
        # Angular (built in) and dspace-plain (site/i18n, "plain:" = plain's own key)
        for lang in ("pl", "en"):
            overrides = read("images", "frontend", "i18n", "{}.overrides.json5".format(lang))
            for key in ("menu.section.browse_global_by_dyscypliny", "browse.metadata.dyscypliny",
                        "browse.metadata.dyscypliny.breadcrumbs", "browse.metadata.dyscypliny.tree.description",
                        "browse.comcol.by.dyscypliny", "vocabulary-treeview.tree.description.dyscypliny"):
                self.assertIn('"{}":'.format(key), overrides)
            site = json.loads(read("site.example", "i18n", "{}.json".format(lang)))
            example = json.loads(read("site.example", "i18n", "{}.json.example".format(lang)))
            self.assertIn("plain:browse.by.dyscypliny", site)
            self.assertLessEqual(site.items(), example.items())


@unittest.skipUnless(compose_available(), "docker compose is not available")
class ComposeConfigTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.tmp)
        for name in ("docker-compose.yml", "frontend-choice.yml"):
            shutil.copy(os.path.join(REPO, name), self.tmp)
        self.env_file = os.path.join(self.tmp, ".env")
        with open(self.env_file, "w", encoding="utf-8") as fh:
            fh.write("")

    def services(self, **variables):
        env = {k: v for k, v in os.environ.items()
               if not k.startswith("COMPOSE_") and k not in ("SUBJECT_VOCABULARY", "DSPACE_VOCABULARIES_0_VOCABULARY")}
        env.update(BASE_ENV)
        env.update(variables)
        result = subprocess.run(
            ["docker", "compose", "--project-directory", self.tmp, "--env-file", self.env_file,
             "-f", os.path.join(self.tmp, "docker-compose.yml"), "config", "--format", "json"],
            capture_output=True, text=True, env=env, timeout=120,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)["services"]

    def test_unset_is_srsc(self):
        services = self.services()
        for name in ("backend", "cron"):
            self.assertEqual(services[name]["environment"]["SUBJECT_VOCABULARY"], "srsc")
        self.assertEqual(services["frontend"]["environment"]["DSPACE_VOCABULARIES_0_VOCABULARY"], "srsc")

    def test_frontend_follows_the_backend(self):
        services = self.services(SUBJECT_VOCABULARY="dyscypliny")
        for name in ("backend", "cron"):
            self.assertEqual(services[name]["environment"]["SUBJECT_VOCABULARY"], "dyscypliny")
        self.assertEqual(services["frontend"]["environment"]["DSPACE_VOCABULARIES_0_VOCABULARY"], "dyscypliny")

    def test_explicit_ui_setting_wins(self):
        services = self.services(SUBJECT_VOCABULARY="dyscypliny", DSPACE_VOCABULARIES_0_VOCABULARY="nsi")
        self.assertEqual(services["frontend"]["environment"]["DSPACE_VOCABULARIES_0_VOCABULARY"], "nsi")


if __name__ == "__main__":
    unittest.main()
