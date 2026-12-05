# Share button

A small **Share** button ("Udostępnij" in Polish) next to the title of:

- item pages (every entity type, the simple and the full page),
- collection and community pages,
- news items (`/news/<address>`, see [News](news.md)).

It is self-hosted: no third-party script, no cookies, no tracking, nothing is
sent anywhere until the visitor picks where to share.

## What visitors see

| Browser | Clicking *Share* |
|---|---|
| Phones and tablets (Android, iOS, iPadOS), Safari on macOS, Chrome and Edge on Windows and ChromeOS | the system share sheet (`navigator.share`) with the title and the address: mail, messengers, social apps, AirDrop, "copy" — whatever the device offers |
| Firefox on the desktop, Chrome/Chromium on Linux, browsers without the Web Share API | a small menu: **Copy link** (shows *Link copied*) and **Send by e-mail** (a `mailto:` link with the title as the subject and the address in the body) |

When the browser does not allow copying (no Clipboard API, e.g. the site
served over plain `http://`, or the permission refused), the menu shows the
address in a field, already selected, to be copied with Ctrl+C / ⌘+C. When
the system sheet is refused by the browser the menu is shown instead; closing
the sheet does nothing more.

The button, the menu and the field are keyboard accessible (Tab, Enter,
arrows, Escape); *Link copied* is announced to screen readers (live region).
Colours come from the theme's Bootstrap variables, so the button follows the
appearance theme in light and dark mode.

## Which address is shared

1. The object's **persistent address**: the `dc.identifier.uri` value that
   ends with the object's own handle. DSpace writes
   `handle.canonical.prefix` + handle there: `https://hdl.handle.net/<prefix>/<n>`
   once the [Handle server](handle-server.md) and
   `handle__P__canonical__P__prefix=https://hdl.handle.net/` are set up,
   `<site>/handle/<prefix>/<n>` otherwise. Only `hdl.handle.net` addresses
   and addresses on this site's own host are used: `hdl.handle.net` with
   DSpace's default prefix `123456789` does not resolve, and items imported
   from another installation keep that installation's addresses.
2. Otherwise the address of the page, **without** its query and fragment (no
   search terms or scope from the search page end up in a shared link). News
   items always use their page address.

The title is the object's name (the news item's title).

## Setting

`shareButton.enabled` in the UI configuration, default **true**. Switch it off
in the configurator (*Appearance and content → Share button*), or in `.env`:

```
DSPACE_SHAREBUTTON_ENABLED=false
```

or in `site/ui/config.yml`:

```yaml
shareButton:
  enabled: false
```

Restart the frontend after changing it.

## AddToAny (upstream, not recommended)

DSpace's own sharing bar, `addToAnyPlugin.*` (a floating bar with Facebook, X,
LinkedIn, e-mail, copy link), stays **off** in this stack, as upstream. It
loads a script from `static.addtoany.com` into every page, which sends
visitors' data to AddToAny: switching it on needs a mention in the privacy
statement and in the cookie consent (GDPR). The configurator no longer features
it; it is still in the full list of the *Appearance* group
(`addToAnyPlugin.socialNetworksEnabled`), with that warning. Use the share
button instead.

## How it works

- Code: `images/frontend/overlay/src/app/iplweb-share/` — `share.model.ts`
  (share sheet or fallback, copying, `mailto:`, choice of the address; no
  Angular, unit-tested in `images/frontend/share/test/`:
  `cd images/frontend/share && npm ci && npm test`) and
  `share-button.component.*` (the button, an `ngbDropdown` menu,
  `NotificationsService` for *Link copied*).
- `images/frontend/share/build.js`, run in the image build, puts the button in
  front of DSpace's edit menu (`ds-dso-edit-menu`, which sits next to the title
  on every item, collection and community page and is empty for visitors),
  adds `shareButton.enabled` to the config interface, its default and
  `config.example.yml` (with the warning on `addToAnyPlugin`), and merges the
  translations (`share/i18n/<lang>.json5`; English and Polish, other UI
  languages fall back to English). Each patch checks the upstream text it
  expects and fails the build if upstream changed.
- The button finds the object through the route's resolved `dso`; pages
  without one share their own address.
