import { CORE_ACTIONS, featuresOf, validateModules } from "@app/core";
import { BUDGET_READ, BUDGET_WRITE } from "@app/module-wedding/budget";
import { GIFTS_READ, GIFTS_WRITE } from "@app/module-wedding/gifts";
import { GUESTS_PRINT } from "@app/module-wedding/print";
import { SCHEDULE_READ, SCHEDULE_WRITE } from "@app/module-wedding/schedule";
import { describe, expect, it } from "vitest";
import {
  allJobs,
  allNav,
  entitlements,
  exportById,
  filePurposeById,
  importById,
  mailTemplates,
  moduleById,
  modules,
  policy,
  sourceUrl,
} from "./index.js";
import { MATRIX, ROLES, type Action } from "./roles.js";

describe("app-config", () => {
  // The commercial copy ships this file with a null source URL, so null has to pass here.
  it("an edition's source URL is https or absent", () => {
    expect(sourceUrl === null || /^https:\/\/\S+$/.test(sourceUrl)).toBe(true);
  });

  it("modules validate", () => {
    expect(() => validateModules(modules)).not.toThrow();
  });

  it("ROLES includes admin and admin can do every core action", () => {
    expect(ROLES).toContain("admin");
    for (const a of CORE_ACTIONS) expect(policy.can("admin", a)).toBe(true);
  });

  it("every module action has a cell in every role's row", () => {
    for (const role of ROLES) {
      for (const m of modules) {
        for (const a of m.actions) expect(MATRIX[role], `${role}.${a}`).toHaveProperty(a);
      }
    }
  });

  it("member: everything on the wedding except publishing and printing; core actions denied", () => {
    for (const a of [
      "wedding.read",
      "wedding.write",
      "guests.read",
      "guests.write",
      "rsvp.read",
      "schedule.read",
      "schedule.write",
      "budget.read",
      "budget.write",
      "gifts.read",
      "gifts.write",
    ] as const) {
      expect(policy.can("member", a), a).toBe(true);
    }
    expect(policy.can("member", "wedding.publish")).toBe(false);
    expect(policy.can("member", "guests.print")).toBe(false);
    expect(policy.can("member", "settings.manage")).toBe(false);
  });

  it("viewer: read-only", () => {
    const allowed = Object.entries(MATRIX.viewer)
      // "own" grants on owned records, so it counts as allowed here.
      .filter(([, cell]) => cell !== false)
      .map(([a]) => a)
      .sort();
    expect(allowed).toEqual(["guests.read", "rsvp.read", "schedule.read", "wedding.read"]);
  });

  it("community edition: every tenant has each declared feature, and no undeclared one", async () => {
    const scope = { db: {} as never, tenantId: "t1" };
    for (const f of featuresOf(modules)) expect(await entitlements.has(scope, f), f).toBe(true);
    expect(await entitlements.has(scope, "wedding.nope")).toBe(false);
  });

  it("job names are unique and include mail", () => {
    const names = allJobs().map((j) => j.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toContain("mail");
  });

  it("allNav is sorted by order; moduleById finds modules", () => {
    const orders = allNav().map((n) => n.order);
    expect(orders).toEqual([...orders].sort((a, b) => a - b));
    for (const id of ["wedding", "guests", "rsvp", "schedule", "budget", "gifts"]) expect(moduleById(id)?.id).toBe(id);
    expect(moduleById("nope")).toBeUndefined();
  });

  it("phase-2 nav: viewers see the schedule but never budget or gifts (money)", () => {
    const hrefs = (role: (typeof ROLES)[number]) =>
      allNav()
        .filter((n) => policy.can(role, n.action as Action))
        .map((n) => n.href)
        .filter((h) => ["/schedule", "/budget", "/gifts"].includes(h))
        .sort();
    expect(hrefs("admin")).toEqual(["/budget", "/gifts", "/schedule"]);
    expect(hrefs("member")).toEqual(["/budget", "/gifts", "/schedule"]);
    expect(hrefs("viewer")).toEqual(["/schedule"]);
  });

  it("phase-2 permissions: schedule is open to viewers, money is couple + family only, print is admin only", () => {
    const can = (role: (typeof ROLES)[number], a: string) => policy.can(role, a as Action);
    for (const a of [SCHEDULE_READ, SCHEDULE_WRITE, BUDGET_READ, BUDGET_WRITE, GIFTS_READ, GIFTS_WRITE]) {
      expect(can("admin", a), a).toBe(true);
      expect(can("member", a), a).toBe(true);
      expect(can("viewer", a), a).toBe(a === SCHEDULE_READ);
    }
    expect(ROLES.filter((r) => can(r, GUESTS_PRINT))).toEqual(["admin"]);
    expect([SCHEDULE_READ, SCHEDULE_WRITE, BUDGET_READ, BUDGET_WRITE, GIFTS_READ, GIFTS_WRITE, GUESTS_PRINT]).toEqual([
      "schedule.read",
      "schedule.write",
      "budget.read",
      "budget.write",
      "gifts.read",
      "gifts.write",
      "guests.print",
    ]);
  });

  it("core.import files are readable only by their uploader", async () => {
    const canRead = filePurposeById("core.import")!.canRead!;
    const ctx = { userId: "u1" } as Parameters<typeof canRead>[0];
    expect(await canRead(ctx, { ownerUserId: "u1" } as Parameters<typeof canRead>[1])).toBe(true);
    expect(await canRead(ctx, { ownerUserId: "u2" } as Parameters<typeof canRead>[1])).toBe(false);
  });

  it("registry exposes the wedding hooks", () => {
    expect(filePurposeById("core.import")).toMatchObject({ maxBytes: 5 * 1024 * 1024, writeAction: "settings.manage" });
    expect(filePurposeById("wedding.image")).toMatchObject({ maxBytes: 8 * 1024 * 1024, readAction: "wedding.read" });
    expect(filePurposeById("nope")).toBeUndefined();
    expect(importById("guests.create")).toMatchObject({ action: "guests.write" });
    expect(importById("nope")).toBeUndefined();
    expect(exportById("guests.all")).toMatchObject({ action: "guests.read" });
    expect(exportById("rsvp.all")).toMatchObject({ action: "rsvp.read" });
    expect(exportById("schedule.all")).toMatchObject({ action: SCHEDULE_READ });
    expect(policy.can("viewer", SCHEDULE_READ)).toBe(true);
    expect(exportById("budget.all")).toMatchObject({ action: BUDGET_READ });
    expect(policy.can("viewer", BUDGET_READ)).toBe(false);
    expect(mailTemplates.list().map((t) => t.key)).toEqual(
      expect.arrayContaining(["core.invite", "core.resetPassword", "wedding.rsvpReceived"]),
    );
  });
});
