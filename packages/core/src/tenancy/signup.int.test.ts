import { randomUUID } from "node:crypto";
import { createAuth, LONGEST_RATE_LIMIT_WINDOW_SECONDS, type Auth } from "@app/auth";
import { eq, schema, sql, type Db } from "@app/db";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createAccount } from "../accounts.js";
import { coreModule } from "../core-module.js";
import { InvalidStateError, ValidationError } from "../errors.js";
import { createMailTemplates } from "../mail/templates.js";
import { closeTestDb, makeTenantCtx, testDb } from "../test/db.js";
import { acceptInviteAsExisting, createInvite } from "./invites.js";
import { completeSignup, peekSignup, purgeSignupRequests, requestSignup, SIGNUP_LIMITS } from "./signup.js";

const db = testDb();
afterAll(closeTestDb);

const auth: Auth = createAuth({ db, secret: "x".repeat(32), baseURL: "http://localhost:3000" });
const PASSWORD = "password-123";
const email = () => `${randomUUID()}@example.test`;
const ip = () => `ip-${randomUUID()}`;
const existingAccount = (address: string) => createAccount(auth, { email: address, name: "K", password: PASSWORD });
const mail = {
  templates: createMailTemplates(coreModule.mailTemplates ?? [], { appName: "Marryfolio" }),
  baseUrl: "https://app.example.test/",
  mailDomain: "mail.example.test",
  appName: "Marryfolio",
};
// Other suites add rows to the shared table, so the site-wide limit is out of reach unless a test sets it.
const LIMITS = { ...SIGNUP_LIMITS, sitePerDay: 1_000_000 };

function request(
  address: string,
  over: { ipHash?: string; database?: Db; limits?: typeof LIMITS; onSiteLimit?: () => void } = {},
) {
  return requestSignup(
    over.database ?? db,
    {
      email: address,
      ipHash: over.ipHash ?? ip(),
      locale: "vi",
      termsVersion: "2026-12-01",
      mail,
      ...(over.onSiteLimit ? { onSiteLimit: over.onSiteLimit } : {}),
    },
    over.limits ?? LIMITS,
  );
}

const rowsFor = (address: string) =>
  db.select().from(schema.signupRequests).where(eq(schema.signupRequests.email, address));
const mailsFor = (address: string) =>
  db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.toAddress, address));

/** The token only exists inside the queued mail. */
async function signupToken(address: string): Promise<string> {
  await request(address);
  const [m] = await mailsFor(address);
  const token = /\/signup\/([A-Za-z0-9_-]{43})/.exec(m!.bodyText)?.[1];
  if (!token) throw new Error("no signup link in the mail");
  return token;
}

const age = (address: string, minutes: number) =>
  db
    .update(schema.signupRequests)
    .set({ createdAt: sql`now() - make_interval(mins => ${minutes})` })
    .where(eq(schema.signupRequests.email, address));

async function reason(p: Promise<unknown>): Promise<string> {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(InvalidStateError);
  return (err as InvalidStateError).code;
}

const complete = (token: string, over: { database?: Db; workspaceName?: string; country?: "vn" | "jp" } = {}) =>
  completeSignup(over.database ?? db, auth, {
    token,
    name: "Khoa",
    password: PASSWORD,
    workspaceName: over.workspaceName ?? "Đám cưới Khoa & Hà",
    country: over.country ?? "vn",
  });

/** A db whose transaction hands the callback a tx with one method replaced. */
function patchedDb(patch: (tx: Db) => Partial<Record<"insert" | "transaction", unknown>>): Db {
  const bound = (target: object, prop: string | symbol) => {
    const v = Reflect.get(target, prop) as unknown;
    return typeof v === "function" ? v.bind(target) : v;
  };
  return new Proxy(db, {
    get(target, prop) {
      if (prop !== "transaction") return bound(target, prop);
      return (fn: (tx: unknown) => Promise<unknown>) =>
        target.transaction((tx) => {
          const replaced = patch(tx as unknown as Db) as Record<string | symbol, unknown>;
          return fn(new Proxy(tx, { get: (t, p) => replaced[p as string] ?? bound(t, p) }));
        });
    },
  });
}

describe("requestSignup", () => {
  it("queues core.signup for an unknown address and stores only a hash of the token", async () => {
    const address = email();
    const { mailId } = await request(address);
    const [m] = await mailsFor(address);
    expect(m).toMatchObject({ id: mailId, kind: "core.signup", tenantId: null });
    const token = /https:\/\/app\.example\.test\/signup\/([A-Za-z0-9_-]{43})/.exec(m!.bodyText)?.[1];
    expect(token).toBeDefined();
    const [row] = await rowsFor(address);
    expect(row?.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(row)).not.toContain(token);
    expect(row!.expiresAt.getTime() - row!.createdAt.getTime()).toBe(24 * 3600_000);
  });

  it("queues core.signupExisting for a known address, returns the same shape and no usable link", async () => {
    const address = email();
    await existingAccount(address);
    const result = await request(address);
    expect(result).toEqual({ mailId: expect.any(String) });
    const [m] = await mailsFor(address);
    expect(m?.kind).toBe("core.signupExisting");
    expect(m?.bodyText).toContain("https://app.example.test/login");
    expect(m?.bodyText).toContain("https://app.example.test/forgot-password");
    expect(m?.bodyText).not.toContain("/signup/");
    expect(await rowsFor(address)).toHaveLength(1);
  });

  it("treats capitals and spaces as the same address", async () => {
    const address = email();
    expect((await request(` ${address.toUpperCase()} `)).mailId).not.toBeNull();
    expect(await request(address)).toEqual({ mailId: null });
    expect(await rowsFor(address)).toHaveLength(1);
  });

  it("swallows a second request inside 15 minutes without a row or a mail", async () => {
    const address = email();
    await request(address);
    await age(address, 14);
    expect(await request(address)).toEqual({ mailId: null });
    expect(await mailsFor(address)).toHaveLength(1);
    await age(address, 16);
    expect((await request(address)).mailId).not.toBeNull();
  });

  it("swallows the sixth request in 24 hours", async () => {
    const address = email();
    for (let i = 0; i < 5; i++) {
      expect((await request(address)).mailId).not.toBeNull();
      await age(address, 20);
    }
    expect(await request(address)).toEqual({ mailId: null });
    expect(await rowsFor(address)).toHaveLength(5);
    expect(await mailsFor(address)).toHaveLength(5);
  });

  it("refuses the eleventh request from one IP in an hour, for a known and an unknown address alike", async () => {
    const ipHash = ip();
    const known = email();
    await existingAccount(known);
    for (let i = 0; i < 10; i++) await request(email(), { ipHash });
    const onSiteLimit = vi.fn();
    for (const address of [known, email()]) {
      expect(await reason(request(address, { ipHash, onSiteLimit }))).toBe("signup_busy");
      expect(await rowsFor(address)).toHaveLength(0);
    }
    expect(onSiteLimit).not.toHaveBeenCalled();
  });

  it("counts the five a day until a row is 24 hours old", async () => {
    const address = email();
    for (let i = 0; i < 5; i++) {
      await request(address);
      await age(address, 20);
    }
    await age(address, 23 * 60);
    expect(await request(address)).toEqual({ mailId: null });
    await age(address, 25 * 60);
    expect((await request(address)).mailId).not.toBeNull();
  });

  it("stops counting an IP's requests after an hour", async () => {
    const ipHash = ip();
    for (let i = 0; i < 10; i++) await request(email(), { ipHash });
    await db
      .update(schema.signupRequests)
      .set({ createdAt: sql`now() - make_interval(mins => 61)` })
      .where(eq(schema.signupRequests.ipHash, ipHash));
    expect((await request(email(), { ipHash })).mailId).not.toBeNull();
  });

  it("refuses at the site limit and reports it first", async () => {
    await request(email());
    const onSiteLimit = vi.fn();
    const address = email();
    expect(await reason(request(address, { limits: { ...LIMITS, sitePerDay: 1 }, onSiteLimit }))).toBe("signup_busy");
    expect(onSiteLimit).toHaveBeenCalledTimes(1);
    expect(await rowsFor(address)).toHaveLength(0);
  });

  it("accepts exactly ten of twelve concurrent requests from one IP", async () => {
    const ipHash = ip();
    const results = await Promise.allSettled(Array.from({ length: 12 }, () => request(email(), { ipHash })));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(10);
    const refused = results.filter((r) => r.status === "rejected");
    expect(refused.map((r) => (r.reason as InvalidStateError).code)).toEqual(["signup_busy", "signup_busy"]);
  });

  it("leaves no row when the mail cannot be queued", async () => {
    const address = email();
    const broken = patchedDb((tx) => ({
      insert: (table: unknown) => {
        if (table === schema.emailOutbox) throw new Error("outbox down");
        return tx.insert(table as typeof schema.emailOutbox);
      },
    }));
    await expect(request(address, { database: broken })).rejects.toThrow("outbox down");
    expect(await rowsFor(address)).toHaveLength(0);
  });
});

describe("completeSignup", () => {
  it.each([
    ["vn", "Asia/Ho_Chi_Minh"],
    ["jp", "Asia/Tokyo"],
  ] as const)("creates the verified user, the %s workspace and the admin membership", async (country, timezone) => {
    const address = email();
    const token = await signupToken(address);
    const result = await complete(token, { country });
    expect(result.email).toBe(address);
    const [u] = await db.select().from(schema.user).where(eq(schema.user.id, result.userId));
    expect(u).toMatchObject({ email: address, emailVerified: true, name: "Khoa" });
    const [t] = await db.select().from(schema.tenants).where(eq(schema.tenants.id, result.tenantId));
    expect(t).toMatchObject({ name: "Đám cưới Khoa & Hà", timezone });
    expect(t?.slug).toMatch(/^dam-cuoi-khoa-ha-[a-z0-9]{6}$/);
    const [m] = await db.select().from(schema.memberships).where(eq(schema.memberships.userId, result.userId));
    expect(m).toMatchObject({ tenantId: result.tenantId, role: "admin" });

    const events = await db
      .select()
      .from(schema.auditEvents)
      .where(eq(schema.auditEvents.tenantId, result.tenantId));
    expect(events.map((e) => e.action).sort()).toEqual(["signup.complete", "tenant.create"]);
    expect(events.every((e) => e.actorUserId === result.userId)).toBe(true);
    expect(events.find((e) => e.action === "signup.complete")?.summary).toEqual({ termsVersion: "2026-12-01" });
    const logged = JSON.stringify(events);
    expect(logged).not.toContain(address);
    expect(logged).not.toContain(token);
  });

  it("is not consumed by opening the link, and works only once", async () => {
    const address = email();
    const token = await signupToken(address);
    expect(await peekSignup(db, token)).toEqual({ email: address });
    expect(await peekSignup(db, token)).toEqual({ email: address });
    await complete(token);
    expect(await reason(peekSignup(db, token))).toBe("signup_link_invalid");
    expect(await reason(complete(token))).toBe("signup_link_invalid");
  });

  it("lets exactly one of two concurrent completions through", async () => {
    const token = await signupToken(email());
    const results = await Promise.allSettled([complete(token), complete(token)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const [refused] = results.filter((r) => r.status === "rejected");
    expect((refused?.reason as InvalidStateError).code).toBe("signup_link_invalid");
  });

  it("refuses an expired or unknown link", async () => {
    const address = email();
    const token = await signupToken(address);
    await db
      .update(schema.signupRequests)
      .set({ expiresAt: sql`now()` })
      .where(eq(schema.signupRequests.email, address));
    expect(await reason(peekSignup(db, token))).toBe("signup_link_invalid");
    expect(await reason(complete(token))).toBe("signup_link_invalid");
    expect(await reason(peekSignup(db, "nope"))).toBe("signup_link_invalid");
  });

  it("rejects a blank or over-long workspace name without using the link", async () => {
    const token = await signupToken(email());
    for (const workspaceName of ["  ", "a".repeat(81)]) {
      await expect(complete(token, { workspaceName })).rejects.toThrow(ValidationError);
    }
    await complete(token);
  });

  it("leaves no user and a usable link when the membership insert fails", async () => {
    const address = email();
    const token = await signupToken(address);
    const broken = patchedDb((tx) => ({
      insert: (table: unknown) => {
        if (table === schema.memberships) throw new Error("membership down");
        return tx.insert(table as typeof schema.memberships);
      },
    }));
    await expect(complete(token, { database: broken })).rejects.toThrow("membership down");
    expect(await db.select().from(schema.user).where(eq(schema.user.email, address))).toHaveLength(0);
    await complete(token);
  });

  it.each([
    [1, true],
    [5, false],
  ])("retries a slug collision in a fresh savepoint (%i collisions)", async (collisions, succeeds) => {
    const address = email();
    const token = await signupToken(address);
    let left = collisions;
    const colliding = patchedDb((tx) => ({
      transaction: (fn: (sp: unknown) => Promise<unknown>) =>
        tx.transaction(async (sp) => {
          const out = await fn(sp);
          if (left-- > 0) {
            // A real unique violation, so the savepoint has to be rolled back before the next attempt.
            const { slug } = (await sp.select().from(schema.tenants).where(eq(schema.tenants.id, (out as { id: string }).id)))[0]!;
            await sp.insert(schema.tenants).values({ name: "dup", slug });
          }
          return out;
        }),
    }));
    const attempt = complete(token, { database: colliding });
    if (succeeds) {
      const { tenantId } = await attempt;
      const rows = await db.select().from(schema.memberships).where(eq(schema.memberships.tenantId, tenantId));
      expect(rows).toHaveLength(1);
    } else {
      await expect(attempt).rejects.toThrow();
      expect(await db.select().from(schema.user).where(eq(schema.user.email, address))).toHaveLength(0);
    }
  });

  it("is email_taken when the address got an account in between", async () => {
    const address = email();
    const token = await signupToken(address);
    await existingAccount(address);
    expect(await reason(complete(token))).toBe("email_taken");
    expect(await peekSignup(db, token)).toEqual({ email: address });
  });

  it("gives an invited address its own workspace and keeps the invite usable when signed in", async () => {
    const inviter = await makeTenantCtx(db);
    const address = email();
    const invite = await createInvite(inviter, { email: address, role: "member" });
    const { userId, tenantId } = await complete(await signupToken(address));
    expect(tenantId).not.toBe(inviter.tenantId);
    expect(await acceptInviteAsExisting(db, { token: invite.token, userId })).toEqual({
      userId,
      tenantId: inviter.tenantId,
    });
  });
});

describe("purgeSignupRequests", () => {
  it("deletes only requests older than 30 days", async () => {
    const old = email();
    const recent = email();
    await request(old);
    await request(recent);
    await age(old, 30 * 24 * 60 + 5);
    await age(recent, 30 * 24 * 60 - 5);
    expect(await purgeSignupRequests(db, new Date())).toBeGreaterThanOrEqual(1);
    expect(await rowsFor(old)).toHaveLength(0);
    expect(await rowsFor(recent)).toHaveLength(1);
  });
});

describe("signup-cleanup job", () => {
  it("also deletes limiter counters older than the longest window", async () => {
    const now = new Date();
    const counter = async (ageSeconds: number) => {
      const key = `${ip()}|/sign-in/email`;
      await db.insert(schema.rateLimit).values({ id: randomUUID(), key, count: 1, lastRequest: now.getTime() - ageSeconds * 1000 });
      return key;
    };
    const stale = await counter(LONGEST_RATE_LIMIT_WINDOW_SECONDS + 60);
    const live = await counter(LONGEST_RATE_LIMIT_WINDOW_SECONDS - 60);
    const windows = Object.values(auth.options.rateLimit?.customRules ?? {}).map((rule) =>
      typeof rule === "object" ? rule.window : 0,
    );
    expect(Math.max(...windows)).toBeLessThanOrEqual(LONGEST_RATE_LIMIT_WINDOW_SECONDS);

    const job = coreModule.jobs!.find((j) => j.name === "signup-cleanup")!;
    await job.run({ db, now: () => now } as unknown as Parameters<typeof job.run>[0], {});

    const left = async (key: string) => db.select().from(schema.rateLimit).where(eq(schema.rateLimit.key, key));
    expect(await left(stale)).toHaveLength(0);
    expect(await left(live)).toHaveLength(1);
    await db.delete(schema.rateLimit).where(eq(schema.rateLimit.key, live));
  });
});
