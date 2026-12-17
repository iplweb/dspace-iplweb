"""SUBJECT_DBN: the National Library of Poland's descriptors (docs/site.md#descriptors-of-the-national-library-dbn).

- apply-site.sh adds dc.subject.dbn (vocabulary dbn, closed) right after the
  subject keywords of the two forms, on top of SUBJECT_VOCABULARY, keeps the
  installation's own form, takes it away when the setting goes and registers
  the authority source DbnAuthority (searched by test/DbnIndexTest.java at
  image build);
- the field is in the registry the stack loads;
- scripts/dbn-vocabulary.py builds the descriptors file (DbnIndex's TSV) from
  harvested records, without deleted ones or ones marked for deletion.

python3 -m unittest discover -s tests
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET

from test_subject_vocabulary import APPLY_SITE, REPO, STOCK_FORM, VOCABULARY, read

SCRIPT = os.path.join(REPO, "scripts", "dbn-vocabulary.py")
# upstream's openairePublicationPagetwoForm also has commented-out subject
# fields with a vocabulary (datacite.subject.fos), and other forms may have
# qualified subject fields
FORM = STOCK_FORM.replace("""        </form>
        <form name="openairePublicationPagetwoForm">""", """            <row>
                <field>
                    <dc-schema>dc</dc-schema>
                    <dc-element>subject</dc-element>
                    <dc-qualifier>other</dc-qualifier>
                    <vocabulary>nsi</vocabulary>
                </field>
            </row>
        </form>
        <form name="openairePublicationPagetwoForm">""").replace("""            </row>
        </form>
    </form-definitions>""", """            </row>
            <!-- example for FOS -->
            <!-- <row>
                <field>
                    <dc-schema>datacite</dc-schema>
                    <dc-element>subject</dc-element>
                    <dc-qualifier>fos</dc-qualifier>
                    <vocabulary>fos</vocabulary>
                </field>
            </row> -->
            <!-- one more, on one line -->
        </form>
    </form-definitions>""")
assert FORM.count("<vocabulary>fos</vocabulary>") == 1 and "<dc-qualifier>other<" in FORM
TSV = "a1\tPożarnictwo\tBezpieczeństwo\n"
PLUGIN = "plugin.named.org.dspace.content.authority.ChoiceAuthority = pl.iplweb.dspace.authority.DbnAuthority = dbn"
AUTHORITY_CFG = "# upstream authority.cfg\nplugin.selfnamed.x = y\n"


@unittest.skipUnless(shutil.which("bash") and shutil.which("awk"), "bash or awk is not available")
class ApplySiteTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.tmp)
        self.dspace = os.path.join(self.tmp, "dspace")
        self.site = os.path.join(self.tmp, "site")
        self.write(self.dspace, "config/submission-forms.xml", FORM)
        self.write(self.dspace, "config/modules/authority.cfg", AUTHORITY_CFG)
        for name in ("srsc", "dyscypliny"):
            self.write(self.dspace, "config/controlled-vocabularies/{}.xml".format(name), VOCABULARY)
        self.write(self.dspace, "config/dbn/dbn.tsv", TSV)
        os.makedirs(self.site)

    def write(self, base, rel, text):
        path = os.path.join(base, rel)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(text)

    def run_script(self, **variables):
        env = {"PATH": os.environ["PATH"], "APPLY_SITE_DSPACE_DIR": self.dspace, "SITE_MOUNT": self.site}
        env.update(variables)
        return subprocess.run(["bash", APPLY_SITE], capture_output=True, text=True, env=env, timeout=60)

    def file(self, rel):
        with open(os.path.join(self.dspace, rel), encoding="utf-8") as fh:
            return fh.read()

    def subject_fields(self, form_name):
        form = ET.fromstring(self.file("config/submission-forms.xml")).find(
            ".//form[@name='{}']".format(form_name))
        return [(f.findtext("dc-qualifier") or "", f.findtext("vocabulary"), f.find("vocabulary").get("closed"))
                for f in form.iter("field") if f.findtext("dc-element") == "subject"]

    def test_field_after_the_keywords_in_both_forms(self):
        result = self.run_script(SUBJECT_VOCABULARY="dyscypliny", SUBJECT_DBN="true")
        self.assertEqual(result.returncode, 0, result.stderr)
        for form in ("traditionalpagetwo", "openairePublicationPagetwoForm"):
            fields = [f for f in self.subject_fields(form) if f[0] != "other"]
            self.assertEqual(fields, [("", "dyscypliny", None), ("dbn", "dbn", "true")])
        self.assertEqual(self.file("config/submission-forms.xml").count("<dc-qualifier>dbn</dc-qualifier>"), 2)
        self.assertIn("SUBJECT_DBN=true (descriptors field in 2 form(s))", result.stdout)
        self.assertIn("\n" + PLUGIN + "\n", self.file("config/modules/authority.cfg"))
        self.assertIn("SUBJECT_DBN=true (descriptors searched best match first)", result.stdout)
        # the next start applies it once more, not twice
        self.assertEqual(self.run_script(SUBJECT_VOCABULARY="dyscypliny", SUBJECT_DBN="true").returncode, 0)
        self.assertEqual(len(self.subject_fields("traditionalpagetwo")), 3)
        self.assertEqual(self.file("config/modules/authority.cfg").count("DbnAuthority"), 1)
        # setting removed: the form and authority.cfg as before
        self.assertEqual(self.run_script(SUBJECT_VOCABULARY="dyscypliny").returncode, 0)
        self.assertEqual(self.subject_fields("traditionalpagetwo"), [("", "dyscypliny", None), ("other", "nsi", None)])
        self.assertEqual(self.file("config/modules/authority.cfg"), AUTHORITY_CFG)

    def test_with_upstream_vocabulary_and_author_keys(self):
        result = self.run_script(SUBJECT_DBN="yes", AUTHOR_AUTHORITY_KEYS="true")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.subject_fields("traditionalpagetwo"),
                         [("", "srsc", None), ("dbn", "dbn", "true"), ("other", "nsi", None)])
        cfg = self.file("config/modules/authority.cfg")
        self.assertIn(PLUGIN, cfg)
        self.assertIn("authority.controlled.dc.contributor.author = true", cfg)
        self.assertEqual(cfg.count("DbnAuthority"), 1)

    def test_off_by_default(self):
        for value in (None, "", "false", "off"):
            with self.subTest(value=value):
                result = self.run_script(**({} if value is None else {"SUBJECT_DBN": value}))
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(self.file("config/submission-forms.xml"), FORM)
                self.assertEqual(self.file("config/modules/authority.cfg"), AUTHORITY_CFG)

    def test_bad_value_is_off(self):
        result = self.run_script(SUBJECT_DBN="maybe")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("is not true or false", result.stderr)
        self.assertEqual(self.file("config/submission-forms.xml"), FORM)

    def test_missing_vocabulary_stops_the_start(self):
        os.remove(os.path.join(self.dspace, "config/dbn/dbn.tsv"))
        result = self.run_script(SUBJECT_DBN="true")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("config/dbn/dbn.tsv does not exist", result.stderr)

    def test_vocabulary_from_site(self):
        os.remove(os.path.join(self.dspace, "config/dbn/dbn.tsv"))
        self.write(self.site, "dspace-config/dbn/dbn.tsv", TSV)
        result = self.run_script(SUBJECT_DBN="true")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.subject_fields("traditionalpagetwo")[1], ("dbn", "dbn", "true"))

    def test_own_form_is_left_alone(self):
        own = FORM.replace("srsc", "nsi")
        self.write(self.site, "dspace-config/submission-forms.xml", own)
        result = self.run_script(SUBJECT_DBN="true")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.file("config/submission-forms.xml"), own)
        self.assertIn("SUBJECT_DBN=true not applied to the form", result.stdout)
        self.assertIn(PLUGIN, self.file("config/modules/authority.cfg"))  # the source, for the own form's field


class RegistryTest(unittest.TestCase):
    def test_field_in_the_registry(self):
        root = ET.fromstring(read("images", "backend", "overlay", "dspace", "config", "registries", "iplweb-types.xml"))
        fields = [(t.findtext("schema"), t.findtext("element"), t.findtext("qualifier")) for t in root.iter("dc-type")]
        self.assertIn(("dc", "subject", "dbn"), fields)

    def test_compose_passes_the_setting(self):
        self.assertIn("SUBJECT_DBN: ${SUBJECT_DBN:-false}", read("docker-compose.yml"))


class BuiltInVocabularyTest(unittest.TestCase):
    def test_unique_ids_and_has_the_descriptors(self):
        path = os.path.join(REPO, "images", "backend", "overlay", "dspace", "config", "dbn", "dbn.tsv")
        with open(path, encoding="utf-8") as fh:
            rows = [line.rstrip("\n").split("\t") for line in fh if not line.startswith("#")]
        self.assertGreater(len(rows), 90000)
        for row in rows:
            self.assertGreaterEqual(len(row), 3, row)
            self.assertRegex(row[0], r"^a\d{13}$")  # BN record number
            self.assertTrue(row[1].strip(), row)
        ids = [r[0] for r in rows]
        self.assertEqual(len(ids), len(set(ids)))
        headings = {r[1] for r in rows}
        for heading in ("Ochrona przeciwpożarowa", "Pożarnictwo", "Ratownictwo", "Zarządzanie kryzysowe"):
            self.assertIn(heading, headings)

    def test_old_xml_vocabulary_is_gone(self):
        # DbnAuthority reads config/dbn/dbn.tsv; a dbn.xml among the controlled
        # vocabularies would register a second plugin named dbn
        self.assertFalse(os.path.exists(os.path.join(REPO, "images", "backend", "overlay", "dspace", "config",
                                                     "controlled-vocabularies", "dbn.xml")))


class BuildTest(unittest.TestCase):
    RECORDS = [
        {"id": "a0000001000002", "deleted": False, "tag": "150", "heading": "Pożarnictwo",
         "variants": ["Ochrona przeciwpożarowa (organizacja)", ""], "category": "Bezpieczeństwo i wojskowość",
         "type": "temat", "status": "zatwierdzone", "updated": "2024-01-01"},
        {"id": "a0000001000001", "deleted": False, "tag": "150", "heading": "Absorpcja & <sorpcja>",
         "variants": [], "category": "", "type": "temat", "status": "", "updated": "2024-01-01"},
        {"id": "a0000001000003", "deleted": True, "tag": "150", "heading": "Usunięte",
         "variants": [], "category": "", "type": "temat", "status": "zatwierdzone", "updated": "2024-01-01"},
        {"id": "a0000001000004", "deleted": False, "tag": "155", "heading": "Propozycja",
         "variants": [], "category": "", "type": "rodzaj/gatunek", "status": "do usunięcia i zamiana na:", "updated": "2024-01-01"},
        {"id": "a0000001000005", "deleted": False, "tag": "155", "heading": "Zmienione",
         "variants": [], "category": "", "type": "rodzaj/gatunek", "status": "zmienione z:", "updated": "2024-01-01"},
        # the same record harvested twice: the newer one wins
        {"id": "a0000001000002", "deleted": False, "tag": "150", "heading": "Pożarnictwo (stare)",
         "variants": [], "category": "", "type": "temat", "status": "zatwierdzone", "updated": "2023-01-01"},
    ]

    def test_build(self):
        tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, tmp)
        with open(os.path.join(tmp, "unknown-0.jsonl"), "w", encoding="utf-8") as fh:
            fh.writelines(json.dumps(r, ensure_ascii=False) + "\n" for r in self.RECORDS)
        out = os.path.join(tmp, "dbn.tsv")
        result = subprocess.run([sys.executable, "-I", SCRIPT, "build", "--cache", tmp, "--kinds", "unknown",
                                 "-o", out], capture_output=True, text=True, timeout=60)
        self.assertEqual(result.returncode, 0, result.stderr)
        with open(out, encoding="utf-8") as fh:
            lines = fh.read().splitlines()
        self.assertTrue(lines[0].startswith("# Deskryptory Biblioteki Narodowej"))
        self.assertIn("CC0 1.0", "\n".join(lines))
        rows = [line.split("\t") for line in lines if not line.startswith("#")]
        self.assertEqual(rows, [
            ["a0000001000001", "Absorpcja & <sorpcja>", ""],
            ["a0000001000002", "Pożarnictwo", "Bezpieczeństwo i wojskowość", "Ochrona przeciwpożarowa (organizacja)"],
            ["a0000001000005", "Zmienione", ""],
        ])
        self.assertIn("3 descriptors", result.stdout)

    def test_no_tabs_or_line_breaks_inside_a_field(self):
        tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, tmp)
        record = dict(self.RECORDS[0], heading="Po\tżar\nnictwo", variants=["A\tB", "Po żar nictwo"])
        with open(os.path.join(tmp, "unknown-0.jsonl"), "w", encoding="utf-8") as fh:
            fh.write(json.dumps(record, ensure_ascii=False) + "\n")
        out = os.path.join(tmp, "dbn.tsv")
        subprocess.run([sys.executable, "-I", SCRIPT, "build", "--cache", tmp, "-o", out], check=True,
                       capture_output=True, timeout=60)
        with open(out, encoding="utf-8") as fh:
            rows = [line.rstrip("\n").split("\t") for line in fh if not line.startswith("#")]
        # the variant equal to the heading is dropped
        self.assertEqual(rows, [["a0000001000002", "Po żar nictwo", "Bezpieczeństwo i wojskowość", "A B"]])


if __name__ == "__main__":
    unittest.main()
