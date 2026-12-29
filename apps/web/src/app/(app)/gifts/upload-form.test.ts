import type { FormEvent, ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ locale: "vi" as "vi" | "ja", set: [] as unknown[] }));

// Not imported inside the factory: that module imports next-intl itself, which would wait on this mock for ever.
vi.mock("next-intl", async (orig) => ({
  ...(await orig<object>()),
  useTranslations: (namespace: "errors") => translatorFor(state.locale, namespace),
}));
// The form's handler is called directly, so the hook that stores the alert records it instead.
vi.mock("react", async (orig) => ({
  ...(await orig<object>()),
  useState: (initial: unknown) => [initial, (value: unknown) => state.set.push(value)],
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("./actions", () => ({}));

import { translatorFor } from "@/lib/i18n";
import { UploadForm } from "./import/import-forms";

afterEach(() => vi.unstubAllGlobals());

describe("the statement upload form", () => {
  it.each([
    ["vi", "Tính năng này thuộc gói Pro."],
    ["ja", "この機能はProプランでご利用いただけます。"],
  ] as const)("says in %s that the plan refused the upload", async (locale, text) => {
    state.locale = locale;
    state.set = [];
    const file = new File(["x"], "a.csv", { type: "text/csv" });
    vi.stubGlobal("FormData", class {
      get = (name: string) => (name === "file" ? file : "both");
    });
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: "feature_not_in_plan" }), { status: 403 }));
    const form = UploadForm({ side: "both" }) as ReactElement<{ onSubmit: (e: FormEvent) => Promise<void> }>;
    await form.props.onSubmit({ preventDefault: () => {}, currentTarget: {} } as unknown as FormEvent);
    expect(state.set.filter((v) => typeof v === "string")).toEqual([text]);
  });
});
