import { createHash, randomBytes } from "node:crypto";
import { LONGEST_RATE_LIMIT_WINDOW_SECONDS, removeUserAfterFailure, type Auth } from "@app/auth";
import { and, eq, gt, isNull, lt, schema, sql, type Db } from "@app/db";
import type { Locale } from "@app/shared/locale";
import { createAccount } from "../accounts.js";
import { audit } from "../audit.js";
import { InvalidStateError, ValidationError } from "../errors.js";
import type { MailTemplates } from "../mail/templates.js";
import { isUniqueViolation } from "../platform.js";
import type { DbOrTx } from "./context.js";
import { workspaceSlug } from "./slug.js";
import { createTenant } from "./tenants.js";

export const SIGNUP_COUNTRIES = {
  vn: { timezone: "Asia/Ho_Chi_Minh", locale: "vi" },
  jp: { timezone: "Asia/Tokyo", locale: "ja" },
} as const;
export type SignupCountry = keyof typeof SIGNUP_COUNTRIES;

export const SIGNUP_LIMITS = {
  addressCooldownMinutes: 15,
  addressPerDay: 5,
  ipPerHour: 10,
  sitePerDay: 300,
};

const LINK_TTL_HOURS = 24;
const RETENTION_DAYS = 30;
const SLUG_ATTEMPTS = 5;
const MAX_NAME = 200;
const MAX_WORKSPACE_NAME = 80;

// Lookup goes through the DB unique index on token_hash; the hash is never compared in JS.
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

const requests = schema.signupRequests;

const countSince = sql<number>`count(*)`.mapWith(Number);
const within = (amount: number, unit: "mins" | "hours") =>
  gt(requests.createdAt, unit === "mins" ? sql`now() - make_interval(mins => ${amount})` : sql`now() - make_interval(hours => ${amount})`);

/** Never says whether the address is known. mailId is null when the address limit swallowed the request. */
export async function requestSignup(
  db: Db,
  input: {
    email: string;
    ipHash: string;
    locale: Locale;
    termsVersion: string;
    mail: { templates: MailTemplates; baseUrl: string; mailDomain: string; appName: string };
    onSiteLimit?: () => void;
  },
  limits: typeof SIGNUP_LIMITS = SIGNUP_LIMITS,
): Promise<{ mailId: string | null }> {
  const email = input.email.trim().toLowerCase();
  const base = input.mail.baseUrl.replace(/\/+$/, "");
  return db.transaction(async (tx) => {
    // Counting and inserting must not interleave, or concurrent requests all pass the same count.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('signup_requests'))`);
    const count = async (where: ReturnType<typeof and>) => {
      const [row] = await tx.select({ n: countSince }).from(requests).where(where);
      return row?.n ?? 0;
    };
    // Both run before the address is looked at, so the refusal is the same for a known and an unknown one.
    if ((await count(and(eq(requests.ipHash, input.ipHash), within(1, "hours")))) >= limits.ipPerHour) {
      throw new InvalidStateError("signup_busy");
    }
    if ((await count(within(24, "hours"))) >= limits.sitePerDay) {
      input.onSiteLimit?.();
      throw new InvalidStateError("signup_busy");
    }
    const sameAddress = eq(requests.email, email);
    if (
      (await count(and(sameAddress, within(limits.addressCooldownMinutes, "mins")))) > 0 ||
      (await count(and(sameAddress, within(24, "hours")))) >= limits.addressPerDay
    ) {
      return { mailId: null };
    }

    const [known] = await tx.select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.email, email));
    // A known address still gets a row, so it counts towards the limits; its token is never sent anywhere.
    const token = randomBytes(32).toString("base64url");
    await tx.insert(requests).values({
      email,
      tokenHash: hashToken(token),
      ipHash: input.ipHash,
      locale: input.locale,
      termsVersion: input.termsVersion,
      expiresAt: sql`now() + make_interval(hours => ${LINK_TTL_HOURS})`,
    });
    const { appName, mailDomain } = input.mail;
    const queued = await input.mail.templates.send(tx, {
      tenantId: null,
      to: email,
      mailDomain,
      locale: input.locale,
      ...(known
        ? {
            key: "core.signupExisting",
            vars: { appName, loginUrl: `${base}/login`, resetUrl: `${base}/forgot-password` },
          }
        : { key: "core.signup", vars: { appName, signupUrl: `${base}/signup/${token}` } }),
    });
    return { mailId: queued?.id ?? null };
  });
}

const usable = (token: string) =>
  and(eq(requests.tokenHash, hashToken(token)), isNull(requests.usedAt), gt(requests.expiresAt, sql`now()`));

/** Consumes nothing: a mail scanner opening the link must not burn it. */
export async function peekSignup(db: Db, token: string): Promise<{ email: string }> {
  const [row] = await db.select({ email: requests.email }).from(requests).where(usable(token));
  if (!row) throw new InvalidStateError("signup_link_invalid");
  return row;
}

function requireName(path: string, value: string, max: number): string {
  const v = value.trim();
  if (v === "") throw new ValidationError([{ path, message: "required" }]);
  if (v.length > max) throw new ValidationError([{ path, message: "too_long" }]);
  return v;
}

async function createWorkspaceTenant(tx: DbOrTx, name: string, timezone: string): Promise<{ id: string; slug: string }> {
  for (let attempt = 1; ; attempt++) {
    const slug = workspaceSlug(name);
    try {
      // A savepoint per attempt: a unique violation would otherwise abort the whole transaction.
      const { id } = await tx.transaction((sp) => createTenant(sp, { name, slug, timezone }));
      return { id, slug };
    } catch (e) {
      if (!isUniqueViolation(e) || attempt >= SLUG_ATTEMPTS) throw e;
    }
  }
}

/** Creates the account, the workspace and its admin from one mailed link. */
export async function completeSignup(
  db: Db,
  auth: Auth,
  input: { token: string; name: string; password: string; workspaceName: string; country: SignupCountry },
): Promise<{ userId: string; tenantId: string; email: string }> {
  const name = requireName("name", input.name, MAX_NAME);
  const workspaceName = requireName("workspaceName", input.workspaceName, MAX_WORKSPACE_NAME);
  if (!Object.hasOwn(SIGNUP_COUNTRIES, input.country)) {
    throw new ValidationError([{ path: "country", message: "invalid_country" }]);
  }
  const { timezone } = SIGNUP_COUNTRIES[input.country];

  // Atomic claim: of N concurrent submissions exactly one gets the row back.
  const [claim] = await db
    .update(requests)
    .set({ usedAt: sql`now()` })
    .where(usable(input.token))
    .returning({ id: requests.id, email: requests.email, termsVersion: requests.termsVersion });
  if (!claim) throw new InvalidStateError("signup_link_invalid");

  let createdUserId: string | undefined;
  try {
    const { userId } = await createAccount(auth, {
      email: claim.email,
      name,
      password: input.password,
      emailVerified: true,
    });
    createdUserId = userId;
    const tenantId = await db.transaction(async (tx) => {
      const tenant = await createWorkspaceTenant(tx, workspaceName, timezone);
      await tx.insert(schema.memberships).values({ tenantId: tenant.id, userId, role: "admin" });
      const actor = { tenantId: tenant.id, userId };
      const target = { targetType: "tenant", targetId: tenant.id };
      await audit(tx, actor, {
        action: "tenant.create",
        ...target,
        summary: { name: workspaceName, slug: tenant.slug, timezone },
      });
      await audit(tx, actor, { action: "signup.complete", ...target, summary: { termsVersion: claim.termsVersion } });
      return tenant.id;
    });
    return { userId, tenantId, email: claim.email };
  } catch (e) {
    // Undo the user first so the email is not left taken; a failure here is attached to `e`.
    if (createdUserId) await removeUserAfterFailure(auth, createdUserId, e);
    await db.update(requests).set({ usedAt: null }).where(eq(requests.id, claim.id));
    throw e;
  }
}

/** Deletes requests older than the retention the privacy page states. */
export async function purgeSignupRequests(db: Db, now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - RETENTION_DAYS * 86_400_000);
  const rows = await db.delete(requests).where(lt(requests.createdAt, cutoff)).returning({ id: requests.id });
  return rows.length;
}

/** The auth limiter keys its counters by IP and path and only prunes them when traffic comes back. */
export async function purgeRateLimits(db: Db, now: Date): Promise<number> {
  const cutoff = now.getTime() - LONGEST_RATE_LIMIT_WINDOW_SECONDS * 1000;
  const rows = await db
    .delete(schema.rateLimit)
    .where(lt(schema.rateLimit.lastRequest, cutoff))
    .returning({ id: schema.rateLimit.id });
  return rows.length;
}
