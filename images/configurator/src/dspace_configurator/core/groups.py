"""Topic groups over all settings (stack, backend, UI), for people rather than files.

Every setting of the catalog and of the stack falls into exactly one group: by
its source file (modules/*.cfg), by key prefix (dspace.cfg, config.yml sections)
or by variable name (stack). What matches no rule lands in "advanced", where it
is listed by source file. Each group also names its commonly changed settings
("featured"), shown first with a plain-language label and help.

The names, descriptions, labels and help live in the language files
(dspace_configurator/i18n/<code>.json): "groups.<id>.name",
"groups.<id>.description", "featured.<scope>.<key>.label" / ".help" and
"featured.<scope>.<key>.choice:<value>". The TUI uses the English ones.
"""

import re
from dataclasses import dataclass

from .. import i18n
from .model import BACKEND, FRONTEND, STACK, Setting


@dataclass(frozen=True)
class Featured:
    """A commonly changed setting (shown first in its group, with a human label)."""

    scope: str
    key: str
    unit: str = ""  # shown after a number input (ms, s, px, ...)
    choices: tuple[str, ...] = ()  # an enumeration (values): rendered as a select
    widget: str = ""  # special widgets: "languages", "default-language"

    @property
    def i18n_key(self) -> str:
        return f"featured.{self.scope}.{self.key}"


@dataclass(frozen=True)
class Group:
    id: str
    featured: tuple[Featured, ...] = ()


F = Featured

ADVANCED = "advanced"

GROUPS: tuple[Group, ...] = (
    Group(
        "general",
        (
            F(BACKEND, "dspace.name"),
            F(BACKEND, "dspace.shortname"),
            F(STACK, "TZ"),
            # The web interface (docs/frontend.md); unset = angular (compose default).
            F(STACK, "FRONTEND", choices=("plain", "angular")),
            F(STACK, "PLAIN_THEME", choices=("iplweb", "dspace", "plain")),
        ),
    ),
    Group(
        "address",
        (
            F(STACK, "DSPACE_PUBLIC_URL"),
            F(STACK, "CADDY_SITE_ADDRESS"),
            F(STACK, "HTTP_PORT"),
            F(STACK, "HTTPS_PORT"),
            F(
                STACK,
                "COMPOSE_FILE",
                choices=(
                    "",
                    "docker-compose.yml:docker-compose.behind-proxy.yml",
                ),
            ),
            F(STACK, "UPSTREAM_PROXY_NETWORK"),
            F(BACKEND, "useProxies"),
            F(FRONTEND, "ui.rateLimiter.limit", unit="/ min"),
            F(FRONTEND, "rateLimitRetry.enabled"),
        ),
    ),
    Group(
        "mail",
        (
            F(BACKEND, "mail.server"),
            F(BACKEND, "mail.server.port"),
            F(
                BACKEND,
                "mail.extraproperties",
                choices=(
                    "",
                    "mail.smtp.starttls.enable=true",
                    "mail.smtp.ssl.enable=true",
                ),
            ),
            F(BACKEND, "mail.server.username"),
            F(BACKEND, "mail.server.password"),
            F(BACKEND, "mail.from.address"),
            F(BACKEND, "mail.admin"),
            F(BACKEND, "feedback.recipient"),
            F(BACKEND, "mail.server.disabled"),
        ),
    ),
    Group(
        "languages",
        (
            F(STACK, "UI_LANGUAGES", widget="languages"),
            F(STACK, "UI_DEFAULT_LANGUAGE", widget="default-language"),
            F(BACKEND, "default.language"),
        ),
    ),
    Group(
        "appearance",
        (
            F(FRONTEND, "homePage.recentSubmissions.pageSize", unit="poz."),
            F(FRONTEND, "homePage.news.pageSize"),
            F(FRONTEND, "homePage.topLevelCommunityList.pageSize"),
            F(FRONTEND, "homePage.showDiscoverFilters"),
            F(FRONTEND, "item.showAccessStatuses"),
            F(FRONTEND, "citationExport.enabled"),
            F(
                FRONTEND,
                "citationExport.defaultStyle",
                choices=(
                    "apa",
                    "mla",
                    "chicago",
                    "harvard",
                    "ieee",
                    "vancouver",
                    "iso690",
                    "iso690-numeric",
                    "bibtex",
                    "ris",
                    "csl-json",
                ),
            ),
            F(FRONTEND, "citationExport.styles"),
            F(FRONTEND, "markdown.enabled"),
            F(FRONTEND, "info.enableCookieConsentPopup"),
            F(FRONTEND, "info.enablePrivacyStatement"),
            F(FRONTEND, "info.enableEndUserAgreement"),
            F(FRONTEND, "shareButton.enabled"),
            F(FRONTEND, "mediaViewer.image"),
            F(FRONTEND, "mediaViewer.video"),
            F(STACK, "HIDE_RESULT_ABSTRACTS", choices=("off", "collections", "all")),
            F(STACK, "SITE_DIR"),
        ),
    ),
    Group(
        "accounts",
        (
            F(STACK, "ADMIN_EMAIL"),
            F(STACK, "ADMIN_FIRSTNAME"),
            F(STACK, "ADMIN_LASTNAME"),
            F(STACK, "ADMIN_LANGUAGE"),
            F(
                BACKEND,
                "plugin.sequence.org.dspace.authenticate.AuthenticationMethod",
                choices=(
                    "org.dspace.authenticate.PasswordAuthentication",
                    "org.dspace.authenticate.PasswordAuthentication,org.dspace.authenticate.OrcidAuthentication",
                    "org.dspace.authenticate.LDAPAuthentication,org.dspace.authenticate.PasswordAuthentication",
                    "org.dspace.authenticate.ShibAuthentication,org.dspace.authenticate.PasswordAuthentication",
                    "org.dspace.authenticate.OidcAuthentication,org.dspace.authenticate.PasswordAuthentication",
                    "org.dspace.authenticate.OidcAuthentication,org.dspace.authenticate.PasswordAuthentication,org.dspace.authenticate.OrcidAuthentication",
                ),
            ),
            F(BACKEND, "user.registration"),
            F(BACKEND, "user.forgot-password"),
            F(BACKEND, "authentication-password.domain.valid"),
            F(BACKEND, "authentication-ldap.provider_url"),
            F(BACKEND, "authentication-oidc.auth-server-url"),
            F(BACKEND, "authentication-oidc.client-id"),
            F(BACKEND, "authentication-oidc.client-secret"),
            # Microsoft 365 (Entra ID) and other providers that are not Keycloak: the
            # defaults are built from auth-server-url in Keycloak's layout (/auth/realms/...)
            F(BACKEND, "authentication-oidc.authorize-endpoint"),
            F(BACKEND, "authentication-oidc.token-endpoint"),
            F(BACKEND, "authentication-oidc.user-info-endpoint"),
            # DSpace 10.2 refuses an OIDC login whose user info lacks email_verified=true;
            # Microsoft 365 (Entra ID) does not send that claim
            F(BACKEND, "authentication-oidc.login.disable-email-verified"),
            F(BACKEND, "authentication-oidc.can-self-register"),
            F(BACKEND, "authentication-oidc.login.specialgroup"),
            F(STACK, "LOGIN_LABEL_OIDC"),
            F(STACK, "TWO_FACTOR_KEY"),
            F(
                BACKEND,
                "orcid.domain-url",
                choices=(
                    "https://sandbox.orcid.org",
                    "https://orcid.org",
                ),
            ),
            F(BACKEND, "orcid.application-client-id"),
            F(BACKEND, "orcid.application-client-secret"),
            F(FRONTEND, "auth.ui.timeUntilIdle", unit="ms"),
        ),
    ),
    Group(
        "search",
        (
            F(FRONTEND, "search.pageSize"),
            F(FRONTEND, "search.quickSearch.enabled"),
            F(FRONTEND, "search.quickSearch.resultsPerGroup"),
            F(FRONTEND, "search.defaultFiltersCount"),
            F(FRONTEND, "search.advancedFilters.enabled"),
            F(FRONTEND, "browseBy.pageSize"),
            F(FRONTEND, "follow.enabled"),
            F(FRONTEND, "follow.rssIcon"),
            F(BACKEND, "websvc.opensearch.enable"),
            F(FRONTEND, "browseBy.showThumbnails"),
            F(BACKEND, "sitemap.cron"),
            F(
                STACK,
                "COLLECTION_SORT",
                choices=("dc.date.accessioned,DESC", "dc.date.issued,DESC", "dc.title,ASC"),
            ),
            # Views of search results (dspace-plain, docs/frontend.md#views-of-search-results):
            # ready-made sets, the first view the default; plain reads any list.
            F(
                STACK,
                "SEARCH_VIEWS",
                choices=(
                    "list,cards,grid,covers",
                    "list,cards,covers",
                    "cards,list,covers",
                    "list,grid,covers",
                    "list,covers",
                    "covers,list",
                    "covers",
                    "list,grid",
                    "list",
                ),
            ),
            F(STACK, "COVERS_COLUMNS", choices=("2-5", "2-4", "3-5", "3-6", "4", "5")),
            F(STACK, "COVERS_COLUMNS_DEFAULT", choices=("2", "3", "4", "5", "6")),
        ),
    ),
    Group(
        "oai",
        (
            F(BACKEND, "oai.enabled"),
            F(BACKEND, "oai.identifier.prefix"),
            F(BACKEND, "oai.cache.enabled"),
            F(BACKEND, "oai.harvester.autoStart"),
            F(BACKEND, "oai.bitstream.url.type", choices=("ui", "rest")),
        ),
    ),
    Group(
        "statistics",
        (
            F(BACKEND, "usage-statistics.authorization.admin.usage"),
            F(BACKEND, "anonymize_statistics.anonymize_on_log"),
            F(BACKEND, "matomo.enabled"),
            F(BACKEND, "matomo.tracker.url"),
            F(BACKEND, "matomo.request.siteid"),
            F(BACKEND, "google.analytics.key"),
            F(BACKEND, "irus.statistics.tracker.enabled"),
        ),
    ),
    Group(
        "files",
        (
            F(BACKEND, "thumbnail.maxwidth", unit="px"),
            F(BACKEND, "thumbnail.maxheight", unit="px"),
            F(BACKEND, "filter.plugins"),
            F(BACKEND, "citation-page.enable_globally"),
            F(BACKEND, "assetstore.s3.enabled"),
        ),
    ),
    Group(
        "submission",
        (
            F(BACKEND, "webui.submit.upload.required"),
            F(
                BACKEND,
                "request.item.type",
                choices=(
                    "all",
                    "logged",
                    "",
                ),
            ),
            F(BACKEND, "request.item.helpdesk.override"),
            F(BACKEND, "versioning.enabled"),
            F(BACKEND, "versioning.submitterCanCreateNewVersion"),
            F(BACKEND, "workflow.reviewer.file-edit"),
            F(FRONTEND, "submission.autosave.timer", unit="min"),
        ),
    ),
    Group(
        "identifiers",
        (
            F(BACKEND, "handle.prefix"),
            F(STACK, "HANDLE_SERVER_ENABLED", choices=("0", "1")),
            F(STACK, "HANDLE_INTERNAL_ONLY", choices=("0", "1")),
            F(STACK, "HANDLE_PUBLIC_ADDRESS"),
            F(STACK, "HANDLE_PORT"),
            F(STACK, "HANDLE_HTTP_PORT"),
            F(BACKEND, "handle.canonical.prefix"),
            F(BACKEND, "identifier.doi.prefix"),
            F(BACKEND, "identifier.doi.user"),
            F(BACKEND, "identifier.doi.password"),
            F(BACKEND, "identifier.doi.namespaceseparator"),
        ),
    ),
    Group(
        "tasks",
        (
            F(STACK, "CRON_SSO_SESSION_HOURS", unit="h"),
            F(STACK, "CRON_PUBLIC_URL"),
            F(STACK, "CRON_PORT"),
            F(STACK, "CRON_BIND"),
            F(STACK, "CRON_ADMIN_PASSWORD"),
        ),
    ),
    Group(
        "database",
        (
            F(STACK, "POSTGRES_PASSWORD"),
            F(BACKEND, "db.maxconnections"),
        ),
    ),
    Group(
        "mcp",
        (
            F(STACK, "MCP_DEFAULT_LANGUAGE"),
            F(STACK, "MCP_PUBLIC_URL"),
            F(STACK, "MCP_PUBLIC", choices=("false", "true")),
            F(STACK, "MCP_RATE_PUBLIC"),
            F(STACK, "MCP_RATE_PUBLIC_TOTAL"),
            F(STACK, "MCP_ACCESS_TOKEN_TTL", unit="s"),
            F(STACK, "MCP_REFRESH_TOKEN_TTL", unit="s"),
            F(STACK, "MCP_GRANT_MAX_AGE", unit="s"),
            F(STACK, "MCP_VERSION"),
        ),
    ),
    Group(
        "errors",
        (
            F(STACK, "SENTRY_DSN"),
            F(STACK, "SENTRY_DSN_BACKEND"),
            F(STACK, "SENTRY_DSN_FRONTEND"),
            F(STACK, "SENTRY_ENVIRONMENT"),
            F(STACK, "SENTRY_TRACES_SAMPLE_RATE"),
        ),
    ),
    Group(
        "resources",
        (
            F(STACK, "BACKEND_JAVA_OPTS"),
            F(STACK, "CLI_JAVA_OPTS"),
            F(STACK, "UI_INSTANCES"),
            F(STACK, "DB_MEM_LIMIT"),
            F(STACK, "DB_CPU_LIMIT", unit="CPU"),
        ),
    ),
    Group(ADVANCED),
)

GROUPS_BY_ID = {g.id: g for g in GROUPS}
_FEATURED = {(f.scope, f.key): f for g in GROUPS for f in g.featured}


def featured_for(scope: str, key: str) -> Featured | None:
    """The featured entry of a setting (its label, help and choices), if it has one."""
    return _FEATURED.get((scope, key))

# --- classification ------------------------------------------------------------------

_BACKEND_FILES = (
    ("modules/authentication", "accounts"),
    ("modules/saml-relying-party.cfg", "accounts"),
    ("modules/orcid.cfg", "accounts"),
    ("modules/researcher-profile.cfg", "accounts"),
    ("modules/altcha.cfg", "accounts"),
    ("modules/discovery.cfg", "search"),
    ("modules/solrauthority.cfg", "search"),
    ("modules/suggestion.cfg", "search"),
    ("modules/oai.cfg", "oai"),
    ("modules/solr-statistics.cfg", "statistics"),
    ("modules/usage-statistics.cfg", "statistics"),
    ("modules/google-analytics.cfg", "statistics"),
    ("modules/matomo.cfg", "statistics"),
    ("modules/irus-statistics.cfg", "statistics"),
    ("modules/altmetrics.cfg", "statistics"),
    ("modules/identifiers.cfg", "identifiers"),
    ("modules/doi-curation.cfg", "identifiers"),
    ("modules/workflow.cfg", "submission"),
    ("modules/requestitem.cfg", "submission"),
    ("modules/submission-curation.cfg", "submission"),
    ("modules/versioning.cfg", "submission"),
    ("modules/duplicate-detection.cfg", "submission"),
    ("modules/assetstore.cfg", "files"),
    ("modules/iiif.cfg", "files"),
    ("modules/citation-page.cfg", "files"),
    ("modules/clamav.cfg", "files"),
)

# dspace.cfg (and any other file not matched above): by key prefix, first match wins.
_BACKEND_PREFIXES = (
    (("dspace.name", "dspace.shortname", "dspace.dir", "dspace.ui.url", "dspace.server."), "general"),
    (("mail.", "feedback.", "alert.", "registration.notify", "message.templates."), "mail"),
    (("default.language", "default.locale", "webui.supported.locales"), "languages"),
    (("db.",), "database"),
    (("handle.", "identifier."), "identifiers"),
    (("solr.", "sitemap.", "google-metadata.", "websvc.opensearch", "webui.feed.", "discovery."), "search"),
    (
        (
            "thumbnail.",
            "filter.",
            "textextractor.",
            "webui.preview.",
            "upload.",
            "webui.content_disposition",
            "webui.html.",
            "org.dspace.app.mediafilter",
            "plugin.named.org.dspace.app.mediafilter",
            "plugin.sequence.org.dspace.app.mediafilter",
        ),
        "files",
    ),
    (("http.proxy.", "useProxies", "proxies.", "client.ip"), "address"),
    (
        (
            "eperson.",
            "registration.",
            "google.recaptcha",
            "authentication-",
            "user.registration",
            "user.forgot-password",
            "rest.authn.",
        ),
        "accounts",
    ),
    (("google.analytics", "google-analytics", "usage-statistics.", "solr-statistics."), "statistics"),
    (
        ("embargo.", "access.", "submit.", "cc.", "webui.submit", "submitter", "webui.licence_bundle", "workflow."),
        "submission",
    ),
    (("checker.", "process-cleaner.", "solr-database-resync."), "tasks"),
    (("oai.",), "oai"),
)

_FRONTEND_TOP = {
    "ui": "address",
    "rest": "address",
    "rateLimitRetry": "address",
    "languages": "languages",
    "fallbackLanguage": "languages",
    "auth": "accounts",
    "search": "search",
    "searchResults": "search",
    "browseBy": "search",
    "vocabularies": "search",
    "follow": "search",
    "submission": "submission",
    "form": "submission",
    **{
        top: "appearance"
        for top in (
            "homePage",
            "communityList",
            "community",
            "collection",
            "item",
            "citationExport",
            "layout",
            "markdown",
            "mediaViewer",
            "info",
            "themes",
            "notifications",
            "accessibility",
            "liveRegion",
            "addToAnyPlugin",
            "shareButton",
            "geospatialMapViewer",
            "comcolSelectionSort",
            "bundle",
        )
    },
}

_STACK_RULES = (
    (
        re.compile(
            r"^(DSPACE_PUBLIC_URL|HTTPS?_PORT|CADDY_\w+|DSPACE_NET_SUBNET|UPSTREAM_PROXY_NETWORK|COMPOSE_FILE)$"
        ),
        "address",
    ),
    (re.compile(r"^(TZ|FRONTEND|PLAIN_\w+)$"), "general"),
    (re.compile(r"^(HANDLE_\w+|AUTHOR_AUTHORITY_KEYS|AUTHOR_SUGGEST(_\w+)?|BPP_URL)$"), "identifiers"),
    (re.compile(r"^(SITE_DIR|HIDE_RESULT_ABSTRACTS)$"), "appearance"),
    (re.compile(r"^(SUBJECT_VOCABULARY|SUBJECT_DBN|COLLECTION_SORT|SEARCH_VIEWS|COVERS_COLUMNS(_DEFAULT)?)$"), "search"),
    (re.compile(r"^(ADMIN_\w+|LOGIN_LABEL_OIDC|TWO_FACTOR_KEY)$"), "accounts"),
    (re.compile(r"^(UI_(DEFAULT_)?LANGUAGES?|MAIL_LANGUAGE)$"), "languages"),
    (re.compile(r"^(\w+_JAVA_OPTS|UI_INSTANCES|\w+_MEM_LIMIT|\w+_CPU_LIMIT)$"), "resources"),
    (re.compile(r"^CRON_\w+$"), "tasks"),
    (re.compile(r"^MCP_\w+$"), "mcp"),
    (re.compile(r"^SENTRY_\w+$"), "errors"),
    (re.compile(r"^(POSTGRES_\w+|DB_\w+)$"), "database"),
)


def classify(setting: Setting) -> str:
    """The id of the group a setting belongs to."""
    if setting.scope == BACKEND:
        for prefix, group in _BACKEND_FILES:
            if setting.group.startswith(prefix):
                return group
        for prefixes, group in _BACKEND_PREFIXES:
            if setting.key.startswith(prefixes):
                return group
        return ADVANCED
    if setting.scope == FRONTEND:
        return _FRONTEND_TOP.get(setting.key.split(".", 1)[0], ADVANCED)
    for pattern, group in _STACK_RULES:
        if pattern.match(setting.key):
            return group
    return ADVANCED


def source(setting: Setting) -> str:
    """Where a setting comes from, for sub-headings: a .cfg file (and section), config.yml, .env."""
    if setting.scope == BACKEND:
        if setting.group == "dspace.cfg" and setting.section:
            return f"dspace.cfg · {setting.section}"
        return setting.group or "dspace.cfg"
    if setting.scope == FRONTEND:
        return f"config.yml · {setting.key.split('.', 1)[0]}"
    return f".env · {setting.group}" if setting.group else ".env"


_SECRET = re.compile(r"(password|secret|passwd|token|credentials|secretkey|api[-_.]?key|two_factor_key)", re.IGNORECASE)
_NOT_SECRET = re.compile(r"(TTL|expiration|enabled|encryption|compression|refresh|_AGE)", re.IGNORECASE)


def is_secret(setting: Setting) -> bool:
    """Passwords, keys, client secrets: masked in lists and forms."""
    name = setting.key.rsplit(".", 1)[-1] if setting.scope != STACK else setting.key
    return bool(_SECRET.search(name)) and not _NOT_SECRET.search(name)


# --- the index ------------------------------------------------------------------------


class Index:
    """All settings of a workspace, deduplicated by variable and sorted into groups.

    A stack variable that is also a backend/UI key (dspace__P__name in .env.example)
    is listed once, as the backend/UI setting (it has the description and default).
    """

    def __init__(self, settings: dict[str, list[Setting]]):
        catalog_envs = {s.env for scope in (BACKEND, FRONTEND) for s in settings.get(scope, [])}
        self.entries: list[Setting] = (
            [s for s in settings.get(STACK, []) if s.env not in catalog_envs]
            + settings.get(BACKEND, [])
            + settings.get(FRONTEND, [])
        )
        self.group_of: dict[tuple[str, str], str] = {(s.scope, s.key): classify(s) for s in self.entries}
        self.by_group: dict[str, list[Setting]] = {g.id: [] for g in GROUPS}
        for s in self.entries:
            self.by_group[self.group_of[(s.scope, s.key)]].append(s)
        for group_id, items in self.by_group.items():
            items.sort(key=lambda s: (_SCOPE_ORDER[s.scope], source(s) if group_id == ADVANCED else ""))
        self._by_key = {(s.scope, s.key): s for s in self.entries}
        self._by_env = {s.env: s for s in self.entries}
        self._text: dict[tuple[str, str], str] = {}
        self.featured_of: dict[tuple[str, str], Featured] = {}
        for g in GROUPS:
            for f in g.featured:
                if (f.scope, f.key) in self._by_key:
                    self.featured_of[(f.scope, f.key)] = f

    def get(self, scope: str, key: str) -> Setting | None:
        return self._by_key.get((scope, key))

    def by_env(self, env: str) -> Setting | None:
        return self._by_env.get(env)

    def group(self, setting: Setting) -> Group:
        return GROUPS_BY_ID[self.group_of.get((setting.scope, setting.key), ADVANCED)]

    def featured(self, group_id: str) -> list[tuple[Featured, Setting]]:
        """The featured settings of a group that exist in this release, in their order."""
        result = []
        for f in GROUPS_BY_ID[group_id].featured:
            setting = self.get(f.scope, f.key)
            if setting is not None:
                result.append((f, setting))
        return result

    def sources(self, group_id: str) -> list[tuple[str, int]]:
        """(source, number of settings) of a group, in order."""
        counts: dict[str, int] = {}
        for s in self.by_group[group_id]:
            counts[source(s)] = counts.get(source(s), 0) + 1
        return list(counts.items())

    def search_text(self, setting: Setting) -> str:
        """What search matches: key, variable, file, description, and the human labels (all languages)."""
        cached = self._text.get((setting.scope, setting.key))
        if cached is not None:
            return cached
        parts = [setting.search_text(), source(setting).lower()]
        f = self.featured_of.get((setting.scope, setting.key))
        if f is not None:
            parts += [v.lower() for v in i18n.all_texts(f"{f.i18n_key}.label", f"{f.i18n_key}.help")]
        group = self.group(setting)
        parts += [v.lower() for v in i18n.all_texts(f"groups.{group.id}.name")]
        text = self._text[(setting.scope, setting.key)] = "\n".join(parts)
        return text

    def search(self, text: str, group_id: str | None = None) -> list[Setting]:
        words = text.lower().split()
        items = self.entries if group_id is None else self.by_group[group_id]
        if not words:
            return list(items)
        return [s for s in items if all(w in self.search_text(s) for w in words)]


_SCOPE_ORDER = {STACK: 0, BACKEND: 1, FRONTEND: 2}


def group_label(setting: Setting, lang: str = "en") -> str:
    """The topic group's name of a setting (for the TUI)."""
    return i18n.text(lang, f"groups.{classify(setting)}.name")
