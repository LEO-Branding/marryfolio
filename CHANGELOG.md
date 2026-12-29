# Marryfolio changelog

## 2.2.2

- **Public sign-up (optional).** With `APP_PUBLIC_SIGNUP=1`, visitors create their own account and workspace at `/signup`
  from a link sent by email, and `/terms`, `/privacy` and `/legal` show who operates the site. It is off by default.
  Read "Public sign-up" in `docs/INSTALL.md` before turning it on: it needs the `LEGAL_*` values, email and a daily job.
- **Workspace suspension.** A platform admin can suspend a workspace with a reason and lift it again; its data is kept.
- Sign-in and password-reset limits are counted in the database, so a restart no longer resets them. The database then
  holds client addresses. Schedule `app-job signup-cleanup` to delete old ones, also when sign-up is off.
- The site has a `favicon.ico`.
- `/api/auth/*` answers only the sign-in, sign-out, session and password-reset calls the app itself makes; anything else
  is a 404. If your fork calls another endpoint, add it to `apps/web/src/lib/auth-routes.ts`.
- **Upgrade:** follow section 10 of `docs/INSTALL.md`. Migration `0006` only adds tables and columns.

## 2.0.0

- First public release of the community edition, under the GNU Affero General Public License, version 3.
- The migration history starts at `0000` and is the same as in the earlier 1.x source releases, so a 1.x database
  upgrades with `pnpm db:migrate`.
- Three templates ship with this edition: `vn-lich-son`, `vn-sen-hong` and `jp-yui`. The 1.x releases had five more.
  **Before you upgrade a 1.x site**, copy the folder of every other template your weddings use from the old
  `packages/invitation-templates/templates/` into the new one and run `pnpm --filter @app/invitation-templates gen`.
  Without it, an invitation published with a missing template stops opening. Those templates stay under the 1.x licence.
