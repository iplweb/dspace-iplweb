# Citation export

Item pages have a **Cite** button (*Cytuj* in Polish) next to the title, in
front of the edit menu (and of *Share*, where that button is in the image). It
opens a dialog:

- **Format**: a menu with the citation styles and the files for reference
  managers (below);
- **Preview** of the reference, formatted (italics) as the style asks;
- **Copy**: to the clipboard, formatted and as plain text together, so pasting
  into a word processor keeps the italics and a plain text field gets clean
  text. When the browser does not allow copying, the text is shown selected
  to be copied with Ctrl+C;
- **Download**: a file with the reference (`.txt`) or the reference manager
  file (`.bib`, `.ris`, `.json`), named after the title.

The browser remembers the last format the visitor picked (`localStorage`,
key `dsIplwebCitationStyle`).

The button is on the simple page of publications, datasets and items without
an entity type, and on the full item page. Entities that are not publications
(persons, organisations, projects, journals, journal volumes and issues) have
none.

## Formats

| Name (setting) | Format | Style file |
|---|---|---|
| `apa` | APA 7th edition | `apa.csl` |
| `mla` | MLA Handbook 9th edition | `modern-language-association.csl` |
| `chicago` | Chicago Manual of Style 18th edition, author-date | `chicago-author-date.csl` |
| `harvard` | Harvard, Cite Them Right 12th edition | `harvard-cite-them-right.csl` |
| `ieee` | IEEE Reference Guide | `ieee.csl` |
| `vancouver` | Vancouver, NLM *Citing Medicine* 2nd edition | `nlm-citation-sequence.csl` |
| `iso690` | ISO 690 (PN-ISO 690), author-date | `iso690-author-date-en.csl` |
| `iso690-numeric` | ISO 690 (PN-ISO 690), numeric | `iso690-numeric-en.csl` |
| `bibtex` | BibTeX (LaTeX, JabRef) | |
| `ris` | RIS (EndNote, Zotero, Mendeley, Citavi) | |
| `csl-json` | CSL-JSON (Zotero, Pandoc) | |

The terms of the references (*and* / *i*, *Ed.* / *red.*, *pp.* / *s.*, month
names) follow the UI language: Polish with the Polish UI, English with every
other language.

ISO 690: the Citation Style Language project has no Polish edition of the
ISO 690 styles. PN-ISO 690:2012 is the Polish adoption of ISO 690:2010, so the
international styles are used with the Polish terms. A few words are fixed in
those styles (*Online*, *Vol.*, *no.*, *p.*) and stay in English.

Numeric styles (IEEE, Vancouver, ISO 690 numeric) keep their number (`[1]`,
`1.`), as reference managers do; remove it when pasting into a list of your
own.

## What is taken from the metadata

| CSL | DSpace fields (the first one present) |
|---|---|
| title | `dc.title` |
| authors | `dc.contributor.author`, `dc.creator` |
| editors | `dc.contributor.editor`: an edited volume with no authors is cited under its editors (*(Ed.)*, *(red.)*) |
| date | `dc.date.issued`, `dc.date.created` (year, year-month or full date) |
| publisher | `dc.publisher` |
| journal / book (container) | `dc.relation.ispartof`, `journal.title` (Publication entities), `dc.relation.journal`, `dc.source` |
| series and number | `dc.relation.ispartofseries` (`Series;number`, as the submission form stores it) |
| volume | `publicationvolume.volumeNumber`, `oaire.citation.volume`, `dc.citation.volume` |
| issue | `publicationissue.issueNumber`, `oaire.citation.issue`, `dc.citation.issue` |
| pages | `oaire.citation.startPage`–`endPage`, `dc.citation.spage`–`epage` |
| DOI | `dc.identifier.doi`, or a DOI found in `dc.identifier`, `dc.identifier.other`, `dc.identifier.uri` |
| ISBN, ISSN | `dc.identifier.isbn`; `dc.identifier.issn`, `creativeworkseries.issn`, `journal.identifier.issn` |
| URL | `dc.identifier.uri` (the handle), otherwise the item page |
| abstract, keywords, language | `dc.description.abstract`, `dc.subject`, `dc.language.iso` (only in the BibTeX, RIS and CSL-JSON files; a language other than English also stops English styles from capitalising every word of the title) |

The stock submission form of the backend image has a field for each of the
editors, the journal or book, volume, issue, pages and DOI
([Site content](site.md#submission-forms-fields-for-published-works)).

Names are read as DSpace stores them, *Family, Given*. A name without a comma
(an institution) is kept as written.

The type of the reference (journal article, book, chapter, thesis, report,
conference paper, dataset, software…) comes from `dc.type` (DSpace's default
types, COAR resource types and their Polish names, any letter case). Without a
known `dc.type`: a Dataset entity is a dataset; an item that names a journal,
volume or issue is a journal article; one with a container is a chapter (a
Publication entity: an article); one with a publisher or ISBN is a book;
anything else a generic document.

When the title, the authors and editors or the date are missing, the dialog
says which and still shows what can be made of the rest.

## Settings

In the configurator (*Appearance → Citation export*), in `.env`, or in
`site/ui/config.yml`:

| Setting | `.env` | Default | |
|---|---|---|---|
| `citationExport.enabled` | `DSPACE_CITATIONEXPORT_ENABLED` | `true` | `false`: no button |
| `citationExport.defaultStyle` | `DSPACE_CITATIONEXPORT_DEFAULTSTYLE` | `apa` | the format selected until the visitor picks another one |
| `citationExport.styles` | `DSPACE_CITATIONEXPORT_STYLES` | empty (all) | the formats offered, in menu order, names separated by commas |

```yaml
citationExport:
  enabled: true
  defaultStyle: iso690
  styles: iso690, apa, chicago, bibtex, ris
```

Unknown names are skipped; a default that is not offered falls back to the
first format of the list. Restart the frontend after changing them.

## How it works

- No request leaves the site. The CSL styles and the Polish locale are part of
  the UI image (`assets/iplweb-citation/`); the formatting is done in the
  visitor's browser by [citation-js](https://citation.js.org/).
- Item pages do not get heavier: the dialog and citation-js are separate
  chunks, loaded on the first click on *Cite* (about 145 kB compressed,
  citation-js and its CSL engine), and the style file of the chosen format
  (10–170 kB, compressed by the server) when it is first shown. Nothing of it
  runs during server-side rendering.
- Upstream files: the build patches the title row of the item page templates
  (simple page of Publication, Dataset and plain items, the full item page)
  and adds the button to their components, in the base app and the *custom*
  theme (`images/frontend/citation/build.js`; every patch stops the build if
  upstream changed the patched code). Item pages of other themes that copy
  those templates do not get the button.

Code: `images/frontend/overlay/src/app/iplweb-citation/` (the metadata mapping
and settings in `citation.model.ts`, unit tests in
`images/frontend/citation/test/`).

## Licences

- [citation-js](https://github.com/citation-js/citation-js) (`@citation-js/core`,
  `plugin-csl`, `plugin-bibtex`, `plugin-ris`): MIT.
- [citeproc-js](https://github.com/Juris-M/citeproc-js), the CSL engine
  citation-js uses: CPAL-1.0 or AGPL-3.0 (used unmodified, under the CPAL),
  © Frank Bennett. Its licence text is in the `3rdpartylicenses.txt` file the
  UI build writes next to the scripts.
- The CSL styles and the Polish locale come from the
  [Citation Style Language](https://citationstyles.org/) projects
  [styles](https://github.com/citation-style-language/styles) and
  [locales](https://github.com/citation-style-language/locales), under
  [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). They are
  bundled unmodified in `images/frontend/citation/assets/`; the authors and
  contributors of each style are named in its `<info>` section.
