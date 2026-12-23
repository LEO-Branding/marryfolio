import { sql } from "drizzle-orm";
import { pgTable, text, timestamp, integer, jsonb, check } from "drizzle-orm/pg-core";

export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const releases = pgTable(
  "releases",
  {
    id: text("id").primaryKey(),
    version: text("version").notNull(),
    commit: text("commit").notNull(),
    image: text("image").notNull(),
    imageId: text("image_id").notNull(),
    migrationVersion: text("migration_version"),
    backupId: text("backup_id"),
    activeColor: text("active_color", { enum: ["blue", "green"] }).notNull(),
    port: integer("port").notNull(),
    status: text("status", { enum: ["deployed", "rolled_back", "failed"] }).notNull(),
    prevVersion: text("prev_version"),
    deployedAt: timestamp("deployed_at", { withTimezone: true }).defaultNow().notNull(),
  },
  // Drizzle enum chỉ enforce ở TS — CHECK enforce ở DB, chặn đường raw-SQL
  // (rollback.sh dùng psql trực tiếp) ghi giá trị ngoài enum vào 2 cột này.
  (t) => [
    check("releases_active_color_check", sql`${t.activeColor} IN ('blue', 'green')`),
    check("releases_status_check", sql`${t.status} IN ('deployed', 'rolled_back', 'failed')`),
  ],
);
