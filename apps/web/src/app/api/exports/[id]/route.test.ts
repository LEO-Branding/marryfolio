import { UnauthorizedError } from "@app/auth";
import { CORE_XLSX_EXPORT, ForbiddenError } from "@app/core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  apiContext: vi.fn(),
  assertCan: vi.fn(),
  has: vi.fn(),
  rows: vi.fn(),
  localeFor: vi.fn(),
}));

vi.mock("@/lib/api-context", () => ({ apiContext: mocks.apiContext }));
vi.mock("@/lib/app-locale", () => ({ localeFor: mocks.localeFor }));
vi.mock("@app/app-config", () => ({
  exportById: (id: string) =>
    id === "test.people"
      ? {
          id,
          label: { vi: "Người", ja: "人" },
          action: "test.read",
          columns: [
            { key: "name", header: { vi: "Tên", ja: "名前" } },
            { key: "at", header: "Lúc", kind: "datetime" },
          ],
          rows: mocks.rows,
        }
      : id === "test.small"
        ? { id, label: "Nhỏ", action: "test.read", columns: [{ key: "name", header: "Tên" }], maxRows: 2, rows: mocks.rows }
        : undefined,
}));
vi.mock("@app/core", async (orig) => ({ ...(await orig<typeof import("@app/core")>()), assertCan: mocks.assertCan }));
vi.mock("@/lib/server", () => ({ logger: { error: vi.fn() } }));

import { GET } from "./route";

const call = (id: string, qs = "format=csv") =>
  GET(new Request(`http://localhost/api/exports/${id}?${qs}`), { params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.apiContext.mockResolvedValue({
    tenantId: "t",
    timezone: "Asia/Ho_Chi_Minh",
    entitlements: { has: mocks.has },
  });
  mocks.has.mockResolvedValue(true);
  mocks.rows.mockResolvedValue([{ name: "=cmd", at: new Date("2026-01-31T17:30:00Z") }]);
  mocks.localeFor.mockResolvedValue("vi");
});

describe("GET /api/exports/[id]", () => {
  it("writes the column headers in the requester's locale", async () => {
    // Response.text() drops the UTF-8 BOM, so the first line starts with the header itself.
    expect((await (await call("test.people")).text()).split("\r\n")[0]).toBe("Tên,Lúc");
    mocks.localeFor.mockResolvedValue("ja");
    expect((await (await call("test.people")).text()).split("\r\n")[0]).toBe("名前,Lúc");
  });

  it("unknown export is 404, unknown format is 400", async () => {
    expect((await call("nope.nope")).status).toBe(404);
    expect((await call("test.people", "format=pdf")).status).toBe(400);
    expect((await call("test.people", "")).status).toBe(400);
  });

  it("answers 401 without a session and 403 without the action", async () => {
    mocks.apiContext.mockRejectedValueOnce(new UnauthorizedError("no"));
    expect((await call("test.people")).status).toBe(401);
    mocks.assertCan.mockImplementationOnce(() => {
      throw new ForbiddenError("forbidden");
    });
    expect((await call("test.people")).status).toBe(403);
    expect(mocks.rows).not.toHaveBeenCalled();
  });

  it("csv: checks the action and sends a neutralized, tenant-dated attachment", async () => {
    const res = await call("test.people");
    expect(res.status).toBe(200);
    expect(mocks.assertCan).toHaveBeenCalledWith(expect.anything(), "test.read");
    expect(res.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(res.headers.get("Content-Disposition")).toMatch(/^attachment; filename="test\.people-\d{4}-\d{2}-\d{2}\.csv"$/);
    const text = await res.text();
    expect(text).toContain("'=cmd,01/02/2026 00:30");
  });

  it("asks for cap + 1 rows and answers 413 JSON when the cap is exceeded", async () => {
    mocks.rows.mockResolvedValueOnce([{ name: "a" }, { name: "b" }, { name: "c" }]);
    const res = await call("test.small");
    expect(mocks.rows).toHaveBeenCalledWith(expect.anything(), { limit: 3, locale: "vi" });
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: "too_many_rows" });
  });

  it("exactly at the cap still exports; the default cap is 50,000", async () => {
    mocks.rows.mockResolvedValueOnce([{ name: "a" }, { name: "b" }]);
    expect((await call("test.small")).status).toBe(200);
    await call("test.people");
    expect(mocks.rows).toHaveBeenLastCalledWith(expect.anything(), { limit: 50_001, locale: "vi" });
  });

  it("xlsx: returns a zip with the spreadsheet type", async () => {
    const res = await call("test.people", "format=xlsx");
    expect(res.headers.get("Content-Type")).toContain("spreadsheetml.sheet");
    expect(res.headers.get("Content-Disposition")).toMatch(/\.xlsx"$/);
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(String.fromCharCode(bytes[0]!, bytes[1]!)).toBe("PK");
  });

  it("without the feature: xlsx is refused before any row is read, csv still downloads", async () => {
    mocks.has.mockResolvedValue(false);
    const res = await call("test.people", "format=xlsx");
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "feature_not_in_plan" });
    expect(mocks.has).toHaveBeenCalledWith({ db: undefined, tenantId: "t" }, CORE_XLSX_EXPORT);
    expect(mocks.rows).not.toHaveBeenCalled();
    expect((await call("test.people")).status).toBe(200);
  });

  it.each(["csv", "xlsx"])("a role without the export's action is told forbidden for %s, not the plan", async (format) => {
    mocks.has.mockResolvedValue(false);
    mocks.assertCan.mockImplementationOnce(() => {
      throw new ForbiddenError("forbidden");
    });
    const res = await call("test.people", `format=${format}`);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "forbidden" });
    expect(mocks.rows).not.toHaveBeenCalled();
  });
});
