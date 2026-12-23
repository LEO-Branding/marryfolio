# Marryfolio

Marryfolio is a self-hosted wedding planner and online invitation app. One workspace is one wedding: the couple edit
their invitation from a set of templates, manage guests and per-guest links, collect RSVPs, plan the schedule and
budget, record money gifts and print invitation cards. The interface is in Vietnamese and Japanese.

This repository is the community edition, version 2.0.0. It is published as one commit per release.

- **Install it:** [docs/INSTALL.md](docs/INSTALL.md) · [Tiếng Việt](docs/INSTALL.vi.md) · [日本語](docs/INSTALL.ja.md)
- **Licence:** GNU Affero General Public License, version 3 ([LICENSE](LICENSE)). Third-party parts keep their own
  licences: bundled fonts are under the SIL Open Font License 1.1. Each template's `LICENSES.md` lists them.
- **Changes per release:** [CHANGELOG.md](CHANGELOG.md)
- **Contributing:** [CONTRIBUTING.md](CONTRIBUTING.md). Contributions need a signed [CLA](CLA.md).
- **Security reports:** [SECURITY.md](SECURITY.md)

## Layout

| Path | Role |
| --- | --- |
| `apps/web` | Next.js app: sign-in, the couple's workspace, guest pages, platform admin |
| `apps/jobs` | `app-job` command-line jobs (mail sending, bootstrap, demo seed, …) |
| `packages/shared` | Environment validation, logger, dates, formatting |
| `packages/db` | Database schema (Drizzle) and SQL migrations |
| `packages/auth` | Sign-in and sessions |
| `packages/core` | Workspaces, members, roles, entitlements, audit log, mail templates, files, import and export |
| `packages/app-config` | App name, roles and permissions, the edition's module list |
| `packages/module-wedding` | Weddings, events, guests, RSVP, schedule, budget, gifts, printing |
| `packages/calendar` | Lunar calendar and Japanese rokuyō |
| `packages/mail` | Mail sending (Resend) |
| `packages/invitation-schema` | Invitation content schema and validation |
| `packages/invitation-templates` | The invitation templates and their renderer |
| `infra/docker/Dockerfile` | The production image |

## Development

Requirements: pnpm 9 (it downloads the pinned Node.js 22 by itself) and a PostgreSQL 17 database.

```sh
pnpm install
set -a; . ./.env.example; set +a  # development values; edit DATABASE_URL for your local database
pnpm db:migrate
pnpm dev                          # http://localhost:3000
```

Sign-up is closed. The `bootstrap` job creates the first workspace and prints the invite link its owner opens to
set a password: set `APP_BASE_URL` (the link is built from it), then run
`pnpm job bootstrap --tenant-name "Lan & Minh" --tenant-slug lan-minh --admin-email owner@example.com`. Section 5 of
[docs/INSTALL.md](docs/INSTALL.md) has the details.

| Command | What it does |
| --- | --- |
| `pnpm build` / `pnpm lint` / `pnpm typecheck` | Build, lint, type-check the whole workspace |
| `pnpm test` | Unit and integration tests; integration tests need `DATABASE_URL` and fail without it |
| `pnpm db:generate` | Write a new SQL migration after a schema change |
| `pnpm db:migrate` / `pnpm db:reset` | Apply migrations / drop everything (refused in production) |
| `pnpm job <name>` | Run an `app-job` locally (`pnpm job list` shows them) |

## Licence and source offer

Copyright © 2026 LEO Branding.

This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General
Public License, version 3, as published by the Free Software Foundation. It is distributed in the hope that it will
be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR
PURPOSE. See [LICENSE](LICENSE) for the full text.

If you run a modified version of this program for other people over a network, section 13 of the licence requires
you to offer those users the source code of your version. The unmodified source is at
https://github.com/LEO-Branding/marryfolio.
