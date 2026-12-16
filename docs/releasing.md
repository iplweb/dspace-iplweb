# Releasing

A release publishes all six images of the stack on the GitHub Container
Registry, for `linux/amd64` only (0.4.0 and earlier were also built for
`linux/arm64`; on an arm64 host build the images yourself with `make build`):

| Image | Tags |
|---|---|
| `ghcr.io/iplweb/dspace-backend` | `<version>-dspace<DSpace version>`, `<version>`, `latest` |
| `ghcr.io/iplweb/dspace-frontend` | same |
| `ghcr.io/iplweb/dspace-solr` | same |
| `ghcr.io/iplweb/dspace-cron` | same (also used by the `cron-auth` service) |
| `ghcr.io/iplweb/dspace-configurator` | same |
| `ghcr.io/iplweb/dspace-backup` | same (scheduled backups and health checks, [Backups and monitoring](backup.md)) |

`docker-compose.yml` refers to the first form (`0.1.0-dspace10.1`), so an
installation checked out at a release tag runs exactly the images of that
release. `<version>` and `latest` are only set for a final release, not for a
pre-release (`VERSION` with a suffix, e.g. `0.2.0-rc.1`). The MCP server image
is released separately, from [iplweb/dspace-mcp](https://github.com/iplweb/dspace-mcp).

**A published tag is never overwritten.** The release workflow refuses to run
when any of the tags already exists; a change after a release means a new
version.

## Cutting a release

1. On `main`, with CI green:
    - `VERSION` — the new stack version, e.g. `0.2.0`;
    - `DSPACE_VERSION` in the `Makefile` — only when the DSpace release changes
      (a new DSpace major also means a new stack major);
    - `docker-compose.yml` — the six image tags (`<version>-dspace<DSpace version>`)
      and the `STACK_VERSION` / `DSPACE_VERSION` build arguments, and
      `DSPACE_IPLWEB_VERSION` of the `plain` service (the footer's version);
      `make check-version` must say `OK`;
    - README.md and the docs — the tag to clone (`--branch v<version>`,
      `git checkout v<version>`) and the configurator image in the `docker run`
      lines (`dspace-configurator:<version>-dspace…`); `make check-version` lists
      every place that still names the previous release. The documentation
      site is rebuilt from `main` on push, so it shows the new tag a little
      before the images are published (about an hour, step 4);
    - `CHANGELOG.md` — move the entries from `[Unreleased]` under
      `## [0.2.0] - YYYY-MM-DD` (today's date). This section becomes the
      release notes; the workflow refuses a missing or undated one.
2. Commit, push, wait for CI.
3. Tag the commit and push the tag:

        git tag -a v0.2.0 -m "dspace-iplweb 0.2.0"
        git push origin v0.2.0

4. Follow the *Release* workflow in the Actions tab (about an hour, most of
   it the frontend build). When it is done, check the release page and the
   packages.

Before the first release of a new DSpace version, try the build locally
(`make build`) or let CI build it on a branch: CI builds every image on each
push and pull request.

## What the workflows do

`.github/workflows/ci.yml`, on every push to `main`, every pull request and on
demand:

- lint: `shellcheck` (all `*.sh`), `ruff` (classic default rules), `yamllint`
  (`.github/yamllint.yml`), `actionlint`;
- tests: `python3 -m unittest discover -s tests` (scripts) and the
  configurator's `pytest` (`images/configurator`);
- `make check-version`, and `docker compose config` on a `.env` made by
  `make init` (also with the `tools` profile and the behind-proxy and adopt
  overlays);
- `mkdocs build --strict`;
- a build of all six images for `linux/amd64`, not pushed, with the layers
  kept in the GitHub Actions cache (which the release build reuses).

`.github/workflows/release.yml`, on a pushed tag `v*`:

1. **prepare** — the tag must be `v` + `VERSION`; `make check-version`; a dated
   `CHANGELOG.md` section; the tests; and none of the image tags may exist on
   ghcr.io yet (`.github/scripts/check-not-published.sh`).
2. **build** — one job per architecture on a native GitHub runner
   (`ubuntu-24.04` and `ubuntu-24.04-arm`; no emulation). `docker buildx bake`
   reads `docker-compose.yml`, so build arguments and the dependencies of
   `cron` and `configurator` on the `backend` / `frontend` images of the same
   build are exactly those of `make build`. The frontend is built first and
   alone (the Angular build needs about 4 GB), then the rest. Images are pushed
   by digest, untagged, with provenance (`mode=max`) and SBOM attestations.
3. **publish** — checks the tags once more, then for each image merges the two
   per-architecture digests into one multi-platform image with all its tags
   (`docker buildx imagetools create`).
4. **release** — creates the GitHub release with the `CHANGELOG.md` section and
   the list of images as notes (marked pre-release for a suffixed version).

Only the built-in `GITHUB_TOKEN` is used (`packages: write`, `contents: write`
for the release); no other secrets.

## First release: check that the packages are public

Packages pushed by the workflow of a public repository are linked to it and,
in the `iplweb` organization, came out public (0.1.0). If a new package ever
shows as **Private** on <https://github.com/orgs/iplweb/packages>, open it →
*Package settings* → *Danger Zone* → *Change package visibility* → *Public*,
and check under *Manage Actions access* that `dspace-iplweb` has the *Write*
role.

Check anonymously, e.g. `docker logout ghcr.io; docker pull ghcr.io/iplweb/dspace-configurator:0.5.0-dspace10.2`;
a private package answers `denied`.

## When a release fails

- **prepare** failed: nothing was published. Fix the cause, then move the tag
  (`git tag -f -a v0.2.0 …; git push -f origin v0.2.0`) or tag a new version.
- **build** failed: only untagged digests were pushed (invisible to users).
  *Re-run failed jobs* in the Actions tab, or fix and move the tag as above.
- **publish** failed half way: some images may already carry the tags, and the
  workflow will now refuse them. Release the next patch version, or delete the
  partially published versions in the package settings and re-run.
- **release** failed (images published, no GitHub release): *Re-run failed
  jobs*, or create the release by hand with the `CHANGELOG.md` section.

`latest` follows the most recent final release that was tagged. Releasing a fix
for an older line (e.g. `0.1.1` after `0.2.0`) moves `latest` back to it; use a
pre-release version or retag `latest` afterwards in that case.

## Runner limits

GitHub's standard runners for public repositories have 4 CPUs and 16 GB of
memory, on both architectures. The frontend build (Angular SSR, about 4 GB with
`NODE_OPTIONS=--max_old_space_size=4096` from its Dockerfile) runs alone to keep
memory well below that; the jobs free unused preinstalled SDKs for disk space.
A cold build (no cache) takes roughly an hour per architecture; the jobs time
out after three hours. The GitHub Actions cache (10 GB per repository) holds
the layers per image and architecture; when it is evicted, builds are only
slower.
