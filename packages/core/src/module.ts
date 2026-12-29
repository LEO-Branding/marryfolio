import type { Db } from "@app/db";
import type { Mailer } from "@app/mail";
import type { Locale } from "@app/shared/locale";
import type { Logger } from "@app/shared/logger";
import type { z } from "zod";
import type { Localized } from "./localized.js";
import type { TenantContext } from "./tenancy/context.js";

export const CORE_ACTIONS = [
  "settings.manage",
  "staff.manage",
  "audit.read",
  "mailTemplates.manage",
] as const;

export type NavItem<A extends string> = {
  href: string;
  label: Localized;
  action: A;
  order: number;
};

export type JobDeps = {
  db: Db;
  log: Logger;
  env: NodeJS.ProcessEnv;
  mailer: Mailer | null;
  now: () => Date;
};

export type JobDefinition = {
  name: string;
  description: string;
  schedule?: string;
  flags?: readonly string[];
  /** Accepted like `flags` but may be omitted; an omitted one is absent from the run's flags. */
  optionalFlags?: readonly string[];
  /** The job works without mail: a mailer the environment cannot build is skipped with a warning. */
  optionalMailer?: boolean;
  env: readonly string[];
  run(deps: JobDeps, flags: Record<string, string>): Promise<Record<string, unknown>>;
};

export type FileMeta = {
  id: string;
  tenantId: string;
  purpose: string;
  originalName: string;
  mime: string;
  sizeBytes: number;
  createdAt: Date;
  ownerUserId: string | null;
};

export type MailTemplateDef = {
  key: string;
  label: Localized;
  scope: "tenant" | "platform";
  variables: Record<string, Localized>;
  defaultSubject: string;
  defaultBody: string;
  // `defaultSubject`/`defaultBody` are the `vi` text; a locale missing here falls back to them.
  translations?: Partial<Record<Locale, { subject: string; body: string }>>;
};

export type FilePurposeDef<A extends string> = {
  id: string;
  maxBytes: number;
  mimes: readonly string[];
  writeAction: A;
  readAction: A;
  /** A feature of the module; an upload needs the tenant to have it, reading a stored file does not. */
  feature?: string;
  canRead?: (ctx: TenantContext, file: FileMeta) => Promise<boolean>;
};

export type ExportColumn = {
  key: string;
  header: Localized;
  kind?: "text" | "number" | "date" | "datetime";
};

export type ExportDef<A extends string> = {
  id: string;
  label: Localized;
  action: A;
  columns: ExportColumn[];
  /** Row cap (default DEFAULT_EXPORT_MAX_ROWS); above it the route answers 413 instead of building the file. */
  maxRows?: number;
  /**
   * The route passes `limit: cap + 1`; return at most `limit` rows (apply it in SQL) so the cap bounds memory.
   * `locale` is the requester's: label-like cell text (sides, statuses) follows it, like the headers.
   */
  rows(ctx: TenantContext, opts?: { limit?: number; locale?: Locale }): Promise<Record<string, unknown>[]>;
};

export const DEFAULT_EXPORT_MAX_ROWS = 50_000;

export type ImportDef<A extends string, T = unknown> = {
  id: string;
  label: Localized;
  action: A;
  columns: { key: string; headers: string[] }[];
  rowSchema: z.ZodType<T>;
  /** `txCtx.db` is the import transaction; module code must write through it. */
  commit(txCtx: TenantContext, rows: T[]): Promise<{ created: number; updated: number }>;
};

export type ModuleDefinition<A extends string> = {
  id: string;
  actions: readonly A[];
  /** Feature ids (`<moduleId>.<name>`) a tenant may or may not have; checked with `requireFeature`. */
  features?: readonly string[];
  nav?: NavItem<A>[];
  settings?: { schema: z.ZodType; defaults: Record<string, unknown> };
  jobs?: JobDefinition[];
  mailTemplates?: MailTemplateDef[];
  filePurposes?: FilePurposeDef<A>[];
  exports?: ExportDef<A>[];
  // `any`: rowSchema/commit are checked together per entry via ImportDef<A, T>; the list holds mixed T.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  imports?: ImportDef<A, any>[];
  /**
   * `opts.env` is the job's environment, for the demo deployment's own settings (never read from the repo).
   * `opts.now`, when given, asks for sample data dated relative to it instead of the fixed dates.
   */
  seedDemo?: (ctx: TenantContext, opts?: { env?: Record<string, string | undefined>; now?: Date }) => Promise<void>;
};

export function defineModule<const A extends string>(
  def: ModuleDefinition<A>,
): ModuleDefinition<A> {
  return def;
}

// A plain slug: cron lines pass the name unquoted, and a name the cron wrapper refuses would fail on every tick.
const JOB_NAME_RE = /^[a-z0-9][a-z0-9-]*$/;
// The CLI verbs handled by apps/jobs before it looks a job up; a job with one of these names is unreachable.
export const RESERVED_JOB_NAMES: readonly string[] = ["list", "crontab"];
// Conservative: numbers, `*`, `/`, `,`, `-` only. Month/day names and `@` macros are not portable across crons.
const CRON_FIELD_RE = /^[0-9*/,-]+$/;

export function validateJobDefinition(j: Pick<JobDefinition, "name" | "schedule">): void {
  if (!JOB_NAME_RE.test(j.name)) {
    throw new Error(`invalid job name: ${JSON.stringify(j.name)} (lowercase letters, digits, dashes)`);
  }
  if (RESERVED_JOB_NAMES.includes(j.name)) throw new Error(`job name is reserved: ${j.name}`);
  if (j.schedule !== undefined) {
    const fields = j.schedule.trim().split(/\s+/);
    if (fields.length !== 5 || !fields.every((f) => CRON_FIELD_RE.test(f))) {
      throw new Error(
        `job ${j.name}: schedule must be 5 cron fields of digits and * / , - : ${JSON.stringify(j.schedule)}`,
      );
    }
  }
}

export function validateModules(mods: readonly ModuleDefinition<string>[]): void {
  const ids = new Set<string>();
  const jobs = new Set<string>();
  const seen = {
    "mail template key": new Set<string>(),
    "file purpose id": new Set<string>(),
    "export id": new Set<string>(),
    "import id": new Set<string>(),
    "feature id": new Set<string>(),
  };
  const claim = (moduleId: string, kind: keyof typeof seen, id: string) => {
    if (seen[kind].has(id)) throw new Error(`duplicate ${kind}: ${id} (module ${moduleId})`);
    seen[kind].add(id);
    if (!id.startsWith(`${moduleId}.`)) {
      throw new Error(`module ${moduleId}: ${kind} must start with "${moduleId}.": ${id}`);
    }
  };
  for (const m of mods) {
    if (ids.has(m.id)) throw new Error(`duplicate module id: ${m.id}`);
    ids.add(m.id);
    const allowedCore = CORE_ACTIONS as readonly string[];
    for (const a of m.actions) {
      if (m.id === "core") {
        if (!allowedCore.includes(a)) throw new Error(`module core: action not in CORE_ACTIONS: ${a}`);
      } else if (!a.startsWith(`${m.id}.`)) {
        throw new Error(`module ${m.id}: action must start with "${m.id}.": ${a}`);
      }
    }
    for (const j of m.jobs ?? []) {
      validateJobDefinition(j);
      if (jobs.has(j.name)) throw new Error(`duplicate job name: ${j.name} (module ${m.id})`);
      jobs.add(j.name);
    }
    for (const f of m.features ?? []) claim(m.id, "feature id", f);
    for (const t of m.mailTemplates ?? []) claim(m.id, "mail template key", t.key);
    for (const p of m.filePurposes ?? []) {
      claim(m.id, "file purpose id", p.id);
      if (p.feature !== undefined && !(m.features ?? []).includes(p.feature)) {
        throw new Error(`module ${m.id}: file purpose ${p.id} uses feature not in module: ${p.feature}`);
      }
    }
    for (const e of m.exports ?? []) claim(m.id, "export id", e.id);
    for (const i of m.imports ?? []) claim(m.id, "import id", i.id);
    for (const n of m.nav ?? []) {
      if (!m.actions.includes(n.action)) {
        throw new Error(`module ${m.id}: nav ${n.href} uses action not in module: ${n.action}`);
      }
    }
  }
}
