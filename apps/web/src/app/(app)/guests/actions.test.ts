import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ ctx: undefined as unknown, cookie: undefined as string | undefined }));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => (state.cookie === undefined ? undefined : { value: state.cookie }) }),
}));
vi.mock("@/lib/server", () => ({
  db: {},
  env: { BETTER_AUTH_URL: "https://app.example.test/" },
  logger: { error: vi.fn(), warn: vi.fn() },
}));
vi.mock("@/lib/admin-guard", () => ({ requirePlatformAdmin: vi.fn() }));
vi.mock("@/lib/context", () => ({ getContext: async () => state.ctx }));

import { filePurposeById, importById, policy } from "@app/app-config";
import type { TenantContext } from "@app/core";
import { LocalDiskStorage, storeUpload, type FileDeps } from "@app/core/files";
import type { ImportDeps } from "@app/core/import";
import { addMember, closeTestDb, makeTenantCtx, testDb } from "@app/core/test";
import {
  createGuest,
  createWedding,
  findGuestByToken,
  getGuest,
  listGuests,
  publish,
  setTemplate,
  upsertEvent,
} from "@app/module-wedding";

let root: string;
let deps: ImportDeps;
vi.mock("@/lib/import-deps", () => ({
  get importDeps() {
    return deps;
  },
}));

import { commitImportAction } from "../import/[id]/actions";
import { and, eq, schema } from "@app/db";
import { assignInviteCodesAction, createGuestAction, revokeGuestAction, rotateGuestAction, updateGuestAction } from "./actions";

const db = testDb();

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "web-guests-"));
  const fileDeps: FileDeps = { storage: new LocalDiskStorage(root), purposeById: filePurposeById };
  deps = { ...fileDeps, importById };
});
afterAll(async () => {
  await closeTestDb();
  await rm(root, { recursive: true, force: true });
});
beforeEach(() => {
  state.ctx = undefined;
  state.cookie = undefined;
});

const at = new Date("2027-05-01T10:00:00Z");

async function liveWedding(): Promise<{ admin: TenantContext; eventId: string }> {
  const admin = await makeTenantCtx(db, policy, "admin");
  await createWedding(admin, { market: "vn", slug: `w-${randomUUID().slice(0, 8)}`, title: "Đám cưới" });
  const event = await upsertEvent(admin, { kind: "vn_tiec_cuoi", startsAt: at });
  await setTemplate(admin, "vn-lich-son");
  await publish(admin);
  state.ctx = admin;
  return { admin, eventId: event.id };
}

const form = (entries: [string, string][]) => {
  const f = new FormData();
  for (const [k, v] of entries) f.append(k, v);
  return f;
};

describe("createGuestAction / updateGuestAction", () => {
  it("creates a guest invited to the ticked events and updates it", async () => {
    const { admin, eventId } = await liveWedding();
    const created = await createGuestAction(
      null,
      form([
        ["displayName", "Nguyễn Văn A"],
        ["honorific", "anh"],
        ["side", "groom"],
        ["partyCap", "2"],
        ["locale", ""],
        ["eventId", eventId],
      ]),
    );
    expect(created).toMatchObject({ ok: true });
    const [guest] = await listGuests(admin);
    expect(guest).toMatchObject({ displayName: "Nguyễn Văn A", side: "groom", partyCap: 2, locale: null, eventIds: [eventId] });

    const updated = await updateGuestAction(
      null,
      form([
        ["id", guest!.id],
        ["displayName", "Nguyễn Văn B"],
        ["side", "bride"],
        ["partyCap", "1"],
        ["locale", "ja"],
      ]),
    );
    expect(updated).toMatchObject({ ok: true });
    expect(await getGuest(admin, guest!.id)).toMatchObject({ displayName: "Nguyễn Văn B", locale: "ja", eventIds: [] });
  });

  it("keeps furigana across an update when the form posts it back as a hidden input", async () => {
    const { admin } = await liveWedding();
    await createGuestAction(null, form([["displayName", "Yamada"], ["furigana", "やまだ"], ["side", "both"], ["partyCap", "1"]]));
    const [guest] = await listGuests(admin);
    const saved = await updateGuestAction(
      null,
      form([["id", guest!.id], ["displayName", "Yamada T"], ["furigana", "やまだ"], ["side", "both"], ["partyCap", "1"]]),
    );
    expect(saved).toMatchObject({ ok: true });
    expect(await getGuest(admin, guest!.id)).toMatchObject({ displayName: "Yamada T", furigana: "やまだ" });
  });

  it("an empty name returns a localized field error and creates nothing", async () => {
    const { admin } = await liveWedding();
    const result = await createGuestAction(null, form([["displayName", "  "], ["side", "both"], ["partyCap", "1"]]));
    expect(result).toMatchObject({ ok: false, fieldErrors: { displayName: "Vui lòng nhập trường này." } });
    expect(await listGuests(admin)).toEqual([]);
  });

  it("a viewer cannot create", async () => {
    const { admin } = await liveWedding();
    state.ctx = await addMember(admin, "viewer");
    const result = await createGuestAction(null, form([["displayName", "X"], ["side", "both"], ["partyCap", "1"]]));
    expect(result).toMatchObject({ ok: false });
    expect(await listGuests(admin)).toEqual([]);
  });
});

describe("revokeGuestAction", () => {
  it("sets revokedAt and the old token no longer resolves", async () => {
    const { admin, eventId } = await liveWedding();
    const guest = await createGuest(admin, { displayName: "Lan", eventIds: [eventId] });
    expect(await findGuestByToken(db, guest.token)).not.toBeNull();
    const result = await revokeGuestAction(null, form([["id", guest.id]]));
    expect(result).toMatchObject({ ok: true });
    expect((await getGuest(admin, guest.id)).revokedAt).toBeInstanceOf(Date);
    expect(await findGuestByToken(db, guest.token)).toBeNull();
  });

  it("a viewer cannot revoke", async () => {
    const { admin, eventId } = await liveWedding();
    const guest = await createGuest(admin, { displayName: "Lan", eventIds: [eventId] });
    state.ctx = await addMember(admin, "viewer");
    expect(await revokeGuestAction(null, form([["id", guest.id]]))).toMatchObject({ ok: false });
    expect(await findGuestByToken(db, guest.token)).not.toBeNull();
  });
});

describe("assignInviteCodesAction", () => {
  it("backfills codes and reports the count", async () => {
    const { admin, eventId } = await liveWedding();
    const guest = await createGuest(admin, { displayName: "Lan", eventIds: [eventId] });
    await db
      .update(schema.guests)
      .set({ inviteCode: null })
      .where(and(eq(schema.guests.tenantId, admin.tenantId), eq(schema.guests.id, guest.id)));
    const result = await assignInviteCodesAction(null, form([]));
    expect(result).toMatchObject({ ok: true });
    expect((result as { message: string }).message).toContain("1");
    expect((await getGuest(admin, guest.id)).inviteCode).not.toBeNull();
  });

  it("a viewer is refused", async () => {
    const { admin } = await liveWedding();
    state.ctx = await addMember(admin, "viewer");
    expect(await assignInviteCodesAction(null, form([]))).toMatchObject({ ok: false });
  });
});

describe("rotateGuestAction", () => {
  it("returns the new link with a 43-char token; the old token stops working", async () => {
    const { admin, eventId } = await liveWedding();
    const guest = await createGuest(admin, { displayName: "Lan", eventIds: [eventId] });
    const result = await rotateGuestAction(null, form([["id", guest.id]]));
    expect(result).toMatchObject({ ok: true });
    const link = (result as { notice?: string }).notice!;
    expect(link.startsWith("https://app.example.test/g/")).toBe(true);
    const token = link.slice("https://app.example.test/g/".length);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(token).not.toBe(guest.token);
    expect(await findGuestByToken(db, guest.token)).toBeNull();
    expect((await findGuestByToken(db, token))?.guest.id).toBe(guest.id);
  });
});

describe("guests.create import with ja headers", () => {
  const CSV =
    "氏名,敬称,側,グループ,人数,言語\n" +
    "山田 太郎,様,新郎,友人,2,ja\n" +
    "佐藤 花子,,新婦,同僚,1,\n" +
    "鈴木 一郎,,両家,,3,vi\n";

  async function upload(ctx: TenantContext): Promise<string> {
    const bytes = new TextEncoder().encode(CSV);
    const { fileId } = await storeUpload(
      ctx,
      deps,
      "core.import",
      {
        body: new ReadableStream({
          start(c) {
            c.enqueue(bytes);
            c.close();
          },
        }),
        originalName: "khach-moi.csv",
        declaredMime: "text/csv",
      },
      { writeActionOverride: "guests.write" },
    );
    return fileId;
  }

  it("creates 3 guests invited to the RSVP-enabled, non family-only events only", async () => {
    const { admin, eventId } = await liveWedding();
    await upsertEvent(admin, { kind: "vn_an_hoi", startsAt: at, familyOnly: true });
    await upsertEvent(admin, { kind: "vn_vu_quy", startsAt: at, rsvpEnabled: false });
    const fileId = await upload(admin);
    const f = new FormData();
    f.set("importId", "guests.create");
    f.set("fileId", fileId);
    expect(await commitImportAction(null, f)).toMatchObject({ ok: true });
    const guests = await listGuests(admin);
    expect(guests).toHaveLength(3);
    for (const g of guests) expect(g.eventIds).toEqual([eventId]);
    expect(guests.map((g) => g.side).sort()).toEqual(["both", "bride", "groom"]);
  });
});
