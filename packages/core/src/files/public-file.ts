import { and, eq, isNull, schema, type Db } from "@app/db";
import { NotFoundError } from "../errors.js";
import type { FileMeta } from "../module.js";
import { toStored, type FileDeps, type StoredFile } from "./files.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A file for an unauthenticated route: no tenant context, so `isAllowed` (the vertical's publication rule) is the
 * only gate. Every failure is NotFoundError, so a caller cannot tell "exists but private" from "missing".
 */
export async function getPublicFile(
  db: Db,
  deps: FileDeps,
  fileId: string,
  isAllowed: (file: FileMeta) => Promise<boolean>,
): Promise<StoredFile> {
  // A malformed id would reach Postgres as a uuid cast error (a 500) instead of a 404.
  if (!UUID.test(fileId)) throw new NotFoundError("file");
  const f = schema.files;
  const [row] = await db
    .select()
    .from(f)
    .where(and(eq(f.id, fileId), isNull(f.deletedAt)));
  if (!row || !deps.purposeById(row.purpose)) throw new NotFoundError("file");
  const file = toStored(deps, row);
  if (!(await isAllowed(file.meta))) throw new NotFoundError("file");
  return file;
}
