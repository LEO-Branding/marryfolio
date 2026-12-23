import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Reaching the session, the database or a cookie means the demo gate let the call through.
class Reached extends Error {}
const reached = vi.hoisted(() => ({ fail: (): never => { throw new Error("not set"); }, ip: "192.0.2.1" }));
const trap = () => new Proxy({}, { get: () => () => reached.fail() });

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "cf-connecting-ip": reached.ip }),
  cookies: async () => ({ get: () => undefined, set: () => reached.fail() }),
}));
vi.mock("@/lib/server", () => ({
  db: trap(),
  auth: { api: trap() },
  env: { BETTER_AUTH_URL: "https://demo.example.test", DATA_DIR: "./data" },
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));
vi.mock("@/lib/app-locale", () => ({ appLocale: async () => "vi", requestLocale: async () => "vi" }));
vi.mock("@/lib/context", async (orig) => ({ ...(await orig<object>()), getContext: async () => reached.fail() }));
vi.mock("@/lib/admin-guard", () => ({ requirePlatformAdmin: async () => reached.fail() }));

const SRC = path.resolve(__dirname, "..");
const BLOCKED = "Bản demo không hỗ trợ thao tác này.";

/** Everything a visitor of the public demo can do through a server action. Add a line only on purpose. */
const OPEN = [
  "app/(app)/actions.ts switchTenantAction",
  "app/(app)/budget/actions.ts saveCategoryAction",
  "app/(app)/budget/actions.ts saveItemAction",
  "app/(app)/gifts/actions.ts checkInAction",
  "app/(app)/gifts/actions.ts createGiftAction",
  "app/(app)/gifts/actions.ts receptionGiftAction",
  "app/(app)/gifts/actions.ts receptionLookupAction",
  "app/(app)/gifts/actions.ts resolveReviewAction",
  "app/(app)/gifts/actions.ts updateGiftAction",
  "app/(app)/guests/actions.ts assignInviteCodesAction",
  "app/(app)/guests/actions.ts createGuestAction",
  "app/(app)/guests/actions.ts updateGuestAction",
  "app/(app)/schedule/actions.ts applyPresetAction",
  "app/(app)/schedule/actions.ts saveScheduleItemAction",
  "app/(app)/wedding/actions.ts saveContentAction",
  "app/(app)/wedding/actions.ts setTemplateAction",
  "i18n/locale-action.ts setLocaleAction",
  "i18n/theme-action.ts setThemeAction",
];

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return sources(p);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
  });
}
const DIRECTIVE = /^\s*["']use server["'];?\s*$/m;
const actionFiles = sources(SRC).filter((f) => DIRECTIVE.test(readFileSync(f, "utf8")));

type Action = (...args: unknown[]) => Promise<unknown>;

/** First argument for the raw actions, which take a value instead of a form. */
const RAW_ARG: Record<string, string> = { setLocaleAction: "ja", setThemeAction: "dark", switchTenantAction: "x" };

async function outcome(name: string, action: Action): Promise<"open" | "blocked" | string> {
  try {
    const state = RAW_ARG[name] === undefined ? await action(null, new FormData()) : await action(RAW_ARG[name]);
    return (state as { error?: string } | undefined)?.error === BLOCKED ? "blocked" : `unexpected ${JSON.stringify(state)}`;
  } catch (err) {
    if (err instanceof Reached) return "open";
    throw err;
  }
}

async function allActions(): Promise<[string, string, Action][]> {
  const out: [string, string, Action][] = [];
  for (const file of actionFiles) {
    const rel = path.relative(SRC, file).split(path.sep).join("/");
    const mod = (await import(/* @vite-ignore */ file)) as Record<string, unknown>;
    for (const [name, value] of Object.entries(mod)) if (typeof value === "function") out.push([rel, name, value as Action]);
  }
  return out;
}

beforeEach(() => {
  reached.fail = () => {
    throw new Reached();
  };
  vi.stubEnv("APP_DEMO_DEPLOYMENT", "1");
});
afterEach(() => vi.unstubAllEnvs());

describe("server actions on a demo deployment", () => {
  it("live in files of their own, so the walk below sees all of them", () => {
    // An inline "use server" inside a component would escape the file-level walk.
    for (const f of actionFiles) expect(readFileSync(f, "utf8").trimStart(), f).toMatch(/^["']use server["']/);
    expect(actionFiles.length).toBeGreaterThan(8);
  });

  it("exactly the listed ones get past the gate; every other export is refused before it touches anything", async () => {
    const actions = await allActions();
    expect(actions.length).toBeGreaterThan(OPEN.length + 10);
    const seen: Record<string, string> = {};
    for (const [rel, name, action] of actions) seen[`${rel} ${name}`] = await outcome(name, action);
    expect(Object.keys(seen).filter((k) => seen[k] === "open").sort()).toEqual(OPEN);
    expect(Object.entries(seen).filter(([, v]) => v !== "open" && v !== "blocked")).toEqual([]);
  }, 60_000);

  it("limits open actions per address by themselves: a page path ending in .png never meets the proxy", async () => {
    reached.ip = "2001:db8:9:9::1";
    const { runAction } = await import("./action");
    const { z } = await import("zod");
    const call = () => outcome("x", () => runAction(z.object({}), new FormData(), async () => undefined, { demo: "open" }));
    for (let i = 0; i < 60; i++) expect(await call()).toBe("open");
    reached.ip = "2001:db8:9:9::2";
    expect(await call()).toContain("quá nhiều thao tác");
    // The one open action that reaches the database without runAction shares the limit.
    const { switchTenantAction } = await import("../app/(app)/actions");
    await expect(switchTenantAction("x")).resolves.toBeUndefined();
    reached.ip = "192.0.2.200";
    await expect(switchTenantAction("x")).rejects.toBeInstanceOf(Reached);
  });
});

describe("server actions without the flag", () => {
  it("none is refused by the demo gate", async () => {
    vi.stubEnv("APP_DEMO_DEPLOYMENT", "0");
    for (const [rel, name, action] of await allActions()) {
      const result = await outcome(name, action).catch(() => "threw");
      expect(result, `${rel} ${name}`).not.toBe("blocked");
    }
  }, 60_000);
});
