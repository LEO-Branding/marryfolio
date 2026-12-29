import { describe, expect, it } from "vitest";
import {
  AppError,
  CONFLICT_CODES,
  ConflictError,
  ForbiddenError,
  INVALID_STATE_REASONS,
  InvalidStateError,
  NotFoundError,
  ValidationError,
} from "./errors.js";

describe("errors", () => {
  it("InvalidStateError carries the reason as code", () => {
    const e = new InvalidStateError("last_admin");
    expect(e.code).toBe("last_admin");
    expect(e).toBeInstanceOf(AppError);
    expect(e).toBeInstanceOf(Error);
  });
  it("accepts a module-defined reason", () => {
    expect(new InvalidStateError("notes_locked").code).toBe("notes_locked");
  });
  it("other errors have stable codes", () => {
    expect(new ForbiddenError().code).toBe("forbidden");
    const nf = new NotFoundError("client");
    expect(nf.code).toBe("not_found");
    expect(nf.message).toContain("client");
    expect(new ConflictError("domain_taken").code).toBe("domain_taken");
    expect(new ConflictError("x")).toBeInstanceOf(AppError);
  });
  it("ValidationError carries issues", () => {
    const e = new ValidationError([{ path: "name", message: "required" }]);
    expect(e.code).toBe("validation");
    expect(e.issues).toEqual([{ path: "name", message: "required" }]);
    expect(e).toBeInstanceOf(AppError);
  });
  it("exposes runtime lists", () => {
    expect([...INVALID_STATE_REASONS]).toEqual([
      "last_admin",
      "cannot_disable_self",
      "invite_invalid",
      "invite_expired",
      "invite_used",
      "invite_signin_required",
      "invite_wrong_account",
      "email_taken",
      "tenant_has_admin",
      "mail_not_configured",
      "mail_from_domain",
      "unknown_role",
      "role_not_allowed",
      "slug_taken",
      "cannot_ban_self",
      "import_already_committed",
      "signup_busy",
      "signup_link_invalid",
      "invite_limit",
    ]);
    expect([...CONFLICT_CODES]).toEqual([]);
  });
});
