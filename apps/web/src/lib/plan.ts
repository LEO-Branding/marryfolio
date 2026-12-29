import { ForbiddenError } from "@app/core";
import type { ActionState } from "@/lib/action";
import type { WebContext } from "@/lib/context";
import { upgradeHref } from "@/lib/edition-ui";

/** Null for everyone where the edition sells nothing: nobody is told to ask for an upgrade there. */
export { upgradeHref };

/** Where this person gets Pro; null for a role the plan page does not let in, or where there is none. */
export function planLink(ctx: WebContext): string | null {
  return ctx.policy.can(ctx.role, "settings.manage") ? upgradeHref() : null;
}

/** Remembers a refusal for lack of plan, to put the way there next to its message. */
export function planGate() {
  let refused = false;
  return {
    async watch<T>(ctx: WebContext, work: Promise<T>): Promise<T> {
      try {
        return await work;
      } catch (err) {
        // Only for someone the plan page lets in.
        if (err instanceof ForbiddenError && err.code === "feature_not_in_plan")
          refused = ctx.policy.can(ctx.role, "settings.manage");
        throw err;
      }
    },
    link(state: ActionState, label: string): ActionState {
      const href = refused ? upgradeHref() : null;
      return href && state && !state.ok ? { ...state, link: { href, label } } : state;
    },
  };
}
