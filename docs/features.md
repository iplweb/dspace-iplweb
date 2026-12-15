# Feature tour

dspace-iplweb is standard DSpace 10 with simple, convenient features that
institutions running a repository ask for. Nothing here changes what DSpace
stores or how harvesters see it (see [Compatibility](#compatibility-with-standard-dspace)
at the end). The pictures were taken on a test repository with DSpace's demo
data.

## 1. Appearance designer

*Administration → Appearance.* The look of the whole site is chosen in the
browser, with a live preview, and published with one click. No programmer,
no image rebuild and no restart. Visitors see nothing until you publish.

**Ready-made sets.** Sixteen tested combinations of page layout, colours and
fonts: a university, a museum gallery, a scientific journal, a digital
library, high contrast and more. Pick one as a starting point and change any
part of it afterwards.

![Ready-made sets in the designer](img/designer-sets.webp)

All sixteen, as visitors see the home page:

![Home page in each of the 16 ready-made sets](img/presets-collage.webp)

**Step 1: page layout.** Where the menu is (top, side, bottom, mega menu),
the banner, how search results look (list, compact list, cards, picture
gallery), where the filters are, the item page and the footer.

![Page layouts](img/designer-layout.webp)

![Results as cards, with the number of columns](img/designer-results.webp)

![Item page layouts](img/designer-item.webp)

**Step 2: colour scheme.** Sixteen palettes, each in a light and a dark
version and each usable with every layout, plus self-hosted fonts (nothing is
loaded from Google or other third-party servers). Every palette passes the
WCAG AA contrast checks in both modes, enforced by tests; the high-contrast
palette passes AAA.

![Colour schemes](img/designer-colours.webp)

**Preview on any device and in both modes.** The buttons at the top show the
page as on a desktop, a tablet or a phone, in light or dark mode. You can
click around inside the preview: search, open items, browse.

![Phone preview](img/designer-mobile.webp)

![Dark mode preview](img/designer-dark.webp)

**Your own CSS** for what the options do not cover, with an editor that
previews as you type. Unsafe CSS is removed, and resources from other sites
are blocked unless you allow them.

![Custom CSS editor](img/designer-css.webp)

**History and safety.** Every published look is kept and can be loaded back
with one click, exported to a file and imported elsewhere. If a look ever
makes the site hard to use, `?appearance=safe` at the end of any address
switches it off in that browser tab.

![History of published looks](img/designer-history.webp)

**The administrators' sidebar** follows the site's colours, or is neutral,
dark, the classic DSpace navy, or your own.

![Admin sidebar colours](img/designer-admin-panel.webp)

Details: [Appearance designer](appearance.md).

## 2. Light and dark mode

Every look has a light and a dark version, and visitors switch between them
with the sun/moon button in the header. Their choice is remembered; until they
choose, the device's setting is followed (or the mode you set).

![Home page in dark mode](img/home-university-dark.webp)

## 3. Quick search

Press `/` on any page, or click the magnifier. The best matches appear as you
type, grouped into publications, authors, communities and collections, and
subjects. It works from the keyboard and on phones.

![Quick search](img/quick-search.webp)

Details: [Quick search](quick-search.md).

## 4. Cite

A *Cite* button on every item page gives the reference in APA, MLA, Chicago,
Harvard, IEEE, Vancouver or ISO 690, ready to copy or download, and BibTeX,
RIS or CSL-JSON files for reference managers (Zotero, Mendeley, EndNote).

![Citation export](img/cite.webp)

Details: [Citation export](citation.md).

## 5. Share

A *Share* button on item, collection, community and news pages: the phone's
share sheet, copy link, or e-mail. It is self-hosted: no third-party share bar
and no tracking.

![Share menu](img/share.webp)

Details: [Share button](share.md).

## 6. Follow

A *Follow* button on community and collection pages: e-mail notifications of
new items (daily, weekly or monthly, through DSpace's own subscriptions) and
the RSS feed address to copy into a feed reader.

![Follow a collection](img/follow.webp)

Details: [Follow and RSS](follow.md).

## 7. News

Short announcements: the latest on the home page, an archive at `/news`, and
a page for each one, with its own title and link previews for social media.
Administrators write them in a visual editor.

![News archive](img/news.webp)

Details: [News](news.md).

## 8. Search results to match the collection

Results as a classic list, a compact list for many results per screen, cards,
or a picture gallery for museums and image collections.

![Results as a picture gallery](img/search-gallery.webp)

![Results as a compact catalogue list](img/search-library.webp)

## 9. Texts without Markdown, statistics readable in every look

The header and banner text, footer, privacy statement, end user agreement and
deposit licence are edited in a visual (WYSIWYG) editor under human-readable
names, prefilled in Polish and English. Statistics pages follow the chosen
look, also in dark mode (standard DSpace paints white table rows there).

![Statistics in dark mode](img/statistics-dark.webp)

## 10. For administrators

- **Configurator** in the browser or the terminal, in 9 languages: the
  hundreds of DSpace settings grouped by topic, starting with a short list of
  essentials, with a snapshot before each change, diff and restore
  ([Configurator](configurator.md)).
- **One versioned release** of the whole stack, with images for `amd64`
  (arm64: `make build` on the host); HTTPS out of the box (or behind your own proxy).
- **Backups** with `make backup`, **database tuning** with `make db-autotune`.
- **Scheduled tasks** in a web panel (Cronicle) ([Scheduled tasks](cronicle.md)).
- **Optional handle server** and **optional error reporting** to
  GlitchTip/Sentry, off until switched on.
- **MCP server** for AI assistants, acting as the logged-in DSpace user
  ([MCP server](mcp.md)).
- **Takeover of an existing DSpace 7, 8 or 9** with `make adopt`: it finds the
  old installation, proposes the configuration and moves the database, files
  and usage statistics ([Taking over an existing DSpace](adopt.md)).
- **Fixes from upstream not yet released**: retry after HTTP 429 from a rate
  limiter, OAI-PMH file links to the REST API (opt-in), a memory leak in DOI
  lookups.

![The configurator](img/configurator.webp)

## Compatibility with standard DSpace

The goal is to stay a normal DSpace that any DSpace specialist recognises,
and to add only what makes daily work easier:

- **Same DSpace.** Backend and UI are built from the official
  `DSpace/DSpace` and `dspace-angular` release tags. Our additions are new
  files plus a few small patches that stop the build if upstream changes the
  patched code, instead of silently drifting.
- **Same data.** The database schema is the upstream one. Our settings and
  texts are ordinary DSpace metadata on the Site object. The assetstore is
  untouched.
- **Same interfaces.** The REST API, OAI-PMH, handles, statistics and search
  behave as in standard DSpace, so harvesters, OpenAIRE and other clients see a
  normal DSpace. One exception, on by default: OAI-PMH's `oai_openaire` format
  gives records valid against the OpenAIRE v4 schema, where standard DSpace's
  are not ([Differences from upstream](upstream-differences.md#openaire-v4-records-oai_openaire)).
- **No lock-in.** The database and files can be run by a standard DSpace 10.1;
  our extra metadata is simply unused there.
