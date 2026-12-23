import { NextResponse } from "next/server";
import { mailConfigStatus } from "@/lib/mail";
import { env, logger, sql } from "@/lib/server";

export const dynamic = "force-dynamic";

export async function GET() {
  let dbOk = false;
  try {
    // Probe có timeout 5s — pool treo không được kéo health check treo theo.
    await Promise.race([
      sql`select 1`,
      new Promise((_, rej) => setTimeout(() => rej(new Error("db probe timeout")), 5000)),
    ]);
    dbOk = true;
  } catch (err) {
    // dbOk giữ false — trả 503 bên dưới
    logger.error({ err }, "health db probe failed");
  }
  const mail = mailConfigStatus();
  // Only the production deployment (deploy scripts write APP_ENV=production) fails on missing mail config:
  // main, previews and CI e2e run without Resend and must stay healthy. A failing health gate stops the release.
  const mailBlocks = mail === "unconfigured" && process.env.APP_ENV === "production";
  if (mailBlocks) logger.error("health: mail is not configured, password reset cannot deliver");
  const healthy = dbOk && !mailBlocks;
  const body = {
    status: healthy ? "ok" : "degraded",
    version: env.APP_VERSION,
    sha: env.GIT_SHA,
    db: dbOk,
    mail,
    uptime: Math.round(process.uptime()),
  };
  return NextResponse.json(body, { status: healthy ? 200 : 503 });
}
