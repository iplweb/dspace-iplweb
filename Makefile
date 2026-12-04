VERSION := $(shell cat VERSION)
DSPACE_VERSION := 10.1
TAG := $(VERSION)-dspace$(DSPACE_VERSION)
COMPOSE := docker compose

.PHONY: help init check-version build push up down ps logs dspace create-admin backup import

help:
	@echo "dspace-iplweb $(TAG)"
	@echo "  make init           create .env from .env.example with generated secrets, site/ from site.example/"
	@echo "  make build          build all images ($(TAG))"
	@echo "  make push           push images to the registry"
	@echo "  make up / down      start / stop the stack"
	@echo "  make ps / logs      status / follow logs"
	@echo "  make dspace ARGS=…  run the DSpace CLI, e.g. ARGS='index-discovery -b'"
	@echo "  make create-admin   create the first administrator from ADMIN_* in .env"
	@echo "  make backup         pg_dump into backups/"
	@echo "  make import DB=… ASSETSTORE=…   import an existing DSpace (see scripts/import.sh)"

init:
	@test ! -e .env || { echo ".env already exists, not touching it"; exit 1; }
	@sed -e "s|^POSTGRES_PASSWORD=$$|POSTGRES_PASSWORD=$$(openssl rand -hex 24)|" \
	     -e "s|^CRON_ADMIN_PASSWORD=$$|CRON_ADMIN_PASSWORD=$$(openssl rand -hex 12)|" \
	     -e "s|^CRON_SECRET_KEY=$$|CRON_SECRET_KEY=$$(openssl rand -hex 32)|" \
	     .env.example > .env
	@chmod 600 .env
	@if [ ! -e site ]; then cp -r site.example site && echo "Created site/ from site.example/ (logo, texts, licence: see site/README.md)."; fi
	@echo "Created .env, now set DSPACE_PUBLIC_URL and ADMIN_EMAIL in it."

# The image tags in docker-compose.yml must match VERSION and DSPACE_VERSION.
check-version:
	@n=$$(grep -c 'dspace-[a-z]*:$(TAG)$$' docker-compose.yml); \
	 test "$$n" -eq 5 || { echo "docker-compose.yml: expected 5 images tagged $(TAG), found $$n"; exit 1; }
	@grep -q 'STACK_VERSION: "$(VERSION)"' docker-compose.yml || { echo "STACK_VERSION build arg != $(VERSION)"; exit 1; }
	@grep -q 'DSPACE_VERSION: "$(DSPACE_VERSION)"' docker-compose.yml || { echo "DSPACE_VERSION build arg != $(DSPACE_VERSION)"; exit 1; }
	@echo "OK: $(TAG)"

build: check-version
	$(COMPOSE) build solr backend frontend mcp
	$(COMPOSE) build cron

push: check-version
	$(COMPOSE) push solr backend frontend cron mcp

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

# Value of a key in .env (not sourced: values may contain spaces).
envval = $(shell sed -n 's/^$(1)=//p' .env | tail -1)

create-admin:
	@test -n "$(call envval,ADMIN_EMAIL)" || { echo "Set ADMIN_EMAIL in .env"; exit 1; }
	$(COMPOSE) exec backend /dspace/bin/dspace create-administrator \
	    -e "$(call envval,ADMIN_EMAIL)" -f "$(call envval,ADMIN_FIRSTNAME)" \
	    -l "$(call envval,ADMIN_LASTNAME)" -c "$(call envval,ADMIN_LANGUAGE)"

backup:
	@mkdir -p backups
	$(COMPOSE) exec -T db pg_dump -U dspace -Fc dspace > backups/dspace-$$(date +%Y%m%d-%H%M%S).dump
	@ls -lh backups | tail -1

import:
	scripts/import.sh --db "$(DB)" --assetstore "$(ASSETSTORE)"
