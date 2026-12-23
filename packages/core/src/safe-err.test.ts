import { describe, expect, it } from "vitest";
import { MailError } from "@app/mail";
import { errorText, safeErr } from "./safe-err.js";

describe("safeErr", () => {
  it("keeps a failed rollback attached as cleanupError, with its params cut too", () => {
    const err = Object.assign(new Error("insert failed"), {
      cleanupError: new Error("delete failed\nparams: secret-blob"),
    });
    const out = safeErr(err);
    expect(out).toMatchObject({
      message: "insert failed",
      cleanupError: { name: "Error", message: "delete failed" },
    });
    expect(JSON.stringify(out)).not.toContain("secret-blob");
  });

  it("drops a non-Error cleanupError down to its type", () => {
    const err = Object.assign(new Error("x"), { cleanupError: "raw text" });
    expect(safeErr(err)).toMatchObject({ cleanupError: { value: "string" } });
  });
});

describe("errorText for MailError", () => {
  it("names kind and status, never the message", () => {
    // Built by concatenation so the secret scanner does not flag a fixture.
    const key = "re_" + "dummy";
    expect(errorText(new MailError("auth", `Bearer ${key}`, 401))).toBe("mail auth:401");
    expect(errorText(new MailError("transient", "x", 429), "")).toBe("mail transient:429");
    expect(errorText(new MailError("transient", `boom ${key}`))).toBe("mail transient:network");
    expect(errorText(new MailError("permanent", key, 422))).not.toContain(key);
  });

  it("uses the detail when there is no status", () => {
    expect(errorText(new MailError("auth", "bad key", null, "invalid-key"))).toBe(
      "mail auth:invalid-key",
    );
    expect(errorText(new MailError("transient", "x", null, "TypeError/ECONNREFUSED"))).toBe(
      "mail transient:TypeError/ECONNREFUSED",
    );
    expect(errorText(new MailError("transient", "x", 503, "ignored"))).toBe("mail transient:503");
  });
});

describe("errorText fallbacks", () => {
  it("uses the job prefix by default and never the message", () => {
    expect(errorText(new TypeError("select * from secrets"))).toBe("job failed: TypeError");
  });
});
