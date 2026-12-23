import { describe, expect, it } from "vitest";
import {
  DENY_ALL_ENTITLEMENTS,
  createCommunityEntitlements,
  featuresOf,
  hasFeature,
  requireFeature,
} from "./entitlements.js";
import { ForbiddenError } from "./errors.js";
import { defineModule } from "./module.js";
import type { TenantContext } from "./tenancy/context.js";

const ctxWith = (entitlements: TenantContext["entitlements"]) =>
  ({ db: {}, tenantId: "t1", entitlements }) as unknown as TenantContext;

describe("entitlements", () => {
  it("the community provider allows a declared feature and denies an undeclared one", async () => {
    const ctx = ctxWith(createCommunityEntitlements(["notes.pin"]));
    expect(await hasFeature(ctx, "notes.pin")).toBe(true);
    expect(await hasFeature(ctx, "notes.other")).toBe(false);
    // Object.prototype keys are not features.
    expect(await hasFeature(ctx, "constructor")).toBe(false);
  });

  it("DENY_ALL denies everything", async () => {
    expect(await hasFeature(ctxWith(DENY_ALL_ENTITLEMENTS), "notes.pin")).toBe(false);
  });

  it("requireFeature throws feature_not_in_plan, and resolves when the feature is there", async () => {
    const err = await requireFeature(ctxWith(DENY_ALL_ENTITLEMENTS), "notes.pin").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ForbiddenError);
    expect(err).toMatchObject({ code: "feature_not_in_plan" });
    await expect(requireFeature(ctxWith(createCommunityEntitlements(["notes.pin"])), "notes.pin")).resolves.toBeUndefined();
  });

  it("a provider that fails is an error, never an empty answer", async () => {
    const broken = { has: async () => Promise.reject(new Error("plan store down")) };
    await expect(hasFeature(ctxWith(broken), "notes.pin")).rejects.toThrow("plan store down");
  });

  it("featuresOf flattens the features every module declares", () => {
    const a = defineModule({ id: "a", actions: [], features: ["a.x", "a.y"] });
    const b = defineModule({ id: "b", actions: [] });
    const c = defineModule({ id: "c", actions: [], features: ["c.z"] });
    expect(featuresOf([a, b, c])).toEqual(["a.x", "a.y", "c.z"]);
  });
});
