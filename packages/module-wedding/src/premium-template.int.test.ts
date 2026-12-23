import type { Entitlements, TenantContext } from "@app/core";
import { ForbiddenError } from "@app/core";
import { closeTestDb, testDb } from "@app/core/test";
import { afterAll, describe, expect, it, vi } from "vitest";

// One free template is served as premium, so this also runs in an edition without premium templates; everything else is real.
vi.mock("@app/invitation-templates", async (importOriginal) => {
  const real = await importOriginal<typeof import("@app/invitation-templates")>();
  return {
    ...real,
    getTemplate: (id: string) => {
      const tpl = real.getTemplate(id);
      return tpl && id === "vn-sen-hong" ? { ...tpl, tier: "premium" as const } : tpl;
    },
  };
});

import { upsertEvent } from "./events.js";
import { WEDDING_PREMIUM_TEMPLATES } from "./features.js";
import { weddingModule } from "./module.js";
import { weddingCtx } from "./test-support.js";
import { getWedding, publish, saveContent, setTemplate } from "./weddings.js";

const db = testDb();
afterAll(closeTestDb);

const asked: string[] = [];
const without: Entitlements = {
  has: async (_scope, feature) => {
    asked.push(feature);
    return false;
  },
};
const lacking = (ctx: TenantContext): TenantContext => ({ ...ctx, entitlements: without });
const codeOf = async (p: Promise<unknown>) => {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ForbiddenError);
  return (err as ForbiddenError).code;
};

describe("premium templates", () => {
  it("the wedding module declares the feature", () => {
    expect(WEDDING_PREMIUM_TEMPLATES).toBe("wedding.premiumTemplates");
    expect(weddingModule.features).toContain(WEDDING_PREMIUM_TEMPLATES);
  });

  it("choosing one without the feature is refused and leaves the wedding unchanged", async () => {
    const { admin } = await weddingCtx(db);
    asked.length = 0;
    expect(await codeOf(setTemplate(lacking(admin), "vn-sen-hong"))).toBe("feature_not_in_plan");
    expect(asked).toEqual([WEDDING_PREMIUM_TEMPLATES]);
    expect(await getWedding(admin)).toMatchObject({ templateId: null, content: null });
  });

  it("choosing and publishing one with the feature works", async () => {
    const { admin } = await weddingCtx(db);
    await upsertEvent(admin, { kind: "vn_tiec_cuoi", startsAt: new Date("2027-05-01T10:00:00Z") });
    expect((await setTemplate(admin, "vn-sen-hong")).templateId).toBe("vn-sen-hong");
    expect((await publish(admin)).publishedTemplateId).toBe("vn-sen-hong");
  });

  it("a free template never asks for a feature", async () => {
    const { admin } = await weddingCtx(db);
    await upsertEvent(admin, { kind: "vn_tiec_cuoi", startsAt: new Date("2027-05-01T10:00:00Z") });
    asked.length = 0;
    expect((await setTemplate(lacking(admin), "vn-lich-son")).templateId).toBe("vn-lich-son");
    expect((await publish(lacking(admin))).publishedTemplateId).toBe("vn-lich-son");
    expect(asked).toEqual([]);
  });

  it("after losing the feature: the draft still saves, publishing again is refused, the live page stays up", async () => {
    const { admin } = await weddingCtx(db);
    await upsertEvent(admin, { kind: "vn_tiec_cuoi", startsAt: new Date("2027-05-01T10:00:00Z") });
    const draft = (await setTemplate(admin, "vn-sen-hong")).content!;
    const live = await publish(admin);

    const saved = await saveContent(lacking(admin), draft);
    expect(saved.templateId).toBe("vn-sen-hong");
    expect(await codeOf(publish(lacking(admin)))).toBe("feature_not_in_plan");
    expect(await getWedding(admin)).toMatchObject({
      publishedTemplateId: "vn-sen-hong",
      publishedAt: live.publishedAt,
      unpublishedAt: null,
    });
  });

  it("a role that may not act gets the role refusal and never learns the plan state", async () => {
    const { admin } = await weddingCtx(db);
    asked.length = 0;
    expect(await codeOf(publish({ ...lacking(admin), role: "member" }))).toBe("forbidden");
    expect(await codeOf(setTemplate({ ...lacking(admin), role: "viewer" }, "vn-sen-hong"))).toBe("forbidden");
    expect(asked).toEqual([]);
  });
});
