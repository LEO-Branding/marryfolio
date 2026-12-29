import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "@app/db";
import { createAuth, type Auth } from "./auth.js";
import { createUserWithPassword, EmailTakenError } from "./users.js";

const url = process.env.DATABASE_URL;
const PASSWORD = "password-123";

type SignUpBody = NonNullable<Parameters<Auth["api"]["signUpEmail"]>[0]>["body"];

describe("createUserWithPassword", () => {
  if (!url) throw new Error("DATABASE_URL required for integration tests (start local postgres)");

  let auth: Auth;
  let db: Db;
  let sql: ReturnType<typeof createDb>["sql"];

  beforeAll(() => {
    ({ db, sql } = createDb(url, { max: 2 }));
    auth = createAuth({ db, secret: "x".repeat(32), baseURL: "http://localhost:3000" });
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  it.each([
    ["with a smuggled role", { role: "admin" }],
    ["with a plain body", {}],
  ])("rejects public sign-up %s", async (_label, extra) => {
    const email = `public${Date.now()}${Math.random().toString(36).slice(2)}@example.com`;
    const body = { email, password: PASSWORD, name: "Public", ...extra };
    await expect(auth.api.signUpEmail({ body: body as unknown as SignUpBody })).rejects.toMatchObject({
      body: { code: "EMAIL_PASSWORD_SIGN_UP_DISABLED" },
    });
    const persisted = await db.query.user.findFirst({ where: (u, { eq }) => eq(u.email, email) });
    expect(persisted).toBeUndefined();
  });

  it("deletes the user when linking the credential fails", async () => {
    const email = `link${Date.now()}@example.com`;
    const fn = `app_t9_link_${Date.now()}`;
    await sql.unsafe(
      `create function ${fn}() returns trigger language plpgsql as $$ begin if exists (select 1 from "user" where id = new.user_id and email = '${email}') then raise exception 'forced link failure'; end if; return new; end $$`,
    );
    await sql.unsafe(`create trigger ${fn} before insert on "account" for each row execute function ${fn}()`);
    try {
      await expect(createUserWithPassword(auth, { email, password: PASSWORD, name: "L" })).rejects.toThrow();
    } finally {
      await sql.unsafe(`drop trigger ${fn} on "account"`);
      await sql.unsafe(`drop function ${fn}()`);
    }
    const persisted = await db.query.user.findFirst({ where: (u, { eq }) => eq(u.email, email) });
    expect(persisted).toBeUndefined();
    await createUserWithPassword(auth, { email, password: PASSWORD, name: "L" });
  });

  it("creates a user who can sign in, with default role=user", async () => {
    const email = `new${Date.now()}@example.com`;
    const { userId } = await createUserWithPassword(auth, { email, password: PASSWORD, name: "New" });
    const res = await auth.api.signInEmail({ body: { email, password: PASSWORD } });
    expect(res.user.id).toBe(userId);
    const persisted = await db.query.user.findFirst({ where: (u, { eq }) => eq(u.id, userId) });
    expect(persisted?.role).toBe("user");
  });

  it.each([
    ["true when the caller proved the address", true],
    ["false by default", undefined],
  ])("stores emailVerified %s", async (_label, emailVerified) => {
    const email = `verified${Date.now()}${Math.random().toString(36).slice(2)}@example.com`;
    const { userId } = await createUserWithPassword(auth, {
      email,
      password: PASSWORD,
      name: "V",
      ...(emailVerified === undefined ? {} : { emailVerified }),
    });
    const persisted = await db.query.user.findFirst({ where: (u, { eq }) => eq(u.id, userId) });
    expect(persisted?.emailVerified).toBe(emailVerified ?? false);
  });

  it("wrong password cannot sign in", async () => {
    const email = `wrong${Date.now()}@example.com`;
    await createUserWithPassword(auth, { email, password: PASSWORD, name: "W" });
    await expect(
      auth.api.signInEmail({ body: { email, password: "nope-nope-123" } }),
    ).rejects.toThrow();
  });

  it("duplicate email (any case) throws EmailTakenError", async () => {
    const email = `dup${Date.now()}@example.com`;
    await createUserWithPassword(auth, { email, password: PASSWORD, name: "A" });
    await expect(
      createUserWithPassword(auth, { email: email.toUpperCase(), password: PASSWORD, name: "B" }),
    ).rejects.toBeInstanceOf(EmailTakenError);
  });

  it("concurrent creation with one email yields exactly one user", async () => {
    const email = `race${Date.now()}@example.com`;
    const r = await Promise.allSettled([
      createUserWithPassword(auth, { email, password: PASSWORD, name: "A" }),
      createUserWithPassword(auth, { email, password: PASSWORD, name: "B" }),
    ]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const bad = r.find((x) => x.status === "rejected") as PromiseRejectedResult;
    expect(bad.reason).toBeInstanceOf(EmailTakenError);
  });
});
