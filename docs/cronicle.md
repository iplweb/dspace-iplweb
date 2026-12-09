# Scheduled tasks (Cronicle)

The `cron` container runs [Cronicle](https://github.com/jhuckaby/Cronicle), a
scheduler with a web panel. It is built on the backend image, so tasks run the
DSpace CLI (`/dspace/bin/dspace …`) with the same code and configuration as the
REST API.

## Default tasks

On its first start Cronicle is set up with the usual DSpace tasks
(`images/cron/jobs.json`): filter-media (thumbnails, text extraction), OAI import,
subscription e-mails (daily, weekly, monthly; visitors subscribe with *Follow*, see
[Follow and RSS](follow.md)), cleanup, process-cleaner, checksum
checker. Tasks that need mail (checker-emailer, healthcheck) and the full search
reindex (`index-discovery -b`, run by hand) start disabled.

Changes made in the panel persist in the `cronicle_data` volume; `jobs.json` is
only read on the very first start.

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

With the dspace-plain frontend (`FRONTEND=plain`) this login does not work:
it recognises the Angular UI's session only. Use the emergency access below,
or switch to Angular for the task ([Web interface](frontend.md)).

**Emergency access: `127.0.0.1:3012`** (`CRON_BIND`, `CRON_PORT`), with Cronicle's
own login: user `admin`, password `CRON_ADMIN_PASSWORD` from `.env`. It does not
depend on DSpace or Caddy, and is reachable from the host only (SSH tunnel:
`ssh -L 3012:localhost:3012 host`, then http://localhost:3012/). Set
`CRON_BIND=0.0.0.0` only on a trusted network.

## How it works

```
browser ──► Caddy /cronicle/_auth/*  ──► cron-auth (login bridge)
        ──► Caddy /cronicle/*  ─ forward_auth ─► cron-auth /check
                               └─ prefix removed ─► cron:3012 (Cronicle)
                                                     └─ external_user_api ─► cron-auth /user
```

- **`cron-auth`** (`images/cron/sso/cronicle-sso.js`, a small Node service in the
  cron image) reads the DSpace UI cookie `dsAuthInfo` (the UI's JWT), asks the
  DSpace REST API who it is (`/api/authn/status`) and whether they are a site
  administrator (feature `administratorOf` on the Site object), and then sets its
  own signed, HttpOnly cookie `cronicle_sso` (path `/cronicle`), keyed by
  `CRON_SECRET_KEY`.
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

Why the DSpace login opens in another tab: after logging in, the DSpace UI only
returns to pages of its own Angular application, not to an arbitrary URL like
`/cronicle/`, so the bridge page refreshes itself until the DSpace cookie appears.

## Cronicle settings and e-mails

Cronicle reads `CRONICLE_<key>` environment variables over its `conf/config.json`
(`__` for nested keys), and `.env` is passed to the cron container, so its own
settings go into `.env`, e.g. for failure notifications:

    CRONICLE_smtp_hostname=smtp.example.com
    CRONICLE_smtp_port=587
    CRONICLE_email_from=cron@example.edu.pl

Links in its e-mails point to `CRON_PUBLIC_URL`, by default
`DSPACE_PUBLIC_URL/cronicle`.
