import { entitlements, mailTemplates, modules, policy, ROLE_LABELS } from "@app/app-config";
import { createAuth, type Auth } from "@app/auth";
import {
  audit,
  createAccount,
  createBootstrapInvite,
  createTenant,
  dispatchNow,
  InvalidStateError,
  tryEnqueueInviteMail,
  type DbOrTx,
  type JobDeps,
  type JobDefinition,
  type TenantContext,
} from "@app/core";
import { LocalDiskStorage } from "@app/core/files";
import { and, eq, schema, sql, type Db } from "@app/db";
import { DEMO_SEED_LOCK_KEY, demoUserEmail } from "@app/module-wedding/demo";
import { stat } from "node:fs/promises";
import path from "node:path";
import {
  assertDemoSlugs,
  assertNoForeignHolders,
  DEMO_TENANTS,
  purgeDemoTenant,
  requireDemoEnv,
  requireDemoGiftEnv,
  sqlState,
} from "./reset-demo.js";
import { describeError, JobFailure } from "./run-job.js";

async function tenantBySlug(db: DbOrTx, slug: string) {
  const [row] = await db
    .select({ id: schema.tenants.id, timezone: schema.tenants.timezone })
    .from(schema.tenants)
    .where(eq(schema.tenants.slug, slug));
  return row;
}

async function ensureMember(
  db: Db,
  auth: Auth,
  tenantId: string,
  u: { email: string; name: string; role: string; password: string },
): Promise<string> {
  let userId: string;
  try {
    ({ userId } = await createAccount(auth, {
      email: u.email,
      name: u.name,
      password: u.password,
    }));
  } catch (err) {
    if (!(err instanceof InvalidStateError && err.code === "email_taken")) throw err;
    const [existing] = await db
      .select({ id: schema.user.id })
      .from(schema.user)
      .where(eq(schema.user.email, u.email));
    if (!existing) throw err;
    userId = existing.id;
  }
  const [member] = await db
    .select({ id: schema.memberships.id })
    .from(schema.memberships)
    .where(and(eq(schema.memberships.tenantId, tenantId), eq(schema.memberships.userId, userId)));
  if (!member) await db.insert(schema.memberships).values({ tenantId, userId, role: u.role });
  return userId;
}

async function isDirectory(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Puts the shared demo accounts back to a known state: credential password = APP_DEMO_PASSWORD, no live session.
 * A visitor who changed the shared password, or is still signed in, cannot lock the demo or carry state across the
 * reset. Uses better-auth's own hasher and adapter, so the stored hash is the one sign-in verifies.
 */
async function restoreDemoUsers(deps: JobDeps): Promise<void> {
  const auth = createAuth({
    db: deps.db,
    secret: deps.env.BETTER_AUTH_SECRET as string,
    baseURL: deps.env.BETTER_AUTH_URL as string,
  });
  const ctx = await auth.$context;
  for (const role of policy.roles) {
    const found = await ctx.internalAdapter.findUserByEmail(demoUserEmail(role));
    if (!found) continue;
    await ctx.internalAdapter.updatePassword(found.user.id, await ctx.password.hash(deps.env.APP_DEMO_PASSWORD as string));
    await ctx.internalAdapter.deleteUserSessions(found.user.id);
  }
}

/**
 * Creates the demo tenant when it does not exist, gives it one user per role, and runs the module seeders for a
 * tenant created by this call. Shared by seed-demo and reset-demo so both build the same thing; only the reset passes
 * `now`, which dates the weddings ahead of it (seed-demo keeps the fixed dates that e2e and the scenarios expect).
 */
async function seedDemoTenant(
  deps: JobDeps,
  spec: { slug: string; name: string; timezone?: string },
  now?: Date,
): Promise<{ seeded: boolean }> {
  const { slug } = spec;
  const password = deps.env.APP_DEMO_PASSWORD as string;
  const auth = createAuth({
    db: deps.db,
    secret: deps.env.BETTER_AUTH_SECRET as string,
    baseURL: deps.env.BETTER_AUTH_URL as string,
  });
  let tenant = await tenantBySlug(deps.db, slug);
  const existing = tenant !== undefined;
  if (!tenant) {
    await createTenant(deps.db, {
      name: spec.name,
      slug,
      ...(spec.timezone !== undefined ? { timezone: spec.timezone } : {}),
    });
    tenant = await tenantBySlug(deps.db, slug);
  }
  if (!tenant) throw new Error("demo tenant missing right after creation");
  // One user per role of the app's policy, so a vertical's extra roles are all exercisable.
  let adminId: string | undefined;
  for (const role of policy.roles) {
    const userId = await ensureMember(deps.db, auth, tenant.id, {
      email: demoUserEmail(role),
      name: `Demo ${role.charAt(0).toUpperCase()}${role.slice(1)}`,
      role,
      password,
    });
    if (role === "admin") adminId = userId;
  }
  if (!adminId) throw new Error("policy has no admin role: the demo seeders need one");
  // Module seeders are not idempotent, so they run only for a tenant created by this run.
  if (!existing) {
    const tenantId = tenant.id;
    const timezone = tenant.timezone;
    const userId = adminId;
    await deps.db.transaction(async (tx) => {
      // The demo wedding slug and guest tokens are global: a concurrent purge or reseed must not interleave with this.
      await tx.execute(sql`select pg_advisory_xact_lock(${String(DEMO_SEED_LOCK_KEY)}::bigint)`);
      const ctx: TenantContext = { db: tx, policy, entitlements, tenantId, userId, role: "admin", timezone };
      // The real account goes to demo-vn only: another slug (a hand-run seed-demo) must never carry it.
      const env = slug === "demo-vn" ? deps.env : { ...deps.env, APP_DEMO_DEPLOYMENT: undefined };
      for (const m of modules) await m.seedDemo?.(ctx, { env, ...(now ? { now } : {}) });
    });
  }
  console.log(`seeded demo tenant ${slug}`);
  return { seeded: !existing };
}

// They live here, not in @app/core, because they need app-level code (createUserWithPassword).
export const CLI_JOBS: JobDefinition[] = [
  {
    name: "bootstrap",
    description: "Create a tenant and print the first admin invite link",
    flags: ["tenant-name", "tenant-slug", "admin-email"],
    // RESEND_API_KEY / APP_MAIL_DRY_RUN are optional: the mail is sent only when a mailer is configured.
    env: ["DATABASE_URL", "APP_BASE_URL", "RESEND_API_KEY"],
    optionalMailer: true,
    async run(deps, flags) {
      const name = flags["tenant-name"] as string;
      const slug = flags["tenant-slug"] as string;
      const email = flags["admin-email"] as string;
      const mailDomain = deps.env.APP_MAIL_DOMAIN;
      const mail = deps.mailer && mailDomain ? { mailer: deps.mailer, mailDomain } : null;
      let mailError: unknown = null;
      const { token, mailId } = await deps.db.transaction(async (tx) => {
        let tenant = await tenantBySlug(tx, slug);
        if (!tenant) {
          const { id } = await createTenant(tx, { name, slug });
          await audit(
            tx,
            { tenantId: id, userId: null },
            { action: "tenant.create", targetType: "tenant", targetId: id, summary: { name, slug } },
          );
          tenant = await tenantBySlug(tx, slug);
        }
        if (!tenant) throw new Error("tenant missing right after creation");
        const invite = await createBootstrapInvite(tx, { tenantId: tenant.id, email });
        const queued = mail
          ? await tryEnqueueInviteMail(tx, mailTemplates, {
              tenantId: tenant.id,
              inviteId: invite.inviteId,
              token: invite.token,
              email,
              role: "admin",
              roleLabel: ROLE_LABELS.admin,
              baseUrl: deps.env.APP_BASE_URL as string,
              mailDomain: mail.mailDomain,
              expiresAt: invite.expiresAt,
              tz: tenant.timezone,
              // ROLE_LABELS is the vi text, so the operator's bootstrap invite goes out in vi.
              locale: "vi",
            })
          : null;
        mailError = queued?.error ?? null;
        return { token: invite.token, mailId: queued?.id ?? null };
      });
      // Printed, not returned: the run summary is stored in job_runs and must not hold the token.
      console.log(`${deps.env.APP_BASE_URL}/invite/${token}`);
      if (mailError !== null) {
        console.error(`invite email not queued (${describeError(mailError)}); send the link manually`);
      }
      if (deps.mailer && !mailDomain) {
        console.error("APP_MAIL_DOMAIN is not set: the invite was not emailed, send the link manually");
      }
      // After the commit, and never fatal: the invite exists and its link is already printed. A row
      // that is not sent here stays queued for the next `mail` run.
      if (mail && mailId) {
        try {
          await dispatchNow({ db: deps.db, mailer: mail.mailer, log: deps.log, now: deps.now }, mailId);
        } catch (err) {
          console.error(`invite email not sent now (${describeError(err)}); the mail job will retry`);
        }
      }
      return { tenant: slug, inviteFor: email, emailed: mailId !== null };
    },
  },
  {
    name: "promote-platform-admin",
    description: "Give an existing user the platform admin role (the /platform area)",
    flags: ["email"],
    env: ["DATABASE_URL"],
    async run(deps, flags) {
      const email = (flags.email as string).trim().toLowerCase();
      const promoted = await deps.db.transaction(async (tx) => {
        const [row] = await tx
          .update(schema.user)
          .set({ role: "admin" })
          .where(eq(schema.user.email, email))
          .returning({ id: schema.user.id });
        if (!row) return false;
        await audit(
          tx,
          { tenantId: null, userId: null },
          { action: "platform.promote", targetType: "user", targetId: row.id },
        );
        return true;
      });
      if (!promoted) throw new JobFailure("user not found");
      console.log(`promoted ${email} to platform admin`);
      return { promoted: true };
    },
  },
  {
    name: "seed-demo",
    description:
      "Create a demo tenant (optional --tenant-name, default Demo; --timezone, default the tenant default) with one user per role, then run each module seedDemo; both flags are ignored for an existing tenant",
    flags: ["tenant-slug"],
    optionalFlags: ["tenant-name", "timezone"],
    env: [
      "DATABASE_URL",
      "BETTER_AUTH_SECRET",
      "BETTER_AUTH_URL",
      "APP_SEED_ALLOWED",
      "APP_DEMO_PASSWORD",
    ],
    async run(deps, flags) {
      // Checked before any write: seeding a real tenant's database with demo data is not undoable.
      if (deps.env.APP_SEED_ALLOWED !== "1") {
        throw new JobFailure("seed-demo refused: APP_SEED_ALLOWED is not 1");
      }
      requireDemoGiftEnv(deps.env, "seed-demo");
      const slug = flags["tenant-slug"] as string;
      const { seeded } = await seedDemoTenant(deps, {
        slug,
        name: flags["tenant-name"] ?? "Demo",
        ...(flags.timezone !== undefined ? { timezone: flags.timezone } : {}),
      });
      return { tenant: slug, seeded };
    },
  },
  {
    name: "reset-demo",
    description:
      "On a demo deployment (APP_DEMO_DEPLOYMENT=1) wipe and reseed the tenants demo-vn and demo-jp, and nothing else; elsewhere do nothing",
    // UTC: 02:00 in Vietnam and 04:00 in Japan, when few people are in the demo.
    schedule: "0 19 * * *",
    // Only what a no-op needs. The demo variables are optional here and read from deps.env, which carries the
    // whole process environment: declaring them would fail every non-demo production at env load.
    env: ["DATABASE_URL"],
    async run(deps) {
      if (deps.env.APP_DEMO_DEPLOYMENT !== "1") {
        console.log("reset-demo: not a demo deployment (APP_DEMO_DEPLOYMENT != 1), nothing to do");
        return { skipped: "not a demo deployment" };
      }
      // Seeding never shows the auth URL to a user, so the app's public URL is a fine stand-in: jobs.env carries
      // APP_BASE_URL but not BETTER_AUTH_URL.
      const authUrl = requireDemoEnv(deps.env);
      requireDemoGiftEnv(deps.env, "reset-demo");
      const sdeps: JobDeps = { ...deps, env: { ...deps.env, BETTER_AUTH_URL: authUrl } };
      // Before any write: nothing below may be pointed at a tenant that is not a demo tenant.
      assertDemoSlugs(DEMO_TENANTS);
      await assertNoForeignHolders(deps.db, DEMO_TENANTS);
      const uploadsDir = deps.env.DATA_DIR ? path.join(deps.env.DATA_DIR, "uploads") : null;
      const storage = uploadsDir ? new LocalDiskStorage(uploadsDir) : null;
      const uploadsMounted = uploadsDir !== null && (await isDirectory(uploadsDir));
      let unmountedLogged = false;
      const reset: string[] = [];
      const failures: string[] = [];
      for (const spec of DEMO_TENANTS) {
        // One tenant's failure must not leave the other one stale: collect, go on, fail at the end.
        try {
          const existing = await tenantBySlug(deps.db, spec.slug);
          let storageKeys: string[] = [];
          if (existing) {
            storageKeys = await purgeDemoTenant(deps.db, existing.id, {
              onPass: (pass, deleted) =>
                console.log(`reset-demo: ${spec.slug} pass ${pass} deleted ${deleted.join(", ") || "-"}`),
            });
          }
          // After the commit: a blob is removed only once its rows are really gone.
          if (storageKeys.length > 0 && !uploadsMounted) {
            if (!unmountedLogged) {
              console.error(
                "reset-demo: blobs not removed because the uploads directory is not mounted in the job container; they stay as orphans",
              );
              unmountedLogged = true;
            }
          } else {
            for (const key of storageKeys) {
              try {
                await storage?.remove(key);
              } catch (err) {
                console.error(`reset-demo: blob ${key} not removed (${describeError(err)})`);
              }
            }
          }
          await seedDemoTenant(sdeps, spec, deps.now());
          // The wedding slug is global: when another tenant holds it, the seeder logs and leaves this tenant
          // empty. A silent empty demo is worse than a failed run with an alert.
          const fresh = await tenantBySlug(deps.db, spec.slug);
          const [wedding] = fresh
            ? await deps.db
                .select({ id: schema.weddings.id })
                .from(schema.weddings)
                .where(eq(schema.weddings.tenantId, fresh.id))
                .limit(1)
            : [];
          if (!wedding) {
            throw new JobFailure(`${spec.slug} was recreated without a demo wedding (its slug is held by another tenant?)`);
          }
          reset.push(spec.slug);
        } catch (err) {
          const state = sqlState(err);
          const text = `${describeError(err)}${state ? ` [SQLSTATE ${state}]` : ""}`;
          console.error(`reset-demo: ${spec.slug} failed (${text})`);
          failures.push(`${spec.slug}: ${text}`);
        }
      }
      try {
        await restoreDemoUsers(sdeps);
      } catch (err) {
        console.error(`reset-demo: demo users not restored (${describeError(err)})`);
        failures.push(`demo users: ${describeError(err)}`);
      }
      if (failures.length > 0) throw new JobFailure(`reset-demo failed for ${failures.join("; ")}`);
      return { reset };
    },
  },
];
