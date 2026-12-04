# Settings editor for the stack's .env (make configure): a TUI over the settings
# of this release (dspace.cfg, modules/*.cfg, the UI's config.example.yml) and of
# the stack (.env.example, docker-compose.yml).
#
# "backend" and "frontend" are build contexts pointing at the service images
# (see additional_contexts in docker-compose.yml), so the catalog always matches
# the DSpace release the stack runs.

ARG PYTHON_VERSION=3.13

FROM docker.io/python:${PYTHON_VERSION}-slim AS build
ARG DSPACE_VERSION
ARG STACK_VERSION
COPY --from=ghcr.io/astral-sh/uv:0.13 /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never UV_PYTHON=python3
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --locked --no-dev --no-install-project
COPY src ./src
RUN uv sync --locked --no-dev --no-editable
COPY --from=backend /dspace/config /release/config
COPY --from=frontend /app/config/config.example.yml /release/config.example.yml
RUN /app/.venv/bin/dspace-configurator build-catalog \
      --cfg-dir /release/config --ui-config /release/config.example.yml \
      --dspace-version "${DSPACE_VERSION}" --stack-version "${STACK_VERSION}" \
      --out /app/catalog.json

FROM docker.io/python:${PYTHON_VERSION}-slim
ARG DSPACE_VERSION
ARG STACK_VERSION
LABEL org.opencontainers.image.title="dspace-iplweb configurator" \
      org.opencontainers.image.version="${STACK_VERSION}-dspace${DSPACE_VERSION}" \
      pl.iplweb.dspace.version="${DSPACE_VERSION}"
COPY --from=build /app/.venv /app/.venv
COPY --from=build /app/catalog.json /app/catalog.json
# Runs as the host user (docker compose run --user), who has no home here.
ENV PATH=/app/.venv/bin:$PATH \
    HOME=/tmp \
    PYTHONUNBUFFERED=1 \
    CONFIGURATOR_PROJECT=/project \
    CONFIGURATOR_CATALOG=/app/catalog.json
USER 65534:65534
WORKDIR /project
ENTRYPOINT ["dspace-configurator"]
CMD ["tui"]
