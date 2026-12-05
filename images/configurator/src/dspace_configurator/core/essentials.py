"""What every installation must (or should) set: the checklist of the start page.

Works on the files alone (.env, site/), so it is meaningful before DSpace ever ran.
"""

from dataclasses import dataclass
from urllib.parse import urlsplit

from .site import SLOTS_BY_ID, SiteDir
from .validate import validate
from .workspace import Workspace

OK, TODO, SUGGEST = "ok", "todo", "suggest"

# Values shipped by DSpace or .env.example as placeholders: set, but not by you.
_PLACEHOLDER_DOMAINS = ("myu.edu", "example.com", "example.edu", "example.org", "example.edu.pl")
_SECRETS = ("POSTGRES_PASSWORD", "CRON_ADMIN_PASSWORD", "CRON_SECRET_KEY", "MCP_SECRET_KEY")


@dataclass
class Item:
    id: str  # also the anchor on the start page
    status: str  # OK, TODO (required, missing) or SUGGEST (recommended, missing)
    required: bool
    detail: str = ""  # a value or a file name worth showing next to the item


def _placeholder(value: str) -> bool:
    host = value.rsplit("@", 1)[-1] if "@" in value else (urlsplit(value).hostname or value)
    host = host.lower()
    return any(host == d or host.endswith("." + d) for d in _PLACEHOLDER_DOMAINS)


def checklist(ws: Workspace, site: SiteDir, ui_languages: list[str]) -> list[Item]:
    env = ws.env
    items: list[Item] = []

    def add(id_: str, ok: bool, required: bool, detail: str = "") -> None:
        items.append(Item(id_, OK if ok else (TODO if required else SUGGEST), required, detail))

    name = env.get("dspace__P__name") or ""
    add("name", bool(name.strip()) and name != "DSpace at My University", True, name)

    url = env.get("DSPACE_PUBLIC_URL") or ""
    add("url", bool(url) and validate("url", url) is None and not _placeholder(url), True, url)

    known = {s.env for s in ws.settings["stack"]}
    secrets = [k for k in _SECRETS if k in known]
    missing = [k for k in secrets if not env.get(k)]
    add("secrets", not missing, True, ", ".join(missing))

    admin = env.get("ADMIN_EMAIL") or ""
    add("admin", bool(admin) and validate("email", admin) is None, True, admin)

    mail_admin = env.get("mail__P__admin") or ""
    add("mail-admin", bool(mail_admin) and not _placeholder(mail_admin), True, mail_admin)

    server = env.get("mail__P__server") or ""
    disabled = (env.get("mail__P__server__P__disabled") or "").lower() == "true"
    add("mail", disabled or (bool(server) and server != "smtp.example.com"), True, server)

    sender = env.get("mail__P__from__P__address") or ""
    add("mail-from", disabled or (bool(sender) and not _placeholder(sender)), True, sender)

    add("languages", bool(env.get("UI_LANGUAGES")), False, env.get("UI_LANGUAGES") or "")

    handle = env.get("handle__P__prefix") or ""
    add("handle", bool(handle) and handle != "123456789", False, handle)

    logo = site.slot_files(SLOTS_BY_ID["logo"])
    add("logo", bool(logo), False, logo[0].path if logo else "")

    icons = [f for slot in ("favicon-svg", "favicon-png", "favicon-ico") for f in site.slot_files(SLOTS_BY_ID[slot])]
    add("favicon", bool(icons), False, ", ".join(f.path for f in icons))

    privacy = {f.param for f in site.slot_files(SLOTS_BY_ID["privacy"])}
    missing_langs = [lang for lang in ui_languages if lang not in privacy]
    add("texts", not missing_langs, False, ", ".join(missing_langs))
    return items
