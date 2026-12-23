import { z } from "zod";

const schema = z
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
  })
  .refine((e) => e.APP_DEMO_DEPLOYMENT !== "1" || (e.APP_DEMO_PASSWORD ?? "").length >= 8, {
    path: ["APP_DEMO_PASSWORD"],
    message: "at least 8 characters when APP_DEMO_DEPLOYMENT is 1",
  });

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
