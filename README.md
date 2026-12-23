# dspace-iplweb

**The simplest way to run a complete, ready-made [DSpace](https://dspace.org/) 10.**

dspace-iplweb has two aims: **stay compatible with standard DSpace** (built
from the official release tags, same database, REST API and OAI-PMH, no fork,
no lock-in), and **add simple, convenient features** that institutions running
a repository need every day: an appearance designer with ready-made looks,
light and dark mode, quick search, citation export, share and follow buttons,
news, and a configurator instead of hand-edited configuration files.

📖 **Documentation: [iplweb.github.io/dspace-iplweb](https://iplweb.github.io/dspace-iplweb/)**
· [Quick start](https://iplweb.github.io/dspace-iplweb/quick-start/)
· [Feature tour](https://iplweb.github.io/dspace-iplweb/features/)

![The appearance designer: ready-made sets and a live preview](docs/img/designer-sets.webp)

## Quick start: three steps

On a Linux server with Docker (Compose plugin), `make`, 8 GB RAM and a domain
pointing to it:

    # 1. download
    git clone --branch v0.5.10 https://github.com/iplweb/dspace-iplweb.git && cd dspace-iplweb
    # 2. configure in the browser: address, administrator e-mail, mail server
    make web-configure
    # 3. start, then create the administrator
    make up && make create-admin

Then open your address, log in and choose the look in *Administration →
Appearance*. Details: [Quick start](docs/quick-start.md), [Installation](#installation).

## What it looks like

16 ready-made looks, each with a light and a dark version, all chosen and
published in the browser:

![The home page in each of the 16 ready-made looks](docs/img/presets-collage.webp)

| | |
|---|---|
| ![Page layout step](docs/img/designer-layout.webp) | ![Colour scheme step](docs/img/designer-colours.webp) |
| *Page layout: menu, banner, results, item page, footer* | *Colour scheme: 16 palettes, light and dark, WCAG-checked* |
| ![Phone preview](docs/img/designer-mobile.webp) | ![History of published looks](docs/img/designer-history.webp) |
| *Preview on desktop, tablet and phone* | *History, export and one-click rollback* |
| ![Quick search](docs/img/quick-search.webp) | ![Citation export](docs/img/cite.webp) |
| *Quick search: press `/` anywhere* | *Cite: APA, MLA, Chicago, BibTeX, RIS…* |
| ![Follow a collection](docs/img/follow.webp) | ![Results as a picture gallery](docs/img/search-gallery.webp) |
| *Follow: e-mail notifications and RSS* | *Results as list, cards or picture gallery* |
| ![Dark mode](docs/img/home-university-dark.webp) | ![The configurator](docs/img/configurator.webp) |
| *Light and dark mode for visitors* | *Configurator for `.env`, in 9 languages* |

More in the [feature tour](docs/features.md).

## Why

Upstream DSpace says its published Docker images are "not production ready" and
recommends building your own. This repository builds its own images and releases
the stack as a whole: one version for all services, tested together.

## What it adds to standard DSpace

dspace-iplweb is a distribution of DSpace, not a fork: the images are built from
the unmodified upstream release tags, and everything below is added on top.

### Compatible with standard DSpace

- **Same DSpace.** Backend and UI are built from the official `DSpace/DSpace` and
  `DSpace/dspace-angular` tags (`dspace-10.2`). Our additions are new files plus
  a few small text patches that stop the build if upstream changes the patched
  code, instead of silently drifting. The same holds for the upstream fixes we
  apply before they are released (see [below](#fixes-from-upstream-not-yet-released)).
- **Same data.** The database schema is the upstream one, migrated by DSpace
  itself (the [two-factor login](docs/two-factor.md#data), when `TWO_FACTOR_KEY` is
  set, keeps its data in separate `iplweb_two_factor*` tables beside it). Our settings and texts are ordinary DSpace metadata on the Site object
  (`dspace.cms.*` fields from an extra registry file). One extra item field,
  `dc.identifier.bpp` (link to the work in the BPP bibliography), comes from
  another registry file; harvesters see it like any other `dc.identifier`.
  So does `dc.subject.dbn` (National Library of Poland descriptors, filled
  only with `SUBJECT_DBN=true`), which harvesters see as a `dc:subject`.
  The assetstore is untouched.
- **Same interfaces.** The REST API, OAI-PMH, handles, statistics and Discovery
  behave as in standard DSpace, so harvesters, OpenAIRE and other clients see a
  normal DSpace. One opt-in exception: with `oai.bitstream.url.type = rest`
  OAI-PMH records link files to the REST API instead of the UI download page,
  which changes the URLs harvesters see. The default (`ui`) keeps them as in
  standard DSpace. Another: with `rest.authn.login.allow-auth-cookie = true` a
  login through the REST API may also return the auth token in a cookie when
  the client asks for it (`setCookie=true`); without that parameter the login
  is the standard one. With `TWO_FACTOR_KEY` set, a password login of a user who
  turned on the two-factor login needs a second request with a code; other
  users' logins are the standard ones. And one change on by default: facet value search
  (`/api/discover/facets/<facet>?prefix=`) and browse "starts with"
  (`/api/discover/browses/<index>/entries?startsWith=`) ignore diacritics, so
  they return more matches than standard DSpace (*lodz* finds *Łódź*) and sort
  *Ł* among the *L*s; the values themselves and filters on them are unchanged
  (`discovery.fold-diacritics = false` restores the standard behaviour, after a
  reindex). A filter on a node with children of a hierarchical
  vocabulary (the *Subject* filter `equals` *Dziedzina nauk humanistycznych*)
  finds the items below it, where standard DSpace finds none. Also on by
  default: search (Discovery, also through the REST API) no longer finds an
  item by the text of a file anonymous visitors may not download, nor quotes
  it, and the REST API no longer lists that extracted text
  (`TEXT_EXTRACTION_PUBLIC_ONLY=false` restores the standard behaviour). Opt-in as well: with `AUTHOR_AUTHORITY_KEYS=true` authors and
  editors accept an authority key (BPP's `bpp:<id>|orcid:<iD>`), which
  standard DSpace refuses on these fields; the REST API and OAI-PMH's `xoai`
  format then return the key with the name, the database schema is the same,
  and search, facets and the author browse still go by the name.
  `AUTHOR_SUGGEST` (opt-in) adds an authority source for authors and editors:
  the REST API then has one more vocabulary (`IplwebAuthor`) and the form
  definition names it for these fields; stored values and harvested records
  look the same as with keys sent by BPP.
  The REST API has one endpoint more, and no upstream endpoint changes:
  `/api/iplweb/statistics/downloads`, file downloads in a period for site
  administrators (below), read from the standard statistics core.
  `HANDLE_INTERNAL_ONLY=1` (opt-in) only changes what the plain interface and
  the Polish e-mails show: handles stay in the REST API, OAI-PMH and the
  database. On by default: OAI-PMH's `oai_openaire` format (the `openaire4`
  context) gives valid records of the OpenAIRE Guidelines for Literature
  Repositories v4 where standard DSpace's are not (below), so OpenAIRE sees
  editors with their role, edited works with creators, an item's own DOI and
  ISBN as its identifiers and ISO 639-3 languages; the other formats are
  unchanged. The Polish subject vocabulary (below) uses DSpace's own mechanism
  on the same field as upstream's srsc (`dc.subject`), so it changes the values
  new items get, not the schema or the interfaces.
- **No lock-in.** The database and assetstore can be run by a standard DSpace
  10.2 (or 10.1: 10.2 changes neither the database schema nor Solr); our extra metadata is simply unused there.
- **Takes over existing installs.** `make adopt` takes over a DSpace 7, 8 or 9
  installed the classic way (see [Installation](#installation)).

### For visitors and repository staff (user interface)

- **Two web interfaces to choose from** at configuration time (`FRONTEND`):
  [dspace-plain-frontend](https://github.com/iplweb/dspace-plain-frontend),
  pages rendered on the server without Angular (fast, light, usable without
  JavaScript, with this stack's additions as plugins), the default of a new
  installation; or the stock Angular UI with everything listed below. The
  same addresses and data either way; `make configure`, then `make up`
  switches. An installation from before the setting keeps Angular. What each
  covers: [docs/frontend.md](docs/frontend.md).
- **Appearance designer** in the browser (*Administration → Appearance*), with a
  live preview and no image rebuild (see [docs/appearance.md](docs/appearance.md)):
  - two steps: *page layout* (13 layouts: menu at the top, side or bottom,
    mega menu, banners, results as a list, cards or gallery, item page variants,
    footers) and *colour scheme* (16 palettes) with self-hosted fonts;
  - 16 ready-made sets, custom CSS with an editor, "imitate a site";
  - history of published versions with one-click rollback, and a safe mode
    (`?appearance=safe`).
- **Light and dark mode** in every theme, with a switch in the header next to the
  language menu. Visitors' choice is remembered, and the system setting is
  followed until they choose.
- **Contrast checked automatically.** Every palette passes WCAG AA in both modes,
  enforced by tests; one palette is high contrast (AAA, larger type).
- **News** ("Aktualności"): the latest items on the home page, an archive at
  `/news`, and pages with their own title and social media previews. Admins
  write them in a visual editor (see [docs/news.md](docs/news.md)). An item
  marked `"unlisted": true` (dspace-plain's "Not listed") keeps its page but
  stays off the home page block and the archive. Hidden items are kept in
  their own Site field (`dspace.cms.news-hidden`), which the REST API returns
  to site administrators only (`metadata.hide`).
- **Site texts without Markdown.** Header text, banner text, footer (including
  the "DSpace software copyright" bar), privacy statement, end user agreement and
  deposit licence are edited in a WYSIWYG editor, under human-readable names.
  The texts are prefilled in Polish and English.
- **robots.txt edited in the UI** (dspace-plain): *Site texts → robots.txt*
  replaces the standard rules, e.g. with `Disallow: /` on a test or temporary
  server, without touching files; `{sitemap}` stands for the sitemap address.
  Empty: the standard rules. While the interface does not answer, the proxy
  serves the standard rules itself instead of a 502. Needs a dspace-plain
  image after 0.1.6 (field `dspace.cms.robots`, see
  [docs/site.md](docs/site.md#texts-administrators-edit-in-the-ui)).
- **Google Search Console verification file without copying files**:
  `GOOGLE_SITE_VERIFICATION=google<hex>.html` in `.env`, and the proxy answers
  that address with the content Google expects
  ([docs/configuration.md](docs/configuration.md#google-search-console)).
- **"Temporarily unavailable" page** (since 0.4.5) while the web interface does not answer
  (starting, restarting, down): the proxy shows a short Polish and English
  apology instead of an empty 502, with status 503 and `Retry-After`, so
  search engines keep their copy and come back later. `site/maintenance.html`
  replaces the text. The REST API, OAI-PMH and `/mcp` keep their plain error
  for harvesters and scripts
  ([docs/site.md](docs/site.md#temporarily-unavailable-page)).
- **Statistics pages readable in every theme.** Standard DSpace paints white
  table rows under dark themes; here they follow the theme.
- **Statistics with a world map** (dspace-plain): countries coloured by their
  views on the statistics of items, collections, communities and the whole
  repository, drawn on the server (no external map service); months and
  country names in the page's language. The repository page also lists its
  countries and cities (read from the stack's Solr statistics core, which
  upstream's reports do not give for the Site) and only the most viewed items
  visitors can find (no withdrawn or non-discoverable ones). No change to the
  REST API or the statistics data.
- **File downloads in a period, for Excel** (both web interfaces):
  *Administration → File downloads* (`/statistics/downloads`, site
  administrators; the statistics pages link to it) lists the downloads of
  every file of the repository, a community or a collection between two
  dates, the most downloaded first, without robots, and saves them as XLSX or
  CSV. The table has pages of 50 files and cuts long titles with "…", and a
  title opens the item's downloads over time: last month, 3, 6, 12 months or
  since the start, with a bar chart per day, week, month or year (dspace-plain
  since 0.1.33, stack 0.5.6; Angular in development). Standard DSpace counts
  an item's downloads only since the start and exports nothing. Counted as DSpace's own report counts them (ORIGINAL files,
  no bots), from the same statistics data, by a new backend endpoint
  (`GET /api/iplweb/statistics/downloads`, also JSON), an addition to the REST
  API ([docs/statistics.md](docs/statistics.md),
  [docs/statistics-downloads.md](docs/statistics-downloads.md)). dspace-plain
  from 0.1.32.
- **Quick search** from any page: press `/` or click the magnifier. A dialog
  shows the best matches as you type, grouped into publications, authors,
  communities and collections, and subjects. It works from the keyboard and on
  phones, and replaces the upstream search field that slid off screen in some
  layouts (see [docs/quick-search.md](docs/quick-search.md)).
- **Search ignores Polish letters and other diacritics** where upstream does
  not: typing *lodz* in a facet's search box (or in quick search's authors and
  subjects) finds *Łódź*, *lukasz* finds *Łukasz*, and browse by author or
  subject "starts with" *L* lists *Łukasz* among the *L*s. Names are still
  shown as written. Needs a search reindex after upgrading (see
  [docs/upstream-differences.md](docs/upstream-differences.md#diacritics-folded-in-facet-search-and-browse)).
- **Authors suggested from BPP and ORCID** while typing in the submission form
  (`AUTHOR_SUGGEST=bpp,orcid`, off by default): the institution's people from
  the BPP bibliography, with their unit and ORCID iD, then people from the ORCID
  registry (with the institution's ORCID public API keys). A name chosen from
  the list is saved with its BPP / ORCID key, so the item page links the author
  to BPP and ORCID; a name that is not on the lists is typed and saved as
  before. With dspace-plain the list works from the keyboard and with screen
  readers; dspace-angular shows it as its usual typeahead
  ([docs/configuration.md](docs/configuration.md#author-suggestions-bpp-and-orcid)).
- **Polish fields and disciplines instead of the Swedish subject categories.**
  A new installation browses and describes works by the classification of the
  regulation of 11 October 2022 (Dz.U. 2022 poz. 2202, 10 fields, 55
  disciplines), as POL-on and BPP do: *Browse → By field and discipline*, the
  *Subject* filter's tree and suggestions in the subject keywords of the stock
  form. Official Polish names, the English one shown on hover. Upstream's
  English srsc stays one setting away (`SUBJECT_VOCABULARY=srsc`, also what an
  installation from before the setting keeps); see
  [docs/site.md](docs/site.md#subject-vocabulary).
- **Descriptors of the National Library of Poland (DBN).** With
  `SUBJECT_DBN=true` the stock form has a field for the descriptors the BN
  catalogue uses (`dc.subject.dbn`), next to the authors' free keywords: typing
  part of a heading suggests descriptors from the whole DBN (about 103 000),
  best match first and in a few hundredths of a second, also by the other
  forms of a heading and without Polish letters; only those are accepted. They
  are found by the *Subject* filter like keywords, and dspace-plain shows them
  on the item page. The list is built into the image from BN's open data (CC0)
  and refreshed with `scripts/dbn-vocabulary.py`
  ([docs/site.md](docs/site.md#descriptors-of-the-national-library-dbn)).
- **Authors linked to BPP** (dspace-plain): on a repository fed from the BPP
  bibliography, an author whose value carries BPP's key gets a small *w BPP* /
  *in BPP* link to their page in BPP after the name (which still searches the
  repository), and the ORCID iD icon when BPP knows it. Settings
  `AUTHOR_AUTHORITY_KEYS=true` (the backend accepts the keys; upstream refuses
  them on authors) and `BPP_URL` (see
  [docs/configuration.md](docs/configuration.md#authors-with-authority-keys-bpp)).
- **Your roles on the profile page** (Angular UI): instead of
  group names like `COLLECTION_<uuid>_WORKFLOW_ROLE_reviewer`, `/profile` shows
  a table of where each role applies (the collection or community by name,
  linked), the role and what it allows, with a text search and filters by place
  and role once the list is long. All of the user's groups are shown, not 20
  per page; special groups of the login are in the same table. Written for
  upstream and applied as a patch (see
  [below](#fixes-from-upstream-not-yet-released)); no change to the REST API.
- **Readable role groups in access control** (Angular UI): the
  group lists of *Access Control* (Groups, a person's groups, subgroups, the
  group picker of resource policies) show a role group as its role and
  collection or community, e.g. "Final editor — Theses"; the generated name
  (`COLLECTION_<uuid>_WORKFLOW_ROLE_finaleditor`, what the group search finds)
  moves below the id, and both have a copy button on hover. The group edit
  page shows the role under its heading. Written for upstream and applied as a patch.
- **Groups by community and collection** (Angular UI): the
  Groups page opens on a tree of all groups: the whole repository, communities
  with their sub-communities and collections, other groups; each place opens
  into its roles. The second view is a flat list with each group's community
  path. Both have two filters above the columns: uuid or group name, and role,
  community or collection (diacritics ignored), which suggests the matching
  roles and places as you type. Replaces the paged list with one search
  field; groups are deleted from their edit page. Written for upstream and
  applied as a patch.
- **Settings missing upstream:** results per search page, items on the home page
  and news count, all in the configurator. The RSS icon can be switched off.
- **Result lists without abstracts** (dspace-plain, since 0.4.1):
  `HIDE_RESULT_ABSTRACTS=collections`
  leaves the abstract out of the result cards of community and collection
  pages, `all` out of every result list (search, browse, home page); title,
  authors, date, publisher and cover stay, and item pages keep the abstract.
  Default `off`, as upstream. Only what the pages show changes: the REST API
  and OAI-PMH are the same
  ([docs/frontend.md](docs/frontend.md#abstracts-in-result-lists)).
- **Order of community and collection pages** (dspace-plain, since 0.4.2):
  `COLLECTION_SORT` lists their
  items by another sort option than the date added, e.g.
  `dc.date.issued,DESC` = publication date, newest first. The sort menu still
  changes it; default `dc.date.accessioned,DESC`, as upstream. Only the order
  the pages ask for changes: the REST API, the discovery configuration and
  OAI-PMH are the same
  ([docs/frontend.md](docs/frontend.md#order-of-community-and-collection-pages)).
- **Covers view of search results** (dspace-plain, since
  0.4.10): a third
  view next to the list and the grid shows the whole covers, scaled onto
  sheets of A4 proportions, with the title and "year · first author" under
  them, or a generated title page when an item has no thumbnail; the visitor
  picks 2 to 5 covers in a row. `SEARCH_VIEWS` chooses which views the switch
  offers and which is the default, `COVERS_COLUMNS` and
  `COVERS_COLUMNS_DEFAULT` the covers in a row, all in the configurator. The
  grid shows the whole thumbnail too, and its whole card is the link. Since
  0.4.11 a fourth view, cards: the whole cover on a small A4 sheet beside the
  title, authors, year and the abstract, two columns where there is room. Only
  what the pages show changes: the REST API and OAI-PMH are the same
  ([docs/frontend.md](docs/frontend.md#views-of-search-results)).
  Since 0.1.28 of dspace-plain a community or collection without a logo is
  not drawn as a book's title page but as its own sheet in the theme's
  primary colour, with the home page cards' icon (`icons` in
  `site/portal.json`), its name and item count (one count search per
  community or collection on the page, in those two views only).
- **Collections on the home page** (dspace-plain's portal home page, since
  0.4.2): a repository whose collections all sit in one community (e.g. a
  university press) shows the collections as the home page's cards, with
  icons and item counts, and offers them in the banner's "Search in:"
  (`"show": "collections"` in `site/portal.json`; default the top
  communities, as before). Only the home page changes: the DSpace structure,
  the REST API and OAI-PMH are the same.
- **Text of the OIDC login button** (dspace-plain, since 0.4.3):
  `LOGIN_LABEL_OIDC` replaces
  "Log in with OIDC" with the site's own text, by language (e.g. "Zaloguj
  przez Microsoft 365"), on the login page and in the header menu. Only the
  button's text changes; login itself works as upstream
  ([docs/frontend.md](docs/frontend.md#text-of-the-oidc-login-button)).
- **Failed OIDC login explained** (backend, in development): when the login
  through OIDC (e.g. Microsoft 365) fails after the provider's page, the
  visitor lands on the front end's error page with the reason, in English
  and Polish (the account has no email address, the DSpace account is
  blocked, no account and self-registration off, other errors), instead of
  the REST API's bare "Whitelabel Error Page" with status 401. The redirect
  is DSpace 10.2's; the reasons beyond its generic one are ours. Microsoft 365
  needs `authentication-oidc.login.disable-email-verified = true` since 10.2
  ([details](docs/upstream-differences.md#failed-oidc-login-on-the-uis-error-page)).
- **Home page editor** (dspace-plain's portal home page, since 0.4.5):
  Administration > Home page edits every part of the home page in the
  browser: texts in each language (banner, chips, counters, cards, boxes,
  top bar, menu, footer), which parts show, the collection cards' icons and
  order, the counters (new ones: people online now, downloads and views,
  new items, collections) with own labels; a live preview of the draft, then
  Publish; earlier versions can be restored. Stored on the Site object
  (`dspace.cms.portal`, history on the Administrator group), shown at once
  without a restart; `site/portal.json` stays the default. Two metadata
  fields more in the registry file; the database schema, REST API and
  OAI-PMH are the same. "Online now" is counted in plain's memory from a
  salted hash of address and browser (no cookie, nothing stored)
  `PORTAL_EDITOR=content` keeps it to the content, the look stays as set
  ([docs/frontend.md](docs/frontend.md#home-page-editor)).
- **Phone menu** (dspace-plain's portal header, since 0.4.3): with
  `"phone": "menu"` in the `nav` part of `site/portal.json` the header on a
  phone is one row (logo, a search button, a menu button); the menu opens
  search, the navigation, login and the top bar's tools in one panel, and
  works without JavaScript too. Default `"stack"` (the header's rows one
  under another), as before; screens from 768 px wide are unchanged.

- **Readable groups on the profile page** (dspace-plain, since 0.4.6): the
  groups DSpace makes for a collection or community
  (`COLLECTION_<uuid>_WORKFLOW_ROLE_editor`) show as the role and the
  collection's name, linked; upstream shows the raw name.
- **Polish where upstream's translation is English** (dspace-plain, since
  0.4.6): about 170 texts that dspace-angular's Polish file keeps in English
  (the submission form's "The submission is invalid…", import dialogs, item
  relations) are translated.
- **Cite** on item pages: the reference in APA, MLA, Chicago, Harvard, IEEE,
  Vancouver or ISO 690 to copy or download, and BibTeX/RIS files for
  reference managers (see [docs/citation.md](docs/citation.md)).
- **Share** on item, collection, community and news pages: the phone's or
  system's share sheet, or copy link / e-mail. It is self-hosted and replaces
  the third-party AddToAny bar (see [docs/share.md](docs/share.md)).
- **Follow** on community and collection pages: e-mail notifications through
  DSpace subscriptions, and the RSS feed address to copy. Upstream's RSS icon is
  hidden by default while the feeds and their autodiscovery tags stay, also in
  the server-rendered HTML (see [docs/follow.md](docs/follow.md)).
- **Submission form for published works:** the stock form also takes the
  editors (`dc.contributor.editor`, *Redaktor*), the journal or book the work
  appeared in (`dc.relation.ispartof`, *Czasopismo lub książka*), its volume,
  issue and first and last page (`oaire.citation.volume`, `.issue`,
  `.startPage`, `.endPage`), and the DOI and a link to the work's record in
  BPP (two more types in the *Identifiers* list: `dc.identifier.doi`,
  `dc.identifier.bpp`), and *Polish* (`pl`) in the language list, which
  upstream lacks. The whole stock form is in Polish for Polish users:
  labels, hints, "required" messages, and the entries of the type, language and
  identifier lists (upstream has no Polish texts for it). All are fields of
  DSpace's default registries except `dc.identifier.bpp` (added by the image);
  no field is hidden by type. Citation export, OAI-PMH (`oai_dc`,
  `oai_openaire`) and ORCID read them without configuration. Installations
  with their own form keep it and add them with a few lines of XML (see
  [docs/site.md](docs/site.md#submission-forms-fields-for-published-works)).
- **Editors on item pages** (`FRONTEND=plain`): `dc.contributor.editor` as
  *Redakcja* under the authors, or in their place for an edited book without
  authors; "(red.)" on result cards, `ED` in the RIS export.
- **Licence from a list:** the stock form's second page has the licence of
  the work (`dc.rights`, its name, and `dc.rights.uri`, its address). With
  `FRONTEND=plain` they are one field, *Licencja*: a choice from a list (CC BY,
  BY-SA, BY-NC, BY-NC-SA, BY-ND, BY-NC-ND 4.0, CC BY-NC-ND 3.0 PL, CC0,
  *Wszelkie prawa zastrzeżone*, none) that sets both together, in the
  submission form and in its own *Licencja* tab of item editing (radio
  buttons, its own *Save*, which also adds the two fields to an item without
  them); the raw values stay in the *Metadata* tab for advanced changes. A licence not on the list is shown
  as *Inna: …* and kept as it is; the list itself can be replaced
  (dspace-plain-frontend's `LICENSES_FILE`). The values are the usual
  `dc.rights` / `dc.rights.uri`, as OAI-PMH and the item page read them.
- **E-mails in Polish.** The backend image has a Polish version of every
  DSpace e-mail (32 templates: new workflow task, submission approved or
  rejected, registration, password change, request for a copy, export and
  import, subscriptions, COAR Notify, alerts for administrators), which
  upstream ships in English only. On a site whose default UI language is
  Polish every e-mail is Polish, also those DSpace would pick by a REST
  client's missing `Accept-Language`, the submitter's interface language or the
  server's locale; `MAIL_LANGUAGE=en` keeps upstream's choice, and English
  sites are unchanged. Own templates in `site/dspace-config/emails/` still win
  (see [docs/configuration.md](docs/configuration.md#e-mails)).
- **Handles internal only** (`HANDLE_INTERNAL_ONLY=1`, for repositories that
  cite their works by DOI; since 0.4.1, `FRONTEND=plain`). Visitors and editors see
  no handle anywhere: no `/handle/<prefix>/<n>` or `hdl.handle.net` URI on
  item, community and collection pages, never a `123456789/…`. Citation
  export, share buttons and Signposting `cite-as` in the pages give the DOI,
  else the item's own address `/items/<uuid>`; the Polish e-mails leave the
  handle out. Old `/handle/…` links still redirect. Upstream has no such
  mode. The REST API, OAI-PMH (`dc.identifier.uri`) and the database are
  unchanged, so harvesters see the same records
  ([docs/handle-server.md](docs/handle-server.md#handles-internal-only)).
- **Readable thumbnails.** Thumbnails of PDFs and images are made by
  ImageMagick and Ghostscript (installed in the backend image) at 144 dpi, up
  to 600 × 800 px, instead of upstream's PDFBox thumbnails of 175 × 175 px,
  which are blurry once a page shows them larger than a list icon. Older
  thumbnails are replaced by `dspace filter-media -f`. A thumbnail that takes
  longer than 5 minutes is given up (with its Ghostscript), so one broken PDF
  cannot hold up `filter-media`: it logs an error for that file and goes on.
- **Hidden files stay hidden in search** (backend and cron, since 0.5.1):
  when an editor takes away public access to a file, the thumbnail
  filter-media made of it follows within 5 minutes (the Cronicle task
  *derivative-access*), and back again when the file is public. Text is
  extracted for search only from files anonymous visitors may download
  (`TEXT_EXTRACTION_PUBLIC_ONLY`, on by default since 0.5.4; `false` gives
  upstream's behaviour); the text of a file hidden later is
  removed and the item reindexed, so nobody finds it by words of a file they
  may not open nor sees them quoted in search results. Upstream leaves
  derivatives as they were made and extracts text from every file (DSpace
  issues [11017](https://github.com/DSpace/DSpace/issues/11017),
  [13525](https://github.com/DSpace/DSpace/issues/13525)). Covers uploaded by
  hand are never touched. Off by default (upstream's behaviour for text): a
  repository that wants its restricted files found by their content keeps
  it. No schema or REST API change; Discovery holds less text with the
  setting on ([docs/configuration.md](docs/configuration.md#text-of-files-that-are-not-public)).
- **Credit in the footer.** The upstream line "DSpace software copyright ©
  2002-… LYRASIS" (kept as it is, the BSD licence attribution) goes on with
  "with [dspace-iplweb](https://dspace.iplweb.pl) improvements" in the Angular
  UI, and "with dspace-iplweb improvements and the
  [dspace-plain](https://github.com/iplweb/dspace-plain-frontend) front end"
  in dspace-plain (`CREDIT_DSPACE_IPLWEB=1`, set in `docker-compose.yml`),
  in Polish and English. The names carry the versions: "DSpace software
  10.2", "dspace-iplweb 0.5.2" and, in dspace-plain, "dspace-plain 0.1.28"
  (`CREDIT_VERSIONS`, on by default; plain since 0.4.4, Angular and the
  DSpace version since 0.5.3). "Insert the standard bar" in *Site texts* includes it;
  a custom bottom bar replaces the whole line, as before.
- **Two-factor login** (both interfaces): each user can turn it on in the profile —
  codes of an authenticator app (Google Authenticator and others), security
  keys (YubiKey and other FIDO2 keys) and recovery codes. Checked by the
  backend, so it also holds for the REST API. Available when `TWO_FACTOR_KEY`
  is set (`make init` generates it;
  [docs/two-factor.md](docs/two-factor.md)).
- **Admin sidebar** styled like the site, neutral, dark, DSpace navy or custom,
  with hover, focus and the current page marked. Header menus (language,
  login) open where there is room in every layout, browse lists by subject or
  author are an even list, and no layout is wider than a phone screen.
- **Faster item lists** (backend): the check of hidden metadata (such as the
  provenance field) runs once per item instead of once per value. Search and
  browse lists are up to 2× faster, with exactly the same fields shown
  ([details](docs/upstream-differences.md#hidden-metadata-checked-once-per-item)).

Planned: reading PDFs aloud with highlighting.

### Fixes from upstream not yet released

Fixes we wrote for DSpace — sent upstream, or (for a security hardening) being
reported there — applied to the `dspace-10.2` sources as patch files
(`images/backend/patches/`, `images/frontend/patches/`). `git apply` refuses a
patch whose context does not match exactly, so a change upstream fails the build
instead of drifting. A patch is removed once a DSpace release contains its fix.

- **Retry after "too many requests"** (UI, [dspace-angular#6365](https://github.com/DSpace/dspace-angular/issues/6365)):
  when a rate limiter or bot protection in front of the REST API answers HTTP
  429, the UI waits as `Retry-After` says and retries read requests (up to 3
  times), with a notice, instead of leaving the page half-loaded or sending the
  visitor to the error page. Setting `rateLimitRetry` (`DSPACE_RATELIMITRETRY_ENABLED`,
  in the configurator's *Address and proxy* group); texts in English and Polish.
- **Roles table on the profile page** (UI, `6706-profile-groups-table.patch`,
  [PR 6706](https://github.com/DSpace/dspace-angular/pull/6706)): see [above](#for-visitors-and-repository-staff-user-interface).
  Texts in English and Polish.
- **Readable role groups in access control** (UI,
  `6707-role-names-in-access-control.patch`, [PR 6707](https://github.com/DSpace/dspace-angular/pull/6707), builds on
  the previous one): see [above](#for-visitors-and-repository-staff-user-interface).
- **Groups by community and collection** (UI, `6708-role-tree-on-groups-page.patch`,
  [PR 6708](https://github.com/DSpace/dspace-angular/pull/6708), builds on the previous one): see
  [above](#for-visitors-and-repository-staff-user-interface).
- **OAI-PMH file links to the REST API** (backend, [DSpace#12987](https://github.com/DSpace/DSpace/issues/12987),
  [PR 13468](https://github.com/DSpace/DSpace/pull/13468)): new setting
  `oai.bitstream.url.type` (`ui`, the default, or `rest`), in the configurator's
  *OAI-PMH* group. `rest` links files as `/server/api/core/bitstreams/<uuid>/content`,
  for harvesters that cannot get past bot protection in front of the UI. After
  changing it, run `make dspace ARGS='oai import -c'` and ask aggregators for a
  full re-harvest.
- **Memory leak in DOI lookups** (backend, [DSpace#13130](https://github.com/DSpace/DSpace/issues/13130),
  [PR 13466](https://github.com/DSpace/DSpace/pull/13466)): looking up the DOIs
  of many items (exports, curation tasks, OAI import with DOIs configured) no
  longer keeps every item in memory until the heap runs out.
- **Login token in the Authorization cookie** (backend, [DSpace#13469](https://github.com/DSpace/DSpace/issues/13469),
  [PR 13470](https://github.com/DSpace/DSpace/pull/13470)): new setting
  `rest.authn.login.allow-auth-cookie` (off by default), in the configurator's
  *Login and accounts* group. When on, a password or LDAP login with
  `setCookie=true` also returns the token in the temporary `Authorization-cookie`
  used after Shibboleth logins, so a login page on another host can hand the
  session over to the UI.
- **Reasons of a failed OIDC login** (backend, not yet proposed upstream):
  `oidc.email-missing`, `oidc.account-disabled`, `oidc.registration-disabled`
  on top of DSpace 10.2's generic reason; see *Failed OIDC login explained*
  above.
- **Bitstream inline MIME type matched case-insensitively** (backend, security
  hardening, being reported upstream): a bitstream format registered with a
  mixed-case MIME Type such as `Text/Html` no longer bypasses the deny-list that
  keeps HTML, SVG and XML from being served inline (and running scripts on the
  repository's origin). Behaviour only, more restrictive, no setting.
- **Read-only context for search and browse** (backend,
  [PR 10076](https://github.com/DSpace/DSpace/pull/10076), approved, not yet
  merged): GET requests for search, facets, browse and the lists of
  collections, sub-communities, bundles, files and relationships no longer make
  Hibernate check every loaded object for changes before each query, and
  permission answers are cached for the request. Pages of 100 results are
  several times faster, most of all for logged-in users. No setting.
- **Unpredictable tokens** (backend, security hardening,
  [PR 12677](https://github.com/DSpace/DSpace/pull/12677), approved, not yet
  merged): the tokens in registration and password reset e-mails and in
  request-a-copy links come from `SecureRandom` instead of an MD5 of the time,
  a counter and `java.util.Random`. Same length and format, no setting.

- **OpenAIRE v4 records that pass validation** (backend, not yet proposed
  upstream): in the `oai_openaire` format (`/server/oai/openaire4`) every
  editor, advisor or other contributor gets the `contributorType` the OpenAIRE
  schema requires (upstream's records of every item with an editor fail it);
  an edited work without authors has its editors as creators (Creator is
  mandatory); the item's own DOI and a book's ISBN are alternate identifiers
  instead of "part of" relations (a chapter's ISBN stays "part of" the book);
  languages are ISO 639-3 (`pol`, `ukr`, `ces`… instead of `pl`; upstream maps
  nine languages); `oaire.version` (AO, AM, VoR…) is written as
  `oaire:version` with its COAR URI. The build checks sample records against
  the OpenAIRE schema. After upgrading, run `make dspace ARGS='oai import -c'`.
- **Right earliest date in OAI-PMH Identify** (backend, not yet proposed
  upstream): `earliestDatestamp` is the earliest `dc.date.available` or
  `dc.date.accessioned`. DSpace 7 and later set only `dc.date.accessioned` when
  an item is deposited, so in a repository built in them upstream advertises
  the current time, later than its own records.
- **OAI index refreshed every hour** (cron): the default *oai import* task
  runs hourly instead of at 3:00, so items added or edited during the day (or
  a whole collection loaded on the first day) reach OAI-PMH harvesters within
  the hour; only changed items are reindexed. New installations only: an
  existing Cronicle keeps its schedule (change it in the panel).

All differences of the backend image from upstream DSpace, and when each patch
can be removed: [docs/upstream-differences.md](docs/upstream-differences.md).

### For administrators (installation and operations)

- **Configurator** in the browser or terminal, in 9 languages. It groups the
  hundreds of DSpace and UI settings by topic, starting with a short "most important" list.
  It keeps a snapshot of the configuration before each change, with diff and
  restore. It runs with a single `docker run` (see [docs/configurator.md](docs/configurator.md)).
- **Versioned releases** of the whole stack, with images for `linux/amd64`
  on ghcr.io (0.4.0 and earlier also for `linux/arm64`; on arm64 hosts
  `make build`).
- **The Angular UI image builds with esbuild** instead of upstream's webpack:
  about 8 times faster (half a minute instead of four on 32 threads) and with
  Node's default heap (1.5 GB is enough, webpack needed over 3 GB). Visitors
  see the same interface and server-rendered pages
  ([docs/upstream-differences.md](docs/upstream-differences.md#built-with-esbuild)).
- **HTTPS out of the box** (Caddy) or behind your own proxy.
- **Security headers on the web interface.** The proxy sends a
  Content-Security-Policy that keeps the interface's scripts, styles, fonts and
  connections on its own origin (so injected markup, an inline event handler
  such as `onerror=` or a `javascript:` link cannot run), plus `X-Frame-Options`, `X-Content-Type-Options` and a
  `Referrer-Policy`. Extra origins (a CDN, an off-site error reporter) are added
  per directive with `CADDY_CSP_*_EXTRA` in `.env`, for either frontend
  (dspace-plain-frontend sends its own policy and gets them as `CSP_EXTRA`). The REST API and OAI-PMH are
  unaffected, so harvesters see a normal DSpace.
- **Usage statistics with countries and cities.** The stack downloads and
  refreshes an IP geolocation database (DB-IP City Lite, or MaxMind GeoLite2
  with a key), which upstream leaves to the administrator, so the country and
  city reports are not empty. Lookups stay on the server. Events recorded
  without a location (a migrated installation that had no database) get one
  afterwards with `dspace-geoip-backfill`, run by the import.
- **One address for the web interface.** Pages asked for under another host
  name (an alias in `CADDY_HOST_ALIASES`, the server's IP address) are
  redirected with 301 to `DSPACE_PUBLIC_URL`. Upstream renders pages on the
  server only for its configured host, so robots (Google Scholar too) would
  otherwise get an empty page without `citation_*` tags. The REST API and
  OAI-PMH answer under any host name, as upstream.
- **Backups** with `make backup`.
- **Database tuning** with `make db-autotune`.
- **Scheduled tasks** in Cronicle, a web UI for DSpace administrators.
- **Optional handle server** in the stack, switched on in the configurator;
  or no public handles at all (`HANDLE_INTERNAL_ONLY`, above). It restarts
  itself when it stops answering (Docker alone only marks it unhealthy), and
  `make adopt` keeps an old server's prefix resolving even when that server
  happens to be down
  ([docs/handle-server.md](docs/handle-server.md#keeping-it-running)).
- **Error reporting to GlitchTip or Sentry built in**, for the backend and
  for both front ends: the REST API and scheduled tasks, and the web interface
  on the server and in the browser, with dspace-plain (the default) as with
  Angular. Nothing to install or build: paste a DSN in the configurator (one
  for everything, or one for the backend and one for the front end) and it
  starts; without a DSN nothing is sent. Personal data is removed
  ([docs/error-reporting.md](docs/error-reporting.md)). Backend errors are
  grouped by where they come from, not by the object or URL they hit.
- **MCP server** for AI clients, acting as the logged-in DSpace user; it
  introduces itself with the repository's name (`MCP_SERVER_TITLE`, default
  `dspace.name`), so several repositories in one Claude can be told apart.
  Optionally (`MCP_PUBLIC=true`) also **without login** at `/mcp/public`: read
  only, public content only (DSpace's anonymous access), rate limited
  ([docs/mcp.md](docs/mcp.md#public-access-without-login)). Extracted text is
  given only to who may download the file it comes from, also when the file was
  restricted after the text was extracted.
- **Takeover of an existing DSpace 7/8/9** (`make adopt`): it finds the old
  installation and proposes the configuration. Then it moves the database,
  assetstore and usage statistics, and verifies the result.

## Versioning

One version for the whole stack. Every image of a release carries the same tag:

    <stack version>-dspace<DSpace version>      e.g. 0.1.0-dspace10.1

| Image | Contents |
|---|---|
| `dspace-backend` | REST API (runnable jar), built from `DSpace/DSpace` tag `dspace-<ver>` |
| `dspace-frontend` | Angular UI with SSR, built from `DSpace/dspace-angular` tag `dspace-<ver>` (`FRONTEND=angular`) |
| `dspace-plain-frontend` | server-rendered UI without Angular (`FRONTEND=plain`) — separate project, [iplweb/dspace-plain-frontend](https://github.com/iplweb/dspace-plain-frontend), image used as published, version pinned in `docker-compose.yml` (`PLAIN_IMAGE`). **`linux/amd64` only**: on arm64 hosts use `FRONTEND=angular` |
| `dspace-solr` | Solr with the configsets of the same DSpace release |
| `dspace-cron` | Cronicle (scheduler with a web UI) on top of the backend image |
| `dspace-mcp` | MCP server for AI clients, acting as the logged-in DSpace user (optionally also anonymously, read only, at `/mcp/public`) — separate project, [iplweb/dspace-mcp](https://github.com/iplweb/dspace-mcp), image used as published |
| `dspace-configurator` | editor of `.env` and `site/`, in the browser or the terminal; runs on its own with `docker run` (no make needed) or as `make web-configure` / `make configure` (`images/configurator`) |

PostgreSQL (`postgres:17`) and Caddy (`caddy:2`) are used as published.

Rules:
- A pushed tag is never overwritten; any change means a new stack version.
- Bump the major version when the DSpace major changes. DSpace migrates the
  database at startup (Flyway) and does not migrate it back: rolling back after a
  major upgrade means restoring the database backup, not just the old tag.
- `VERSION`, the `DSPACE_VERSION` in the `Makefile` and the tags in
  `docker-compose.yml` change together; `make check-version` verifies it.

## Installation

Every release publishes ready-made images on the GitHub Container Registry,
for `linux/amd64`: `ghcr.io/iplweb/dspace-backend`,
`dspace-frontend`, `dspace-solr`, `dspace-cron` and `dspace-configurator`, tagged
`<version>-dspace<DSpace version>` (also `<version>` and `latest`). The
dspace-plain web interface (`FRONTEND=plain`, the default of a new `.env`) is
published for `linux/amd64` only as well. On an arm64 host set
`FRONTEND=angular` and build the images with `make build` (releases after 0.4.0
have no arm64 images). On amd64 nothing has to be built:

    git clone https://github.com/iplweb/dspace-iplweb.git && cd dspace-iplweb
    git checkout v0.5.10  # a release tag, see Releases
    make init            # .env with generated secrets, site/ from site.example/
    make pull            # the published images of this release
    make web-configure   # in the browser: DSPACE_PUBLIC_URL, ADMIN_EMAIL, mail, logo,
                         # licence, texts (or: make configure in the terminal, or $EDITOR .env)
    make up
    make create-admin    # asks for the password

`make build` builds all images locally instead (for code changes in `images/`).
Details: [Installation](docs/installation.md); how releases are made:
[Releasing](docs/releasing.md), changes: [CHANGELOG.md](CHANGELOG.md).

The first backend start creates the database schema. It takes a few minutes.

The configurator also runs without make (Linux, macOS, Windows with Docker
Desktop): in the cloned directory,

    docker run --rm -it -p 127.0.0.1:8765:8765 -v "$PWD:/project" ghcr.io/iplweb/dspace-configurator:0.5.10-dspace10.2

(PowerShell: `-v "${PWD}:/project"`, cmd.exe: `-v "%cd%:/project"`), then open
the printed `http://127.0.0.1:8765/?token=…` address. Without a `.env` it
offers to create one (like `make init`); at the end it prints the
`docker compose` commands that apply the changes. See
[Configurator](docs/configurator.md#quick-start-without-make).

Taking over a DSpace 7, 8 or 9 installed the classic way on the same server
(Tomcat, pm2, system Solr and PostgreSQL): `make adopt-report`, `make adopt-propose`,
`make adopt` — see [Taking over an existing DSpace](docs/adopt.md).

## Documentation

Published at **[iplweb.github.io/dspace-iplweb](https://iplweb.github.io/dspace-iplweb/)**
from [`docs/`](docs/index.md) (Markdown, MkDocs Material; built by
`.github/workflows/docs.yml`). The pictures are taken with
`scripts/docs-screenshots.py`.

- [Quick start](docs/quick-start.md) — DSpace in three steps
- [Feature tour](docs/features.md) — what it adds, step by step, with pictures
- [Appearance designer](docs/appearance.md) — the look of the site in the browser

- [Installation](docs/installation.md)
- [Configuration](docs/configuration.md) — how `.env` maps to DSpace (`dspace.name`
  → `dspace__P__name`) and UI (`DSPACE_*`) settings, UI languages
  (`UI_LANGUAGES=pl,en`), mail, running behind another reverse proxy
- [Site content](docs/site.md) — `site/`: logo, favicon, banner, privacy statement,
  end user agreement, deposit licence, translations, extra CSS, DSpace config files;
  applied at container start, no rebuild
- [Web interface](docs/frontend.md) — dspace-plain (default of a new installation)
  or Angular (`FRONTEND`): what each covers, what plain gets from the stack,
  switching
- [Configurator](docs/configurator.md) — one `docker run` without make, or
  `make web-configure` (browser: settings, logo, licence, texts) and
  `make configure` (terminal)
- [Database](docs/database.md) — `DB_MEM_LIMIT`, `make db-autotune`
- [Scheduled tasks](docs/cronicle.md) — Cronicle at `<site>/cronicle/` for DSpace
  administrators
- [MCP server](docs/mcp.md) — AI clients acting as the logged-in DSpace user, or anonymously with public content only
- [Handle server](docs/handle-server.md) — optional CNRI handle server for a prefix
  registered at handle.net (`HANDLE_SERVER_ENABLED=1`): keys, registration,
  firewall, testing, taking over an old one
- [Operations](docs/operations.md) — backup, import of an existing DSpace,
  upgrades, logs
- [Releasing](docs/releasing.md) — tagging a version, CI, published images
- [Taking over an existing DSpace 7/8/9](docs/adopt.md) — `make adopt`: discovery
  and report, `.env`/`site/` proposal, migration with statistics, verification,
  rollback
- [Reference of all DSpace and UI settings](docs/reference/index.md), generated
  from the release (`make config-reference`)

Code-level customisations (a theme, extra Java code) go into `images/*/overlay/`,
which is copied over the upstream source tree before the build, and therefore
into a new stack version. Everything per-installation stays in `.env` and `site/`.

The MCP server is developed in [iplweb/dspace-mcp](https://github.com/iplweb/dspace-mcp);
the stack pins its version (`MCP_VERSION`). dspace-plain-frontend likewise, in
[iplweb/dspace-plain-frontend](https://github.com/iplweb/dspace-plain-frontend)
(`PLAIN_IMAGE`, `PLAIN_VERSION` in the Makefile). The configurator: `images/configurator`
(`uv run pytest`).

## License

BSD-3-Clause, see [LICENSE](LICENSE). DSpace itself is BSD-licensed; this repository
contains the build and deployment around it and the additions listed above, not a
copy of DSpace. Independent project, not affiliated
with or endorsed by LYRASIS or the DSpace project.
