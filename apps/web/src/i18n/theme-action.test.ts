import { beforeEach, describe, expect, it, vi } from "vitest";

const set = vi.fn();
const revalidatePath = vi.fn();
vi.mock("next/headers", () => ({ cookies: async () => ({ set }) }));
vi.mock("next/cache", () => ({ revalidatePath }));

const { setThemeAction } = await import("./theme-action");

beforeEach(() => {
  set.mockClear();
  revalidatePath.mockClear();
});

describe("setThemeAction", () => {
  it.each(["dark", "light"])("stores %s in a one-year, lax, site-wide cookie", async (theme) => {
    await expect(setThemeAction(theme)).resolves.toEqual({ ok: true });
    expect(set).toHaveBeenCalledExactlyOnceWith("mf-theme", theme, { maxAge: 31_536_000, sameSite: "lax", path: "/" });
    expect(revalidatePath).toHaveBeenCalledWith("/", "layout");
  });

  it.each(["", "LIGHT", "blue", " light", "auto"])("refuses %j without touching the cookie", async (value) => {
    await expect(setThemeAction(value)).resolves.toEqual({ ok: false });
    expect(set).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
