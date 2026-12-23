import { and, desc, eq, gte, lt, schema, sql } from "@app/db";
import { addDays, isIsoDate, type IsoDate } from "@app/shared/dates";
import { ValidationError } from "./errors.js";
import { assertCan, type DbOrTx, type TenantContext } from "./tenancy/context.js";

export const AUDIT_PAGE_SIZE = 50;
const MAX_AUDIT_PAGE = 10_000;

export interface AuditActor {
  tenantId: string | null;
  userId: string | null;
}

export interface AuditEvent {
  action: string;
  targetType?: string;
  targetId?: string;
  // Never passwords, tokens, mail bodies or file contents: key names and ids only.
  summary?: Record<string, unknown>;
}

export interface AuditRow {
  id: string;
  createdAt: Date;
  actorUserId: string | null;
  actorName: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  summary: Record<string, unknown>;
}

/** Takes the caller's transaction so the row commits or rolls back together with the change. */
export async function audit(tx: DbOrTx, actor: AuditActor, e: AuditEvent): Promise<void> {
  await tx.insert(schema.auditEvents).values({
    tenantId: actor.tenantId,
    actorUserId: actor.userId,
    action: e.action,
    targetType: e.targetType ?? null,
    targetId: e.targetId ?? null,
    summary: e.summary ?? {},
  });
}

export const actorOf = (ctx: TenantContext): AuditActor => ({
  tenantId: ctx.tenantId,
  userId: ctx.userId,
});

function assertDate(path: string, d: IsoDate | undefined): void {
  if (d !== undefined && !isIsoDate(d)) throw new ValidationError([{ path, message: "invalid_date" }]);
}

export async function listAudit(
  ctx: TenantContext,
  q: { action?: string; actorUserId?: string; from?: IsoDate; to?: IsoDate; page: number },
): Promise<{ rows: AuditRow[]; hasNext: boolean }> {
  assertCan(ctx, "audit.read");
  assertDate("from", q.from);
  assertDate("to", q.to);
  const e = schema.auditEvents;
  // Calendar days in the tenant zone, inclusive: [from 00:00, day after `to` 00:00).
  const startOf = (d: IsoDate) => sql`(${d}::timestamp at time zone ${ctx.timezone})`;
  const where = and(
    eq(e.tenantId, ctx.tenantId),
    q.action ? eq(e.action, q.action) : undefined,
    q.actorUserId ? eq(e.actorUserId, q.actorUserId) : undefined,
    q.from ? gte(e.createdAt, startOf(q.from)) : undefined,
    q.to ? lt(e.createdAt, startOf(addDays(q.to, 1))) : undefined,
  );
  // Bounded: a huge or Infinity page would overflow the integer OFFSET and fail in Postgres.
  const page = Number.isFinite(q.page) ? Math.min(Math.max(1, Math.trunc(q.page)), MAX_AUDIT_PAGE) : 1;
  const rows = await ctx.db
    .select({
      id: e.id,
      createdAt: e.createdAt,
      actorUserId: e.actorUserId,
      actorName: schema.user.name,
      action: e.action,
      targetType: e.targetType,
      targetId: e.targetId,
      summary: e.summary,
    })
    .from(e)
    .leftJoin(schema.user, eq(schema.user.id, e.actorUserId))
    .where(where)
    .orderBy(desc(e.createdAt), desc(e.id))
    .limit(AUDIT_PAGE_SIZE + 1)
    .offset((page - 1) * AUDIT_PAGE_SIZE);
  return { rows: rows.slice(0, AUDIT_PAGE_SIZE), hasNext: rows.length > AUDIT_PAGE_SIZE };
}

/** Not listMembers: the viewer needs audit.read only, and past actors may no longer be members. */
export async function listAuditActors(
  ctx: TenantContext,
): Promise<{ userId: string; name: string }[]> {
  assertCan(ctx, "audit.read");
  const e = schema.auditEvents;
  return ctx.db
    .selectDistinct({ userId: schema.user.id, name: schema.user.name })
    .from(e)
    .innerJoin(schema.user, eq(schema.user.id, e.actorUserId))
    .where(eq(e.tenantId, ctx.tenantId))
    .orderBy(schema.user.name, schema.user.id);
}
