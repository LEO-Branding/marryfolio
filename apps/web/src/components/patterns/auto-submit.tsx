"use client";

import { useEffect, useRef } from "react";

// Selects submit as soon as they change. The search input submits on Enter or on the change event (blur after an edit),
// never while typing: the form is a plain GET, so a submit is a full reload that would drop focus and half-composed IME text.
// Renders a hidden marker so it can find the enclosing form; no markup of its own beyond that.
export function AutoSubmit() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const form = ref.current?.closest("form");
    if (!form) return;
    const onChange = (e: Event) => {
      const el = e.target;
      if (el instanceof HTMLSelectElement || (el instanceof HTMLInputElement && el.type === "search")) form.requestSubmit();
    };
    form.addEventListener("change", onChange);
    return () => form.removeEventListener("change", onChange);
  }, []);
  return <span ref={ref} hidden />;
}
