// Form-name helpers shared by the server (schema-form.ts) and the client editor; no imports, so the client bundle
// never pulls the schema package (ajv) in.

/** Hidden input present once per array item, so a row whose inputs are all blank still counts. */
export const ITEM_MARKER = "_item";

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Item indices present under `name` (`name.<i>.…`), ascending; gaps (removed rows) are skipped. */
export function itemIndices(names: Iterable<string>, name: string): number[] {
  const re = new RegExp(`^${escapeRe(name)}\\.(\\d+)\\.`);
  const found = new Set<number>();
  for (const n of names) {
    const m = re.exec(n);
    if (m) found.add(Number(m[1]));
  }
  return [...found].sort((a, b) => a - b);
}
