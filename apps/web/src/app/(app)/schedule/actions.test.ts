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
import { createWedding, upsertEvent } from "@app/module-wedding";
import { listScheduleItems } from "@app/module-wedding/schedule";
import { applyPresetAction, deleteScheduleItemAction, saveScheduleItemAction } from "./actions";

const db = testDb();
afterAll(closeTestDb);
beforeEach(() => {
  state.ctx = undefined;
  state.cookie = undefined;
});

async function weddingAdmin(): Promise<TenantContext> {
  const admin = await makeTenantCtx(db, policy, "admin");
  await createWedding(admin, { market: "vn", slug: `w-${randomUUID().slice(0, 8)}`, title: "Đám cưới" });
  state.ctx = admin;
  return admin;
}

const form = (entries: [string, string][]) => {
  const f = new FormData();
  for (const [k, v] of entries) f.append(k, v);
  return f;
};

describe("saveScheduleItemAction", () => {
  it("creates an item, reading datetime-local in the tenant time zone", async () => {
    const admin = await weddingAdmin();
    const result = await saveScheduleItemAction(
      null,
      form([
        ["startsAt", "2027-05-01T09:00"],
        ["endsAt", "2027-05-01T10:00"],
        ["eventId", ""],
        ["title", "Đón dâu"],
        ["side", "groom"],
      ]),
    );
    expect(result).toMatchObject({ ok: true });
    const [item] = await listScheduleItems(admin);
    expect(item).toMatchObject({ title: "Đón dâu", side: "groom", eventId: null });
    expect(item!.startsAt.toISOString()).toBe("2027-05-01T02:00:00.000Z");
    expect(item!.endsAt!.toISOString()).toBe("2027-05-01T03:00:00.000Z");
  });

  it("an end before the start is a localized field error on endsAt and stores nothing", async () => {
    const admin = await weddingAdmin();
    const result = await saveScheduleItemAction(
      null,
      form([
        ["startsAt", "2027-05-01T09:00"],
        ["endsAt", "2027-05-01T08:00"],
        ["title", "Đón dâu"],
        ["side", "both"],
      ]),
    );
    expect(result).toEqual({
      ok: false,
      error: "Vui lòng kiểm tra lại các trường.",
      fieldErrors: { endsAt: "Giờ kết thúc phải sau giờ bắt đầu." },
    });
    expect(await listScheduleItems(admin)).toHaveLength(0);
  });

  it("a viewer is refused and no row is written", async () => {
    const admin = await weddingAdmin();
    state.ctx = { ...admin, role: "viewer" };
    const result = await saveScheduleItemAction(
      null,
      form([
        ["startsAt", "2027-05-01T09:00"],
        ["title", "Đón dâu"],
        ["side", "both"],
      ]),
    );
    expect(result).toEqual({ ok: false, error: "Bạn không có quyền thực hiện thao tác này." });
    expect(await listScheduleItems(admin)).toHaveLength(0);
  });
});

describe("applyPresetAction and deleteScheduleItemAction", () => {
  it("adds the preset once, then reports the event is not empty; delete removes a row", async () => {
    const admin = await weddingAdmin();
    const event = await upsertEvent(admin, { kind: "vn_tiec_cuoi", startsAt: new Date("2027-05-01T10:00:00Z") });
    expect(await applyPresetAction(null, form([["eventId", event.id]]))).toMatchObject({ ok: true });
    const items = await listScheduleItems(admin);
    expect(items.length).toBeGreaterThan(0);
    expect(await applyPresetAction(null, form([["eventId", event.id]]))).toEqual({
      ok: false,
      error: "Lễ này đã có mốc trong lịch trình.",
    });
    expect(await deleteScheduleItemAction(null, form([["id", items[0]!.id]]))).toMatchObject({ ok: true });
    expect(await listScheduleItems(admin)).toHaveLength(items.length - 1);
  });
});
