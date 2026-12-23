import { describe, expect, it } from "vitest";
import { finalFailedOf, runMail, withFinalFailed, type MailDeps } from "./outbox.js";

const deps = {} as MailDeps;
const ok = { sent: 2, failed: 3, retried: 1, failedIds: ["a", "b", "c"] };

describe("runMail", () => {
  it("returns the combined summary", async () => {
    const res = await runMail(deps, { deliver: async () => ok, poll: async () => ({ checked: 4 }) });
    expect(res).toEqual({ ...ok, checked: 4 });
  });

  it("deliver throws and poll succeeds: the deliver error is rethrown", async () => {
    const err = withFinalFailed(new Error("deliver"), 2);
    await expect(
      runMail(deps, {
        deliver: async () => {
          throw err;
        },
        poll: async () => ({ checked: 0 }),
      }),
    ).rejects.toBe(err);
  });

  it("deliver succeeds and poll throws: the final-failed count is attached", async () => {
    const pollErr = new Error("poll");
    const caught = await runMail(deps, {
      deliver: async () => ok,
      poll: async () => {
        throw pollErr;
      },
    }).catch((e: unknown) => e);
    expect(caught).toBe(pollErr);
    expect(finalFailedOf(caught)).toBe(3);
  });

  it("both throw: an AggregateError keeps both and the deliver final-failed count", async () => {
    const deliverErr = withFinalFailed(new Error("deliver"), 2);
    const pollErr = new Error("poll");
    const caught = await runMail(deps, {
      deliver: async () => {
        throw deliverErr;
      },
      poll: async () => {
        throw pollErr;
      },
    }).catch((e: unknown) => e);
    expect(caught).toBeInstanceOf(AggregateError);
    expect((caught as AggregateError).errors).toEqual([deliverErr, pollErr]);
    expect((caught as AggregateError).cause).toBe(pollErr);
    expect(finalFailedOf(caught)).toBe(2);
  });
});
