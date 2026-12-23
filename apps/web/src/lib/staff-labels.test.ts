import { describe, expect, it } from "vitest";
import { ROLES, ROLE_LABELS } from "@app/app-config";
import { roleLabel, roleOptions } from "./staff-labels";

describe("roleLabel", () => {
  it("vi matches app-config's ROLE_LABELS for every role", () => {
    for (const role of ROLES) expect(roleLabel(role, "vi")).toBe(ROLE_LABELS[role]);
  });

  it("ja names every role in Japanese", () => {
    for (const role of ROLES) expect(roleLabel(role, "ja")).not.toBe(ROLE_LABELS[role]);
    expect(roleLabel("admin", "ja")).toBe("管理者");
  });

  it("an unknown role shows its id, never a prototype member", () => {
    expect(roleLabel("owner", "ja")).toBe("owner");
    expect(roleLabel("constructor", "vi")).toBe("constructor");
  });

  it("roleOptions lists every role in config order", () => {
    expect(roleOptions("ja").map((o) => o.value)).toEqual([...ROLES]);
  });
});
