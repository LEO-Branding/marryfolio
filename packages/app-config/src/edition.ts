import { createCommunityEntitlements, featuresOf, type Entitlements, type ModuleDefinition } from "@app/core";
import { weddingModules } from "@app/module-wedding";

// The community edition: the modules every copy of this app ships, and a provider under which each tenant
// has every feature those modules declare. Another edition replaces this file, nothing else.
export const editionModules = weddingModules;

// Where this edition offers its source to the people who use it over a network; null for an edition whose
// licence does not ask for that. The app shell and the sign-in pages link to it.
export const editionSourceUrl: string | null = "https://github.com/LEO-Branding/marryfolio";

/** Nothing in this edition is configured, so there is nothing to check. */
export function assertEditionConfig(): void {}

export function editionEntitlements(mods: readonly ModuleDefinition<string>[]): Entitlements {
  return createCommunityEntitlements(featuresOf(mods));
}
