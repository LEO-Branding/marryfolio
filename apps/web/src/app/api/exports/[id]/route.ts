import { CORE_XLSX_EXPORT, DEFAULT_EXPORT_MAX_ROWS, assertCan, localize, requireFeature, safeErr } from "@app/core";
import { resolveColumns, toCsv, toXlsx } from "@app/core/export";
import { exportById } from "@app/app-config";
import { formatDateIn } from "@app/shared/format";
import { apiContext } from "@/lib/api-context";
import { localeFor } from "@/lib/app-locale";
import { apiErrorResponse } from "@/lib/api-auth";
import { logger } from "@/lib/server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export async function GET(req: Request, { params }: Ctx): Promise<Response> {
  try {
    const { id } = await params;
    const ctx = await apiContext(req);
    const format = new URL(req.url).searchParams.get("format");
    if (format !== "csv" && format !== "xlsx") return Response.json({ error: "invalid" }, { status: 400 });
    const def = exportById(id);
    if (!def) return Response.json({ error: "not_found" }, { status: 404 });

    assertCan(ctx, def.action);
    if (format === "xlsx") await requireFeature(ctx, CORE_XLSX_EXPORT);
    const cap = def.maxRows ?? DEFAULT_EXPORT_MAX_ROWS;
    // Headers, sheet name and label-like cells in the requester's language; the importers accept either language.
    const locale = await localeFor(ctx);
    const rows = await def.rows(ctx, { limit: cap + 1, locale });
    if (rows.length > cap) return Response.json({ error: "too_many_rows" }, { status: 413 });

    // formatDateIn gives dd/MM/yyyy; the filename wants the sortable ISO order.
    const [dd, mm, yyyy] = formatDateIn(new Date(), ctx.timezone).split("/");
    const filename = `${id}-${yyyy}-${mm}-${dd}.${format}`;
    const columns = resolveColumns(def.columns, locale);
    const sheetName = localize(def.label, locale).slice(0, 31);
    const body =
      format === "csv"
        ? toCsv(columns, rows, ctx.timezone)
        : new Uint8Array(await toXlsx(columns, rows, { sheetName, tz: ctx.timezone }));
    return new Response(body, {
      headers: {
        "Content-Type": format === "csv" ? "text/csv; charset=utf-8" : XLSX_MIME,
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    const res = apiErrorResponse(err);
    if (res) return res;
    logger.error({ err: safeErr(err) }, "export failed");
    return Response.json({ error: "internal" }, { status: 500 });
  }
}
