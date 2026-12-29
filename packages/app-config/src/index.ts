import {
  coreModule,
  createMailTemplates,
  createPolicy,
  validateModules,
  type ExportDef,
  type FilePurposeDef,
  type ImportDef,
  type JobDefinition,
  type ModuleDefinition,
  type NavItem,
} from "@app/core";
import { assertEditionConfig, editionEntitlements, editionModules, editionSourceUrl } from "./edition.js";
import { MATRIX, ROLES } from "./roles.js";

export { MATRIX, ROLES, ROLE_LABELS, type Action, type Role } from "./roles.js";

export { assertEditionConfig };

export const appName = "Marryfolio";
export const appSubtitle = "Wedding Planner";
export const sourceUrl = editionSourceUrl;

export const modules = [coreModule, ...editionModules] as const;

export const policy = createPolicy({ roles: ROLES, matrix: MATRIX });

const all: readonly ModuleDefinition<string>[] = modules;

// Module scope: a malformed module (job name, schedule, action namespace) fails every importer at load.
validateModules(all);

export const entitlements = editionEntitlements(all);

export const mailTemplates = createMailTemplates(
  all.flatMap((m) => m.mailTemplates ?? []),
  { appName },
);

export function allNav(): NavItem<string>[] {
  return all.flatMap((m) => m.nav ?? []).sort((a, b) => a.order - b.order);
}

export function allJobs(): JobDefinition[] {
  return all.flatMap((m) => m.jobs ?? []);
}

export function moduleById(id: string): ModuleDefinition<string> | undefined {
  return all.find((m) => m.id === id);
}

export function filePurposeById(id: string): FilePurposeDef<string> | undefined {
  return all.flatMap((m) => m.filePurposes ?? []).find((p) => p.id === id);
}

export function importById(id: string): ImportDef<string> | undefined {
  return all.flatMap((m) => m.imports ?? []).find((i) => i.id === id);
}

export function exportById(id: string): ExportDef<string> | undefined {
  return all.flatMap((m) => m.exports ?? []).find((e) => e.id === id);
}
