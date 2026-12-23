import { describe, expect, it } from "vitest";
import { parseRsvpForm } from "./parse-rsvp";

const E1 = "6f1c2a3e-1b2c-4d5e-8f90-a1b2c3d4e5f1";
const E2 = "6f1c2a3e-1b2c-4d5e-8f90-a1b2c3d4e5f2";
const OTHER = "6f1c2a3e-1b2c-4d5e-8f90-a1b2c3d4e5f9";

function form(fields: [string, string][]): FormData {
  const f = new FormData();
  for (const [k, v] of fields) f.append(k, v);
  return f;
}

describe("parseRsvpForm", () => {
  it("attending=no declines every invited event, ignoring the counts", () => {
    const out = parseRsvpForm(form([["attending", "no"], ["adults", "abc"], ["message", " Chúc mừng "]]), [E1, E2]);
    expect(out).toEqual({
      ok: true,
      input: {
        answers: [
          { eventId: E1, attending: false, adults: 0, children: 0 },
          { eventId: E2, attending: false, adults: 0, children: 0 },
        ],
        message: "Chúc mừng",
      },
    });
  });

  it("yes with one of two events checked: one attending with the counts, the other declined", () => {
    const out = parseRsvpForm(
      form([
        ["attending", "yes"],
        ["events", E2],
        ["adults", "2"],
        ["children", "1"],
        ["dietary", "chay"],
        ["contact", "0900"],
      ]),
      [E1, E2],
    );
    expect(out).toEqual({
      ok: true,
      input: {
        answers: [
          { eventId: E1, attending: false, adults: 0, children: 0 },
          { eventId: E2, attending: true, adults: 2, children: 1, dietary: "chay" },
        ],
        contact: "0900",
      },
    });
  });

  it("a blank children count is 0; a repeated checkbox counts once", () => {
    const out = parseRsvpForm(
      form([["attending", "yes"], ["events", E1], ["events", E1], ["adults", "1"], ["children", ""]]),
      [E1],
    );
    expect(out).toEqual({ ok: true, input: { answers: [{ eventId: E1, attending: true, adults: 1, children: 0 }] } });
  });

  it("furigana, postalCode and address round-trip (trimmed); blanks are left out", () => {
    const out = parseRsvpForm(
      form([
        ["attending", "no"],
        ["furigana", " やまだ はなこ "],
        ["postalCode", "100-0001"],
        ["address", "東京都千代田区1-1"],
        ["contact", "  "],
      ]),
      [E1],
    );
    expect(out).toEqual({
      ok: true,
      input: {
        answers: [{ eventId: E1, attending: false, adults: 0, children: 0 }],
        furigana: "やまだ はなこ",
        postalCode: "100-0001",
        address: "東京都千代田区1-1",
      },
    });
  });

  it("rejects a non-invited event id", () => {
    expect(parseRsvpForm(form([["attending", "yes"], ["events", OTHER], ["adults", "1"]]), [E1])).toEqual({ ok: false });
  });

  it("rejects negative, fractional or non-numeric counts", () => {
    for (const [adults, children] of [["-1", "0"], ["1.5", "0"], ["1", "-2"], ["x", "0"], ["1e1", "0"]]) {
      const f = form([["attending", "yes"], ["events", E1], ["adults", adults!], ["children", children!]]);
      expect(parseRsvpForm(f, [E1]), `${adults}/${children}`).toEqual({ ok: false });
    }
  });

  it("rejects a missing or unknown attending value, and yes with no event checked", () => {
    expect(parseRsvpForm(form([["events", E1]]), [E1])).toEqual({ ok: false });
    expect(parseRsvpForm(form([["attending", "maybe"]]), [E1])).toEqual({ ok: false });
    expect(parseRsvpForm(form([["attending", "yes"], ["adults", "1"]]), [E1])).toEqual({ ok: false });
  });

  it("rejects over-long furigana, postalCode or address", () => {
    expect(parseRsvpForm(form([["attending", "no"], ["furigana", "あ".repeat(101)]]), [E1])).toEqual({ ok: false });
    expect(parseRsvpForm(form([["attending", "no"], ["postalCode", "1".repeat(17)]]), [E1])).toEqual({ ok: false });
    expect(parseRsvpForm(form([["attending", "no"], ["address", "a".repeat(301)]]), [E1])).toEqual({ ok: false });
    expect(parseRsvpForm(form([["attending", "no"], ["address", "a".repeat(300)]]), [E1]).ok).toBe(true);
  });

  it("rejects a file where text is expected", () => {
    const f = form([["attending", "no"]]);
    f.append("message", new Blob(["x"]), "x.txt");
    expect(parseRsvpForm(f, [E1])).toEqual({ ok: false });
  });
});
