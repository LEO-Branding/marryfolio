import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  cookie: undefined as string | undefined,
  wedding: null as { defaultLocale: string } | null,
  canRead: true,
}));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => (state.cookie === undefined ? undefined : { value: state.cookie }) }),
}));
vi.mock("@app/module-wedding", () => ({ getWedding: vi.fn(async () => state.wedding) }));
const ctx = { role: "viewer", policy: { can: () => state.canRead } };
vi.mock("@/lib/context", () => ({ getContext: async () => ctx }));

import { getWedding } from "@app/module-wedding";
import { localeFor, requestLocale } from "./app-locale";

beforeEach(() => {
  state.cookie = undefined;
  state.wedding = null;
  state.canRead = true;
  vi.mocked(getWedding).mockClear();
});

describe("localeFor", () => {
  it("the user's own choice wins without reading the wedding", async () => {
    state.cookie = "ja";
    state.wedding = { defaultLocale: "vi" };
    expect(await localeFor(ctx as never)).toBe("ja");
    expect(getWedding).not.toHaveBeenCalled();
  });

  it("without a choice it follows the wedding's default locale", async () => {
    state.wedding = { defaultLocale: "ja" };
    expect(await localeFor(ctx as never)).toBe("ja");
  });

  it("an unsupported cookie is ignored", async () => {
    state.cookie = "fr";
    state.wedding = { defaultLocale: "ja" };
    expect(await localeFor(ctx as never)).toBe("ja");
  });

  it("no wedding, or a role that cannot read it, is vi", async () => {
    expect(await localeFor(ctx as never)).toBe("vi");
    state.canRead = false;
    state.wedding = { defaultLocale: "ja" };
    expect(await localeFor(ctx as never)).toBe("vi");
    expect(getWedding).toHaveBeenCalledTimes(1);
  });
});

describe("requestLocale", () => {
  it("is the cookie when supported, else vi", async () => {
    expect(await requestLocale()).toBe("vi");
    state.cookie = "ja";
    expect(await requestLocale()).toBe("ja");
    state.cookie = "xx";
    expect(await requestLocale()).toBe("vi");
  });
});
