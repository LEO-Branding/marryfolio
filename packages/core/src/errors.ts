export const INVALID_STATE_REASONS = [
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
] as const;
// Modules add their own reasons, so the accepted type stays open while the base list is still suggested.
export type InvalidStateReason = (typeof INVALID_STATE_REASONS)[number] | (string & {});

// Empty in the base; verticals add codes through ConflictError's open type.
export const CONFLICT_CODES = [] as const;
export type ConflictCode = (typeof CONFLICT_CODES)[number] | (string & {});

export class AppError extends Error {
  readonly code: string;
  constructor(code: string, message: string = code) {
    super(message);
    this.name = new.target.name;
    this.code = code;
  }
}

export class ForbiddenError extends AppError {
  constructor(code: string = "forbidden") {
    super(code);
  }
}

export class NotFoundError extends AppError {
  readonly entity: string;
  constructor(entity: string) {
    super("not_found", `${entity} not found`);
    this.entity = entity;
  }
}

export class InvalidStateError extends AppError {
  constructor(reason: InvalidStateReason) {
    super(reason);
  }
}

// Deliberately not an InvalidStateError: callers map it per settings key, not per fixed reason.
export class InvalidSettingsError extends AppError {
  readonly key: string;
  constructor(key: string, options?: { cause?: unknown }) {
    super("invalid_settings", `invalid setting: ${key}`);
    this.key = key;
    if (options?.cause !== undefined) this.cause = options.cause;
  }
}

export class ConflictError extends AppError {
  constructor(code: ConflictCode) {
    super(code);
  }
}

export class ValidationError extends AppError {
  readonly issues: { path: string; message: string }[];
  constructor(issues: { path: string; message: string }[]) {
    super("validation", `validation failed: ${issues.map((i) => i.path).join(", ")}`);
    this.issues = issues;
  }
}
