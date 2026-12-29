import Link from "next/link";
import type { ActionState } from "@/lib/action";

export function Result({ state }: { state: ActionState }) {
  if (!state) return null;
  return state.ok ? (
    state.message ? (
      <p className="text-sm text-success">{state.message}</p>
    ) : null
  ) : (
    <p role="alert" className="text-sm text-destructive">
      {state.error}
    </p>
  );
}

/** The way to the plan page beside a refusal for lack of it. */
export function RefusalLink({ state }: { state: ActionState }) {
  return state && !state.ok && state.link ? (
    <Link href={state.link.href} className="text-sm underline">
      {state.link.label}
    </Link>
  ) : null;
}
