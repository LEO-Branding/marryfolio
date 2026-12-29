import { closeTestDb, testDb } from "@app/core/test";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createGuest, listGuests } from "../guests.js";
import { weddingCtx } from "../test-support.js";
import { listGiftEntries } from "./entries.js";
import { listImportBatches } from "./statement-import.js";
import { seedGiftsDemo } from "./seed.js";
import { listReviewQueue } from "./review.js";

const db = testDb();
afterAll(closeTestDb);

describe("seedGiftsDemo", () => {
  it("VN: sets the plan's code by name, records cash rows only, skips missing names and gives the rest a code", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { admin } = await weddingCtx(db, "vn");
    await createGuest(admin, { displayName: "Nguyễn Văn Nam", eventIds: [] });
    await createGuest(admin, { displayName: "Khách khác", eventIds: [] });
    await seedGiftsDemo(admin);
    const guests = await listGuests(admin);
    expect(guests.find((g) => g.displayName === "Nguyễn Văn Nam")!.inviteCode).toBe("K7M4Q");
    expect(guests.find((g) => g.displayName === "Khách khác")!.inviteCode).toMatch(/^[2-9A-HJKMNP-TV-Z]{5}$/);
    const entries = await listGiftEntries(admin);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ amount: 1_000_000, method: "cash", guestName: "Nguyễn Văn Nam", source: "manual" });
    expect(await listImportBatches(admin)).toEqual([]);
  });

  it("records the envelopes on a workspace without the feature, as seed-demo does on a cloud server", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { admin } = await weddingCtx(db, "vn");
    await createGuest(admin, { displayName: "Nguyễn Văn Nam", eventIds: [] });
    await seedGiftsDemo({ ...admin, entitlements: { has: async () => false } });
    expect(await listGiftEntries(admin)).toHaveLength(1);
  });

  it("JP: seeds cash rows plus one furikomi batch (one confirmed by code, one in review) and is safe to run twice", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { admin } = await weddingCtx(db, "jp");
    for (const displayName of ["山田 太郎", "小川 翔太"]) await createGuest(admin, { displayName, eventIds: [] });
    await createGuest(admin, { displayName: "渡辺 彩", furigana: "ワタナベ アヤ", eventIds: [] });
    await seedGiftsDemo(admin);
    await seedGiftsDemo(admin);
    const entries = await listGiftEntries(admin);
    expect(entries.filter((e) => e.source === "manual")).toHaveLength(1);
    const imported = entries.filter((e) => e.source === "import");
    expect(imported).toHaveLength(2);
    expect(imported.find((e) => e.status === "confirmed")).toMatchObject({ matchedBy: "code", guestName: "小川 翔太", currency: "JPY" });
    const review = await listReviewQueue(admin);
    expect(review).toHaveLength(1);
    expect(review[0]).toMatchObject({ guestId: null, payerName: "ﾜﾀﾅﾍﾞ", suggestion: { guestName: "渡辺 彩", by: "name" } });
    const batches = await listImportBatches(admin);
    expect(batches).toHaveLength(1);
    expect(batches[0]).toMatchObject({ fileName: "demo-furikomi.csv", fileId: null, rowCount: 2 });
  });
});
