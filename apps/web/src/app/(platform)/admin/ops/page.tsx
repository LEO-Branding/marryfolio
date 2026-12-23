import { getTranslations } from "next-intl/server";
import { db, env, logger, sql } from "@/lib/server";
import { requirePlatformAdmin } from "@/lib/admin-guard";
import { requestLocale } from "@/lib/app-locale";
import { lastRuns } from "@app/core";
import { jobPanelRows, panelJobs } from "@/lib/job-panel";

export const dynamic = "force-dynamic";

async function probeDb(): Promise<boolean> {
  try {
    // Probe có timeout 5s — giống /api/health, pool treo không được kéo trang admin treo theo.
    await Promise.race([
      sql`select 1`,
      new Promise((_, rej) => setTimeout(() => rej(new Error("db probe timeout")), 5000)),
    ]);
    return true;
  } catch (err) {
    logger.error({ err }, "admin ops db probe failed");
    return false;
  }
}

export default async function AdminOpsPage() {
  // Guard at the page, not only the layout: RSC segment requests can skip the layout.
  await requirePlatformAdmin();
  const locale = await requestLocale();
  const t = await getTranslations({ locale, namespace: "ops" });
  const dateFmt = new Intl.DateTimeFormat(locale === "ja" ? "ja-JP" : "vi-VN", {
    dateStyle: "short",
    timeStyle: "short",
  });

  const [dbOk, jobRuns, releases] = await Promise.all([
    probeDb(),
    lastRuns(db, panelJobs().map((j) => j.name)),
    db.query.releases.findMany({
      orderBy: (r, { desc }) => [desc(r.deployedAt)],
      limit: 10,
    }),
  ]);
  const jobRows = jobPanelRows(jobRuns, new Date());

  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-medium">{t("jobs.title")}</h2>
        <div className="overflow-x-auto rounded border border-zinc-200 dark:border-zinc-800">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-zinc-200 text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
              <tr>
                <th className="px-4 py-2 font-medium">{t("jobs.job")}</th>
                <th className="px-4 py-2 font-medium">{t("jobs.status")}</th>
                <th className="px-4 py-2 font-medium">{t("jobs.lastOk")}</th>
                <th className="px-4 py-2 font-medium">{t("jobs.lastError")}</th>
              </tr>
            </thead>
            <tbody>
              {jobRows.map((j) => (
                <tr
                  key={j.job}
                  className={`border-b border-zinc-100 last:border-0 dark:border-zinc-900 ${
                    j.state === "ok" ? "" : "bg-red-50 dark:bg-red-950"
                  }`}
                >
                  <td className="px-4 py-2">
                    {j.label} <span className="font-mono text-xs text-zinc-500">({j.job})</span>
                  </td>
                  <td className="px-4 py-2">
                    {j.state === "ok" ? (
                      <span className="font-medium text-emerald-600">{t("jobs.running")}</span>
                    ) : j.state === "stale" ? (
                      <span className="font-medium text-destructive">{t("jobs.stale")}</span>
                    ) : (
                      <span className="font-medium text-destructive">{t("jobs.never")}</span>
                    )}
                  </td>
                  <td className="px-4 py-2 whitespace-nowrap">
                    {j.lastOkAt ? dateFmt.format(j.lastOkAt) : "—"}
                  </td>
                  <td className="px-4 py-2">
                    {/* Rendered as a text child: React escapes it, never as HTML. */}
                    <span className="block max-w-[60ch] break-words">{j.lastError ?? "—"}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-medium">{t("health.title")}</h2>
        <div className="flex flex-wrap gap-4 rounded border border-zinc-200 p-4 text-sm dark:border-zinc-800">
          <div>
            <div className="text-zinc-500 dark:text-zinc-400">{t("health.status")}</div>
            <div className={dbOk ? "font-medium text-emerald-600" : "font-medium text-destructive"}>
              {dbOk ? t("health.ok") : t("health.degraded")}
            </div>
          </div>
          <div>
            <div className="text-zinc-500 dark:text-zinc-400">{t("health.version")}</div>
            <div className="font-medium">{env.APP_VERSION}</div>
          </div>
          <div>
            <div className="text-zinc-500 dark:text-zinc-400">Git SHA</div>
            <div className="font-mono font-medium">{env.GIT_SHA}</div>
          </div>
        </div>
      </section>

      <section className="grid gap-4 sm:grid-cols-2">
        <div className="rounded border border-zinc-300 p-4 dark:border-zinc-700">
          <h3 className="font-medium">{t("releases.title")}</h3>
          {releases.length === 0 ? (
            <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">{t("releases.empty")}</p>
          ) : (
            <div className="mt-2 overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-zinc-500 dark:text-zinc-400">
                    <th className="pr-2">{t("releases.version")}</th>
                    <th className="pr-2">{t("releases.commit")}</th>
                    <th className="pr-2">{t("releases.color")}</th>
                    <th className="pr-2">{t("releases.status")}</th>
                    <th>{t("releases.deployedAt")}</th>
                  </tr>
                </thead>
                <tbody>
                  {releases.map((r) => (
                    <tr key={r.id} className="border-t border-zinc-100 dark:border-zinc-800">
                      <td className="py-1 pr-2 font-mono">{r.version}</td>
                      <td className="pr-2 font-mono">{r.commit.slice(0, 7)}</td>
                      <td className="pr-2">{r.activeColor}</td>
                      <td className="pr-2">{r.status === "rolled_back" ? "↩ rolled_back" : r.status}</td>
                      <td className="text-zinc-500 dark:text-zinc-400">{dateFmt.format(r.deployedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
