import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clientIp, createRateLimiter } from "./rate-limit";

describe("createRateLimiter", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-01-01T00:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("allows max hits per key in the window, refuses the next, allows again after the window", () => {
    const limiter = createRateLimiter({ windowMs: 10 * 60_000, max: 10 });
    for (let i = 0; i < 10; i++) expect(limiter.hit("a"), `hit ${i + 1}`).toBe(true);
    expect(limiter.hit("a")).toBe(false);
    // Another key has its own bucket.
    expect(limiter.hit("b")).toBe(true);
    vi.advanceTimersByTime(10 * 60_000 - 1);
    expect(limiter.hit("a")).toBe(false);
    vi.advanceTimersByTime(1);
    expect(limiter.hit("a")).toBe(true);
  });

  it("forgets expired keys so the map does not grow without bound", () => {
    const limiter = createRateLimiter({ windowMs: 1000, max: 1 });
    for (let i = 0; i < 100; i++) limiter.hit(`k${i}`);
    expect(limiter.size()).toBe(100);
    vi.advanceTimersByTime(1000);
    limiter.hit("fresh");
    expect(limiter.size()).toBe(1);
  });
});

describe("clientIp", () => {
  it("prefers cf-connecting-ip, then the first x-forwarded-for hop, else 'unknown'", () => {
    expect(clientIp(new Headers({ "cf-connecting-ip": "1.1.1.1", "x-forwarded-for": "2.2.2.2" }))).toBe("1.1.1.1");
    expect(clientIp(new Headers({ "x-forwarded-for": " 2.2.2.2 , 10.0.0.1" }))).toBe("2.2.2.2");
    expect(clientIp(new Headers({ "cf-connecting-ip": " ", "x-forwarded-for": "3.3.3.3" }))).toBe("3.3.3.3");
    expect(clientIp(new Headers())).toBe("unknown");
  });
});
