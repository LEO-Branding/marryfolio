import { describe, expect, it, vi } from "vitest";

const notFound = vi.fn(() => {
  throw new Error("NEXT_NOT_FOUND");
});
vi.mock("next/navigation", () => ({ notFound: () => notFound() }));

import { ForbiddenError, NotFoundError } from "@app/core";
import { notFoundUnlessUuid, orNotFound } from "./not-found";

describe("orNotFound", () => {
  it("passes the value through", async () => {
    await expect(orNotFound(Promise.resolve(7))).resolves.toBe(7);
    expect(notFound).not.toHaveBeenCalled();
  });
  it("maps NotFoundError to notFound()", async () => {
    await expect(orNotFound(Promise.reject(new NotFoundError("client")))).rejects.toThrow(
      "NEXT_NOT_FOUND",
    );
    expect(notFound).toHaveBeenCalledTimes(1);
  });
  it("rethrows everything else untouched", async () => {
    const e = new ForbiddenError();
    await expect(orNotFound(Promise.reject(e))).rejects.toBe(e);
    const plain = new Error("boom");
    await expect(orNotFound(Promise.reject(plain))).rejects.toBe(plain);
  });
});

describe("notFoundUnlessUuid", () => {
  it("accepts a uuid", () => {
    notFound.mockClear();
    notFoundUnlessUuid("0b9f6c52-3a6e-4d7c-9c1e-5f2f7a8e1d34");
    expect(notFound).not.toHaveBeenCalled();
  });
  it("calls notFound() for a malformed id", () => {
    notFound.mockClear();
    expect(() => notFoundUnlessUuid("not-a-uuid")).toThrow("NEXT_NOT_FOUND");
    expect(notFound).toHaveBeenCalledTimes(1);
  });
});
