"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { assertCan, InvalidStateError, NotFoundError, requireFeature, ValidationError } from "@app/core";
import { GUEST_SIDES } from "@app/module-wedding";
import {
  commitStatement,
  createGiftEntry,
  deleteGiftEntry,
  deleteImportBatch,
  findGuestByInviteCode,
  GIFT_METHODS,
  GIFTS_RECORDS,
  GIFTS_WRITE,
  resolveReviewItem,
  setAttendance,
  updateGiftEntry,
  type GiftInput,
} from "@app/module-wedding/gifts";
import { todayIn } from "@app/shared/dates";
import { formatMoney } from "@/lib/format";
import { runAction, type ActionState, type ActionSuccess, type RunOptions } from "@/lib/action";
import { fileDeps } from "@/lib/api-context";
import type { WebContext } from "@/lib/context";
import { appLocale } from "@/lib/app-locale";
import { assertDemoRoom } from "@/lib/demo-rows";
import { translatorFor } from "@/lib/i18n";
import { parseMoneyInput } from "@/lib/money";
import { planGate } from "@/lib/plan";
import { weddingValidationState } from "@/lib/wedding-errors";

// Every action authorizes inside the module call (assertCan); a page hiding a control is not enforcement.

async function ui() {
  const locale = await appLocale();
  const t = translatorFor(locale, "gifts");
  const invalid = translatorFor(locale, "wedding")("errors.invalid");
  const opts: RunOptions = { onValidationError: (err) => weddingValidationState(err, locale) };
  const upgrade = translatorFor(locale, "errors")("upgrade");
  return { t, invalid, opts, upgrade };
}

const revalidate = () => revalidatePath("/gifts", "layout");

const blankToNull = (v: string | undefined) => (v === undefined || v.trim() === "" ? null : v.trim());

function fields(invalid: string) {
  return {
    guestId: z.string().optional(),
    // An unreadable amount becomes the `amount` field error through the schema, before the module runs.
    amount: z.string().refine((v) => parseMoneyInput(v) !== null, { error: invalid }),
    currency: z.string().optional(),
    method: z.enum(GIFT_METHODS, { error: invalid }),
    receivedOn: z.string().optional(),
    side: z.enum(["", ...GUEST_SIDES], { error: invalid }).optional(),
    payerName: z.string().optional(),
    note: z.string().optional(),
  };
}

type Fields = z.infer<z.ZodObject<ReturnType<typeof fields>>>;

function toInput(f: Fields): GiftInput {
  return {
    // Update replaces every field: the form always submits the current guest, and an empty pick means "none".
    guestId: blankToNull(f.guestId),
    amount: parseMoneyInput(f.amount) ?? 0,
    currency: blankToNull(f.currency) ?? undefined,
    method: f.method,
    receivedOn: blankToNull(f.receivedOn),
    side: f.side ? f.side : undefined,
    payerName: f.payerName,
    note: f.note,
  };
}

export async function createGiftAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { t, invalid, opts, upgrade } = await ui();
  const plan = planGate();
  const state = await runAction(
    z.object(fields(invalid)),
    formData,
    async (raw, ctx) => {
      await assertDemoRoom(ctx, "giftEntries");
      await plan.watch(ctx, createGiftEntry(ctx, toInput(raw)));
      revalidate();
      return t("created");
    },
    { ...opts, demo: "open" },
  );
  return plan.link(state, upgrade);
}

export async function updateGiftAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { t, invalid, opts, upgrade } = await ui();
  const plan = planGate();
  const state = await runAction(
    z.object({ ...fields(invalid), id: z.uuid() }),
    formData,
    async ({ id, ...raw }, ctx) => {
      await plan.watch(ctx, updateGiftEntry(ctx, id, toInput(raw)));
      revalidate();
      return t("saved");
    },
    { ...opts, demo: "open" },
  );
  return plan.link(state, upgrade);
}

type Translate = Awaited<ReturnType<typeof ui>>["t"];

// The shared mapper shows module-specific reasons as a generic message, so the ones a user can act on are named here.
function failureText(err: unknown, t: Translate): string | null {
  if (err instanceof InvalidStateError) {
    if (err.code === "statement_already_imported") return t("errors.alreadyImported");
    if (err.code === "gift_not_in_review" || err.code === "gift_not_reopenable") return t("errors.notInReview");
  }
  if (err instanceof ValidationError && err.issues.some((i) => i.message === "statement_header_not_found")) {
    return t("errors.headerNotFound");
  }
  if (err instanceof NotFoundError) return t("errors.notFound");
  return null;
}

/** runAction whose known domain failures read in the user's language instead of the generic line. */
async function runLocalized<S extends z.ZodType>(
  t: Translate,
  schema: S,
  formData: FormData,
  fn: (input: z.infer<S>, ctx: WebContext) => Promise<ActionSuccess>,
  opts?: RunOptions,
): Promise<ActionState> {
  let failure: string | null = null;
  const state = await runAction(
    schema,
    formData,
    async (input, ctx) => {
      try {
        return await fn(input, ctx);
      } catch (err) {
        failure = failureText(err, t);
        throw err;
      }
    },
    opts,
  );
  return failure !== null && state && !state.ok ? { ...state, error: failure } : state;
}

export async function commitStatementAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { t, invalid, opts, upgrade } = await ui();
  const plan = planGate();
  const state = await runLocalized(
    t,
    z.object({ fileId: z.uuid(), side: z.enum(GUEST_SIDES, { error: invalid }) }),
    formData,
    async ({ fileId, side }, ctx) => {
      const result = await plan.watch(ctx, commitStatement(ctx, fileDeps, fileId, side));
      revalidate();
      redirect(result.review > 0 ? "/gifts/review" : "/gifts");
    },
    opts,
  );
  return plan.link(state, upgrade);
}

export async function deleteBatchAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { t } = await ui();
  return runLocalized(t, z.object({ id: z.uuid() }), formData, async ({ id }, ctx) => {
    await deleteImportBatch(ctx, id);
    revalidate();
    return t("import.undone");
  });
}

export async function resolveReviewAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { t, invalid, opts, upgrade } = await ui();
  const plan = planGate();
  const state = await runLocalized(
    t,
    z
      .object({
        id: z.uuid(),
        kind: z.enum(["assign", "confirm", "unknown", "ignore", "reopen"], { error: invalid }),
        guestId: z.string().optional(),
      })
      .refine((v) => v.kind !== "assign" || (v.guestId ?? "") !== "", { path: ["guestId"], error: invalid }),
    formData,
    async ({ id, kind, guestId }, ctx) => {
      await plan.watch(ctx, resolveReviewItem(ctx, id, kind === "assign" ? { kind, guestId: guestId! } : { kind }));
      revalidate();
      return t("queue.resolved");
    },
    { ...opts, demo: "open" },
  );
  return plan.link(state, upgrade);
}

export async function receptionLookupAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { t, opts, upgrade } = await ui();
  const plan = planGate();
  let unknown = false;
  const state = await runLocalized(
    t,
    z.object({ code: z.string(), eventId: z.string().optional() }),
    formData,
    async ({ code, eventId }, ctx) => {
      // Looking a code up reads guests, which a viewer may do; the desk itself is a write surface.
      assertCan(ctx, GIFTS_WRITE);
      // The module lookup is open (invite codes are free), so the desk asks for the plan before it looks anything up.
      await plan.watch(ctx, requireFeature(ctx, GIFTS_RECORDS));
      const guest = await findGuestByInviteCode(ctx, code);
      if (!guest) {
        unknown = true;
        throw new NotFoundError("guest");
      }
      const query = new URLSearchParams();
      if (eventId) query.set("event", eventId);
      query.set("guest", guest.id);
      redirect(`/gifts/reception?${query}`);
    },
    { ...opts, demo: "open" },
  );
  return unknown ? { ok: false, error: t("desk.unknownCode") } : plan.link(state, upgrade);
}

export async function checkInAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { t, invalid, opts, upgrade } = await ui();
  const plan = planGate();
  const state = await runLocalized(
    t,
    z.object({ guestId: z.uuid(), eventId: z.uuid(), attended: z.enum(["true", "false"], { error: invalid }) }),
    formData,
    async ({ guestId, eventId, attended }, ctx) => {
      await plan.watch(ctx, setAttendance(ctx, guestId, eventId, attended === "true"));
      revalidate();
      return attended === "true" ? t("desk.checkedIn") : t("desk.checkInCleared");
    },
    { ...opts, demo: "open" },
  );
  return plan.link(state, upgrade);
}

export async function receptionGiftAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { t, invalid, opts, upgrade } = await ui();
  const plan = planGate();
  const state = await runLocalized(
    t,
    z.object({
      guestId: z.uuid(),
      amount: z.string().refine((v) => parseMoneyInput(v) !== null, { error: invalid }),
      currency: z.string().optional(),
    }),
    formData,
    async ({ guestId, amount, currency }, ctx) => {
      await assertDemoRoom(ctx, "giftEntries");
      const entry = await plan.watch(
        ctx,
        createGiftEntry(ctx, {
          guestId,
          amount: parseMoneyInput(amount) ?? 0,
          currency: blankToNull(currency) ?? undefined,
          method: "cash",
          receivedOn: todayIn(ctx.timezone, new Date()),
        }),
      );
      revalidate();
      return t("desk.envelopeSaved", { amount: formatMoney(entry.amount, entry.currency) });
    },
    { ...opts, demo: "open" },
  );
  return plan.link(state, upgrade);
}

export async function deleteGiftAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { t } = await ui();
  // The shared error mapper shows module-specific reasons as a generic message, so this one is reported here.
  let imported = false;
  const state = await runAction(z.object({ id: z.uuid() }), formData, async ({ id }, ctx) => {
    try {
      await deleteGiftEntry(ctx, id);
    } catch (err) {
      imported = err instanceof InvalidStateError && err.message === "gift_imported";
      throw err;
    }
    revalidate();
    return t("deleted");
  });
  return imported ? { ok: false, error: t("errors.imported") } : state;
}
