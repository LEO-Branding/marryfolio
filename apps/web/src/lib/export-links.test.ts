import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ planLink: vi.fn(), has: vi.fn() }));

vi.mock("@/lib/plan", () => ({ planLink: mocks.planLink }));

import { CORE_XLSX_EXPORT } from "@app/core";
import type { WebContext } from "@/lib/context";
import { xlsxLink } from "./export-links";

const ctx = { db: "db", tenantId: "t", entitlements: { has: mocks.has } } as unknown as WebContext;

beforeEach(() => vi.resetAllMocks());

describe("xlsxLink", () => {
  it("is the download with the feature", async () => {
    mocks.has.mockResolvedValue(true);
    expect(await xlsxLink(ctx, "gifts.ledger")).toEqual({ href: "/api/exports/gifts.ledger?format=xlsx", pro: false });
    expect(mocks.has).toHaveBeenCalledWith({ db: "db", tenantId: "t" }, CORE_XLSX_EXPORT);
  });

  it("is the way to Pro without it", async () => {
    mocks.has.mockResolvedValue(false);
    mocks.planLink.mockReturnValue("/plan-here");
    expect(await xlsxLink(ctx, "guests.all")).toEqual({ href: "/plan-here", pro: true });
    expect(mocks.planLink).toHaveBeenCalledWith(ctx);
  });

  it("is nothing without the feature and without a way to Pro", async () => {
    mocks.has.mockResolvedValue(false);
    mocks.planLink.mockReturnValue(null);
    expect(await xlsxLink(ctx, "guests.all")).toBeNull();
  });

  it("does not take a provider that fails for a no", async () => {
    mocks.has.mockRejectedValue(new Error("down"));
    await expect(xlsxLink(ctx, "guests.all")).rejects.toThrow("down");
  });
});
