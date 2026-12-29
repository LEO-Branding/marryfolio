import { describe, expect, it } from "vitest";
import { signupCompleteSchema, signupRequestSchema } from "./signup";

const complete = {
  token: "t",
  name: "Nguyen Van A",
  password: "x".repeat(10),
  workspaceName: "Nha A",
  country: "vn",
};

const keys = (r: { error?: { issues: { path: PropertyKey[]; message: string }[] } }) =>
  (r.error?.issues ?? []).map((i) => `${String(i.path[0])}:${i.message}`);

describe("signupRequestSchema", () => {
  it("accepts an address with spaces and capitals, with the terms accepted", () => {
    const r = signupRequestSchema.safeParse({ email: "  A@Example.TEST ", terms: "on" });
    expect(r.data?.email).toBe("A@Example.TEST");
  });

  it("requires the terms checkbox and an address of at most 254 characters", () => {
    expect(keys(signupRequestSchema.safeParse({ email: "a@example.test" }))).toEqual(["terms:termsRequired"]);
    expect(keys(signupRequestSchema.safeParse({ email: "no", terms: "on" }))).toEqual(["email:emailInvalid"]);
    const long = `${"a".repeat(64)}@${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(63)}.test`;
    expect(keys(signupRequestSchema.safeParse({ email: long, terms: "on" }))).toEqual(["email:emailInvalid"]);
  });
});

describe("signupCompleteSchema", () => {
  it("takes the boundary lengths", () => {
    expect(signupCompleteSchema.safeParse(complete).success).toBe(true);
    expect(
      signupCompleteSchema.safeParse({ ...complete, password: "x".repeat(128), workspaceName: "w".repeat(80) }).success,
    ).toBe(true);
  });

  it.each([
    [{ password: "x".repeat(9) }, "password:passwordTooShort"],
    [{ password: "x".repeat(129) }, "password:passwordTooLong"],
    [{ name: "  " }, "name:personNameRequired"],
    [{ name: "n".repeat(201) }, "name:nameTooLong"],
    [{ workspaceName: " " }, "workspaceName:tenantNameRequired"],
    [{ workspaceName: "w".repeat(81) }, "workspaceName:workspaceNameTooLong"],
    [{ country: "us" }, "country:countryInvalid"],
  ])("refuses %o", (patch, key) => {
    expect(keys(signupCompleteSchema.safeParse({ ...complete, ...patch }))).toEqual([key]);
  });
});
