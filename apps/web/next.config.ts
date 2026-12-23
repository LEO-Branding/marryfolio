import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const nextConfig: NextConfig = {
  output: "standalone",
  // Above this Next truncates a proxied body silently; storeUpload's own size check stays the real gate.
  experimental: { proxyClientMaxBodySize: "25mb" },
  // Next externalizes a package only when apps/web itself depends on it (see package.json). Bundled into the dev
  // vendor chunk instead, file-type cannot resolve its own dependency (strtok3) and every upload 500s.
  serverExternalPackages: ["file-type"],
  transpilePackages: [
    "@app/shared",
    "@app/calendar",
    "@app/db",
    "@app/auth",
    "@app/core",
    "@app/app-config",
    "@app/module-wedding",
    "@app/mail",
    "@app/invitation-schema",
    "@app/invitation-templates",
  ],
  // Workspace packages là TS source thuần (NodeNext, import "./x.js" → file x.ts).
  // Webpack cần extensionAlias để map .js → .ts khi transpile các package đó.
  webpack: (config) => {
    config.resolve.extensionAlias = {
      ".js": [".ts", ".tsx", ".js"],
      ".mjs": [".mts", ".mjs"],
    };
    // exceljs → unzipper names this SDK in its open-from-S3 helper, which nothing here calls and which is not installed.
    config.resolve.alias = { ...config.resolve.alias, "@aws-sdk/client-s3": false };
    return config;
  },
};

export default withNextIntl(nextConfig);
