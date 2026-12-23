type Sortable = { displayName: string; furigana: string | null };

const collator = new Intl.Collator("ja");

/** A Japanese list reads in gojuon order of the furigana (the name when none); other markets keep the stored order. */
export function sortGuests<T extends Sortable>(guests: readonly T[], market: string | null): T[] {
  if (market !== "jp") return [...guests];
  // Array.prototype.sort is stable, so guests with the same reading keep their stored order.
  return [...guests].sort((a, b) => collator.compare(a.furigana ?? a.displayName, b.furigana ?? b.displayName));
}
