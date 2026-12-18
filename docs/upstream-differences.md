# Differences from upstream DSpace (backend)

What the `dspace-backend` image changes compared with the DSpace release it is
built from (`DSpace/DSpace` tag `dspace-10.2`). The `dspace-cron` image is built
on top of it, so the DSpace command line and scheduled tasks have the same
changes. Keep this page current: every new patch, text edit, overlay file or
start-up step of the backend belongs here.

How the image is built (`images/backend/Dockerfile`):

1. the source of the upstream tag is fetched as is (no fork);
2. the [patch files](#1-patches-of-upstream-code) are applied with `git apply`;
3. `overlay/` is copied over the source tree ([new files](#3-new-files-overlay)),
   except its `dspace/config`;
4. the additions `pom.xml` is [edited](#2-edits-made-during-the-build);
5. Maven builds the runnable jar and the installer, then a few checks run on
   the result;
6. the overlay's `dspace/config` is copied over the installer's configuration
   (Maven copies `dspace/config` there unchanged), and a few configuration
   files are [edited in place](#2-edits-made-during-the-build) there. Done after
   the build, so a change to the configuration does not recompile the code.

Every step checks the text it expects and stops the build if upstream changed
it, so nothing drifts silently when the stack moves to a new DSpace release.

Not changed: the database schema (DSpace migrates it itself), the Solr
configsets (the `dspace-solr` image copies them from the same tag), the
assetstore, and every upstream default not listed below. A database and
assetstore of this stack can be run by a standard DSpace 10.2.

## 1. Patches of upstream code

`images/backend/patches/*.patch`, applied in name order. Each one is a fix or
feature that the DSpace release in use does not contain yet: sent upstream as a
pull request, or written to be proposed there (said in the table). The header
of each file says where it comes from. **Remove a patch when
the stack moves to a DSpace release that contains its pull request** (the build
then fails anyway, because `git apply` refuses a patch that is already applied).

| Patch | What | Upstream | Setting (default) |
|---|---|---|---|
| `12987-oai-bitstream-url-type.patch` | OAI-PMH file links can point to the REST API (`/server/api/core/bitstreams/<uuid>/content`) instead of the UI download page | issue [#12987](https://github.com/DSpace/DSpace/issues/12987), [PR 13468](https://github.com/DSpace/DSpace/pull/13468) | `oai.bitstream.url.type` (`ui`, as upstream) |
| `13130-doi-lookup-memory-leak.patch` | DOI lookups no longer keep every looked-up item in memory | issue [#13130](https://github.com/DSpace/DSpace/issues/13130), [PR 13466](https://github.com/DSpace/DSpace/pull/13466) (backport to `dspace-10_x`) | none |
| `10076-readonly-context-get.patch` | GET requests for search, facets, browse and the lists of collections, sub-communities, mapped items, bundles, files and relationships use a read-only `Context` (no Hibernate auto-flush, permission answers cached for the request); code that updates an object later in such a request fails instead of being rolled back | [PR 10076](https://github.com/DSpace/DSpace/pull/10076), approved, not merged | none |
| `12677-securerandom-keys.patch` | keys from `Utils.generateHexKey()` (tokens of registration and password reset e-mails, request-a-copy tokens) come from `SecureRandom` instead of an MD5 of VMID, time, counter and `java.util.Random`; `generateKey()` (internal bitstream ids) uses `ThreadLocalRandom`; same sizes and formats | issue [#12667](https://github.com/DSpace/DSpace/issues/12667), [PR 12677](https://github.com/DSpace/DSpace/pull/12677) (approved, not merged) | none |
| `13469-authn-login-auth-cookie.patch` | `POST /api/authn/login` can also return the auth token in the `Authorization-cookie` ([below](#login-token-in-the-authorization-cookie)) | issue [#13469](https://github.com/DSpace/DSpace/issues/13469), [PR 13470](https://github.com/DSpace/DSpace/pull/13470) | `rest.authn.login.allow-auth-cookie` (`false`) |
| `11521-fold-diacritics-facet-prefix.patch` | facet search and browse "starts with" ignore diacritics, including letters such as `ł`, `ø`, `đ`, `ß`: *lodz* finds *Łódź* ([below](#diacritics-folded-in-facet-search-and-browse)) | issue [#11521](https://github.com/DSpace/DSpace/issues/11521); not yet proposed upstream (no PR) | `discovery.fold-diacritics` (`true`; **differs from upstream**, needs a reindex) |
| `bitstream-inline-mime-case.patch` | the bitstream `Content-Disposition` deny-list (formats never served inline, such as HTML/XML/JavaScript) is matched case-insensitively, so a mixed-case MIME Type cannot bypass it ([below](#bitstream-inline-mime-type-matched-case-insensitively)) | security hardening; not yet proposed upstream (no PR) | none (behaviour only, more restrictive) |
| `hierarchical-ancestors-keyword.patch` | a filter on a node with children of a hierarchical vocabulary (*Dziedzina nauk humanistycznych*, what the hierarchical browse sends) finds the items of every node below it ([below](#hierarchical-browse-of-a-node-with-children)) | bug fix; not yet proposed upstream (no PR) | none (needs a reindex) |
| `browse-authority-ignore.patch` | `discovery.browse.authority.ignore[.<index>] = true` indexes a value browse (such as *author*) by the values only, as its name says, instead of `value###key` and `value###null` ([below](#author-browse-without-authority-keys)) | bug fix; not yet proposed upstream (no PR) | `discovery.browse.authority.ignore` (`false`, as upstream; `AUTHOR_AUTHORITY_KEYS=true` sets it for *author*) |
| `oai-earliest-datestamp-accessioned.patch` | OAI-PMH Identify's `earliestDatestamp` is the earliest `dc.date.available` or `dc.date.accessioned`, not the current time in a repository whose items have no `dc.date.available` (DSpace 7+ sets only `dc.date.accessioned` on deposit) | bug fix; not yet proposed upstream (no PR; related: issue [#13530](https://github.com/DSpace/DSpace/issues/13530)) | none |
| `openaire4-crosswalk.patch` | OAI-PMH `oai_openaire` records valid against the OpenAIRE v4 schema and guidelines: `contributorType` for plain-text contributors, editors as creators of an edited work, own DOI/ISBN as alternate identifiers, ISO 639-3 languages, `oaire:version` ([below](#openaire-v4-records-oai_openaire)) | bug fix; not yet proposed upstream (no PR) | none (**differs from upstream**: the `oai_openaire` records; needs `oai import -c`) |
| `oidc-login-error-redirect.patch` | a failed OIDC login names more reasons on the UI's error page (`/error?status=401&code=oidc.email-missing`, `.account-disabled`, `.registration-disabled`) than upstream's generic one ([below](#failed-oidc-login-on-the-uis-error-page)) | not yet proposed upstream (the redirect itself is upstream's since 10.2, [PR 13514](https://github.com/DSpace/DSpace/pull/13514)) | none |
| `metadata-security-once-per-item.patch` | hidden metadata fields (such as `dc.description.provenance`) are checked once per field and the item edit permission once per item, instead of once per value ([below](#hidden-metadata-checked-once-per-item)) | performance fix; not proposed upstream | none (same output, faster) |

The integration tests of the pull requests stay upstream; the patches carry
only the main code and configuration. The exception is
`11521-fold-diacritics-facet-prefix.patch`, which is not upstream yet and
carries its unit and integration tests, so it can be proposed as it is.
`bitstream-inline-mime-case.patch` is a one-line hardening without its own test
(see the section below). `oidc-login-error-redirect.patch` carries the changes
to the existing `OidcAuthenticationRestControllerIT` and `OidcLoginFilterIT`,
which would otherwise expect the generic reason.

### Login token in the Authorization cookie

**What.** A login through `POST /server/api/authn/login` (password, LDAP)
normally returns the auth token (JWT) only in the `Authorization` response
header. With the patch, a client can add the request parameter
`setCookie=true`; when `rest.authn.login.allow-auth-cookie = true`, the token is
then also sent in the temporary `Authorization-cookie` (HttpOnly, Secure,
SameSite=None, path `/server/api/authn`). That is the same cookie DSpace already
sets after a Shibboleth, ORCID, OIDC or SAML login. The token is still returned
in the header too, so existing clients see no difference.

**Why.** It lets a login page on another host (for example a separate,
faster front end) log the user in with a password and hand the session over
to the Angular UI: the login page sends the credentials with
`setCookie=true`, the browser keeps the cookie, and when the user opens the
Angular UI it calls `POST /server/api/authn/login` with the cookie, as after a
Shibboleth login, gets the token in the header, and the cookie is destroyed.
Without the patch the session could not be passed from one front end to the
other.

**Default: off.** Without the setting, or without the parameter, the
`setCookie` parameter is ignored and the login behaves exactly as in standard
DSpace.

**Switching it on**, in `.env` (dots become `__P__`, dashes `__D__`):

```sh
rest__P__authn__P__login__P__allow__D__auth__D__cookie=true
```

or `rest.authn.login.allow-auth-cookie = true` in
`site/dspace-config/local.cfg`; the configurator lists it in the *Login and
accounts* group. Then `docker compose up -d` (the backend restarts). The origin of
the other login page must also be allowed to send credentials to the REST API:
add it to `rest.cors.allowed-origins` (default: only the UI, `dspace.ui.url`),
e.g. `rest__P__cors__P__allowed__D__origins=https://repozytorium.example.edu.pl,https://login.example.edu.pl`.
The cookie is `Secure`, so the site must be served over HTTPS.

**When to remove it:** once [PR 13470](https://github.com/DSpace/DSpace/pull/13470)
is in the DSpace release the stack is built from. Then delete the patch file,
the `javap` check after the Maven build in the Dockerfile, and the patch's test
in `images/configurator/tests/test_upstream_fix_settings.py`; the setting
keeps its name, so `.env` files need no change. If upstream merges it under a
different name, rename the setting in the configurator test and in the
changelog of the release.

### Failed OIDC login on the UI's error page

**What.** After the login at the OIDC provider (Microsoft 365 through Entra
ID, for example) the browser comes back to `GET /server/api/authn/oidc?code=…`.
Since DSpace 10.2 a failure there redirects (302) to
`dspace.ui.url/error?status=401&code=<reason>` (in 10.1 it answered 401, the
REST API's bare "Whitelabel Error Page"), but upstream names only one reason,
`oidc.email-unverified`; everything else is `oidc.generic-error`. The patch
names three more, so the visitor learns what to do. Both front ends show the
reason's text (`error-page.<reason>`, English and Polish; dspace-plain also a
*Log in again* button):

| `code` | When | From |
|---|---|---|
| `oidc.email-missing` | the user info has no email (`authentication-oidc.user-info.email`, default `email`): an account without a mailbox, or a claim the provider does not send | this patch |
| `oidc.account-disabled` | the DSpace account with that email may not log in (*Can log in* off) | this patch |
| `oidc.registration-disabled` | no DSpace account with that email and `authentication-oidc.can-self-register = false` | this patch |
| `oidc.email-unverified` | the user info has no `email_verified = true` (see below) | DSpace 10.2 |
| `oidc.generic-error` | anything else: no or expired `code`, the token or user info endpoint failed, OIDC not enabled | DSpace 10.2 |

`OidcAuthenticationBean` sets the request attribute `oidc.error-code` that
10.2's `OidcLoginFilter` reads. Unchanged: the password and LDAP login
(`POST /api/authn/login`, still 401 with `WWW-Authenticate`), ORCID,
Shibboleth and SAML.

**Microsoft 365 needs a setting since 10.2.** DSpace 10.2 refuses an OIDC
login unless the user info has `email_verified = true`. Entra ID's user info
(`https://graph.microsoft.com/oidc/userinfo`) has no such claim, so every
login fails with `oidc.email-unverified` until
`authentication-oidc.login.disable-email-verified = true` is set (in `.env`:
`authentication__D__oidc__P__login__P__disable__D__email__D__verified=true`;
in the configurator's *Login and accounts* group). Entra ID's addresses are
set by the organisation's administrators, so skipping the check there is what
upstream's comment on the setting means by "strictly required by your OpenID
provider".

**When to remove it:** when upstream names these reasons itself (not yet
proposed). The `javap` check of `OidcAuthenticationBean` after the Maven
build in the Dockerfile goes with it.

### Diacritics folded in facet search and browse

**What.** Typing *lodz* finds *Łódź*, *lukasz* finds *Łukasz*, *zolc* finds
*Żółć* (and *Łódź* typed with its diacritics still does), in:

- the facet value search: `GET /server/api/discover/facets/<facet>?prefix=<text>`
  (the search box of a facet in the UI's search sidebar, the author and subject
  groups of [quick search](quick-search.md));
- the "starts with" of a browse by author, subject or another value list:
  `GET /server/api/discover/browses/<index>/entries?startsWith=<text>`, and the
  "starts with" of the browse by title.

Only the matching and sorting keys change. Names and subjects are shown,
linked and filtered exactly as they are stored: `f.author=Łódź,equals` still
matches *Łódź* only, and *Lodz* does not match it.

**Why.** Standard DSpace lower-cases the facet prefix but keeps diacritics, so
*lodz* did not find *Łódź* (DSpace issue
[#11521](https://github.com/DSpace/DSpace/issues/11521), reported for Turkish).
Browse already strips accents (*Ogren* finds *Ögren*), with Unicode
decomposition (NFD), but letters such as `ł`, `ø`, `đ`, `ħ`, `ı`, and `ß`,
`æ`, `œ`, `þ` have no decomposition, so *Łukasz* was not found with *L* and was
sorted after *Z*.

**How.** The patch extends `StripDiacritics`, used by the browse sort keys
(`OrderFormat`), with a fixed table of those letters (`ł` → `l`, `ø` → `o`,
`đ`/`ð` → `d`, `ħ` → `h`, `ı` → `i`, `ŀ` → `l`, `ŧ` → `t`, `ß` → `ss`,
`æ` → `ae`, `œ` → `oe`, `þ` → `th`, with their capitals). The facet prefix and
the part of the indexed `<facet>_prefix` values it is matched against are
normalised the same way (decomposed, accents stripped, letters folded,
lower-cased). The display part of those values, and the `<facet>_filter`,
`_keyword` and `_authority` fields used by filters, are not changed. Other
scripts (Cyrillic, Greek, CJK) are left as they are.

**Visible differences from standard DSpace.** The REST API answers
differently for `prefix` and `startsWith`: more values match (the folded
ones). Facet values listed with a prefix and browse lists are sorted by the
folded key, so *Łukasz* sorts among the *L*s, not after *Z* (the browse by
title too). Nothing else changes in the responses, the database or the Solr
schema.

**Reindex after upgrading.** The folded keys are written when an item is
indexed. After upgrading to a stack version with this patch, rebuild the
search index once (see [Operations](operations.md#upgrading-between-stack-versions)):

```sh
make dspace ARGS='index-discovery -b'
```

Until then, items indexed before the upgrade keep their old keys: *lodz* does
not find them, a prefix typed with diacritics (*Łódź*) does not find them
either, and browse lists may sort them out of order. The same reindex is needed
after changing the setting.

**Switching it off**, in `.env` (dots become `__P__`, dashes `__D__`):

```sh
discovery__P__fold__D__diacritics=false
```

or `discovery.fold-diacritics = false` in `site/dspace-config/local.cfg`; then
`docker compose up -d` and the reindex above. Facet prefixes are then only
lower-cased and browse keeps `ł` and the like, as in standard DSpace.

**When to remove it:** once a DSpace release fixes
[#11521](https://github.com/DSpace/DSpace/issues/11521) in the same way. If
upstream takes it under another setting name or default, update `.env`
documentation and the changelog of that release.

### Bitstream inline MIME type matched case-insensitively

**What.** When a bitstream is downloaded, the REST API decides between
`Content-Disposition: inline` (the browser may render it in place) and
`attachment` (it is saved). Formats that are dangerous to render inline —
`text/html`, `text/javascript`, `text/xml`, `application/xml` and anything
ending in `+xml` — are on a deny-list and always sent as an attachment, because
inline HTML, SVG or XML served from the repository's own origin can run scripts
(stored XSS). Upstream compares that deny-list against the format's MIME Type
case-sensitively (`String.contains`).

**Why it matters.** MIME types are case-insensitive (RFC 2045) and browsers
treat `Text/Html` as `text/html`. A repository administrator who registers or
edits a bitstream format with a mixed-case MIME Type such as `Text/Html` (and an
extension that is on `webui.content_disposition_inline`, for a file under
`webui.content_disposition_threshold`) slips past the deny-list, and the file is
served inline and executed on the UI origin. It needs an administrator, but it
turns a deliberate anti-XSS control into one that a single capital letter
disables.

**How.** The patch lower-cases the MIME Type once (null-safe) before the
deny-list check, so the comparison is case-insensitive. The change can only move
a format from inline to attachment, never the other way, so it adds no new
inline formats and needs no setting. It is reinforced in the stack by the web
interface's Content-Security-Policy, which blocks inline scripts on the UI
origin, but the REST `/server` responses the bitstream is served from are
outside that policy, so the deny-list is the control that matters here.

**When to remove it:** once a DSpace release matches the inline deny-list
case-insensitively (to be reported upstream).

### Hidden metadata checked once per item

**What.** Before the REST API returns an item's metadata, it filters out fields
hidden by `metadata.hide.*` (in the default configuration
`dc.description.provenance`). A hidden field stays visible to administrators and
to users who can edit the item. Upstream asks both questions again for every
value of a hidden field: an item has several provenance values, and the edit
check alone walks the item, its collection and every parent community, with a
resource policy query at each step. The answer cannot change while one item's
metadata is filtered.

**How.** The patch remembers, for one filtering call, the answer per field and
computes the edit permission at most once, only when a hidden field is present.
Who sees which field does not change.

**Effect.** Measured on a copy of a real repository (about 3.7 provenance
values per item): 70% fewer resource policy queries (an anonymous search page
of 40 items: 208 instead of 672), anonymous search of 40 items about 2× faster
(170 → 83 ms), browse of 20 items about a third faster; administrators gain
too (search of 40 items −42%). Every list of items gains, and so do OAI-PMH,
RDF and IIIF, which filter metadata the same way. The fields returned to a guest
and to an administrator were compared before and after and are identical.

**When to remove it:** if a DSpace release caches this check itself (the build
then fails, because the patch no longer applies).

### OpenAIRE v4 records (oai_openaire)

**What.** The `openaire4` OAI-PMH context (`/server/oai/openaire4`, format
`oai_openaire`) is what OpenAIRE harvests from a repository registered as
compliant with the OpenAIRE Guidelines for Literature Repositories v4.
Upstream's crosswalk (`config/crosswalks/oai/metadataFormats/oai_openaire.xsl`
and the `openaire4` transformer) gives records that fail the schema or the
guidelines:

- a contributor typed as text (`dc.contributor.editor`, `.advisor`, `.other`;
  only entities are handled) has no `contributorType`, which the schema
  requires: every item with an editor is invalid;
- an edited work (editors, no `dc.contributor.author`) has no Creator, which
  the guidelines make mandatory;
- the item's own DOI (`dc.identifier.doi`) and ISBN are written as
  `relatedIdentifier relationType="IsPartOf"`, which says the item is part of
  the work with that DOI;
- `dc.language.iso` stays an ISO 639-1 code (`pl`) for all but nine languages,
  where the guidelines ask for ISO 639-3 (`pol`);
- `oaire.version` is never written.

**How.** The patch gives text contributors the same type as entities
(*Editor*, *Supervisor*, *Other*); writes the editors as creators when there
is no author (they stay *Editor* contributors); writes the DOI and, unless the
item is a part of a book (`dc.type` containing "part" or "chapter"), the
ISBN as `alternateIdentifier` (an ISSN and a chapter's ISBN stay `IsPartOf`);
maps about 60 languages and region variants (`pt-BR`, `en_US`) to ISO 639-3;
writes `oaire.version` (an abbreviation such as `VoR`, the term's label or its
COAR URI) as `oaire:version` with the COAR URI. During the image build,
`test/oai/check.sh` runs the patched crosswalk with Saxon on three sample
items and validates the result against the OpenAIRE v4 schema
(`test/oai/xsd/`). The other OAI formats are unchanged.

**Effect.** On a repository of 104 books, 35 upstream records failed the
schema and 30 had no creator; with the patch all 104 validate. After
upgrading, rebuild the OAI index (`make dspace ARGS='oai import -c'`) so the
records are rendered again.

**When to remove it:** when upstream fixes the crosswalk (the build then
fails, because the patch no longer applies).

### Author browse without authority keys

**What.** A browse index of metadata values (upstream's *author*:
`dc.contributor.*` and `dc.creator`) keeps a value with an authority key
(confidence at least `authority.minconfidence`) as a separate entry,
`name###key`. Upstream has a setting to turn that off,
`discovery.browse.authority.ignore` (or `.<index name>`), but since 2016 it
does the opposite of its name: with `true` every value goes the authority way,
a value with a key still as `name###key` and one without as `name###null`.

**How.** With the setting `true`, a value index (not a `metadataAuthority`
one) indexes every value as if it had no key. Default `false`: upstream's
behaviour, unchanged.

**Why.** `AUTHOR_AUTHORITY_KEYS=true` ([Configuration](configuration.md#authors-with-authority-keys-bpp))
lets authors carry BPP keys and sets it for *author*, so an author with a key
and the same name typed by hand stay one browse entry. Existing content needs a
reindex (`index-discovery -b`) only if it already had keys.

**When to remove it:** when upstream fixes the setting (the build then fails,
because the patch no longer applies).

### Hierarchical browse of a node with children

**What.** A hierarchical browse (*Browse → By field and discipline*, srsc's
*By subject category*) searches with the *Subject* filter, `equals` the stored
value of each ticked node. With `hierarchy.store` a discipline is stored as
`Dziedzina nauk humanistycznych::historia`. Upstream's `searchFilterSubject`
has `skipFirstNodeLevel` (on by default), which leaves the first level out of
every index field: the value was indexed as keyword `historia` and the whole
path, never as `Dziedzina nauk humanistycznych`. Ticking a field found nothing,
only its disciplines did (in srsc: every node that is not a leaf).

**How.** For a hierarchical filter with `skipFirstNodeLevel`, the ancestor
paths of a value (`A` and `A::B` of `A::B::C`) also go to `<filter>_keyword`,
the field `equals` filters search. The facet fields (`_filter`,
`_tax_<n>_filter`) are unchanged, so the sidebar still lists the disciplines.

**Why.** Choosing a field should find everything in it. Existing content needs
a reindex (`index-discovery -b`).

**When to remove it:** when upstream indexes the ancestors itself (the build
then fails, because the patch no longer applies).

## 2. Edits made during the build

Small text edits of upstream configuration and build files, each one checking
that the line it replaces exists exactly once.

| File | Change | Why |
|---|---|---|
| `config/spring/api/core-services.xml` | `org.dspace.core.LicenseServiceImpl` replaced by `pl.iplweb.dspace.license.SiteLicenseServiceImpl` | default deposit licence editable in the UI ([Site content](site.md#deposit-licence)) |
| `config/dspace.cfg` | `registry.metadata.load = iplweb-cms-types.xml` and `= iplweb-types.xml` added after `journal-types.xml` | loads the `dspace.cms.*` fields and `dc.identifier.bpp` below together with the upstream registries |
| `config/dspace.cfg` | `metadata.hide.dspace.cms.news-hidden = true` added after `metadata.hide.person.email` | hidden news items are returned by the REST API to site administrators only ([News](news.md#storage); `test/HiddenNewsTest.java` checks it) |
| `config/dspace.cfg` | `filter.plugins`: `ImageMagick Image Thumbnail` and `ImageMagick PDF Thumbnail` instead of `JPEG Thumbnail` and `PDFBox JPEG Thumbnail`; `thumbnail.maxwidth` 600 and `.maxheight` 800 (were 175); `ImageMagickThumbnailFilter.ProcessStarter` `/usr/local/lib/dspace-imagemagick` (a `magick`/`convert` that runs `convert`: DSpace passes `-auto-orient` before the input, which ImageMagick 7's `magick` refuses), `.flatten = true`, `.density = 144`; that `convert` runs under `timeout -k 10 ${IMAGEMAGICK_TIMEOUT:-300}`, which stops it and the Ghostscript it started after 5 minutes (filter-media logs an error for that file and goes on with the next); ImageMagick and Ghostscript in the runtime image | readable thumbnails of PDFs and images; thumbnails made earlier are replaced by `filter-media -f` |
| `config/submission-forms.xml` | `common_identifiers` (the *Identifiers* drop-down) gets the types `DOI` (`dc.identifier.doi`) and `BPP` (`dc.identifier.bpp`) after `ISBN`; `common_iso_languages` (the *Language* drop-down) gets `Polish` (`pl`) right after `N/A`; form `traditionalpageone` gets an *Editor* field (`dc.contributor.editor`, onebox, repeatable) right after *Author*, and *Journal or book* (`dc.relation.ispartof`), *Volume* + *Issue* and *First page* + *Last page* (`oaire.citation.volume`, `.issue`, `.startPage`, `.endPage`; oneboxes, not repeatable, no `type-bind`) right before *Series/Report No.* (`patch-submission-forms.sh`; checks that the fields are in the default registries and checks with `xmllint` that the edits add no error against `submission-forms.dtd`, which upstream's file already breaks in three places) | editors, journal or book, volume, issue, pages, DOI and BPP record of published works in the stock form ([Site content](site.md#submission-forms-fields-for-published-works)); a `site/dspace-config/submission-forms.xml` replaces the edited file |
| `config/dspace.cfg` | `plugin.named.org.dspace.app.mediafilter.FormatFilter`: *Text Extractor* is `pl.iplweb.dspace.mediafilter.PublicOnlyTextExtractionFilter` instead of `org.dspace.app.mediafilter.TikaTextExtractionFilter`, and its `filter.<class>.inputFormats` keys are renamed to the new class (the same formats) | text of files that are not public ([Configuration](configuration.md#text-of-files-that-are-not-public)); with `TEXT_EXTRACTION_PUBLIC_ONLY=false` the subclass behaves as upstream's (the default is `true`) (`test/DerivativeAccessTest.java` checks the wiring) |
| `modules/additions/pom.xml` | dependency `io.sentry:sentry-log4j2` and log4j's annotation processor (`patch-error-reporting.sh`) | [error reporting](error-reporting.md) |
| `config/log4j2-container.xml`, `config/log4j2-cli.xml` | appender `IplwebSentry`, referenced from the `org.dspace` and root loggers (`patch-error-reporting.sh`) | [error reporting](error-reporting.md); does nothing without a DSN |

## 3. New files (overlay)

`images/backend/overlay/` is copied over the source tree. It only adds files;
it replaces no upstream file.

| File | What |
|---|---|
| `config/registries/iplweb-types.xml` | item field `dc.identifier.bpp`: the URL of the work's record in the BPP bibliography system ([Site content](site.md#submission-forms-fields-for-published-works)) |
| `config/emails/<name>_pl` (32 files) | Polish versions of all upstream e-mail templates, with the same parameters; DSpace picks them for the locale `pl`, and `MAIL_LANGUAGE` makes them the fallback ([Configuration](configuration.md#e-mails)); the build renders each with DSpace's Velocity (`test/EmailTemplatesTest.java`) |
| `modules/additions/src/main/resources/Messages_pl.properties` | Polish texts of the subscription e-mail headings (`org.dspace.subscriptions.ContentGenerator.*`); other keys fall back to upstream's English `Messages.properties` |
| `config/controlled-vocabularies/dyscypliny.xml` | the Polish fields and disciplines of science and the arts (Dz.U. 2022 poz. 2202, as amended), a vocabulary like upstream's `srsc.xml`; used only with `SUBJECT_VOCABULARY=dyscypliny` ([Site content](site.md#subject-vocabulary)) |
| `config/registries/iplweb-cms-types.xml` | metadata fields `dspace.cms.privacy-statement`, `deposit-license`, `footer-bottom`, `seeded`, `theme`, `theme-history`, `news`, `news-hidden`, `portal`, `portal-history`: settings and texts of the stack stored as metadata of the Site object |
| `modules/additions/.../pl/iplweb/dspace/license/SiteLicenseServiceImpl.java` | the default deposit licence from the Site metadata (per language), falling back to the upstream `default.license` files |
| `modules/additions/.../pl/iplweb/dspace/cms/SeedSiteTexts.java` | copies the initial texts from `site/` into the Site metadata once, so the UI editor shows the text in use |
| `modules/additions/.../pl/iplweb/dspace/cms/MoveHiddenNews.java` | at every start, moves news items marked hidden from the public `dspace.cms.news` to `dspace.cms.news-hidden` (stored there by versions before 0.5.4) ([News](news.md#storage)) |
| `modules/additions/.../pl/iplweb/dspace/sentry/*.java` | error reporting: log4j2 appender, request filter, scrubbing of personal data, set-up, test event |
| `modules/additions/.../pl/iplweb/dspace/mediafilter/PublicOnlyTextExtractionFilter.java` | upstream's Tika text extractor, skipping files anonymous visitors may not read when `iplweb.text-extraction.public-only` is true |
| `modules/additions/.../pl/iplweb/dspace/mediafilter/DerivativeAccessSync.java`, `AnonymousAccess.java` | the Cronicle task *derivative-access*: derivatives made by filter-media get the policies of their file again, text of files that are not public is removed (with the setting), the item is reindexed ([Configuration](configuration.md#text-of-files-that-are-not-public)) |
| `modules/additions/.../org/dspace/app/configuration/IplwebSentryConfiguration.java` | registers the request filter in the REST API (a package the REST webapp scans for module configuration) |
| `modules/additions/.../pl/iplweb/dspace/statistics/*.java` | the file downloads report: statistics core query, rows with names from the database, CSV and XLSX ([Usage statistics](statistics.md#file-downloads)) |
| `modules/server/.../pl/iplweb/dspace/rest/statistics/DownloadsReportController.java`, `modules/server/.../org/dspace/app/configuration/IplwebStatisticsConfiguration.java` | `GET /api/iplweb/statistics/downloads` for site administrators, registered in the REST webapp the same way (the only new REST endpoint; no upstream one changed) |

## 4. At container start

`images/backend/entrypoint.sh` instead of the upstream image's command:

- `site/dspace-config/*` and `site/license/*` are copied into `/dspace/config`
  (originals saved and restored, see [Site content](site.md#dspace-configuration-files));
- with `SUBJECT_VOCABULARY` set to another vocabulary than `srsc`, the image's
  `submission-forms.xml` gets it instead of `srsc` on `dc.subject` (two fields;
  the original is saved and restored the same way; an installation's own form
  is left alone), see [Site content](site.md#subject-vocabulary);
- `webui.supported.locales` and `default.locale` are derived from
  `UI_LANGUAGES` / `UI_DEFAULT_LANGUAGE` unless set explicitly (otherwise DSpace
  knows only English and sends English licences and e-mails); this now runs
  before the site files are applied, as the e-mail language depends on it;
- with `MAIL_LANGUAGE` (unset: the language of `default.locale`) other than
  `en`, `config/emails/<name>_<lang>` is copied over `config/emails/<name>` for
  every template with a translation (an installation's own
  `site/dspace-config/emails/<name>` is kept), and for `pl` the labels *Title*
  and *Author(s)* of `spring/api/subscriptions_email_configuration.xml` become
  *Tytuł* and *Autor(zy)*; originals saved and restored as for the site files,
  see [Configuration](configuration.md#e-mails);
- with `AUTHOR_AUTHORITY_KEYS=true`, `config/modules/authority.cfg` gets
  `authority.controlled.dc.contributor.author` and `.editor`,
  `discovery.index.authority.ignore.dc.contributor.author` and `.editor` and
  `discovery.browse.authority.ignore.author` = `true` (those the file does not
  set already; in a file, so the CLI run with `docker compose exec` sees them;
  `.env` and `local.cfg` still win; the original is saved and restored as for
  the site files): authors and editors accept authority keys, search and
  browse ignore them, see
  [Configuration](configuration.md#authors-with-authority-keys-bpp);
- `dspace database migrate` runs at every start;
- `iplweb-cms-types.xml` and `iplweb-types.xml` are loaded at every start
  (DSpace loads registries only after a migration);
- the texts are seeded (`SeedSiteTexts`), a failure only warns;
- the REST API runs as the runnable jar (`server-boot.jar`) with `JAVA_OPTS`.

## 5. Settings set by the stack

`docker-compose.yml` sets the values that wire the containers together, as
environment variables: `dspace.dir`, `dspace.server.url` and `dspace.ui.url` (from
`DSPACE_PUBLIC_URL`), `dspace.server.ssr.url` (the backend inside the stack's
network), `db.url`, `db.username`,
`db.password`, `solr.server`, `proxies.trusted.ipranges` (the stack's network,
so the proxy's `X-Forwarded-For` is trusted) and the logging configuration
`log4j2-container.xml`, plus `iplweb.text-extraction.public-only` (from `TEXT_EXTRACTION_PUBLIC_ONLY`,
unset = `true`, see [Configuration](configuration.md#text-of-files-that-are-not-public))
and `SUBJECT_VOCABULARY` (unset = `srsc`, upstream's
form; a new `.env` has `dyscypliny`, [Site content](site.md#subject-vocabulary)).
No upstream default in the configuration files is changed. The settings added by the patches default to the upstream behaviour,
except `discovery.fold-diacritics` (`true`, see
[above](#diacritics-folded-in-facet-search-and-browse)), which only changes how
facet prefixes and browse "starts with" match and sort, and
`iplweb.text-extraction.public-only` (`TEXT_EXTRACTION_PUBLIC_ONLY`, `true`
since 0.5.4): text is extracted and kept for search only from files anonymous
visitors may download; `false` is upstream's behaviour (text of every file). The Cronicle task
*derivative-access* is new and always on, but with the setting off it only
gives thumbnails and other derivatives made by filter-media the policies of
their file, which is what filter-media itself gives them when it makes them. The patched
`oai_openaire` crosswalk has no setting ([above](#openaire-v4-records-oai_openaire)).

## User interface

The UI image has its own patch directory, `images/frontend/patches/`
(currently `6365-retry-on-429.patch`, [dspace-angular#6365](https://github.com/DSpace/dspace-angular/issues/6365),
`6706-profile-groups-table.patch`, the roles table of the profile page,
[dspace-angular PR 6706](https://github.com/DSpace/dspace-angular/pull/6706),
`6707-role-names-in-access-control.patch`, role groups by role and collection in
the access control lists, [PR 6707](https://github.com/DSpace/dspace-angular/pull/6707), and
`6708-role-tree-on-groups-page.patch`, the Groups page as a tree by community
and collection, [PR 6708](https://github.com/DSpace/dspace-angular/pull/6708)),
and its additions in `images/frontend/overlay/`; they are described with each
feature in this documentation and in the README. Polish translation fixes and
additions are merged into upstream `pl.json5` at build time
(`images/frontend/i18n/pl.overrides.json5`), among them the Polish labels and hints of
the submission form fields above (e.g. `"Journal or book": "Czasopismo lub
książka"`: the UI translates form labels with the label text as the key).

### Built with esbuild

Upstream builds the UI with webpack (`@angular-builders/custom-webpack` and
its `webpack/*.ts` configuration). The image builds it with Angular's
esbuild-based application builder (`@angular/build:application`) instead:
`images/frontend/esbuild/convert.js` converts the upstream tree after every
other build step, and the build runs as before (`npm run build:prod`). Each
edit checks the text it expects and stops the build if upstream changed it.

Measured on bequiet (32 threads, 60 GB), `npm run build:prod` of this image
with an empty build cache:

| | webpack (before) | esbuild |
|---|---|---|
| build step of the image | 234 s | 33 s |
| smallest Node heap that works | over 3 GB: 3072 MB runs out of memory in the server build (the Dockerfile set 4096 MB) | 1.5 GB (1536 MB works, 1024 MB does not): Node's default heap is enough, no `NODE_OPTIONS` |
| memory at the peak, all processes of the step | 7.6 GB | 8.3 GB |

The total is not lower: the builder compiles in parallel (worker threads with
their own heaps, the esbuild process), so it uses about as much memory as
webpack did (a little more), for a much shorter time; with fewer CPUs it uses
less.

What the conversion does, replacing what the webpack configuration did:

- **angular.json**: one build for the browser and the server-side rendering
  (`dist/browser`, `dist/server/server.mjs`); the files webpack copied
  (Font Awesome's fonts, the `assets/` of every theme in `src/themes/`,
  `robots.txt.ejs`) are the builder's `assets`. The Google Fonts import of the
  dspace theme is not inlined at build time (`fonts: false`), so the bundled
  Nunito replaces it as before ([Appearance](appearance.md)).
- **Translations**: `scripts/iplweb-esbuild-assets.js` (from
  `esbuild/assets.js`) converts `src/assets/**/*.json5` to JSON with the md5 of
  the file in the name and gives the bundles the language hashes, before every
  build. The server-side rendering reads them from `dist/browser/assets/i18n`
  (webpack copied them to `dist/server` as well).
- **Styles**: the global Sass variables and mixins, which webpack injected into
  every component stylesheet, are imported at the top of each one; Font
  Awesome's fonts are bundled (`media/`, hashed names).
- **Themed components**: their lazy imports get the `.ts` extension (esbuild
  matches the theme folders by file name), and `ThemedComponent` falls back to
  the parent theme also when such an import fails at once.
- **Cookie consent**: the consent dialog (Orejime, a CommonJS bundle) is found
  through esbuild's module interop; without that edit it never opened.
- **Server-side rendering waits for lazy code**: the server is split into ES
  module chunks loaded with `import()`, which Zone.js cannot see, so Angular
  finished pages before e.g. thumbnails, badges and file links were loaded
  and left them empty. `esbuild/zone-imports.js` wraps each of these imports
  in a Zone.js task after the build, so the rendered pages have the same
  components as with webpack.
- **Fewer files**: `NG_BUILD_OPTIMIZE_CHUNKS=1` (an Angular option) merges the
  builder's small chunks. A first visit loads 3 initial files as with webpack,
  not some 300; without it one page view made over 350 requests, and the
  server's rate limit (500 requests per minute and address) answered the
  second one with 429.
- **Server**: an ES module, started by PM2 as before; the error-reporting
  instrumentation is still preloaded with `--require`.
- **Pre-compressed files**: `esbuild/compress.js` writes the `.br` and `.gz`
  copies webpack's compression plugin made (same file types and limits), which
  the server sends instead of compressing on every request.

Visitors see the same interface. The browser files have other names, and the
HTML page the server renders into is `dist/browser/index.csr.html`. The REST
API, OAI-PMH and the database are not touched. Upstream's development server,
unit tests (Karma) and Mirador build are not used by the image and not
converted.
