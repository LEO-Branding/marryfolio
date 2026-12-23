import { eq, schema } from "@app/db";
import { afterAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { coreModule } from "./core-module.js";
import { ForbiddenError, ValidationError } from "./errors.js";
import { defineModule } from "./module.js";
import { getSettings, readModuleSettings, updateSettings } from "./settings.js";
import { addMember, closeTestDb, makeTenantCtx, testDb } from "./test/db.js";

const db = testDb();
afterAll(closeTestDb);

const testMod = defineModule({
  id: "test",
  actions: ["test.read"],
  settings: {
    schema: z.object({ label: z.string().min(1), limit: z.number().int().min(1) }),
    defaults: { label: "x", limit: 5 },
  },
});

type Slice = { label: string; limit: number };

describe("settings", () => {
  it("reading an empty slice returns the defaults", async () => {
    const ctx = await makeTenantCtx(db);
    expect(await getSettings<Slice>(ctx, testMod)).toEqual({ label: "x", limit: 5 });
  });

  it("readModuleSettings returns defaults for an empty slice", async () => {
    const ctx = await makeTenantCtx(db);
    expect(await readModuleSettings<Slice>(db, { id: ctx.tenantId }, testMod)).toEqual({
      label: "x",
      limit: 5,
    });
  });

  it("updateSettings merges a patch and leaves another module's key untouched", async () => {
    const ctx = await makeTenantCtx(db);
    await updateSettings(ctx, coreModule, { mailFromName: "Acme" });
    await updateSettings(ctx, testMod, { limit: 9 });
    expect(await getSettings<Slice>(ctx, testMod)).toEqual({ label: "x", limit: 9 });
    await updateSettings(ctx, testMod, { label: "y" });
    expect(await getSettings<Slice>(ctx, testMod)).toEqual({ label: "y", limit: 9 });
    expect(await getSettings(ctx, coreModule)).toEqual({ mailFromName: "Acme", mailReplyTo: "" });
    const [row] = await db.select().from(schema.tenants).where(eq(schema.tenants.id, ctx.tenantId));
    expect(Object.keys(row!.settings).sort()).toEqual(["core", "test"]);
  });

  it("an invalid patch throws ValidationError naming the field path and stores nothing", async () => {
    const ctx = await makeTenantCtx(db);
    const err = await updateSettings(ctx, testMod, { limit: 0 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ValidationError);
    expect((err as ValidationError).issues.map((i) => i.path)).toEqual(["limit"]);
    expect(await getSettings<Slice>(ctx, testMod)).toEqual({ label: "x", limit: 5 });
  });

  it("a member without settings.manage gets ForbiddenError from updateSettings", async () => {
    const admin = await makeTenantCtx(db);
    const member = await addMember(admin, "member");
    await expect(updateSettings(member, testMod, { limit: 2 })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect(await getSettings<Slice>(member, testMod)).toEqual({ label: "x", limit: 5 });
  });

  it("settings are tenant-isolated", async () => {
    const a = await makeTenantCtx(db);
    const b = await makeTenantCtx(db);
    await updateSettings(a, testMod, { label: "only-a" });
    expect((await getSettings<Slice>(b, testMod)).label).toBe("x");
  });
});
