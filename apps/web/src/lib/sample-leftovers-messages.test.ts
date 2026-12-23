import { describe, expect, it } from "vitest";
import { SAMPLE_PATHS, SAMPLE_PATH_KEYS } from "@app/module-wedding/sample-text";
import { ja, vi } from "../../messages";

// next-intl splits a message key on "." and walks nested objects, so resolve the same way.
const resolve = (messages: unknown, key: string): unknown =>
  key.split(".").reduce<unknown>((node, part) => (node !== null && typeof node === "object" ? (node as Record<string, unknown>)[part] : undefined), messages);

describe("sampleLeft labels", () => {
  for (const [name, messages] of [["vi", vi], ["ja", ja]] as const) {
    it(`every sample path resolves to a label in ${name}`, () => {
      for (const path of SAMPLE_PATHS) {
        const key = SAMPLE_PATH_KEYS[path];
        expect(key, path).not.toContain(".");
        const label = resolve(messages, `wedding.sampleLeft.paths.${key}`);
        expect(typeof label, path).toBe("string");
        expect((label as string).trim(), path).not.toBe("");
      }
    });
  }
});
