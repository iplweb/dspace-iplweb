# Quick search

A search window for the whole repository, opened from any page:

- the **`/`** key (when the cursor is not in a text field or editor), or
- the **magnifier** in the header.

While you type (from 2 characters, 200 ms after the last key), the results
appear in groups, the best matches first:

| Group | What | Opens |
|---|---|---|
| *Items* (Publikacje) | title (matched words underlined), up to three authors, year; entity type when it is not a publication | the item page (entity page, custom URL) |
| *Authors* (Autorzy) | Person entities first (with job title), then author names from the items, by how well they match and how many items they have | the person's page, or the search filtered to that author |
| *Communities and collections* (Zbiory i kolekcje) | names | the community or collection page |
| *Subjects* (Tematy) | keywords, with the number of items | the search filtered to that subject |

Empty groups are left out. The last line, *Show all results for "…"*, opens the
normal search page (`/search?query=…`), and so does Enter before any result is
selected. With an empty field the window lists the last five searches of this
browser (kept in `localStorage`, *Clear* removes them).

Keyboard: **↑ ↓** select a result, **Tab / Shift+Tab** jump to the next /
previous group, **Enter** opens, **Esc** closes (the focus goes back where it
was). Results are ordinary links, so a middle click or Ctrl+click opens them in a
new tab. On phones the window fills the screen.

The window is a dialog (`role="dialog"`, focus kept inside); the field is a
combobox with a list box of results (`aria-activedescendant`), and the number
of results is announced to screen readers. Labels follow the UI language
(English and Polish translations; other languages show the English text).

## Why it replaces the header search box

Upstream DSpace's header magnifier expands a text field to its *left*. In the
side-menu, bottom-menu and centered header layouts of the
[appearance designer](appearance.md) that field slid off the screen. The
magnifier now opens this window in every theme and layout; the old sliding field
is gone. With the quick search switched off, the magnifier opens the search
page.

## Settings

In the configurator (*Search → Quick search*), in `.env`, or in
`site/ui/config.yml`:

| Setting | `.env` | Default | |
|---|---|---|---|
| `search.quickSearch.enabled` | `DSPACE_SEARCH_QUICKSEARCH_ENABLED` | `true` | `false`: no window, no `/` shortcut; the magnifier opens the search page |
| `search.quickSearch.resultsPerGroup` | `DSPACE_SEARCH_QUICKSEARCH_RESULTSPERGROUP` | `10` | results in each group, 1–50 |

```yaml
search:
  quickSearch:
    enabled: true
    resultsPerGroup: 8
```

Restart the frontend after changing them.

## REST requests

One query runs five requests of the public REST API at once (with the
visitor's login, so administrators also find what only they can see); typing
on cancels the requests of the previous query:

| Group | Request |
|---|---|
| Items | `GET /server/api/discover/search/objects?query=Q&dsoType=ITEM&f.entityType=Person,notequals&size=N` |
| Authors (Person entities) | `GET /server/api/discover/search/objects?query=Q&dsoType=ITEM&f.entityType=Person,equals&size=N` |
| Authors (names) | `GET /server/api/discover/facets/author?prefix=TEXT&size=N` |
| Communities and collections | `GET /server/api/discover/search/objects?query=Q&dsoType=COMMUNITY&dsoType=COLLECTION&size=N` |
| Subjects | `GET /server/api/discover/facets/subject?prefix=TEXT&size=N` |

`Q` is the typed text without Solr syntax, in lower case, its last word also as
a prefix (`arc symplec` → `arc (symplec OR symplec*)`), so no input can make
the search fail and words are found while still being typed. `TEXT` is the text
as typed (the facet prefix ignores case and diacritics and matches the start
of any word of a name: *smi* finds *Smith, Ivan* and *Kipphut-Smith, Shannon*,
*lodz* finds *Łódź*; see [Upstream differences](upstream-differences.md#diacritics-folded-in-facet-search-and-browse)). All searches use
the default discovery configuration. A repository without the `entityType`
search filter (HTTP 400/422) gets the items search without it; a group whose
request fails stays empty, the others are still shown.

## Code

A self-contained module, `images/frontend/overlay/src/app/iplweb-quick-search/`:

| File | |
|---|---|
| `quick-search.model.ts` | the logic without Angular: settings, query, requests, reading the answers into groups, highlighting, keyboard, recent searches, the `/` check (unit tests: `cd images/frontend/quick-search && npm ci && npm test`) |
| `quick-search.service.ts` | the requests (`HttpClient`, `forkJoin`), the `/` listener (browser only), opening the dialog (`NgbModal`, loaded on first use) |
| `quick-search-trigger.component.ts` | the header magnifier |
| `quick-search-dialog.component.*` | the window |

`images/frontend/quick-search/build.js` wires it in at image build time, with
string checks that fail the build if upstream changes: the themed
`ds-search-navbar` of every theme renders the magnifier
(`themed-search-navbar.component.ts`), the two settings (search config
interface, defaults, `config.example.yml` for the configurator) and the
translations (`i18n/en.json5`, `i18n/pl.json5`). Server-side rendering only
renders the magnifier; the listener and the window exist only in the browser.

Colours come only from theme variables (`--bs-body-bg`, `--bs-body-color`,
`--bs-secondary-color`, `--bs-tertiary-bg`, `--bs-link-color`,
`--bs-border-color`), in pairs the appearance contrast checks cover
(`contrastPairs()`: *quick search …*), so the window is readable in light and
dark mode of every theme.

## Limits

- Five requests per query; on a large repository the discovery searches are
  the slow part (one Solr query each, like the search page).
- Author names and subjects come from facets, matched by prefix of a word;
  "Jan Kowalski" does not find "Kowalski, Jan" (type "Kowalski").
- Author names link to the search filtered by that name; they are not
  authority records.
- Repositories with their own discovery configurations (e.g. a different
  author facet name) may get empty *Authors* or *Subjects* groups.
