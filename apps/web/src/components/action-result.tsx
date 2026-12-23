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
