import { moduleById } from "@app/app-config";
import type { ModuleDefinition } from "@app/core";
import { z } from "zod";

// `module` names the target; every other field is a candidate setting, filtered through the module's defaults.
export const moduleSettingsSchema = z.object({ module: z.string().min(1) }).catchall(z.string());

/** The module a settings form targets, only if it declares settings; the id comes from user input. */
export function settingsModuleOf(id: string): ModuleDefinition<string> | null {
  const mod = moduleById(id);
  return mod?.settings ? mod : null;
}

/**
 * FormData fields -> settings patch, typed by the module's own defaults (core then validates with the
 * module's schema): a boolean default is a checkbox (absent = false), a number default is parsed,
 * anything else stays a string. Keys the module does not declare are dropped.
 */
export function settingsPatchFromForm(
  mod: ModuleDefinition<string>,
  fields: Record<string, string>,
): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  for (const [key, def] of Object.entries(mod.settings?.defaults ?? {})) {
    const raw = fields[key];
    if (typeof def === "boolean") patch[key] = raw === "on" || raw === "true";
    else if (raw === undefined) continue;
    else if (typeof def === "number") patch[key] = raw.trim() === "" ? Number.NaN : Number(raw);
    else patch[key] = raw.trim();
  }
  return patch;
}
