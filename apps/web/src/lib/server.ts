// Chỉ dùng ở server runtime Node.js. Không import từ proxy.ts — edge runtime không chạy được postgres/pino.
import "server-only";

import { loadEnv } from "@app/shared/env";
import { createLogger } from "@app/shared/logger";
import { createDb, schema } from "@app/db";
import { nextCookies } from "better-auth/next-js";
import { createAuth } from "@app/auth";
import { appName, assertEditionConfig, mailTemplates } from "@app/app-config";
import { dispatchNow, safeErr } from "@app/core";
import { mailConfigStatus, optionalMailDomain, requireMailer } from "./mail";
import { requestLocale } from "./request-locale";
import { sendResetMail } from "./reset-mail";

// globalThis singleton — Next dev hot-reload re-evaluates modules; không được tạo pool mới mỗi lần.
function makeServer() {
  assertEditionConfig();
  const env = loadEnv();
  const { db, sql } = createDb(env.DATABASE_URL);
  const logger = createLogger({ version: env.APP_VERSION, sha: env.GIT_SHA, level: env.LOG_LEVEL });
  // nextCookies lets server actions that call auth.api.signInEmail set the session cookie.
  const auth = createAuth({
    db,
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    plugins: [nextCookies()],
    onResetPassword: async ({ email, url }) => {
      // Never throws: an error here would be a 500 only for registered emails, which reveals them.
      let mailDomain: string | null = null;
      try {
        mailDomain = optionalMailDomain();
      } catch (err) {
        logger.error({ err: safeErr(err) }, "reset mail skipped: APP_MAIL_DOMAIN is malformed");
        return;
      }
      if (mailDomain === null) {
        logger.error("reset mail skipped: APP_MAIL_DOMAIN is not set");
        return;
      }
      if (mailConfigStatus() === "unconfigured") {
        logger.error("password reset cannot deliver: no RESEND_API_KEY and APP_MAIL_DRY_RUN is not 1");
      }
      await sendResetMail(
        {
          db,
          templates: mailTemplates,
          mailDomain,
          appName,
          log: logger,
          dispatch: async (id) => dispatchNow({ db, mailer: requireMailer(), log: logger, now: () => new Date() }, id),
          locale: requestLocale,
        },
        { email, url },
      );
    },
  });
  return { env, db, sql, logger, auth };
}

type Server = ReturnType<typeof makeServer>;

// Env bị "đóng băng" trong singleton — đổi .env.local phải restart dev server mới có hiệu lực.
const g = globalThis as typeof globalThis & { __appServer?: Server };

export const server: Server = (g.__appServer ??= makeServer());
export const { env, db, sql, logger, auth } = server;
export { schema };
