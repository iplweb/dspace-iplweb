# Site appearance (theme designer)

Administrators change how the whole site looks — colours, fonts, header and
menu, home page, search results, item pages, footer, extra CSS — in the
browser, with a live preview, and publish it. **No image rebuild and no
restart**: the theme is data stored in the database, applied by code that is
already in the frontend image.

![The designer: ready-made sets on the left, live preview on the right](img/designer-sets.webp)

Pick one of 16 ready-made sets, or build a look in two stages: the **page
layout** (menu, banner, results, item page, footer) and the **colour scheme**
(16 palettes in light and dark, fonts). Preview it on a desktop, tablet or
phone, in light or dark mode, then publish. Every published look stays in the
history. Step by step with pictures: [Feature tour](features.md#1-appearance-designer);
how to use it: [Using it](#using-it).

| | |
|---|---|
| ![Page layouts](img/designer-layout.webp) | ![Colour schemes](img/designer-colours.webp) |
| ![Phone preview](img/designer-mobile.webp) | ![History](img/designer-history.webp) |

This page is the design (architecture, data model, what can be switched at
runtime and how), followed by how to use it and what is left to do.

## Design

### Goals and non-goals

- Every appearance change is runtime: a published theme is visible at the next
  page load for every visitor, server-side rendered (no flash of the default
  look), including for search engines.
- Variants are *tested combinations*, not free-form layout editing: each option
  of the designer is a known CSS fragment checked against the DSpace 10 markup.
  Anything finer is the custom CSS box.
- A broken or hostile theme never breaks the site: values are validated,
  custom CSS is sanitised, and `?appearance=safe` bypasses the theme.
- Nothing is loaded from third-party servers (fonts are self-hosted in the
  image; the upstream theme's Google Fonts import is replaced at build time).
- Non-goals: editing Angular templates at runtime, per-community themes
  (DSpace's own theme mechanism does that, with a rebuild), moving individual
  page elements around.

### Overview

```
 Site metadata (database)                frontend image (built once)
 ┌───────────────────────────┐          ┌──────────────────────────────────────┐
 │ dspace.cms.theme          │  REST    │ AppearanceService (SSR + browser)     │
 │   published theme (JSON)  ├─────────►│   validate → render → <style>, <link>,│
 │ Administrator group:      │          │   <html data-ap-*> attributes         │
 │ dspace.cms.theme-history  │          │ engine/ (pure TS: schema, colours,    │
 │   previous versions       │          │   layouts, sanitiser) — unit tested   │
 └───────────▲───────────────┘          │ /admin/appearance designer (admin)    │
             │ PATCH (admin only)       │   wizard + iframe preview + publish   │
             └──────────────────────────┤ POST /appearance-api/imitate (Node)   │
                                        │   admin only, SSRF-safe fetch         │
 site/appearance/theme.json  ──seed────►│ assets/appearance/fonts, vendor/      │
                                        └──────────────────────────────────────┘
```

### Data model

A theme is one JSON document (`version: 1`). Every field is optional in input;
validation fills defaults and reports what it dropped. Shape:

| Group | Fields | Notes |
|---|---|---|
| `name`, `preset` | display name, id of the preset it started from | |
| `mode` | `light` \| `dark` | the mode `colors` are designed for |
| `scheme` | `default`: `theme` (= `mode`) / `light` / `dark` / `system` (visitor's device); `toggle`: show the visitors' light/dark switch; `alternate`: colours of the opposite mode set by hand (any subset of `colors`) | absent in themes saved before the switch: defaults (`theme`, switch on, nothing set by hand) |
| `colors` | `primary`, `accent`, `link`, `background`, `surface`, `text`, `muted`, `border`, `headerBg`, `headerText`, `navBg`, `navText`, `footerBg`, `footerText`, `bannerText`, `bannerOverlay` | `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb[a]()`, `transparent` only |
| `typography` | `body`, `headings` (bundled font ids), `baseSize` (px), `headingWeight`, `headingCase` (`none`/`uppercase`/`small-caps`), `headingSpacing` (em), `lineHeight` | |
| `shape` | `radius` (px), `buttons` (`rounded`/`pill`/`square`), `shadow` (`none`/`soft`/`strong`), `density` (`compact`/`normal`/`spacious`) | |
| `layout` | `width`: `narrow` / `standard` / `wide` / `full` | container max-width |
| `header` | `variant`: `classic` / `centered` / `compact` / `side` / `bottom` / `overlay`; `logoHeight`, `sticky`, `megaMenu`, `accentBar` | see variants |
| `home` | `banner`: `image` / `tall` / `split` / `plain` / `none`; `order`: list of `header`, `banner`, `search`, `news`, `communities`, `recent` (unlisted = hidden); `hidden`: the sections hidden on purpose (written by the designer; a stored theme that names `news`, a section added later, in neither list shows it before `communities`); `recent`: `list` / `cards` / `scroller`; `communities`: `list` / `cards`; `search`: `standard` / `large` | |
| `results` | `layout`: `list` / `compact` / `cards` / `gallery`; `columns` 2–5; `filters`: `left` / `right` / `top` / `hidden`; `thumbnails` | search and browse lists |
| `item` | `layout`: `classic` / `hero` / `wide` / `reading` / `reversed` | item pages |
| `footer` | `variant`: `default` / `minimal` / `centered` / `dark` / `light` | CSS only |
| `admin` | `sidebar`: `theme` / `neutral` / `dark` / `dspace` / `custom`; `bg`, `text`, `accent` (colours of `custom`) | the administrators' sidebar; absent in themes saved before it: `theme` |
| `customCss`, `customCssExternal` | extra CSS (≤ 100 kB); external `@import`/`url()` only when the flag is set | sanitised |
| `meta` | `savedAt`, `savedBy`, `note` | written on publish |

Storage:

- `dspace.cms.theme` on the DSpace *Site* object (like the other *Site
  texts*) — the published theme, one value without language. Absent or empty =
  no theme: the site is exactly upstream + `site/css/`.
- `dspace.cms.theme-history` on the *Administrator* group — up to 20
  previously published themes, newest first. Not on the Site object: the UI
  loads the Site with `projection=allLanguages`, so everything stored there is
  sent with every page; group metadata is readable by administrators only.
- Fields are registered by the backend image (`iplweb-cms-types.xml`).
- Seed from git: `site/appearance/theme.json` (validated at container start by
  the frontend) is used while `dspace.cms.theme` is empty, so an installation
  can ship its theme in its `site/` repository; the designer shows it as the
  starting point and *Publish* moves it into the database.

Why Site metadata and not a file: it is editable at runtime by the existing
DSpace admin permission (PATCH on the Site needs administrator rights, enforced
by the backend), it is in database backups, and the frontend already loads the
Site object on every page (footer, home texts), so no new request is needed.

### Rendering (what is runtime-switchable and how)

`engine/render.ts` turns a validated theme into three things:

1. **CSS custom properties** on `html:root` (specificity above the theme's
   `:root`): Bootstrap 5.3 (`--bs-primary`, `--bs-primary-rgb`, `--bs-body-bg`,
   `--bs-body-color`, `--bs-link-color[-rgb]`, `--bs-border-radius*`,
   `--bs-body-font-family`, `--bs-border-color`, …), DSpace (`--ds-header-bg`,
   `--ds-navbar-*`, `--ds-footer-bg`, `--ds-top-footer-bg`, `--ds-breadcrumb-*`,
   `--ds-banner-text-background`, `--ds-header-logo-height`, …) and our own
   `--ap-*`. Bootstrap compiles per-component variables (`.btn-primary`
   `--bs-btn-bg`, pagination, list groups, form focus ring) from Sass, so those
   are re-declared from the palette, with hover/active shades and contrast text
   colours computed in TypeScript (`engine/color.ts`, WCAG contrast).
2. **Variant attributes** on `<html>`: `data-ap-header`, `data-ap-results`,
   `data-ap-filters`, `data-ap-item`, `data-ap-banner`, `data-ap-footer`,
   `data-bs-theme`… Only the CSS fragments of the selected variants are emitted
   (`engine/layouts.ts`), each scoped by its attribute, so a page carries a few
   kB of theme CSS, not every variant.
3. **Font links**: `<link rel="stylesheet" href="assets/appearance/fonts/<id>.css">`
   for the (at most two) fonts in use; the `@font-face` files are in the image
   (Latin + Latin Extended subsets, variable weights, OFL licences included).

`AppearanceService` (provided at app start, `provideAppearance()`) reads
`dspace.cms.theme` from the Site object, validates, renders and writes
`<style id="ap-theme">`, the font `<link>`s and the `<html>` attributes into the
document. On the server this happens before serialisation, so the HTML already
contains the theme (no flash); in the browser the same element is updated in
place when the Site object changes (e.g. after *Publish*).

Variant mechanics, chosen so that no upstream template has to change:

| Area | Variants | How |
|---|---|---|
| Header | classic, centered (logo centered, menu below), compact (thin bar), side (fixed column on the left, desktop), bottom (fixed bar at the bottom, app-like), overlay (transparent over the banner, home page) | CSS on `#main-site-header`, `#header-left/right`, `#desktop-navbar`, `.inner-wrapper` (CSS grid for the side column). Mobile (< 768 px) keeps the upstream hamburger menu except *bottom*. |
| Menu | mega menu (dropdowns as full-width panels), sticky header, accent bar | CSS on `.dropdown-menu`, `position: sticky` |
| Home | banner image / tall / split (text left, image right) / plain colour / none; section order and visibility; recent items list / cards / horizontal scroller; communities list / cards; large search box | flex `order` on the home page children, CSS grid |
| Results (search, browse, recent) | list, compact list (no abstracts, small thumbnails), cards (2–5 columns), gallery (image-first tiles, title on hover/below); thumbnails on/off; filters left / right / top (facets in a row of collapsible boxes) / hidden | CSS grid on `ds-object-list ul`, `ds-page-with-sidebar` row direction |
| Item page | classic, hero (large image on top, fields in columns), wide (wider container, 1/3 + 2/3), reading (single narrow column), reversed (fields left, image column right) | CSS on the item page `.row` / columns |
| Footer | default, minimal, centered, dark, light | CSS on `footer .top-footer/.bottom-footer` |
| Global | width (narrow…full), radius, density, shadows, dark mode | variables + `data-bs-theme` |

What needs Angular code (built once, in `images/frontend/overlay/src/app/appearance/`):
the service, the designer page, its admin menu entry and route. Upstream files are
patched at build time by `images/frontend/appearance/build.js` with string
checks that fail the build if upstream changes (same approach as
`site/patch-templates.js`): `app.config.ts` (provider), `app.menus.ts` (menu
entry), `admin/admin-routes.ts` (route), `server.ts` (imitate endpoint), the
`dspace` theme's Google Fonts `@import` (replaced by the bundled Nunito).

### Light and dark mode

Every theme has both modes. `colors` is the palette of `mode`; the opposite
palette is derived from it (`engine/palette.ts`, `oppositeColors`: hues kept,
lightness turned around, so a dark background tinted with the theme's hue and
light text, or the reverse, and every pair the renderer checks moved until it
reads at least 4.5:1, main colour 3:1), then `scheme.alternate` overrides
single colours. The CSS carries both palettes, each scoped to
`html:where([data-bs-theme="light"|"dark"])` (`:where()` keeps specificity), so
switching is one attribute; with the switch off and a fixed default only one
palette is emitted.

Which mode a page shows:

1. the visitor's choice, cookie `dsColorScheme` = `light` | `dark` (one year,
   path `/`), when the theme shows the switch;
2. otherwise `scheme.default`; `system` = `prefers-color-scheme` of the device
   (followed live until the visitor chooses).

The server reads the cookie, so the HTML comes in the chosen mode. A small
inline script in `<head>` (`<script id="ap-scheme">`) settles the device
setting and pages from the server-side cache before the first paint, so there
is no flash of the wrong mode. `<html>` carries `data-ap-scheme` (the default)
and `data-ap-toggle` (switch shown). `?appearance=safe` removes all of it.

The switch (`ds-appearance-mode-toggle`, moon / sun icon) sits in the header
next to the language menu (added to the `dspace` theme's and the base header
templates at build time); it is a button with `aria-pressed`, a translated
label and tooltip, hidden by CSS unless `<html data-ap-toggle>`.

The designer previews either mode (sun / moon buttons in the top bar); in the
colours step the opposite mode's colours are edited as `scheme.alternate`
(each with "back to the derived colour"). Contrast warnings cover both modes.

### Administrator sidebar

The left sidebar administrators see (collapsed icons, the panel that slides
out, open sections with their sub-items, the pin toggle at the bottom) takes
its colours from `admin.sidebar` (`engine/admin.ts`), in the *Admin panel*
step of the colour stage:

| Style | Look |
|---|---|
| `theme` (default) | from the palette of the mode shown: surface background, body text, the main colour marks the current page; light in light mode, dark in dark mode |
| `neutral` | greys only: light grey in light mode, graphite in dark mode |
| `dark` | dark in both modes, tinted with the main colour |
| `dspace` | upstream DSpace navy, with the states below fixed |
| `custom` | `admin.bg`, `admin.text`, `admin.accent`, the same in both modes |

The title bar, hover, open sections, the current page (tint + bar on the left,
bold), the keyboard focus ring and the scrollbar are derived from those three
colours; for the derived styles text is moved to 7:1 and icons and markers to
4.5:1 on every background they sit on, so all 16 palettes pass AAA; custom
colours are kept as set and get contrast warnings like other colours. All of
it is in `contrastPairs()`.

Upstream problems this fixes: the sidebar was a fixed dark navy whatever the
theme; links got *dimmer* on hover and stayed dim after a click (`:focus`);
an open section kept the navy background from its animation (inline style,
overridden with `!important`); the current page was not marked anywhere.
The build step adds `routerLinkActive="ap-current"` and
`aria-current="page"` to the admin sidebar's links and to the menu links
(`link-menu-item`), so the top menu marks the current page as well (a bar in
the link's colour: under it in a horizontal menu, on the left in drop-downs
and the side column).

The designer's preview frame hides the admin sidebar (the site as visitors
see it) except in the *Admin panel* step, which also shows a sample of every
state in both modes. Picking a ready-made set keeps the sidebar setting.

### Header drop-downs

The language menu and the log-in / user menu in the header are
`ngbDropdown`s that upstream fixes to `bottom-right`; with the menu at the
bottom of the window (*bottom*) or in a side column (*side*) they were cut
off. The build step gives them the placements `bottom-end bottom-start
top-end top-start` (Popper takes the first one that fits), and in the side
column only the menu scrolls, not the column, so a drop-down opened at its
bottom goes up over the page.

### Browse indexes

Browse indexes of values (`/browse/subject`, `/browse/author`, …: a term and
the number of its items) are a plain list whatever the results layout: term
left, count right, one row each with a rule below, long terms wrapped, in
columns of at least 20rem on wide screens (up to three). Indexes of items
(`/browse/title`, `/browse/dateissued`) use the results layout like the
search page. The results layout CSS applies only to the list of objects
(`ul[data-test="objects"]`), not to the lists in the page-size drop-down.

### Narrow screens

Side and bottom menus, mega menus and the other header variants apply from
the `md` breakpoint up; below it every layout uses DSpace's mobile header
(logo, icons, hamburger). Nothing may make the page wider than the window
(`document.documentElement.scrollWidth <= innerWidth` at 375 and 768 px).
Two things broke that:

- DSpace stores the CSS variables it needs in code (Bootstrap breakpoints,
  admin sidebar widths) once at start-up; on client-rendered routes (browse,
  search, admin) the theme stylesheet has not loaded yet, so the header
  stayed in desktop mode on phones (the width was classified without
  breakpoints) and the admin sidebar got no room. `appearance/css-variables.ts`
  reads them again whenever a stylesheet loads and then reports the window
  size again.
- Absolutely positioned screen-reader texts inside a horizontal scroller
  escape it unless the scroller is positioned (recent items as a scroller).
- DSpace's home banner draws shades 300px beyond its container
  (`.container::before/::after`); `.background-image-container` clips them.
- The bottom footer links and the pagination wrap.
- The hidden submit button of the date range filter (`.sr-only` in a
  `.row`) got the row's `width: 100%`; it is kept at 1px.

### Two stages: page layout and colour scheme

A look is chosen in two independent stages (`engine/schemes.ts`):

1. **Page layout** (*Schemat strony*): the theme groups `shape`, `layout`,
   `header`, `home`, `results`, `item`, `footer` — where the menu is, banner,
   results and their filters, item page, footer, width, density, corners.
   13 named layouts, each drawn as a schematic thumbnail (`wireframe()`, SVG
   boxes coloured with the current palette, not a screenshot):

   | Id | Name | Character |
   |---|---|---|
   | `classic` | Klasyczny | menu on top, photo banner, list, filters left (upstream) |
   | `campus` | Kampus | centred logo, mega menu, large search, dark footer |
   | `gallery` | Galeria | menu over the photo, tall banner, image grid, filters on top, hero item |
   | `reading` | Lektura | narrow column, thin sticky bar, compact list without thumbnails |
   | `archive` | Archiwum | centred logo, split banner, reading item page, centred footer |
   | `sidebar` | Menu boczne | side navigation, result cards, wide item page |
   | `catalogue` | Katalog | dense: compact list, filters right, sticky menu, reversed item page |
   | `bottom` | Menu dolne | app-like bottom bar, cards without filters |
   | `poster` | Plakat | full width, two-column cards, hard shadows |
   | `airy` | Przestronny | round corners, split banner, three-column gallery |
   | `magazine` | Magazyn | large centred logo, mega menu, no banner, filters on top |
   | `portfolio` | Portfolio | side navigation, gallery, hero item page |
   | `clear` | Przejrzysty | spacious, banner without a photo, list without thumbnails |

2. **Colour scheme** (*Kolorystyka*): `mode`, `colors` and `scheme.alternate`
   — 16 palettes, each with its light and dark version (the other mode is
   derived, hand-set colours on top), shown as swatches of both. Each palette
   suggests a font set (*Czcionki*, `typography`, 16 sets); picking a palette
   brings its fonts unless the fonts were chosen by hand.

Any layout goes with any palette: the unit tests compose all 13 × 16
combinations and require them to validate and pass every contrast pair in
both modes. The theme document is unchanged (no new fields): the designer
recognises which layout, palette and font set a theme uses by comparing the
groups (`matchLayout`, `matchPalette`, `matchFonts`), so themes saved before
show their parts too, or "custom" when they were tweaked.

### Ready-made sets (presets)

Named combinations of a layout, a palette and a font set (`QUICK_PICKS` in
`schemes.ts`, `presets.ts`), applied and then tweaked:

| Id | Name | Character |
|---|---|---|
| `dspace` | Klasyczny DSpace | upstream look (reference) |
| `university` | Uczelnia | restrained navy + gold, Source Sans 3 / Source Serif 4, centered header |
| `gallery` | Galeria / Muzeum | dark, image-first gallery results, hero item page, overlay header, Fraunces / Inter |
| `minimal` | Minimalistyczny | white, black type, no shadows, compact header, Inter, list without thumbnails |
| `archive` | Archiwum | paper tones, serif (EB Garamond / Crimson Pro), reading item layout, centered header |
| `modern` | Nowoczesny | bold violet + coral, pill buttons, cards, Space Grotesk / DM Sans, side navigation |
| `library` | Biblioteka cyfrowa | green, filters on the right, compact list, Merriweather / Open Sans |
| `night` | Nocny | dark blue-grey, high contrast, bottom navigation |
| `journal` | Czasopismo naukowe | academic press: Source Serif 4 / Libre Franklin, *Lektura* layout |
| `heritage` | Dziedzictwo narodowe | burgundy + gold, Cormorant Garamond capitals / Lora, *Kampus* layout |
| `brutalist` | Brutalistyczny | black, white, signal-yellow header, Bricolage Grotesque capitals, square, hard shadows, full width |
| `nordic` | Skandynawski | soft pastels, Montserrat / Nunito, large radius, pill buttons, gallery results, split banner |
| `accessible` | Wysoki kontrast | 20 px type, AAA contrast (7:1) in both modes with a hand-set dark palette |
| `lab` | Laboratorium otwartej nauki | teal + coral, JetBrains Mono headings / IBM Plex Sans, *Katalog* layout; follows the device's light/dark setting |
| `avantgarde` | Awangarda | magenta + turquoise, Fraunces 900, side navigation, gallery, rounded |
| `editorial` | Redakcyjny | newspaper: Playfair Display masthead, red accents, front-page cards, filters on top |

All presets render without contrast warnings in both modes (unit tested).

### Designer (admin UI)

`/admin/appearance` (*Appearance* in the administrator menu; DSpace site
administrators only — the route is under the admin guard, the PATCH is checked
by the backend):

- full-screen page: left a panel with steps, right the live site in an
  `<iframe>` (same origin, the admin's session) at desktop / tablet (820 px) /
  mobile (390 px) width, with quick links (home, search, browse, an item);
- steps: *Ready-made sets*; stage 1 *Page layout* (layout thumbnails, then
  its details: header & menu, home page, results pages, item page, footer,
  shapes); stage 2 *Colour scheme* (palette swatches in both modes, then single
  colours with "derive from the main colour", the light/dark settings and
  contrast warnings), *Fonts* (font sets, the palette's suggestion marked,
  then single fonts) and *Admin panel* (the administrators' sidebar); more: custom CSS (CodeMirror 6, lazy loaded from the
  image, live), imitate a site, history / import / export. Each stage shows
  what the draft uses now, or "custom";
- every change is rendered by the same engine and posted to the iframe
  (`postMessage`, same origin only): the frame applies the draft instead of the
  published theme. Nothing reaches visitors until *Publish*;
- the draft is kept in `localStorage` (survives a reload), with undo/redo;
- *Publish* writes `dspace.cms.theme` and pushes the previous version into the
  history; *Discard* returns to the published theme; *History* restores any
  version into the draft; *Export*/*Import* JSON (validated, errors listed).

### Imitate another site

`POST /appearance-api/imitate {url}` in the Node SSR server
(`src/appearance-server/`), so it lives in the frontend image and needs no Java:

- admin only: the request must carry the UI's auth cookie; the server asks the
  backend (`/api/authz/authorizations/search/object`, feature
  `administratorOf` on the Site) with that token; plus a custom header (no
  cross-site form posts) and a per-IP rate limit;
- SSRF guard: `http`/`https` only, no credentials in the URL, ports 80/443/8080/8443,
  every DNS answer checked against private, loopback, link-local, CGNAT,
  multicast, documentation and IPv6 ULA/link-local/mapped ranges
  (`net.BlockList`), and the connection is made to the checked address (no DNS
  rebinding); redirects followed manually (max 3, each re-checked); 8 s
  timeout; HTML ≤ 1.5 MB, CSS ≤ 1 MB each, at most 6 stylesheets;
- extraction (`extract.ts`): colours by role (body background/text, links,
  header, footer, buttons, `theme-color`), the most used saturated colours,
  fonts mapped to the closest bundled font, border radius of buttons, header
  alignment guess, dark/light. Result: a proposed theme + what was found;
- never copies logos, images or text — only numbers and font names.

### Safety

- Theme values: strict per-field validation (colour regexes, enums, clamped
  numbers); invalid values fall back to defaults, so nothing from the JSON
  reaches CSS unchecked.
- Custom CSS: rejected when, after removing comments and decoding CSS escapes,
  it contains `expression(`, `javascript:`/`vbscript:`, `-moz-binding`,
  `behavior:`, or — unless `customCssExternal` — `@import` or `url()` pointing to
  another host; `<` is escaped (no `</style>` break-out in server-rendered HTML);
  100 kB limit.
- Rendering errors are logged and the theme is skipped (upstream look).
- `?appearance=safe` (any page) disables the theme for that browser tab
  (`?appearance=on` re-enables it): the way back from a theme that hides the
  admin menu.

### Limitations by design

- Variants are CSS over the DSpace 10.1 markup; an upstream upgrade may need
  their selectors checked (the designer's preview makes that quick).
- Mobile keeps the upstream hamburger menu for all header variants except
  *bottom*.
- Gallery/cards use thumbnails only when DSpace shows them in lists
  (`browseBy.showThumbnails`, on by default).
- Server-side page caches (`cache.serverSide.*`, bots for up to a day) keep the
  previous theme until they expire.

## Using it

1. Log in as a site administrator and open *Appearance* in the administrator
   menu (`/admin/appearance`).
2. Pick a ready-made set, or a page layout and then a colour scheme (and
   fonts), then fine-tune in the following steps; the preview on the right shows
   every change at once (desktop / tablet / phone width buttons at the top).
   The preview follows the step: results pages open the search page, the item
   step opens an item. You can click around inside the preview.
3. *Publish* (optionally with a note) makes it the look of the site for
   everyone at their next page load. The previous look is kept in *History*.
4. Light/dark: in *Colours* choose what visitors see first (the theme's own
   mode, light, dark, or their device's setting) and whether the header shows
   the switch; the sun/moon buttons at the top preview (and, in *Colours*,
   edit) the other mode.
5. *Admin panel* (in the colour stage): the colours of your own left
   sidebar — like the site, neutral greys, dark, the classic DSpace navy, or
   your own three colours. The preview shows the sidebar while this step is
   open.
6. *Discard changes* returns the draft to what is published. An unpublished
   draft is kept in the browser (it survives a reload of the designer).

If a published look makes the site unusable, open any page with
`?appearance=safe` (switches the look off in that browser tab, the designer
included), fix or remove it in the designer, then `?appearance=on`.

Ship a look with an installation: export it (*History & files* → *Export*)
and save it as `site/appearance/theme.json`. It is used while nothing is
published in the database; *Publish* in the designer takes over from it.

## Code and tests

- `images/frontend/overlay/src/app/appearance/` — engine (`engine/`, plain
  TypeScript), `AppearanceService` (applies the theme, SSR and browser),
  designer (`designer/`), menu entry.
- `images/frontend/overlay/src/appearance-server/` — the imitate endpoint and
  its SSRF-safe fetch, registered in `server.ts`.
- `images/frontend/appearance/` — build step (`build.js`: registers the code in
  upstream files, adds en/pl strings, fonts and the CSS editor bundle;
  `post-build.js`: replaces the Google Fonts import of the upstream theme),
  its own `package.json`, and the unit tests:

  ```
  cd images/frontend/appearance && npm ci && npm test
  ```

  They cover validation (also of themes saved before the light/dark switch),
  colours, the CSS sanitiser, rendering of every preset and variant, contrast
  of every preset and derived palette in both modes, the SSRF address checks
  and the extraction.

### Contrast rule for colour changes

Every new or changed palette, preset or colour CSS must pass, in both light
and dark mode:

- the unit tests above: `contrastPairs()` (`engine/render.ts`) lists every
  text/background pair the CSS paints (body, muted, links, buttons in all
  states, badges, tables and stripes, forms, menus, header, footer, banner,
  breadcrumbs, pagination) and the tests require WCAG AA for each (4.5:1
  text, 3:1 icons and UI parts; AAA for the high-contrast palette);
- the check on a running site, which measures the colours really painted
  (including Bootstrap's table backgrounds):

  ```
  pip install playwright && playwright install chromium
  python3 scripts/appearance-contrast.py http://localhost:8088 [/search ...]
  ```

Always look at `/statistics` and an item's statistics too: the tables there
show a palette leak first. A palette with a contrast warning is not shipped.

## Turning the designer off

A site whose look is fixed by `site/appearance` (a look made for one customer,
for example) can hide the designer: `APPEARANCE_DESIGNER=0` in `.env`, then
`make up`. With the plain frontend (`FRONTEND=plain`) the *Appearance* page
and its menu entry disappear for administrators; the site keeps the seed look,
or the theme published earlier, if any. Remove the setting to bring the
designer back.

## TODO

- Per-preset sample images for the gallery look (the gallery and card results
  use whatever thumbnails DSpace has; without thumbnails they are text cards).
- Mega menu content: the option only restyles the existing "Browse" drop-down
  as a wide panel; extra links per column would need a menu editor.
- Live preview of the logo/banner image: those files still come from `site/`
  (`make web-configure`), not from the designer.
- Per-language theme names and notes; a diff view between two history entries.
- Dark mode covers the public pages; some admin/submission screens keep light
  Bootstrap parts (their components set colours directly).
