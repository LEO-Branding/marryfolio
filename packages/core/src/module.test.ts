import { describe, expect, it } from "vitest";
import { z } from "zod";
import { coreModule } from "./core-module.js";
import { CORE_ACTIONS, defineModule, validateModules } from "./module.js";

const notes = defineModule({
  id: "notes",
  actions: ["notes.read", "notes.write"],
  nav: [{ href: "/notes", label: "Ghi chú", action: "notes.read", order: 10 }],
});
const job = (name: string) => ({
  name,
  description: "d",
  env: [],
  run: async () => ({}),
});

describe("validateModules", () => {
  it("accepts a valid set", () => {
    expect(() => validateModules([coreModule, notes])).not.toThrow();
  });
  it("rejects a duplicate module id", () => {
    expect(() => validateModules([notes, notes])).toThrow(/duplicate module id.*notes/);
  });
  it("rejects an action outside the module namespace", () => {
    const bad = defineModule({ id: "tasks", actions: ["notes.read"] });
    expect(() => validateModules([bad])).toThrow(/tasks.*notes.read/);
  });
  it("rejects a non-core action list in core", () => {
    const bad = defineModule({ id: "core", actions: ["core.other"] });
    expect(() => validateModules([bad])).toThrow(/core\.other/);
  });
  it("rejects a feature outside the module namespace and a duplicate feature", () => {
    const bad = defineModule({ id: "tasks", actions: [], features: ["notes.pin"] });
    expect(() => validateModules([bad])).toThrow(/tasks.*feature id.*notes\.pin/);
    const twice = defineModule({ id: "tasks", actions: [], features: ["tasks.pin", "tasks.pin"] });
    expect(() => validateModules([twice])).toThrow(/duplicate feature id: tasks\.pin/);
    expect(() => validateModules([defineModule({ id: "tasks", actions: [], features: ["tasks.pin"] })])).not.toThrow();
  });
  it("rejects a file purpose whose feature its module does not declare", () => {
    const purpose = {
      id: "tasks.doc",
      feature: "tasks.pin",
      maxBytes: 1,
      mimes: ["image/png"],
      writeAction: "tasks.write",
      readAction: "tasks.write",
    };
    const mod = (features?: string[]) =>
      defineModule({ id: "tasks", actions: ["tasks.write"], features, filePurposes: [purpose] });
    expect(() => validateModules([mod()])).toThrow(/tasks\.doc.*tasks\.pin/);
    expect(() => validateModules([mod(["tasks.pin"])])).not.toThrow();
  });
  it("rejects a duplicate job name", () => {
    const a = defineModule({ id: "a", actions: [], jobs: [job("sync")] });
    const b = defineModule({ id: "b", actions: [], jobs: [job("sync")] });
    expect(() => validateModules([a, b])).toThrow(/duplicate job.*sync/);
  });
  it.each(["send_reminders", "Send", "-x", "", "a b"])("rejects job name %j", (name) => {
    const m = defineModule({ id: "a", actions: [], jobs: [job(name)] });
    expect(() => validateModules([m])).toThrow(/job name/);
  });
  it.each(["list", "crontab"])("rejects reserved job name %s", (name) => {
    const m = defineModule({ id: "a", actions: [], jobs: [job(name)] });
    expect(() => validateModules([m])).toThrow(/reserved/);
  });
  it.each(["* * * *", "* * * * * *", "@daily", "MON * * * *", "*/5 * * * x", "0 1 * * *;ls"])(
    "rejects schedule %j",
    (schedule) => {
      const m = defineModule({ id: "a", actions: [], jobs: [{ ...job("ok-job"), schedule }] });
      expect(() => validateModules([m])).toThrow(/schedule/);
    },
  );
  it("accepts ranges, lists and steps in a schedule", () => {
    const m = defineModule({
      id: "a",
      actions: [],
      jobs: [{ ...job("ok-job"), schedule: "*/5 0-6,12 1,15 * 1-5" }],
    });
    expect(() => validateModules([m])).not.toThrow();
  });
  it("rejects a nav item whose action is not in its module", () => {
    const bad = defineModule({
      id: "tasks",
      actions: ["tasks.read"],
      nav: [{ href: "/t", label: "T", action: "tasks.write", order: 1 }],
    });
    expect(() => validateModules([bad])).toThrow(/tasks.*tasks.write/);
  });
});

describe("validateModules declarative hooks", () => {
  const tpl = (key: string) => ({
    key,
    label: "L",
    scope: "tenant" as const,
    variables: {},
    defaultSubject: "s",
    defaultBody: "b",
  });
  const purpose = (id: string) => ({
    id,
    maxBytes: 1,
    mimes: ["image/png"],
    writeAction: "a.write",
    readAction: "a.read",
  });
  const exp = (id: string) => ({
    id,
    label: "L",
    action: "a.read",
    columns: [{ key: "k", header: "K" }],
    rows: async () => [],
  });
  const imp = (id: string) => ({
    id,
    label: "L",
    action: "a.write",
    columns: [{ key: "k", headers: ["K"] }],
    rowSchema: z.object({ k: z.string() }),
    commit: async () => ({ created: 0, updated: 0 }),
  });
  const mod = (id: string, hooks: object) =>
    defineModule({ id, actions: [`${id}.read`, `${id}.write`], ...hooks });

  it("accepts prefixed ids", () => {
    const m = defineModule({
      id: "a",
      actions: ["a.read", "a.write"],
      mailTemplates: [tpl("a.welcome")],
      filePurposes: [purpose("a.doc")],
      exports: [exp("a.list")],
      imports: [imp("a.list")],
    });
    expect(() => validateModules([m])).not.toThrow();
  });
  it.each([
    ["mailTemplates", tpl, "template key"],
    ["filePurposes", purpose, "file purpose id"],
    ["exports", exp, "export id"],
    ["imports", imp, "import id"],
  ] as const)("%s: rejects a duplicate id and a wrong prefix", (field, make, what) => {
    const dup = mod("a", { [field]: [make("a.x"), make("a.x")] });
    expect(() => validateModules([dup])).toThrow(new RegExp(`${what}.*a.x`));
    const bad = mod("b", { [field]: [make("other.x")] });
    expect(() => validateModules([bad])).toThrow(new RegExp(`module b.*${what}.*other.x`));
  });
});

describe("coreModule", () => {
  it("declares the core actions, nav and settings defaults", () => {
    expect(coreModule.id).toBe("core");
    expect(coreModule.actions).toEqual(CORE_ACTIONS);
    expect(coreModule.nav?.map((n) => [n.order, n.href, n.action])).toEqual([
      [900, "/settings", "settings.manage"],
      [910, "/settings/staff", "staff.manage"],
      [920, "/settings/mail-templates", "mailTemplates.manage"],
      [930, "/settings/audit", "audit.read"],
    ]);
    expect(coreModule.mailTemplates?.map((t) => [t.key, t.scope])).toEqual([
      ["core.invite", "tenant"],
      ["core.resetPassword", "platform"],
      ["core.signup", "platform"],
      ["core.signupExisting", "platform"],
    ]);
    const s = coreModule.settings!;
    expect(s.defaults).toEqual({ mailFromName: "", mailReplyTo: "" });
    expect(s.schema.safeParse(s.defaults).success).toBe(true);
    expect(s.schema.safeParse({ mailFromName: "x", mailReplyTo: "a@b.co" }).success).toBe(true);
    expect(s.schema.safeParse({ mailFromName: "x", mailReplyTo: "nope" }).success).toBe(false);
    expect(s.schema.safeParse({ mailFromName: "a\nBcc: x@y.co", mailReplyTo: "" }).success).toBe(false);
    expect(s.schema.safeParse({ mailFromName: "x", mailReplyTo: "a@b.co\nBcc: x@y.co" }).success).toBe(false);
  });
  it("settings schema is a zod type", () => {
    expect(coreModule.settings!.schema).toBeInstanceOf(z.ZodType);
  });
});
