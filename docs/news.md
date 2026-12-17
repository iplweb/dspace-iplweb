# News

Short announcements of the repository ("Aktualności" in Polish), written by
administrators in the UI:

- **Home page block**: the latest items for the visitor's UI language, pinned
  ones first, each with its date, title, the first sentences of the text and a
  *Read more* link, plus a link to all news. With no items the block is not
  rendered at all.
- **`/news`**: all items, pinned first, then newest first, 10 per page
  (`/news?page=2`).
- **`/news/<address>`**: one item, with its own `<title>`, meta description and
  OpenGraph tags (`og:title`, `og:description`, `og:type=article`, `og:url`,
  `article:published_time`, `og:image` from the first image of the text), all
  rendered by the server, so search engines and link previews see them.
  Unknown or hidden addresses answer HTTP 404.

Visitors see a change at once. Search engine bots get pages from the DSpace
UI's server-side bot cache (`cache.serverSide.botCache`, one day by default),
so they may see the news of the day before.

## Writing news

*Administration → News* (`/admin/news`, site administrators only) lists all
items, including hidden ones. For each item:

| Field | |
|---|---|
| Title | up to 200 characters |
| Date | publication date shown on the pages; the lists are ordered by it |
| Language | *All languages* or one UI language: an item in Polish is shown only to visitors using the Polish UI |
| Address | `/news/<address>`: lower-case letters, digits, hyphens; made from the title for a new item (button to make it again). Changing it breaks links shared earlier |
| Pinned | shown before the others, with a *Pinned* badge |
| Hidden | kept, but shown only to administrators (with a notice); visitors get "not found", and the REST API does not give it to them either (see [Storage](#storage)) |
| Text | visual editor (the same as *Site texts*), or HTML source; up to 20,000 characters |

The list also pins/unpins, hides/shows and deletes items (deleting asks
first). Each action is saved at once.

The *Address* of a hidden item still works for administrators, so an item can
be prepared hidden, checked at its address and then shown.

## Setting: how many items on the home page

`homePage.news.pageSize` in the UI configuration, default **5**; **0** hides
the block (the `/news` pages stay). Set it in the configurator (*Appearance and content →
News on the home page*), or in `.env`:

```
DSPACE_HOMEPAGE_NEWS_PAGESIZE=3
```

or in `site/ui/config.yml`:

```yaml
homePage:
  news:
    pageSize: 3
```

Restart the frontend after changing it.

## Storage

Each item is one value of a repeatable Site metadata field, stored without a
metadata language, as a JSON object: items visitors may see in
**`dspace.cms.news`**, hidden items in **`dspace.cms.news-hidden`** (both
registered by the backend image, registry file `iplweb-cms-types.xml`, loaded
at every start). Hiding or showing an item moves it from one field to the
other, in one request.

```json
{"id": "k3v9x0a1b2c3", "title": "New version of the repository", "date": "2026-12-05",
 "html": "<p>…</p>", "lang": "", "pinned": false, "hidden": false,
 "slug": "new-version-of-the-repository"}
```

`lang` is a UI language code or `""` (all languages). An optional
`"unlisted": true` (written by the dspace-plain frontend's editor) keeps an
item off the home page block and the archive while its page still works — an
info page linked from the menu or the footer. This UI honours it in the lists
and keeps it, and any other key it does not know, when it saves; its editor
has no switch for it. Unlisted items are meant to be read, so they stay in
the public field.

The Site object is sent with every page, so the editor keeps the field small:
at most 100 items and about 200,000 characters for all of them together
(both fields). Delete old items rather than hiding them forever.

Saving reloads the Site object and changes only the item being saved; stored
values that are not valid items (e.g. edited by hand through the REST API) are
left as they are, each in its own field, and counted on the admin page. Ids and
addresses are unique across both fields. *Site texts* seeding
(`make reseed-texts`, the backend start) never touches these fields.

No news is created by default.

### Who can read hidden items

Like the other *Site texts*, `dspace.cms.news` is public through the REST API
(`/server/api/core/sites`): the Site object is sent with every page.
`dspace.cms.news-hidden` is not: the backend image sets
`metadata.hide.dspace.cms.news-hidden = true` in `dspace.cfg`, and DSpace then
leaves the field out of every REST answer (also the answers to a `PATCH`) for
anyone who is not a site administrator, logged in or not. Administrators get
it, so the admin page, the editor and the address of a hidden item work for
them. Both fields are in database backups.

To check it on a running site: as a visitor,
`curl -s https://<site>/server/api/core/sites | grep -c news-hidden` prints
`0`; a hidden item's title is nowhere in that answer.

### Upgrading from 0.5.3 or earlier

Earlier versions kept hidden items in `dspace.cms.news` with
`"hidden": true`, readable by anyone through the REST API. The backend moves
them to `dspace.cms.news-hidden` at its first start after the upgrade
(`MoveHiddenNews`, run at every start; the log of the `backend` container
says `news: … hidden item(s) moved …`), and at every later start any that
was saved there since, e.g. from a browser tab with the old UI still open.
The UIs (this one, and dspace-plain once its news editor knows the hidden
field) also move any such item at the next save in *Administration → News*. Until one of the two has happened, the UI still keeps
the item off the pages, as before. Hidden items that were public before the
upgrade may have been read or copied then; the move does not undo that.

## Safety

The text is cleaned on every display (`sanitizeNewsHtml` in
`news.model.ts`), with an allow-list: paragraphs, headings (an `<h1>` becomes
`<h2>`), emphasis, lists, quotes, code, tables, links and images. Removed:
scripts, styles, frames, forms, SVG, comments, every `on…` event attribute,
`style` and `class`; links other than `http(s):`, `mailto:`, `tel:` or paths of
this site (so no `javascript:` however it is written); images other than
`http(s):` or paths of this site. Links opening a new window get
`rel="noopener noreferrer"`. Angular then sanitises the HTML again when it
is inserted. The excerpts and the meta description are plain text.

## Look

The block and the pages use only Bootstrap/DSpace CSS variables
(`--bs-body-color`, `--bs-body-bg`, `--bs-secondary-color`,
`--bs-border-color`, `--bs-link-color`, `--bs-primary-text-emphasis` on
`--bs-primary-bg-subtle` for the *Pinned* badge, …), so they follow the
appearance theme in light and dark mode (`data-bs-theme="dark"`).
The home page block sits after the search box and before the community list;
with a published appearance theme it is a home page section like the others
(*News* in the designer's *Home page* step): it can be moved or hidden there.
Themes saved before it existed show it before the community list.

## How it works

- Code: `images/frontend/overlay/src/app/iplweb-news/` — `news.model.ts`
  (parsing, checks, sanitiser, ordering, excerpts; no Angular, unit-tested),
  `news.service.ts` (reading from and saving to the Site object, both fields), the home
  block, the two pages, the admin page and its menu entry.
- `images/frontend/news/build.js` registers them in upstream files at image
  build time (grep-guarded text patches that fail the build when upstream
  changes): `src/app/app-routes.ts` (`/news`), `src/app/app.menus.ts`
  (admin menu), `src/app/admin/admin-routes.ts` (`/admin/news`),
  `src/app/home-page/home-page.component.html` and `.ts` (and the custom
  theme's `home-page.component.ts`), `src/config/homepage-config.interface.ts`,
  `src/config/default-app-config.ts` and `config/config.example.yml`
  (the setting); it also merges `news/i18n/{en,pl}.json5` into the UI
  translations.
- Tests: `cd images/frontend/news && npm ci && npm test`.
