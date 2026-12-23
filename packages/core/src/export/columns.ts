import type { Locale } from "@app/shared/locale";
import { localize } from "../localized.js";
import type { ExportColumn } from "../module.js";

/** An export column with its header in one locale: what the CSV and XLSX writers take. */
export type ResolvedColumn = Omit<ExportColumn, "header"> & { header: string };

export function resolveColumns(columns: readonly ExportColumn[], locale: Locale): ResolvedColumn[] {
  return columns.map((c) => ({ ...c, header: localize(c.header, locale) }));
}
