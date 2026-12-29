import { and, eq, isNull, schema } from "@app/db";
import { InvalidStateError, NotFoundError, actorOf, assertCan, audit, requireFeature, type TenantContext } from "@app/core";
import { GIFTS_RECORDS } from "../features.js";
import type { GuestSide } from "../guests.js";
import { isUuid } from "../input.js";
import { listGiftEntries, type GiftEntry, type GiftEntryView } from "./entries.js";
import { matchTransferNote, type NoteMatch } from "./match.js";
import { suggestGuestByPayer } from "./payer-match.js";
import { GIFTS_WRITE } from "./permissions.js";

export type ReviewItem = GiftEntryView & {
  match: NoteMatch;
  suggestion: { guestId: string; guestName: string; by: "code" | "name" } | null;
};

export type ReviewResolution =
  | { kind: "assign"; guestId: string }
  | { kind: "confirm" }
  /** Reject any suggestion: the money counts, but under no guest. */
  | { kind: "unknown" }
  | { kind: "ignore" }
  | { kind: "reopen" };

const ge = schema.giftEntries;
const g = schema.guests;

export async function listReviewQueue(ctx: TenantContext): Promise<ReviewItem[]> {
  const entries = await listGiftEntries(ctx, { status: "needs_review" });
  if (entries.length === 0) return [];
  // Revoked guests no longer hold a code the couple can hand out, so they are not suggested.
  const guests = await ctx.db
    .select({ id: g.id, displayName: g.displayName, furigana: g.furigana, inviteCode: g.inviteCode })
    .from(g)
    .where(and(eq(g.tenantId, ctx.tenantId), isNull(g.revokedAt)));
  const codes = new Set(guests.flatMap((x) => (x.inviteCode ? [x.inviteCode] : [])));
  const nameOf = new Map(guests.map((x) => [x.id, x.displayName]));
  return entries.map((e) => {
    let suggestion: ReviewItem["suggestion"] = null;
    if (e.guestId !== null && e.guestName !== null) {
      suggestion = { guestId: e.guestId, guestName: e.guestName, by: "code" };
    } else {
      const id = suggestGuestByPayer(e.payerName, guests);
      if (id) suggestion = { guestId: id, guestName: nameOf.get(id)!, by: "name" };
    }
    return { ...e, match: matchTransferNote(e.bankNote ?? "", codes), suggestion };
  });
}

export async function resolveReviewItem(
  ctx: TenantContext,
  id: string,
  resolution: ReviewResolution,
): Promise<GiftEntry> {
  assertCan(ctx, GIFTS_WRITE);
  await requireFeature(ctx, GIFTS_RECORDS);
  if (!isUuid(id)) throw new NotFoundError("gift");
  return ctx.db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(ge)
      .where(and(eq(ge.tenantId, ctx.tenantId), eq(ge.id, id)))
      .for("update");
    if (!current) throw new NotFoundError("gift");

    let set: Partial<typeof ge.$inferInsert>;
    if (resolution.kind === "reopen") {
      if (current.source !== "import" || current.status === "needs_review") throw new InvalidStateError("gift_not_reopenable");
      set = { status: "needs_review" };
    } else {
      if (current.status !== "needs_review") throw new InvalidStateError("gift_not_in_review");
      if (resolution.kind === "ignore") {
        set = { status: "ignored" };
      } else if (resolution.kind === "unknown") {
        set = { status: "confirmed", guestId: null, matchedBy: null };
      } else if (resolution.kind === "confirm") {
        set = { status: "confirmed", matchedBy: current.guestId === null ? null : "manual" };
      } else {
        if (!isUuid(resolution.guestId)) throw new NotFoundError("guest");
        const [guest] = await tx
          .select({ id: g.id, side: g.side })
          .from(g)
          .where(and(eq(g.tenantId, ctx.tenantId), eq(g.id, resolution.guestId)));
        if (!guest) throw new NotFoundError("guest");
        const side = guest.side as GuestSide;
        set = {
          guestId: guest.id,
          status: "confirmed",
          matchedBy: "manual",
          ...(side === "both" ? {} : { side }),
        };
      }
    }

    const [row] = await tx
      .update(ge)
      .set({ ...set, updatedAt: new Date() })
      .where(and(eq(ge.tenantId, ctx.tenantId), eq(ge.id, id)))
      .returning();
    await audit(tx, actorOf(ctx), {
      action: "gift.review",
      targetType: "gift",
      targetId: id,
      summary: { kind: resolution.kind },
    });
    return row!;
  });
}
