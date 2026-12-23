import { describe, expect, it } from "vitest";
import { coreModule } from "@app/core";
import { settingsModuleOf, settingsPatchFromForm } from "./module-settings-form";

describe("settingsPatchFromForm", () => {
  it("maps a checkbox to a boolean: on is true, absent is false", () => {
    const mod = { id: "m", actions: [], settings: { schema: {} as never, defaults: { digestEnabled: false } } };
    expect(settingsPatchFromForm(mod, { digestEnabled: "on" })).toEqual({ digestEnabled: true });
    expect(settingsPatchFromForm(mod, {})).toEqual({ digestEnabled: false });
  });

  it("keeps strings (trimmed), skips absent ones and drops undeclared keys", () => {
    expect(
      settingsPatchFromForm(coreModule, { mailFromName: " Acme ", mailReplyTo: "", module: "core", evil: "x" }),
    ).toEqual({ mailFromName: "Acme", mailReplyTo: "" });
    expect(settingsPatchFromForm(coreModule, { mailFromName: "A" })).toEqual({ mailFromName: "A" });
  });

  it("parses a number default", () => {
    const mod = { id: "m", actions: [], settings: { schema: {} as never, defaults: { n: 1 } } };
    expect(settingsPatchFromForm(mod, { n: "7" })).toEqual({ n: 7 });
    expect(settingsPatchFromForm(mod, { n: "" }).n).toBeNaN();
  });
});

describe("settingsModuleOf", () => {
  it("resolves modules with settings and rejects unknown ids, modules without settings and inherited keys", () => {
    expect(settingsModuleOf("core")).toBe(coreModule);
    expect(settingsModuleOf("wedding")).toBeNull();
    expect(settingsModuleOf("nope")).toBeNull();
    expect(settingsModuleOf("constructor")).toBeNull();
  });
});
