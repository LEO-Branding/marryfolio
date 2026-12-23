import { describe, expect, it } from "vitest";
import { createLogger } from "./logger.js";

describe("createLogger", () => {
  it("binds version and sha", () => {
    const logger = createLogger({ version: "1", sha: "a" });
    const bindings = logger.bindings();
    expect(bindings.version).toBe("1");
    expect(bindings.sha).toBe("a");
  });
});
