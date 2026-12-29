import { z } from "zod";

// What public sign-up cannot run without: the operator shown on the legal pages and the sender domain.
const SIGNUP_REQUIRED = [
  "LEGAL_SELLER_NAME",
  "LEGAL_SELLER_ADDRESS",
  "LEGAL_SELLER_EMAIL",
  "LEGAL_EFFECTIVE_DATE",
  "APP_MAIL_DOMAIN",
] as const;

/** A lowercase hostname: it is compared against the sender address and the DNS records. */
export const MAIL_DOMAIN_RE =
  /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

const base = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    DATABASE_URL: z.string().min(1).startsWith("postgresql://"),
    BETTER_AUTH_SECRET: z.string().min(32),
    BETTER_AUTH_URL: z.string().url(),
    DATA_DIR: z.string().default("./data"),
    APP_VERSION: z.string().default("dev"),
    GIT_SHA: z.string().default("local"),
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
    // The public demo, open to anyone without an account. Only "1" turns it on.
    APP_DEMO_DEPLOYMENT: z.string().optional(),
    APP_DEMO_PASSWORD: z.string().optional(),
    // Lets a visitor create an account and a workspace. Only "1" turns it on.
    APP_PUBLIC_SIGNUP: z.string().optional(),
    LEGAL_SELLER_NAME: z.string().optional(),
    LEGAL_SELLER_ADDRESS: z.string().optional(),
    LEGAL_SELLER_EMAIL: z.string().optional(),
    LEGAL_SELLER_PHONE: z.string().optional(),
    // YYYY-MM-DD; also the version of the terms a visitor accepts.
    LEGAL_EFFECTIVE_DATE: z.string().optional(),
    APP_MAIL_DOMAIN: z.string().optional(),
    APP_MAIL_DRY_RUN: z.string().optional(),
    RESEND_API_KEY: z.string().optional(),
  })
  .refine((e) => e.APP_DEMO_DEPLOYMENT !== "1" || (e.APP_DEMO_PASSWORD ?? "").length >= 8, {
    path: ["APP_DEMO_PASSWORD"],
    message: "at least 8 characters when APP_DEMO_DEPLOYMENT is 1",
  })
  .refine((e) => e.APP_PUBLIC_SIGNUP !== "1" || e.APP_DEMO_DEPLOYMENT !== "1", {
    path: ["APP_PUBLIC_SIGNUP"],
    message: "cannot be 1 on a demo deployment",
  })
  .refine(
    (e) => e.APP_PUBLIC_SIGNUP !== "1" || !e.APP_MAIL_DOMAIN?.trim() || MAIL_DOMAIN_RE.test(e.APP_MAIL_DOMAIN),
    { path: ["APP_MAIL_DOMAIN"], message: "must be a lowercase hostname such as mail.example.com" },
  )
  .refine((e) => e.APP_PUBLIC_SIGNUP !== "1" || e.APP_MAIL_DRY_RUN === "1" || Boolean(e.RESEND_API_KEY), {
    path: ["RESEND_API_KEY"],
    message: "is required when APP_PUBLIC_SIGNUP is 1, unless APP_MAIL_DRY_RUN is 1",
  })
  .refine(
    (e) =>
      e.APP_PUBLIC_SIGNUP !== "1" ||
      !e.LEGAL_SELLER_EMAIL?.trim() ||
      z.email().safeParse(e.LEGAL_SELLER_EMAIL).success,
    { path: ["LEGAL_SELLER_EMAIL"], message: "must be an email address" },
  )
  .refine(
    (e) =>
      e.APP_PUBLIC_SIGNUP !== "1" ||
      !e.LEGAL_EFFECTIVE_DATE?.trim() ||
      z.iso.date().safeParse(e.LEGAL_EFFECTIVE_DATE).success,
    { path: ["LEGAL_EFFECTIVE_DATE"], message: "must be a date as YYYY-MM-DD" },
  );

// One check per name, so the error lists every missing variable at once.
const schema = SIGNUP_REQUIRED.reduce(
  (s, name) =>
    s.refine((e) => e.APP_PUBLIC_SIGNUP !== "1" || Boolean(e[name]?.trim()), {
      path: [name],
      message: "is required when APP_PUBLIC_SIGNUP is 1",
    }),
  base,
);

export type Env = z.infer<typeof schema>;

/** Validate env, ném lỗi liệt kê từng biến sai — app phải fail-fast, không fallback im lặng. */
export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid environment variables:\n${issues}`);
  }
  return parsed.data;
}
