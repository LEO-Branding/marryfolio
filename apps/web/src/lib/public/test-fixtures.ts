// Shared setup for the public-route integration tests (not imported by app code).
import { randomUUID } from "node:crypto";
import { policy } from "@app/app-config";
import type { Policy, TenantContext } from "@app/core";
import { makeTenantCtx } from "@app/core/test";
import type { Db } from "@app/db";
import {
  createGuest,
  createWedding,
  publish,
  saveContent,
  setTemplate,
  updateWeddingSettings,
  upsertEvent,
  type GuestWithEvents,
  type Wedding,
  type WeddingEvent,
} from "@app/module-wedding";
import type { Locale } from "@app/shared/locale";

export const BASE_URL = "https://thiep.example.test";
export const GROOM = "Khoa Thử";

export type PublishedFixture = {
  admin: TenantContext;
  wedding: Wedding;
  /** RSVP-enabled, visible on /i/. */
  party: WeddingEvent;
  /** Family-only: hidden on /i/, shown to guests invited to it. */
  family: WeddingEvent;
  guest: GuestWithEvents;
  imageId: string;
};

/** A published `vn` wedding (vn-lich-son) whose share image is an uploaded file id; one guest invited to `party`. */
export async function publishedWedding(
  db: Db,
  opts: { guestLocale?: Locale | null; partyCap?: number } = {},
): Promise<PublishedFixture> {
  const admin = await makeTenantCtx(db, policy as unknown as Policy<string, string>, "admin");
  await createWedding(admin, { market: "vn", slug: `w-${randomUUID().slice(0, 8)}`, title: "Đám cưới" });
  const party = await upsertEvent(admin, {
    kind: "vn_tiec_cuoi",
    title: "Tiệc cưới nhà trai",
    startsAt: new Date("2027-05-01T10:00:00Z"),
    venueName: "Nhà hàng Sen Hồng",
  });
  const family = await upsertEvent(admin, {
    kind: "vn_an_hoi",
    title: "Lễ ăn hỏi riêng",
    startsAt: new Date("2027-04-30T02:00:00Z"),
    familyOnly: true,
  });
  const { content } = (await setTemplate(admin, "vn-lich-son")) as { content: Record<string, unknown> };
  const couple = content.couple as { groom: object; bride: object };
  const imageId = randomUUID();
  await saveContent(admin, {
    ...content,
    couple: { ...couple, groom: { ...couple.groom, name: GROOM } },
    share: { title: "Báo hỷ", description: "Thiệp mời", image: { fileId: imageId } },
  });
  const wedding = await publish(admin);
  const guest = await createGuest(admin, {
    displayName: "Lan",
    partyCap: opts.partyCap ?? 3,
    locale: opts.guestLocale ?? null,
    eventIds: [party.id],
  });
  return { admin, wedding, party, family, guest, imageId };
}

/** Two Vietcombank accounts (groom, bride) with uploaded QR images, published. Returns the image file ids and the published content. */
export async function publishGiftAccounts(admin: TenantContext, wedding: Wedding): Promise<{ groomQr: string; brideQr: string; content: unknown }> {
  const groomQr = randomUUID();
  const brideQr = randomUUID();
  const account = (label: string, side: "groom" | "bride", accountNumber: string, fileId: string) => ({
    label,
    bankName: "Vietcombank",
    accountNumber,
    accountName: "TEN THU",
    side,
    qr: { fileId },
  });
  await saveContent(admin, {
    ...(wedding.content as Record<string, unknown>),
    gift: {
      enabled: true,
      accounts: [account("Chú rể", "groom", "0011001234567", groomQr), account("Cô dâu", "bride", "0011007654321", brideQr)],
    },
  });
  const published = await publish(admin);
  return { groomQr, brideQr, content: published.publishedContent };
}

export async function setDeadline(admin: TenantContext, rsvpDeadline: string | null): Promise<void> {
  await updateWeddingSettings(admin, { rsvpDeadline });
}
