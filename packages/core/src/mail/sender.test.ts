import { describe, expect, it } from "vitest";
import { InvalidSettingsError } from "../errors.js";
import { buildSender, textToHtml } from "./sender.js";

describe("buildSender", () => {
  it("builds a no-reply from header on the mail domain", () => {
    expect(
      buildSender({ displayName: "Acme", replyTo: "hi@acme.vn", mailDomain: "mail.test" }),
    ).toEqual({ from: '"Acme" <no-reply@mail.test>', replyTo: "hi@acme.vn" });
  });

  it("escapes quotes and backslashes in the display name", () => {
    const { from } = buildSender({
      displayName: 'A "B" \\ C',
      replyTo: "",
      mailDomain: "mail.test",
    });
    expect(from).toBe('"A \\"B\\" \\\\ C" <no-reply@mail.test>');
  });

  it("falls back to the from address when replyTo is empty", () => {
    expect(buildSender({ displayName: "Acme", replyTo: "", mailDomain: "mail.test" }).replyTo).toBe(
      "no-reply@mail.test",
    );
  });

  it("rejects a line break in the display name", () => {
    expect(() =>
      buildSender({ displayName: "A\r\nBcc: x@y.z", replyTo: "", mailDomain: "mail.test" }),
    ).toThrow(InvalidSettingsError);
  });
});

describe("textToHtml", () => {
  it("escapes markup and splits paragraphs", () => {
    expect(textToHtml("a <b>\nc\n\nd")).toBe("<p>a &lt;b&gt;<br>c</p><p>d</p>");
  });
});
