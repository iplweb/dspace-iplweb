"""Fields for published works in the stock submission form (docs/site.md#submission-forms-fields-for-published-works).

images/backend/patch-submission-forms.sh edits upstream's submission-forms.xml
at build time. These tests check, without the DSpace sources:

- the rows the script inserts are well-formed, in the order of
  submission-forms.dtd, without type-bind, and the same XML as in docs/site.md
  (installations with their own form copy it from there);
- every label, hint and "required" message of the forms of the default
  submission, and every displayed value of their value pairs, has its Polish
  translation (both UIs translate form texts with the text as the key). The
  texts, as REST serves them, are listed in submission-form-texts.json.

With DSPACE_SOURCE set to a DSpace 10.2 source tree (git checkout of tag
dspace-10.2), they also run the script on the real file and check that the list of texts
is the patched file's:

DSPACE_SOURCE=~/src/DSpace python3 -m unittest discover -s tests
"""

import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest
import xml.etree.ElementTree as ET

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPT = os.path.join(REPO, "images", "backend", "patch-submission-forms.sh")

# submission-forms.dtd: <!ELEMENT field (dc-schema, dc-element, dc-qualifier?, language?,
# repeatable?, label, style?, type-bind?, input-type, hint, required?, regex?, ...)>
FIELD_ORDER = ["dc-schema", "dc-element", "dc-qualifier", "language", "repeatable", "label", "style",
               "type-bind", "input-type", "hint", "required", "regex", "vocabulary", "visibility", "readonly"]

ADDED = ["dc.contributor.editor", "dc.relation.ispartof", "oaire.citation.volume", "oaire.citation.issue",
         "oaire.citation.startPage", "oaire.citation.endPage", "dc.rights", "dc.rights.uri"]

# traditionalpageone after the script (upstream's 10.2 fields plus ours).
PAGE_ONE = [
    "dc.contributor.author", "dc.contributor.editor", "dc.title", "dc.title.alternative", "dc.date.issued",
    "dc.publisher", "dc.identifier.citation", "dc.relation.ispartof", "oaire.citation.volume",
    "oaire.citation.issue", "oaire.citation.startPage", "oaire.citation.endPage",
    "dc.relation.ispartofseries", "dc.identifier", "dc.type", "dc.language.iso",
]

# The licence row the script puts at the end of traditionalpagetwo.
LICENCE_ROW = ["dc.rights", "dc.rights.uri"]


# The forms of the "traditional" submission (item-submission.xml): its two
# describe steps and the file form of the upload step (spring config of the
# upload step: metadata="bitstream-metadata").
DEFAULT_FORMS = ["traditionalpageone", "traditionalpagetwo", "bitstream-metadata"]

# The same in Polish: acronyms, and words Polish uses as they are.
SAME_IN_POLISH = {"Audio", "BPP", "DOI", "ISBN", "ISMN", "ISSN", "Preprint", "URI"}

TEXTS = os.path.join(REPO, "tests", "submission-form-texts.json")


def read(*parts):
    with open(os.path.join(REPO, *parts), encoding="utf-8") as fh:
        return fh.read()


def inserted_blocks():
    """The rows of each `cat > "$row" <<EOF` here-document, without its comment line."""
    blocks = re.findall(r'cat > "\$row" <<EOF\n(.*?)\nEOF\n', read("images", "backend", "patch-submission-forms.sh"),
                        re.S)
    return ["\n".join(line for line in b.splitlines() if not line.lstrip().startswith("<!--")) for b in blocks]


def json5_strings(text):
    """The "key": "value" entries of a json5 file with one entry per line."""
    return {json.loads('"{}"'.format(k)): json.loads('"{}"'.format(v)) for k, v in re.findall(
        r'^\s*"((?:[^"\\]|\\.)+)"\s*:\s*"((?:[^"\\]|\\.)*)"\s*,?\s*$', text, re.M)}


def form_texts(root):
    """{group: [text, ...]} of the default forms, as REST serves them.

    DCInputsReader.getValue trims each text (inner line breaks stay); the
    value pairs are those the forms' fields use. A "series" or "name" field
    whose label is "a/b" also shows "a" and "b" as the labels of its two
    boxes (Angular's ConcatFieldParser splits the label at "/").
    """
    out, pairs = {}, []
    for name in DEFAULT_FORMS:
        texts = out.setdefault("form " + name, [])
        for field in root.find("form-definitions/form[@name='{}']".format(name)).iter("field"):
            for tag in ("label", "hint", "required"):
                text = (field.findtext(tag) or "").strip()
                if text and text not in texts:
                    texts.append(text)
            parts = (field.findtext("label") or "").strip().split("/")
            if field.findtext("input-type") in ("series", "name") and len(parts) == 2:
                texts.extend(p for p in parts if p and p not in texts)
            vp = field.find("input-type").get("value-pairs-name")
            if vp and vp not in pairs:
                pairs.append(vp)
    for vp in pairs:
        out["value-pairs " + vp] = [p.findtext("displayed-value").strip() for p in root.find(
            "form-value-pairs/value-pairs[@value-pairs-name='{}']".format(vp)).findall("pair")]
    return out


def key(field):
    parts = [field.findtext("dc-schema"), field.findtext("dc-element"), field.findtext("dc-qualifier")]
    return ".".join(p for p in parts if p)


class InsertedRowsTest(unittest.TestCase):
    def setUp(self):
        self.blocks = inserted_blocks()
        self.fields = [f for b in self.blocks for f in ET.fromstring("<rows>" + b + "</rows>").iter("field")]

    def test_the_fields(self):
        self.assertEqual(len(self.blocks), 3)
        self.assertEqual([key(f) for f in self.fields], ADDED)

    def test_dtd_order_no_type_bind(self):
        for field in self.fields:
            tags = [child.tag for child in field]
            self.assertEqual(tags, sorted(tags, key=FIELD_ORDER.index), key(field))
            self.assertIsNone(field.find("type-bind"), key(field))
            self.assertFalse(field.findtext("required"), key(field))

    def test_editor_like_author(self):
        editor = self.fields[0]
        self.assertEqual(editor.findtext("repeatable"), "true")
        self.assertEqual(editor.findtext("input-type"), "onebox")
        self.assertIn("grep -A3 -x '                    <dc-qualifier>author</dc-qualifier>'", read(
            "images", "backend", "patch-submission-forms.sh"))

    def test_licence_one_row(self):
        row = ET.fromstring("<rows>" + self.blocks[2] + "</rows>").findall("row")
        self.assertEqual([[key(f) for f in r.findall("field")] for r in row], [LICENCE_ROW])
        for field in self.fields[-2:]:
            self.assertEqual(field.findtext("repeatable"), "false")
            self.assertEqual(field.findtext("input-type"), "onebox")

    def test_same_xml_in_docs(self):
        docs = read("docs", "site.md")
        for block in self.blocks:
            self.assertIn(block, docs)

    def test_polish_labels_and_hints(self):
        overrides = json5_strings(read("images", "frontend", "i18n", "pl.overrides.json5"))
        for field in self.fields:
            for tag in ("label", "hint"):
                text = field.findtext(tag)
                self.assertTrue(text)
                self.assertIn(text, overrides, "{} of {}".format(tag, key(field)))
        # forms copied out of the 0.2.0 image
        self.assertEqual(overrides["Journal"], "Czasopismo")


class PolishFormTextsTest(unittest.TestCase):
    def setUp(self):
        with open(TEXTS, encoding="utf-8") as fh:
            self.texts = json.load(fh)
        self.overrides = json5_strings(read("images", "frontend", "i18n", "pl.overrides.json5"))

    def test_groups(self):
        self.assertEqual(list(self.texts), ["form " + f for f in DEFAULT_FORMS] + [
            "value-pairs common_identifiers", "value-pairs common_types", "value-pairs common_iso_languages",
            "value-pairs audio_video_media_type"])
        for block, form in zip(inserted_blocks(), ["traditionalpageone", "traditionalpageone", "traditionalpagetwo"]):
            for field in ET.fromstring("<rows>" + block + "</rows>").iter("field"):
                self.assertIn(field.findtext("label"), self.texts["form " + form])

    def test_every_text_in_polish(self):
        for group, texts in self.texts.items():
            for text in texts:
                if text in SAME_IN_POLISH:
                    self.assertNotIn(text, self.overrides, "needs no entry")
                    continue
                self.assertIn(text, self.overrides, "{}: {!r}".format(group, text))
                self.assertNotEqual(self.overrides[text], text, "{}: {!r}".format(group, text))
        # the language hint names two entries of the list
        hint = [t for t in self.texts["form traditionalpageone"] if t.startswith("Select the language")][0]
        for entry in ("(Other)", "N/A"):
            self.assertIn("„{}”".format(self.overrides[entry]), self.overrides[hint])


@unittest.skipUnless(os.environ.get("DSPACE_SOURCE"), "DSPACE_SOURCE (DSpace 10.2 sources) not set")
@unittest.skipUnless(shutil.which("bash") and shutil.which("xmllint"), "bash or xmllint not available")
class RealFormTest(unittest.TestCase):
    def setUp(self):
        config = os.path.join(os.environ["DSPACE_SOURCE"], "dspace", "config")
        self.tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.tmp)
        self.config = os.path.join(self.tmp, "config")
        os.makedirs(self.config)
        for name in ("submission-forms.xml", "submission-forms.dtd", "dspace.cfg"):
            shutil.copy(os.path.join(config, name), self.config)
        shutil.copytree(os.path.join(config, "registries"), os.path.join(self.config, "registries"))
        self.forms = os.path.join(self.config, "submission-forms.xml")

    def run_script(self):
        return subprocess.run(["bash", SCRIPT, self.config], capture_output=True, text=True, timeout=60)

    def test_patch(self):
        with open(self.forms, encoding="utf-8") as fh:
            before = fh.read()
        result = self.run_script()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("no new error against submission-forms.dtd", result.stdout)
        root = ET.parse(self.forms).getroot()
        page_one = root.find("form-definitions/form[@name='traditionalpageone']")
        self.assertEqual([key(f) for f in page_one.iter("field")], PAGE_ONE)
        rows = [[key(f) for f in row.findall("field")] for row in page_one.findall("row")]
        self.assertIn(["oaire.citation.volume", "oaire.citation.issue"], rows)
        self.assertIn(["oaire.citation.startPage", "oaire.citation.endPage"], rows)
        pairs = [p.findtext("stored-value") for p in root.find(
            "form-value-pairs/value-pairs[@value-pairs-name='common_identifiers']").findall("pair")]
        self.assertEqual(pairs[-2:], ["doi", "bpp"])
        page_two = root.find("form-definitions/form[@name='traditionalpagetwo']")
        self.assertEqual([[key(f) for f in row.findall("field")] for row in page_two.findall("row")][-1], LICENCE_ROW)
        # other forms untouched
        original = ET.fromstring(before.encode("utf-8"))
        for form in original.find("form-definitions"):
            if form.get("name") not in ("traditionalpageone", "traditionalpagetwo"):
                patched = root.find("form-definitions/form[@name='{}']".format(form.get("name")))
                self.assertEqual(ET.tostring(patched), ET.tostring(form), form.get("name"))

    def test_form_texts_list(self):
        self.assertEqual(self.run_script().returncode, 0)
        with open(TEXTS, encoding="utf-8") as fh:
            self.assertEqual(form_texts(ET.parse(self.forms).getroot()), json.load(fh))

    def test_second_run_fails(self):
        self.assertEqual(self.run_script().returncode, 0)
        result = self.run_script()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("patch-submission-forms:", result.stderr)

    def test_missing_registry_field_fails(self):
        path = os.path.join(self.config, "registries", "openaire4-types.xml")
        with open(path, encoding="utf-8") as fh:
            text = fh.read()
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(text.replace("<qualifier>startPage</qualifier>", "<qualifier>firstPage</qualifier>"))
        result = self.run_script()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("oaire.citation.startPage is defined 0 time(s)", result.stderr)


if __name__ == "__main__":
    unittest.main()
