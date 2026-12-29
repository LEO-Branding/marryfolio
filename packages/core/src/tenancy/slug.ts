import { randomInt } from "node:crypto";

const SUFFIX_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";
const SUFFIX_LENGTH = 6;
const MAX_SLUG = 63;

/** Readable part from the name (Latin letters and digits only) plus a random suffix that keeps it unique. */
export function workspaceSlug(name: string): string {
  const base = name
    .toLowerCase()
    // NFD does not decompose đ.
    .replace(/đ/g, "d")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, MAX_SLUG - SUFFIX_LENGTH - 1)
    .replace(/-+$/, "");
  const suffix = Array.from({ length: SUFFIX_LENGTH }, () => SUFFIX_CHARS[randomInt(SUFFIX_CHARS.length)]).join("");
  return `${base || "wedding"}-${suffix}`;
}
