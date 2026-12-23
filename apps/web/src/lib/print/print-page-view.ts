import type { PrintFormat } from "@app/invitation-templates";
import type { PrintCopy } from "./print-query";

const DIE_CUT_FORMATS: readonly PrintFormat[] = ["lg2", "envelope"];

export type PrintPageView = {
  /** The shared/per-guest select is offered. */
  showCopyChoice: boolean;
  /** The shared copy is what the page shows and the document renders. */
  shared: boolean;
  /** The URL asked for a shared copy the template cannot print. */
  sharedUnsupported: boolean;
  /** Side/group/status filters, summary, parts and the missing-code warning. */
  showGuestControls: boolean;
  bleedLabel: "bleed" | "bleedDie";
};

/** Which controls the print page shows; a one-guest link never offers the shared copy. */
export function printPageView(opts: {
  copy: PrintCopy;
  format: PrintFormat;
  templateShared: boolean;
  guestId: string | null;
}): PrintPageView {
  const wantsShared = opts.copy === "shared";
  const shared = wantsShared && opts.templateShared;
  return {
    showCopyChoice: opts.templateShared && opts.guestId === null,
    shared,
    sharedUnsupported: wantsShared && !opts.templateShared,
    showGuestControls: !shared && opts.guestId === null,
    bleedLabel: DIE_CUT_FORMATS.includes(opts.format) ? "bleedDie" : "bleed",
  };
}
