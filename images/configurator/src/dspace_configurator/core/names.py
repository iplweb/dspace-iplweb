"""Name conversion between DSpace configuration keys and environment variable names."""

import re

FRONTEND_PREFIX = "DSPACE_"

# Stack variables are upper case (DSPACE_PUBLIC_URL, MCP_PUBLIC_URL); DSpace
# backend keys always contain a lower-case letter or an encoded dot/dash.
_BACKEND_ENV = re.compile(r"__[PD]__|[a-z]")


def cfg_to_env(key: str) -> str:
    """dspace.cfg key -> environment variable name (dspace.name -> dspace__P__name)."""
    return key.replace(".", "__P__").replace("-", "__D__")


def env_to_cfg(name: str) -> str:
    """Environment variable name -> dspace.cfg key (inverse of cfg_to_env)."""
    return name.replace("__P__", ".").replace("__D__", "-")


def is_backend_env(name: str) -> bool:
    """True if the variable looks like an encoded dspace.cfg key."""
    return bool(_BACKEND_ENV.search(name))


def ui_path_to_env(path: str) -> str:
    """config.yml path -> environment variable (cache.serverSide.debug -> DSPACE_CACHE_SERVERSIDE_DEBUG)."""
    return FRONTEND_PREFIX + "_".join(part.upper() for part in path.split("."))
