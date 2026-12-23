import { createDb, type Db } from "@app/db";

let handle: ReturnType<typeof createDb> | undefined;

export function testDb(): Db {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL required for integration tests (start local postgres)");
  handle ??= createDb(url, { max: 4 });
  return handle.db;
}

export async function closeTestDb(): Promise<void> {
  const h = handle;
  handle = undefined;
  if (h) await h.sql.end({ timeout: 5 });
}
