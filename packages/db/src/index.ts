export { createDb, type Db } from "./client.js";
export * as schema from "./schema/index.js";
// Re-export operators để apps KHÔNG cần dep drizzle-orm riêng — hai instance drizzle-orm
// (hoisted khác nhau) làm instanceof/Symbol checks hỏng ngầm.
export {
  eq,
  desc,
  count,
  and,
  or,
  sql,
  inArray,
  isNull,
  lt,
  lte,
  gte,
  asc,
  ilike,
  gt,
  ne,
  isNotNull,
  notInArray,
} from "drizzle-orm";
