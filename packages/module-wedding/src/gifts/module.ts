import { MIME_SETS, defineModule } from "@app/core";
import { GIFTS_GUEST_QR, GIFTS_RECORDS } from "../features.js";
import { giftExports } from "./export.js";
import { GIFTS_READ, GIFTS_WRITE } from "./permissions.js";
import { seedGiftsDemo } from "./seed.js";

// Money-gift ledger and statement import. Tables: gift_entries, gift_import_batches. Invitation codes
// (guests.invite_code) belong to the guests module.
export const giftsModule = defineModule({
  id: "gifts",
  actions: [GIFTS_READ, GIFTS_WRITE],
  features: [GIFTS_RECORDS, GIFTS_GUEST_QR],
  nav: [{ href: "/gifts", label: { vi: "Quà mừng", ja: "ご祝儀" }, action: GIFTS_READ, order: 60 }],
  exports: giftExports,
  // Private to the uploader: it lists the whole bank account, so the generic download route checks the owner too.
  filePurposes: [
    {
      id: "gifts.statement",
      maxBytes: 5 * 1024 * 1024,
      mimes: MIME_SETS.spreadsheet,
      writeAction: GIFTS_WRITE,
      readAction: GIFTS_WRITE,
      feature: GIFTS_RECORDS,
      canRead: async (ctx, file) => file.ownerUserId === ctx.userId,
    },
  ],
  // Runs after the wedding seed, which inserts guests directly and so leaves them without a code.
  seedDemo: seedGiftsDemo,
});
