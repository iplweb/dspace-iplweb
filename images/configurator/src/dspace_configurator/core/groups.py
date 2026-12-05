"""Topic groups over all settings (stack, backend, UI), for people rather than files.

Every setting of the catalog and of the stack falls into exactly one group: by
its source file (modules/*.cfg), by key prefix (dspace.cfg, config.yml sections)
or by variable name (stack). What matches no rule lands in "advanced", where it
is listed by source file. Each group also names its commonly changed settings
("featured"), with a plain-language label and help in Polish and English.

Labels are dicts {"pl": ..., "en": ...}; the TUI uses the English ones.
"""

import re
from dataclasses import dataclass, field

from .model import BACKEND, FRONTEND, STACK, Setting

L = dict[str, str]


def _l(pl: str, en: str) -> L:
    return {"pl": pl, "en": en}


@dataclass(frozen=True)
class Choice:
    value: str
    label: L


@dataclass(frozen=True)
class Featured:
    """A commonly changed setting, with a human label (shown first in its group)."""

    scope: str
    key: str
    label: L
    help: L = field(default_factory=dict)
    unit: str = ""  # shown after a number input (ms, s, px, ...)
    choices: tuple[Choice, ...] = ()  # an enumeration: rendered as a select
    widget: str = ""  # special widgets: "languages", "default-language"


@dataclass(frozen=True)
class Group:
    id: str
    name: L
    description: L
    featured: tuple[Featured, ...] = ()


def F(scope: str, key: str, pl: str, en: str, help_pl: str = "", help_en: str = "", **kw) -> Featured:
    return Featured(scope, key, _l(pl, en), _l(help_pl, help_en) if help_pl or help_en else {}, **kw)


def C(value: str, pl: str, en: str) -> Choice:
    return Choice(value, _l(pl, en))


ADVANCED = "advanced"

GROUPS: tuple[Group, ...] = (
    Group(
        "general",
        _l("Ogólne", "General"),
        _l(
            "Nazwa repozytorium i strefa czasowa.",
            "Repository name and time zone.",
        ),
        (
            F(
                BACKEND,
                "dspace.name",
                "Nazwa repozytorium",
                "Repository name",
                "Pełna nazwa pokazywana w e-mailach, nagłówkach i metadanych, np. „Repozytorium Uczelni”.",
                "The full name shown in e-mails, headers and metadata.",
            ),
            F(
                BACKEND,
                "dspace.shortname",
                "Nazwa skrócona",
                "Short name",
                "Krótka nazwa, np. w tytułach wiadomości.",
                "A short name, e.g. in message subjects.",
            ),
            F(
                STACK,
                "TZ",
                "Strefa czasowa",
                "Time zone",
                "Strefa czasowa kontenerów (godziny w logach i zadaniach), np. Europe/Warsaw.",
                "Time zone of the containers (log and task times), e.g. Europe/Warsaw.",
            ),
        ),
    ),
    Group(
        "address",
        _l("Adres i proxy", "Address and proxy"),
        _l(
            "Adres publiczny, porty, HTTPS (Caddy) i praca za innym serwerem proxy.",
            "Public address, ports, HTTPS (Caddy) and running behind another proxy.",
        ),
        (
            F(
                STACK,
                "DSPACE_PUBLIC_URL",
                "Adres publiczny repozytorium",
                "Public address of the repository",
                "Adres, pod którym użytkownicy otwierają repozytorium (https://…). Interfejs jest pod /, "
                "REST API pod /server. Zmiana wymaga ponownego utworzenia wszystkich usług.",
                "The address users open (https://…). The UI is at /, the REST API at /server. "
                "Changing it recreates every service.",
            ),
            F(
                STACK,
                "CADDY_SITE_ADDRESS",
                "Adres strony dla Caddy",
                "Caddy site address",
                "Puste: adres publiczny (Caddy sam pobiera certyfikat HTTPS). „:80”, gdy HTTPS zapewnia "
                "inny serwer proxy przed stosem.",
                'Empty: the public address (Caddy obtains the HTTPS certificate itself). ":80" when '
                "another proxy in front of the stack terminates HTTPS.",
            ),
            F(
                STACK,
                "HTTP_PORT",
                "Port HTTP",
                "HTTP port",
                "Port na hoście (domyślnie 80).",
                "Port on the host (80 by default).",
            ),
            F(
                STACK,
                "HTTPS_PORT",
                "Port HTTPS",
                "HTTPS port",
                "Port na hoście (domyślnie 443).",
                "Port on the host (443 by default).",
            ),
            F(
                STACK,
                "COMPOSE_FILE",
                "Tryb pracy proxy",
                "Proxy mode",
                "Za istniejącym serwerem proxy (np. wspólny serwer z innym systemem) stos nie publikuje portów 80/443.",
                "Behind an existing reverse proxy the stack does not publish ports 80/443.",
                choices=(
                    C("", "Samodzielnie (Caddy na portach 80/443)", "Standalone (Caddy on ports 80/443)"),
                    C(
                        "docker-compose.yml:docker-compose.behind-proxy.yml",
                        "Za istniejącym serwerem proxy",
                        "Behind an existing reverse proxy",
                    ),
                ),
            ),
            F(
                STACK,
                "UPSTREAM_PROXY_NETWORK",
                "Sieć Dockera zewnętrznego proxy",
                "Docker network of the outer proxy",
                "Tylko w trybie „za istniejącym serwerem proxy”.",
                "Only when running behind an existing proxy.",
            ),
            F(
                BACKEND,
                "useProxies",
                "Ufaj nagłówkom X-Forwarded-For",
                "Trust X-Forwarded-For headers",
                "Potrzebne, by DSpace widział prawdziwe adresy IP odwiedzających (statystyki, ograniczenia dostępu).",
                "Needed for DSpace to see the visitors' real IP addresses (statistics, IP-based access).",
            ),
            F(
                FRONTEND,
                "ui.rateLimiter.limit",
                "Limit zapytań z jednego adresu IP",
                "Requests per IP address",
                "Ile zapytań na minutę interfejs przyjmuje od jednego adresu, zanim zacznie je odrzucać.",
                "How many requests per minute the UI accepts from one address before refusing them.",
                unit="/ min",
            ),
        ),
    ),
    Group(
        "mail",
        _l("Poczta", "Mail"),
        _l(
            "Serwer poczty wychodzącej i adresy, na które repozytorium wysyła wiadomości.",
            "Outgoing mail server and the addresses the repository sends to.",
        ),
        (
            F(
                BACKEND,
                "mail.server",
                "Serwer SMTP",
                "SMTP server",
                "Serwer poczty wychodzącej, np. smtp.uczelnia.edu.pl. Bez niego DSpace nie wyśle żadnej "
                "wiadomości (rejestracja, reset hasła, powiadomienia).",
                "The outgoing mail server. Without it DSpace sends no mail (registration, password reset, notifications).",
            ),
            F(
                BACKEND,
                "mail.server.port",
                "Port SMTP",
                "SMTP port",
                "587 – STARTTLS (najczęściej), 465 – SSL/TLS, 25 – bez szyfrowania.",
                "587 – STARTTLS (most common), 465 – SSL/TLS, 25 – unencrypted.",
            ),
            F(
                BACKEND,
                "mail.extraproperties",
                "Szyfrowanie połączenia",
                "Connection encryption",
                "Musi pasować do portu: STARTTLS dla 587, SSL/TLS dla 465.",
                "Must match the port: STARTTLS for 587, SSL/TLS for 465.",
                choices=(
                    C("", "Bez szyfrowania", "No encryption"),
                    C("mail.smtp.starttls.enable=true", "STARTTLS (port 587)", "STARTTLS (port 587)"),
                    C("mail.smtp.ssl.enable=true", "SSL/TLS (port 465)", "SSL/TLS (port 465)"),
                ),
            ),
            F(
                BACKEND,
                "mail.server.username",
                "Użytkownik SMTP",
                "SMTP user",
                "Puste, jeśli serwer nie wymaga logowania.",
                "Empty if the server needs no login.",
            ),
            F(BACKEND, "mail.server.password", "Hasło SMTP", "SMTP password"),
            F(
                BACKEND,
                "mail.from.address",
                "Adres nadawcy",
                "Sender address",
                "Adres w polu „Od” wiadomości z repozytorium, np. repozytorium@uczelnia.edu.pl.",
                "The From: address of the repository's messages.",
            ),
            F(
                BACKEND,
                "mail.admin",
                "E-mail administratora repozytorium",
                "Repository administrator e-mail",
                "Tu trafiają powiadomienia systemowe (błędy, nowe konta, prośby o kopie).",
                "Receives system notifications (errors, new accounts, copy requests).",
            ),
            F(
                BACKEND,
                "feedback.recipient",
                "Odbiorca formularza kontaktowego",
                "Feedback form recipient",
                "Adres, na który trafiają wiadomości z formularza „Wyślij opinię”.",
                "Where messages from the feedback form go.",
            ),
            F(
                BACKEND,
                "mail.server.disabled",
                "Wyłącz wysyłanie poczty",
                "Disable sending mail",
                "Np. na serwerze testowym: wiadomości są tylko zapisywane w logu.",
                "E.g. on a test server: messages are only logged.",
            ),
        ),
    ),
    Group(
        "languages",
        _l("Języki", "Languages"),
        _l(
            "Języki interfejsu, język domyślny i język metadanych.",
            "UI languages, the default language and the metadata language.",
        ),
        (
            F(
                STACK,
                "UI_LANGUAGES",
                "Języki interfejsu",
                "UI languages",
                "Języki w menu interfejsu, w tej kolejności. Nic nie zaznaczone = wszystkie języki DSpace.",
                "Languages in the UI menu, in this order. None ticked = every DSpace language.",
                widget="languages",
            ),
            F(
                STACK,
                "UI_DEFAULT_LANGUAGE",
                "Język domyślny",
                "Default language",
                "Dla odwiedzających, których przeglądarka nie prosi o żaden z języków, i dla brakujących "
                "tłumaczeń. Puste = pierwszy z listy.",
                "For visitors whose browser asks for none of the languages, and for missing translations. "
                "Empty = the first one.",
                widget="default-language",
            ),
            F(
                BACKEND,
                "default.language",
                "Domyślny język metadanych",
                "Default metadata language",
                "Kod języka nadawany nowym wartościom metadanych, np. pl lub en_US.",
                "Language code given to new metadata values, e.g. pl or en_US.",
            ),
        ),
    ),
    Group(
        "appearance",
        _l("Wygląd i treść", "Appearance and content"),
        _l(
            "Logo, ikony, baner, teksty (licencja, polityka prywatności), CSS, tłumaczenia oraz to, co "
            "widać na stronie głównej i stronach pozycji.",
            "Logo, icons, banner, texts (licence, privacy statement), CSS, translations and what the "
            "home and item pages show.",
        ),
        (
            F(
                FRONTEND,
                "homePage.recentSubmissions.pageSize",
                "Ostatnie zgłoszenia na stronie głównej",
                "Recent submissions on the home page",
                "Ile pozycji pokazać (0 = sekcja ukryta).",
                "How many items to show (0 hides the section).",
                unit="poz.",
            ),
            F(
                FRONTEND,
                "homePage.topLevelCommunityList.pageSize",
                "Zbiory na stronie głównej",
                "Communities on the home page",
                "Ile zbiorów najwyższego poziomu pokazać na stronę.",
                "How many top-level communities per page.",
            ),
            F(
                FRONTEND,
                "homePage.showDiscoverFilters",
                "Filtry wyszukiwania na stronie głównej",
                "Search filters on the home page",
            ),
            F(
                FRONTEND,
                "item.showAccessStatuses",
                "Status dostępu przy pozycjach",
                "Access status of items",
                "Etykieta „otwarty dostęp”, „embargo” itp. na listach i stronach pozycji.",
                'An "open access", "embargo" etc. badge in lists and on item pages.',
            ),
            F(
                FRONTEND,
                "markdown.enabled",
                "Markdown w opisach",
                "Markdown in descriptions",
                "Formatowanie Markdown w polach opisu (np. streszczeniu).",
                "Markdown formatting in description fields.",
            ),
            F(FRONTEND, "info.enableCookieConsentPopup", "Okienko zgody na pliki cookie", "Cookie consent pop-up"),
            F(FRONTEND, "info.enablePrivacyStatement", "Strona „Polityka prywatności”", "Privacy statement page"),
            F(
                FRONTEND,
                "info.enableEndUserAgreement",
                "Umowa użytkownika końcowego",
                "End user agreement",
                "Użytkownicy akceptują ją przy pierwszym logowaniu.",
                "Users accept it when they first log in.",
            ),
            F(
                FRONTEND,
                "addToAnyPlugin.socialNetworksEnabled",
                "Przyciski udostępniania",
                "Share buttons",
                "Udostępnianie pozycji w serwisach społecznościowych (AddToAny).",
                "Sharing items on social networks (AddToAny).",
            ),
            F(FRONTEND, "mediaViewer.image", "Przeglądarka obrazów", "Image viewer"),
            F(FRONTEND, "mediaViewer.video", "Odtwarzacz wideo", "Video player"),
            F(
                STACK,
                "SITE_DIR",
                "Katalog z treścią strony",
                "Site content directory",
                "Gdzie leżą logo, teksty i CSS tej instalacji. Domyślnie ./site.",
                "Where this installation's logo, texts and CSS live. ./site by default.",
            ),
        ),
    ),
    Group(
        "accounts",
        _l("Logowanie i konta", "Login and accounts"),
        _l(
            "Pierwszy administrator, metody logowania (hasło, LDAP, Shibboleth, OIDC, ORCID) i rejestracja.",
            "First administrator, login methods (password, LDAP, Shibboleth, OIDC, ORCID) and registration.",
        ),
        (
            F(
                STACK,
                "ADMIN_EMAIL",
                "E-mail pierwszego administratora",
                "First administrator's e-mail",
                "Konto zakładane przez make create-admin; nim logujesz się do DSpace po instalacji.",
                "The account make create-admin creates; you log in to DSpace with it after installing.",
            ),
            F(STACK, "ADMIN_FIRSTNAME", "Imię administratora", "Administrator's first name"),
            F(STACK, "ADMIN_LASTNAME", "Nazwisko administratora", "Administrator's last name"),
            F(STACK, "ADMIN_LANGUAGE", "Język administratora", "Administrator's language"),
            F(
                BACKEND,
                "plugin.sequence.org.dspace.authenticate.AuthenticationMethod",
                "Metody logowania",
                "Login methods",
                "Kolejne metody są próbowane po kolei. Każda wymaga też swoich ustawień poniżej.",
                "Methods are tried in order. Each needs its own settings below.",
                choices=(
                    C(
                        "org.dspace.authenticate.PasswordAuthentication",
                        "Hasło (konta DSpace)",
                        "Password (DSpace accounts)",
                    ),
                    C(
                        "org.dspace.authenticate.PasswordAuthentication,org.dspace.authenticate.OrcidAuthentication",
                        "Hasło + ORCID",
                        "Password + ORCID",
                    ),
                    C(
                        "org.dspace.authenticate.LDAPAuthentication,org.dspace.authenticate.PasswordAuthentication",
                        "LDAP + hasło",
                        "LDAP + password",
                    ),
                    C(
                        "org.dspace.authenticate.ShibAuthentication,org.dspace.authenticate.PasswordAuthentication",
                        "Shibboleth + hasło",
                        "Shibboleth + password",
                    ),
                    C(
                        "org.dspace.authenticate.OidcAuthentication,org.dspace.authenticate.PasswordAuthentication",
                        "OpenID Connect + hasło",
                        "OpenID Connect + password",
                    ),
                ),
            ),
            F(
                BACKEND,
                "user.registration",
                "Samodzielna rejestracja",
                "Self-registration",
                "Czy każdy może założyć konto przez formularz rejestracji.",
                "Whether anyone can create an account.",
            ),
            F(BACKEND, "user.forgot-password", "Resetowanie zapomnianego hasła", "Forgotten password reset"),
            F(
                BACKEND,
                "authentication-password.domain.valid",
                "Dozwolone domeny przy rejestracji",
                "Allowed registration domains",
                "Np. uczelnia.edu.pl – tylko takie adresy mogą się rejestrować.",
                "E.g. example.edu – only such addresses may register.",
            ),
            F(BACKEND, "authentication-ldap.provider_url", "LDAP: adres serwera", "LDAP: server address"),
            F(
                BACKEND,
                "authentication-oidc.auth-server-url",
                "OIDC: adres serwera tożsamości",
                "OIDC: identity server",
            ),
            F(BACKEND, "authentication-oidc.client-id", "OIDC: identyfikator klienta", "OIDC: client ID"),
            F(BACKEND, "authentication-oidc.client-secret", "OIDC: sekret klienta", "OIDC: client secret"),
            F(
                BACKEND,
                "orcid.domain-url",
                "ORCID: środowisko",
                "ORCID: environment",
                choices=(
                    C("https://sandbox.orcid.org", "Testowe (sandbox)", "Test (sandbox)"),
                    C("https://orcid.org", "Produkcyjne", "Production"),
                ),
            ),
            F(BACKEND, "orcid.application-client-id", "ORCID: identyfikator klienta", "ORCID: client ID"),
            F(BACKEND, "orcid.application-client-secret", "ORCID: sekret klienta", "ORCID: client secret"),
            F(
                FRONTEND,
                "auth.ui.timeUntilIdle",
                "Wylogowanie po bezczynności",
                "Log out after inactivity",
                "Po tylu milisekundach bez aktywności użytkownik dostaje ostrzeżenie (900000 = 15 min).",
                "After this many milliseconds without activity the user is warned (900000 = 15 min).",
                unit="ms",
            ),
        ),
    ),
    Group(
        "search",
        _l("Wyszukiwanie i przeglądanie", "Search and browse"),
        _l(
            "Wyszukiwarka (Discovery/Solr), przeglądanie, mapa strony i widoczność w wyszukiwarkach.",
            "Search (Discovery/Solr), browsing, sitemap and visibility to search engines.",
        ),
        (
            F(
                FRONTEND,
                "search.defaultFiltersCount",
                "Liczba widocznych filtrów",
                "Visible search filters",
                "Ile wartości filtra pokazać przed „pokaż więcej”.",
                'How many filter values before "show more".',
            ),
            F(FRONTEND, "search.advancedFilters.enabled", "Wyszukiwanie zaawansowane", "Advanced search"),
            F(FRONTEND, "browseBy.pageSize", "Pozycji na stronę przy przeglądaniu", "Items per browse page"),
            F(FRONTEND, "browseBy.showThumbnails", "Miniatury przy przeglądaniu", "Thumbnails when browsing"),
            F(
                BACKEND,
                "sitemap.cron",
                "Kiedy tworzyć mapę strony",
                "When to build the sitemap",
                "Harmonogram w formacie cron (sekunda minuta godzina dzień miesiąc dzień-tygodnia). "
                "Mapa strony pomaga Google i Google Scholar.",
                "A cron schedule (second minute hour day month weekday). The sitemap helps Google and Google Scholar.",
            ),
        ),
    ),
    Group(
        "oai",
        _l("OAI-PMH", "OAI-PMH"),
        _l(
            "Udostępnianie metadanych agregatorom (OAI-PMH) i pobieranie z innych repozytoriów.",
            "Sharing metadata with aggregators (OAI-PMH) and harvesting from other repositories.",
        ),
        (
            F(BACKEND, "oai.enabled", "Włącz OAI-PMH", "Enable OAI-PMH"),
            F(
                BACKEND,
                "oai.identifier.prefix",
                "Prefiks identyfikatorów OAI",
                "OAI identifier prefix",
                "Zwykle nazwa hosta repozytorium, np. repozytorium.uczelnia.edu.pl.",
                "Usually the repository's host name.",
            ),
            F(BACKEND, "oai.cache.enabled", "Pamięć podręczna OAI", "OAI cache"),
            F(
                BACKEND,
                "oai.harvester.autoStart",
                "Automatyczne pobieranie z innych repozytoriów",
                "Start harvesting automatically",
            ),
        ),
    ),
    Group(
        "statistics",
        _l("Statystyki", "Statistics"),
        _l(
            "Statystyki użycia, kto je widzi, anonimizacja i zewnętrzne narzędzia (Matomo, Google, IRUS).",
            "Usage statistics, who sees them, anonymisation and external tools (Matomo, Google, IRUS).",
        ),
        (
            F(
                BACKEND,
                "usage-statistics.authorization.admin.usage",
                "Statystyki tylko dla administratorów",
                "Statistics for administrators only",
            ),
            F(
                BACKEND,
                "anonymize_statistics.anonymize_on_log",
                "Anonimizuj adresy IP",
                "Anonymise IP addresses",
                "Ostatnia część adresu IP jest zamazywana przy zapisie statystyk (RODO).",
                "The last part of the IP address is masked when statistics are recorded.",
            ),
            F(BACKEND, "matomo.enabled", "Matomo", "Matomo"),
            F(BACKEND, "matomo.tracker.url", "Matomo: adres serwera", "Matomo: server address"),
            F(BACKEND, "matomo.request.siteid", "Matomo: identyfikator strony", "Matomo: site ID"),
            F(
                BACKEND,
                "google.analytics.key",
                "Google Analytics: identyfikator",
                "Google Analytics: ID",
                "Identyfikator G-… Puste = wyłączone.",
                "A G-… ID. Empty = off.",
            ),
            F(BACKEND, "irus.statistics.tracker.enabled", "Raportowanie do IRUS", "IRUS reporting"),
        ),
    ),
    Group(
        "files",
        _l("Pliki i podglądy", "Files and previews"),
        _l(
            "Miniatury, ekstrakcja tekstu do wyszukiwania (filter-media), przechowywanie plików i strona tytułowa PDF.",
            "Thumbnails, text extraction for search (filter-media), file storage and the PDF cover page.",
        ),
        (
            F(BACKEND, "thumbnail.maxwidth", "Szerokość miniatury", "Thumbnail width", unit="px"),
            F(BACKEND, "thumbnail.maxheight", "Wysokość miniatury", "Thumbnail height", unit="px"),
            F(
                BACKEND,
                "filter.plugins",
                "Filtry plików",
                "Media filters",
                "Co zadanie filter-media robi z plikami: wyciąga tekst do wyszukiwania, tworzy miniatury.",
                "What the filter-media task does with files: extract text for search, create thumbnails.",
            ),
            F(
                BACKEND,
                "citation-page.enable_globally",
                "Strona tytułowa w plikach PDF",
                "Cover page in PDFs",
                "Dodaje do pobieranych PDF-ów stronę z opisem bibliograficznym.",
                "Adds a page with the citation to downloaded PDFs.",
            ),
            F(BACKEND, "assetstore.s3.enabled", "Przechowuj pliki w S3", "Store files in S3"),
        ),
    ),
    Group(
        "submission",
        _l("Zgłoszenia i workflow", "Submissions and workflow"),
        _l(
            "Przyjmowanie nowych pozycji, recenzja, wersjonowanie i prośby o kopię zastrzeżonego pliku.",
            "Accepting new items, review, versioning and requests for a copy of a restricted file.",
        ),
        (
            F(BACKEND, "webui.submit.upload.required", "Plik wymagany w zgłoszeniu", "File required in a submission"),
            F(
                BACKEND,
                "request.item.type",
                "Prośba o kopię zastrzeżonego pliku",
                "Request a copy of a restricted file",
                "Kto może poprosić autora o kopię pliku, do którego nie ma dostępu.",
                "Who may ask the author for a copy of a file they cannot access.",
                choices=(
                    C("all", "Wszyscy", "Everyone"),
                    C("logged", "Tylko zalogowani", "Logged-in users only"),
                    C("", "Nikt (wyłączone)", "Nobody (off)"),
                ),
            ),
            F(
                BACKEND,
                "request.item.helpdesk.override",
                "Prośby o kopię trafiają do biura pomocy",
                "Copy requests go to the help desk",
                "Zamiast do autora zgłoszenia.",
                "Instead of the submitter.",
            ),
            F(BACKEND, "versioning.enabled", "Wersjonowanie pozycji", "Item versioning"),
            F(
                BACKEND,
                "versioning.submitterCanCreateNewVersion",
                "Zgłaszający może tworzyć nowe wersje",
                "Submitters can create new versions",
            ),
            F(BACKEND, "workflow.reviewer.file-edit", "Recenzent może zmieniać pliki", "Reviewers can edit files"),
            F(
                FRONTEND,
                "submission.autosave.timer",
                "Autozapis formularza zgłoszenia",
                "Submission form autosave",
                "Co ile minut zapisywać formularz (0 = wyłączone).",
                "Every how many minutes (0 = off).",
                unit="min",
            ),
        ),
    ),
    Group(
        "identifiers",
        _l("Identyfikatory (Handle, DOI)", "Identifiers (Handle, DOI)"),
        _l(
            "Trwałe identyfikatory pozycji: Handle i rejestracja DOI.",
            "Persistent identifiers of items: Handle and DOI registration.",
        ),
        (
            F(
                BACKEND,
                "handle.prefix",
                "Prefiks Handle",
                "Handle prefix",
                "Numer przydzielony przez Handle.net (np. 11089). 123456789 to wartość przykładowa: działa, "
                "ale linki handle nie rozwiązują się na świecie. Nie zmieniaj po dodaniu pierwszych pozycji.",
                "The number assigned by Handle.net. 123456789 is a placeholder: it works, but handle links "
                "do not resolve globally. Do not change it after the first items were added.",
            ),
            F(
                BACKEND,
                "handle.canonical.prefix",
                "Adres bazowy linków Handle",
                "Handle link base",
                "Domyślnie adres repozytorium + /handle/. Po rejestracji w Handle.net: https://hdl.handle.net/.",
                "By default the repository address + /handle/. After registering with Handle.net: https://hdl.handle.net/.",
            ),
            F(
                BACKEND,
                "identifier.doi.prefix",
                "Prefiks DOI",
                "DOI prefix",
                "Np. 10.12345 (od DataCite).",
                "E.g. 10.12345 (from DataCite).",
            ),
            F(BACKEND, "identifier.doi.user", "DataCite: użytkownik", "DataCite: user"),
            F(BACKEND, "identifier.doi.password", "DataCite: hasło", "DataCite: password"),
            F(
                BACKEND,
                "identifier.doi.namespaceseparator",
                "Separator DOI",
                "DOI namespace separator",
                "Część DOI między prefiksem a numerem, np. repo/.",
                "The part between the prefix and the number.",
            ),
        ),
    ),
    Group(
        "tasks",
        _l("Zadania (cron)", "Scheduled tasks (cron)"),
        _l(
            "Panel Cronicle z zadaniami cyklicznymi (indeksowanie, statystyki, miniatury) i ich ustawienia.",
            "The Cronicle panel with scheduled tasks (indexing, statistics, thumbnails) and their settings.",
        ),
        (
            F(
                STACK,
                "CRON_SSO_SESSION_HOURS",
                "Czas sesji panelu",
                "Panel session length",
                "Jak długo trwa logowanie do panelu /cronicle/ (logowanie przez DSpace).",
                "How long a login to the /cronicle/ panel lasts (DSpace login).",
                unit="h",
            ),
            F(STACK, "CRON_PUBLIC_URL", "Adres panelu w e-mailach", "Panel address in e-mails"),
            F(
                STACK,
                "CRON_PORT",
                "Port awaryjny panelu",
                "Emergency panel port",
                "Bezpośredni dostęp z własnym logowaniem Cronicle (admin / hasło poniżej).",
                "Direct access with Cronicle's own login (admin / the password below).",
            ),
            F(
                STACK,
                "CRON_BIND",
                "Adres portu awaryjnego",
                "Emergency port address",
                "127.0.0.1 = tylko z tego serwera (bezpiecznie).",
                "127.0.0.1 = this server only (safe).",
            ),
            F(STACK, "CRON_ADMIN_PASSWORD", "Hasło administratora Cronicle", "Cronicle admin password"),
        ),
    ),
    Group(
        "database",
        _l("Baza danych", "Database"),
        _l(
            "PostgreSQL: hasło, pula połączeń DSpace i parametry serwera.",
            "PostgreSQL: password, DSpace's connection pool and server parameters.",
        ),
        (
            F(
                STACK,
                "POSTGRES_PASSWORD",
                "Hasło bazy danych",
                "Database password",
                "Ustawiane przez make init. Zmiana po pierwszym uruchomieniu nie zmienia hasła w istniejącej "
                "bazie: DSpace przestanie się łączyć.",
                "Set by make init. Changing it after the first start does not change the password inside the "
                "existing database: DSpace will no longer connect.",
            ),
            F(
                BACKEND,
                "db.maxconnections",
                "Maksymalna liczba połączeń",
                "Maximum connections",
                "Pula połączeń backendu do bazy.",
                "The backend's connection pool size.",
            ),
        ),
    ),
    Group(
        "mcp",
        _l("MCP (klienci AI)", "MCP (AI clients)"),
        _l(
            "Serwer MCP, przez który asystenci AI przeszukują repozytorium.",
            "The MCP server AI assistants use to search the repository.",
        ),
        (
            F(STACK, "MCP_DEFAULT_LANGUAGE", "Język odpowiedzi", "Answer language"),
            F(
                STACK,
                "MCP_PUBLIC_URL",
                "Adres publiczny MCP",
                "Public MCP address",
                "Puste = adres repozytorium + /mcp.",
                "Empty = the repository address + /mcp.",
            ),
            F(STACK, "MCP_ACCESS_TOKEN_TTL", "Ważność tokenu dostępu", "Access token lifetime", unit="s"),
            F(STACK, "MCP_REFRESH_TOKEN_TTL", "Ważność tokenu odświeżania", "Refresh token lifetime", unit="s"),
            F(STACK, "MCP_GRANT_MAX_AGE", "Ponowne logowanie po", "Log in again after", unit="s"),
            F(STACK, "MCP_VERSION", "Wersja serwera MCP", "MCP server version"),
        ),
    ),
    Group(
        "resources",
        _l("Zasoby (RAM/CPU)", "Resources (RAM/CPU)"),
        _l(
            "Pamięć i procesory dla usług. Za mało pamięci = powolne lub padające usługi.",
            "Memory and CPUs of the services. Too little memory = slow or crashing services.",
        ),
        (
            F(
                STACK,
                "BACKEND_JAVA_OPTS",
                "Pamięć backendu (opcje Javy)",
                "Backend memory (Java options)",
                "-Xmx2g = do 2 GB pamięci. Więcej przy dużych importach i indeksowaniu.",
                "-Xmx2g = up to 2 GB. More for large imports and indexing.",
            ),
            F(
                STACK,
                "CLI_JAVA_OPTS",
                "Pamięć zadań wsadowych (opcje Javy)",
                "Batch task memory (Java options)",
                "Dla poleceń dspace uruchamianych przez zadania cron.",
                "For dspace commands run by scheduled tasks.",
            ),
            F(
                STACK,
                "UI_INSTANCES",
                "Procesy interfejsu",
                "UI processes",
                "Więcej procesów = więcej równoczesnych odwiedzających, ok. 300–500 MB pamięci każdy.",
                "More processes = more concurrent visitors, about 300–500 MB of memory each.",
            ),
            F(
                STACK,
                "DB_MEM_LIMIT",
                "Limit pamięci bazy danych",
                "Database memory limit",
                "Np. 4g. Puste = bez limitu. Po zmianie uruchom make db-autotune.",
                "E.g. 4g. Empty = no limit. Run make db-autotune after changing it.",
            ),
            F(
                STACK,
                "DB_CPU_LIMIT",
                "Limit procesorów bazy danych",
                "Database CPU limit",
                "Liczba procesorów, np. 2. Puste = bez limitu.",
                "Number of CPUs, e.g. 2. Empty = no limit.",
                unit="CPU",
            ),
        ),
    ),
    Group(
        ADVANCED,
        _l("Zaawansowane", "Advanced"),
        _l(
            "Wszystkie pozostałe ustawienia, pogrupowane według plików konfiguracyjnych DSpace.",
            "Every other setting, listed by DSpace configuration file.",
        ),
    ),
)

GROUPS_BY_ID = {g.id: g for g in GROUPS}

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
    "languages": "languages",
    "fallbackLanguage": "languages",
    "auth": "accounts",
    "search": "search",
    "searchResults": "search",
    "browseBy": "search",
    "vocabularies": "search",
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
            "layout",
            "markdown",
            "mediaViewer",
            "info",
            "themes",
            "notifications",
            "accessibility",
            "liveRegion",
            "addToAnyPlugin",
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
    (re.compile(r"^TZ$"), "general"),
    (re.compile(r"^SITE_DIR$"), "appearance"),
    (re.compile(r"^ADMIN_\w+$"), "accounts"),
    (re.compile(r"^UI_(DEFAULT_)?LANGUAGES?$"), "languages"),
    (re.compile(r"^(\w+_JAVA_OPTS|UI_INSTANCES|\w+_MEM_LIMIT|\w+_CPU_LIMIT)$"), "resources"),
    (re.compile(r"^CRON_\w+$"), "tasks"),
    (re.compile(r"^MCP_\w+$"), "mcp"),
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


_SECRET = re.compile(r"(password|secret|passwd|token|credentials|secretkey|api[-_.]?key)", re.IGNORECASE)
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
        """What search matches: key, variable, file, description, and the human labels."""
        cached = self._text.get((setting.scope, setting.key))
        if cached is not None:
            return cached
        parts = [setting.search_text(), source(setting).lower()]
        f = self.featured_of.get((setting.scope, setting.key))
        if f is not None:
            parts += [v.lower() for v in (*f.label.values(), *f.help.values())]
        group = self.group(setting)
        parts += [v.lower() for v in group.name.values()]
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
    return GROUPS_BY_ID[classify(setting)].name[lang]
