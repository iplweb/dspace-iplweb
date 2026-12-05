# Settings editor for the stack's .env and site/ (in the browser by default, or
# as a TUI) over the settings of this release (dspace.cfg, modules/*.cfg, the
# UI's config.example.yml and language list) and of the stack (.env.example,
# docker-compose.yml). Runs on its own, without make:
#
#   docker run --rm -it -p 127.0.0.1:8765:8765 -v "$PWD:/project" ghcr.io/iplweb/dspace-configurator:TAG
#
# "backend" and "frontend" are build contexts pointing at the service images
# (see additional_contexts in docker-compose.yml), so the catalog always matches
# the DSpace release the stack runs; "stack" is the repository root, for the
# .env.example and site.example/ a new installation starts from (the start
# page offers to create .env from them when the mounted directory has none).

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
COPY --from=frontend /app/site-tools/defaults.json /release/ui-defaults.json
RUN /app/.venv/bin/dspace-configurator build-catalog \
      --cfg-dir /release/config --ui-config /release/config.example.yml \
      --ui-defaults /release/ui-defaults.json \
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
COPY --from=stack .env.example /app/stack/.env.example
COPY --from=stack site.example /app/stack/site.example
# Starts as root only to become the owner of the mounted /project (see
# dspace_configurator/container.py): no --user needed, files keep their owner.
# Started with --user it stays that user. The user has no home here.
# The web server listens on 0.0.0.0 inside the container: publish it on the
# host's 127.0.0.1 only (-p 127.0.0.1:8765:8765).
ENV PATH=/app/.venv/bin:$PATH \
    HOME=/tmp \
    PYTHONUNBUFFERED=1 \
    CONFIGURATOR_PROJECT=/project \
    CONFIGURATOR_CATALOG=/app/catalog.json \
    CONFIGURATOR_BUNDLED=/app/stack \
    CONFIGURATOR_HOST=0.0.0.0 \
    CONFIGURATOR_IMAGE=ghcr.io/iplweb/dspace-configurator:${STACK_VERSION}-dspace${DSPACE_VERSION} \
    PORT=8765
USER 0:0
WORKDIR /project
EXPOSE 8765
ENTRYPOINT ["dspace-configurator"]
CMD ["web"]
