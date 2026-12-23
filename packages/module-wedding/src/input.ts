import { ValidationError } from "@app/core";

export type Issue = { path: string; message: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Postgres rejects a malformed uuid with an error, so ids from user input are checked before any query.
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);

/** Trimmed text, or null when absent or blank; pushes `required` / `too_long` / `invalid` into `issues`. */
export function text(
  issues: Issue[],
  path: string,
  value: unknown,
  max: number,
  opts: { required?: boolean } = {},
): string | null {
  if (value !== undefined && value !== null && typeof value !== "string") {
    issues.push({ path, message: "invalid" });
    return null;
  }
  const v = (value ?? "").trim();
  if (v === "") {
    if (opts.required) issues.push({ path, message: "required" });
    return null;
  }
  if (v.length > max) {
    issues.push({ path, message: "too_long" });
    return null;
  }
  return v;
}

export function throwIfAny(issues: Issue[]): void {
  if (issues.length > 0) throw new ValidationError(issues);
}
