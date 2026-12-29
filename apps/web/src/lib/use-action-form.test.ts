import { describe, expect, it, vi } from "vitest";
import { mayProceed } from "./use-action-form";

const data = new FormData();

describe("mayProceed", () => {
  it("submits without asking when there is no question", () => {
    const ask = vi.fn(() => false);
    expect(mayProceed(undefined, data, ask)).toBe(true);
    expect(mayProceed(() => null, data, ask)).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });

  it("asks a fixed question, or one built from what is being sent", () => {
    const ask = vi.fn(() => false);
    expect(mayProceed("sure?", data, ask)).toBe(false);
    const sent = new FormData();
    sent.append("decision", "paid");
    expect(mayProceed((d) => `${d.get("decision")}?`, sent, ask)).toBe(false);
    expect(ask.mock.calls).toEqual([["sure?"], ["paid?"]]);
  });
});
