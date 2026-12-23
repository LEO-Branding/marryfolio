import type { Locale } from "@app/shared/locale";
import { TEMPLATES } from "./generated/templates.js";

/** Set by the folder a template is vendored into, never by the template itself. */
export type TemplateTier = "free" | "premium";

export type TemplateMeta = {
  id: string;
  tier: TemplateTier;
  family: "vn" | "jp";
  locales: Locale[];
  /** Second language printed beside the primary one; never one of `locales`. */
  secondaryLocale: Locale | null;
  name: Record<Locale, string>;
  /** `/t/<id>/` + meta.json `preview.desktop`. */
  previewPath: string;
};
import type { PrintFormat } from "./print-formats.js";

/**
 * A template's print variant (`print.html`). `sample` is the templates repo's `print.sample.json`: an overlay
 * (`guest.code`, `guest.qr`, `gift.qr`, `ui.print`) on top of the template's `sample`.
 */
export type TemplatePrint = {
  html: string;
  formats: PrintFormat[];
  sample: object;
  /** One artwork printed for every guest: no guest name, code or QR. */
  shared: boolean;
};

/** `sample` is the template's full render root, app-injected keys included (lint fixture and draft seed). */
export type Template = TemplateMeta & { html: string; schema: object; sample: object; print: TemplatePrint | null };

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

// Shared objects (validateContent caches compiled schemas by identity), frozen so no caller can alter them.
const byId = new Map(TEMPLATES.map((t) => [t.id, deepFreeze(t)]));

export function listTemplates(): TemplateMeta[] {
  return TEMPLATES.map(({ id, tier, family, locales, secondaryLocale, name, previewPath }) => ({
    id,
    tier,
    family,
    locales: [...locales],
    secondaryLocale,
    name: { ...name },
    previewPath,
  }));
}

export function getTemplate(id: string): Template | null {
  return byId.get(id) ?? null;
}
