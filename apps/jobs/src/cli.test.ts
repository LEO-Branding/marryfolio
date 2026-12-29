import type { JobDefinition } from "@app/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseArgs, UsageError } from "./args.js";
import { loadJobEnv } from "./env.js";
import { main, resolveJobs } from "./main.js";

const DB = "postgresql://u:p@localhost:5432/x";
const job = (over: Partial<JobDefinition> & { name: string }): JobDefinition => ({
  description: "d",
  env: ["DATABASE_URL"],
  run: async () => ({}),
  ...over,
});
const JOBS = [job({ name: "boot", flags: ["tenant-name", "tenant-slug"] }), job({ name: "plain" })];

describe("parseArgs", () => {
  it("parses list and crontab", () => {
    expect(parseArgs(["list"], JOBS)).toEqual({ command: "list" });
    expect(parseArgs(["crontab", "--root", "/opt/demo/"], JOBS)).toEqual({
      command: "crontab",
      root: "/opt/demo",
    });
  });
  it("requires --root for crontab", () => {
    expect(() => parseArgs(["crontab"], JOBS)).toThrow("missing --root");
  });
  it("rejects a relative or whitespace --root", () => {
    expect(() => parseArgs(["crontab", "--root", "opt/demo"], JOBS)).toThrow(UsageError);
    expect(() => parseArgs(["crontab", "--root", "/opt/my demo"], JOBS)).toThrow(UsageError);
  });
  it("parses a job with its declared flags", () => {
    expect(parseArgs(["boot", "--tenant-name", "Acme", "--tenant-slug", "acme"], JOBS)).toMatchObject(
      { command: "job", flags: { "tenant-name": "Acme", "tenant-slug": "acme" } },
    );
    expect(parseArgs(["plain"], JOBS)).toMatchObject({ command: "job", flags: {} });
  });
  it("requires every declared flag", () => {
    expect(() => parseArgs(["boot", "--tenant-name", "Acme"], JOBS)).toThrow(
      "missing --tenant-slug",
    );
    expect(() => parseArgs(["boot", "--tenant-slug", "acme"], JOBS)).toThrow(
      "missing --tenant-name",
    );
  });
  it("rejects a malformed slug", () => {
    expect(() =>
      parseArgs(["boot", "--tenant-name", "x", "--tenant-slug", "Bad Slug"], JOBS),
    ).toThrow(UsageError);
  });
  it("rejects unknown jobs and unknown flags", () => {
    expect(() => parseArgs(["nope"], JOBS)).toThrow(UsageError);
    expect(() => parseArgs([], JOBS)).toThrow(UsageError);
    expect(() => parseArgs(["plain", "--bogus", "1"], JOBS)).toThrow(UsageError);
  });
});

describe("parseArgs seed-demo optional flags", () => {
  const seed = resolveJobs().filter((j) => j.name === "seed-demo");
  it("parses the optional name and timezone", () => {
    const parsed = parseArgs(
      ["seed-demo", "--tenant-slug", "demo-jp", "--tenant-name", "Demo JP", "--timezone", "Asia/Tokyo"],
      seed,
    );
    expect(parsed).toMatchObject({
      command: "job",
      flags: { "tenant-slug": "demo-jp", "tenant-name": "Demo JP", timezone: "Asia/Tokyo" },
    });
  });
  it("leaves optional flags out when not given", () => {
    const parsed = parseArgs(["seed-demo", "--tenant-slug", "demo"], seed);
    expect(parsed).toMatchObject({ command: "job", flags: { "tenant-slug": "demo" } });
    expect(Object.keys((parsed as { flags: object }).flags)).toEqual(["tenant-slug"]);
  });
  it("still requires the declared flag", () => {
    expect(() => parseArgs(["seed-demo", "--timezone", "Asia/Tokyo"], seed)).toThrow(
      "missing --tenant-slug",
    );
  });
  it("rejects an unknown timezone", () => {
    expect(() =>
      parseArgs(["seed-demo", "--tenant-slug", "demo", "--timezone", "Mars/Base"], seed),
    ).toThrow("invalid --timezone");
  });
  it("stores a valid timezone as given, without resolving legacy aliases", () => {
    for (const tz of ["asia/tokyo", "Asia/Ho_Chi_Minh"]) {
      const parsed = parseArgs(["seed-demo", "--tenant-slug", "demo", "--timezone", tz], seed);
      expect(parsed).toMatchObject({ flags: { timezone: tz } });
    }
  });
  it("rejects an empty or blank --tenant-name", () => {
    for (const v of ["", "   "]) {
      expect(() =>
        parseArgs(["seed-demo", "--tenant-slug", "demo", "--tenant-name", v], seed),
      ).toThrow(UsageError);
    }
  });
  it("main exits 2 on an unknown timezone", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await main(["seed-demo", "--tenant-slug", "demo", "--timezone", "Mars/Base"], {})).toBe(2);
    vi.restoreAllMocks();
  });
});

describe("loadJobEnv", () => {
  it("lists every missing variable in one error, never a value", () => {
    const secret = "tok" + "en-value-123";
    const j = job({ name: "x", env: ["DATABASE_URL", "TELEGRAM_BOT_TOKEN", "APP_BASE_URL"] });
    let message = "";
    try {
      loadJobEnv(j, { DATABASE_URL: "mysql://" + secret });
    } catch (e) {
      message = (e as Error).message;
    }
    for (const n of ["DATABASE_URL", "TELEGRAM_BOT_TOKEN", "APP_BASE_URL"]) {
      expect(message).toContain(n);
    }
    expect(message).not.toContain(secret);
  });
  it("strips trailing slashes from APP_BASE_URL", () => {
    const j = job({ name: "x", env: ["DATABASE_URL", "APP_BASE_URL"] });
    expect(
      loadJobEnv(j, { DATABASE_URL: DB, APP_BASE_URL: "https://app.example.test//" }).APP_BASE_URL,
    ).toBe("https://app.example.test");
  });
  it("ignores variables the job does not declare", () => {
    expect(loadJobEnv(job({ name: "x" }), { DATABASE_URL: DB, OTHER: "1" })).toEqual({
      DATABASE_URL: DB,
    });
  });
});

describe("loadJobEnv mail", () => {
  const mail = job({ name: "mail" });
  const base = { DATABASE_URL: DB };
  it("needs a key or dry-run, naming RESEND_API_KEY and no value", () => {
    expect(() => loadJobEnv(mail, base)).toThrow(/RESEND_API_KEY/);
  });
  it("accepts dry-run alone and a key alone", () => {
    expect(loadJobEnv(mail, { ...base, APP_MAIL_DRY_RUN: "1" }).APP_MAIL_DRY_RUN).toBe("1");
    const key = "re_" + "test_secret_123";
    expect(loadJobEnv(mail, { ...base, RESEND_API_KEY: key }).RESEND_API_KEY).toBe(key);
  });
  it("treats any APP_MAIL_DRY_RUN other than 1 as unset", () => {
    for (const v of ["0", "yes", "true", " 1"]) {
      expect(() => loadJobEnv(mail, { ...base, APP_MAIL_DRY_RUN: v })).toThrow(/RESEND_API_KEY/);
    }
  });
  it("forces dry-run on a demo deployment, even with a key", () => {
    const key = "re_" + "test_secret_123";
    const demo = { ...base, RESEND_API_KEY: key, APP_DEMO_DEPLOYMENT: "1" };
    expect(loadJobEnv(mail, demo).APP_MAIL_DRY_RUN).toBe("1");
    expect(loadJobEnv(mail, { ...demo, APP_DEMO_DEPLOYMENT: "0" }).APP_MAIL_DRY_RUN).toBeUndefined();
  });
  it("treats an empty key as unset", () => {
    expect(
      loadJobEnv(mail, { ...base, RESEND_API_KEY: "", APP_MAIL_DRY_RUN: "1" }).RESEND_API_KEY,
    ).toBeUndefined();
    expect(() => loadJobEnv(mail, { ...base, RESEND_API_KEY: "" })).toThrow(/RESEND_API_KEY/);
  });
  it("other jobs do not need mail variables", () => {
    expect(() => loadJobEnv(job({ name: "plain" }), base)).not.toThrow();
  });
});

describe("resolveJobs", () => {
  it("merges CLI-only and registry jobs", () => {
    expect(resolveJobs().map((j) => j.name)).toEqual(
      expect.arrayContaining(["bootstrap", "seed-demo", "mail"]),
    );
  });
  it("a duplicate name is a startup error", () => {
    expect(() => resolveJobs([job({ name: "mail" })])).toThrow(/duplicate job name: mail/);
  });
});

describe("resolveJobs validation", () => {
  it("rejects a CLI job whose name the cron wrapper would refuse", () => {
    expect(() => resolveJobs([job({ name: "send_reminders" })], [])).toThrow(/job name/);
  });
  it("rejects a registry job named like a CLI verb", () => {
    expect(() => resolveJobs([], [job({ name: "list" })])).toThrow(/reserved/);
  });
});

describe("main", () => {
  let out: string[] = [];
  const spy = () => {
    out = [];
    vi.spyOn(console, "log").mockImplementation((...a) => void out.push(a.join(" ")));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  };
  afterEach(() => vi.restoreAllMocks());

  it("list prints name, schedule or manual, and description per job", async () => {
    spy();
    expect(await main(["list"], {})).toBe(0);
    const lines = out.join("\n").split("\n");
    expect(lines.some((l) => l.startsWith("mail\t*/5 * * * *\t"))).toBe(true);
    expect(lines.some((l) => l.startsWith("bootstrap\tmanual\t"))).toBe(true);
    expect(lines.some((l) => l.startsWith("reset-demo\t0 19 * * *\t"))).toBe(true);
  });

  it("crontab prints one line per scheduled job and nothing for manual jobs", async () => {
    spy();
    expect(await main(["crontab", "--root", "/opt/demo"], {})).toBe(0);
    expect(out.join("\n").split("\n")).toEqual([
      "0 19 * * * cd /opt/demo && docker compose run --rm -T web app-job reset-demo >> /var/log/wedplan-reset-demo.log 2>&1",
      "*/5 * * * * cd /opt/demo && docker compose run --rm -T web app-job mail >> /var/log/wedplan-mail.log 2>&1",
      "30 18 * * * cd /opt/demo && docker compose run --rm -T web app-job signup-cleanup >> /var/log/wedplan-signup-cleanup.log 2>&1",
    ]);
  });

  it("an unknown job exits 2", async () => {
    spy();
    expect(await main(["nope"], {})).toBe(2);
  });

  it("a missing required flag exits 2", async () => {
    spy();
    expect(await main(["bootstrap", "--tenant-name", "X", "--tenant-slug", "x"], {})).toBe(2);
    expect(await main(["crontab"], {})).toBe(2);
  });

  it("a failure before the run still sends the ops alert and exits 1", async () => {
    spy();
    const alert = vi.fn(async (_text: string) => {});
    expect(await main(["mail"], {}, alert)).toBe(1);
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0]?.[0]).toMatch(/job mail failed before it started.*DATABASE_URL/);
  });

  it("exits 1 and logs when that alert fails too", async () => {
    spy();
    const alert = vi.fn(async () => {
      throw new Error("telegram down");
    });
    expect(await main(["mail"], {}, alert)).toBe(1);
    expect(alert).toHaveBeenCalledTimes(1);
  });

  it("drops the literal -- that pnpm 9 forwards", async () => {
    spy();
    expect(await main(["--", "list"], {})).toBe(0);
  });
});
