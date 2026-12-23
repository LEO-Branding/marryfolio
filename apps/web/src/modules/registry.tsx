import type { ComponentType } from "react";
import { CoreSettingsForm } from "./core/settings-form";

// Keyed by module id. A module with `settings` and no entry here is caught by registry.test.ts.
export const MODULE_SETTINGS_FORMS: Record<string, ComponentType<{ values: Record<string, unknown> }>> = {
  core: CoreSettingsForm,
};
