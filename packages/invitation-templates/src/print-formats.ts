// Kept free of imports: codegen reads it before src/generated/templates.ts exists or while it is stale.
/** Print card formats (templates repo docs/CONTRACT.md "Print templates"): flat A5, flat A6, A4 folded to A5, LG2 (236x174 mm, folded at 118 mm), envelope. */
export const PRINT_FORMATS = ["a5", "a6", "a5-fold", "lg2", "envelope"] as const;
export type PrintFormat = (typeof PRINT_FORMATS)[number];
export const isPrintFormat = (v: unknown): v is PrintFormat => (PRINT_FORMATS as readonly unknown[]).includes(v);
