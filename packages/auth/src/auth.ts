import { betterAuth, type BetterAuthPlugin } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { admin } from "better-auth/plugins";
import type { Db } from "@app/db";

export type AppRole = "admin" | "user";

// The app administers users through @app/core (audited, re-checked against the DB), and /api/auth/*
// is a public path: every HTTP endpoint the admin plugin registers is switched off.
export const ADMIN_DISABLED_PATHS = [
  "/admin/ban-user",
  "/admin/create-user",
  "/admin/get-user",
  "/admin/has-permission",
  "/admin/impersonate-user",
  "/admin/list-user-sessions",
  "/admin/list-users",
  "/admin/remove-user",
  "/admin/revoke-user-session",
  "/admin/revoke-user-sessions",
  "/admin/set-role",
  "/admin/set-user-password",
  "/admin/stop-impersonating",
  "/admin/unban-user",
  "/admin/update-user",
];

/** No limiter counter older than this is read again. Keep every window below at or under it. */
export const LONGEST_RATE_LIMIT_WINDOW_SECONDS = 3600;

export function createAuth(opts: {
  db: Db;
  secret: string;
  baseURL: string;
  plugins?: BetterAuthPlugin[];
  /** Must not throw and should not wait for delivery: better-auth awaits it, so its latency is observable. */
  onResetPassword?: (a: { email: string; url: string }) => Promise<void>;
}) {
  return betterAuth({
    database: drizzleAdapter(opts.db, { provider: "pg" }),
    secret: opts.secret,
    baseURL: opts.baseURL,
    // Invite-only: accounts are created server-side via createUserWithPassword, never by a public endpoint.
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      revokeSessionsOnPasswordReset: true,
      // Left undefined without a callback: better-auth then answers /request-password-reset with 400.
      ...(opts.onResetPassword
        ? {
            sendResetPassword: async ({ user, url }: { user: { email: string }; url: string }) =>
              opts.onResetPassword!({ email: user.email, url }),
          }
        : {}),
    },
    // Verified against better-auth 1.7.31 (dist/api/rate-limiter/index.mjs):
    // - `enabled` defaults to production only, so it is set explicitly and tests exercise the real limiter.
    // - A rule in customRules replaces the built-in special rules (sign-in 3 per 10 s, reset 3 per 60 s).
    // - /get-session has no special rule, so the global rule would apply to it; every page load calls it,
    //   so `false` switches the limit off for that path.
    // Counters live in the rate_limit table, so a restart or deploy does not reset them and every web container
    // shares them (docs/INSTALL.md, Security notes).
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 100,
      customRules: {
        // Per IP, and a center shares one NAT address like sign-in; the per-address hourly dedupe on the
        // reset mail (apps/web reset-mail) is what stops mail-bombing a victim.
        "/request-password-reset": { window: LONGEST_RATE_LIMIT_WINDOW_SECONDS, max: 30 },
        // The emailed link carries its token in the path, and a counter's key is the path. The POSTs that request
        // and perform a reset stay limited.
        "/reset-password/*": false,
        // A class of up to 100 students signs in from one NAT address at test start.
        "/sign-in/email": { window: 60, max: 60 },
        "/get-session": false,
      },
    },
    advanced: {
      // Behind a reverse proxy, x-forwarded-for holds proxy hops and better-auth refuses a
      // multi-hop value, which would put every user in one shared bucket. Option name verified in
      // @better-auth/core 1.7.31 utils/ip.mjs.
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip", "x-forwarded-for"] },
    },
    session: {
      additionalFields: {
        // Active tenant is read from the DB row on every request (spec §6.1), so a membership change
        // takes effect immediately. Never enable session.cookieCache: it would serve a stale value.
        activeTenantId: { type: "string", required: false, input: false },
      },
    },
    disabledPaths: ADMIN_DISABLED_PATHS,
    // `user.role` and the ban columns come from the admin plugin; all are input:false, so no client can set them.
    plugins: [
      admin({
        defaultRole: "user",
        adminRoles: ["admin"],
        bannedUserMessage: "Tài khoản đã bị khoá. Vui lòng liên hệ quản trị.",
      }),
      ...(opts.plugins ?? []),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
