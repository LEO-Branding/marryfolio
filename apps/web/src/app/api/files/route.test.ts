import { UnauthorizedError } from "@app/auth";
import { NotFoundError, ValidationError } from "@app/core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  apiContext: vi.fn(),
  storeUpload: vi.fn(),
  getFileForDownload: vi.fn(),
  softDeleteFile: vi.fn(),
}));

vi.mock("@/lib/api-context", () => ({ apiContext: mocks.apiContext, fileDeps: {} }));
vi.mock("@app/app-config", () => ({
  filePurposeById: (id: string) => (id === "core.import" || id === "test.audio" ? { id } : undefined),
  importById: (id: string) => (id === "imp1" ? { id, action: "guests.write" } : undefined),
}));
vi.mock("@/lib/server", () => ({ logger: { error: vi.fn() } }));
vi.mock("@app/core/files", async (orig) => ({
  ...(await orig<typeof import("@app/core/files")>()),
  storeUpload: mocks.storeUpload,
  getFileForDownload: mocks.getFileForDownload,
  softDeleteFile: mocks.softDeleteFile,
}));

import { DELETE, GET } from "./[id]/route";
import { POST } from "./route";

const ID = "6f1c2a3e-1b2c-4d5e-8f90-a1b2c3d4e5f6";
const idParams = (id = ID) => ({ params: Promise.resolve({ id }) });
const upload = (qs: string) =>
  new Request(`http://localhost/api/files?${qs}`, {
    method: "POST",
    body: "x",
    headers: { "Content-Type": "application/pdf", "X-File-Name": encodeURIComponent("Bài tập.pdf") },
  });

function file(mime: string, size = 100) {
  return {
    meta: { id: ID, mime, sizeBytes: size, originalName: "Bài tập.mp3" },
    open: vi.fn(async () => new ReadableStream<Uint8Array>({ start: (c) => c.close() })),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.apiContext.mockResolvedValue({ tenantId: "t" });
});

describe("POST /api/files", () => {
  it("passes the decoded name, declared type and body to storeUpload", async () => {
    mocks.storeUpload.mockResolvedValue({ fileId: ID });
    const res = await POST(upload("purpose=test.audio"));
    expect(await res.json()).toEqual({ fileId: ID });
    const [, , purpose, input, opts] = mocks.storeUpload.mock.calls[0]!;
    expect(purpose).toBe("test.audio");
    expect(input).toMatchObject({ originalName: "Bài tập.pdf", declaredMime: "application/pdf" });
    expect(opts).toBeUndefined();
  });

  it("core.import authorises the upload with the chosen import's own action", async () => {
    mocks.storeUpload.mockResolvedValue({ fileId: ID });
    expect((await POST(upload("purpose=core.import&import=imp1"))).status).toBe(200);
    expect(mocks.storeUpload.mock.calls[0]![4]).toEqual({ writeActionOverride: "guests.write" });
  });

  it("core.import needs a known import: missing or unknown is 400", async () => {
    expect((await POST(upload("purpose=core.import"))).status).toBe(400);
    expect((await POST(upload("purpose=core.import&import=x"))).status).toBe(400);
    expect(mocks.storeUpload).not.toHaveBeenCalled();
  });

  it("an import param on any other purpose is 400", async () => {
    expect((await POST(upload("purpose=test.audio&import=imp1"))).status).toBe(400);
    expect(mocks.storeUpload).not.toHaveBeenCalled();
  });

  it("unknown purpose or a malformed X-File-Name is 400", async () => {
    expect((await POST(upload("purpose=nope.nope"))).status).toBe(400);
    const req = new Request("http://localhost/api/files?purpose=test.audio", {
      method: "POST",
      body: "x",
      headers: { "X-File-Name": "%E0%A4%A" },
    });
    expect((await POST(req)).status).toBe(400);
  });

  it("no session is JSON 401, not a redirect", async () => {
    mocks.apiContext.mockRejectedValueOnce(new UnauthorizedError("x"));
    const res = await POST(upload("purpose=test.audio"));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthenticated" });
    expect(res.redirected).toBe(false);
  });

  it("maps storage rejections to 413 and 415", async () => {
    mocks.storeUpload.mockRejectedValueOnce(new ValidationError([{ path: "file", message: "too_large" }]));
    expect((await POST(upload("purpose=test.audio"))).status).toBe(413);
    mocks.storeUpload.mockRejectedValueOnce(new ValidationError([{ path: "file", message: "type_rejected" }]));
    expect((await POST(upload("purpose=test.audio"))).status).toBe(415);
  });
});

describe("GET /api/files/[id]", () => {
  it("a malformed id is 404 before any lookup", async () => {
    const res = await GET(new Request("http://localhost/api/files/nope"), idParams("nope"));
    expect(res.status).toBe(404);
    expect(mocks.getFileForDownload).not.toHaveBeenCalled();
  });

  it("another tenant's or hidden file is the same 404", async () => {
    mocks.getFileForDownload.mockRejectedValue(new NotFoundError("file"));
    const res = await GET(new Request(`http://localhost/api/files/${ID}`), idParams());
    expect(res.status).toBe(404);
  });

  it("default is an attachment with the stored type, nosniff and no-store", async () => {
    mocks.getFileForDownload.mockResolvedValue(file("audio/mpeg"));
    const res = await GET(new Request(`http://localhost/api/files/${ID}`), idParams());
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("audio/mpeg");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(res.headers.get("Content-Disposition")).toMatch(/^attachment; filename\*=UTF-8''/);
    expect(res.headers.get("Content-Security-Policy")).toBeNull();
    expect(res.headers.get("Content-Length")).toBe("100");
  });

  it("?inline=1 is inline with CSP sandbox for audio, but never for a document", async () => {
    mocks.getFileForDownload.mockResolvedValue(file("audio/mp4"));
    const audio = await GET(new Request(`http://localhost/api/files/${ID}?inline=1`), idParams());
    expect(audio.headers.get("Content-Disposition")).toMatch(/^inline;/);
    expect(audio.headers.get("Content-Security-Policy")).toBe("sandbox");

    mocks.getFileForDownload.mockResolvedValue(file("application/pdf"));
    const pdf = await GET(new Request(`http://localhost/api/files/${ID}?inline=1`), idParams());
    expect(pdf.headers.get("Content-Disposition")).toMatch(/^attachment;/);
  });

  it("serves a byte range as 206 and an invalid one as 416", async () => {
    const f = file("audio/mpeg", 1000);
    mocks.getFileForDownload.mockResolvedValue(f);
    const partial = await GET(
      new Request(`http://localhost/api/files/${ID}`, { headers: { Range: "bytes=0-99" } }),
      idParams(),
    );
    expect(partial.status).toBe(206);
    expect(partial.headers.get("Content-Range")).toBe("bytes 0-99/1000");
    expect(partial.headers.get("Content-Length")).toBe("100");
    expect(partial.headers.get("Accept-Ranges")).toBe("bytes");
    expect(f.open).toHaveBeenCalledWith({ start: 0, end: 99 });

    const bad = await GET(
      new Request(`http://localhost/api/files/${ID}`, { headers: { Range: "bytes=5000-" } }),
      idParams(),
    );
    expect(bad.status).toBe(416);
    expect(bad.headers.get("Content-Range")).toBe("bytes */1000");
  });
});

describe("DELETE /api/files/[id]", () => {
  it("soft-deletes and answers ok; a missing file is 404", async () => {
    mocks.softDeleteFile.mockResolvedValueOnce(undefined);
    expect((await DELETE(new Request(`http://localhost/api/files/${ID}`, { method: "DELETE" }), idParams())).status).toBe(200);
    mocks.softDeleteFile.mockRejectedValueOnce(new NotFoundError("file"));
    expect((await DELETE(new Request(`http://localhost/api/files/${ID}`, { method: "DELETE" }), idParams())).status).toBe(404);
  });
});
