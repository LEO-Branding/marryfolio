import { beforeEach, describe, expect, it, vi } from "vitest";

const logError = vi.fn();
const logWarn = vi.fn();
vi.mock("@/lib/server", () => ({
  logger: { error: (...a: unknown[]) => logError(...a), warn: (...a: unknown[]) => logWarn(...a) },
}));

import {
  ForbiddenError,
  INVALID_STATE_REASONS,
  InvalidSettingsError,
  InvalidStateError,
  NotFoundError,
  ValidationError,
} from "@app/core";
import { MailError } from "@app/mail";
import { ConfigError } from "./config-error";
import { errorMessage } from "./errors";
import { messagesFor } from "./i18n";

const msg = (err: unknown) => errorMessage(err, "vi");
const GENERIC_ERROR = messagesFor("vi").errors.generic;

beforeEach(() => {
  logError.mockClear();
  logWarn.mockClear();
});

describe("errorMessage", () => {
  it.each(INVALID_STATE_REASONS)("maps InvalidStateError(%s) to Vietnamese", (reason) => {
    const m = msg(new InvalidStateError(reason));
    expect(m.length).toBeGreaterThan(0);
    expect(m).not.toBe(GENERIC_ERROR);
    expect(m).not.toContain(reason);
    expect(logError).not.toHaveBeenCalled();
  });

  it("maps InvalidSettingsError by key, with a generic fallback", () => {
    expect(msg(new InvalidSettingsError("mailFromName"))).toBe(
      "Tên người gửi không hợp lệ.",
    );
    expect(msg(new InvalidSettingsError("someFutureKey"))).toBe("Cài đặt không hợp lệ.");
    expect(logError).not.toHaveBeenCalled();
  });

  it("an InvalidSettingsError key never resolves through the prototype", () => {
    for (const key of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
      expect(msg(new InvalidSettingsError(key))).toBe("Cài đặt không hợp lệ.");
    }
  });

  it("a feature the plan lacks gets its own message in both locales, not the role message", () => {
    const err = new ForbiddenError("feature_not_in_plan");
    expect(msg(err)).toBe("Tính năng này thuộc gói Pro.");
    expect(errorMessage(err, "ja")).toBe("この機能はProプランでご利用いただけます。");
    expect(logError).not.toHaveBeenCalled();
  });

  it("maps Forbidden, NotFound and Validation", () => {
    expect(msg(new ForbiddenError())).toBe("Bạn không có quyền thực hiện thao tác này.");
    expect(msg(new ForbiddenError("unknown_role"))).toBe(
      "Bạn không có quyền thực hiện thao tác này.",
    );
    expect(msg(new NotFoundError("note"))).toBe("Không tìm thấy dữ liệu.");
    expect(msg(new ValidationError([{ path: "x", message: "bad" }]))).toBe(
      "Vui lòng kiểm tra lại các trường.",
    );
  });

  it("hides unknown errors and logs a safe projection without params", () => {
    const err = new Error("db exploded\nparams: secret-ciphertext,42");
    (err as Error & { code?: string }).code = "23505";
    expect(msg(err)).toBe(GENERIC_ERROR);
    expect(logError).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(logError.mock.calls[0]);
    expect(logged).toContain("db exploded");
    expect(logged).toContain("23505");
    expect(logged).not.toContain("secret-ciphertext");
  });

  it("falls back to the generic text for a reason the map does not know", () => {
    expect(msg(new InvalidStateError("not_a_reason"))).toBe(GENERIC_ERROR);
  });

  it("names the missing variable but logs only its name, never the problem text", () => {
    const err = new ConfigError("BETTER_AUTH_SECRET", "value-that-must-not-leak");
    expect(msg(err)).toContain("BETTER_AUTH_SECRET");
    expect(logWarn).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(logWarn.mock.calls[0]);
    expect(logged).toContain("BETTER_AUTH_SECRET");
    expect(logged).not.toContain("value-that-must-not-leak");
    expect(logError).not.toHaveBeenCalled();
  });

  it("handles non-Error throwables", () => {
    expect(msg("boom")).toBe(GENERIC_ERROR);
    expect(msg(undefined)).toBe(GENERIC_ERROR);
  });

  it("maps MailError to fixed Vietnamese text per kind, never the message", () => {
    // Built by concatenation so the secret scanner does not flag a fixture.
    const key = "re_" + "dummy";
    const secret = `Authorization: Bearer ${key} to=a@b.test`;
    const auth = msg(new MailError("auth", secret, 401));
    const permanent = msg(new MailError("permanent", secret, 422));
    const transient = msg(new MailError("transient", secret, 503));
    expect(auth).toBe(
      "Resend từ chối: khoá API sai hoặc thiếu quyền, hoặc tên miền gửi chưa được xác minh.",
    );
    expect(permanent).toBe("Resend từ chối thư này.");
    expect(transient).toBe("Resend tạm thời không gửi được, thử lại sau.");
    for (const m of [auth, permanent, transient]) expect(m).not.toContain(key);
  });

  it("answers in Japanese for ja, with the same coverage", () => {
    const ja = (err: unknown) => errorMessage(err, "ja");
    for (const reason of INVALID_STATE_REASONS) {
      expect(ja(new InvalidStateError(reason))).not.toBe(msg(new InvalidStateError(reason)));
      expect(ja(new InvalidStateError(reason))).not.toBe(messagesFor("ja").errors.generic);
    }
    expect(ja(new ForbiddenError())).toBe("この操作を行う権限がありません。");
    expect(ja(new InvalidSettingsError("mailReplyTo"))).toBe("返信先アドレスが正しくありません。");
    expect(ja(new ConfigError("RESEND_API_KEY", "x"))).toBe("サーバーの設定に不備があります（RESEND_API_KEY）。");
    expect(ja(new MailError("transient", "x", 503))).not.toBe(msg(new MailError("transient", "x", 503)));
    expect(ja("boom")).toBe(messagesFor("ja").errors.generic);
  });
});
