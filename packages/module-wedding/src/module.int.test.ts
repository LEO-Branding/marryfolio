import { closeTestDb, testDb } from "@app/core/test";
import { afterAll, describe, expect, it } from "vitest";
import { BUDGET_READ } from "./budget/permissions.js";
import { upsertEvent } from "./events.js";
import { SCHEDULE_READ } from "./schedule/permissions.js";
import { createGuest, listGuests } from "./guests.js";
import { validateModules, type ModuleDefinition } from "@app/core";
import { WEDDING_ACTIONS, weddingModule, weddingModules } from "./module.js";
import { GIFTS_READ } from "./gifts/permissions.js";
import { submitRsvp } from "./rsvp.js";
import { publishedWithGuest, weddingCtx } from "./test-support.js";

const db = testDb();
afterAll(closeTestDb);

const modules: readonly ModuleDefinition<string>[] = weddingModules;
const importDef = () => modules.flatMap((m) => m.imports ?? []).find((i) => i.id === "guests.create")!;
const exportDef = (id: string) => modules.flatMap((m) => m.exports ?? []).find((e) => e.id === id)!;

describe("wedding module hooks", () => {
  it("declares its actions, file purpose and mail template", () => {
    expect(() => validateModules(weddingModules)).not.toThrow();
    expect(weddingModules.flatMap((m) => m.actions)).toEqual([...WEDDING_ACTIONS]);
    expect(WEDDING_ACTIONS).toEqual([
      "wedding.read",
      "wedding.write",
      "wedding.publish",
      "guests.read",
      "guests.write",
      "guests.print",
      "rsvp.read",
      "schedule.read",
      "schedule.write",
      "budget.read",
      "budget.write",
      "gifts.read",
      "gifts.write",
    ]);
    expect(weddingModules.map((m) => m.id)).toEqual(["wedding", "guests", "rsvp", "schedule", "budget", "gifts"]);
    expect(weddingModule.filePurposes).toEqual([
      {
        id: "wedding.image",
        maxBytes: 8 * 1024 * 1024,
        mimes: ["image/png", "image/jpeg", "image/webp"],
        writeAction: "wedding.write",
        readAction: "wedding.read",
      },
    ]);
    const tpl = weddingModule.mailTemplates!.find((t) => t.key === "wedding.rsvpReceived")!;
    expect(tpl.scope).toBe("tenant");
    expect(Object.keys(tpl.variables)).toEqual(["guestName", "weddingTitle", "summary", "rsvpUrl"]);
    expect(tpl.translations?.ja?.subject).toBeTruthy();
    expect(modules.flatMap((m) => m.exports ?? []).map((e) => [e.id, e.action])).toEqual([
      ["guests.all", "guests.read"],
      ["rsvp.all", "rsvp.read"],
      ["schedule.all", SCHEDULE_READ],
      ["budget.all", BUDGET_READ],
      ["gifts.all", GIFTS_READ],
      ["gifts.ledger", GIFTS_READ],
    ]);
  });

  it("guest import maps vi/ja/en headers and bounds the rows", () => {
    const def = importDef();
    expect(def.action).toBe("guests.write");
    expect(def.columns).toEqual([
      { key: "name", headers: ["họ tên", "氏名", "name"] },
      { key: "honorific", headers: ["xưng hô", "敬称", "honorific"] },
      { key: "side", headers: ["nhà", "側", "side"] },
      { key: "group", headers: ["nhóm", "グループ", "group"] },
      { key: "party", headers: ["số người", "人数", "party"] },
      { key: "locale", headers: ["ngôn ngữ", "言語", "locale"] },
    ]);
    const row = (o: Record<string, string>) => ({
      name: "A",
      honorific: "",
      side: "",
      group: "",
      party: "",
      locale: "",
      ...o,
    });
    expect(def.rowSchema.parse(row({}))).toEqual({
      name: "A",
      honorific: "",
      side: "both",
      group: null,
      party: 1,
      locale: null,
    });
    expect(def.rowSchema.parse(row({ side: "Nhà trai", party: "3", locale: "ja" }))).toMatchObject({
      side: "groom",
      party: 3,
      locale: "ja",
    });
    expect(def.rowSchema.parse(row({ side: "新婦" }))).toMatchObject({ side: "bride" });
    const bads: Record<string, string>[] = [{ name: " " }, { side: "x" }, { party: "0" }, { party: "2.5" }, { locale: "en" }];
    for (const bad of bads) {
      expect(def.rowSchema.safeParse(row(bad)).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it("import commit uses the transaction and invites to every RSVP-enabled, non family-only event", async () => {
    const { admin } = await weddingCtx(db);
    const open = await upsertEvent(admin, { kind: "vn_tiec_cuoi", startsAt: new Date("2027-05-01T10:00:00Z") });
    await upsertEvent(admin, { kind: "vn_an_hoi", startsAt: new Date("2027-04-01T02:00:00Z"), familyOnly: true });
    await upsertEvent(admin, { kind: "vn_vu_quy", startsAt: new Date("2027-04-02T02:00:00Z"), rsvpEnabled: false });
    const rows = [
      { name: "Một", honorific: "anh", side: "groom", group: "Bạn", party: 2, locale: null },
      { name: "Hai", honorific: "", side: "both", group: null, party: 1, locale: "ja" },
    ];
    await expect(
      db.transaction(async (tx) => {
        expect(await importDef().commit({ ...admin, db: tx }, rows)).toEqual({ created: 2, updated: 0 });
        throw new Error("rollback please");
      }),
    ).rejects.toThrow("rollback please");
    expect(await listGuests(admin)).toEqual([]);
    await importDef().commit(admin, rows);
    const guests = await listGuests(admin);
    // One statement gives both rows the same created_at, so the name breaks the tie.
    expect(guests.map((g) => [g.displayName, g.side, g.partyCap, g.locale, g.eventIds])).toEqual([
      ["Hai", "both", 1, "ja", [open.id]],
      ["Một", "groom", 2, null, [open.id]],
    ]);
    expect(new Set(guests.map((g) => g.token)).size).toBe(2);
  });

  it("exports are tenant-scoped and honor the limit", async () => {
    const { admin, event, guest } = await publishedWithGuest(db);
    const other = await publishedWithGuest(db);
    await createGuest(admin, { displayName: "Khác", eventIds: [event.id] });
    await submitRsvp(
      db,
      guest.token,
      { answers: [{ eventId: event.id, attending: true, adults: 2, children: 1 }], message: "Vui" },
      { now: new Date("2027-01-01T00:00:00Z"), mailDomain: null, baseUrl: "https://app.example.test" },
    );
    const guestsRows = await exportDef("guests.all").rows(admin);
    // The other tenant also has a "Lan": a third row would mean a leak.
    expect(guestsRows.map((r) => r.name)).toEqual(["Lan", "Khác"]);
    // The printed card and the gift transfer note carry this code, so the couple needs it in the list they share.
    expect(guestsRows[0]).toMatchObject({ code: guest.inviteCode });
    expect(await exportDef("guests.all").rows(admin, { limit: 1 })).toHaveLength(1);
    const rsvpRows = await exportDef("rsvp.all").rows(admin);
    expect(rsvpRows).toEqual([
      expect.objectContaining({ guest: "Lan", event: "Tiệc cưới", attending: "Tham dự", adults: 2, children: 1, message: "Vui" }),
      expect.objectContaining({ guest: "Khác", event: "Tiệc cưới", attending: "Chưa trả lời", adults: null, children: null }),
    ]);
    expect(await exportDef("rsvp.all").rows(other.admin)).toEqual([
      expect.objectContaining({ guest: "Lan", attending: "Chưa trả lời" }),
    ]);
    // A Japanese requester gets Japanese cell labels (the headers are localized by the route).
    expect(await exportDef("rsvp.all").rows(admin, { locale: "ja" })).toEqual([
      expect.objectContaining({ guest: "Lan", event: "披露宴", attending: "出席" }),
      expect.objectContaining({ guest: "Khác", attending: "未回答" }),
    ]);
    expect((await exportDef("guests.all").rows(admin, { locale: "ja" }))[0]).toMatchObject({ side: "両家", status: "有効" });
  });

  it("rsvp.all exports side, group, the JP mailing fields and skips events without RSVP", async () => {
    const { admin, event, guest } = await publishedWithGuest(db);
    const closed = await upsertEvent(admin, { kind: "vn_an_hoi", startsAt: new Date("2027-04-01T02:00:00Z"), rsvpEnabled: false });
    await createGuest(admin, { displayName: "Chỉ lễ đóng", eventIds: [closed.id] });
    await submitRsvp(
      db,
      guest.token,
      {
        answers: [{ eventId: event.id, attending: true, adults: 1, children: 0 }],
        furigana: "ラン",
        postalCode: "100-0001",
        address: "Tokyo",
      },
      { now: new Date("2027-01-01T00:00:00Z"), mailDomain: null, baseUrl: "https://app.example.test" },
    );
    const def = exportDef("rsvp.all");
    expect(def.columns.map((c) => c.key)).toEqual([
      "guest", "side", "group", "event", "attending", "adults", "children", "dietary", "message", "submittedAt",
      "furigana", "postalCode", "address", "contact",
    ]);
    expect(await def.rows(admin)).toEqual([
      expect.objectContaining({ guest: "Lan", side: "Cả hai", furigana: "ラン", postalCode: "100-0001", address: "Tokyo" }),
    ]);
  });
});
