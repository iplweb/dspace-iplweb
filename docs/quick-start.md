# Quick start: DSpace in three steps

The simplest way to run a complete, ready-made DSpace 10: the REST API, the
user interface, search, statistics, HTTPS, backups and scheduled tasks come
up together, from published images, with nothing to build. It comes with AI
included: an [MCP server](mcp.md) for AI assistants such as Claude.

**You need** a Linux server with [Docker](https://docs.docker.com/engine/install/)
(with the Compose plugin) and `make`, 8 GB of RAM or more, and a domain name
pointing to the server with ports 80 and 443 open. For a test on your own
computer see [Local test without a domain](installation.md#local-test-without-a-domain).

## 1. Download

    git clone --branch v0.1.0 https://github.com/iplweb/dspace-iplweb.git
    cd dspace-iplweb

`v0.1.0` is a release tag (see [Releases](https://github.com/iplweb/dspace-iplweb/releases));
every release fixes the versions of all images.

## 2. Configure in the browser

    make web-configure

It prints an address to open in your browser. On the first run it creates the
configuration (`.env` with generated passwords, `site/` with example texts),
then shows the **Essentials**: the repository's name and public address, the
administrator's e-mail and the mail server. Logo, colours and texts can wait.

![The configurator's Essentials page](img/configurator.webp)

## 3. Start

    make up
    make create-admin    # asks for the administrator's password

The first start creates the database and takes a few minutes. Then open your
address, log in, and go to *Administration → Appearance* to choose how the
site looks ([Appearance designer](appearance.md)).

!!! note "Before the first release"
    Until the release images are published on `ghcr.io/iplweb`, clone the
    `main` branch instead of a tag and run `make build` before `make up`
    (it takes a while and several GB of memory).

## What next

- [Feature tour](features.md): what this distribution adds to standard DSpace.
- [Installation](installation.md): the same steps in detail, and the first
  tasks after the start (communities and collections, database tuning).
- [Taking over an existing DSpace 7/8/9](adopt.md): `make adopt` moves an
  existing installation, with its files and statistics, into the stack.
- [Operations](operations.md): backups, upgrades, logs.
