import { describe, expect, it } from "vitest";
import { INVITE_CODE_ALPHABET, INVITE_CODE_LENGTH, newInviteCode, normalizeInviteCode } from "./invite-code.js";

/** Returns the scripted byte chunks in order, one per call. */
function scripted(...chunks: number[][]): (n: number) => Uint8Array {
  let i = 0;
  return () => {
    const chunk = chunks[i++];
    if (!chunk) throw new Error("scripted random exhausted");
    return Uint8Array.from(chunk);
  };
}

describe("newInviteCode", () => {
  it("returns a 5-char code from the unambiguous alphabet", () => {
    expect(newInviteCode(new Set())).toMatch(/^[2-9A-HJKMNP-TV-Z]{5}$/);
  });

  it("uses every alphabet symbol and nothing outside it over many calls", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 10_000; i++) {
      for (const ch of newInviteCode(new Set())) {
        expect(INVITE_CODE_ALPHABET).toContain(ch);
        seen.add(ch);
      }
    }
    expect(seen.size).toBe(INVITE_CODE_ALPHABET.length);
  });

  it("discards bytes >= 240 (rejection sampling, no modulo bias)", () => {
    expect(INVITE_CODE_LENGTH).toBe(5);
    expect(newInviteCode(new Set(), scripted([250, 3, 3, 3, 3, 3]))).toBe("55555");
  });

  it("skips codes already in taken", () => {
    const random = scripted([0, 0, 0, 0, 0], [1, 1, 1, 1, 1]);
    expect(newInviteCode(new Set(["22222"]), random)).toBe("33333");
  });

  it("throws after 50 consecutive collisions", () => {
    const taken = new Set<string>();
    // Every candidate draws byte 0 -> "22222", which is always taken.
    const random = (n: number) => new Uint8Array(n);
    taken.add("22222");
    expect(() => newInviteCode(taken, random)).toThrow(new Error("invite code space exhausted"));
  });
});

describe("normalizeInviteCode", () => {
  it("trims, uppercases and strips spaces and dashes", () => {
    expect(normalizeInviteCode(" k7m-2q ")).toBe("K7M2Q");
  });

  it("returns null for a wrong length", () => {
    expect(normalizeInviteCode("K7M2")).toBeNull();
    expect(normalizeInviteCode("K7M2QX")).toBeNull();
    expect(normalizeInviteCode("")).toBeNull();
  });

  it("returns null for a character outside the alphabet", () => {
    expect(normalizeInviteCode("K0M2Q")).toBeNull();
  });
});
