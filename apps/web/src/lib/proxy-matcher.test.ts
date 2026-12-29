import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { config, proxy } from "../proxy";
import { PUBLIC_PATHS, isPublicPath } from "./public-paths";

describe("isPublicPath", () => {
  it("lets auth, invite, health, no-access and the guest-facing invitation routes through", () => {
    for (const p of [
      "/i/minh-lan",
      "/g/abc",
      "/g/abc/rsvp",
      "/t/vn-lich-son/style.css",
      "/t/jp-yui/assets/fonts/a.woff2",
      "/api/public/files/6f1c2a3e-1b2c-4d5e-8f90-a1b2c3d4e5f6",
      "/login",
      "/forgot-password",
      "/reset-password",
      "/invite/abc",
      "/api/auth/sign-in/email",
      "/api/health",
      "/no-access",
      "/terms",
      "/privacy",
      "/legal",
      "/signup",
      "/signup/abc",
    ]) {
      expect(isPublicPath(p), p).toBe(true);
    }
  });

  it("guards everything else", () => {
    for (const p of [
      "/",
      "/guests",
      "/settings/staff",
      "/platform",
      "/overview",
      "/invite",
      "/loginx",
      "/i",
      "/g",
      "/t",
      "/api/public",
      "/api/publicx/files/1",
      "/api/files/abc",
      "/wedding/preview",
      "/legalx",
      "/signupx",
    ]) {
      expect(isPublicPath(p), p).toBe(false);
    }
  });

  it("lists exactly the documented public paths", () => {
    expect(PUBLIC_PATHS).toEqual([
      "/login",
      "/demo",
      "/forgot-password",
      "/reset-password",
      "/invite/",
      "/api/auth/",
      "/api/health",
      "/no-access",
      "/i/",
      "/g/",
      "/t/",
      "/api/public/",
      "/terms",
      "/privacy",
      "/legal",
      "/signup",
    ]);
  });
});

describe("proxy matcher", () => {
  it("is one exclusion pattern: everything except static assets and the guest-facing prefixes", () => {
    expect(config.matcher).toEqual([
      "/((?!_next/static|_next/image|favicon.ico|g/|i/|t/|api/public/|.*\\.(?:svg|png|jpg|ico|webp)$).*)",
    ]);
  });

  // A matched POST makes Next buffer the whole body before the route runs, so the RSVP route must not match.
  it("skips the guest-facing routes but still matches routes that merely start with the same letter", () => {
    const re = new RegExp(`^${config.matcher[0]}$`);
    for (const p of ["/g/abc/rsvp", "/g/abc", "/i/minh-lan", "/t/jp-yui/style.css", "/api/public/files/abc"]) {
      expect(re.test(p), p).toBe(false);
    }
    for (const p of ["/guests", "/import/guests.create", "/g", "/i", "/t", "/api/public", "/api/publicx/files/1"]) {
      expect(re.test(p), p).toBe(true);
    }
  });

  it("matches app routes and skips static assets", () => {
    const re = new RegExp(`^${config.matcher[0]}$`);
    for (const p of ["/guests", "/settings/staff", "/platform", "/login"]) expect(re.test(p), p).toBe(true);
    // The extension dot is literal: a path that merely ends in the letters must still be proxied.
    for (const p of ["/settings/mexico", "/guests/xpng", "/guests/screenpng"]) {
      expect(re.test(p), p).toBe(true);
    }
    for (const p of ["/_next/static/x.js", "/_next/image", "/favicon.ico", "/logo.svg", "/logo.png", "/a/b.png"]) {
      expect(re.test(p), p).toBe(false);
    }
  });
});

describe("proxy without a session cookie", () => {
  it("redirects pages to /login but answers API routes with JSON 401", async () => {
    const page = proxy(new NextRequest("http://localhost/guests"));
    expect(page.status).toBe(307);
    expect(page.headers.get("location")).toBe("http://localhost/login");
    const api = proxy(new NextRequest("http://localhost/api/files/abc"));
    expect(api.status).toBe(401);
    expect(await api.json()).toEqual({ error: "unauthenticated" });
  });

  it('lets "/" through to the page that picks where a visitor goes, and nothing below it', () => {
    expect(proxy(new NextRequest("http://localhost/")).headers.get("location")).toBeNull();
    expect(proxy(new NextRequest("http://localhost/overview")).headers.get("location")).toBe("http://localhost/login");
  });

  it("lets public API paths through", () => {
    expect(proxy(new NextRequest("http://localhost/api/health")).status).toBe(200);
    expect(proxy(new NextRequest("http://localhost/api/public/files/abc")).status).toBe(200);
    expect(proxy(new NextRequest("http://localhost/g/abc/rsvp", { method: "POST" })).status).toBe(200);
  });
});
