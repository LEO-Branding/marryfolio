// Public surface of the gifts module, imported as "@app/module-wedding/gifts".
export { giftsModule } from "./module.js";
export { GIFTS_READ, GIFTS_WRITE } from "./permissions.js";
export { GIFTS_GUEST_QR, GIFTS_RECORDS } from "../features.js";
export { assignMissingInviteCodes, findGuestByInviteCode } from "../guests.js";
export {
  GIFT_METHODS,
  GIFT_STATUSES,
  createGiftEntry,
  deleteGiftEntry,
  getGiftEntry,
  listGiftEntries,
  updateGiftEntry,
  type GiftEntry,
  type GiftEntryView,
  type GiftInput,
  type GiftListFilter,
  type GiftMethod,
  type GiftStatus,
} from "./entries.js";
export {
  STATEMENT_HEADER_ALIASES,
  cleanText,
  parseAmount,
  parseStatement,
  parseStatementDate,
  type StatementError,
  type StatementParse,
  type StatementRow,
} from "./statement.js";
export {
  STATEMENT_PURPOSE,
  commitStatement,
  deleteImportBatch,
  listImportBatches,
  previewStatement,
  statementExternalRef,
  type GiftImportBatch,
  type StatementPreview,
  type StatementPreviewRow,
} from "./statement-import.js";
export { suggestGuestByPayer } from "./payer-match.js";
export {
  listReviewQueue,
  resolveReviewItem,
  type ReviewItem,
  type ReviewResolution,
} from "./review.js";
export {
  giftSummary,
  summarizeGifts,
  type GiftSummary,
  type SummaryInput,
  type SummaryRow,
  type Totals,
} from "./summary.js";
export { guestAttendance, setAttendance } from "./attendance.js";
export { giftExports } from "./export.js";
export { matchTransferNote, normalizeNote, type NoteMatch } from "./match.js";
export { INVITE_CODE_ALPHABET, INVITE_CODE_LENGTH, normalizeInviteCode } from "../invite-code.js";
