import { INVITE_CODE_ALPHABET } from "../invite-code.js";

export type NoteMatch =
  | { kind: "code"; code: string }
  | { kind: "suggested"; code: string; reason: "no_boundary" | "near_code" | "bare_code" }
  | { kind: "ambiguous"; codes: string[] }
  | { kind: "unknown_code"; code: string }
  | { kind: "none" };

// Bank descriptions arrive lowercased, accented, half-width or glued; compare in one canonical form.
export function normalizeNote(note: string): string {
  return note
    .normalize("NFKC")
    .normalize("NFD")
    .replace(/\p{Mn}/gu, "")
    .replace(/[đĐ]/g, "d")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim();
}

function withinOneEdit(a: string, b: string): boolean {
  if (a === b) return false;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

type Resolved = { code: string; rank: number; kind: "exact" | "glued" | "near" | "unknown" };

function resolveToken(t: string, known: ReadonlySet<string>): Resolved | null {
  if (known.has(t)) return { code: t, rank: 0, kind: "exact" };
  let glued: string | null = null;
  for (const c of known) {
    if (t.length > c.length && t.startsWith(c) && (glued === null || c.length > glued.length)) glued = c;
  }
  if (glued) return { code: glued, rank: 1, kind: "glued" };
  const near = [...known].filter((c) => withinOneEdit(t, c));
  // Two candidates one edit away: guessing would risk crediting the wrong guest.
  if (near.length === 1) return { code: near[0]!, rank: 2, kind: "near" };
  if ([...t].every((ch) => INVITE_CODE_ALPHABET.includes(ch))) return { code: t, rank: 3, kind: "unknown" };
  return null;
}

export function matchTransferNote(note: string, knownCodes: ReadonlySet<string>): NoteMatch {
  const text = normalizeNote(note);

  const targets = new Map<string, Resolved>();
  for (const m of text.matchAll(/MUNG ?CUOI ?([A-Z0-9]+)/g)) {
    const r = resolveToken(m[1]!, knownCodes);
    if (!r) continue;
    const prev = targets.get(r.code);
    if (!prev || r.rank < prev.rank) targets.set(r.code, r);
  }

  // A stray word after "MUNGCUOI" ("Mung cuoi Nam ...") can look like an unregistered code; it must not
  // outvote a code that is actually registered.
  if ([...targets.values()].some((r) => r.kind === "exact" || r.kind === "glued")) {
    for (const [code, r] of targets) if (r.kind === "unknown") targets.delete(code);
  }

  if (targets.size >= 2) return { kind: "ambiguous", codes: [...targets.keys()] };
  if (targets.size === 1) {
    const r = [...targets.values()][0]!;
    switch (r.kind) {
      case "exact":
        return { kind: "code", code: r.code };
      case "glued":
        return { kind: "suggested", code: r.code, reason: "no_boundary" };
      case "near":
        return { kind: "suggested", code: r.code, reason: "near_code" };
      case "unknown":
        return { kind: "unknown_code", code: r.code };
    }
  }

  const bare = [...new Set(text.split(" ").filter((w) => knownCodes.has(w)))];
  if (bare.length === 1) return { kind: "suggested", code: bare[0]!, reason: "bare_code" };
  if (bare.length >= 2) return { kind: "ambiguous", codes: bare };
  return { kind: "none" };
}
