import { and, eq, schema } from "@app/db";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@app/core";
import { addMember, closeTestDb, makeTenantCtx, testDb } from "@app/core/test";
import { afterAll, describe, expect, it } from "vitest";
import { deleteEvent, listEvents, upsertEvent } from "./events.js";
import { policy, uniqueSlug, weddingCtx } from "./test-support.js";
import {
  createWedding,
  getWedding,
  publish,
  saveContent,
  setTemplate,
  unpublish,
  updateWeddingSettings,
} from "./weddings.js";

const db = testDb();
afterAll(closeTestDb);

const issuesOf = async (p: Promise<unknown>) => {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ValidationError);
  return (err as ValidationError).issues;
};

describe("createWedding", () => {
  it("vn: default locale vi, no address question, noindex on", async () => {
    const admin = await makeTenantCtx(db, policy, "admin");
    expect(await getWedding(admin)).toBeNull();
    const slug = uniqueSlug();
    const w = await createWedding(admin, { market: "vn", slug, title: "Minh & Lan" });
    expect(w).toMatchObject({
      market: "vn",
      defaultLocale: "vi",
      slug,
      title: "Minh & Lan",
      rsvpAskAddress: false,
      noindex: true,
      templateId: null,
      content: null,
      publishedAt: null,
    });
    expect((await getWedding(admin))?.id).toBe(w.id);
  });

  it("jp: default locale ja and the address question on", async () => {
    const { wedding } = await weddingCtx(db, "jp");
    expect(wedding).toMatchObject({ market: "jp", defaultLocale: "ja", rsvpAskAddress: true });
  });

  it("a taken slug is a ValidationError on slug", async () => {
    const { wedding } = await weddingCtx(db);
    const other = await makeTenantCtx(db, policy, "admin");
    expect(await issuesOf(createWedding(other, { market: "vn", slug: wedding.slug, title: "x" }))).toEqual([
      { path: "slug", message: "taken" },
    ]);
  });

  it("rejects a malformed slug, an unknown market and an empty title", async () => {
    const admin = await makeTenantCtx(db, policy, "admin");
    for (const slug of ["ab", "Has-Upper", "a_b_c", "x".repeat(61), "dấu-cách"]) {
      expect(await issuesOf(createWedding(admin, { market: "vn", slug, title: "x" }))).toEqual([
        { path: "slug", message: "invalid" },
      ]);
    }
    expect(
      await issuesOf(createWedding(admin, { market: "kr" as "vn", slug: uniqueSlug(), title: " " })),
    ).toEqual([
      { path: "market", message: "invalid" },
      { path: "title", message: "required" },
    ]);
    expect(await getWedding(admin)).toBeNull();
  });

  it("one wedding per tenant", async () => {
    const { admin } = await weddingCtx(db);
    await expect(createWedding(admin, { market: "vn", slug: uniqueSlug(), title: "x" })).rejects.toBeInstanceOf(
      ConflictError,
    );
  });

  it("a viewer reads but cannot create", async () => {
    const { admin } = await weddingCtx(db);
    const viewer = await addMember(admin, "viewer");
    expect(await getWedding(viewer)).not.toBeNull();
    const fresh = await makeTenantCtx(db, policy, "viewer");
    await expect(createWedding(fresh, { market: "vn", slug: uniqueSlug(), title: "x" })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it("writes an audit row with ids only", async () => {
    const { admin, wedding } = await weddingCtx(db);
    const rows = await db
      .select()
      .from(schema.auditEvents)
      .where(and(eq(schema.auditEvents.tenantId, admin.tenantId), eq(schema.auditEvents.targetId, wedding.id)));
    expect(rows.map((r) => [r.action, r.actorUserId, r.targetType])).toEqual([
      ["wedding.create", admin.userId, "wedding"],
    ]);
  });
});

describe("updateWeddingSettings", () => {
  it("updates the given fields and leaves the rest", async () => {
    const { admin, wedding } = await weddingCtx(db);
    const out = await updateWeddingSettings(admin, {
      defaultLocale: "ja",
      rsvpDeadline: "2027-04-30",
      noindex: false,
      rsvpAskAddress: true,
    });
    expect(out).toMatchObject({
      title: wedding.title,
      defaultLocale: "ja",
      rsvpDeadline: "2027-04-30",
      noindex: false,
      rsvpAskAddress: true,
    });
    const again = await updateWeddingSettings(admin, { rsvpDeadline: null, title: "Mới" });
    expect(again).toMatchObject({ title: "Mới", rsvpDeadline: null, defaultLocale: "ja" });
  });

  it("rejects a bad locale and date", async () => {
    const { admin } = await weddingCtx(db);
    expect(
      await issuesOf(updateWeddingSettings(admin, { defaultLocale: "en" as "vi", rsvpDeadline: "2027-02-30" })),
    ).toEqual([
      { path: "defaultLocale", message: "invalid" },
      { path: "rsvpDeadline", message: "invalid" },
    ]);
  });

  it("without a wedding is NotFound", async () => {
    const admin = await makeTenantCtx(db, policy, "admin");
    await expect(updateWeddingSettings(admin, { noindex: false })).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("publish", () => {
  it("a member cannot publish or unpublish", async () => {
    const { admin } = await weddingCtx(db);
    const member = await addMember(admin, "member");
    await expect(publish(member)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(unpublish(member)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("reports every missing piece", async () => {
    const { admin } = await weddingCtx(db);
    expect(await issuesOf(publish(admin))).toEqual([
      { path: "publish", message: "no_template" },
      { path: "publish", message: "no_content" },
      { path: "publish", message: "no_events" },
    ]);
  });

  it("with template and content but no events is no_events", async () => {
    const { admin } = await weddingCtx(db);
    await setTemplate(admin, "vn-lich-son");
    expect(await issuesOf(publish(admin))).toEqual([{ path: "publish", message: "no_events" }]);
  });

  it("copies the draft; a later draft edit leaves the published copy; unpublish and republish", async () => {
    const { admin } = await weddingCtx(db);
    await upsertEvent(admin, { kind: "vn_tiec_cuoi", startsAt: new Date("2027-05-01T10:00:00Z") });
    const seeded = (await setTemplate(admin, "vn-lich-son")).content!;
    const v1 = { ...seeded, message: { body: "v1" } };
    await saveContent(admin, v1);
    const p = await publish(admin);
    expect(p).toMatchObject({ publishedTemplateId: "vn-lich-son", publishedContent: v1, unpublishedAt: null });
    expect(p.publishedAt).toBeInstanceOf(Date);

    const v2 = { ...seeded, message: { body: "v2" } };
    await saveContent(admin, v2);
    await setTemplate(admin, "vn-sen-hong");
    const after = (await getWedding(admin))!;
    expect(after).toMatchObject({ content: { message: { body: "v2" } }, templateId: "vn-sen-hong" });
    expect(after).toMatchObject({ publishedContent: v1, publishedTemplateId: "vn-lich-son" });

    const u = await unpublish(admin);
    expect(u.unpublishedAt).toBeInstanceOf(Date);
    const again = await publish(admin);
    expect(again).toMatchObject({ publishedContent: { message: { body: "v2" } }, unpublishedAt: null });

    const actions = await db
      .select({ action: schema.auditEvents.action })
      .from(schema.auditEvents)
      .where(eq(schema.auditEvents.tenantId, admin.tenantId));
    expect(actions.map((a) => a.action)).toEqual(
      expect.arrayContaining(["wedding.publish", "wedding.unpublish", "wedding.content", "wedding.template"]),
    );
  });

  it("saveContent takes a JSON object only; setTemplate a non-empty id", async () => {
    const { admin } = await weddingCtx(db);
    for (const bad of [null, [], "x", 3]) {
      expect(await issuesOf(saveContent(admin, bad))).toEqual([{ path: "content", message: "invalid" }]);
    }
    expect(await issuesOf(setTemplate(admin, "  "))).toEqual([{ path: "templateId", message: "invalid" }]);
  });

  it("a viewer cannot edit the draft", async () => {
    const { admin } = await weddingCtx(db);
    const viewer = await addMember(admin, "viewer");
    await expect(saveContent(viewer, {})).rejects.toBeInstanceOf(ForbiddenError);
    await expect(setTemplate(viewer, "vn-lich-son")).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("setTemplate", () => {
  it("an unknown template id is invalid; a template of the other market is family_mismatch", async () => {
    const { admin } = await weddingCtx(db, "vn");
    expect(await issuesOf(setTemplate(admin, "nope"))).toEqual([{ path: "templateId", message: "invalid" }]);
    expect(await issuesOf(setTemplate(admin, "jp-yui"))).toEqual([{ path: "templateId", message: "family_mismatch" }]);
    expect((await getWedding(admin))!.templateId).toBeNull();
  });

  it("seeds a valid draft from the sample in the wedding's locale, without injected keys", async () => {
    const { admin } = await weddingCtx(db, "jp");
    const w = await setTemplate(admin, "jp-yui");
    expect(w.templateId).toBe("jp-yui");
    expect(w.content).toMatchObject({ locale: "ja", letter: expect.any(Object), labels: expect.any(Object) });
    for (const key of ["template", "events", "guest", "rsvp", "ui"]) expect(w.content).not.toHaveProperty(key);
    // The seeded draft saves as is.
    await saveContent(admin, w.content);
  });

  it("keeps the couple's own content across a template switch", async () => {
    const { admin } = await weddingCtx(db, "vn");
    const seeded = (await setTemplate(admin, "vn-lich-son")).content!;
    const couple = { groom: { name: "An", fullName: "Lê An" }, bride: { name: "Bình", fullName: "Trần Bình" } };
    await saveContent(admin, { ...seeded, couple });
    const w = await setTemplate(admin, "vn-sen-hong");
    expect(w.content).toMatchObject({ couple, locale: "vi" });
  });
});

describe("saveContent validation", () => {
  it("needs a chosen template", async () => {
    const { admin } = await weddingCtx(db);
    expect(await issuesOf(saveContent(admin, {}))).toEqual([{ path: "templateId", message: "required" }]);
  });

  it("reports schema problems by JSON path with a short code", async () => {
    const { admin } = await weddingCtx(db);
    type Draft = Record<string, unknown> & { couple: { groom: { name?: string } }; share: object };
    const seeded = (await setTemplate(admin, "vn-lich-son")).content as Draft;
    const noName = structuredClone(seeded);
    delete noName.couple.groom.name;
    expect(await issuesOf(saveContent(admin, noName))).toEqual([{ path: "couple.groom.name", message: "required" }]);

    const tooLong = { ...seeded, share: { ...seeded.share, title: "x".repeat(91) } };
    expect(await issuesOf(saveContent(admin, tooLong))).toEqual([{ path: "share.title", message: "too_long" }]);

    expect(await issuesOf(saveContent(admin, { ...seeded, bogus: 1 }))).toEqual([{ path: "bogus", message: "unknown" }]);
    // The stored draft is unchanged by a rejected save.
    expect((await getWedding(admin))!.content).toEqual(seeded);
  });

  it("drops app-injected keys before validating and storing", async () => {
    const { admin } = await weddingCtx(db);
    const seeded = (await setTemplate(admin, "vn-lich-son")).content!;
    const w = await saveContent(admin, { ...seeded, template: "jp-yui", events: [], ui: {} });
    expect(w.content).toEqual(seeded);
  });
});

describe("events", () => {
  it("a jp kind on a vn wedding is a ValidationError on kind", async () => {
    const { admin } = await weddingCtx(db, "vn");
    expect(
      await issuesOf(upsertEvent(admin, { kind: "jp_hiroen", startsAt: new Date("2027-05-01T10:00:00Z") })),
    ).toEqual([{ path: "kind", message: "invalid" }]);
    const { admin: jp } = await weddingCtx(db, "jp");
    expect(
      await issuesOf(upsertEvent(jp, { kind: "vn_an_hoi", startsAt: new Date("2027-05-01T10:00:00Z") })),
    ).toEqual([{ path: "kind", message: "invalid" }]);
    await upsertEvent(jp, { kind: "other", title: "お茶会", startsAt: new Date("2027-05-01T10:00:00Z") });
  });

  it("creates, updates by id, lists in order and deletes", async () => {
    const { admin } = await weddingCtx(db);
    const late = await upsertEvent(admin, { kind: "vn_tiec_cuoi", startsAt: new Date("2027-05-02T10:00:00Z") });
    const early = await upsertEvent(admin, {
      kind: "vn_an_hoi",
      startsAt: new Date("2027-05-01T02:00:00Z"),
      doorsAt: new Date("2027-05-01T01:30:00Z"),
      venueName: "Nhà gái",
      mapUrl: "https://maps.example.test/x",
    });
    expect((await listEvents(admin)).map((e) => e.id)).toEqual([early.id, late.id]);
    const updated = await upsertEvent(admin, {
      id: late.id,
      kind: "vn_tiec_cuoi",
      startsAt: new Date("2027-05-02T11:00:00Z"),
      sort: -1,
      familyOnly: true,
    });
    expect(updated).toMatchObject({ id: late.id, sort: -1, familyOnly: true });
    expect((await listEvents(admin)).map((e) => e.id)).toEqual([late.id, early.id]);
    await deleteEvent(admin, early.id);
    expect((await listEvents(admin)).map((e) => e.id)).toEqual([late.id]);
  });

  it("rejects a non-http map URL and doors after the start", async () => {
    const { admin } = await weddingCtx(db);
    expect(
      await issuesOf(
        upsertEvent(admin, {
          kind: "vn_tiec_cuoi",
          startsAt: new Date("2027-05-01T10:00:00Z"),
          doorsAt: new Date("2027-05-01T11:00:00Z"),
          mapUrl: "javascript:alert(1)",
        }),
      ),
    ).toEqual([
      { path: "doorsAt", message: "after_start" },
      { path: "mapUrl", message: "invalid" },
    ]);
  });

  it("another tenant's event is NotFound; a viewer cannot write", async () => {
    const a = await weddingCtx(db);
    const b = await weddingCtx(db);
    const ev = await upsertEvent(a.admin, { kind: "vn_tiec_cuoi", startsAt: new Date("2027-05-01T10:00:00Z") });
    await expect(
      upsertEvent(b.admin, { id: ev.id, kind: "vn_tiec_cuoi", startsAt: new Date("2027-05-01T10:00:00Z") }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(deleteEvent(b.admin, ev.id)).rejects.toBeInstanceOf(NotFoundError);
    expect(await listEvents(b.admin)).toEqual([]);
    const viewer = await addMember(a.admin, "viewer");
    await expect(deleteEvent(viewer, ev.id)).rejects.toBeInstanceOf(ForbiddenError);
  });
});
