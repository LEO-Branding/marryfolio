import { ForbiddenError } from "../errors.js";

export type Cell = boolean | "own";

export interface Policy<R extends string, A extends string> {
  readonly roles: readonly R[];
  isRole(x: string): x is R;
  can(role: string, action: A, opts?: { ownsRecord?: boolean }): boolean;
  assertCan(role: string, action: A, opts?: { ownsRecord?: boolean }): void;
}

export function createPolicy<R extends string, A extends string>(cfg: {
  roles: readonly R[];
  matrix: Record<R, Record<A, Cell>>;
}): Policy<R, A> {
  const isRole = (x: string): x is R => (cfg.roles as readonly string[]).includes(x);
  const can: Policy<R, A>["can"] = (role, action, opts) => {
    // A role a vertical removed while memberships still carry it must be denied everywhere, not treated as empty.
    if (!isRole(role)) throw new ForbiddenError("unknown_role");
    const cell = cfg.matrix[role][action];
    if (cell === "own") return opts?.ownsRecord === true;
    return cell === true;
  };
  return {
    roles: cfg.roles,
    isRole,
    can,
    assertCan(role, action, opts) {
      if (!can(role, action, opts)) throw new ForbiddenError();
    },
  };
}
