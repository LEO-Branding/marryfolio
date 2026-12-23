import { foreignKey, getTableConfig, pgTable, PgTable, text, unique, uuid } from "drizzle-orm/pg-core";
import { getTableName, is } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import * as schema from "./index.js";
import { NON_TENANT_TABLES, tenantId } from "./platform.js";

const tables = (Object.values(schema) as unknown[]).filter((v): v is PgTable => is(v, PgTable));
const tenantTables = tables.filter((t) => !NON_TENANT_TABLES.includes(getTableName(t)));
const nonTenantNames = new Set<string>(NON_TENANT_TABLES);

// Throws unless every foreign key from `table` to another tenant table is composite with tenant_id.
function assertCompositeTenantFks(table: PgTable): void {
  for (const fk of getTableConfig(table).foreignKeys) {
    const ref = fk.reference();
    const target = getTableName(ref.foreignTable);
    if (nonTenantNames.has(target)) continue;
    const cols = ref.columns.map((c) => c.name);
    const foreignCols = ref.foreignColumns.map((c) => c.name);
    expect(cols).toContain("tenant_id");
    // tenant_id must pair with tenant_id, and the target must end in id.
    expect(cols.indexOf("tenant_id")).toBe(foreignCols.indexOf("tenant_id"));
    expect(foreignCols).toContain("id");
    expect(foreignCols[foreignCols.length - 1]).toBe("id");
  }
}

describe("schema walk", () => {
  it("derives the tenant tables from every exported table", () => {
    const names = tenantTables.map((t) => getTableName(t));
    expect(names).toEqual(
      expect.arrayContaining([
        "memberships",
        "invites",
        "mail_templates",
        "files",
        "weddings",
        "wedding_events",
        "guests",
        "guest_events",
        "rsvp_responses",
        "rsvp_event_answers",
        "schedule_items",
        "budget_categories",
        "budget_items",
        "gift_import_batches",
        "gift_entries",
      ]),
    );
    expect(names).not.toContain("email_outbox");
    expect(names).not.toContain("audit_events");
  });

  it("rsvp_event_answers has composite FKs to guests and wedding_events", () => {
    const fks = getTableConfig(schema.rsvpEventAnswers).foreignKeys.map((fk) => fk.reference());
    const pairs = fks
      .filter((r) => getTableName(r.foreignTable) !== "tenants")
      .map((r) => [getTableName(r.foreignTable), r.columns.map((c) => c.name), r.foreignColumns.map((c) => c.name)]);
    expect(pairs).toEqual(
      expect.arrayContaining([
        ["guests", ["tenant_id", "guest_id"], ["tenant_id", "id"]],
        ["wedding_events", ["tenant_id", "event_id"], ["tenant_id", "id"]],
      ]),
    );
  });

  it("the composite-FK check fails for a tenant FK without tenant_id", () => {
    const parent = pgTable("synthetic_parent", { id: uuid("id").primaryKey(), tenantId: tenantId() }, (t) => [
      unique("synthetic_parent_tenant_id_id").on(t.tenantId, t.id),
    ]);
    const bad = pgTable("synthetic_child", {
      id: uuid("id").primaryKey(),
      tenantId: tenantId(),
      parentId: uuid("parent_id").references(() => parent.id),
      label: text("label"),
    });
    const good = pgTable(
      "synthetic_child_ok",
      { id: uuid("id").primaryKey(), tenantId: tenantId(), parentId: uuid("parent_id") },
      (t) => [foreignKey({ columns: [t.tenantId, t.parentId], foreignColumns: [parent.tenantId, parent.id] })],
    );
    expect(() => assertCompositeTenantFks(bad)).toThrow();
    expect(() => assertCompositeTenantFks(good)).not.toThrow();
  });

  it("every NON_TENANT_TABLES name is a real table", () => {
    const real = new Set(tables.map((t) => getTableName(t)));
    for (const name of nonTenantNames) expect(real.has(name), name).toBe(true);
  });

  it.each(tenantTables.map((t) => [getTableName(t), t] as const))(
    "%s has tenant_id uuid not null and unique (tenant_id, id)",
    (_name, table) => {
      const cfg = getTableConfig(table);
      const col = cfg.columns.find((c) => c.name === "tenant_id");
      expect(col, "tenant_id column").toBeDefined();
      expect(col!.notNull).toBe(true);
      expect(col!.columnType).toBe("PgUUID");
      const hasTenantIdUnique = cfg.uniqueConstraints.some((u) => {
        const names = u.columns.map((c) => c.name);
        return names.length === 2 && names[0] === "tenant_id" && names[1] === "id";
      });
      expect(hasTenantIdUnique, "unique (tenant_id, id)").toBe(true);
    },
  );

  it.each(tenantTables.map((t) => [getTableName(t), t] as const))(
    "%s: foreign keys to other tenant tables are composite with tenant_id",
    (_name, table) => assertCompositeTenantFks(table),
  );
});
