import { describe, expect, it } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ja, vi } from "../../messages";
import { translatorFor } from "./i18n";

function leaves(node: unknown, path = ""): [string, unknown][] {
  if (node !== null && typeof node === "object") {
    return Object.entries(node).flatMap(([k, v]) => leaves(v, path ? `${path}.${k}` : k));
  }
  return [[path, node]];
}

describe("messages", () => {
  it("vi and ja have identical key sets", () => {
    expect(leaves(ja).map(([k]) => k).sort()).toEqual(leaves(vi).map(([k]) => k).sort());
  });

  it("has no empty strings", () => {
    for (const file of [vi, ja]) {
      for (const [key, value] of leaves(file)) {
        expect(typeof value, key).toBe("string");
        expect((value as string).trim(), key).not.toBe("");
      }
    }
  });

  it("declares the planned namespaces", () => {
    expect(Object.keys(vi)).toEqual([
      "common",
      "wedding",
      "guests",
      "rsvp",
      "public",
      "mail",
      "schedule",
      "budget",
      "gifts",
      "print",
      "auth",
      "settings",
      "ops",
      "overview",
      "platform",
      "errors",
      "legal",
    ]);
    expect(Object.keys(ja)).toEqual(Object.keys(vi));
  });

  it("loads every namespace folder", () => {
    // A folder missing from messages/index.ts would ship strings no page can reach.
    const dir = fileURLToPath(new URL("../../messages", import.meta.url));
    const folders = readdirSync(dir).filter((f) => statSync(join(dir, f)).isDirectory());
    expect(folders.sort()).toEqual(Object.keys(vi).sort());
  });
});

describe("translatorFor", () => {
  it("uses the explicit locale, not any request state", () => {
    expect(translatorFor("ja", "common")("save")).toBe("保存");
    expect(translatorFor("vi", "common")("save")).toBe("Lưu");
  });
});
