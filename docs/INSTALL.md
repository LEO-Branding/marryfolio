# Marryfolio – Wedding Planner: installation guide

This guide takes you from the source code to a running site on your own server: a couple's workspace,
their online invitation, guest links, RSVP and printed cards. Translations: [Tiếng Việt](INSTALL.vi.md),
[日本語](INSTALL.ja.md).

The app runs as two containers: the web app and PostgreSQL. A reverse proxy in front of them provides HTTPS. One
*workspace* is one wedding: the couple who own it sign in, edit their invitation, manage guests and read the
answers. Guests never need an account. They open a personal link.

## 1. Requirements

- **A Linux server.** 2 vCPU, 2 GB RAM and 20 GB of disk are enough for a few hundred guests per wedding. More
  disk is needed only for photos the couples upload (default limit: 2 GB per workspace).
- **Docker Engine 24 or newer with the Compose plugin** (`docker compose version`).
- **unzip** and **pnpm 9.** pnpm is used on the server only to run database migrations. It downloads the Node.js
  version the project pins (22.14.0) by itself, so you do not install Node.js separately. Install pnpm with its
  standalone installer (`curl -fsSL https://get.pnpm.io/install.sh | sh -`) or `corepack enable`.
- **A domain name** pointing at the server, and a reverse proxy that serves it over HTTPS. Caddy is used in the
  example below, but nginx or Traefik work too.
- **Optional: a [Resend](https://resend.com) account for email,** with a verified sending domain. Without email,
  the app still works. It shows every invite link on screen for you to send yourself. Two things need email: the
  "forgot password" link and the RSVP notifications to the couple. Set up email before real users depend on them.
  Public sign-up (section 5) needs email too, and while it is on a member's invite is not shown on screen.

## 2. Get the code

Download the source archive of a release from https://github.com/LEO-Branding/marryfolio/releases (one zip with a single
top-level folder) and unpack it into `/srv/wedplan`. A clone of the repository in that directory works the same.

```sh
sudo mkdir -p /srv/wedplan && sudo chown "$USER" /srv/wedplan
unzip -q <archive>.zip -d /tmp/wedplan-src
cp -a /tmp/wedplan-src/*/. /srv/wedplan/ && rm -rf /tmp/wedplan-src
cd /srv/wedplan
```

Keep this directory. You build the image from it, run migrations from it and upgrade it later. The archive has no
git history. If you plan to change the code, run `git init` and commit once right away, so that a later upgrade
shows your changes as a diff.

## 3. Configure the environment

Create `/srv/wedplan/.env.production`. The app validates its variables when it starts and refuses to start with a
message that names any missing or invalid variable, so a typo shows up immediately. Never commit this file.

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | yes | PostgreSQL connection string, `postgresql://…`. Inside Compose the host is `db` (see section 4). |
| `BETTER_AUTH_SECRET` | yes | Random secret of at least 32 characters for sessions. Generate one with `openssl rand -base64 48`. Changing it signs everyone out. |
| `BETTER_AUTH_URL` | yes | The public URL of the site, e.g. `https://invite.example.com`. |
| `APP_BASE_URL` | yes | The same public URL. The command-line jobs refuse to start without it. It is used in the links that mail and the jobs build. |
| `APP_MAIL_DOMAIN` | for email | Your sending domain as verified in Resend, lowercase (e.g. `example.com`). |
| `RESEND_API_KEY` | for email | A Resend API key with **full access**. The mail job reads delivery status back. |
| `APP_MAIL_DRY_RUN` | no | Only the value `1` has an effect: mail is recorded but never sent. For test servers only. Never set it in production. |
| `APP_PUBLIC_SIGNUP` | no | Only the value `1` has an effect: visitors can create their own workspace (section 5, Public sign-up). |
| `LEGAL_SELLER_NAME`, `LEGAL_SELLER_ADDRESS`, `LEGAL_SELLER_EMAIL`, `LEGAL_EFFECTIVE_DATE` | with sign-up | Who operates the site, shown on the terms, privacy and operator pages. The date is `YYYY-MM-DD` and is also the version of the terms. `LEGAL_SELLER_PHONE` is optional. |
| `APP_TENANT_UPLOAD_QUOTA_MB` | no | Upload limit per workspace in MB (default 2048). |
| `LOG_LEVEL` | no | `fatal`, `error`, `warn`, `info` (default), `debug` or `trace`. |
| `APP_ENV` | no | Set to `production` to make `/api/health` report unhealthy while email is not configured. Use it once you have set up email. |
| `TELEGRAM_BOT_TOKEN`, `OPS_TELEGRAM_CHAT_ID` | no | Telegram bot and chat that receive an alert when a scheduled job fails. |
| `APP_SEED_ALLOWED`, `APP_DEMO_PASSWORD` | no | Demo servers only: allow `app-job seed-demo` and set the demo accounts' password. Never set them in production. |

A minimal `.env.production`, with the values in angle brackets replaced:

```dotenv
DATABASE_URL=postgresql://app:<db password>@db:5432/wedplan
BETTER_AUTH_SECRET=<output of openssl rand -base64 48>
BETTER_AUTH_URL=https://invite.example.com
APP_BASE_URL=https://invite.example.com
```

The image already sets `NODE_ENV=production` and `DATA_DIR=/data` (uploaded files). `APP_VERSION` and `GIT_SHA` are
optional labels that appear on the health endpoint.

## 4. Run it with Docker Compose

Create `/srv/wedplan/compose.yml`:

```yaml
name: wedplan
services:
  db:
    image: postgres:17-alpine
    environment:
      POSTGRES_USER: app
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:?set POSTGRES_PASSWORD}
      POSTGRES_DB: wedplan
    # Published on the loopback interface only, so migrations can run from the server itself.
    ports:
      - "127.0.0.1:5432:5432"
    volumes:
      - pgdata:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U app -d wedplan"]
      interval: 5s
      timeout: 3s
      retries: 10
    restart: unless-stopped
  web:
    build:
      context: .
      dockerfile: infra/docker/Dockerfile
    image: wedplan-web:latest
    env_file: .env.production
    ports:
      - "127.0.0.1:3000:3000"
    volumes:
      - uploads:/data/uploads
    depends_on:
      db:
        condition: service_healthy
    restart: unless-stopped
volumes:
  pgdata:
  uploads:
```

Choose a strong database password and keep it outside the repository, for example in `/srv/wedplan/.env`. Compose
reads that file for `${POSTGRES_PASSWORD}`. Then, in `.env.production`:

```sh
DATABASE_URL=postgresql://app:<db password>@db:5432/wedplan
```

Build the image and start the database:

```sh
docker compose build web        # a few minutes the first time
docker compose up -d --wait db  # returns once PostgreSQL accepts connections
```

If the server already runs PostgreSQL on port 5432, change the db service's port mapping to e.g.
`127.0.0.1:55432:5432`, and use that port in the migration commands below.

Create the tables. Compose never migrates by itself, so run this once now and again after every upgrade. Use the
loopback address here, because migrations run on the server, not inside a container:

```sh
pnpm install --frozen-lockfile
DATABASE_URL='postgresql://app:<db password>@127.0.0.1:5432/wedplan' pnpm db:migrate
```

Start the app and check it:

```sh
docker compose up -d web
curl -fsS http://127.0.0.1:3000/api/health     # {"status":"ok",…}
```

### HTTPS

Point your reverse proxy at `127.0.0.1:3000`. With Caddy, which obtains certificates automatically, the whole
`/etc/caddy/Caddyfile` can be:

```
invite.example.com {
	reverse_proxy 127.0.0.1:3000 {
		header_up -Cf-Connecting-Ip
	}
	request_body {
		max_size 10MB
	}
}
```

The app accepts photos up to 8 MB and spreadsheet imports up to 5 MB, so 10 MB leaves headroom. The domain must be the
same as `BETTER_AUTH_URL`. The `header_up` line matters for security: see section 12.

### Scheduled jobs

Queued email is sent by the `mail` job every five minutes. Add it to the server's crontab (`crontab -e`):

```
*/5 * * * * cd /srv/wedplan && docker compose run --rm -T web app-job mail >> /var/log/wedplan-mail.log 2>&1
```

`docker compose run --rm web app-job list` shows every job. Without email configured, you can skip this.

## 5. The first admin

Create the first workspace and an invite link for its owner:

```sh
docker compose run --rm web app-job bootstrap \
  --tenant-name "Lan & Minh" --tenant-slug lan-minh --admin-email owner@example.com
```

The command prints an invite link (and emails it when email is configured). Open it, choose a name and a password,
and you are signed in as the workspace's admin. The invite link works once and expires after 7 days.

To run the site for several couples, also make yourself a **platform admin**. Platform admins see the
`/platform` area, where they create workspaces, invite each couple and lock accounts. Run this after you have
accepted the invite, because the command only promotes an existing account:

```sh
docker compose run --rm web app-job promote-platform-admin --email owner@example.com
```

Inside a workspace, admins invite members (to edit together) and viewers (read-only) under
**Settings → Members**. Roles matter: only admins can publish the invitation and print cards, and viewers never see
gift amounts or the budget.

### Public sign-up (optional)

With `APP_PUBLIC_SIGNUP=1`, visitors enter their email address at `/signup`, get a link that works once for 24 hours,
and create their own account and workspace. Leave it unset to keep creating workspaces yourself.

1. The pages at `/terms`, `/privacy` and `/legal` are drafts, not legal advice. Have them checked before you open
   sign-up.
2. Set `APP_TENANT_UPLOAD_QUOTA_MB` for your free disk space. Unset, every workspace a stranger creates may store
   2048 MB, and deleted files stay counted and stored; a full disk stops the whole site. The value is one for the whole
   deployment, so it also applies to existing workspaces: check what they already use before choosing it.
3. Set `APP_PUBLIC_SIGNUP=1`, the `LEGAL_*` values, `APP_MAIL_DOMAIN` and `RESEND_API_KEY`, then run
   `docker compose up -d web`. It cannot be combined with a demo deployment.
4. Straight after that restart, expire the invites that are still open, so that nobody keeps a link that could claim
   someone else's address. Not before it: until the new web app serves, a link can still be created and seen. An invite
   sent in between expires too; send it again.

   ```sh
   docker compose exec db psql -U app -d wedplan -c \
     "update invites set expires_at = now() where used_at is null and expires_at > now();"
   ```

5. Add the daily job that deletes sign-up requests older than 30 days, which the privacy page promises:

   ```
   30 18 * * * cd /srv/wedplan && docker compose run --rm -T web app-job signup-cleanup >> /var/log/wedplan-signup-cleanup.log 2>&1
   ```

While sign-up is on, the invite a workspace member sends from **Settings → Members** is only mailed: the link is not
shown, the mail uses the default text, and a workspace gets 10 invites per 24 hours. A workspace also gets at most
100 RSVP mails per 24 hours; answers past that are still saved, without a mail.

On `/platform` you can **suspend** a workspace with a reason: its members lose access and its invitation and guest
pages stop opening, the data is kept, and you can lift it again. Mail already queued is still sent. There is no
self-service deletion: when someone asks by mail for their data to be deleted, suspend the workspace first, then
delete its rows in the database and its folder under `/data/uploads/`, after taking a backup. Deleting the workspace's
rows does not delete people: also delete the user accounts that belonged only to that workspace (never a platform admin),
their rows in `signup_requests`, and the queued mail sent to their addresses. If account creation is
ever interrupted and someone is left with an account but no workspace, delete that user in the database so they can
sign up again.

## 6. Creating a wedding

Everything here happens in the app. Its interface is in Vietnamese and Japanese (switch with the language selector); the menu names below are English glosses, e.g. **Guests** is «Khách mời» / «ゲスト».

1. **Wedding → Create.** Pick the wedding type (Vietnamese or Japanese) and the public address
   `https://<your domain>/i/<slug>`. The type decides the ceremonies and the templates you can choose, and cannot be
   changed later.
2. **Events.** Add the ceremonies with date, time and place. Vietnamese weddings can also show the lunar date.
3. **Template.** Choose one of the invitation templates (section 7).
4. **Content.** Names, families, letter, photos, gift accounts. **Preview** shows the result.
5. **Publish.** The public page goes live. Later edits to the content or template reach guests only when you press
   **Republish**. Unpublishing takes the page offline again without losing content.
6. **Guests.** Add guests one by one or import a spreadsheet (**Guests → Import**). Each guest gets a personal
   link `/g/<token>` that opens their own invitation and RSVP form. If a link leaks, revoke it or issue a new one.
7. **RSVP.** Answers arrive under **RSVP**, and can be exported as CSV or Excel. When email is configured, the couple
   is also notified by email.
8. **Print.** **Guests → Print** builds printable cards (section 8).

The schedule, budget and gift ledger sit in the same sidebar. The couple fills them in as they plan.

## 7. Invitation templates

Three templates come vendored in `packages/invitation-templates/templates/<id>/`:

| ID | Name | Wedding type |
| --- | --- | --- |
| `vn-lich-son` | Lịch Son (vermilion calendar) | Vietnamese |
| `vn-sen-hong` | Sen Hồng (pink lotus) | Vietnamese |
| `jp-yui` | 結 Yui (the knot) | Japanese |

Every template has a web invitation and a printed card in three formats: A5, A6 and A5 folded. The bleed is 3 mm.

**Notes on the bundled content:**
- Change wording through the couple's editor. Customs-sensitive phrases are never hard-coded in a template.
- The sample couples, addresses and bank accounts are fictional, and the bank names do not exist.
- The sample gallery photos are AI-generated and show people who do not exist. Replace them with the couple's own
  photos, and do not present them as real people.

**Adding or changing a template.** Templates are self-contained folders: HTML, CSS, fonts and a `meta.json`. Their
data contract is the JSON Schema in `packages/invitation-schema` plus each template's `content.schema.json`. To
add one:

1. Copy its folder into `packages/invitation-templates/templates/<id>/`. Keep its `LICENSES.md` and every
   `assets/fonts/OFL-*.txt`.
2. Regenerate the registry with `pnpm --filter @app/invitation-templates gen`. The command fails on a template that
   breaks the contract.
3. Rebuild and restart: `docker compose build web && docker compose up -d web`.

Templates are rendered by a sanitizing renderer. A template cannot run scripts on the guest's page, and a couple
cannot inject HTML through their content.

## 8. Printed cards

**Guests → Print** (admins only) builds one card per guest, or for a filtered group:
- Each card carries the guest's invitation code and a QR to their personal invitation.
- When the couple set up bank accounts, the card also carries a gift QR (VietQR) whose transfer note holds the code,
  so gifts can be matched.
- Japanese templates normally leave the gift QR empty, because ご祝儀 is handed over in person.

Cards are made in the browser: press **Print / Save as PDF**, then:
- choose **Save as PDF** as the printer;
- set margins to **None** and turn on **Background graphics**;
- keep the scale at 100 %.

The PDF has one page per physical side. Print it double-sided, flipping on the short edge for the folded card.

- **Home or office printer:** use the format without bleed. Expect a thin white border, because most printers cannot
  print to the edge.
- **Print shop:** tick **with bleed**. A5, A6 and A5 folded add 3 mm on every edge, so the PDF page is 6 mm larger than the trim.
  No crop marks are drawn. Tell the shop the trim size (A5, A6, or A4 for the folded card) and the 3 mm bleed.
  Suggested stock: 250–300 gsm matte for flat cards, 200–250 gsm scored for the fold.
- **Large guest lists** are split into parts of 200 cards.

**VietQR.** If a gift QR does not open in a banking app, set the bank's 6-digit BIN explicitly in the gift account.
Otherwise it is looked up from the bank name. The QR is a plain bank-transfer code: the app processes no payments.

## 9. Backups

Back up two things: the database and the uploaded files. Keep the script and the dumps in their own directory,
outside `/srv/wedplan`: an upgrade (section 10) replaces that directory, and the image build reads everything in it.

```sh
sudo mkdir -p /srv/wedplan-backups && sudo chown "$USER" /srv/wedplan-backups
chmod 700 /srv/wedplan-backups   # the dumps hold guests' personal data
```

A daily cron job is enough for most sites:

```sh
#!/bin/sh
# /srv/wedplan-backups/backup.sh: run from cron, e.g. 30 2 * * * /srv/wedplan-backups/backup.sh
set -eu
dest=/srv/wedplan-backups
cd /srv/wedplan
stamp=$(date +%Y%m%d-%H%M)
docker compose exec -T db pg_dump -U app -d wedplan -Fc > "$dest/db-$stamp.dump"
docker run --rm -v wedplan_uploads:/data:ro -v "$dest":/backup alpine \
  tar czf "/backup/uploads-$stamp.tgz" -C /data .
find "$dest" -type f \( -name 'db-*.dump' -o -name 'uploads-*.tgz' \) -mtime +14 -delete
```

Copy `/srv/wedplan-backups` to another machine or to object storage. A backup that lives only on the same disk does not survive
that disk.

**Restore** onto a stopped app. Comment out the `mail` cron line until it is done:

```sh
docker compose stop web
docker compose exec -T db pg_restore -U app -d wedplan --clean --if-exists < /srv/wedplan-backups/db-<stamp>.dump
docker run --rm -v wedplan_uploads:/data -v /srv/wedplan-backups:/backup alpine \
  sh -c "find /data -mindepth 1 -delete && tar xzf /backup/uploads-<stamp>.tgz -C /data"
docker compose up -d web
```

Practise a restore on a test server once. It is the only way to know your backups work.

## 10. Upgrading

Upgrade only from an earlier release of this same product: its database migrations form one continuous history.

1. Read `CHANGELOG.md` and `packages/db/migrations/MIGRATION_NOTES.md` in the new archive.
2. Take a backup (section 9).
3. Unpack the new archive next to the old directory, copy your three settings files into it, and swap the
   directories. Unpacking over the old directory would leave files that the new version deleted.
   If the directory is a clone of the repository, run `git pull` in it instead of this step.

   ```sh
   unzip -q <new archive>.zip -d /tmp/wedplan-new
   cp /srv/wedplan/.env.production /srv/wedplan/.env /srv/wedplan/compose.yml /tmp/wedplan-new/*/
   old=/srv/wedplan-old-$(date +%Y%m%d-%H%M)
   mv /srv/wedplan "$old" && mv /tmp/wedplan-new/* /srv/wedplan && rmdir /tmp/wedplan-new
   cd /srv/wedplan
   ```

   The old code stays in `/srv/wedplan-old-<date>` for a rollback. Delete it once the new version has run well for a
   while.

   Coming from a 1.x release: also copy the folder of every template your weddings use that is not listed in section 7
   into `packages/invitation-templates/templates/`, then run `pnpm --filter @app/invitation-templates gen` after the
   install in step 4 and before the build. Without it, invitations published with those templates stop opening.

   If you changed the code, carry your changes over now (with `git diff` if you followed section 2).
4. Install, rebuild and migrate:

   ```sh
   pnpm install --frozen-lockfile
   docker compose build web
   DATABASE_URL='postgresql://app:<db password>@127.0.0.1:5432/wedplan' pnpm db:migrate
   docker compose up -d web
   curl -fsS http://127.0.0.1:3000/api/health
   ```

To roll back a release whose migration has already run, restore the backup from step 2 (section 9), then put the
old code back (the `/srv/wedplan-old-<date>` directory from step 3) and rebuild. Do not run the old code against the migrated database. `MIGRATION_NOTES.md` describes
each migration's manual rollback, and most of those rollbacks lose the data added since.

## 11. Licences

- **This software:** GNU Affero General Public License, version 3; see [`LICENSE`](../LICENSE) at the root of the
  repository. If you run a modified version for other people over a network, section 13 requires you to offer
  them its source code. Third-party parts keep their own licences: see each template's `LICENSES.md`.
- **Fonts:** every font bundled in the templates is licensed under the SIL Open Font License 1.1, with no Reserved
  Font Name.
  - You may serve the fonts from your server and sell or deploy sites that use them.
  - You may not sell the font files on their own.
  - Each font's `OFL-*.txt` must stay next to it, and each template's `LICENSES.md` must stay in place, in every
    copy you deploy or pass on.
  - Printed cards and PDFs are documents, not font distribution, so no licence condition applies to them.
- **Updates and support:** releases are published at https://github.com/LEO-Branding/marryfolio/releases.
  Support is by the community, through the issue tracker of that repository, best effort; there is no
  installation service.
- **Open-source dependencies:** the app is built on open-source packages under their own licences (mostly MIT,
  Apache 2.0 and ISC). `pnpm licenses list --prod` prints them.
- **Sample content:** the photos, names, addresses and bank details in the template samples are fictional demo
  content (section 7).

## 12. Security notes

- **Rate limits.** Sign-in and password-reset limits are counted in the database, per client address, so a restart
  does not reset them. The database stores those addresses. There is no separate limit per account.
- **Run one web container.** The RSVP limits and the demo limits are counted in memory, per container. Two containers
  would each allow the full limit.
- **Client IP behind your proxy.** The rate limits key on the client's address, read from `CF-Connecting-IP` first
  and then from the first `X-Forwarded-For` entry.
  - Without Cloudflare in front, your proxy must remove a client-sent `CF-Connecting-IP`, or a client could choose
    its own limit bucket. The Caddy example in section 4 does this with `header_up -Cf-Connecting-Ip`.
  - With Cloudflare in front, keep the header and drop that line, but only if the server accepts web traffic from
    Cloudflare alone (a Cloudflare Tunnel, or a firewall that admits only Cloudflare's address ranges). Otherwise a
    client can bypass Cloudflare, reach the server directly and send its own `CF-Connecting-IP`.
  - With nginx, set `proxy_set_header X-Forwarded-For $remote_addr;` (not `$proxy_add_x_forwarded_for`, which keeps
    the client's own value first) and `proxy_set_header CF-Connecting-IP "";`.
- **Keep the database private.** The Compose file publishes PostgreSQL on `127.0.0.1` only. Never change that
  mapping to a public address.
- **Secrets stay out of the code.** `.env.production` and `.env` hold every secret. Keep them out of git and out of
  any copy of the code you pass on. The image build never reads them.
- **The health endpoint is public.** `/api/health` shows the app's `version` and `sha` labels to anyone. If that
  matters to you, leave `APP_VERSION` and `GIT_SHA` unset, or block the path in your proxy for outside callers.
- **Uploaded files are always downloads.** Stored files are served with `Content-Disposition: attachment` and
  `X-Content-Type-Options: nosniff`, so an uploaded file never runs in the browser as a page.
- **Password reset does not reveal accounts.** The reset form answers the same way for known and unknown addresses.
  A completed reset signs that user out everywhere.

## 13. Troubleshooting

| Symptom | Check |
| --- | --- |
| The web container restarts and its log says `Invalid environment variables` | The log names the variable. Fix `.env.production`, then `docker compose up -d web`. |
| `/api/health` answers 503 | The database is unreachable (check `DATABASE_URL` and `docker compose ps db`), or `APP_ENV=production` is set while email is not configured. |
| Pages error after an upgrade | Migrations did not run. Run `pnpm db:migrate` (section 10). |
| Invite or reset emails never arrive | Check the `mail` cron job and its log, that `RESEND_API_KEY` has full access, and that `APP_MAIL_DOMAIN` is verified in Resend. Meanwhile, copy the invite link shown on screen. |
| Sign-in loops or cookies are rejected | `BETTER_AUTH_URL` must be exactly the public `https://` address the browser uses. |
| A guest link shows "not found" | The link was revoked or reissued, or the invitation is not published yet. |
