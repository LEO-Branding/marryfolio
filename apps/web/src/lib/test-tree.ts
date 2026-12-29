import type { ReactElement } from "react";
import { PlanNotice } from "@/components/plan-notice";

export type Element = ReactElement<Record<string, unknown>>;

/** Every element of a server-rendered tree, in any prop, running the plan notice (never the client components). */
export async function elements(node: unknown): Promise<Element[]> {
  if (Array.isArray(node)) return (await Promise.all(node.map(elements))).flat();
  if (typeof node !== "object" || node === null || !("props" in node)) return [];
  const el = node as Element;
  if (el.type === PlanNotice) return elements(await PlanNotice(el.props as Parameters<typeof PlanNotice>[0]));
  return [el, ...(await elements(Object.values(el.props)))];
}

/** Everything the page put in its tree, client component props included; icon components hold cycles. */
export function dump(all: Element[]) {
  const seen = new WeakSet<object>();
  return JSON.stringify(
    all.map((e) => e.props),
    (_key, value: unknown) => {
      if (typeof value !== "object" || value === null) return value;
      if (seen.has(value)) return undefined;
      seen.add(value);
      return value;
    },
  );
}

export const hrefs = (all: Element[]) => all.map((e) => e.props.href).filter((h) => typeof h === "string");
export const has = (all: Element[], type: unknown) => all.some((e) => e.type === type);
