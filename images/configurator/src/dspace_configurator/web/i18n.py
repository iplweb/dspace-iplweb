"""UI strings of the web configurator: Polish (default) and English.

Settings descriptions stay as DSpace wrote them (English comments of the cfg
files); the names and help of the commonly changed settings and of the groups
live in core.groups. Messages produced by the core (validation, site/ checks)
are English; core_message() translates the known ones.
"""

import logging
import re

from ..core.site import Slot

log = logging.getLogger("dspace_configurator.web")

LANGUAGES = ("pl", "en")
DEFAULT = "pl"

MESSAGES: dict[str, dict[str, str]] = {
    "pl": {
        # chrome
        "app.name": "Konfigurator DSpace",
        "app.title": "Konfigurator",
        "app.skip": "Przejdź do treści",
        "app.language": "Język",
        "nav.label": "Sekcje",
        "nav.start": "Najważniejsze",
        "nav.groups": "Ustawienia",
        "nav.summary": "Podsumowanie i zakończenie",
        "nav.todo_title": "Wymagane ustawienia, których brakuje",
        "nav.all_done": "Wszystkie wymagane ustawienia są gotowe",
        "nav.changed_title": "Ustawienia różne od domyślnych",
        "pending.saved": "Zmiany są zapisane w plikach.",
        "pending.recreate": "Po zakończeniu trzeba ponownie utworzyć: {services}.",
        "pending.restart": "Po zakończeniu trzeba zrestartować: {services}.",
        "pending.link": "Podsumowanie →",
        "js.unsaved": "Masz niezapisane zmiany. Opuścić stronę?",
        # search
        "search.title": "Szukaj ustawienia",
        "search.label": "Szukaj ustawienia",
        "search.placeholder": "Szukaj ustawienia…",
        "search.placeholder_long": "Nazwa, klucz (np. mail.server), zmienna lub słowo z opisu",
        "search.button": "Szukaj",
        "search.empty_query": "Wpisz, czego szukasz: po polsku („poczta”, „logo”), klucz DSpace (handle.prefix) albo słowo z opisu.",
        "search.no_results": "Nic nie pasuje do „{q}”. Spróbuj krótszego słowa albo klucza DSpace.",
        "search.summary": "Znaleziono {n} ustawień w {groups} grupach.",
        "search.groups": "Grupy z wynikami",
        "search.in_group": "{n} w tej grupie",
        "search.more_in_group": "Wszystkie wyniki w tej grupie ({n}) →",
        # start
        "start.title": "Najważniejsze ustawienia",
        "start.intro": "To ustawienia, które musi mieć każda instalacja. Możesz je wypełnić przed pierwszym "
        "uruchomieniem (make up): DSpace nie musi jeszcze działać. Wszystko inne jest w grupach po lewej.",
        "start.progress": "Gotowe: {done} z {total}",
        "start.section.repo": "Repozytorium",
        "start.section.repo.help": "Jak repozytorium się nazywa i pod jakim adresem będzie dostępne.",
        "start.section.admin": "Administrator",
        "start.section.admin.help": "Konto pierwszego administratora i adres na powiadomienia systemowe.",
        "start.section.mail": "Poczta wychodząca",
        "start.section.mail.help": "Bez serwera poczty nie działa rejestracja, reset hasła ani powiadomienia. "
        "Dane dostaniesz od administratora poczty w instytucji.",
        "start.section.languages": "Języki",
        "start.section.languages.help": "Języki w menu interfejsu i język domyślny.",
        "start.section.identifiers": "Identyfikator Handle",
        "start.section.identifiers.help": "Trwałe linki do pozycji (hdl.handle.net/…). Prefiks ustal przed "
        "dodaniem pierwszych pozycji.",
        "start.section.secrets": "Hasła i klucze",
        "start.section.secrets.help": "Hasła bazy danych, panelu zadań i serwera MCP tworzy make init. Jeśli na "
        "liście wyżej brakuje haseł, uruchom make init ponownie: uzupełni tylko puste.",
        "start.section.branding": "Logo i ikona",
        "start.section.branding.help": "Logo w nagłówku i ikona karty przeglądarki. Bez nich widać logo DSpace.",
        "start.section.texts": "Teksty",
        "start.section.texts.help": "Polityka prywatności i umowa użytkownika w każdym języku interfejsu. "
        "Administrator może je później zmieniać w interfejsie DSpace.",
        "start.more_branding": "Baner, inne formaty ikon i własny CSS →",
        "start.more_texts": "Licencja zgłoszeń, tłumaczenia i pozostałe teksty →",
        "check.ok": "gotowe",
        "check.todo": "wymagane",
        "check.suggest": "zalecane",
        "check.name": "Nazwa repozytorium",
        "check.name.hint": "Wpisz pełną nazwę zamiast domyślnej.",
        "check.url": "Adres publiczny",
        "check.url.hint": "Wpisz prawdziwy adres https://… (teraz: {detail}).",
        "check.secrets": "Hasła i klucze",
        "check.secrets.hint": "Brakuje: {detail}. Uruchom make init.",
        "check.admin": "E-mail pierwszego administratora",
        "check.admin.hint": "Potrzebny do make create-admin.",
        "check.mail-admin": "E-mail na powiadomienia",
        "check.mail-admin.hint": "Teraz jest przykładowy adres DSpace.",
        "check.mail": "Serwer poczty",
        "check.mail.hint": "Wpisz serwer SMTP albo wyłącz wysyłanie poczty (grupa Poczta).",
        "check.mail-from": "Adres nadawcy",
        "check.mail-from.hint": "Teraz jest przykładowy adres DSpace.",
        "check.languages": "Języki interfejsu",
        "check.languages.hint": "Nie wybrano: w menu będą wszystkie języki DSpace (ponad 30).",
        "check.handle": "Prefiks Handle",
        "check.handle.hint": "Jest przykładowy 123456789: linki handle nie zadziałają na świecie.",
        "check.logo": "Logo",
        "check.logo.hint": "Widać logo DSpace.",
        "check.favicon": "Ikona strony",
        "check.favicon.hint": "Widać ikonę DSpace.",
        "check.texts": "Polityka prywatności",
        "check.texts.hint": "Brak tekstu dla: {detail}.",
        # fields
        "field.on": "Włączone",
        "field.off": "Wyłączone",
        "field.yes": "Tak",
        "field.no": "Nie",
        "field.show": "Pokaż",
        "field.hide": "Ukryj",
        "field.not_set": "(nie ustawiono)",
        "field.other_value": "Inna wartość: {value}",
        "field.dspace_default": "(domyślnie wg DSpace)",
        "field.first_language": "(pierwszy z listy)",
        "field.example": "np. {value}",
        "field.fixed": "Ustalone w docker-compose.yml: tu nie można tego zmienić.",
        "field.uses_default": "Nie ustawiono w .env: obowiązuje wartość domyślna.",
        "field.default_is": "domyślnie:",
        "field.not_active_example": "przykład z dokumentacji (nieaktywny):",
        "field.set_in_env": "Ustawione w .env.",
        "field.default_was": "domyślnie byłoby:",
        "field.reset": "Przywróć domyślne",
        "field.details": "Szczegóły i pełny opis",
        "status.changed": "zmienione",
        "status.same": "= domyślne",
        "status.fixed": "ustalone",
        "status.unsaved": "niezapisane",
        "form.save": "Zapisz zmiany",
        "form.cancel": "Anuluj",
        "form.unsaved": "Masz niezapisane zmiany",
        # lists
        "list.setting": "Ustawienie",
        "list.value": "Wartość",
        "list.status": "Stan",
        "list.secret_set": "•••••• (ustawione, ukryte)",
        "list.empty": "(puste)",
        "list.default": "domyślne",
        "list.not_set": "nie ustawiono",
        "filter.all": "Wszystkie",
        "filter.set": "Ustawione w .env",
        "filter.changed": "Różne od domyślnych",
        "pager.label": "Strony",
        "pager.prev": "Poprzednia",
        "pager.next": "Następna",
        "pager.page_of": "strona {page} z {pages}",
        # groups
        "group.featured": "Najczęściej zmieniane",
        "group.all_title": "Wszystkie ustawienia w tej grupie ({n})",
        "group.all_help": "Pozostałe ustawienia tej grupy, z opisami z plików konfiguracyjnych DSpace (po angielsku).",
        "group.show_all": "Pokaż wszystkie ({n})",
        "group.hide_all": "Zwiń listę",
        "group.advanced_title": "Pliki konfiguracyjne ({n} ustawień)",
        "group.advanced_help": "Ustawienia, które nie pasują do żadnej grupy, według pliku i sekcji. Wybierz plik, "
        "żeby zobaczyć jego ustawienia, albo użyj wyszukiwarki u góry.",
        "group.search_label": "Szukaj w tej grupie",
        "group.search_placeholder": "Szukaj w tej grupie…",
        "group.filter_label": "Pokaż",
        "group.filter_button": "Pokaż",
        "group.count": "{n} ustawień",
        "group.nothing": "Brak pasujących ustawień.",
        # one setting
        "setting.back": "wróć do listy",
        "setting.current": "Obecnie",
        "setting.default": "Wartość domyślna",
        "setting.example": "Przykład z dokumentacji",
        "setting.example_help": "W pliku DSpace ta linia jest zakomentowana: bez ustawienia w .env DSpace "
        "używa wartości wbudowanej w program.",
        "setting.none": "(brak)",
        "setting.env": "Zmienna w .env",
        "setting.source": "Skąd pochodzi",
        "setting.type": "Rodzaj",
        "setting.applies": "Kiedy zadziała",
        "setting.applies_value": "po ponownym utworzeniu usług: {services}",
        "setting.required": "Wymagane przez docker-compose.yml: nie można go usunąć z .env.",
        "setting.new_value": "Nowa wartość",
        "setting.unset": "Usuń z .env (użyj domyślnej)",
        "setting.unset_help": "Linia zostaje zakomentowana, nie skasowana.",
        "setting.description": "Opis z pliku konfiguracyjnego (po angielsku)",
        "type.string": "tekst",
        "type.boolean": "tak/nie",
        "type.integer": "liczba całkowita",
        "type.number": "liczba",
        "type.url": "adres URL",
        "type.email": "adres e-mail",
        "type.array": "lista (nie da się ustawić w .env)",
        "hint.string": "Dowolny tekst. Wiele wartości oddziel przecinkami.",
        "hint.boolean": "true albo false.",
        "hint.integer": "Liczba całkowita.",
        "hint.number": "Liczba.",
        "hint.url": "Adres zaczynający się od http:// lub https://.",
        "hint.email": "Adres e-mail.",
        "hint.array": "",
        "hint.empty": "Pusta wartość oznacza „puste”, nie „domyślne”: do domyślnej wraca przycisk poniżej.",
        # site/
        "site.title": "Pliki strony",
        "site.intro": "Pliki tej instalacji: logo, ikony, teksty, licencja, CSS, tłumaczenia. Kontenery czytają "
        "je przy starcie, więc zmiana wymaga tylko restartu (zrobi to zakończenie sesji). Usunięcie pliku "
        "przywraca wersję DSpace. Zastępowane i usuwane pliki są najpierw kopiowane do .configure-backup/.",
        "site.missing_dir": "Katalogu {path} jeszcze nie ma: zostanie utworzony przy zapisie pierwszego pliku "
        "(make init kopiuje tam site.example/).",
        "site.group.branding": "Logo, ikony i baner",
        "site.group.texts": "Teksty i licencja",
        "site.group.look": "Wygląd i tłumaczenia",
        "site.cms_note": "Licencję zgłoszeń, politykę prywatności i umowę użytkownika administrator DSpace może "
        "później zmieniać w interfejsie (Edytuj metadane CMS), bez plików i restartów; zapisane tam teksty "
        "mają pierwszeństwo. Pliki tutaj to treść początkowa.",
        "site.upload": "Wyślij",
        "site.replace": "Zastąp",
        "site.remove": "Usuń",
        "site.edit": "Edytuj",
        "site.write": "Napisz",
        "site.confirm_remove": "Usunąć {path}? Kopia zostaje w .configure-backup/.",
        "site.preview": "Podgląd: {title}",
        "site.image_missing": "Nie ustawiono: używany jest obraz DSpace.",
        "site.max_size": "Najwyżej {size}.",
        "site.exclusive": "Nowy plik zastępuje obecny, niezależnie od formatu.",
        "site.no_file.html": "brak pliku: użyty zostanie język domyślny, a bez niego tekst DSpace",
        "site.no_file.json": "brak pliku: wbudowane tłumaczenia",
        "site.no_file.licence": "brak pliku: użyta zostanie licencja domyślna",
        "site.not_set.licence": "Nie ustawiono: używana jest licencja DSpace.",
        "site.not_set.ui-config": "Nie ustawiono.",
        "site.no_css": "Brak plików CSS: motyw bez zmian.",
        "site.another_language": "Inny język",
        "site.new_file": "Nowy plik",
        "site.back": "← Wróć do plików strony",
        "site.new": "nowy plik",
        "site.applies": "zadziała po restarcie: {services}",
        "site.load_template": "Wczytaj szablon",
        "site.confirm_template": "Zastąpić tekst w edytorze szablonem?",
        "site.template_help": "z {name}.example; uzupełnij pola w [nawiasach].",
        "site.bad_ext": "{slot}: oczekiwany plik z rozszerzeniem {exts}",
        "site.choose_file": "{slot}: najpierw wybierz plik.",
        "site.not_saved": "{upload} nie został zapisany jako {path}: {errors}",
        "site.not_utf8": "{path} nie jest tekstem UTF-8; wyślij nowy plik.",
        # PostgreSQL
        "pg.title": "Parametry PostgreSQL",
        "pg.intro": "Parametry ustawiane ręcznie, po jednym w linii: POSTGRESQL_CONF_<parametr>=<wartość>, np. "
        "POSTGRESQL_CONF_log_min_duration_statement=1000. Czyta je tylko usługa db; wygrywają z wartościami "
        "z make db-autotune. Zadziałają po ponownym utworzeniu db. Limity pamięci i CPU bazy są w grupie "
        "Zasoby. Więcej: docs/database.md.",
        "pg.label": "Parametry",
        "pg.unavailable": "W projekcie nie ma katalogu postgres/: ta sekcja jest niedostępna.",
        "pg.autotune": "Z make db-autotune (postgres/postgresql.env, tylko do odczytu)",
        "pg.no_autotune": "Jeszcze nie dostrojono: PostgreSQL działa z ustawieniami domyślnymi. Uruchom make "
        "db-autotune przy zatrzymanym kontenerze db.",
        # flashes
        "flash.saved": "Zapisano: {names}. Zadziała po ponownym utworzeniu: {services}.",
        "flash.unchanged": "Nic się nie zmieniło.",
        "flash.fix_errors": "Nie wszystko zapisano: popraw pola oznaczone na czerwono ({n}).",
        "flash.site_saved": "Zapisano {path}{extra}. Zadziała po restarcie: {services}.",
        "flash.site_removed": "Usunięto {path}. Zadziała po restarcie: {services}.",
        "flash.pg_saved": "Zapisano {file}. Zadziała po ponownym utworzeniu: db.",
        "services.none": "żadnej usługi",
        # summary
        "summary.title": "Podsumowanie i zakończenie",
        "summary.intro": "Wszystkie zmiany są już zapisane w plikach. Działające kontenery nie zostały ruszone: "
        "zmiany zaczną działać dopiero po ich ponownym uruchomieniu.",
        "summary.nothing": "W tej sesji nic jeszcze nie zmieniono.",
        "summary.env": "Ustawienia (.env)",
        "summary.before": "Było",
        "summary.after": "Jest",
        "summary.default": "domyślne",
        "summary.secret_changed": "zmienione (ukryte)",
        "summary.backup": "Plik sprzed tej sesji: {file}.",
        "summary.site": "Pliki strony",
        "summary.action.written": "zapisany",
        "summary.action.removed": "usunięty",
        "summary.site_backup": "Poprzednie wersje: {dir}.",
        "summary.pg": "Zapisano postgres/postgresql.local.env.",
        "summary.what_next": "Co się stanie po zakończeniu",
        "summary.next_intro": "Żeby zmiany zaczęły działać, te usługi muszą zostać uruchomione ponownie:",
        "summary.recreated": "utworzona ponownie (nowe ustawienia)",
        "summary.restarted": "zrestartowana (nowe pliki strony)",
        "summary.because": "Dlaczego: {items}",
        "summary.how": "Po kliknięciu „Zakończ” ta strona się zamknie, a make w terminalu zapyta, czy zrobić to "
        "teraz. Jeśli stos jeszcze nie działa, nic się nie stanie: make up uruchomi go z nowymi ustawieniami.",
        "summary.how_tech": "Technicznie: docker compose up -d --no-deps … dla ustawień, docker compose restart … "
        "dla plików strony.",
        "summary.nothing_to_apply": "Nie ma nic do zastosowania.",
        "summary.finish": "Zakończ",
        "summary.finish_help": "Kończy pracę konfiguratora. Ctrl-C w terminalu działa tak samo.",
        "finished.title": "Zakończono",
        "finished.go_terminal": "Wróć do terminala: make zapyta, czy teraz",
        "finished.recreate": "utworzyć ponownie: {services}",
        "finished.restart": "zrestartować: {services}",
        "finished.nothing": "Nie ma nic do zastosowania. Konfigurator został zatrzymany.",
        "finished.close": "Możesz zamknąć tę kartę.",
        "error.title": "Coś poszło nie tak",
        "error.back": "Wróć do najważniejszych ustawień",
        "error.csrf": "Brak lub zły token formularza: odśwież stronę i spróbuj ponownie.",
        # access guard
        "guard.forbidden": "Brak dostępu",
        "guard.host": "Brak dostępu: otwórz konfigurator pod adresem 127.0.0.1 lub localhost.",
        "guard.bad_token": "Token w adresie jest błędny. Użyj adresu wypisanego przez make.",
        "guard.no_cookie": "Otwórz konfigurator adresem wypisanym przez make (kończy się na ?token=…).",
        "guard.cross_site": "Brak dostępu: żądanie z innej strony.",
        "guard.length_required": "Wymagana długość żądania.",
        "guard.too_large": "Za duże (najwyżej {mib} MiB).",
    },
    "en": {
        "app.name": "DSpace configurator",
        "app.title": "Configurator",
        "app.skip": "Skip to content",
        "app.language": "Language",
        "nav.label": "Sections",
        "nav.start": "Essentials",
        "nav.groups": "Settings",
        "nav.summary": "Summary & finish",
        "nav.todo_title": "Required settings that are missing",
        "nav.all_done": "All required settings are done",
        "nav.changed_title": "Settings that differ from the default",
        "pending.saved": "Changes are saved to the files.",
        "pending.recreate": "When you finish, these must be recreated: {services}.",
        "pending.restart": "When you finish, these must be restarted: {services}.",
        "pending.link": "Summary →",
        "js.unsaved": "You have unsaved changes. Leave the page?",
        "search.title": "Find a setting",
        "search.label": "Find a setting",
        "search.placeholder": "Find a setting…",
        "search.placeholder_long": "Name, key (e.g. mail.server), variable or a word from the description",
        "search.button": "Search",
        "search.empty_query": 'Type what you are looking for: a name ("mail", "logo"), a DSpace key '
        "(handle.prefix) or a word from the description.",
        "search.no_results": 'Nothing matches "{q}". Try a shorter word or a DSpace key.',
        "search.summary": "{n} settings found in {groups} groups.",
        "search.groups": "Groups with results",
        "search.in_group": "{n} in this group",
        "search.more_in_group": "All results in this group ({n}) →",
        "start.title": "Essential settings",
        "start.intro": "What every installation must set. You can fill it in before the first start (make up): "
        "DSpace does not have to run yet. Everything else is in the groups on the left.",
        "start.progress": "Done: {done} of {total}",
        "start.section.repo": "Repository",
        "start.section.repo.help": "What the repository is called and where it will be reachable.",
        "start.section.admin": "Administrator",
        "start.section.admin.help": "The first administrator account and the address for system notifications.",
        "start.section.mail": "Outgoing mail",
        "start.section.mail.help": "Without a mail server there is no registration, password reset or "
        "notification. Ask your institution's mail administrator for these.",
        "start.section.languages": "Languages",
        "start.section.languages.help": "Languages in the UI menu and the default language.",
        "start.section.identifiers": "Handle identifier",
        "start.section.identifiers.help": "Persistent links to items (hdl.handle.net/…). Settle the prefix "
        "before adding the first items.",
        "start.section.secrets": "Passwords and keys",
        "start.section.secrets.help": "make init creates the passwords of the database, the task panel and the "
        "MCP server. If the list above says some are missing, run make init again: it fills in empty ones only.",
        "start.section.branding": "Logo and icon",
        "start.section.branding.help": "The logo in the header and the browser tab icon. Without them the DSpace "
        "logo shows.",
        "start.section.texts": "Texts",
        "start.section.texts.help": "Privacy statement and end user agreement in every UI language. An "
        "administrator can change them later in the DSpace UI.",
        "start.more_branding": "Banner, other icon formats and custom CSS →",
        "start.more_texts": "Deposit licence, translations and other texts →",
        "check.ok": "done",
        "check.todo": "required",
        "check.suggest": "recommended",
        "check.name": "Repository name",
        "check.name.hint": "Enter the full name instead of the default.",
        "check.url": "Public address",
        "check.url.hint": "Enter the real https://… address (now: {detail}).",
        "check.secrets": "Passwords and keys",
        "check.secrets.hint": "Missing: {detail}. Run make init.",
        "check.admin": "First administrator's e-mail",
        "check.admin.hint": "Needed by make create-admin.",
        "check.mail-admin": "Notification e-mail",
        "check.mail-admin.hint": "It is DSpace's example address now.",
        "check.mail": "Mail server",
        "check.mail.hint": "Enter an SMTP server or disable sending mail (Mail group).",
        "check.mail-from": "Sender address",
        "check.mail-from.hint": "It is DSpace's example address now.",
        "check.languages": "UI languages",
        "check.languages.hint": "None chosen: the menu lists every DSpace language (over 30).",
        "check.handle": "Handle prefix",
        "check.handle.hint": "It is the 123456789 placeholder: handle links will not resolve globally.",
        "check.logo": "Logo",
        "check.logo.hint": "The DSpace logo shows.",
        "check.favicon": "Site icon",
        "check.favicon.hint": "The DSpace icon shows.",
        "check.texts": "Privacy statement",
        "check.texts.hint": "No text for: {detail}.",
        "field.on": "On",
        "field.off": "Off",
        "field.yes": "Yes",
        "field.no": "No",
        "field.show": "Show",
        "field.hide": "Hide",
        "field.not_set": "(not set)",
        "field.other_value": "Other value: {value}",
        "field.dspace_default": "(DSpace default)",
        "field.first_language": "(the first one)",
        "field.example": "e.g. {value}",
        "field.fixed": "Fixed by docker-compose.yml: it cannot be changed here.",
        "field.uses_default": "Not set in .env: the default applies.",
        "field.default_is": "default:",
        "field.not_active_example": "example from the documentation (not active):",
        "field.set_in_env": "Set in .env.",
        "field.default_was": "the default would be:",
        "field.reset": "Restore the default",
        "field.details": "Details and full description",
        "status.changed": "changed",
        "status.same": "= default",
        "status.fixed": "fixed",
        "status.unsaved": "unsaved",
        "form.save": "Save changes",
        "form.cancel": "Cancel",
        "form.unsaved": "You have unsaved changes",
        "list.setting": "Setting",
        "list.value": "Value",
        "list.status": "Status",
        "list.secret_set": "•••••• (set, hidden)",
        "list.empty": "(empty)",
        "list.default": "default",
        "list.not_set": "not set",
        "filter.all": "All",
        "filter.set": "Set in .env",
        "filter.changed": "Differs from the default",
        "pager.label": "Pages",
        "pager.prev": "Previous",
        "pager.next": "Next",
        "pager.page_of": "page {page} of {pages}",
        "group.featured": "Commonly changed",
        "group.all_title": "All settings in this group ({n})",
        "group.all_help": "The other settings of this group, with the descriptions from DSpace's configuration files.",
        "group.show_all": "Show all ({n})",
        "group.hide_all": "Collapse the list",
        "group.advanced_title": "Configuration files ({n} settings)",
        "group.advanced_help": "Settings that fit no group, by file and section. Pick a file to see its "
        "settings, or use the search at the top.",
        "group.search_label": "Search in this group",
        "group.search_placeholder": "Search in this group…",
        "group.filter_label": "Show",
        "group.filter_button": "Show",
        "group.count": "{n} settings",
        "group.nothing": "No matching settings.",
        "setting.back": "back to the list",
        "setting.current": "Now",
        "setting.default": "Default",
        "setting.example": "Example from the documentation",
        "setting.example_help": "The line is commented out in DSpace's file: without a value in .env DSpace "
        "uses the value built into the program.",
        "setting.none": "(none)",
        "setting.env": "Variable in .env",
        "setting.source": "Comes from",
        "setting.type": "Kind",
        "setting.applies": "Takes effect",
        "setting.applies_value": "after recreating: {services}",
        "setting.required": "Required by docker-compose.yml: it cannot be removed from .env.",
        "setting.new_value": "New value",
        "setting.unset": "Remove from .env (use the default)",
        "setting.unset_help": "The line is commented out, not deleted.",
        "setting.description": "Description from the configuration file",
        "type.string": "text",
        "type.boolean": "yes/no",
        "type.integer": "whole number",
        "type.number": "number",
        "type.url": "URL",
        "type.email": "e-mail address",
        "type.array": "list (cannot be set in .env)",
        "hint.string": "Any text. Separate several values with commas.",
        "hint.boolean": "true or false.",
        "hint.integer": "A whole number.",
        "hint.number": "A number.",
        "hint.url": "An address starting with http:// or https://.",
        "hint.email": "An e-mail address.",
        "hint.array": "",
        "hint.empty": 'An empty value means "empty", not "default": the button below restores the default.',
        "site.title": "Site files",
        "site.intro": "This installation's files: logo, icons, texts, licence, CSS, translations. The "
        "containers read them at start, so a change needs only a restart (finishing the session takes care "
        "of it). Removing a file brings back DSpace's version. Files you replace or remove are first copied "
        "to .configure-backup/.",
        "site.missing_dir": "{path} does not exist yet: saving a file creates it (make init copies "
        "site.example/ there).",
        "site.group.branding": "Logo, icons and banner",
        "site.group.texts": "Texts and licence",
        "site.group.look": "Look and translations",
        "site.cms_note": "The deposit licence, the privacy statement and the end user agreement can later be "
        "changed by a DSpace administrator in the UI (Edit CMS metadata), without files or restarts; what is "
        "saved there wins. The files here are the initial content.",
        "site.upload": "Upload",
        "site.replace": "Replace",
        "site.remove": "Remove",
        "site.edit": "Edit",
        "site.write": "Write",
        "site.confirm_remove": "Remove {path}? A copy is kept in .configure-backup/.",
        "site.preview": "Preview: {title}",
        "site.image_missing": "Not set: the DSpace image is used.",
        "site.max_size": "At most {size}.",
        "site.exclusive": "A new file replaces the current one whatever its format.",
        "site.no_file.html": "no file: falls back to the default UI language, else the DSpace text",
        "site.no_file.json": "no file: built-in translations",
        "site.no_file.licence": "no file: default.license is used",
        "site.not_set.licence": "Not set: the DSpace licence is used.",
        "site.not_set.ui-config": "Not set.",
        "site.no_css": "No CSS files: the theme as built.",
        "site.another_language": "Another language",
        "site.new_file": "New file",
        "site.back": "← Back to the site files",
        "site.new": "new file",
        "site.applies": "applies after restarting {services}",
        "site.load_template": "Load the template",
        "site.confirm_template": "Replace the text in the editor with the template?",
        "site.template_help": "from {name}.example; fill in the [placeholders].",
        "site.bad_ext": "{slot}: expected a file ending in {exts}",
        "site.choose_file": "{slot}: choose a file first.",
        "site.not_saved": "{upload} not saved as {path}: {errors}",
        "site.not_utf8": "{path} is not UTF-8 text; upload a new file instead.",
        "pg.title": "PostgreSQL parameters",
        "pg.intro": "Parameters you set by hand, one per line: POSTGRESQL_CONF_<parameter>=<value>, e.g. "
        "POSTGRESQL_CONF_log_min_duration_statement=1000. Only the db service reads them; they win over the "
        "values from make db-autotune. Applies after recreating db. The database's memory and CPU limits are "
        "in the Resources group. See docs/database.md.",
        "pg.label": "Parameters",
        "pg.unavailable": "No postgres/ directory in the project: this section is not available.",
        "pg.autotune": "From make db-autotune (postgres/postgresql.env, read-only)",
        "pg.no_autotune": "No tuning yet: PostgreSQL runs with its defaults. Run make db-autotune with the db "
        "container stopped.",
        "flash.saved": "Saved: {names}. Applies after recreating: {services}.",
        "flash.unchanged": "Nothing changed.",
        "flash.fix_errors": "Not everything was saved: correct the fields marked in red ({n}).",
        "flash.site_saved": "Saved {path}{extra}. Applies after restarting: {services}.",
        "flash.site_removed": "Removed {path}. Applies after restarting: {services}.",
        "flash.pg_saved": "Saved {file}. Applies after recreating: db.",
        "services.none": "no service",
        "summary.title": "Summary & finish",
        "summary.intro": "Every change is already saved to the files. Running containers were not touched: the "
        "changes take effect only when they are started again.",
        "summary.nothing": "Nothing changed in this session yet.",
        "summary.env": "Settings (.env)",
        "summary.before": "Before",
        "summary.after": "Now",
        "summary.default": "default",
        "summary.secret_changed": "changed (hidden)",
        "summary.backup": "The file as it was before this session: {file}.",
        "summary.site": "Site files",
        "summary.action.written": "written",
        "summary.action.removed": "removed",
        "summary.site_backup": "Previous versions: {dir}.",
        "summary.pg": "postgres/postgresql.local.env written.",
        "summary.what_next": "What happens when you finish",
        "summary.next_intro": "For the changes to take effect, these services must be started again:",
        "summary.recreated": "recreated (new settings)",
        "summary.restarted": "restarted (new site files)",
        "summary.because": "Why: {items}",
        "summary.how": "After you click Finish this page closes and make in the terminal asks whether to do it "
        "now. If the stack is not running yet, nothing happens: make up starts it with the new settings.",
        "summary.how_tech": "Technically: docker compose up -d --no-deps … for settings, docker compose "
        "restart … for site files.",
        "summary.nothing_to_apply": "Nothing to apply.",
        "summary.finish": "Finish",
        "summary.finish_help": "Ends the configurator. Ctrl-C in the terminal does the same.",
        "finished.title": "Finished",
        "finished.go_terminal": "Go back to the terminal: make asks whether to",
        "finished.recreate": "recreate {services}",
        "finished.restart": "restart {services}",
        "finished.nothing": "Nothing to apply. The configurator has stopped.",
        "finished.close": "You can close this tab.",
        "error.title": "Something is wrong",
        "error.back": "Back to the essential settings",
        "error.csrf": "Invalid or missing CSRF token: reload the page and try again.",
        "guard.forbidden": "Forbidden",
        "guard.host": "Forbidden: open the configurator at 127.0.0.1 or localhost.",
        "guard.bad_token": "The token in the address is wrong. Use the address make printed.",
        "guard.no_cookie": "Open the configurator with the address make printed (it ends with ?token=…).",
        "guard.cross_site": "Forbidden: cross-site request.",
        "guard.length_required": "Length required.",
        "guard.too_large": "Too large (at most {mib} MiB).",
    },
}

# Plain-language names of the stack's services and what restarting them means.
SERVICES = {
    "pl": {
        "backend": ("Serwer DSpace (REST API)", "Start trwa 2–5 minut; w tym czasie repozytorium nie działa."),
        "frontend": ("Interfejs WWW", "Kilkanaście sekund przerwy."),
        "cron": ("Zadania cykliczne (Cronicle)", "Zadania w toku zostaną przerwane."),
        "cron-auth": ("Logowanie do panelu zadań", "Kilka sekund."),
        "db": ("Baza danych PostgreSQL", "Krótka przerwa; backend połączy się ponownie."),
        "solr": ("Wyszukiwarka Solr", "Wyszukiwanie chwilowo niedostępne."),
        "proxy": ("Serwer proxy Caddy (HTTPS)", "Kilka sekund przerwy dla wszystkich."),
        "mcp": ("Serwer MCP dla klientów AI", "Klienci AI połączą się ponownie."),
    },
    "en": {
        "backend": ("DSpace server (REST API)", "Takes 2–5 minutes to start; the repository is down meanwhile."),
        "frontend": ("Web interface", "A pause of some seconds."),
        "cron": ("Scheduled tasks (Cronicle)", "Running tasks are interrupted."),
        "cron-auth": ("Task panel login", "A few seconds."),
        "db": ("PostgreSQL database", "A short pause; the backend reconnects."),
        "solr": ("Solr search engine", "Search is briefly unavailable."),
        "proxy": ("Caddy proxy (HTTPS)", "A few seconds' pause for everyone."),
        "mcp": ("MCP server for AI clients", "AI clients reconnect."),
    },
}

# Polish titles and help of the site/ files (core.site has the English ones).
SLOTS_PL = {
    "logo": (
        "Logo",
        (
            "Zastępuje logo DSpace w nagłówku. Najlepiej SVG; PNG/JPEG/WebP ok. 2–3 razy wyższy niż "
            "wyświetlany (domyślnie 50 px), żeby był ostry na ekranach o dużej gęstości."
        ),
    ),
    "favicon-svg": (
        "Ikona strony (SVG)",
        ("Ikona karty, której używają współczesne przeglądarki. Bez niej używana jest wersja PNG lub ICO."),
    ),
    "favicon-png": (
        "Ikona strony (PNG)",
        ("Kwadratowa, zalecane 512×512. Służy też jako ikona na telefonach (Apple, Android)."),
    ),
    "favicon-ico": ("Ikona strony (ICO)", ("Dla przeglądarek bez ikon SVG (Safari).")),
    "banner": (
        "Baner strony głównej",
        (
            "Zdjęcie pod wiadomościami na stronie głównej, ok. 2000×600 px. Tekst "
            "na nim administrator zmienia w interfejsie (Edytuj metadane CMS, dspace.cms.home-news)."
        ),
    ),
    "licence": (
        "Licencja zgłoszeń (domyślna)",
        (
            "Zwykły tekst, który zgłaszający akceptuje w ostatnim kroku "
            "zgłoszenia; dla języków bez własnego pliku. Niech treść sprawdzi prawnik instytucji."
        ),
    ),
    "licence-lang": ("Licencja zgłoszeń (jeden język)", ("Zwykły tekst dla zgłaszających w tym języku interfejsu.")),
    "privacy": ("Polityka prywatności", ("Fragment HTML (akapity, <h2>, listy, linki) pokazywany pod /info/privacy.")),
    "end-user-agreement": ("Umowa użytkownika końcowego", ("Fragment HTML pokazywany pod /info/end-user-agreement.")),
    "css": (
        "Własny CSS",
        (
            "Dopisywany do arkusza motywu, pliki w kolejności nazw. Większość kolorów i rozmiarów "
            "to zmienne CSS w :root (zobacz szablon)."
        ),
    ),
    "i18n": (
        "Poprawki tłumaczeń",
        (
            'Obiekt JSON z kluczami tłumaczeń i tekstami, {"klucz": "tekst"}, nakładany na '
            "wbudowane tłumaczenia danego języka."
        ),
    ),
    "ui-config": (
        "Konfiguracja interfejsu",
        (
            "Dodatkowe ustawienia w formacie config.yml dspace-angular, dla tego, "
            "czego nie da się zapisać w .env (listy, np. motywy). Zmienne DSPACE_* w .env mają pierwszeństwo."
        ),
    ),
}

# Known English messages of the core (validation, site/ and PostgreSQL checks) -> Polish.
_CORE_PL: list[tuple[re.Pattern, str]] = [
    (re.compile(p), r)
    for p, r in (
        (r"^expected true or false$", "oczekiwano true albo false"),
        (r"^expected an integer$", "oczekiwano liczby całkowitej"),
        (r"^expected a number$", "oczekiwano liczby"),
        (r"^expected an http:// or https:// URL$", "oczekiwano adresu zaczynającego się od http:// lub https://"),
        (r"^expected an e-mail address$", "oczekiwano adresu e-mail"),
        (r"^arrays cannot be set through environment variables$", "list nie da się ustawić przez zmienne środowiskowe"),
        (r"^required by docker-compose.yml, cannot be unset$", "wymagane przez docker-compose.yml, nie można usunąć"),
        (r"^this setting cannot be set through .env$", "tego ustawienia nie da się zmienić przez .env"),
        (
            r"^set by docker-compose.yml for (\S+): (.*) \(.env cannot override it\)$",
            r"ustawione przez docker-compose.yml dla \1: \2 (.env tego nie zmieni)",
        ),
        (r"^.env.example suggests: (.*)$", r".env.example proponuje: \1"),
        (r"^not UTF-8 text \(byte (\d+)\)$", r"to nie jest tekst UTF-8 (bajt \1)"),
        (r"^too large: (\d+) KiB, at most (\d+) KiB$", r"za duży: \1 KiB, najwyżej \2 KiB"),
        (r"^the file is empty$", "plik jest pusty"),
        (
            r"^not an SVG image \(no <svg> element at the start\)$",
            "to nie jest obraz SVG (brak elementu <svg> na początku)",
        ),
        (
            r"^SVG with scripts, event handlers, embedded HTML or entities is not accepted$",
            "SVG ze skryptami, obsługą zdarzeń, osadzonym HTML lub encjami nie jest przyjmowany",
        ),
        (
            r"^the content is not a (\w+) image \(wrong file type or extension\)$",
            r"zawartość to nie obraz \1 (zły typ pliku lub rozszerzenie)",
        ),
        (r"^only (\d+) px wide; about 2000 px is recommended$", r"tylko \1 px szerokości; zalecane ok. 2000 px"),
        (r"^not square$", "nie jest kwadratowy"),
        (r"^contains NUL bytes: not a text file$", "zawiera bajty NUL: to nie plik tekstowy"),
        (
            r"^looks like HTML: the licence is plain text, submitters see tags as written$",
            "wygląda na HTML: licencja to zwykły tekst, zgłaszający zobaczą znaczniki dosłownie",
        ),
        (
            r"^a fragment is expected \(paragraphs, headings, lists\), not a whole HTML document$",
            "oczekiwany fragment (akapity, nagłówki, listy), a nie cały dokument HTML",
        ),
        (
            r"^scripts, styles, frames and event attributes are removed when the page is shown$",
            "skrypty, style, ramki i atrybuty zdarzeń zostaną usunięte przy wyświetlaniu",
        ),
        (r"^contains \[placeholders\] from the template: fill them in$", "zawiera [pola] z szablonu: uzupełnij je"),
        (r"^invalid JSON: (.*)$", r"błędny JSON: \1"),
        (r'^must be a JSON object of "key": "text" pairs$', 'musi być obiektem JSON z parami "klucz": "tekst"'),
        (r"^invalid YAML: (.*)$", r"błędny YAML: \1"),
        (
            r"^must be a YAML mapping \(key: value\), like config.yml$",
            "musi być słownikiem YAML (klucz: wartość), jak config.yml",
        ),
        (r"^unbalanced \{ \} braces$", "niesparowane nawiasy { }"),
        (
            r"^unknown language code (.*) \(DSpace UI languages: (.*)\)$",
            r"nieznany kod języka \1 (języki interfejsu DSpace: \2)",
        ),
        (
            r"^(.*) is not a valid file name for (.*) \(expected (.*)\)$",
            r"\1 to niedozwolona nazwa pliku dla: \2 (oczekiwano \3)",
        ),
        (r"^(.*) is not a valid name here \(expected (.*)\)$", r"\1 to niedozwolona nazwa (oczekiwano \2)"),
        (r"^site/(.*) is not a plain directory$", r"site/\1 to nie zwykły katalog"),
        (r"^site/(.*) is a symbolic link; change it by hand$", r"site/\1 to dowiązanie symboliczne; zmień je ręcznie"),
        (r"^site/(.*) is not a regular file$", r"site/\1 to nie zwykły plik"),
        (r"^(\d+x\d+ px)$", r"\1"),
        (r"^(\d+) translation\(s\)$", r"tłumaczeń: \1"),
        (r"^too large \(at most (\d+) KiB\)$", r"za duży (najwyżej \1 KiB)"),
        (
            r"^line (\d+): expected POSTGRESQL_CONF_<parameter>=<value>$",
            r"linia \1: oczekiwano POSTGRESQL_CONF_<parametr>=<wartość>",
        ),
        (
            r"^line (\d+): (\S+) is not POSTGRESQL_CONF_<parameter> \(letters, digits, _ and . only\)$",
            r"linia \1: \2 to nie POSTGRESQL_CONF_<parametr> (tylko litery, cyfry, _ i .)",
        ),
        (r"^line (\d+): multi-line values are not supported$", r"linia \1: wartości wielowierszowe nie są obsługiwane"),
    )
]


def core_message(lang: str, message: str) -> str:
    """A message of the core in the UI language (unknown ones stay English)."""
    if lang != "pl":
        return message
    for pattern, replacement in _CORE_PL:
        if pattern.match(message):
            return pattern.sub(replacement, message)
    return message


def text(lang: str, key: str, **kwargs) -> str:
    table = MESSAGES.get(lang, MESSAGES[DEFAULT])
    message = table.get(key)
    if message is None:
        log.warning("missing UI string %s (%s)", key, lang)
        message = MESSAGES["en"].get(key, key)
    return message.format(**kwargs) if kwargs else message


def service_names(lang: str) -> dict[str, str]:
    return {name: info[0] for name, info in SERVICES[lang].items()}


def service_info(lang: str) -> dict[str, tuple[str, str]]:
    return SERVICES[lang]


class Translator:
    """t("key", name=value) in templates; also the site/ slot titles."""

    def __init__(self, lang: str):
        self.lang = lang if lang in LANGUAGES else DEFAULT

    def __call__(self, key: str, **kwargs) -> str:
        return text(self.lang, key, **kwargs)

    def slot_title(self, slot: Slot) -> str:
        return SLOTS_PL[slot.id][0] if self.lang == "pl" and slot.id in SLOTS_PL else slot.title

    def slot_help(self, slot: Slot) -> str:
        return SLOTS_PL[slot.id][1] if self.lang == "pl" and slot.id in SLOTS_PL else slot.help
