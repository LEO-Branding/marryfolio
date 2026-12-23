# @app/web

Next.js 16 (App Router) app of the monorepo. Consumes the workspace packages (`@app/shared`, `@app/db`, `@app/auth`, `@app/core`, `@app/app-config`, `@app/module-wedding`, `@app/mail`) as raw TypeScript source via `transpilePackages`. Server-side singletons (env, db pool, logger, auth) live in `src/lib/server.ts`; the per-request tenant context is `getContext()` in `src/lib/context.ts`; route protection is `src/proxy.ts` (public routes in `src/lib/public-paths.ts`); health probe at `/api/health`.

## Run

From the repo root:

```bash
pnpm --filter @app/web dev        # dev server on http://localhost:3000
pnpm --filter @app/web build      # production build (standalone output)
pnpm --filter @app/web start      # serve the production build
pnpm --filter @app/web typecheck
pnpm --filter @app/web lint
```

Local env goes in `apps/web/.env.local` (gitignored) — see the repo docs for required variables (`DATABASE_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `DATA_DIR`).

## Webpack mode

The `dev`/`build` scripts pass `--webpack`, and `next.config.ts` sets `webpack.resolve.extensionAlias` (`.js` → `.ts`). **These are a matched pair — keep or remove them together.**

Why: the workspace packages use NodeNext-style imports with `.js` suffixes (`import { x } from "./client.js"` where the file is `client.ts`). Turbopack — the Next 16 default bundler — cannot resolve those to `.ts` sources in `transpilePackages` (open issue [vercel/next.js#82945](https://github.com/vercel/next.js/issues/82945); `turbopack.resolveExtensions` does not apply to extension-ful imports, and `resolveAlias` only aliases module names). `next dev/build --webpack` is the official, documented opt-out in Next 16 and webpack remains supported with no removal timeline.

Removal condition: either Turbopack gains `extensionAlias` parity (#82945 lands), or the internal packages drop the `.js` suffixes and switch their tsconfigs to `moduleResolution: "bundler"`, after which Turbopack works natively and both `--webpack` and the `extensionAlias` block can be deleted.

## Build-time env

`next build` imports `src/lib/server.ts` while collecting page data, which runs `loadEnv()` — it fails fast on missing/invalid env, so **builds require valid env values**. The postgres pool connects lazily, so dummy values are fine for building (no live DB needed). This matters for Docker image builds: pass dummy build args, supply real values at runtime.
