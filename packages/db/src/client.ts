import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema/index.js";

export function createDb(databaseUrl: string, options?: Parameters<typeof postgres>[1]) {
  const sql = postgres(databaseUrl, { max: 10, ...options });
  return { db: drizzle(sql, { schema }), sql };
}
export type Db = ReturnType<typeof createDb>["db"];
