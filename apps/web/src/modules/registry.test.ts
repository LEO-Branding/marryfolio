import { describe, expect, it, vi } from "vitest";

// The registry pulls in the settings forms and their server actions; neither may touch env or DB here.
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server", () => ({ env: {}, db: {}, logger: {} }));

import { modules } from "@app/app-config";
import { MODULE_SETTINGS_FORMS } from "./registry";

describe("MODULE_SETTINGS_FORMS", () => {
  it("has a form for exactly the modules that declare settings", () => {
    const withSettings = modules.filter((m) => m.settings).map((m) => m.id);
    expect(Object.keys(MODULE_SETTINGS_FORMS).sort()).toEqual([...withSettings].sort());
  });
});
