import { NotFoundError } from "@app/core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getPublicFile: vi.fn(),
  isPublishedWeddingImage: vi.fn(),
  logError: vi.fn(),
}));

vi.mock("@/lib/server", () => ({ db: { tag: "db" }, logger: { error: mocks.logError } }));
vi.mock("@/lib/api-context", () => ({ fileDeps: { tag: "deps" } }));
vi.mock("@app/core/files", () => ({ getPublicFile: mocks.getPublicFile }));
vi.mock("@app/module-wedding", () => ({ isPublishedWeddingImage: mocks.isPublishedWeddingImage }));

import { GET } from "./[id]/route";

const ID = "6f1c2a3e-1b2c-4d5e-8f90-a1b2c3d4e5f6";
const params = (id = ID) => ({ params: Promise.resolve({ id }) });
const req = () => new Request(`http://localhost/api/public/files/${ID}`);

beforeEach(() => vi.clearAllMocks());

describe("GET /api/public/files/[id]", () => {
  it("streams an allowed image with public cache, nosniff and a sandbox CSP", async () => {
    const meta = { id: ID, tenantId: "t", purpose: "wedding.image", mime: "image/png", sizeBytes: 3, originalName: "ảnh.png" };
    mocks.getPublicFile.mockResolvedValue({
      meta,
      open: async () => new Response(new Uint8Array([1, 2, 3])).body!,
    });
    const res = await GET(req(), params());
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/png");
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=86400");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Content-Security-Policy")).toBe("sandbox");
    expect(res.headers.get("Content-Length")).toBe("3");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));

    // The gate is the published-wedding check, run against the same db with the file's meta.
    const [db, deps, id, isAllowed] = mocks.getPublicFile.mock.calls[0]!;
    expect([db, deps, id]).toEqual([{ tag: "db" }, { tag: "deps" }, ID]);
    mocks.isPublishedWeddingImage.mockResolvedValue(true);
    expect(await isAllowed(meta)).toBe(true);
    expect(mocks.isPublishedWeddingImage).toHaveBeenCalledWith({ tag: "db" }, meta);
  });

  it("not allowed or unknown → 404; a malformed id never reaches the lookup", async () => {
    mocks.getPublicFile.mockRejectedValue(new NotFoundError("file"));
    const res = await GET(req(), params());
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
    const bad = await GET(req(), params("../x"));
    expect(bad.status).toBe(404);
    expect(mocks.getPublicFile).toHaveBeenCalledTimes(1);
  });

  it("an unexpected error is a logged 500", async () => {
    mocks.getPublicFile.mockRejectedValue(new Error("disk"));
    const res = await GET(req(), params());
    expect(res.status).toBe(500);
    expect(mocks.logError).toHaveBeenCalled();
  });
});
