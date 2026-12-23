// Kept free of file-type so core-module.ts can use it without pulling that dependency into every bundle.
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export const MIME_SETS = {
  documents: ["application/pdf", "application/msword", DOCX],
  images: ["image/png", "image/jpeg", "image/webp"],
  audio: ["audio/mpeg", "audio/mp4", "audio/wav", "audio/webm", "audio/ogg"],
  spreadsheet: [XLSX, "text/csv"],
} as const satisfies Record<string, readonly string[]>;
