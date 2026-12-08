# Differences from upstream DSpace (backend)

What the `dspace-backend` image changes compared with the DSpace release it is
built from (`DSpace/DSpace` tag `dspace-10.1`). The `dspace-cron` image is built
on top of it, so the DSpace command line and scheduled tasks have the same
changes. Keep this page current: every new patch, text edit, overlay file or
start-up step of the backend belongs here.

How the image is built (`images/backend/Dockerfile`):

1. the source of the upstream tag is fetched as is (no fork);
2. the [patch files](#1-patches-of-upstream-code) are applied with `git apply`;
3. `overlay/` is copied over the source tree ([new files](#3-new-files-overlay));
4. a few configuration files are [edited in place](#2-edits-made-during-the-build);
5. Maven builds the runnable jar, then a few checks run on the result.

Every step checks the text it expects and stops the build if upstream changed
it, so nothing drifts silently when the stack moves to a new DSpace release.

Not changed: the database schema (DSpace migrates it itself), the Solr
configsets (the `dspace-solr` image copies them from the same tag), the
assetstore, and every upstream default not listed below. A database and
assetstore of this stack can be run by a standard DSpace 10.1.

## 1. Patches of upstream code

`images/backend/patches/*.patch`, applied in name order. Each one is a fix or
feature we sent upstream and that the DSpace release in use does not contain
yet. The header of each file says where it comes from. **Remove a patch when
the stack moves to a DSpace release that contains its pull request** (the build
then fails anyway, because `git apply` refuses a patch that is already applied).

| Patch | What | Upstream | Setting (default) |
|---|---|---|---|
| `12987-oai-bitstream-url-type.patch` | OAI-PMH file links can point to the REST API (`/server/api/core/bitstreams/<uuid>/content`) instead of the UI download page | issue [#12987](https://github.com/DSpace/DSpace/issues/12987), [PR 13468](https://github.com/DSpace/DSpace/pull/13468) | `oai.bitstream.url.type` (`ui`, as upstream) |
| `13130-doi-lookup-memory-leak.patch` | DOI lookups no longer keep every looked-up item in memory | issue [#13130](https://github.com/DSpace/DSpace/issues/13130), [PR 13466](https://github.com/DSpace/DSpace/pull/13466) (backport to `dspace-10_x`) | none |
| `13469-authn-login-auth-cookie.patch` | `POST /api/authn/login` can also return the auth token in the `Authorization-cookie` ([below](#login-token-in-the-authorization-cookie)) | issue [#13469](https://github.com/DSpace/DSpace/issues/13469), [PR 13470](https://github.com/DSpace/DSpace/pull/13470) | `rest.authn.login.allow-auth-cookie` (`false`) |

The integration tests of these pull requests stay upstream; the patches carry
only the main code and configuration.

### Login token in the Authorization cookie

**What.** A login through `POST /server/api/authn/login` (password, LDAP)
normally returns the auth token (JWT) only in the `Authorization` response
header. With the patch, a client can add the request parameter
`setCookie=true`; when `rest.authn.login.allow-auth-cookie = true`, the token is
then also sent in the temporary `Authorization-cookie` (HttpOnly, Secure,
SameSite=None, path `/server/api/authn`). That is the same cookie DSpace already
sets after a Shibboleth, ORCID, OIDC or SAML login. The token is still returned
in the header too, so existing clients see no difference.

**Why.** It lets a login page on another host (for example a separate,
faster front end) log the user in with a password and hand the session over
to the Angular UI: the login page sends the credentials with
`setCookie=true`, the browser keeps the cookie, and when the user opens the
Angular UI it calls `POST /server/api/authn/login` with the cookie, as after a
Shibboleth login, gets the token in the header, and the cookie is destroyed.
Without the patch the session could not be passed from one front end to the
other.

**Default: off.** Without the setting, or without the parameter, the
`setCookie` parameter is ignored and the login behaves exactly as in standard
DSpace.

**Switching it on**, in `.env` (dots become `__P__`, dashes `__D__`):

```sh
rest__P__authn__P__login__P__allow__D__auth__D__cookie=true
```

or `rest.authn.login.allow-auth-cookie = true` in
`site/dspace-config/local.cfg`; the configurator lists it in the *Login and
accounts* group. Then `docker compose up -d` (the backend restarts). The origin of
the other login page must also be allowed to send credentials to the REST API:
add it to `rest.cors.allowed-origins` (default: only the UI, `dspace.ui.url`),
e.g. `rest__P__cors__P__allowed__D__origins=https://repozytorium.example.edu.pl,https://login.example.edu.pl`.
The cookie is `Secure`, so the site must be served over HTTPS.

**When to remove it:** once [PR 13470](https://github.com/DSpace/DSpace/pull/13470)
is in the DSpace release the stack is built from. Then delete the patch file,
the `javap` check after the Maven build in the Dockerfile, and the patch's test
in `images/configurator/tests/test_upstream_fix_settings.py`; the setting
keeps its name, so `.env` files need no change. If upstream merges it under a
different name, rename the setting in the configurator test and in the
changelog of the release.

## 2. Edits made during the build

Small text edits of upstream configuration and build files, each one checking
that the line it replaces exists exactly once.

| File | Change | Why |
|---|---|---|
| `config/spring/api/core-services.xml` | `org.dspace.core.LicenseServiceImpl` replaced by `pl.iplweb.dspace.license.SiteLicenseServiceImpl` | default deposit licence editable in the UI ([Site content](site.md#deposit-licence)) |
| `config/dspace.cfg` | `registry.metadata.load = iplweb-cms-types.xml` and `= iplweb-types.xml` added after `journal-types.xml` | loads the `dspace.cms.*` fields and `dc.identifier.bpp` below together with the upstream registries |
| `config/submission-forms.xml` | `common_identifiers` (the *Identifiers* drop-down) gets the types `DOI` (`dc.identifier.doi`) and `BPP` (`dc.identifier.bpp`) after `ISBN`; form `traditionalpageone` gets a *Journal* field (`dc.relation.ispartof`, onebox, not repeatable) right before *Series/Report No.* (`patch-submission-forms.sh`; checks with `xmllint` that the edits add no error against `submission-forms.dtd`, which upstream's file already breaks in three places) | DOI, journal and BPP record of published works in the stock form ([Site content](site.md#submission-forms-doi-journal-bpp)); a `site/dspace-config/submission-forms.xml` replaces the edited file |
| `modules/additions/pom.xml` | dependency `io.sentry:sentry-log4j2` and log4j's annotation processor (`patch-error-reporting.sh`) | [error reporting](error-reporting.md) |
| `config/log4j2-container.xml`, `config/log4j2-cli.xml` | appender `IplwebSentry`, referenced from the `org.dspace` and root loggers (`patch-error-reporting.sh`) | [error reporting](error-reporting.md); does nothing without a DSN |

## 3. New files (overlay)

`images/backend/overlay/` is copied over the source tree. It only adds files;
it replaces no upstream file.

| File | What |
|---|---|
| `config/registries/iplweb-types.xml` | item field `dc.identifier.bpp`: the URL of the work's record in the BPP bibliography system ([Site content](site.md#submission-forms-doi-journal-bpp)) |
| `config/registries/iplweb-cms-types.xml` | metadata fields `dspace.cms.privacy-statement`, `deposit-license`, `footer-bottom`, `seeded`, `theme`, `theme-history`, `news`: settings and texts of the stack stored as metadata of the Site object |
| `modules/additions/.../pl/iplweb/dspace/license/SiteLicenseServiceImpl.java` | the default deposit licence from the Site metadata (per language), falling back to the upstream `default.license` files |
| `modules/additions/.../pl/iplweb/dspace/cms/SeedSiteTexts.java` | copies the initial texts from `site/` into the Site metadata once, so the UI editor shows the text in use |
| `modules/additions/.../pl/iplweb/dspace/sentry/*.java` | error reporting: log4j2 appender, request filter, scrubbing of personal data, set-up, test event |
| `modules/additions/.../org/dspace/app/configuration/IplwebSentryConfiguration.java` | registers the request filter in the REST API (a package the REST webapp scans for module configuration) |

## 4. At container start

`images/backend/entrypoint.sh` instead of the upstream image's command:

- `site/dspace-config/*` and `site/license/*` are copied into `/dspace/config`
  (originals saved and restored, see [Site content](site.md#dspace-configuration-files));
- `webui.supported.locales` and `default.locale` are derived from
  `UI_LANGUAGES` / `UI_DEFAULT_LANGUAGE` unless set explicitly (otherwise DSpace
  knows only English and sends English licences and e-mails);
- `dspace database migrate` runs at every start;
- `iplweb-cms-types.xml` and `iplweb-types.xml` are loaded at every start
  (DSpace loads registries only after a migration);
- the texts are seeded (`SeedSiteTexts`), a failure only warns;
- the REST API runs as the runnable jar (`server-boot.jar`) with `JAVA_OPTS`.

## 5. Settings set by the stack

`docker-compose.yml` sets the values that wire the containers together, as
environment variables: `dspace.dir`, `dspace.server.url` and `dspace.ui.url` (from
`DSPACE_PUBLIC_URL`), `dspace.server.ssr.url` (the backend inside the stack's
network), `db.url`, `db.username`,
`db.password`, `solr.server`, `proxies.trusted.ipranges` (the stack's network,
so the proxy's `X-Forwarded-For` is trusted) and the logging configuration
`log4j2-container.xml`. No upstream default in the configuration files is
changed: the settings added by the patches default to the upstream behaviour.

## User interface

The UI image has its own patch directory, `images/frontend/patches/`
(currently `6365-retry-on-429.patch`, [dspace-angular#6365](https://github.com/DSpace/dspace-angular/issues/6365)),
and its additions in `images/frontend/overlay/`; they are described with each
feature in this documentation and in the README. Polish translation fixes and
additions are merged into upstream `pl.json5` at build time
(`images/frontend/i18n/pl.overrides.json5`), among them the Polish label of
the *Journal* field above (`"Journal": "Czasopismo"`: the UI translates form
labels with the label text as the key).
