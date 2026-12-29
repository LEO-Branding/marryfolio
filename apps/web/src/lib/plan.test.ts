import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ locale: "vi" }));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: state.locale }) }) }));
vi.mock("@/lib/context", () => ({ getContext: vi.fn() }));
vi.mock("@/lib/server", () => ({ db: {}, env: {}, logger: { error: vi.fn() } }));

import { policy } from "@app/app-config";
import { PlanNotice } from "@/components/plan-notice";
import type { WebContext } from "@/lib/context";
import { planLink } from "./plan";

const ctxAs = (role: string) => ({ role, policy }) as unknown as WebContext;
const render = async (role: string) => renderToStaticMarkup(await PlanNotice({ ctx: ctxAs(role) }));

// No APP_EDITION: the community edition, which has nowhere to upgrade to.
beforeEach(() => {
  vi.stubEnv("APP_EDITION", "");
});

describe("the plan notice without an upgrade path", () => {
  it("has no link for anyone", () => {
    expect(planLink(ctxAs("admin"))).toBeNull();
  });

  it.each(["admin", "member"])("only states the plan to a %s", async (role) => {
    const html = await render(role);
    expect(html).toContain("Tính năng này thuộc gói Pro.");
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("Hãy nhờ quản trị viên nâng cấp.");
  });
});
