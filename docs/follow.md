# Follow: e-mail notifications and RSS feeds

Communities and collections have a **Follow** button (*Obserwuj*) next to their
title, in front of the edit menu (and of *Share*, when that button is there).
It opens a small menu with two ways to keep up with new items:

| Part of the menu | What it does |
|---|---|
| *E-mail notifications* | Logged in: *E-mail me about new items* opens DSpace's own subscription dialog (daily, weekly and/or monthly). When a subscription exists, the menu says so and offers *Change notifications*. Not logged in: a short explanation and *Log in*, which returns to the same page afterwards. |
| *RSS feed* | *Copy RSS feed address* copies the address of this community's or collection's feed (newest items first) and shows "Feed address copied". Where the browser does not allow copying (plain `http://`, old browsers, a refused permission) the address appears selected in a field, to copy with Ctrl+C. A line explains that it goes into a feed reader or onto a website. |

Administrators also see a line saying where the e-mails come from (see
below).

The menu opens below the button, or above it when there is no room, and stays
inside the screen on phones. It follows the theme's colours in light and dark
mode.

Items have no *Follow* button: DSpace's subscriptions cover communities and
collections only (`canSubscribeDso`).

## The RSS icon and the feed service are separate

Upstream DSpace shows an orange RSS icon by search results, the home page's
recent items and the lists of community and collection pages. Most visitors do
not know what to do with it, so here it is **hidden by default**
(`follow.rssIcon: false`). Hiding it changes nothing else:

- the feeds keep working (`/server/opensearch/search?format=rss|atom&scope=…`),
  for feed readers, faculty and department websites, aggregators;
- pages still announce them in their head for feed readers and browser
  extensions (*autodiscovery*):

      <link rel="alternate" type="application/rss+xml" title="Articles (RSS)" href="…/server/opensearch/search?format=rss&scope=<uuid>&sort=dc.date.accessioned&sort_direction=DESC&query=*">
      <link rel="alternate" type="application/atom+xml" title="Articles (Atom)" href="…format=atom…">

  On community and collection pages the follow button adds these tags, also
  in the HTML rendered by the server (upstream added them only in the browser,
  from the search results, so feed readers that read the HTML found nothing).
  The search page and the home page keep upstream's tags (the feed of the
  current search, and of the newest items).

The feed **service** itself is the backend setting `websvc.opensearch.enable`
(configurator: *Search → RSS/OpenSearch feed service*). Switching it off stops
the feeds for everyone, including websites and aggregators that use them; the
follow menu then has no RSS part and pages announce no feeds. To get rid of
the icon only, leave the service on.

## E-mail notifications need mail and the scheduled tasks

Subscriptions are standard DSpace: stored in the database, listed under
*Profile → Subscriptions*, and sent by `dspace subscription-send`. The stack
runs that from Cronicle ([Scheduled tasks](cronicle.md)):

| Job | When |
|---|---|
| `dspace_subscription_daily` | every day, 05:00 |
| `dspace_subscription_weekly` | Sunday, 05:10 |
| `dspace_subscription_monthly` | the 1st of the month, 05:20 |

The e-mails need the mail settings (configurator: *Mail*; `mail.server`
etc., see [Configuration](configuration.md)). The frontend cannot see whether
mail is configured (DSpace does not expose those settings), so the follow menu
shows administrators a reminder instead. Check after setting up: subscribe to
a collection, deposit an item, then run the job by hand in Cronicle (*Run
now*) and look at its log.

## Settings

In the configurator (*Search*), in `.env`, or in `site/ui/config.yml`:

| Setting | `.env` | Default | |
|---|---|---|---|
| `follow.enabled` | `DSPACE_FOLLOW_ENABLED` | `true` | `false`: no *Follow* button (the feed tags in the page head stay) |
| `follow.rssIcon` | `DSPACE_FOLLOW_RSSICON` | `false` | `true`: upstream's RSS icon again |
| `websvc.opensearch.enable` (backend) | `websvc__P__opensearch__P__enable` | `true` | `false`: switches the feed service off |

The two UI settings restart only the frontend.

## How it is built

- `images/frontend/overlay/src/app/iplweb-follow/`: the component
  (`follow-button.component.*`) and its logic without Angular
  (`follow.model.ts`: settings, feed address, head tags, menu state, return
  path after login, copying), unit-tested in `images/frontend/follow/test`
  (`npm ci && npm test`, also in CI).
- `images/frontend/follow/build.js` patches upstream at image build time, each
  patch checking the text it expects:
  - community and collection page templates (and the `custom` theme's
    components): the button in front of `ds-dso-edit-menu`;
  - `ds-rss`: the icon only with `follow.rssIcon`; its head tags are marked
    `data-ds-rss` and it removes only those (upstream removed every
    `rel="alternate"` link), and it adds none on pages that have the follow
    button's tags (`data-iplweb-feed`);
  - the settings (`app-config.interface.ts`, `default-app-config.ts`,
    `config.example.yml`, which the configurator reads) and the translations
    (English, Polish).

  It works with or without the share button (`share/build.js`, which rewrites
  the edit menu's template): *Follow* is placed outside that template.

## Ideas (not done)

- An embeddable "latest items" widget for faculty websites (a script or
  iframe showing the newest items of a collection, styled by the host page).
- A human-readable feed page: the feed address opened in a browser shows a
  styled list of items with "how to subscribe" instead of raw XML (XSLT or a
  frontend route).
