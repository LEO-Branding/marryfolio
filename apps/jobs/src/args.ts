import { isValidTimezone, type JobDefinition } from "@app/core";

export type ParsedArgs =
  | { command: "list" }
  | { command: "crontab"; root: string }
  | { command: "job"; job: JobDefinition; flags: Record<string, string> };

export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UsageError";
  }
}

export const USAGE = `usage: app-job list
       app-job crontab --root <dir>
       app-job <job> [--flag value]...   (see "app-job list"; every declared flag is required except a job's optional ones)`;

// Slug becomes part of demo hostnames, so it must be a valid DNS label.
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function readFlags(rest: string[], allowed: readonly string[]): Map<string, string> {
  const flags = new Map<string, string>();
  for (let i = 0; i < rest.length; i += 2) {
    const name = rest[i];
    if (!name?.startsWith("--") || !allowed.includes(name.slice(2))) {
      throw new UsageError(`unknown argument: ${name ?? ""}`);
    }
    const value = rest[i + 1];
    if (value === undefined || value.startsWith("--"))
      throw new UsageError(`missing value for ${name}`);
    flags.set(name.slice(2), value);
  }
  return flags;
}

function required(flags: Map<string, string>, name: string): string {
  const v = flags.get(name)?.trim();
  if (!v) throw new UsageError(`missing --${name}`);
  return v;
}

export function parseArgs(argv: readonly string[], jobs: readonly JobDefinition[]): ParsedArgs {
  const [command, ...rest] = argv;
  if (command === "list") {
    readFlags(rest, []);
    return { command };
  }
  if (command === "crontab") {
    const root = required(readFlags(rest, ["root"]), "root").replace(/\/+$/, "");
    // The root is spliced unquoted into crontab lines.
    if (!root.startsWith("/") || /\s/.test(root)) {
      throw new UsageError("--root must be an absolute path without whitespace");
    }
    return { command, root };
  }
  const job = jobs.find((j) => j.name === command);
  if (!job) throw new UsageError(command ? `unknown job: ${command}` : "missing job");
  const declared = job.flags ?? [];
  const optional = job.optionalFlags ?? [];
  const flags = readFlags(rest, [...declared, ...optional]);
  const out: Record<string, string> = {};
  for (const name of declared) out[name] = required(flags, name);
  for (const name of optional) {
    if (flags.has(name)) out[name] = required(flags, name);
  }
  // Keyed on the flag name, not the job. Stored as given: resolving it would turn Asia/Ho_Chi_Minh into the
  // legacy alias Asia/Saigon, which the web timezone list leaves out.
  if (out.timezone !== undefined && !isValidTimezone(out.timezone)) {
    throw new UsageError("invalid --timezone (an IANA name such as Asia/Tokyo)");
  }
  const slug = out["tenant-slug"];
  if (slug !== undefined && !SLUG_RE.test(slug)) {
    throw new UsageError("invalid --tenant-slug (lowercase letters, digits, dashes)");
  }
  return { command: "job", job, flags: out };
}
