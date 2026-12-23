# Contributing to Marryfolio

Thank you for helping. This page says how changes get in.

## Before you write code

- **Bugs:** open an issue with the steps, what you expected and what happened. For a security problem, follow
  [SECURITY.md](SECURITY.md) instead of opening a public issue.
- **Features:** open an issue first and wait for a reply. This repository is a mirror that is published once per
  release from a separate development tree, so an accepted pull request is applied there and appears here in the
  next release commit, credited to you. A large change nobody agreed to beforehand is likely to be declined.

## Contributor Licence Agreement

Every contribution needs a signed Contributor Licence Agreement. The text is in [CLA.md](CLA.md).

Why: Marryfolio is released here under the GNU AGPL version 3 and is also offered under commercial terms. The CLA
lets the project keep doing both with your contribution in it. You keep the copyright of what you write.

How to sign: add this line to the description of your pull request, with your own name:

```text
I have read the Marryfolio CLA (CLA.md) and I agree to it. — <your full name>
```

A pull request without that line is not reviewed. If your employer owns what you write, they must agree as well.

## Making a change

1. Set up the project as the README describes (`pnpm install`, a PostgreSQL 17 database, `pnpm db:migrate`).
2. Keep the change small and on one subject. Add or update a test that fails without your change.
3. Before you open the pull request, these must pass:

   ```sh
   pnpm lint && pnpm typecheck && pnpm test && pnpm build
   ```

4. Rules the code follows:
   - Every business table has `tenant_id`; permission and tenancy decisions live in `packages/core`.
   - User-facing text goes through the message files, with both Vietnamese and Japanese strings.
   - A schema change comes with a migration from `pnpm db:generate` and a rollback note in
     `packages/db/migrations/MIGRATION_NOTES.md`.
   - No secrets, real e-mail addresses or real hostnames in code, tests or fixtures.

## Conduct

Be respectful and stay on the subject of the issue or pull request. Maintainers may lock or close threads that do
not.
