# Scheduled tasks (Cronicle)

The `cron` container runs [Cronicle](https://github.com/jhuckaby/Cronicle), a
scheduler with a web panel. It is built on the backend image, so tasks run the
DSpace CLI (`/dspace/bin/dspace …`) with the same code and configuration as the
REST API.

## Default tasks

On its first start Cronicle is set up with the usual DSpace tasks
(`images/cron/jobs.json`): filter-media (thumbnails, text extraction),
derivative-access (every 5 minutes: thumbnails follow the access of their
file, and text of files that are not public is removed with
`TEXT_EXTRACTION_PUBLIC_ONLY=true`, see
[Configuration](configuration.md#text-of-files-that-are-not-public)), OAI import
(every hour at :20; only changed items, so a run takes seconds),
subscription e-mails (daily, weekly, monthly; visitors subscribe with *Follow*, see
[Follow and RSS](follow.md)), cleanup, process-cleaner, checksum
checker, and the monthly refresh of the IP geolocation database of usage
statistics (*geoip-update*, see
[Configuration](configuration.md#usage-statistics-country-and-city-geoip)). Tasks that need mail (checker-emailer, healthcheck) and the full search
reindex (`index-discovery -b`, run by hand) start disabled.

Changes made in the panel persist in the `cronicle_data` volume; `jobs.json` is
read whole only on the very first start.

### Tasks added by an upgrade

A task that is new in a release (marked `added_in` in `jobs.json`, such as
*derivative-access* in 0.5.1) is added to an existing installation at the
first start of the new cron image: the log of the `cron` container says
`Cronicle: added the DSpace task "…"`. That happens once: the ids of the tasks
added are kept in `data/.dspace-iplweb-jobs.json` of the `cronicle_data`
volume, so a task you delete in the panel stays deleted, and a task you
already created by hand with the same id is left as it is. Changes to tasks
that existed before (schedule, arguments) are not copied: change them in the
panel, as the release notes say.

### Hidden files: the filter-media task with `-s`

Before *derivative-access*, the way to keep a hidden file's text out of
search was to skip its item in filter-media (`dspace filter-media -s
<handle>,<handle>,…` in the task's script). With
`TEXT_EXTRACTION_PUBLIC_ONLY=true` and the new task that is no longer needed:
filter-media skips files that are not public by itself. To drop the list:

1. in the panel open *filter-media* (*Schedule* → the task → *Edit Event*),
   and set the script back to the default:

   ```
   #!/bin/sh
   exec /dspace/bin/dspace filter-media
   ```

   (or delete the extra task, if the list was in a copy of it), then *Save Changes*;
2. open *derivative-access* → *Run Now* and read its log: the text of the
   hidden files is removed, their thumbnails hidden (`… item(s) changed`);
3. the next night's filter-media (or *Run Now*) extracts text and makes
   thumbnails for the items that were skipped and are public, and lists the
   hidden files as `SKIPPED: … because it is not public`.

## Access

**`https://<site>/cronicle/`, for DSpace administrators.** Log in to DSpace as an
administrator (a member of the Administrator group, directly or through a
subgroup), then open the address — or use it directly: without a session the page
asks you to log in to DSpace in another tab and opens the panel by itself once
you are logged in. Users who are logged in but are not administrators get a
"forbidden" page. The panel user is created from the DSpace account (e-mail,
name) with full Cronicle rights.

A panel login lasts `CRON_SSO_SESSION_HOURS` (1 hour by default), independently of
the DSpace session (DSpace tokens last 30 minutes and are renewed only while the
DSpace UI is open). Logging out of the panel ("Logout" in Cronicle) ends the panel
login, not the DSpace one. Taking someone's administrator rights away in DSpace
takes effect at their next panel login, at the latest after
`CRON_SSO_SESSION_HOURS`.

This works with both web interfaces ([Web interface](frontend.md)): the
Angular UI and dspace-plain (`FRONTEND=plain`).

### Emergency access

**`127.0.0.1:3012`** (`CRON_BIND`, `CRON_PORT`), with Cronicle's
own login: user `admin`, password `CRON_ADMIN_PASSWORD` from `.env`. It does not
depend on DSpace or Caddy, and is reachable from the host only (SSH tunnel:
`ssh -L 3012:localhost:3012 host`, then http://localhost:3012/). Set
`CRON_BIND=0.0.0.0` only on a trusted network.

The password of `admin` is set from `CRON_ADMIN_PASSWORD` at **every start**
of the `cron` container (`Cronicle: admin password set from
CRON_ADMIN_PASSWORD` in its log), so `.env` is where it is changed: a password
changed in the panel lasts until the next start. An installation set up
without the variable (where `admin` kept Cronicle's default password `admin`)
is fixed by setting it in `.env` and running `make up`.

Cronicle never runs with an unknown or default password on a port other
machines can reach: when `CRON_ADMIN_PASSWORD` is empty and `CRON_BIND` is not
a loopback address (`127.x.x.x`, `::1`), the `cron` container refuses to start
and its log says why (`ERROR: CRON_ADMIN_PASSWORD is not set …`). With the
default `CRON_BIND=127.0.0.1` an empty password is allowed (with a warning),
as only the host can reach the port. `make init` and the configurator
generate the password, so a new installation has one.

The scheduled tasks keep running in either case; the check only concerns the
panel's own login. The `/cronicle/` path does not use it (DSpace login,
above).

## How it works

```
browser ──► Caddy /cronicle/_auth/*  ──► cron-auth (login bridge)
        ──► Caddy /cronicle/*  ─ forward_auth ─► cron-auth /check
                               └─ prefix removed ─► cron:3012 (Cronicle)
                                                     └─ external_user_api ─► cron-auth /user
```

- **`cron-auth`** (`images/cron/sso/cronicle-sso.js`, a small Node service in the
  cron image) finds out who is logged in to the web interface and whether they
  are a site administrator, and then sets its own signed, HttpOnly cookie
  `cronicle_sso` (path `/cronicle`), keyed by `CRON_SECRET_KEY`:
  - **Angular**: it reads the UI cookie `dsAuthInfo` (the UI's JWT) and asks
    the DSpace REST API who it is (`/api/authn/status`) and whether they are a
    site administrator (feature `administratorOf` on the Site object).
  - **dspace-plain**: the browser holds only plain's opaque session cookie
    `plain_session`; the DSpace token stays on plain's server. cron-auth sends
    that one cookie to `PLAIN_SESSION_URL`
    (`http://plain:4000/_iplweb/session-info`, inside the stack's network),
    where plain runs the same two DSpace checks with the session's token and
    answers with the user and whether they are a site administrator. Caddy
    answers that path with 404 from outside, and plain refuses requests that
    came through a proxy. While an administrator impersonates another user,
    plain answers "not an administrator". A `plain_session` cookie with plain
    not running (left over after a switch to Angular) counts as not logged in.
- **Caddy** sends every `/cronicle/*` request first to `cron-auth` (`forward_auth`):
  without a valid cookie, page requests are redirected to the login page and API
  or WebSocket requests get 401. Only then is the request passed to Cronicle,
  with the `/cronicle` prefix removed.
- **Cronicle** logs the user in through its `external_user_api` hook, which asks
  `cron-auth` who the cookie belongs to, so there is no second password.
- **Sub-path**: Cronicle's web client uses absolute paths (`/api`, `/socket.io`,
  `/images`). The image patches it at build time (`images/cron/patch-subpath.js`)
  to derive the prefix from the page address, so the same build works under
  `/cronicle/` and at the root of port 3012 — where it keeps its local login
  form. The live job log connects to the server the page came from. The patch
  fails the build if a new Cronicle version changed the patched code.

Why the DSpace login opens in another tab: after logging in, the Angular UI only
returns to pages of its own application, not to an arbitrary URL like
`/cronicle/`, so the bridge page refreshes itself until the DSpace cookie appears.
dspace-plain's login page does return (`/login?next=/cronicle/_auth/login?…`),
so with plain the new tab itself opens the panel.

Tests of the bridge (Angular and plain sessions, against fake services):
`node --test images/cron/sso/test/*.test.js`.

## Cronicle settings and e-mails

Cronicle reads `CRONICLE_<key>` environment variables over its `conf/config.json`
(`__` for nested keys), and `.env` is passed to the cron container, so its own
settings go into `.env`, e.g. for failure notifications:

    CRONICLE_smtp_hostname=smtp.example.com
    CRONICLE_smtp_port=587
    CRONICLE_email_from=cron@example.edu.pl

Links in its e-mails point to `CRON_PUBLIC_URL`, by default
`DSPACE_PUBLIC_URL/cronicle`.
