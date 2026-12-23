import { describe, expect, it } from "vitest";
import { printPageView } from "./print-page-view";

const base = { copy: "guest", format: "a5", templateShared: true, guestId: null } as const;

describe("printPageView", () => {
  it("offers the copy choice only for a shared-capable template and no single guest", () => {
    expect(printPageView(base).showCopyChoice).toBe(true);
    expect(printPageView({ ...base, templateShared: false }).showCopyChoice).toBe(false);
    expect(printPageView({ ...base, guestId: "g1" }).showCopyChoice).toBe(false);
  });

  it("hides the guest controls in shared mode", () => {
    const v = printPageView({ ...base, copy: "shared" });
    expect(v).toMatchObject({ shared: true, showGuestControls: false, sharedUnsupported: false });
    expect(printPageView(base)).toMatchObject({ shared: false, showGuestControls: true });
  });

  it("falls back to the guest view and flags a shared URL on a template without a shared copy", () => {
    const v = printPageView({ ...base, copy: "shared", templateShared: false });
    expect(v).toMatchObject({ shared: false, sharedUnsupported: true, showGuestControls: true });
  });

  it("hides guest controls for a one-guest link", () => {
    expect(printPageView({ ...base, guestId: "g1" }).showGuestControls).toBe(false);
  });

  it("labels the 2 mm bleed for lg2 and envelope only", () => {
    expect(printPageView({ ...base, format: "lg2" }).bleedLabel).toBe("bleedDie");
    expect(printPageView({ ...base, format: "envelope" }).bleedLabel).toBe("bleedDie");
    for (const format of ["a5", "a6", "a5-fold"] as const) expect(printPageView({ ...base, format }).bleedLabel).toBe("bleed");
  });
});
