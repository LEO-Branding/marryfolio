import { afterEach, describe, expect, it, vi } from "vitest";
import { uploadFile } from "./upload-client";

const answer = (status: number, error: string) =>
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error }), { status }));
const upload = () => uploadFile("gifts.statement", new File(["x"], "a.csv", { type: "text/csv" }));

afterEach(() => vi.unstubAllGlobals());

describe("uploadFile", () => {
  it.each([
    ["feature_not_in_plan", "plan"],
    ["demo_blocked", "demo"],
    ["forbidden", "failed"],
  ])("maps a 403 %s to %s", async (error, code) => {
    answer(403, error);
    await expect(upload()).rejects.toMatchObject({ name: "UploadError", code });
  });
});
