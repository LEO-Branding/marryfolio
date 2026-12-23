import { fileTypeFromBuffer } from "file-type";
import { ValidationError } from "../errors.js";
import { MIME_SETS } from "./mime-sets.js";

export { MIME_SETS };

// The first member is what gets stored, so the inline-audio check sees one spelling.
const FAMILIES: readonly (readonly string[])[] = [
  ["application/msword", "application/x-cfb"],
  ["audio/webm", "video/webm"],
  ["audio/mp4", "audio/x-m4a", "video/mp4"],
  ["audio/ogg", "audio/opus"],
  ["audio/wav", "audio/x-wav", "audio/vnd.wave"],
];

const CSV_DECLARED = new Set(["text/csv", "application/vnd.ms-excel", "text/plain", "application/octet-stream", ""]);

export const SNIFF_BYTES = 4100;

export function canonicalMime(m: string): string {
  const base = (m.split(";")[0] ?? "").trim().toLowerCase();
  return FAMILIES.find((f) => f.includes(base))?.[0] ?? base;
}

const reject = () => new ValidationError([{ path: "file", message: "type_rejected" }]);

function looksLikeCsv(head: Uint8Array): boolean {
  if (head.includes(0)) return false;
  try {
    // `stream` tolerates a multibyte character cut by the end of the head.
    new TextDecoder("utf-8", { fatal: true }).decode(head, { stream: true });
    return true;
  } catch {
    return false;
  }
}

/**
 * Decides the stored MIME from the bytes, never from the client's claim. `whole` runs detection on
 * the complete stored file for formats whose marker can sit past the head (OOXML zips, mp3 behind
 * a large ID3 tag).
 */
export async function sniffMime(input: {
  head: Uint8Array;
  declared: string;
  fileName: string;
  allowed: readonly string[];
  whole?: () => Promise<string | undefined>;
}): Promise<string> {
  const allowed = new Set(input.allowed.map(canonicalMime));
  // An empty or octet-stream type is what Windows browsers send for .docx/.m4a/.csv: no claim to compare.
  const declared = canonicalMime(input.declared);
  const hasClaim = declared !== "" && declared !== "application/octet-stream";

  let detected = (await fileTypeFromBuffer(input.head))?.mime;
  if ((detected === undefined || detected === "application/zip") && input.whole) {
    detected = (await input.whole()) ?? detected;
  }

  if (detected !== undefined && detected !== "application/zip") {
    const canon = canonicalMime(detected);
    if (!allowed.has(canon)) throw reject();
    if (hasClaim && declared !== canon) throw reject();
    return canon;
  }

  // Not a binary format we know (a bare zip is not one either): CSV is the only text type accepted.
  const isCsvName = input.fileName.toLowerCase().endsWith(".csv");
  if (allowed.has("text/csv") && isCsvName && CSV_DECLARED.has(declared) && looksLikeCsv(input.head)) {
    return "text/csv";
  }
  throw reject();
}
