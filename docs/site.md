# Site content (`site/`)

Content that belongs to one installation — logo, icons, texts, the deposit
licence, extra CSS, configuration files — lives in the `site/` directory next to
`docker-compose.yml`, not in the images. It is mounted read-only into the
`frontend`, `backend` and `cron` containers and applied at **every container
start**, so a change needs only a restart:

    docker compose restart frontend          # branding/, css/, i18n/, texts/, ui/
    docker compose restart backend cron      # license/, dspace-config/

With the dspace-plain frontend (`FRONTEND=plain`, [Web interface](frontend.md))
the `plain` container reads the same `branding/`, `css/`, `i18n/` and `texts/`
(restart it: `docker compose restart plain`); `ui/config.yml` is Angular's and
has no effect there.

`make init` copies `site.example/` (in the repository) to `site/` (git-ignored).
`make web-configure` uploads and edits these files in the browser, with checks
and previews ([Configurator](configurator.md)).
Another location can be set with `SITE_DIR=/path` in `.env`.

Rules common to all files:

- Files ending in `.example` are ignored; copy one to the name without
  `.example` to use it. Dotfiles and `README*` are ignored too.
- Removing a file and restarting brings back the upstream content: the
  containers keep the originals of everything they replace (in
  `/app/.site-orig` and `/dspace/.site-orig`) and restore them first at every start.
- A broken file (invalid JSON, an image whose size cannot be read) is reported in
  the container log (`docker compose logs frontend`, lines starting with `site:`)
  and skipped; the UI still starts.

## Overview

| Path | What it does | Service |
|---|---|---|
| `branding/logo.{svg,png,jpg,jpeg,webp,gif}` | header logo (SVG preferred) | frontend |
| `branding/favicon.{svg,ico,png}` | browser icon; PNG also becomes the touch/Android icon | frontend |
| `branding/banner.{jpg,jpeg,webp}` | home page banner | frontend |
| `css/*.css` | appended to the theme stylesheet, in name order | frontend |
| `i18n/<lang>.json` | translation overrides | frontend |
| `texts/privacy.<lang>.html` | privacy statement (initial text, see below) | frontend, backend |
| `texts/end-user-agreement.<lang>.html` | end user agreement (initial text) | frontend, backend |
| `ui/config.yml` | extra UI configuration | frontend |
| `license/default.license` | deposit licence (initial text) | backend, cron |
| `license/default_<lang>.license` | deposit licence for one language (initial text) | backend, cron |
| `dspace-config/<path>` | replaces `/dspace/config/<path>` | backend, cron |
| `maintenance.html` | "temporarily unavailable" page while the web interface is down | proxy |

## Branding

**Logo** — `branding/logo.svg` (or `.png`, `.jpg`, `.webp`, `.gif`; SVG wins if
several exist) replaces the DSpace logo in the header. Its height is set by the
theme (`--ds-header-logo-height`, 50 px by default; change it in `css/`), the width
follows the aspect ratio. A raster logo is wrapped into an SVG file (the UI refers
to `assets/images/dspace-logo.svg`), so use an image of about 2–3× the displayed
height for sharp rendering on high-density screens.

**Favicon** — any of `favicon.svg`, `favicon.ico`, `favicon.png`:

- `favicon.svg` is what current browsers use. If it is missing, the PNG (or else
  the ICO) is wrapped into `favicon.svg`, so the DSpace icon never stays.
- `favicon.ico` replaces the ICO used by browsers without SVG icons (Safari).
- `favicon.png` (square, 512×512 recommended) also becomes the Apple touch icon
  and the Android icons of the web manifest.

The web manifest's name is set from `dspace__P__name` in `.env`.

**Banner** — `branding/banner.jpg` and/or `banner.webp` replaces the photo behind
the home page news (about 2000×600 px; the same file is used for all screen
widths). If you give only one format, it is served under both names (browsers
recognise the image format from its content). The photo credit under the banner
belongs to the upstream photo; hide it with CSS (see `css/custom.css.example`).

The text over the banner ("home news") is not a file: administrators edit it in
the UI, *Site texts* → *Home page text*, per language (as are the home page
header and the footer), see below.

## CSS

Every `css/*.css` file is appended, in name order, to the stylesheet of every
theme (`*-theme.css`). The server gives the changed stylesheet a new hashed name
at start, so browsers do not keep a stale copy. DSpace 10 and Bootstrap 5 read
most colours and sizes from CSS variables, so simple changes are a few lines in
`:root` — see `css/custom.css.example` and, upstream,
`src/styles/_custom_variables.scss` and
`src/themes/dspace/styles/_theme_css_variable_overrides.scss`.

This is the first step towards a theme editor without rebuilding; anything that
needs different HTML (layout, components) is a theme in
`images/frontend/overlay/` and a new image.

## Translations

`i18n/<lang>.json` is a JSON object of translation keys and texts, merged over
the built-in translations of that language (`pl.json`, `en.json`, ...):

```json
{
  "repository.title": "Repozytorium Instytucji",
  "repository.title.prefix": "Repozytorium Instytucji :: ",
  "info.end-user-agreement.hosting-country": "Polska"
}
```

Keys are those of `src/assets/i18n/en.json5` in dspace-angular. (Polish fixes that
should go to every installation belong in `images/frontend/i18n/pl.overrides.json5`,
applied at build time.)

## Texts administrators edit in the UI

A DSpace administrator changes the repository's texts in the UI, without
touching files or restarting anything: log in and open **Site texts** in the
administrator menu (upstream DSpace calls the page *Edit CMS metadata*; the
pencil on the home page leads there too). The page lists every text with where
it appears, which languages are filled in, and a *View on site* link:

| Text | Shown | Site field | Editor |
|---|---|---|---|
| Home page header | home page, above the banner | `dspace.cms.home-header` | visual |
| Home page text | home page, over the banner (replaces the DSpace description) | `dspace.cms.home-news` | visual |
| Footer | every page, above the bottom footer bar (nothing when empty) | `dspace.cms.footer` | visual |
| Bottom footer bar (copyright and links) | every page, the dark bar at the bottom (the standard bar when empty) | `dspace.cms.footer-bottom` | visual |
| Privacy statement | `/info/privacy` | `dspace.cms.privacy-statement` | visual |
| End user agreement | `/info/end-user-agreement` (accepted when creating an account) | `dc.rights` | visual |
| Deposit licence | licence step of a new submission (collections without their own licence) | `dspace.cms.deposit-license` | plain text |
| robots.txt (rules for search engines) | `/robots.txt`; `FRONTEND=plain` only | `dspace.cms.robots` | plain text, one for all languages |

Each text has one value per UI language (`UI_LANGUAGES`), one tab per language
in the editor. Which value is used: the one in the reader's UI language, else
one without a language, else the one in the default UI language
(`UI_DEFAULT_LANGUAGE`, else the first of `UI_LANGUAGES`), else the English one
(for the licence: else any). (Home page texts and the footer follow the
upstream rule: the reader's language only.)

### Bottom footer bar

The dark bar at the bottom of every page shows, upstream, "DSpace software
copyright © 2002-… LYRASIS" and the links *Cookie settings*, *Accessibility
settings*, *Privacy policy*, *End User Agreement* and *Send Feedback*. When
*Bottom footer bar* has text, it replaces all of that (the COAR Notify badge,
if enabled, stays); empty (the default, nothing is copied from `site/`) shows
the standard bar. It is one HTML text rather than a copyright line plus
switches for each link, so the links can be renamed, reordered, removed or
added in the same editor:

- *Insert the standard bar* (above the editor) puts the current bar, in the
  language of the tab, into the editor as a starting point: a paragraph with
  the copyright line and a bulleted list of the links enabled now.
- A list is shown as one line of links separated by thin rules, as upstream.
- A link to `#cookie-settings` opens the cookie settings (upstream this is a
  button, not a page); `{year}` in the text becomes the current year.
- Links to pages of the repository start with `/` (`/info/privacy`,
  `/info/end-user-agreement`, `/info/accessibility`, `/info/feedback`) and open
  without reloading the UI. Unlike the standard bar, the text does not hide
  links whose feature is switched off later (e.g. feedback without
  `feedback.recipient`): remove such a link from the text.

### Initial texts: copied from `site/` once

The privacy statement, the end user agreement and the deposit licence start
from the files in `site/` (sections below), so the editor shows the text that
is actually in use and the administrator edits from there. At every start the
backend copies, for each of the three texts and each UI language:

- nothing, if that text and language was copied before (or found set) — so a
  text an administrator deliberately emptied stays empty after a restart (the
  page then shows the next one in the order above, then the file in `site/`,
  then the upstream text);
- nothing, if the text is already set for that language (e.g. saved in the UI
  before this mechanism existed); it is only recorded as done;
- otherwise the file: `texts/privacy.<lang>.html`,
  `texts/end-user-agreement.<lang>.html`, `license/default_<lang>.license`
  (else `license/default.license`, else the upstream licence). A language
  without its own text file is skipped and copied later, once the file exists.

What was copied is recorded on the Site object itself (field
`dspace.cms.seeded`, values like `dc.rights:pl`), so it travels with database
backups and imports: an imported database whose texts were set keeps them. The
backend log shows what happened (`docker compose logs backend | grep site-texts`).

When the institution later edits the files and wants them in the UI again:

    make reseed-texts            # asks first; YES=1 skips the question

This overwrites the three texts, in every UI language that has a file, with
the files in `site/` (read directly, no restart needed; for the licence a file
removed from `site/` is only forgotten after `docker compose restart backend`).
Home page texts and the footer have no files and are not touched.

### Format and safety

- Visual editor (all texts but the licence): headings, bold/italic/underline,
  lists, quotes, links, images by URL, undo; **HTML** switches to the source.
  The value is stored as HTML and shown like the upstream home page news:
  Angular's sanitizer removes scripts, styles, event attributes and
  `javascript:` links. A text with markup the visual editor does not support
  (CSS classes, `<div>`, tables, Markdown) opens in HTML source mode, so it is
  not altered by accident; switching it to the visual editor asks first.
  The editor reads the stored HTML only in an inert document (no scripts,
  no event handlers, no image loads), so markup saved through the REST API,
  e.g. `<img onerror=...>`, does not run in the administrator's browser either.
- Markdown: with `DSPACE_MARKDOWN_ENABLED=true` the texts are also run through
  Markdown, which leaves HTML as it is, so texts from the visual editor look
  the same either way. Markdown syntax is only interpreted with that setting
  and must be typed in HTML source mode.
- Deposit licence: plain text in a monospace box. The submitter sees it as
  written (line breaks kept); the accepted text is stored with the item as
  `license.txt`, so avoid HTML. Per-collection licences (*Edit collection* →
  *Licence*) still take precedence over it.
- *End user agreement* in the administrator menu (upstream page) edits the
  same `dc.rights` values, with the same visual editor and one tab per
  language; use it when all users must accept a changed agreement again (it
  offers that when saving).

When does a change show up:

- pages: at the next page load. Pages rendered on the server for search engine
  bots are cached for up to a day (the UI's `cache.serverSide.botCache`);
  people are not served from that cache.
- Licence step: in a new submission; a browser tab that already showed it may
  keep the old text until it is reloaded. Submissions already accepted keep the
  licence they accepted.

The values are stored on the DSpace *Site* object (`/server/api/core/sites`), so
they are kept in database backups and are public, like the pages they feed.
The stack defines the `dspace.cms.privacy-statement`, `dspace.cms.deposit-license`,
`dspace.cms.footer-bottom`, `dspace.cms.robots` and `dspace.cms.seeded` fields (backend image, registry file
`iplweb-cms-types.xml`, loaded at every start).

How it works: the *Site texts* page and its editor are a frontend overlay
(`images/frontend/overlay/src/app/admin/admin-edit-cms-metadata/`; the editor,
`src/app/shared/iplweb-html-editor/`, is [TipTap](https://tiptap.dev), loaded
only in the browser, so server-side rendering is unaffected; the upstream
*End user agreement* page is overlaid in `admin/admin-edit-user-agreement/` to
use it, its saving and re-acceptance unchanged); the footer template is patched to show its text
without `homePage.showTopFooter` (which would also show placeholder text when
empty), and the bottom bar is the footer component in the overlay
(`src/app/footer/`) with its template patched there too. The list of fields
is upstream's `cms.metadataList`, and, as upstream since DSpace 10.2,
`homePage.editHomeHeader: false` / `homePage.editHomeNews: false` take the home
page header / home page text off the page (`homePage.showTopFooter` does not hide
the footer text here, since the stack shows it anyway). The copying is `SeedSiteTexts` in the backend overlay, run by
`dspace-seed-site-texts` from the entrypoint.

News items ("Aktualności") are edited on their own administrator page and
stored in their own Site field: see [News](news.md).

## Privacy statement and end user agreement files

`texts/privacy.<lang>.html` and `texts/end-user-agreement.<lang>.html` are HTML
fragments (paragraphs, headings `<h2>`, lists, links). They are copied into the
UI once (above) and are also shown on `/info/privacy` and
`/info/end-user-agreement` when no text is set there. The page heading comes from
the translations `info.privacy.head` / `info.end-user-agreement.head`. Angular
removes scripts, styles and event attributes from them.

- `site.example/` ships generic Polish and English texts for an institutional
  repository. They are a **template, not legal advice**: fill in the places in
  `[brackets]`, have them reviewed by your institution, and remove the note at
  the top — before going live, either in the files (then
  `make reseed-texts`) or directly in the UI.
- An installation whose `site/` was created before these files existed does
  not get them automatically: copy them from `site.example/texts/` and restart
  the backend (or run `make reseed-texts`).
- A language without its own file falls back, on the pages, to the file of the
  default UI language (`UI_DEFAULT_LANGUAGE`, else the first of `UI_LANGUAGES`;
  `en` when `UI_LANGUAGES` is unset), if there is one, else to the upstream text.
- Avoid HTML comments in the files: they would be copied into the UI as well.

How it works: the image patches the two Angular templates at build time
(`images/frontend/site/patch-templates.js`; the privacy page also gets a small
component in `images/frontend/overlay/` that reads the Site field) to show the
Site field, else a translation key if it is set; at start, `apply-site.js` puts
the file contents into those keys.

## UI configuration

`ui/config.yml` uses the format of dspace-angular's `config.yml`
(`config/config.example.yml` upstream) and is read after the built-in
configuration and the generated languages (`UI_LANGUAGES`); `DSPACE_*` variables
in `.env` still win over it. Use it for what `.env` cannot express: lists
(themes, browse-by settings, ...). A list replaces the default list as a whole.

## Deposit licence

`license/default.license` is the initial text of the licence the submitter
accepts in the last step of a submission (DSpace `config/default.license`): it
is copied into *Site texts* → *Deposit licence* once per UI language (above),
and what is saved there wins; the file is used only while the UI text is empty. DSpace looks for
`default_<language>.license` for the submitter's UI language first, so
`site.example/` ships a generic Polish licence as `default.license` and its
English version as `default_en.license`. **Have the text reviewed by your
institution** before going live.

The backend learns the UI languages from `UI_LANGUAGES` / `UI_DEFAULT_LANGUAGE`
(it sets DSpace's `webui.supported.locales` and `default.locale` from them, unless
those are set in `.env`); without that, DSpace would answer every language with
the English files.

A collection can have its own licence: *Edit collection* → *Licence* in the UI
(stored in the database, not in `site/`); it takes precedence over both.

How it works: the backend image replaces DSpace's `LicenseServiceImpl` with a
subclass (`images/backend/overlay/dspace/modules/additions/`) that reads the
Site field on every call and falls back to the upstream file lookup.

## DSpace configuration files

Any file under `dspace-config/` replaces the file with the same path under
`/dspace/config/` in the backend and cron containers, e.g.:

- `dspace-config/local.cfg` — DSpace settings (environment variables from `.env`
  still win over it); handy for long or multi-line values;
- `dspace-config/emails/*` — e-mail templates (the image has Polish versions of
  all of them, see [Configuration](configuration.md#e-mails));
- `dspace-config/submission-forms.xml`, `item-submission.xml` — submission forms.

Copy the upstream file out of the image first and edit it, e.g.
`docker compose cp backend:/dspace/config/submission-forms.xml site/dspace-config/`.
Restart `backend` and `cron` after a change; wrong XML stops the backend from
starting (check `docker compose logs backend`).

### Submission forms: fields for published works

The stock submission form of the backend image (form `traditionalpageone`,
used by every collection without a form of its own) has the fields a
repository of a university's publications needs and the upstream DSpace 10.2
form lacks. All of them are fields of DSpace's default metadata registries
(Dublin Core and OpenAIRE), except the BPP address:

| In the form (Polish label) | Stored as | What |
|---|---|---|
| **Editor** (*Redaktor*), repeatable, right after *Author* | `dc.contributor.editor` | the editors of an edited book, or of the book a chapter is in; *Family name, Given names* as for authors |
| **Journal or book** (*Czasopismo lub książka*), right before *Series/Report No.* | `dc.relation.ispartof` | the journal, book or conference proceedings the work appeared in |
| **Volume** (*Tom*) and **Issue** (*Numer (zeszyt)*), one row, after it | `oaire.citation.volume`, `oaire.citation.issue` | the volume and issue of the journal |
| **First page** (*Pierwsza strona*) and **Last page** (*Ostatnia strona*), one row, after them | `oaire.citation.startPage`, `oaire.citation.endPage` | the pages of the work in the journal or book |
| *Identifiers* → **DOI** | `dc.identifier.doi` | the DOI of the work, e.g. `10.1234/abcd.5678` |
| *Language* → **Polish** (*Polski*), first after *N/A* | `dc.language.iso` = `pl` | upstream's language list has no Polish |
| *Identifiers* → **BPP** | `dc.identifier.bpp` | the address of the work's record in BPP (Bibliografia Publikacji Pracowników), a full URL, e.g. `https://bpp.example.edu.pl/bpp/rekord/…` |
| **Licence** (*Licencja*) and **Licence URL** (*Adres licencji*), one row at the end of the second page (`traditionalpagetwo`) | `dc.rights`, `dc.rights.uri` | the licence of the work: its name (`CC BY 4.0`) and address (`https://creativecommons.org/licenses/by/4.0/`) |

All are optional and shown for every type of work: the form does not hide them
by type (`type-bind`). In DSpace a type-bound field is shown only when the
item's `dc.type` is literally one of the listed values (`Article`,
`Book chapter`...), so it would stay hidden until the submitter picks the
type, which in this form comes below these fields, and for good on a site
that renamed its types (e.g. to Polish); a value typed before the type changed
would also vanish from the form. Hints say what each field is for instead.

With `FRONTEND=plain` the two licence fields are one: **Licence**, a choice
from plain's licence list (CC BY, BY-SA, BY-NC, BY-NC-SA, BY-ND, BY-NC-ND 4.0,
CC BY-NC-ND 3.0 PL, CC0, "All rights reserved", or none), which sets the
name and the address together, the same choice as in the *Licence* tab of
item editing; another list comes from plain's `LICENSES_FILE` (plain's README,
"Licence list"). dspace-angular shows them as two text boxes. DSpace saves in a
submission only the fields of its form, so the form needs both.

DOI and BPP are two more types in the drop-down of the *Identifiers* field
(after ISBN), so a submitter can add several identifiers of different types.
A DOI stored this way is the same `dc.identifier.doi` as from a field of its
own: citation export, Google Scholar's `citation_doi` tag, ORCID and OAI-PMH
read the metadata field, not the form. A submission form cannot check the
value per type (a `<regex>` applies to the whole field, all types), so nothing
enforces that the BPP value is a URL or the DOI a DOI. `dc.identifier.bpp` is
defined by the backend image (registry file `iplweb-types.xml`, loaded at every
start), so it exists in every installation, whatever its forms.

**Upgrading.** An installation without its own form gets the new fields with
the new backend image: they are optional, change no stored data and need no
reindex. Version 0.2.0 had the journal field as *Journal* (*Czasopismo*); it is
the same `dc.relation.ispartof`, now labelled *Journal or book*.

**An installation with its own `site/dspace-config/submission-forms.xml`** keeps
its form as it is: the image edits only the upstream file. (A file copied out
of the image as shown above already has the fields.) To offer the same fields,
add the two pairs at the end of the `common_identifiers` list:

```xml
        <value-pairs value-pairs-name="common_identifiers" dc-term="identifier">
            ...
            <pair>
                <displayed-value>DOI</displayed-value>
                <stored-value>doi</stored-value>
            </pair>
            <pair>
                <displayed-value>BPP</displayed-value>
                <stored-value>bpp</stored-value>
            </pair>
        </value-pairs>
```

the editor after the author row (an author field of input type `name` instead
of `onebox` calls for `name` here too):

```xml
            <row>
                <field>
                    <dc-schema>dc</dc-schema>
                    <dc-element>contributor</dc-element>
                    <dc-qualifier>editor</dc-qualifier>
                    <repeatable>true</repeatable>
                    <label>Editor</label>
                    <input-type>onebox</input-type>
                    <hint>Enter the editor's name (Family name, Given names). For a chapter: the editors of the book.</hint>
                    <required></required>
                </field>
            </row>
```

and the journal or book with its volume, issue and pages, e.g. before the
`dc.relation.ispartofseries` row of `traditionalpageone`:

```xml
            <row>
                <field>
                    <dc-schema>dc</dc-schema>
                    <dc-element>relation</dc-element>
                    <dc-qualifier>ispartof</dc-qualifier>
                    <repeatable>false</repeatable>
                    <label>Journal or book</label>
                    <input-type>onebox</input-type>
                    <hint>The journal, book or conference proceedings this work appeared in.</hint>
                    <required></required>
                </field>
            </row>
            <row>
                <field>
                    <dc-schema>oaire</dc-schema>
                    <dc-element>citation</dc-element>
                    <dc-qualifier>volume</dc-qualifier>
                    <repeatable>false</repeatable>
                    <label>Volume</label>
                    <style>col-md-6</style>
                    <input-type>onebox</input-type>
                    <hint>The volume of the journal or of a multi-volume book.</hint>
                    <required></required>
                </field>
                <field>
                    <dc-schema>oaire</dc-schema>
                    <dc-element>citation</dc-element>
                    <dc-qualifier>issue</dc-qualifier>
                    <repeatable>false</repeatable>
                    <label>Issue</label>
                    <style>col-md-6</style>
                    <input-type>onebox</input-type>
                    <hint>The issue (number) of the journal.</hint>
                    <required></required>
                </field>
            </row>
            <row>
                <field>
                    <dc-schema>oaire</dc-schema>
                    <dc-element>citation</dc-element>
                    <dc-qualifier>startPage</dc-qualifier>
                    <repeatable>false</repeatable>
                    <label>First page</label>
                    <style>col-md-6</style>
                    <input-type>onebox</input-type>
                    <hint>The page of the journal or book the work starts on.</hint>
                    <required></required>
                </field>
                <field>
                    <dc-schema>oaire</dc-schema>
                    <dc-element>citation</dc-element>
                    <dc-qualifier>endPage</dc-qualifier>
                    <repeatable>false</repeatable>
                    <label>Last page</label>
                    <style>col-md-6</style>
                    <input-type>onebox</input-type>
                    <hint>The page the work ends on.</hint>
                    <required></required>
                </field>
            </row>
```

and the licence, e.g. at the end of `traditionalpagetwo` (plain makes one
choice of the two only when both are in the same form):

```xml
            <row>
                <field>
                    <dc-schema>dc</dc-schema>
                    <dc-element>rights</dc-element>
                    <dc-qualifier></dc-qualifier>
                    <repeatable>false</repeatable>
                    <label>Licence</label>
                    <style>col-md-6</style>
                    <input-type>onebox</input-type>
                    <hint>The licence the work is published under, e.g. CC BY 4.0.</hint>
                    <required></required>
                </field>
                <field>
                    <dc-schema>dc</dc-schema>
                    <dc-element>rights</dc-element>
                    <dc-qualifier>uri</dc-qualifier>
                    <repeatable>false</repeatable>
                    <label>Licence URL</label>
                    <style>col-md-6</style>
                    <input-type>onebox</input-type>
                    <hint>The address of the licence, e.g. https://creativecommons.org/licenses/by/4.0/</hint>
                    <required></required>
                </field>
            </row>
```

A form of its own may bind these rows to its types, e.g.
`<type-bind>Article,Book chapter</type-bind>` after `<style>` (or after
`<label>`), with the exact `dc.type` values of its list and the *Type* field
on an earlier page. The BPP address can also be a field of its own instead of
a drop-down type (`<dc-element>identifier</dc-element>`,
`<dc-qualifier>bpp</dc-qualifier>`, input type `onebox`); only then can it have
a `<regex>`, e.g. `^https?://.+`. The same goes for the DOI; then remove the
`doi` pair, as a form must not have the field twice. Restart `backend` and
`cron` after the change.

**Labels in Polish.** The REST API sends the labels, hints and "required"
messages as they are written in `submission-forms.xml` (trimmed; line breaks
and indentation inside a text stay), and the Angular UI passes them through its
translations, with the text itself as the key. The UI image translates every
text of the forms of the default submission — `traditionalpageone`,
`traditionalpagetwo` and the file form of the upload step
(`bitstream-metadata`), the rows above included — and the displayed values of
their value pairs (types, languages, identifier types, audio/video types), in
`images/frontend/i18n/pl.overrides.json5`; the 0.2.0 *Journal* label and hint
are still translated. A form of its own gets these translations wherever it
keeps the exact English text; other texts can be translated the same way in
`i18n/pl.json` (e.g. `"Identifiers": "Identyfikatory"`). Acronyms (*DOI*,
*BPP*, *ISSN*, ...), *Audio* and *Preprint* need no translation. The Angular UI
translates labels, hints and messages but shows the entries of a drop-down
(type, language) as the REST API sends them, in English; dspace-plain
translates those too. Stored values do not change: `dc.type` and
`dc.language.iso` keep upstream's values. A form with different texts per
language is a `submission-forms_pl.xml` next to `submission-forms.xml`:
DSpace serves it to the UI in Polish (`pl` in `UI_LANGUAGES`), so it must have
the same forms and fields.

**Harvesters, citations and search.** In OAI-PMH, the `oai_dc` format gives
every `dc.identifier.*` as `dc:identifier`, every `dc.relation.*` as
`dc:relation` and the editors as `dc:contributor`, so the DOI, the BPP
address, the journal or book and the editors appear there (and in `dim`)
without any configuration, once the item is in the OAI index (the usual
`oai import`); `oai_dc` has no place for volume, issue or pages. The
`oai_openaire` format gives the editors as contributors of type *Editor* (and,
when the work has no authors, as its creators; [Differences from upstream](upstream-differences.md#openaire-v4-records-oai_openaire)) and
the volume, issue and pages as `oaire:citationVolume`, `citationIssue`,
`citationStartPage` and `citationEndPage`; its `oaire:citationTitle` comes
from `oaire.citation.title`, not from `dc.relation.ispartof`, so the journal
title is not in that format. These are the fields DSpace's own Crossref and
ORCID integrations use as well: the Crossref import writes the container
title to `dc.relation.ispartof`, the editors to `dc.contributor.editor` and
volume and issue to `oaire.citation.*` (the DOI it writes as
`https://doi.org/…` to `dc.relation.hasversion`, not to `dc.identifier.doi`),
and ORCID takes the journal title and the editors from them. Citation export
reads all of them ([Citation](citation.md)). The *Full item record* page
shows them; the item page of the Angular UI shows the DOI, not the editors,
journal, volume, issue or pages. Discovery needs no change; no search filter
is added. If the repository mints DOIs itself (DSpace's DOI identifier
provider, off by default), it writes them to `dc.identifier.doi` too, and
recognises its own by the configured prefix, so a publisher's DOI entered in
the form is not taken for one.

## Subject vocabulary

`SUBJECT_VOCABULARY` in `.env` (configurator: *Search and browse*) chooses the
controlled vocabulary of the stock form's subject keywords, and with it the
hierarchical browse:

| Value | What |
|---|---|
| `dyscypliny` | the Polish classification of fields of science and the arts and scientific and artistic disciplines ("Dziedziny nauki i dziedziny sztuki oraz dyscypliny naukowe i artystyczne"), the annex to the regulation of 11 October 2022 (Dz.U. 2022 poz. 2202, as amended in 2023; consolidated text Dz.U. 2025 poz. 211): 10 fields, 55 disciplines, the classification POL-on and BPP use. **The default of a new installation** (`.env.example`). |
| `srsc` | upstream's Swedish Research Subject Categories (English). Also what an `.env` without the setting gets (installations from before it), and what `make adopt` proposes for a taken-over DSpace. |
| any other name | your own `site/dspace-config/controlled-vocabularies/<name>.xml` (format: upstream's `controlledvocabulary.xsd`) |

What changes with it:

- **Submission:** the *Subject Keywords* field (`dc.subject`, in the forms
  `traditionalpagetwo` and `openairePublicationPagetwoForm`) suggests the
  vocabulary's entries; free keywords can still be typed, as with srsc. A chosen
  discipline is stored with its field, e.g.
  `Dziedzina nauk inżynieryjno-technicznych::inżynieria bezpieczeństwa`
  (upstream's `vocabulary.plugin.<name>.hierarchy.store`, on by default).
- **Browse:** *Browse → By field and discipline* (`/browse/dyscypliny`) shows
  the tree; choosing entries searches with the *Subject* filter, and choosing
  a field finds the items of all its disciplines (backend patch
  `hierarchical-ancestors-keyword.patch`, [Upstream differences](upstream-differences.md#hierarchical-browse-of-a-node-with-children)). In Angular the
  *Subject* filter of the search sidebar opens the same tree
  (`DSPACE_VOCABULARIES_0_VOCABULARY`, which follows `SUBJECT_VOCABULARY`
  unless set itself).
- Nothing else: no database or Solr schema change, no reindex. Items described
  with srsc keep their keywords (they stay in `dc.subject`, in the *Subject*
  facet and in OAI-PMH as `dc:subject`); only the srsc tree disappears from the
  browse menu.

**Apply** with `make up` after editing `.env` (it recreates backend, cron and
the frontend). At start the backend and cron containers replace
`<vocabulary>srsc</vocabulary>` in the image's `submission-forms.xml` (the log
says `site: config/submission-forms.xml from SUBJECT_VOCABULARY=…`); an unknown
name stops the start with a message. **An installation with its own
`site/dspace-config/submission-forms.xml`** (or `submission-forms_<lang>.xml`)
keeps its form as it is (the log says so): put
`<vocabulary>dyscypliny</vocabulary>` in its `dc.subject` field(s) yourself.

**With dspace-plain** (`FRONTEND=plain`), the browse menu, page title and tree
description of `dyscypliny` come from `site/i18n/pl.json` and `en.json`, which a
new installation gets from `site.example/i18n/` (Angular has them built in). An
existing installation switching to `dyscypliny` copies those keys into its own
`site/i18n/*.json`; until then dspace-plain shows the translation keys instead
(`browse.by.dyscypliny`, …). A vocabulary of your own needs the same keys with
its name.

**Languages.** The entries are the official Polish names in every UI language;
the English name of each is its note (`<hasNote>`), which the tree shows when
the pointer rests on an entry. DSpace can read a vocabulary per language
(`<name>_<locale>.xml`, chosen by the request's language), but it stores the
entry's *label* as the value and the browse searches for that value, so an
English file would store English values next to the Polish ones and the English
tree would not find items described in Polish. (Upstream's own example of a
localised vocabulary stores the entry's *id* instead, `storeIDs = true`, which
would put codes such as `DS010210N` into `dc.subject` and the facet.) The ids of
the disciplines are their POL-on codes; the fields are `dziedzina-01` …
`dziedzina-10` (the regulation's numbers).

**Why `dc.subject`, not a field of its own.** DSpace builds a hierarchical
browse only for a vocabulary whose field is covered by a Discovery search filter
(`dc.subject.*` for *Subject*, a hierarchical filter split at `::`). A
separate field (e.g. `dc.subject.discipline`) would need a new filter in every
Discovery configuration of `discovery.xml` and a reindex, and its values would
still show in the *Subject* facet. `dc.subject` is where upstream puts srsc, so
harvesters and other DSpace software see what they expect.

**Hide the tree** without changing the form: upstream's
`webui__P__browse__P__vocabularies__P__disabled=dyscypliny` in `.env`
(`webui.browse.vocabularies.disabled`, comma-separated names).

## Descriptors of the National Library (DBN)

`SUBJECT_DBN=true` in `.env` (off by default) adds the field *National Library
of Poland descriptors* (*Deskryptory Biblioteki Narodowej*, `dc.subject.dbn`)
to the stock form, right after the subject keywords, in `traditionalpagetwo`
and `openairePublicationPagetwoForm`. It suggests the descriptors of the
National Library of Poland (DBN, the subject headings of the BN catalogue and
of most Polish library catalogues) while you type, and takes only those
(`<vocabulary closed="true">dbn</vocabulary>`). The subject keywords stay as
they are: free keywords of the authors, with the suggestions of
`SUBJECT_VOCABULARY`.

- **Suggestions, best match first:** the heading equal to what you typed, then
  headings starting with it, headings with a word starting with each typed
  word (in any order: *kryzysowe zarządzanie* finds *Zarządzanie kryzysowe*),
  headings containing it; then the same for the other forms of a heading (BN's
  "see" references: *Absorbcja* finds *Absorpcja*, *Bezpieczeństwo pożarowe*
  finds *Ochrona przeciwpożarowa*). Shorter headings first, then alphabetical.
  Case and Polish letters do not matter (*pozar* finds *Pożar*). The authority
  source `pl.iplweb.dspace.authority.DbnAuthority` (ours, in the image) keeps
  the list in memory: about 100 MB, read on the first search after a start
  (about a second), then a few hundredths of a second a search. Upstream's XML
  vocabularies list matches in file order and read the file again on every
  search (about 0.4 s for this list), hence our own.
- **The list:** `config/dbn/dbn.tsv`, built into the image, about 103 000
  subject (150), form/genre (155) and chronological (148) descriptors of the
  BN authority file, from [data.bn.org.pl](https://data.bn.org.pl/) (licence
  CC0 1.0). One descriptor a line, tab-separated: BN record number, heading,
  DBN domain, other forms. The geographic descriptors (151, about 68 000 more)
  are left out: they would double the memory and the time of a search.
- **What is stored:** the heading, without an authority key, as with the
  subject keywords' vocabulary. Search, browse and OAI-PMH need no
  configuration and no reindex: the *Subject* filter and the subject browse
  index cover `dc.subject.*`, so a descriptor is found like a keyword, and
  OAI-PMH's `oai_dc` gives it as `dc:subject`.
- **Item page** (dspace-plain): a row *Deskryptory BN* under the keywords, each
  descriptor a link to the search by subject; Google Scholar's
  `citation_keywords` lists both.
- **Existing items** keep their keywords; descriptors are added by editing the
  item.
- **Own form** (`site/dspace-config/submission-forms.xml`): left as it is (the
  log says so); add the field there yourself, as above. The authority source
  `dbn` is registered either way.
- **Own list:** `site/dspace-config/dbn/dbn.tsv` replaces the built-in one at
  start, e.g. one with the geographic descriptors
  (`scripts/dbn-vocabulary.py harvest --kinds unknown,geography`, then
  `build --kinds unknown,geography`).

**Apply** with `make up` after editing `.env` (backend and cron); the log says
`site: config/submission-forms.xml from SUBJECT_DBN=true (descriptors field in 2 form(s))`
and `site: config/modules/authority.cfg from SUBJECT_DBN=true (descriptors searched best match first)`.
The field itself, `dc.subject.dbn`, is in the registry of every installation
(`iplweb-types.xml`), used or not.

**Refresh the list** (BN changes its file daily; a refresh a few times a year
is plenty): `scripts/dbn-vocabulary.py harvest` pages through the API of
data.bn.org.pl (about half an hour, resumable, kept in `~/.cache/dbn`; delete
that directory to start from scratch), then
`scripts/dbn-vocabulary.py build -o images/backend/overlay/dspace/config/dbn/dbn.tsv`.
A running backend reads a changed file on the next search. A descriptor BN has
renamed keeps its old form in items described before; the new one appears in
the list.

## Temporarily unavailable page

While the web interface does not answer (it is starting, restarting or down)
the proxy answers its pages with a short apology in Polish and English instead
of an empty `502 Bad Gateway`. The page comes with status 503, `Retry-After:
120` and `Cache-Control: no-store`: search engines, Google Scholar included,
treat it as a short outage, keep the pages they have and come back, instead of
indexing the apology. Only GET and HEAD requests of the interface get it;
`/server` (REST API, OAI-PMH, sitemaps), `/mcp`, `/cronicle` and form
submissions keep the plain error, because harvesters and scripts need the
status, not an HTML page. `/robots.txt` gets the standard rules (see
*robots.txt* above).

The default page is `proxy/maintenance/maintenance.html` in the stack
repository. To use your own text, put a complete HTML document at
`site/maintenance.html`; it is read on every request, so no restart is needed
(the first time, after adding the file, `docker compose up -d proxy` is enough
on an installation from before this page, to mount `site/`). Keep it
self-contained: the interface that would serve stylesheets, fonts and the logo
is the one that is down, and the Content-Security-Policy of the interface
applies, so use an inline `<style>` and `data:` images, and no scripts.

The page is shown by the stack's own proxy, so it needs the proxy to be
running. Behind another reverse proxy (`docker-compose.behind-proxy.yml`, e.g.
the nginx of bpp-deploy), that proxy shows its own error when the whole stack
is down; give it an `error_page 502 503 504` of its own if you want the same
page there.

## Caching

Translations, logo, favicons and banner keep their file names when replaced. The
Caddy configuration makes browsers revalidate those files (`Cache-Control:
no-cache`) instead of caching them for a week, so a change is visible on the next
page load. Behind another reverse proxy, make sure it does not cache them longer.
