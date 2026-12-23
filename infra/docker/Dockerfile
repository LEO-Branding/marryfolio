# syntax=docker/dockerfile:1
# Multi-stage build cho apps/web (Next.js standalone) trong pnpm monorepo.
# Build từ context = repo root: docker build -f infra/docker/Dockerfile .
#
# Layout standalone đã kiểm chứng THỰC TẾ trên disk (pnpm --filter @app/web build):
#   .next/standalone/apps/web/server.js          <- entry point
#   .next/standalone/apps/web/.next/             <- server build + manifests
#   .next/standalone/apps/web/node_modules/next  <- symlink vào .pnpm
#   .next/standalone/node_modules/.pnpm/         <- deps đã được trace
#   .next/standalone/packages/{shared,db,auth,...}/package.json
# .next/static và public KHÔNG nằm trong standalone — phải COPY riêng.

FROM node:22-alpine AS base
# Corepack đọc packageManager (pnpm@9.15.9) từ package.json; tắt prompt xác nhận tải.
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /repo

FROM base AS deps
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml .npmrc ./
# Trong image đã có sẵn Node 22 — bỏ use-node-version để pnpm không tải lại Node.
RUN sed -i '/use-node-version/d' .npmrc
# Phải copy package.json của MỌI workspace package — --frozen-lockfile yêu cầu tập
# importer khớp lockfile.
COPY apps/web/package.json apps/web/
COPY apps/jobs/package.json apps/jobs/
COPY packages/shared/package.json packages/shared/
COPY packages/calendar/package.json packages/calendar/
COPY packages/db/package.json packages/db/
COPY packages/auth/package.json packages/auth/
COPY packages/core/package.json packages/core/
COPY packages/app-config/package.json packages/app-config/
COPY packages/module-wedding/package.json packages/module-wedding/
COPY packages/invitation-schema/package.json packages/invitation-schema/
COPY packages/invitation-templates/package.json packages/invitation-templates/
COPY packages/mail/package.json packages/mail/
# Cache mount cho pnpm store — bump lockfile chỉ tải phần thiếu, không tải lại từ đầu.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm config set store-dir /pnpm/store && \
    pnpm install --frozen-lockfile

FROM deps AS build
COPY . .
# COPY . . ghi đè .npmrc từ context — phải sed lại lần nữa.
RUN sed -i '/use-node-version/d' .npmrc
ARG APP_VERSION=dev
ARG GIT_SHA=local
# ENV ở stage này chỉ phục vụ loadEnv() lúc build (collect page data).
# Giá trị RUNTIME do stage runner bake riêng — health route đọc env lúc chạy.
ENV APP_VERSION=$APP_VERSION GIT_SHA=$GIT_SHA NEXT_TELEMETRY_DISABLED=1
# Env giả để qua loadEnv() fail-fast khi build (chạy lúc collect page data).
# postgres pool connect lazy — KHÔNG cần DB thật lúc build (xem apps/web/README.md).
# Giá trị thật được cấp lúc runtime (compose/deploy).
ENV DATABASE_URL=postgresql://build:build@localhost:5432/build \
    BETTER_AUTH_SECRET=build-time-secret-not-used-at-runtime-x \
    BETTER_AUTH_URL=http://localhost:3000
RUN pnpm --filter @app/web build
# app-job: một file bundle (esbuild gộp workspace deps) để runner không cần node_modules đầy đủ.
RUN pnpm --filter @app/jobs bundle

FROM node:22-alpine AS runner
# Nhãn nguồn OCI tùy chọn: truyền --build-arg IMAGE_SOURCE=<repo URL> khi build.
ARG IMAGE_SOURCE=""
LABEL org.opencontainers.image.source="${IMAGE_SOURCE}"
WORKDIR /app
ENV NODE_ENV=production
# ARG không xuyên stage — phải khai báo lại ở runner rồi bake thành ENV, vì
# env.ts đọc APP_VERSION/GIT_SHA lúc RUNTIME (health route force-dynamic,
# không inline lúc build).
ARG APP_VERSION=dev
ARG GIT_SHA=local
ENV APP_VERSION=$APP_VERSION GIT_SHA=$GIT_SHA
RUN addgroup -S app && adduser -S app -G app
# DATA_DIR=/data → app ghi uploads vào /data/uploads (path.join(DATA_DIR, "uploads")).
# Named volume mount vào /data/uploads sẽ kế thừa ownership app:app ở lần dùng đầu.
RUN mkdir -p /data/uploads && chown -R app:app /data
ENV DATA_DIR=/data
COPY --from=build --chown=app:app /repo/apps/web/.next/standalone ./
COPY --from=build --chown=app:app /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=app:app /repo/apps/web/public ./apps/web/public
# app-job chạy từ cùng image với web: `docker compose run job app-job <verb>`.
COPY --from=build --chown=app:app /repo/apps/jobs/dist/app-job.mjs /app/jobs/app-job.mjs
RUN printf '%s\n' '#!/bin/sh' 'exec node /app/jobs/app-job.mjs "$@"' > /usr/local/bin/app-job && chmod 755 /usr/local/bin/app-job
USER app
EXPOSE 3000
ENV HOSTNAME=0.0.0.0 PORT=3000
# /api/health: 200 khi DB ok, 503 khi degraded. Alpine có wget (busybox).
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "apps/web/server.js"]
