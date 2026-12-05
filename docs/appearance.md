# Site appearance (theme designer)

Administrators change how the whole site looks — colours, fonts, header and
menu, home page, search results, item pages, footer, extra CSS — in the
browser, with a live preview, and publish it. **No image rebuild and no
restart**: the theme is data stored in the database, applied by code that is
already in the frontend image.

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
| `mode` | `light` \| `dark` | dark also sets `data-bs-theme="dark"` (Bootstrap 5.3) |
| `colors` | `primary`, `accent`, `link`, `background`, `surface`, `text`, `muted`, `border`, `headerBg`, `headerText`, `navBg`, `navText`, `footerBg`, `footerText`, `bannerText`, `bannerOverlay` | `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb[a]()`, `transparent` only |
| `typography` | `body`, `headings` (bundled font ids), `baseSize` (px), `headingWeight`, `headingCase` (`none`/`uppercase`/`small-caps`), `headingSpacing` (em), `lineHeight` | |
| `shape` | `radius` (px), `buttons` (`rounded`/`pill`/`square`), `shadow` (`none`/`soft`/`strong`), `density` (`compact`/`normal`/`spacious`) | |
| `layout` | `width`: `narrow` / `standard` / `wide` / `full` | container max-width |
| `header` | `variant`: `classic` / `centered` / `compact` / `side` / `bottom` / `overlay`; `logoHeight`, `sticky`, `megaMenu`, `accentBar` | see variants |
| `home` | `banner`: `image` / `tall` / `split` / `plain` / `none`; `order`: list of `header`, `banner`, `search`, `communities`, `recent` (unlisted = hidden); `recent`: `list` / `cards` / `scroller`; `communities`: `list` / `cards`; `search`: `standard` / `large` | |
| `results` | `layout`: `list` / `compact` / `cards` / `gallery`; `columns` 2–5; `filters`: `left` / `right` / `top` / `hidden`; `thumbnails` | search and browse lists |
| `item` | `layout`: `classic` / `hero` / `wide` / `reading` / `reversed` | item pages |
| `footer` | `variant`: `default` / `minimal` / `centered` / `dark` / `light` | CSS only |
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

### Presets

Complete theme documents in `presets.ts`, applied and then tweaked:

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

### Designer (admin UI)

`/admin/appearance` (*Appearance* in the administrator menu; DSpace site
administrators only — the route is under the admin guard, the PATCH is checked
by the backend):

- full-screen page: left a panel with steps, right the live site in an
  `<iframe>` (same origin, the admin's session) at desktop / tablet (820 px) /
  mobile (390 px) width, with quick links (home, search, browse, an item);
- steps: 1 style (preset gallery), 2 colours (with "derive from the main
  colour" and contrast warnings), 3 fonts, 4 shapes (corners, buttons,
  shadows, spacing, page width), 5 header & menu, 6 home page, 7 results
  pages, 8 item page, 9 footer, 10 custom CSS (CodeMirror 6, lazy loaded from
  the image, live), 11 imitate a site, 12 history / import / export;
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
2. Pick a style, then go through the steps; the preview on the right shows
   every change at once (desktop / tablet / phone width buttons at the top).
   The preview follows the step: results pages open the search page, the item
   step opens an item. You can click around inside the preview.
3. *Publish* (optionally with a note) makes it the look of the site for
   everyone at their next page load. The previous look is kept in *History*.
4. *Discard changes* returns the draft to what is published. An unpublished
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

  They cover validation, colours, the CSS sanitiser, rendering of every preset
  and variant, the SSRF address checks and the extraction.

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
