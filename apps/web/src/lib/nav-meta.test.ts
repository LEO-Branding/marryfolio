import { allNav, policy } from "@app/app-config";
import { Circle } from "lucide-react";
import { describe, expect, it } from "vitest";
import { navFor } from "./nav";
import { activeHref, bottomTabs, groupNav, navMeta } from "./nav-meta";

const link = (href: string) => ({ href, label: href });
const hrefs = (links: { href: string }[]) => links.map((l) => l.href);

describe("navMeta", () => {
  it("unknown href goes to other", () => {
    const meta = navMeta("/loyalty");
    expect(meta.group).toBe("other");
    expect(meta.icon).toBe(Circle);
  });

  it("every shipped nav href is mapped", () => {
    for (const item of allNav()) {
      expect(navMeta(item.href).group, item.href).not.toBe("other");
    }
  });
});

describe("groupNav", () => {
  it("keeps order and drops empty groups", () => {
    const groups = groupNav([link("/budget"), link("/overview"), link("/settings"), link("/guests"), link("/wedding")]);
    expect(groups.map((g) => g.group)).toEqual(["overview", "guestsParty", "preparation", "admin"]);
    expect(hrefs(groups[2]!.links)).toEqual(["/budget", "/wedding"]);
  });
});

describe("bottomTabs", () => {
  it("admin tabs", () => {
    const all = ["/overview", "/wedding", "/guests", "/rsvp", "/gifts", "/schedule", "/budget", "/settings"].map(link);
    const { tabs, more } = bottomTabs(all);
    expect(hrefs(tabs)).toEqual(["/overview", "/guests", "/gifts"]);
    expect(hrefs(more)).toEqual(["/wedding", "/rsvp", "/schedule", "/budget", "/settings"]);
  });

  it("viewer tabs", () => {
    // Same link list the app layout builds: the overview link plus the registry nav the real policy allows the role.
    const { tabs, more } = bottomTabs([link("/overview"), ...navFor({ role: "viewer", policy }, "vi")]);
    expect(hrefs(tabs)).toEqual(["/overview", "/guests", "/schedule"]);
    expect(hrefs(more)).toEqual(["/wedding", "/rsvp"]);
  });
});

describe("activeHref", () => {
  const all = ["/overview", "/guests", "/gifts", "/settings", "/settings/staff"];
  it("picks the longest segment prefix", () => {
    expect(activeHref("/settings/staff", all)).toBe("/settings/staff");
    expect(activeHref("/settings/staff/x", all)).toBe("/settings/staff");
    expect(activeHref("/settings", all)).toBe("/settings");
    expect(activeHref("/gifts/review", all)).toBe("/gifts");
  });
  it("does not match a partial segment", () => {
    expect(activeHref("/guestsx", all)).toBeNull();
  });
});
