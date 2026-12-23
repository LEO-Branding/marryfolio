import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ ctx: undefined as unknown, cookie: undefined as string | undefined }));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => (state.cookie === undefined ? undefined : { value: state.cookie }) }),
}));
vi.mock("@/lib/server", () => ({ db: {}, logger: { error: vi.fn(), warn: vi.fn() } }));
vi.mock("@/lib/admin-guard", () => ({ requirePlatformAdmin: vi.fn() }));
vi.mock("@/lib/context", () => ({ getContext: async () => state.ctx }));

import { policy } from "@app/app-config";
import type { TenantContext } from "@app/core";
import { closeTestDb, makeTenantCtx, testDb } from "@app/core/test";
import { getTemplate } from "@app/invitation-templates";
import { createWedding, getWedding, setTemplate, type Market } from "@app/module-wedding";
import { contentToFormValues, schemaToFields } from "@/lib/schema-form";
import { saveContentAction, setTemplateAction } from "./actions";

const db = testDb();
afterAll(closeTestDb);
beforeEach(() => {
  state.ctx = undefined;
  state.cookie = undefined;
});

async function weddingAdmin(market: Market): Promise<TenantContext> {
  const admin = await makeTenantCtx(db, policy, "admin");
  await createWedding(admin, { market, slug: `w-${randomUUID().slice(0, 8)}`, title: "Đám cưới" });
  state.ctx = admin;
  return admin;
}

const form = (entries: [string, string][]) => {
  const f = new FormData();
  for (const [k, v] of entries) f.append(k, v);
  return f;
};

/** The editor's form entries for the seeded draft of `templateId`. */
async function seededEntries(admin: TenantContext, templateId: string): Promise<[string, string][]> {
  const w = await setTemplate(admin, templateId);
  return contentToFormValues(schemaToFields(getTemplate(templateId)!.schema, "vi"), w.content!);
}

describe("saveContentAction", () => {
  it("a draft missing couple.groom.name returns the localized field error and stores nothing", async () => {
    const admin = await weddingAdmin("vn");
    const entries = (await seededEntries(admin, "vn-lich-son")).filter(([k]) => k !== "couple.groom.name");
    const before = (await getWedding(admin))!.content;
    const result = await saveContentAction(null, form(entries));
    expect(result).toEqual({
      ok: false,
      error: "Vui lòng kiểm tra lại các trường.",
      fieldErrors: { "couple.groom.name": "Vui lòng nhập trường này." },
    });
    expect((await getWedding(admin))!.content).toEqual(before);
  });

  it("the same error in Japanese when the UI locale is ja", async () => {
    const admin = await weddingAdmin("vn");
    state.cookie = "ja";
    const entries = (await seededEntries(admin, "vn-lich-son")).filter(([k]) => k !== "couple.groom.name");
    const result = await saveContentAction(null, form(entries));
    expect(result).toMatchObject({ ok: false, fieldErrors: { "couple.groom.name": "入力してください。" } });
  });

  it("after removing a row, errors are keyed by the input names of the remaining row (nested arrays too)", async () => {
    const admin = await weddingAdmin("vn");
    // The seeded vn-lich-son draft has two families with two members each; drop family 0 and member 0 of family 1,
    // then blank family 1's label and its remaining member's name.
    const entries = (await seededEntries(admin, "vn-lich-son")).filter(
      ([k]) =>
        !k.startsWith("families.0.") &&
        !k.startsWith("families.1.members.0.") &&
        k !== "families.1.label" &&
        k !== "families.1.members.1.name",
    );
    const result = await saveContentAction(null, form(entries));
    expect(result).toEqual({
      ok: false,
      error: "Vui lòng kiểm tra lại các trường.",
      fieldErrors: {
        "families.1.label": "Vui lòng nhập trường này.",
        "families.1.members.1.name": "Vui lòng nhập trường này.",
      },
    });
  });

  it("a valid form saves and keeps the stored content.locale", async () => {
    const admin = await weddingAdmin("jp");
    const entries = (await seededEntries(admin, "jp-yui")).map(([k, v]): [string, string] =>
      k === "couple.groom.name" ? [k, "健太"] : [k, v],
    );
    const result = await saveContentAction(null, form(entries));
    expect(result).toMatchObject({ ok: true });
    const w = (await getWedding(admin))!;
    expect(w.content).toMatchObject({ locale: "ja", couple: { groom: { name: "健太" } } });
  });
});

describe("setTemplateAction", () => {
  it("a jp template on a vn wedding errors on templateId", async () => {
    const admin = await weddingAdmin("vn");
    const result = await setTemplateAction(null, form([["templateId", "jp-yui"]]));
    expect(result).toEqual({
      ok: false,
      error: "Vui lòng kiểm tra lại các trường.",
      fieldErrors: { templateId: "Mẫu thiệp này không dành cho thị trường của đám cưới." },
    });
    expect((await getWedding(admin))!.templateId).toBeNull();
  });

  it("a vn template on a vn wedding is chosen and seeds the draft", async () => {
    const admin = await weddingAdmin("vn");
    expect(await setTemplateAction(null, form([["templateId", "vn-sen-hong"]]))).toMatchObject({ ok: true });
    expect((await getWedding(admin))!).toMatchObject({ templateId: "vn-sen-hong", content: { locale: "vi" } });
  });
});
