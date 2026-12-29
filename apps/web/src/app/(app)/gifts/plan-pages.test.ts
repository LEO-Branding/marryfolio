import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createElement, type FunctionComponent, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ ctx: undefined as unknown }));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: "vi" }) }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), notFound: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/server", () => ({ db: {}, env: {}, logger: { error: vi.fn(), warn: vi.fn() } }));
vi.mock("@/lib/admin-guard", () => ({ requirePlatformAdmin: vi.fn() }));
vi.mock("@/lib/context", () => ({ getContext: async () => state.ctx }));
vi.mock("next-intl/server", async () => {
  const { translatorFor } = await import("@/lib/i18n");
  return { getTranslations: async ({ namespace }: { namespace: "gifts" }) => translatorFor("vi", namespace) };
});
let deps: FileDeps;
vi.mock("@/lib/api-context", () => ({
  get fileDeps() {
    return deps;
  },
}));

import { NextIntlClientProvider } from "next-intl";
import { filePurposeById, policy } from "@app/app-config";
import type { TenantContext } from "@app/core";
import { LocalDiskStorage, storeUpload, type FileDeps } from "@app/core/files";
import { closeTestDb, makeTenantCtx, testDb } from "@app/core/test";
import { createGuest, createWedding, upsertEvent } from "@app/module-wedding";
import { commitStatement, createGiftEntry, GIFTS_WRITE, listGiftEntries } from "@app/module-wedding/gifts";
import { messagesFor } from "@/lib/i18n";
import { dump, elements, has, hrefs, type Element } from "@/lib/test-tree";
import GiftPage from "./[id]/page";
import { DeleteGiftForm, GiftForm } from "./gift-forms";
import { ConfirmForm, UndoForm, UploadForm } from "./import/import-forms";
import ImportStatementPage from "./import/page";
import NewGiftPage from "./new/page";
import GiftsPage from "./page";
import ReceptionPage from "./reception/page";
import ReviewPage from "./review/page";

const db = testDb();
let root: string;
let admin: TenantContext;
let guestId: string;
let manualId: string;
let importedId: string;
let fileId: string;

const NOTICE = "Tính năng này thuộc gói Pro.";
const READ_ONLY = "Chỉ xem: bạn không có quyền sửa quà mừng.";
const GUEST = "Cô Lan Phương";
const HEADER = "Ngày giao dịch,Số tiền ghi có,Nội dung,Tên người chuyển";

async function upload(text: string) {
  const body = new Blob([text]).stream();
  const stored = await storeUpload(admin, deps, "gifts.statement", {
    body,
    originalName: "sao-ke.csv",
    declaredMime: "text/csv",
  });
  return stored.fileId;
}

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "web-gift-pages-"));
  deps = { storage: new LocalDiskStorage(root), purposeById: filePurposeById };
  admin = await makeTenantCtx(db, policy, "admin");
  await createWedding(admin, { market: "vn", slug: `w-${randomUUID().slice(0, 8)}`, title: "Đám cưới" });
  const event = await upsertEvent(admin, { kind: "vn_tiec_cuoi", startsAt: new Date("2027-05-01T10:00:00Z") });
  guestId = (await createGuest(admin, { displayName: GUEST, eventIds: [event.id] })).id;
  manualId = (await createGiftEntry(admin, { guestId, amount: 500000, method: "cash" })).id;
  await commitStatement(admin, deps, await upload(`${HEADER}\n01/02/2027,300000,chuc mung,Người Lạ\n`), "both");
  importedId = (await listGiftEntries(admin)).find((e) => e.source === "import")!.id;
  fileId = await upload(`${HEADER}\n02/02/2027,200000,chuc mung,Người Khác\n`);
});
afterAll(async () => {
  await closeTestDb();
  await rm(root, { recursive: true, force: true });
});

const as = (pro: boolean, over: Partial<TenantContext> = {}) => {
  state.ctx = { ...admin, entitlements: { has: async () => pro }, ...over };
};
const search = (params: Record<string, string>) => ({ searchParams: Promise.resolve(params) });
const RECORDING = ["/gifts/new", "/gifts/reception", "/gifts/import", "/gifts/review"];
const HISTORY = "Các lần nhập";
// The shipped viewer cannot read gifts at all, so the reading-only role is made here.
const readingOnly = { policy: { ...policy, can: (_role: string, action: string) => action !== GIFTS_WRITE } };

/** The markup of the gift form the page rendered, which holds the read-only sentence. */
function formMarkup(all: Element[]) {
  const form = all.find((e) => e.type === GiftForm)!;
  return renderToStaticMarkup(
    createElement(
      NextIntlClientProvider as FunctionComponent<{ locale: string; messages: object; timeZone: string; children?: ReactNode }>,
      { locale: "vi", messages: messagesFor("vi"), timeZone: "UTC" },
      createElement(GiftForm, form.props as Parameters<typeof GiftForm>[0]),
    ),
  );
}

describe("/gifts", () => {
  it("offers every way of recording with the feature", async () => {
    as(true);
    const all = await elements(await GiftsPage(search({})));
    for (const href of RECORDING) expect(hrefs(all)).toContain(href);
    expect(dump(all)).not.toContain(NOTICE);
    expect(dump(all)).not.toContain(HISTORY);
  });

  it("shows the notice and the ledger, with no way to record, without it", async () => {
    as(false);
    const all = await elements(await GiftsPage(search({})));
    expect(dump(all)).toContain(NOTICE);
    expect(dump(all)).toContain(GUEST);
    expect(dump(all)).toContain("Người Lạ");
    for (const href of RECORDING.filter((h) => h !== "/gifts/import")) expect(hrefs(all)).not.toContain(href);
    expect(hrefs(all)).toContain(`/gifts/${manualId}`);
  });

  it("still leads to the import history, and its undo, without it", async () => {
    as(false);
    const all = await elements(await GiftsPage(search({})));
    expect(hrefs(all)).toContain("/gifts/import");
    expect(dump(all)).toContain(HISTORY);
    expect(dump(all)).not.toContain("Nhập sao kê");
  });

  it("offers no history link when nothing was imported", async () => {
    const other = await makeTenantCtx(db, policy, "admin");
    await createWedding(other, { market: "vn", slug: `w-${randomUUID().slice(0, 8)}`, title: "Đám cưới" });
    state.ctx = { ...other, entitlements: { has: async () => false } };
    const all = await elements(await GiftsPage(search({})));
    expect(dump(all)).toContain(NOTICE);
    expect(hrefs(all)).not.toContain("/gifts/import");
  });

  it("offers a role that may not write no history link", async () => {
    as(false, readingOnly);
    const all = await elements(await GiftsPage(search({})));
    expect(hrefs(all)).not.toContain("/gifts/import");
  });
});

describe.each([
  ["/gifts/new", () => NewGiftPage()],
  ["/gifts/review", () => ReviewPage()],
  ["/gifts/reception?guest=", () => ReceptionPage(search({ guest: guestId }))],
])("%s", (_name, page) => {
  it("loads the guests with the feature", async () => {
    as(true);
    expect(dump(await elements(await page()))).toContain(GUEST);
  });

  it("shows only the notice without it", async () => {
    as(false);
    const all = await elements(await page());
    expect(dump(all)).toContain(NOTICE);
    expect(dump(all)).not.toContain(GUEST);
  });
});

describe("/gifts/import?file=", () => {
  it("previews the file with the feature", async () => {
    as(true);
    const all = await elements(await ImportStatementPage(search({ file: fileId })));
    expect(has(all, UploadForm)).toBe(true);
    expect(has(all, ConfirmForm)).toBe(true);
  });

  it("shows the notice and the history, with undo, without it", async () => {
    as(false);
    const all = await elements(await ImportStatementPage(search({ file: fileId })));
    expect(dump(all)).toContain(NOTICE);
    expect(dump(all)).toContain("sao-ke.csv");
    expect(has(all, UndoForm)).toBe(true);
    expect(has(all, UploadForm)).toBe(false);
    expect(has(all, ConfirmForm)).toBe(false);
  });
});

describe("/gifts/[id]", () => {
  const page = () => GiftPage({ params: Promise.resolve({ id: manualId }) });

  it("shows an admin without the feature the notice, a locked form and the delete form", async () => {
    as(false);
    const all = await elements(await page());
    expect(dump(all)).toContain(NOTICE);
    expect(has(all, DeleteGiftForm)).toBe(true);
    const form = formMarkup(all);
    expect(form).toMatch(/<fieldset[^>]* disabled=""/);
    expect(form).not.toContain(READ_ONLY);
  });

  it("still tells a role that may not write why, and offers no upgrade", async () => {
    as(false, readingOnly);
    const all = await elements(await page());
    expect(dump(all)).not.toContain(NOTICE);
    expect(formMarkup(all)).toContain(READ_ONLY);
    expect(has(all, DeleteGiftForm)).toBe(false);
  });

  it("shows an admin with the feature a form that can be edited", async () => {
    as(true);
    const all = await elements(await page());
    expect(dump(all)).not.toContain(NOTICE);
    const form = formMarkup(all);
    expect(form).toContain(">Lưu</button>");
    expect(form).not.toMatch(/<fieldset[^>]* disabled=""/);
    expect(form).not.toContain(READ_ONLY);
    expect(hrefs(all)).not.toContain("/gifts/import");
  });
});

describe("/gifts/[id] of an imported entry", () => {
  const page = () => GiftPage({ params: Promise.resolve({ id: importedId }) });

  it("leads to the import history, and asks only for the undo, without the feature", async () => {
    as(false);
    const all = await elements(await page());
    expect(hrefs(all)).toContain("/gifts/import");
    expect(dump(all)).toContain(HISTORY);
    expect(dump(all)).toContain("hoàn tác cả lần nhập");
    expect(dump(all)).not.toContain("Hãy bỏ qua");
  });

  it("leads there too with the feature, where skipping is still offered", async () => {
    as(true);
    const all = await elements(await page());
    expect(hrefs(all)).toContain("/gifts/import");
    expect(dump(all)).toContain("Hãy bỏ qua");
  });

  it("offers a role that may not write no history link", async () => {
    as(false, readingOnly);
    const all = await elements(await page());
    expect(hrefs(all)).not.toContain("/gifts/import");
  });
});
