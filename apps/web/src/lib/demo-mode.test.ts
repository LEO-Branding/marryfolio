import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { config, proxy } from "../proxy";
import { clientKey, createDemoLimiter, demoMode, demoVerdict } from "./demo-mode";

const APP = path.resolve(__dirname, "../app");
const ID = "0198f0de-0000-7000-8000-000000000001";
const matched = new RegExp(`^${config.matcher[0]}$`);

function routeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? routeFiles(p) : /^route\.tsx?$/.test(e.name) ? [p] : [];
  });
}

/** Every route handler of the app as "METHOD /url", with real-looking parameters and without route groups. */
function handlers(): string[] {
  return routeFiles(APP).flatMap((f) => {
    const segments = path.relative(APP, path.dirname(f)).split(path.sep).filter((s) => !/^\(.*\)$/.test(s));
    const url = "/" + segments.join("/").replace("[...all]", "brand-new/endpoint").replace(/\[[^\]]+\]/g, ID);
    const src = readFileSync(f, "utf8");
    const names = [
      ...[...src.matchAll(/export (?:const|async function|function) (GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)\b/g)].map((m) => m[1]!),
      ...[...src.matchAll(/export (?:const )?\{([^}]*)\}/g)].flatMap((m) => m[1]!.match(/\b(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)\b/g) ?? []),
    ];
    expect(names.length, f).toBeGreaterThan(0);
    const urls = /\/[^/]*\.\w+$/.test(url) || !/\[[^\]]+\]$/.test(segments.at(-1) ?? "") ? [url] : [url, url.replace(/[^/]+$/, "x.png")];
    return names.flatMap((n) => urls.map((u) => `${n} ${u}`));
  });
}

let nextIp = 0;
const send = (method: string, p: string, headers: Record<string, string> = {}) =>
  proxy(
    new NextRequest("http://localhost" + p, {
      method,
      headers: { cookie: "better-auth.session_token=x", "cf-connecting-ip": `198.51.100.${nextIp++}`, ...headers },
    }),
  );
const demo = () => vi.stubEnv("APP_DEMO_DEPLOYMENT", "1");

afterEach(() => vi.unstubAllEnvs());

describe("the real route list", () => {
  const writes = handlers().filter((h) => !/^(GET|HEAD) /.test(h));

  it("lists every write the proxy never sees: the RSVP form, and paths that end like an image", () => {
    // Harmless today: the file route takes a UUID only, and better-auth's only such POST is /callback/:id, with no social provider set up.
    expect(writes.filter((w) => !matched.test(w.split(" ")[1]!)).sort()).toEqual([
      "DELETE /api/files/x.png",
      "POST /api/auth/brand-new/x.png",
      `POST /g/${ID}/rsvp`,
    ]);
  });

  it("the proxy opens exactly the sign-in and refuses every other write route", () => {
    demo();
    const seen = writes.filter((w) => matched.test(w.split(" ")[1]!));
    expect(seen).toContain("POST /api/files");
    expect(seen).toContain("POST /api/auth/brand-new/endpoint");
    const open = seen.filter((w) => {
      const [method, url] = w.split(" ") as [string, string];
      return send(method, url).status !== 403;
    });
    expect(open).toEqual(["POST /api/demo/session"]);
  });
});

describe("proxy on a demo deployment", () => {
  it("under /api/auth lets only get-session and sign-out through, reads included", () => {
    demo();
    expect(send("GET", "/api/auth/get-session").status).toBe(200);
    expect(send("POST", "/api/auth/sign-out").status).toBe(200);
    for (const [m, p] of [
      ["GET", "list-sessions"],
      ["GET", "reset-password/x"],
      ["GET", "verify-email"],
      ["POST", "get-session"],
      ["POST", "sign-in/email"],
      ["POST", "sign-up/email"],
      ["POST", "update-user"],
      ["POST", "change-password"],
      ["POST", "change-email"],
      ["POST", "request-password-reset"],
      ["POST", "revoke-sessions"],
      ["POST", "admin/create-user"],
    ] as const) {
      expect(send(m, "/api/auth/" + p).status, p).toBe(403);
    }
  });

  it("refuses an unknown API route, an odd verb and an encoded path", async () => {
    demo();
    const res = send("POST", "/api/brand-new");
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "demo_blocked" });
    for (const [m, p] of [
      ["DELETE", `/api/files/${ID}`],
      ["PUT", "/api/demo/session"],
      ["POST", "/api/demo/session/x"],
      ["POST", "/%61pi/files"],
      ["GET", "/api/%61uth/list-sessions"],
      ["GET", "/api/auth%2Flist-sessions"],
    ] as const) {
      expect(send(m, p).status, p).toBe(403);
    }
    expect(demoVerdict("GET", "/%zz")).toBe("blocked");
  });

  it("sends the sign-in pages and signed-out visitors to /demo and marks every answer noindex", () => {
    demo();
    for (const p of ["/login", "/forgot-password", "/reset-password?token=x"]) {
      expect(send("GET", p).headers.get("location"), p).toBe("http://localhost/demo");
    }
    for (const p of ["/", "/overview", "/guests"]) {
      const res = proxy(new NextRequest("http://localhost" + p));
      expect(res.headers.get("location"), p).toBe("http://localhost/demo");
      expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    }
    const anonymous = proxy(new NextRequest("http://localhost/demo"));
    expect(anonymous.status).toBe(200);
    expect(anonymous.headers.get("location")).toBeNull();
    for (const res of [send("GET", "/overview"), send("POST", "/api/files"), send("GET", "/login")]) {
      expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    }
  });

  it("leaves page posts to the action gate, whose refusal the page can show", () => {
    demo();
    for (let i = 0; i < 70; i++) expect(send("POST", "/guests", { "cf-connecting-ip": "203.0.113.60" }).status).toBe(200);
  });

  it("limits sign-ins, API writes and exports per address, an IPv6 /64 being one address", () => {
    demo();
    const statuses = (n: number, method: string, p: string, ip: (i: number) => string) =>
      Array.from({ length: n }, (_, i) => send(method, p, { "cf-connecting-ip": ip(i) }).status);
    // A form post cannot show JSON, so a throttled sign-in goes back to the page with a notice.
    const signIn = statuses(16, "POST", "/api/demo/session", (i) => `2001:db8:1:1::${i}`);
    expect(signIn.slice(0, 15).every((s) => s === 200)).toBe(true);
    expect(signIn[15]).toBe(303);
    expect(statuses(1, "POST", "/api/demo/session", () => "2001:db8:1:2::1")).toEqual([200]);
    expect(statuses(61, "POST", "/api/auth/sign-out", (i) => `2001:db8:2:1::${i}`).at(-1)).toBe(429);
    expect(statuses(11, "GET", "/api/exports/guests.list", (i) => `2001:db8:3:1::${i}`).at(-1)).toBe(429);
  });
});

describe("without the flag", () => {
  it("nothing changes", () => {
    for (const v of [undefined, "", "0", "true"]) {
      vi.stubEnv("APP_DEMO_DEPLOYMENT", v);
      expect(demoMode(), String(v)).toBe(false);
      for (const [m, p] of [["POST", "/api/files"], ["POST", "/api/auth/sign-in/email"], ["GET", "/login"], ["GET", "/overview"]] as const) {
        const res = send(m, p);
        expect(res.status, p).toBe(200);
        expect(res.headers.get("x-robots-tag")).toBeNull();
      }
      expect(proxy(new NextRequest("http://localhost/overview")).headers.get("location")).toBe("http://localhost/login");
    }
  });
});

describe("clientKey", () => {
  it("keeps IPv4 whole and groups IPv6 by /64, however it is written", () => {
    expect(clientKey("203.0.113.7")).toBe("203.0.113.7");
    expect(clientKey("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(clientKey("2001:db8:1:2::9")).toBe("2001:db8:1:2::/64");
    expect(clientKey("2001:0DB8:0001:0002:ffff:1:2:3")).toBe("2001:db8:1:2::/64");
    expect(clientKey("2001:db8::9")).toBe(clientKey("2001:db8:0:0:5:6:7:8"));
    expect(clientKey("2001:db8:1:3::9")).not.toBe(clientKey("2001:db8:1:2::9"));
    expect(clientKey("unknown")).toBe("unknown");
  });
});

describe("createDemoLimiter", () => {
  it("limits one address, then everybody", () => {
    const allow = createDemoLimiter({ perIp: 2, total: 3 });
    const from = (ip: string) => allow(new Headers({ "cf-connecting-ip": ip }));
    expect([from("192.0.2.1"), from("192.0.2.1"), from("192.0.2.1")]).toEqual([true, true, false]);
    expect(from("192.0.2.2")).toBe(true);
    expect(from("192.0.2.3")).toBe(false);
  });
});
