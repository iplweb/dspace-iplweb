VERSION := $(shell cat VERSION)
DSPACE_VERSION := 10.2
TAG := $(VERSION)-dspace$(DSPACE_VERSION)
# Release of dspace-plain-frontend (FRONTEND=plain) this stack is tested with:
# the default of PLAIN_IMAGE in docker-compose.yml (make check-version).
PLAIN_VERSION := 0.1.23
COMPOSE := docker compose

.PHONY: help init check-version build push pull up down ps logs dspace create-admin reseed-texts backup backup-now backup-check backup-rclone-config backup-list backup-fetch restore import web-configure configure config-history config-diff config-restore configurator-image config-reference db-autotune adopt-report adopt-propose adopt adopt-verify error-reporting-test

help:
	@echo "dspace-iplweb $(TAG)"
	@echo "  make init           create .env from .env.example with generated secrets, site/ from site.example/"
	@echo "  make web-configure  edit settings (.env) and site content (logo, texts, licence) in the browser"
	@echo "  make configure      the same settings in a text-mode editor (TUI)"
	@echo "  make config-history configuration snapshots; make config-diff / config-restore SNAP=<id>"
	@echo "  make config-reference  regenerate docs/reference/ from the release"
	@echo "  make build          build all images ($(TAG))"
	@echo "  make push           push images to the registry"
	@echo "  make pull           pull the published images of this release (instead of make build)"
	@echo "  make up / down      start / stop the stack"
	@echo "  make ps / logs      status / follow logs"
	@echo "  make dspace ARGS=…  run the DSpace CLI, e.g. ARGS='index-discovery -b'"
	@echo "  make create-admin   create the first administrator from ADMIN_* in .env"
	@echo "  make reseed-texts   overwrite the UI-edited privacy statement, user agreement and licence with site/ (asks first)"
	@echo "  make error-reporting-test  send one test error from the backend and the frontend (SENTRY_DSN* in .env)"
	@echo "  make backup         pg_dump (+ the handle server directory, if any) into backups/"
	@echo "  make backup-now     one full backup now (backups/auto/, upload with BACKUP_RCLONE_REMOTE; docs/backup.md)"
	@echo "  make backup-check   health check now: REST API, web interface, TLS, disk, age of the last backup"
	@echo "  make backup-rclone-config  set up the rclone remote (crypt) for the uploads"
	@echo "  make backup-list    local backups and, with BACKUP_RCLONE_REMOTE, the uploaded ones"
	@echo "  make backup-fetch NAME=YYYY-MM/<backup>  download an uploaded backup into backups/auto/"
	@echo "  make restore DIR=backups/auto/<backup> [WITH_CONFIG=1]  restore a backup (asks first)"
	@echo "  make import DB=… ASSETSTORE=… [STATISTICS=dir]   import an existing DSpace (see scripts/import.sh)"
	@echo "  make db-autotune    tune PostgreSQL for DB_MEM_LIMIT/DB_CPU_LIMIT + disk (db stopped; DRY_RUN=1 to preview)"
	@echo "  make adopt-report   take over a classic DSpace 7/8/9 on this server: what is there (read-only)"
	@echo "  make adopt-propose  .env + site/ proposal in adopt/proposal/ (INSTALL=1 puts them in place)"
	@echo "  make adopt          stop the old DSpace, dump, export statistics, import, verify (asks first)"
	@echo "  make adopt-verify   compare the old and the new installation again"
	@echo "                      (ADOPT_ARGS='--dspace-dir /opt/dspace ...', see docs/adopt.md)"

init:
	@test ! -e .env || { echo ".env already exists, not touching it"; exit 1; }
	@sed -e "s|^POSTGRES_PASSWORD=$$|POSTGRES_PASSWORD=$$(openssl rand -hex 24)|" \
	     -e "s|^CRON_ADMIN_PASSWORD=$$|CRON_ADMIN_PASSWORD=$$(openssl rand -hex 12)|" \
	     -e "s|^CRON_SECRET_KEY=$$|CRON_SECRET_KEY=$$(openssl rand -hex 32)|" \
	     -e "s|^MCP_SECRET_KEY=$$|MCP_SECRET_KEY=$$(openssl rand -hex 32)|" \
	     .env.example > .env
	@chmod 600 .env
	@case "$$(uname -m)" in aarch64|arm64) sed -i 's/^FRONTEND=plain$$/FRONTEND=angular/' .env; \
	   echo "arm64 host: FRONTEND=angular (dspace-plain is published for amd64 only, docs/frontend.md)." ;; esac
	@if [ ! -e site ]; then cp -r site.example site && echo "Created site/ from site.example/ (logo, texts, licence: see site/README.md)."; fi
	@echo "Created .env, now set DSPACE_PUBLIC_URL and ADMIN_EMAIL in it."

# The image tags in docker-compose.yml must match VERSION and DSPACE_VERSION, and
# the release named in README.md and docs/ (clone tag, configurator image) too.
check-version:
	@n=$$(grep -o 'dspace-[a-z]*:$(TAG)$$' docker-compose.yml | sort -u | wc -l); \
	 test "$$n" -eq 6 || { echo "docker-compose.yml: expected 6 images tagged $(TAG), found $$n"; exit 1; }
	@grep -q 'STACK_VERSION: "$(VERSION)"' docker-compose.yml || { echo "STACK_VERSION build arg != $(VERSION)"; exit 1; }
	@grep -q 'DSPACE_VERSION: "$(DSPACE_VERSION)"' docker-compose.yml || { echo "DSPACE_VERSION build arg != $(DSPACE_VERSION)"; exit 1; }
	@bad=$$(grep -noE '(--branch |checkout )v[0-9][^ `"]*|dspace-configurator:[0-9][^ `"]*' README.md docs/*.md \
	        | grep -vE ':(--branch |checkout )v$(VERSION)$$|:dspace-configurator:$(TAG)$$'); \
	 test -z "$$bad" || { echo "README.md / docs name another release than v$(VERSION) ($(TAG)):"; echo "$$bad"; exit 1; }
	@n=$$(grep -c 'PLAIN_IMAGE:-ghcr.io/iplweb/dspace-plain-frontend:$(PLAIN_VERSION)}' docker-compose.yml); \
	 test "$$n" -eq 1 || { echo "docker-compose.yml: PLAIN_IMAGE default is not dspace-plain-frontend:$(PLAIN_VERSION)"; exit 1; }
	@bad=$$(grep -noE 'dspace-plain-frontend:[0-9][^ `"}]*' .env.example README.md docs/*.md \
	        | grep -v ':dspace-plain-frontend:$(PLAIN_VERSION)$$'); \
	 test -z "$$bad" || { echo "another dspace-plain-frontend release than $(PLAIN_VERSION) is named:"; echo "$$bad"; exit 1; }
	@grep -q -- '- DSPACE_IPLWEB_VERSION=$(VERSION)$$' docker-compose.yml || { echo "docker-compose.yml: DSPACE_IPLWEB_VERSION of plain != $(VERSION)"; exit 1; }
	@echo "OK: $(TAG), dspace-plain-frontend $(PLAIN_VERSION)"

build: check-version
	$(COMPOSE) build solr backend frontend
	$(COMPOSE) build cron
	$(COMPOSE) --profile tools build configurator
	$(COMPOSE) --profile backup build backup

push: check-version
	$(COMPOSE) push solr backend frontend cron
	$(COMPOSE) --profile tools push configurator
	$(COMPOSE) --profile backup push backup

# Published images (ghcr.io, linux/amd64; arm64 hosts: make build; see docs/releasing.md),
# the configurator included.
pull: check-version
	$(COMPOSE) --profile tools --profile backup pull

up:
	$(COMPOSE) up -d

down:
	$(COMPOSE) down

ps:
	$(COMPOSE) ps

logs:
	$(COMPOSE) logs -f --tail=100

dspace:
	$(COMPOSE) exec backend /dspace/bin/dspace $(ARGS)

# One test error report from the backend and one from the frontend that runs
# (FRONTEND), with the settings in .env (docs/error-reporting.md); prints the event ids.
error-reporting-test:
	$(COMPOSE) exec backend java -cp '/dspace/lib/*' pl.iplweb.dspace.sentry.SendTestEvent
	@if [ "$(call envval,FRONTEND)" = plain ]; then \
	    echo "$(COMPOSE) exec plain node contrib/plugins/iplweb-error-reporting/send-test.mjs"; \
	    $(COMPOSE) exec plain node contrib/plugins/iplweb-error-reporting/send-test.mjs; \
	 else \
	    echo "$(COMPOSE) exec frontend node /app/error-reporting/send-test.cjs"; \
	    $(COMPOSE) exec frontend node /app/error-reporting/send-test.cjs; \
	 fi

# Value of a key in .env (not sourced: values may contain spaces).
envval = $(shell test -f .env && sed -n 's/^$(1)=//p' .env | tail -1)

create-admin:
	@test -n "$(call envval,ADMIN_EMAIL)" || { echo "Set ADMIN_EMAIL in .env"; exit 1; }
	$(COMPOSE) exec backend /dspace/bin/dspace create-administrator \
	    -e "$(call envval,ADMIN_EMAIL)" -f "$(call envval,ADMIN_FIRSTNAME)" \
	    -l "$(call envval,ADMIN_LASTNAME)" -c "$(call envval,ADMIN_LANGUAGE)"

# Copy texts/privacy.*, texts/end-user-agreement.* and license/default*.license
# from site/ over what administrators saved in "Edit CMS metadata" (all UI
# languages that have a file). YES=1 skips the question.
reseed-texts:
	@if [ "$(YES)" != 1 ]; then \
	    printf '%s ' "Replace the privacy statement, end user agreement and deposit licence edited in the UI with the texts in site/? [y/N]"; \
	    read -r answer; case "$$answer" in [yYtT]*) ;; *) echo "Nothing changed."; exit 0;; esac; \
	 fi
	$(COMPOSE) exec backend dspace-seed-site-texts --force

# The handle server directory (keys, config.dct, siteinfo) too, when there is one:
# tar runs in a container because the files belong to root, mode 600.
HANDLE_DIR = $(or $(call envval,HANDLE_SERVER_DIR),./handle-server)

backup:
	@mkdir -p backups
	$(COMPOSE) exec -T db pg_dump -U dspace -Fc dspace > backups/dspace-$$(date +%Y%m%d-%H%M%S).dump
	@ls -lh backups | tail -1
	@if [ -d "$(HANDLE_DIR)" ]; then \
	    f=backups/handle-server-$$(date +%Y%m%d-%H%M%S).tar.gz; \
	    (umask 077; $(COMPOSE) run --rm --no-deps -T --entrypoint tar handle -C /dspace/handle-server -czf - . > "$$f") \
	        && echo "Handle server directory (private keys, unencrypted): $$f"; \
	 fi

# Scheduled backups: the backup service (COMPOSE_PROFILES=backup in .env).
# These run it once, also when the profile is off (db and solr must be up).
BACKUP_RUN = $(COMPOSE) --profile backup run --rm --no-deps -T backup

backup-now:
	@mkdir -p backups rclone && chmod 700 rclone
	$(BACKUP_RUN) dspace-backup full

backup-check:
	$(BACKUP_RUN) dspace-check

backup-rclone-config:
	@mkdir -p rclone && chmod 700 rclone
	$(COMPOSE) --profile backup run --rm --no-deps backup rclone config
	@test ! -f rclone/rclone.conf || chmod 600 rclone/rclone.conf

backup-list:
	@ls -1 backups/auto 2>/dev/null | grep -v '^\.' || echo "no local backups in backups/auto/"
	@if [ -n "$(call envval,BACKUP_RCLONE_REMOTE)" ]; then \
	    echo "--- $(call envval,BACKUP_RCLONE_REMOTE)"; \
	    $(BACKUP_RUN) rclone lsf --dirs-only -R --max-depth 2 "$(call envval,BACKUP_RCLONE_REMOTE)"; \
	 fi

backup-fetch:
	@test -n "$(NAME)" || { echo "usage: make backup-fetch NAME=YYYY-MM/<backup> (see make backup-list)"; exit 2; }
	@test -n "$(call envval,BACKUP_RCLONE_REMOTE)" || { echo "BACKUP_RCLONE_REMOTE is not set in .env"; exit 2; }
	$(BACKUP_RUN) sh -c 'r="$$BACKUP_RCLONE_REMOTE"; case "$$r" in *:) ;; *) r="$${r%/}/" ;; esac; \
	    rclone copy "$$r$(NAME)" "/backups/auto/$(notdir $(NAME))" && chown -R "$$(stat -c %u:%g /backups)" "/backups/auto/$(notdir $(NAME))"'
	@echo "Fetched: backups/auto/$(notdir $(NAME))"

restore:
	scripts/restore-backup.sh "$(DIR)" $(if $(WITH_CONFIG),--with-config)

import:
	scripts/import.sh --db "$(DB)" --assetstore "$(ASSETSTORE)" $(if $(STATISTICS),--statistics "$(STATISTICS)")

# The configurator runs with plain "docker run": "docker compose run" would rebuild
# the backend and frontend images first (they are its build contexts). It also
# works without make (docs/configurator.md):
#   docker run --rm -it -p 127.0.0.1:8765:8765 -v "$PWD:/project" $(CONFIGURATOR_IMAGE)
# Built from VERSION and DSPACE_VERSION (check-version keeps docker-compose.yml in
# step), not with "docker compose config": that refuses to run without the
# required variables in .env, and on the first run there is no .env yet.
CONFIGURATOR_IMAGE = $(or $(IMAGE_REGISTRY),$(call envval,IMAGE_REGISTRY),ghcr.io/iplweb)/dspace-configurator:$(TAG)
CONFIGURATOR = docker run --rm --network none --user "$$(id -u):$$(id -g)" -v "$(CURDIR):/project"

# Not published (yet), e.g. on main between releases: build it. docker compose
# needs a .env for that (env_file, required variables), so without one say so
# instead of printing compose's interpolation errors.
configurator-image:
	@docker image inspect $(CONFIGURATOR_IMAGE) >/dev/null 2>&1 \
	 || docker pull $(CONFIGURATOR_IMAGE) \
	 || { test -f .env || { echo "$(CONFIGURATOR_IMAGE) cannot be pulled (not published yet, or no access to Docker)."; \
	        echo "A release tag has published images (git checkout v<version>); to build it here, run make init first."; exit 1; }; \
	      echo "$(CONFIGURATOR_IMAGE) is not published: building it (with the backend and frontend images)"; \
	      $(COMPOSE) --profile tools build configurator; }

# Web version: the same container as without make (port 8765 or the next free
# one, published on 127.0.0.1, token in the URL), plus the browser opening and,
# afterwards, the question what to recreate or restart (scripts/configure-apply.sh);
# see scripts/web-configure.sh. Without a .env the page offers to create it.
web-configure: configurator-image
	@scripts/web-configure.sh "$(CONFIGURATOR_IMAGE)"

# The TUI snapshots the configuration itself (history), as the web version does.
configure: configurator-image
	@test -f .env || { echo "No .env yet: run make init first (or make web-configure, which offers to create it)"; exit 1; }
	@$(CONFIGURATOR) $(CONFIGURATOR_IMAGE) tui --help | grep -q -- --no-history || \
	 { echo "$(CONFIGURATOR_IMAGE) is too old; rebuild it: docker compose --profile tools build configurator"; exit 1; }
	@rm -f .configure-apply .configure-restart
	@$(CONFIGURATOR) -it -e TERM -e CONFIGURATOR_USER="$${USER:-$$(id -un)}" -e CONFIGURATOR_WRAPPER=make \
	 $(CONFIGURATOR_IMAGE) tui
	@scripts/configure-apply.sh

# Configuration history: make configure / make web-configure save .env, site/ and
# the PostgreSQL parameters before each session (.configure-history/, kept only
# if the session changed something; CONFIG_HISTORY_KEEP, default 50).
#   make config-history                 list the snapshots
#   make config-diff SNAP=<id>          what changed since (secrets masked)
#   make config-restore SNAP=<id>       go back (the current state is saved first)
config-history: configurator-image
	@scripts/config-history.sh "$(CONFIGURATOR_IMAGE)" list

config-diff: configurator-image
	@test -n "$(SNAP)" || { echo "usage: make config-diff SNAP=<id> (ids: make config-history)"; exit 1; }
	@scripts/config-history.sh "$(CONFIGURATOR_IMAGE)" diff "$(SNAP)"

config-restore: configurator-image
	@test -n "$(SNAP)" || { echo "usage: make config-restore SNAP=<id> (ids: make config-history)"; exit 1; }
	@rm -f .configure-apply .configure-restart
	@scripts/config-history.sh "$(CONFIGURATOR_IMAGE)" restore "$(SNAP)"
	@scripts/configure-apply.sh

config-reference: configurator-image
	@$(CONFIGURATOR) $(CONFIGURATOR_IMAGE) reference --out /project/docs/reference

# PostgreSQL tuning: DB_MEM_LIMIT / DB_CPU_LIMIT + fio disk measurement ->
# postgres/postgresql.env (rewritten whole). Run with the db container stopped.
#   make db-autotune [DRY_RUN=1] [DIR=/path] [FORCE=1]
db-autotune:
	@scripts/db-autotune.sh $(if $(DRY_RUN),--dry-run) $(if $(DIR),--dir "$(DIR)") $(if $(FORCE),--force)

# Taking over a DSpace 7/8/9 installed the classic way on this server (Tomcat,
# pm2, system Solr and PostgreSQL), see docs/adopt.md. scripts/adopt.py needs only
# python3; run as root so that it can read the old configuration and crontabs.
ADOPT = python3 scripts/adopt.py

adopt-report:
	@$(ADOPT) report $(ADOPT_ARGS)

adopt-propose:
	@$(ADOPT) propose $(if $(INSTALL),--install) $(ADOPT_ARGS)

adopt:
	@$(ADOPT) migrate $(ADOPT_ARGS)

adopt-verify:
	@$(ADOPT) verify $(ADOPT_ARGS)
