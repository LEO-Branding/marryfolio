import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LocalDiskStorage } from "./local-disk.js";

let root: string;
let storage: LocalDiskStorage;
beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "uploads-"));
  storage = new LocalDiskStorage(root);
});
afterAll(() => rm(root, { recursive: true, force: true }));

async function* chunks(...parts: string[]) {
  for (const p of parts) yield new Uint8Array(Buffer.from(p));
}
const read = async (s: ReadableStream<Uint8Array>) => Buffer.from(await new Response(s).arrayBuffer()).toString();

describe("LocalDiskStorage", () => {
  it("round-trips a blob and reads a byte range", async () => {
    await storage.put("t1/ab/abcdef", chunks("hello ", "world"));
    expect(await read(await storage.get("t1/ab/abcdef"))).toBe("hello world");
    expect(await read(await storage.get("t1/ab/abcdef", { start: 6, end: 10 }))).toBe("world");
    expect(storage.pathOf("t1/ab/abcdef")).toBe(path.join(root, "t1", "ab", "abcdef"));
  });

  it("remove deletes the blob and is idempotent", async () => {
    await storage.put("t1/cd/gone", chunks("x"));
    await storage.remove("t1/cd/gone");
    await storage.remove("t1/cd/gone");
    await expect(storage.get("t1/cd/gone")).rejects.toThrow();
  });

  it("rejects traversal and absolute keys on every operation", async () => {
    for (const key of ["../x", "t1/../../x", path.resolve(root, "..", "x"), "", "."]) {
      await expect(storage.put(key, chunks("x")), key).rejects.toThrow("invalid storage key");
      await expect(storage.get(key), key).rejects.toThrow("invalid storage key");
      await expect(storage.remove(key), key).rejects.toThrow("invalid storage key");
      expect(() => storage.pathOf(key), key).toThrow("invalid storage key");
    }
  });

  it("never overwrites an existing key", async () => {
    await storage.put("t1/ef/once", chunks("a"));
    await expect(storage.put("t1/ef/once", chunks("b"))).rejects.toThrow();
    expect(await read(await storage.get("t1/ef/once"))).toBe("a");
  });
});
