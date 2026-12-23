export const THEME_COOKIE = "mf-theme";

export type Theme = "dark" | "light";

// Dark is the brand default (DESIGN.md, Theme); only an exact "light" opts out.
export function parseTheme(value: string | undefined): Theme {
  return value === "light" ? "light" : "dark";
}

/**
 * Shows `next` at once, then persists it. When the save rejects or reports a failure the previous theme is shown
 * again, so the page never keeps a theme the `mf-theme` cookie does not hold (the next navigation would snap back).
 * Returns the theme that ends up shown.
 */
export async function switchTheme(input: {
  previous: Theme;
  next: Theme;
  show: (theme: Theme) => void;
  persist: (theme: Theme) => Promise<{ ok: boolean }>;
}): Promise<Theme> {
  input.show(input.next);
  const saved = await input.persist(input.next).then(
    (r) => r.ok,
    () => false,
  );
  if (saved) return input.next;
  input.show(input.previous);
  return input.previous;
}
