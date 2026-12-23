import { describe, expect, it } from "vitest";
import { jobSummaryOf, withJobSummary } from "./job-error.js";

describe("job error summary", () => {
  it("round-trips a summary on the same error", () => {
    const err = new Error("boom");
    expect(withJobSummary(err, { ok: 1 })).toBe(err);
    expect(jobSummaryOf(err)).toEqual({ ok: 1 });
  });

  it("returns undefined for errors without a summary and for non-objects", () => {
    expect(jobSummaryOf(new Error("x"))).toBeUndefined();
    expect(jobSummaryOf("x")).toBeUndefined();
    expect(jobSummaryOf(null)).toBeUndefined();
  });

  it("leaves a non-object error untouched", () => {
    expect(withJobSummary("str", { a: 1 })).toBe("str");
  });
});
