#!/usr/bin/env python3
"""Live test of hiding a file (docs/configuration.md#text-of-files-that-are-not-public).

On a running local stack (docker compose, this directory) with
TEXT_EXTRACTION_PUBLIC_ONLY=true it creates a test community, collection and
item (a PDF with a unique word + a cover uploaded into THUMBNAIL by hand),
runs filter-media, then does what an editor does through the REST API:

1. public PDF: anonymous search by the word finds the item and highlights the
   word; thumbnail and cover are public;
2. Anonymous READ of the PDF removed, derivative-access run: no TEXT, the
   generated thumbnail is not public, the cover still is, the word finds
   nothing and is gone from the indexed full text (so no hit highlighting can
   quote it), the old TEXT is not served, filter-media does not extract it
   again; then an embargo (READ from 2099) keeps it hidden the same way;
3. the PDF public again, derivative-access + filter-media run: the thumbnail
   is public again, TEXT is back, the word finds the item.

With --text-public the stack is expected to run with
core.authorization.restricted-bundle=LICENSE,SWORD (TEXT public, as on APOŻ):
then step 1 also checks that anonymous visitors can download the TEXT, and
step 2 that they no longer can.

Never run it against a production site: it creates test content and logs in
as the administrator. Usage:
  python3 scripts/derivative-access-test.py http://localhost:8091 admin@example.org PASSWORD [--text-public]
"""

import http.cookiejar
import json
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
import uuid

FAILED = []


def check(ok, what):
    print(("  ok   " if ok else "  FAIL ") + what)
    if not ok:
        FAILED.append(what)


def compose(service, *cmd, stdin=None):
    """Run a command in a stack container; its output, or SystemExit on failure."""
    proc = subprocess.run(["docker", "compose", "exec", "-T", service, *cmd], input=stdin,
                          capture_output=True, text=True)
    if proc.returncode != 0:
        print(proc.stdout[-3000:], proc.stderr[-3000:])
        raise SystemExit(f"failed: {service} {' '.join(cmd)}")
    return proc.stdout


def dspace(*args):
    # The cron container: same image as the backend, with the .env settings.
    return compose("cron", "/dspace/bin/dspace", *args)


class Rest:
    def __init__(self, base):
        self.base = base.rstrip("/") + "/server/api"
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))
        self.token = None
        self.csrf = None

    def request(self, method, path, data=None, content_type=None, auth=True):
        url = path if path.startswith("http") else self.base + path
        headers = {"Accept": "application/json"}
        if content_type:
            headers["Content-Type"] = content_type
        if auth and self.token:
            headers["Authorization"] = self.token
        if self.csrf:
            headers["X-XSRF-TOKEN"] = self.csrf
        body = data.encode() if isinstance(data, str) else data
        req = urllib.request.Request(url, data=body, method=method, headers=headers)
        try:
            with self.opener.open(req) as resp:
                self._csrf_from(resp)
                raw = resp.read()
                return resp.status, (json.loads(raw) if raw and b"{" in raw[:1] else raw)
        except urllib.error.HTTPError as err:
            self._csrf_from(err)
            return err.code, err.read()

    def _csrf_from(self, resp):
        token = resp.headers.get("DSPACE-XSRF-TOKEN")
        if token:
            self.csrf = token

    def login(self, email, password):
        self.request("GET", "/security/csrf", auth=False)
        form = urllib.parse.urlencode({"user": email, "password": password})
        req = urllib.request.Request(self.base + "/authn/login", data=form.encode(), method="POST",
                                     headers={"Content-Type": "application/x-www-form-urlencoded",
                                              "X-XSRF-TOKEN": self.csrf})
        with self.opener.open(req) as resp:
            self._csrf_from(resp)
            self.token = resp.headers["Authorization"]


def anon_status(base, url):
    req = urllib.request.Request(url, method="GET")
    try:
        with urllib.request.urlopen(req) as resp:
            resp.read()
            return resp.status
    except urllib.error.HTTPError as err:
        return err.code


def anon_search(base, word):
    q = urllib.parse.urlencode({"query": word, "dsoType": "ITEM", "hitHighlights": "true"})
    with urllib.request.urlopen(base.rstrip("/") + "/server/api/discover/search/objects?" + q) as resp:
        data = json.load(resp)
    objs = data["_embedded"]["searchResult"]["_embedded"]["objects"]
    highlights = json.dumps([o.get("hitHighlights") for o in objs])
    return [o["_embedded"]["indexableObject"]["uuid"] for o in objs], highlights


def solr_fulltext_hits(word):
    """Items whose indexed full text (stored, so any hit highlighting could quote it) has the word."""
    out = compose("cron", "curl", "-s", "http://solr:8983/solr/search/select?wt=json&fl=search.resourceid&q="
                  + urllib.parse.quote("fulltext:" + word))
    return [d["search.resourceid"] for d in json.loads(out)["response"]["docs"]]


def minimal_pdf(text):
    """A one-page PDF whose text layer is `text` (Helvetica)."""
    stream = f"BT /F1 18 Tf 72 720 Td ({text}) Tj ET".encode()
    objs = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R"
        b" /Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for i, obj in enumerate(objs, 1):
        offsets.append(len(out))
        out += b"%d 0 obj\n" % i + obj + b"\nendobj\n"
    xref = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1)
    for off in offsets:
        out += b"%010d 00000 n \n" % off
    out += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, xref)
    return bytes(out)


def bitstreams(rest, item_uuid):
    """{bundle name: [bitstream json, ...]} of an item."""
    status, data = rest.request("GET", f"/core/items/{item_uuid}/bundles?embed=bitstreams&size=50")
    assert status == 200, status
    out = {}
    for bundle in data["_embedded"]["bundles"]:
        out[bundle["name"]] = bundle["_embedded"]["bitstreams"]["_embedded"]["bitstreams"]
    return out


def content_url(bs):
    return bs["_links"]["content"]["href"]


def sync(label):
    out = dspace("dsrun", "pl.iplweb.dspace.mediafilter.DerivativeAccessSync")
    print("  [derivative-access " + label + "] " + " | ".join(
        line for line in out.splitlines() if line.startswith("derivative-access:")))
    return out


def main():
    if len(sys.argv) < 4:
        raise SystemExit(__doc__)
    base, email, password = sys.argv[1:4]
    text_public = "--text-public" in sys.argv[4:]
    word = "zyzzyx" + uuid.uuid4().hex[:8]
    pdf_name = f"artykul-{word[-8:]}.pdf"
    rest = Rest(base)
    rest.login(email, password)

    print("Setup: community, collection, item (SAF), filter-media")
    structure = """<import_structure><community><name>derivative-access test</name>
<collection><name>derivative-access test</name></collection></community></import_structure>"""
    compose("cron", "sh", "-c", "mkdir -p /tmp/da && cat > /tmp/da/in.xml", stdin=structure)
    dspace("structure-builder", "-f", "/tmp/da/in.xml", "-o", "/tmp/da/out.xml", "-e", email)
    out_xml = compose("cron", "cat", "/tmp/da/out.xml")
    coll_handle = out_xml.split("<collection identifier=\"")[1].split("\"")[0]
    pdf_b64 = __import__("base64").b64encode(minimal_pdf(f"Tajny tekst {word} tylko w PDF")).decode()
    dc = f"""<dublin_core><dcvalue element="title" qualifier="none">Test ukrywania {word[-8:]}</dcvalue>
<dcvalue element="date" qualifier="issued">2026</dcvalue></dublin_core>"""
    contents = (f"{pdf_name}\tbundle:ORIGINAL\n"
                "okladka.jpg\tbundle:THUMBNAIL\tdescription:Okładka (od Wydawnictwa)\n")
    compose("cron", "sh", "-c",
            "set -e; d=/tmp/da/saf/item_000; rm -rf /tmp/da/saf /tmp/da/map; mkdir -p $d; cd $d;"
            f" cat > dublin_core.xml; printf '%s' '{contents}' > contents;"
            f" echo {pdf_b64} | base64 -d > {pdf_name};"
            " convert -size 60x80 xc:navy okladka.jpg;"
            # A second item: one run must handle several items (a commit per
            # item used to break the next one, LazyInitializationException).
            " cp -r $d /tmp/da/saf/item_001", stdin=dc)
    dspace("import", "-a", "-e", email, "-c", coll_handle, "-s", "/tmp/da/saf", "-m", "/tmp/da/map")
    mapping = dict(line.split() for line in compose("cron", "cat", "/tmp/da/map").splitlines() if line.strip())
    handle, handle2 = mapping["item_000"], mapping["item_001"]
    dspace("filter-media", "-i", handle)
    dspace("filter-media", "-i", handle2)
    status, item = rest.request("GET", "/pid/find?id=" + urllib.parse.quote(handle))
    item_uuid = item["uuid"]
    print(f"  item {handle} ({item_uuid}), word {word}")

    files = bitstreams(rest, item_uuid)
    pdf = files["ORIGINAL"][0]
    thumbs = {b["name"]: b for b in files.get("THUMBNAIL", [])}
    generated = thumbs.get(pdf_name + ".jpg")
    cover = thumbs.get("okladka.jpg")
    text = [b for b in files.get("TEXT", []) if b["name"] == pdf_name + ".txt"]

    print("1. public PDF")
    check(generated is not None and cover is not None, "generated thumbnail and cover in THUMBNAIL")
    check(len(text) == 1, "TEXT extracted")
    found, highlights = anon_search(base, word)
    check(item_uuid in found, "anonymous search by the word finds the item")
    check(item_uuid in solr_fulltext_hits(word), "the word is in the item's indexed full text (Solr)")
    if any(h is not None for h in json.loads(highlights)):
        check(word[:6] in highlights, "hit highlighting quotes the word")
    check(anon_status(base, content_url(generated)) == 200, "generated thumbnail public")
    check(anon_status(base, content_url(cover)) == 200, "cover public")
    text_url = content_url(text[0]) if text else None
    if text_public and text_url:
        check(anon_status(base, text_url) == 200, "TEXT downloadable by anonymous (restricted-bundle without TEXT)")

    print("2. editor hides the PDF (Anonymous READ removed)")
    status, data = rest.request("GET", "/authz/resourcepolicies/search/resource?uuid=" + pdf["uuid"]
                                + "&embed=group&size=50")
    anon_policies = [p for p in data["_embedded"]["resourcepolicies"]
                     if p["action"] == "READ" and p.get("_embedded", {}).get("group", {}).get("name") == "Anonymous"]
    check(len(anon_policies) == 1, "PDF had one Anonymous READ policy")
    anon_group = anon_policies[0]["_embedded"]["group"]["id"]
    for p in anon_policies:
        status, _ = rest.request("DELETE", f"/authz/resourcepolicies/{p['id']}")
        check(status == 204, "policy deleted")
    check(anon_status(base, content_url(pdf)) in (401, 403), "PDF no longer public")
    status, item2 = rest.request("GET", "/pid/find?id=" + urllib.parse.quote(handle2))
    pdf2 = bitstreams(rest, item2["uuid"])["ORIGINAL"][0]
    status, data = rest.request("GET", "/authz/resourcepolicies/search/resource?uuid=" + pdf2["uuid"]
                                + "&embed=group&size=50")
    for p in data["_embedded"]["resourcepolicies"]:
        if p["action"] == "READ" and p.get("_embedded", {}).get("group", {}).get("name") == "Anonymous":
            rest.request("DELETE", f"/authz/resourcepolicies/{p['id']}")
    out = sync("hide")
    check("removed text" in out, "derivative-access removed the text")
    check("2 changed" in out and "Exception" not in out, "one run changed both hidden items")
    files2 = bitstreams(rest, item2["uuid"])
    check(not [b for b in files2.get("TEXT", []) if b["name"] == pdf_name + ".txt"], "no TEXT of the second PDF")
    files = bitstreams(rest, item_uuid)
    check(not [b for b in files.get("TEXT", []) if b["name"] == pdf_name + ".txt"], "no TEXT of the PDF")
    thumbs = {b["name"]: b for b in files.get("THUMBNAIL", [])}
    check(anon_status(base, content_url(thumbs[pdf_name + ".jpg"])) in (401, 403), "generated thumbnail not public")
    check(anon_status(base, content_url(thumbs["okladka.jpg"])) == 200, "cover still public")
    if text_url:
        check(anon_status(base, text_url) in (401, 403, 404), "old TEXT not served to anonymous")
    found, highlights = anon_search(base, word)
    check(item_uuid not in found, "anonymous search by the word does not find the item")
    check(word[:6] not in highlights, "no hit highlighting of the word")
    check(item_uuid not in solr_fulltext_hits(word),
          "the word is gone from the item's indexed full text (nothing left to highlight)")
    out = sync("again")
    check("0 changed" in out, "a second run changes nothing")
    out = dspace("filter-media", "-i", handle)
    check("because it is not public" in out, "filter-media skips the hidden PDF")
    files = bitstreams(rest, item_uuid)
    check(not [b for b in files.get("TEXT", []) if b["name"] == pdf_name + ".txt"],
          "filter-media did not extract the hidden PDF again")

    print("2b. editor sets an embargo (Anonymous READ from a future date)")
    embargo = {"name": None, "description": None, "policyType": "TYPE_CUSTOM", "action": "READ",
               "startDate": "2099-01-01", "endDate": None}
    status, created = rest.request("POST", f"/authz/resourcepolicies?resource={pdf['uuid']}&group={anon_group}",
                                   json.dumps(embargo), "application/json")
    check(status == 201, "embargoed Anonymous READ added")
    out = sync("embargo")
    files = bitstreams(rest, item_uuid)
    thumbs = {b["name"]: b for b in files.get("THUMBNAIL", [])}
    check(anon_status(base, content_url(thumbs[pdf_name + ".jpg"])) in (401, 403),
          "thumbnail under embargo too (policy copied with its date)")
    out = dspace("filter-media", "-i", handle)
    check("because it is not public" in out, "filter-media skips the embargoed PDF")
    status, _ = rest.request("DELETE", f"/authz/resourcepolicies/{created['id']}")
    check(status == 204, "embargo policy deleted")

    print("3. editor makes the PDF public again")
    status, _ = rest.request("POST", f"/authz/resourcepolicies?resource={pdf['uuid']}&group={anon_group}",
                             json.dumps({"name": None, "description": None, "policyType": "TYPE_CUSTOM",
                                         "action": "READ", "startDate": None, "endDate": None}),
                             "application/json")
    check(status == 201, "Anonymous READ added back")
    sync("public")
    files = bitstreams(rest, item_uuid)
    thumbs = {b["name"]: b for b in files.get("THUMBNAIL", [])}
    check(anon_status(base, content_url(thumbs[pdf_name + ".jpg"])) == 200, "generated thumbnail public again")
    dspace("filter-media", "-i", handle)
    files = bitstreams(rest, item_uuid)
    check(len([b for b in files.get("TEXT", []) if b["name"] == pdf_name + ".txt"]) == 1,
          "filter-media extracted the text again")
    found, highlights = anon_search(base, word)
    check(item_uuid in found, "anonymous search by the word finds the item again")

    print("FAILED: " + "; ".join(FAILED) if FAILED else "all checks passed")
    sys.exit(1 if FAILED else 0)


if __name__ == "__main__":
    main()
