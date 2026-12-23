import { describe, expect, it } from "vitest";
import { jobHealth } from "./job-health.js";

const NOW = new Date("2026-10-11T10:00:00Z");
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);

describe("jobHealth", () => {
  it("never when the job has no successful run", () => {
    expect(jobHealth(null, NOW, 1)).toBe("never");
  });
  it("ok within the max age, stale beyond it", () => {
    expect(jobHealth(minutesAgo(59), NOW, 1)).toBe("ok");
    expect(jobHealth(minutesAgo(60), NOW, 1)).toBe("ok");
    expect(jobHealth(minutesAgo(61), NOW, 1)).toBe("stale");
  });
});
