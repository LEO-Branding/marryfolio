import { randomBytes } from "node:crypto";

/** 32 random bytes as base64url (43 chars): the guest's link is the only credential an RSVP needs. */
export function newGuestToken(): string {
  return randomBytes(32).toString("base64url");
}

export const GUEST_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
