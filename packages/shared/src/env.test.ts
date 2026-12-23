import { describe, expect, it } from "vitest";
import { loadEnv } from "./env.js";

const valid = {
  DATABASE_URL: "postgresql://app:pw@localhost:5432/saas_local",
  BETTER_AUTH_SECRET: "x".repeat(32),
  BETTER_AUTH_URL: "http://localhost:3000",
};

describe("loadEnv", () => {
  it("parses a valid environment with defaults", () => {
    const env = loadEnv(valid);
    expect(env.NODE_ENV).toBe("development");
    expect(env.DATA_DIR).toBe("./data");
  });

  it("throws with a readable message when DATABASE_URL missing", () => {
    const { DATABASE_URL: _drop, ...rest } = valid;
    expect(() => loadEnv(rest)).toThrowError(/DATABASE_URL/);
  });

  it("aggregates multiple invalid vars into a single error", () => {
    const { DATABASE_URL: _drop, ...rest } = valid;
    const attempt = () => loadEnv({ ...rest, LOG_LEVEL: "loud" });
    expect(attempt).toThrowError(/DATABASE_URL/);
    expect(attempt).toThrowError(/LOG_LEVEL/);
  });

  it("needs a demo password of 8 characters on a demo deployment only, and never prints it", () => {
    const short = "s3cret" + "x";
    for (const APP_DEMO_PASSWORD of [undefined, "", short]) {
      const attempt = () => loadEnv({ ...valid, APP_DEMO_DEPLOYMENT: "1", APP_DEMO_PASSWORD });
      expect(attempt).toThrowError(/APP_DEMO_PASSWORD/);
      expect(attempt).not.toThrowError(new RegExp(short));
      expect(() => loadEnv({ ...valid, APP_DEMO_DEPLOYMENT: "0", APP_DEMO_PASSWORD })).not.toThrow();
    }
    expect(loadEnv({ ...valid, APP_DEMO_DEPLOYMENT: "1", APP_DEMO_PASSWORD: "x".repeat(8) }).APP_DEMO_DEPLOYMENT).toBe("1");
  });

  it("validates LOG_LEVEL and defaults to info", () => {
    expect(loadEnv(valid).LOG_LEVEL).toBe("info");
    expect(() => loadEnv({ ...valid, LOG_LEVEL: "loud" })).toThrowError(/LOG_LEVEL/);
  });
});
