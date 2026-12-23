# Marryfolio changelog

## 2.0.0

- First public release of the community edition, under the GNU Affero General Public License, version 3.
- The migration history starts at `0000` and is the same as in the earlier 1.x source releases, so a 1.x database
  upgrades with `pnpm db:migrate`.
- Three templates ship with this edition: `vn-lich-son`, `vn-sen-hong` and `jp-yui`. The 1.x releases had five more.
  **Before you upgrade a 1.x site**, copy the folder of every other template your weddings use from the old
  `packages/invitation-templates/templates/` into the new one and run `pnpm --filter @app/invitation-templates gen`.
  Without it, an invitation published with a missing template stops opening. Those templates stay under the 1.x licence.
