# DESIGN.md

Design values of the admin app (`apps/web`), generated from the code. Order of authority: production code, then this file, then
the repo's UI design and responsive rules. Changing this file is a design decision and needs owner approval.

Brand: Marryfolio, navy and pearl. Dark is the default theme. Source files: `apps/web/src/app/globals.css` (tokens, shim, base
styles, print), `apps/web/src/app/layout.tsx` (fonts, theme class), `apps/web/src/lib/contrast.test.ts` (enforced contrast).

## Tokens

Token names follow the shadcn convention. Values are declared once in `globals.css` (`:root` = light, `.dark` = dark) and
exposed to Tailwind through `@theme inline` (`bg-card`, `text-muted-foreground`, ...). Use tokens only in new or rewritten
markup, never raw palette classes.

| Token | Dark (default) | Light |
| --- | --- | --- |
| `background` | `#0D1422` | `#F7F4EE` |
| `card`, `popover` | `#121C2E` | `#FFFFFF` |
| `sidebar` | `#0A101B` | `#EFEAE1` |
| `foreground`, `card-foreground`, `popover-foreground` | `#E7EAF0` | `#0D1422` (`foreground` and both `*-foreground`) |
| `muted-foreground` | `#93A0B8` | `#5B6478` |
| `primary` / `primary-foreground` | `#E9DCC4` / `#0D1422` | `#172236` / `#E9DCC4` |
| `accent-decor` (lines, rings, bars; never small text) | `#D9C7A3` | `#B89B68` |
| `border` (decorative separators) | `#1F2B42` | `#E2DBCF` |
| `input` (form control borders) | `#62739A` | `#8C8577` |
| `ring` (focus) | `#E9DCC4` | `#172236` |
| `success` | `#7FC8A9` | `#1E6B4F` |
| `warning` | `#E8B86B` | `#8A5A00` |
| `destructive` / `destructive-foreground` | `#F08A80` / `#0D1422` | `#B3261E` / `#FFFFFF` |
| `info` | `#8DB4F0` | `#1F4E99` |
| `chart-1` / `chart-2` / `chart-3` (groom side, bride side, both) | `#7FA6E8` / `#E39AB0` / `#C9B27E` | `#2F5BA8` / `#A8456A` / `#7A5F24` |

Remaining shadcn tokens, derived from the values above:

| Token | Dark | Light |
| --- | --- | --- |
| `muted` | `#121C2E` | `#EFEAE1` |
| `secondary`, `accent` | `#1F2B42` | `#E2DBCF` |
| `secondary-foreground`, `accent-foreground` | `#E7EAF0` | `#0D1422` |
| `sidebar-foreground`, `sidebar-accent-foreground` | `#E7EAF0` | `#0D1422` |
| `sidebar-primary` / `sidebar-primary-foreground` | `#E9DCC4` / `#0D1422` | `#172236` / `#E9DCC4` |
| `sidebar-accent`, `sidebar-border` | `#1F2B42` | `#E2DBCF` |
| `sidebar-ring` | `#E9DCC4` | `#172236` |
| `chart-4` / `chart-5` | `#7FC8A9` / `#E8B86B` | `#1E6B4F` / `#8A5A00` |

Radius: `--radius` is `0.5rem`; `rounded-sm/md/lg/xl` are derived from it (-4px, -2px, 0, +4px).

### Contrast (WCAG 2.x ratio)

| Pair | Dark | Light | Rule |
| --- | --- | --- | --- |
| foreground on background | 15.28 | 16.78 | 4.5 |
| foreground on card | 14.15 | 18.42 | 4.5 |
| muted-foreground on background | 6.98 | 5.41 | 4.5 |
| muted-foreground on card | 6.47 | 5.93 | 4.5 |
| muted-foreground on sidebar | 7.22 | 4.95 | 4.5 |
| primary-foreground on primary | 13.59 | 11.76 | 4.5 |
| success / warning / destructive / info on card | 8.72 / 9.34 / 7.03 / 8.06 | 6.42 / 5.93 / 6.54 / 8.05 | 4.5 |
| chart-1 / chart-2 / chart-3 on card | 6.92 / 7.73 / 8.25 | 6.60 / 5.64 / 6.02 | 4.5 (used as badge text) |
| input on card | 3.60 | 3.66 | 3.0 (non-text UI) |
| ring on background | 13.59 | 14.51 | 3.0 |
| accent-decor on card | 10.27 | 2.65 | decorative only, not tested |
| border on card | 1.20 | 1.38 | decorative only, not tested |

Light `accent-decor` and both `border` values fail 3:1, so they may only separate content that is also separated by spacing or
text. Form controls use `input`, never `border`.

## Typography

| Role | vi / Latin | ja (`:lang(ja)`) |
| --- | --- | --- |
| Body, UI (`--font-sans`) | Be Vietnam Pro 400/500/600 | Noto Sans JP 400/500 |
| Headings, big numbers (`--font-display`) | Playfair Display 500/600 | Zen Old Mincho 500 |

- Loaded through `next/font/google` (self-hosted at build time): Latin faces in `app/layout.tsx`, Japanese faces in
  `app/japanese-fonts.tsx`. Latin faces use subsets `latin`,
  `latin-ext`, `vietnamese`. Japanese faces use `preload: false` and subset `latin`; the Google CSS slices them by
  unicode-range, so kana and kanji load on demand. The two Latin variables are put on `<html>`; the Japanese pair
  is set on `:root` by `app/japanese-fonts.tsx`, which `next/dynamic` loads only for `ja` pages.
- `--font-mono` is the system monospace stack (no web font).
- Vietnamese: body `line-height` 1.5, headings (`h1-h3`) 1.2, so stacked diacritics never clip.
- Japanese (`:lang(ja)`): `line-height` 1.7, `line-break: strict`; headings and `.font-display` get
  `font-feature-settings: "palt"`, `word-break: auto-phrase`, `letter-spacing: normal`. No italics.
- Numbers in tables, stats and money use `tabular-nums`.

## Breakpoints

The approved set is exactly Tailwind `sm`, `md`, `lg`. No other breakpoint, no custom media query for width.

| Name | Min width |
| --- | --- |
| `sm` | 640px |
| `md` | 768px |
| `lg` | 1024px |

Mobile first: unprefixed classes are the narrowest layout. Check both sides of a changed breakpoint.

## Scrollbars

Every scroll container uses `scrollbar-width: thin` with a `muted-foreground` thumb on a transparent track (40% at rest, 65% on hover), declared once in `globals.css`. The desktop sidebar (`.scroll-reveal`) hides its thumb until it is hovered or has focus-within; it still scrolls by wheel and keyboard.

## Overview layout

The countdown is a compact band across the full content width, with the days in `font-display` at `lg:text-4xl` (`text-5xl sm:text-6xl` on mobile). Below it the cards sit in one grid: 1 column, `sm:grid-cols-2`, `lg:grid-cols-4`; cards in a row have equal height and the "Xem ..." link is pinned to the bottom.

## Test viewports

Widths to check, never widths to write queries for.

| Width | Represents |
| --- | --- |
| 390px | phone |
| 768px | tablet, the `md` boundary |
| 1440px | desktop |

## Components

UI primitives live in `apps/web/src/components/ui/` (shadcn, style radix-nova, generated by the shadcn CLI; keep them
close to upstream). Product patterns live in `apps/web/src/components/patterns/`.

### Primitives

| Component | Use for |
| --- | --- |
| `Button` | Every action. Variants `default` (primary), `secondary`, `outline`, `ghost`, `destructive`, `link`; sizes `xs`, `sm`, default, `lg`, `icon*`. One `default` per view. |
| `Input`, `Textarea`, `Label` | Form fields. Controls use the `input` token for borders. |
| `Select` | Styled select where the design needs it; a native `<select>` stays where e2e or a GET form depends on it. |
| `Card` | Grouped content on the `card` surface; base of `StatCard`. |
| `Table` | Data tables with the shared row and header styling. |
| `Badge` | Short labels; variants include `success`, `warning`, `destructive`, `info`, `secondary`. |
| `Tabs` | Switching views of the same page. |
| `Dialog`, `Sheet` | Modal content; `Sheet` for side panels and the mobile navigation. |
| `DropdownMenu` | Overflow actions. |
| `Tooltip` | Short hints for icon-only controls; never the only place for essential text. |
| `Avatar` | People and tenant marks. |
| `Separator`, `Skeleton` | Dividers; loading placeholders with the final height (keeps CLS at 0). |

### Patterns

| Pattern | Use for |
| --- | --- |
| `PageHeader` | Page title (`h1`, display font), optional description and count, plus `primary`, `secondary` and `overflow` action slots. Renders a `<div>`: the shell owns the single top-level `<header>`. |
| `StatCard` | A labelled number, optional sub line and optional `ProgressRing`. The label `<p>` is immediately followed by the value `<p>` (e2e relies on it). |
| `ProgressRing` | Circular fraction (0 to 1; NaN renders empty). Accent-decor stroke, draw animation only under `motion-safe`. |
| `Toolbar` | A GET form wrapping filters, so filters stay bookmarkable links. Includes `AutoSubmit` and a `<noscript>` apply button. |
| `AutoSubmit` | Submits the enclosing form on select change. Search input submits on Enter or on change (blur after an edit), never while typing, so focus and IME composition survive. Renders a hidden marker only. |
| `EmptyState` | A list or table with no rows: icon, title, body and an optional action. |
| `StatusBadge` | RSVP, gift and match statuses. Maps status to tone (success, warning, destructive, info, muted) through `toneFor` in `lib/ui-logic.ts`; an unknown status is muted. Always icon plus text, never colour alone. |

Icons come from `lucide-react`, decorative ones with `aria-hidden`.

## Theme

- The cookie `mf-theme` holds `dark` or `light` (1 year, `SameSite=Lax`, path `/`). It is written by the server action
  `setThemeAction` (`src/i18n/theme-action.ts`), called from `ThemeToggle`; anything but those two values is refused with `{ ok: false }`.
- `ThemeToggle` flips the `dark` class and its icon at once (`switchTheme` in `src/lib/theme.ts`); when the action rejects or
  refuses, it puts the previous theme back, so the page never shows a theme the cookie does not hold.
- The root layout reads the cookie on the server and renders `<html class="dark">` unless the value is exactly `light`
  (`parseTheme` in `src/lib/theme.ts`). Missing or unknown means dark: the documented default.
- `globals.css` redefines the `dark` variant to follow the `.dark` class (not the OS) and to never apply in print.
- Print is always light: an `@media print` block re-declares the light token values on `:root` and `.dark`;
  `contrast.test.ts` checks the print block equals the light block.
- The guest routes `/g` and `/i` return template HTML; `globals.css` and the theme never reach them.

## Legacy shim

Older pages still use raw `zinc-*` classes. `globals.css` (in `@theme`, marked "legacy shim") redefines
`--color-zinc-50 .. --color-zinc-950` as a navy-tinted ramp, so those pages look on-brand in both themes. An `@layer base` block
also styles native `table`, `th`, `td`, `input`, `select`, `textarea`, `button`, `h1-h3` and `:focus-visible` from the tokens;
classes on an element still win. Do not use the shim in new or rewritten markup.

Removal, one page family at a time: replace `zinc-*` (and raw `red/green/amber/emerald/blue`) with tokens or status tokens,
and when `rg "zinc-" apps/web/src` is empty delete the ramp from `globals.css`.

## Accessibility

- `SkipLink` is the first focusable element and targets exactly one `<main id="main" tabIndex={-1}>` per page tree.
- Visible focus: `:focus-visible` draws a 2px `ring` outline with 2px offset.
- Status is never colour alone (icon plus text). Coloured text must reach AA on its surface.
- `apps/web/src/lib/contrast.test.ts` enforces, in `:root` and `.dark`: text pairs at 4.5 (the table above, plus
  chart-4/5 on card, secondary, muted, accent, popover, sidebar-foreground, sidebar-primary, sidebar-accent and
  destructive-foreground on their backgrounds) and UI pairs at 3.0 (`input` on card, `ring` on background).
- Exactly one top-level `<header>` and one `<h1>` (in `PageHeader`) per page.
