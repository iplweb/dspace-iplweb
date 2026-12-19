# Error reporting (Sentry / GlitchTip)

The stack can report errors to a server that speaks the Sentry protocol:
[GlitchTip](https://glitchtip.com/) (self-hosted or hosted) or Sentry
(self-hosted or SaaS). It uses the official Sentry SDKs, which GlitchTip
accepts.

**Off by default.** Nothing is loaded in the browser and nothing is sent
anywhere until a DSN is set.

What is reported:

| Part | What | Tag `component` |
|---|---|---|
| DSpace server (REST API) | every `ERROR` log line (with its exception), uncaught exceptions; the request method and URL are attached | `rest` |
| Scheduled tasks and the `dspace` command line (Cronicle jobs, `make dspace`) | `ERROR` log lines, uncaught exceptions; the script name as tag `dspace.script` | `cli` |
| Web interface in the browser | Angular: errors Angular catches, uncaught errors and promise rejections; dspace-plain: uncaught errors and promise rejections, sent through its server (rate limited) | `browser` |
| Web interface on the server (SSR) | failed server-side renders, errors during rendering, crashes of the Node process (Angular and dspace-plain) | `ssr` |

Each report carries the **release** `dspace-iplweb@<stack version>-dspace<DSpace version>`
(e.g. `dspace-iplweb@0.1.0-dspace10.1`), the **environment** (`SENTRY_ENVIRONMENT`,
default `production`) and, for the server parts, the host name of
`DSPACE_PUBLIC_URL` as the server name, so several installations can share one
project.

## Setting it up with GlitchTip

1. In GlitchTip, create an organization (if you have none) and two projects:
   - `dspace-backend`, platform **Java** — the REST API and scheduled tasks;
   - `dspace-frontend`, platform **JavaScript** (Angular) — the web interface
     (also with the dspace-plain frontend, `FRONTEND=plain`, which reads the same
     variables and reports server and browser errors through its server).

   One project for everything also works (then set only `SENTRY_DSN`), but
   separate projects keep browser noise apart from server errors.
2. In each project, open *Settings → Client Keys (DSN)* and copy the DSN. It
   looks like `https://<key>@<glitchtip host>/<project number>`.
3. Paste them in the configurator (`make web-configure`, group
   *Error reporting (Sentry/GlitchTip)*) or in `.env`:

       SENTRY_DSN_BACKEND=https://<key>@glitchtip.example.org/1
       SENTRY_DSN_FRONTEND=https://<key>@glitchtip.example.org/2
       # SENTRY_ENVIRONMENT=production

4. Apply: `docker compose up -d` (the configurator prints the command; it
   recreates `backend`, `cron` and/or `frontend`).
5. Check: `make error-reporting-test` sends one test error from the backend and
   one from the frontend and prints their event ids. They appear in the
   projects within seconds, as *dspace-iplweb test error … safe to ignore*,
   with the tag `test=true`. Resolve them.

Sentry (SaaS or self-hosted) works the same way: create the projects (Java,
Angular), copy the DSNs from *Project settings → Client Keys*.

## Settings

All in `.env` (stack settings; the configurator validates them):

| Variable | Default | Meaning |
|---|---|---|
| `SENTRY_DSN` | — | DSN for all parts (fallback) |
| `SENTRY_DSN_BACKEND` | `SENTRY_DSN` | REST API and command line / scheduled tasks; `off` switches them off |
| `SENTRY_DSN_FRONTEND` | `SENTRY_DSN` | web interface, browser and SSR; `off` switches it off |
| `SENTRY_ENVIRONMENT` | `production` | environment of the reports |
| `SENTRY_TRACES_SAMPLE_RATE` | `0` | share (0–1) of page loads (browser) and REST API requests (backend) recorded as performance transactions; 0 = errors only. SSR reports errors only. |
| `SENTRY_RELEASE` | `dspace-iplweb@<image version>` | release of the reports, if you build your own images |

Changing them restarts only the services that read them: the backend DSN
`backend` and `cron`, the frontend DSN `frontend` (and `plain`), the others all of them. The
handle server and the MCP server are not instrumented.

Sentry's own variables and `sentry.properties` are **not** read by the backend:
everything goes through the settings above, so the scrubbing below always
applies.

## Privacy: what is sent and what is not

The SDKs run with `sendDefaultPii` off, and every report, transaction and
breadcrumb passes through a scrubber before it leaves the server or the
browser (backend: `pl.iplweb.dspace.sentry.SentryScrubber`; UI:
`src/app/iplweb-error-reporting/error-reporting.model.ts`, also used by the
SSR server).

Sent: the error message and stack trace, the logger name, the request method
and URL (REST API, SSR) or the page URL (browser), the browser and operating
system (from the User-Agent), recent log lines / clicks / navigations / HTTP
calls as breadcrumbs, the release, environment and server name.

Removed or never collected:

- the user (no id, e-mail or IP address), cookies (including `dsAuthInfo`),
  request bodies, the `Authorization`, `Cookie`, `X-Forwarded-For`, `Referer`,
  XSRF and correlation headers;
- e-mail addresses and IPv4 addresses anywhere in messages, exceptions and
  breadcrumbs (DSpace log lines start with `user@example.org:session_id=…:ip_addr=…`:
  these become `[email]:session_id=[redacted]:ip_addr=[redacted]`);
- bearer/basic credentials and JWTs (the DSpace auth token), values of
  `password`, `*token`, `secret`, `session_id`, `ip_addr`, `api_key`… in text
  and JSON;
- in URLs: user info, the fragment, values of secret or personal query
  parameters (`token`, `authentication-token`, `code`, `state`, `email`, …) and
  one-time tokens in UI paths (`/register/…`, `/forgot/…`,
  `/request-a-copy/…`, …);
- no session replay, no release health sessions, no user feedback widget, no
  `sentry-trace` headers on requests to the REST API.

Not reported, as they are expected rather than bugs: client errors that DSpace
logs at `ERROR` (HTTP 4xx, by default 422), authorization and authentication
failures, 404s, clients that closed the connection (broken pipe), failed
chunk loads after a new release was deployed, `ResizeObserver` warnings,
network errors of visitors, and errors from browser extensions. The UI
sends the same error at most once a minute per page or server process (a
page retrying a failed request, or every render while the REST API is down,
would otherwise send it dozens of times). Expected configuration messages
logged at `ERROR` on every start (ORCID integration not configured) are
dropped too.

The privacy statement template (`site.example/texts/privacy.*.html`) has a
paragraph about error reporting in *Recipients*: keep and fill it in when
reporting is on, remove it otherwise. Error reports contain no cookies, so no
cookie consent is needed for them.

### The frontend DSN is public

A browser can only report to a DSN it knows, so `SENTRY_DSN_FRONTEND` is part
of the page (the UI configuration), as in every site that uses browser error
reporting. A DSN only allows *sending* events, not reading them. Anyone could
still send junk to the project, so:

- use a separate project for the frontend (and its own DSN);
- set a rate limit where the server offers one (Sentry: *Client Keys → Rate
  limit*); with GlitchTip, keep the event retention short
  (`GLITCHTIP_MAX_EVENT_LIFE_DAYS`) and watch the organization's event quota.

## Grouping

GlitchTip and Sentry group events into issues. By default they group by the
title and the URL, so an error logged with an item's UUID, a file path or a
request URL in it became a separate issue for every item, file or page. The
backend therefore sets a *fingerprint* on every report
(`SentryScrubber.fingerprint`):

- the logger name;
- the message template: log4j's format before its parameters are filled in
  (`... metadataschema: {}, metadataelement: {}`). Messages built by string
  concatenation are normalised instead: UUIDs become `{uuid}`, absolute file
  paths `{path}`, long hex strings `{hex}`, numbers `{n}` and quoted values
  `'{str}'`;
- the exception classes (the cause chain) and the class and method in
  `org.dspace`/`pl.iplweb` code where the innermost exception was thrown
  (without line numbers, so a new release keeps the same issues).

Without a log message the normalised exception message stands in for the
template. The fingerprint is built from scrubbed text and contains no
personal data. An issue's title still shows the first event's message; the
individual events keep their full (scrubbed) messages.

## How it is built

- **Backend** (`images/backend`): the Sentry Java SDK with its log4j2
  integration (`io.sentry:sentry-log4j2`) is added to the `additions` module
  (`patch-error-reporting.sh`). Our appender `IplwebSentry` (a subclass of
  Sentry's) is added to `log4j2-container.xml` (REST API) and
  `log4j2-cli.xml` (command line, Cronicle jobs) on the `org.dspace` and root
  loggers: `ERROR` events become reports, `INFO` and above breadcrumbs. It
  initialises the SDK itself, with the settings and scrubbing above, before
  anything else logs; without a DSN it does nothing. A servlet filter
  (`SentryRequestFilter`, registered through `org.dspace.app.configuration`)
  gives each REST request its own scope with the method and URL, and records
  transactions when `SENTRY_TRACES_SAMPLE_RATE` > 0. The scrubbing has unit
  tests (`images/backend/test/SentryScrubberTest.java`) that run in the image
  build.

  Not used: Sentry's Spring Boot starter (its exception resolver would see
  the exceptions DSpace already handles and logs, and it reads Sentry's own
  configuration) and the Java agent (OpenTelemetry, much larger).
- **Frontend** (`images/frontend`): an Angular `ErrorHandler`
  (`src/app/iplweb-error-reporting`) that logs as before and reports. In the
  browser `@sentry/angular` is loaded in its own chunk, only when a DSN is
  configured; errors caught before it is ready are kept and sent then. The
  DSN, environment, release and sample rate reach the browser in the UI
  configuration (`errorReporting` in `config.prod.yml`, written by
  `apply-site.js` at container start). On the server `@sentry/node-core` in
  *light* mode (no OpenTelemetry) is bundled into
  `/app/error-reporting/instrument.cjs` and preloaded by PM2 in every server
  process; `server.ts` reports failed renders, which upstream catches to fall
  back to client-side rendering. Unit tests: `cd images/frontend/error-reporting && npm ci && npm test`.

## Source maps (optional)

The published images contain minified JavaScript without source maps, so
browser stack traces point into minified chunks (the function names and the
error messages are usually enough). For readable traces, build your own
frontend image with source maps and upload them; no auth token is needed for
the normal build:

1. In a fork, set `"sourceMap": {"scripts": true, "hidden": true}` in the
   production configuration of `angular.json` (hidden: browsers do not load
   them).
2. After `npm run build:prod`, with a token of your GlitchTip/Sentry
   organization (passed only to that build step, e.g. a BuildKit secret):

       npx @sentry/cli sourcemaps inject dist/browser
       npx @sentry/cli sourcemaps upload --release "dspace-iplweb@<version>" dist/browser

   with `SENTRY_URL` (your GlitchTip address), `SENTRY_ORG`, `SENTRY_PROJECT`
   and `SENTRY_AUTH_TOKEN` set; then delete the `.map` files from the image.
3. Set `SENTRY_RELEASE` to the release used in the upload.

## Size

The backend and cron images grow by the Sentry Java SDK (about 1.3 MB). The
frontend image grows by about 1.3 MB: the SSR bundle (about 160 kB per file)
and the browser SDK chunk (about 150 kB, 50 kB compressed), which browsers
download only when a DSN is set; the main bundle is unchanged.
