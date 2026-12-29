import { describe, expect, it } from "vitest";
import { UnauthorizedError } from "@app/auth";
import { ForbiddenError, NotFoundError, ValidationError } from "@app/core";
import { apiErrorResponse, authErrorStatus } from "./api-auth";

describe("authErrorStatus", () => {
  it("401 without a session, 403 for a signed-in user with no membership (disabled member)", () => {
    expect(authErrorStatus(new UnauthorizedError())).toBe(401);
    expect(authErrorStatus(new ForbiddenError("no_membership"))).toBe(403);
    expect(authErrorStatus(new ForbiddenError("unknown_role"))).toBe(403);
    expect(authErrorStatus(new ForbiddenError("admin_required"))).toBe(403);
  });

  it("leaves every other error to the caller", () => {
    expect(authErrorStatus(new ForbiddenError())).toBeNull();
    expect(authErrorStatus(new Error("db down"))).toBeNull();
  });
});

describe("apiErrorResponse", () => {
  const body = async (r: Response | null) => ({ status: r?.status, json: await r?.json() });

  it("maps auth failures to JSON 401/403, never a redirect", async () => {
    expect(await body(apiErrorResponse(new UnauthorizedError()))).toEqual({
      status: 401,
      json: { error: "unauthenticated" },
    });
    expect(await body(apiErrorResponse(new ForbiddenError("no_membership")))).toEqual({
      status: 403,
      json: { error: "forbidden" },
    });
    expect(await body(apiErrorResponse(new ForbiddenError()))).toEqual({ status: 403, json: { error: "forbidden" } });
  });

  it("maps not found, too large, rejected type and other validation errors", async () => {
    expect((await body(apiErrorResponse(new NotFoundError("file")))).status).toBe(404);
    const v = (message: string) => new ValidationError([{ path: "file", message }]);
    expect((await body(apiErrorResponse(v("too_large")))).status).toBe(413);
    const quota = apiErrorResponse(v("quota_exceeded"))!;
    expect(quota.status).toBe(413);
    expect(await quota.json()).toEqual({ error: "quota_exceeded" });
    expect((await body(apiErrorResponse(v("type_rejected")))).status).toBe(415);
    expect((await body(apiErrorResponse(v("unknown_purpose")))).status).toBe(400);
  });

  it("names a refusal for lack of plan, and no other", async () => {
    const res = apiErrorResponse(new ForbiddenError("feature_not_in_plan"))!;
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "feature_not_in_plan" });
    expect(await apiErrorResponse(new ForbiddenError("forbidden"))!.json()).toEqual({ error: "forbidden" });
  });

  it("returns null for errors it does not own", () => {
    expect(apiErrorResponse(new Error("db down"))).toBeNull();
  });
});
