"use client";
import { startTransition, useActionState, useEffect, useRef, type FormEvent } from "react";
import type { ActionState } from "@/lib/action";

type FormAction = (prev: ActionState, formData: FormData) => Promise<ActionState>;

/** A fixed question, or one built from what is being sent; null from the function means do not ask. */
export type Confirm = string | ((data: FormData) => string | null);

/** False only when the user was asked and said no. */
export function mayProceed(confirm: Confirm | undefined, data: FormData, ask: (question: string) => boolean): boolean {
  const question = typeof confirm === "function" ? confirm(data) : confirm;
  return !question || ask(question);
}

/**
 * useActionState for a <form>, minus React 19's reset after every `<form action>` submit: that reset
 * wiped what the user typed whenever the server answered with an error. Here the form is reset only
 * on success (to its defaultValues, which revalidation may have refreshed). Spread `formProps` onto the form.
 */
export function useActionForm(action: FormAction, opts: { confirm?: Confirm } = {}) {
  const [state, dispatch, pending] = useActionState(action, null);
  const ref = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state?.ok) ref.current?.reset();
  }, [state]);

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const submitter = (e.nativeEvent as SubmitEvent).submitter;
    const formData = new FormData(e.currentTarget, submitter);
    if (!mayProceed(opts.confirm, formData, (question) => window.confirm(question))) return;
    startTransition(() => dispatch(formData));
  };

  return [state, { ref, onSubmit }, pending] as const;
}
