"use client";
import { startTransition, useActionState, useEffect, useRef, type FormEvent } from "react";
import type { ActionState } from "@/lib/action";

type FormAction = (prev: ActionState, formData: FormData) => Promise<ActionState>;

/**
 * useActionState for a <form>, minus React 19's reset after every `<form action>` submit: that reset
 * wiped what the user typed whenever the server answered with an error. Here the form is reset only
 * on success (to its defaultValues, which revalidation may have refreshed). Spread `formProps` onto the form.
 */
export function useActionForm(action: FormAction, opts: { confirm?: string } = {}) {
  const [state, dispatch, pending] = useActionState(action, null);
  const ref = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state?.ok) ref.current?.reset();
  }, [state]);

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (opts.confirm && !window.confirm(opts.confirm)) return;
    const submitter = (e.nativeEvent as SubmitEvent).submitter;
    const formData = new FormData(e.currentTarget, submitter);
    startTransition(() => dispatch(formData));
  };

  return [state, { ref, onSubmit }, pending] as const;
}
