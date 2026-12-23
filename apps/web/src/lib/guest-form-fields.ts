export type GuestFormFields = {
  /** "hidden" still posts the stored value: the update action overwrites furigana with whatever is posted. */
  furigana: "input" | "hidden";
  honorificSets: ("vn" | "jp")[];
  hintKey: "honorificHint" | "honorificHintJp";
};

/** What the guest form offers for a market; no market (no wedding yet) offers both sets. */
export function guestFormFields(market: string | null): GuestFormFields {
  if (market === "jp") return { furigana: "input", honorificSets: ["jp"], hintKey: "honorificHintJp" };
  if (market === "vn") return { furigana: "hidden", honorificSets: ["vn"], hintKey: "honorificHint" };
  return { furigana: "input", honorificSets: ["vn", "jp"], hintKey: "honorificHint" };
}
