import { CORE_XLSX_EXPORT, hasFeature } from "@app/core";
import type { WebContext } from "@/lib/context";
import { planLink } from "@/lib/plan";

/** The XLSX entry of an export: the download, or the way to Pro (`pro`); null where there is neither. */
export async function xlsxLink(ctx: WebContext, exportId: string): Promise<{ href: string; pro: boolean } | null> {
  if (await hasFeature(ctx, CORE_XLSX_EXPORT)) return { href: `/api/exports/${exportId}?format=xlsx`, pro: false };
  const href = planLink(ctx);
  return href ? { href, pro: true } : null;
}
