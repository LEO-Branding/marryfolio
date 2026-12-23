import { fileTypeFromBuffer } from "file-type";
import { describe, expect, it } from "vitest";
import { ValidationError } from "../errors.js";
import { MIME_SETS, canonicalMime, sniffMime } from "./mime.js";
import {
  csvBytes,
  docxBytes,
  htmlBytes,
  lateDocxBytes,
  m4aBytes,
  mp3Bytes,
  pdfBytes,
  pngBytes,
  wavBytes,
  webmBytes,
} from "./test-fixtures.js";

const HEAD = 4100;
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

function sniff(
  data: Uint8Array,
  declared: string,
  fileName: string,
  allowed: readonly string[],
  whole?: () => Promise<string | undefined>,
) {
  return sniffMime({ head: data.subarray(0, HEAD), declared, fileName, allowed, whole });
}

async function rejected(p: Promise<string>) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ValidationError);
  expect((err as ValidationError).issues).toEqual([{ path: "file", message: "type_rejected" }]);
}

const ALLOWED_ALL = [...MIME_SETS.documents, ...MIME_SETS.images, ...MIME_SETS.audio, ...MIME_SETS.spreadsheet];

describe("fixtures are detected by file-type", () => {
  const detect = async (b: Uint8Array) => canonicalMime((await fileTypeFromBuffer(b))?.mime ?? "");
  it.each([
    ["pdf", pdfBytes, "application/pdf"],
    ["png", pngBytes, "image/png"],
    ["mp3", mp3Bytes, "audio/mpeg"],
    ["wav", wavBytes, "audio/wav"],
    ["webm", webmBytes, "audio/webm"],
    ["m4a", m4aBytes, "audio/mp4"],
    ["docx", docxBytes, DOCX],
  ])("%s", async (_n, build, mime) => {
    expect(await detect(build())).toBe(mime);
  });

  it("late docx is not recognised from the first 4100 bytes alone", async () => {
    const late = lateDocxBytes();
    expect(late.length).toBeGreaterThan(HEAD);
    expect(await detect(late.subarray(0, HEAD))).not.toBe(DOCX);
    expect(await detect(late)).toBe(DOCX);
  });
});

describe("canonicalMime", () => {
  it("strips parameters, lowercases and applies the family", () => {
    expect(canonicalMime("Audio/WebM; codecs=opus")).toBe("audio/webm");
    expect(canonicalMime("video/webm")).toBe("audio/webm");
    expect(canonicalMime("audio/x-m4a")).toBe("audio/mp4");
    expect(canonicalMime("video/mp4")).toBe("audio/mp4");
    expect(canonicalMime("audio/opus")).toBe("audio/ogg");
    expect(canonicalMime("audio/vnd.wave")).toBe("audio/wav");
    expect(canonicalMime("application/x-cfb")).toBe("application/msword");
    expect(canonicalMime("text/csv")).toBe("text/csv");
  });
});

describe("sniffMime", () => {
  it("accepts pdf declared as pdf", async () => {
    expect(await sniff(pdfBytes(), "application/pdf", "a.pdf", MIME_SETS.documents)).toBe("application/pdf");
  });

  it("rejects html bytes declared as audio/mpeg", async () => {
    await rejected(sniff(htmlBytes(), "audio/mpeg", "a.mp3", MIME_SETS.audio));
  });

  it("rejects a pdf declared as audio, and a type outside the allowed set", async () => {
    await rejected(sniff(pdfBytes(), "audio/mpeg", "a.mp3", ALLOWED_ALL));
    await rejected(sniff(pdfBytes(), "application/pdf", "a.pdf", MIME_SETS.audio));
  });

  it("accepts m4a declared as audio/x-m4a and stores audio/mp4", async () => {
    expect(await sniff(m4aBytes(), "audio/x-m4a", "a.m4a", MIME_SETS.audio)).toBe("audio/mp4");
  });

  it("accepts webm audio declared audio/webm;codecs=opus", async () => {
    expect(await sniff(webmBytes(), "audio/webm;codecs=opus", "a.webm", MIME_SETS.audio)).toBe("audio/webm");
  });

  it("accepts docx", async () => {
    expect(await sniff(docxBytes(), DOCX, "a.docx", MIME_SETS.documents)).toBe(DOCX);
  });

  it("re-runs detection on the whole file when the head is inconclusive", async () => {
    const late = lateDocxBytes();
    const whole = async () => (await fileTypeFromBuffer(late))?.mime;
    expect(await sniff(late, DOCX, "a.docx", MIME_SETS.documents, whole)).toBe(DOCX);
    await rejected(sniff(late, DOCX, "a.docx", MIME_SETS.documents));
  });

  it("accepts csv declared application/vnd.ms-excel with .csv name", async () => {
    expect(await sniff(csvBytes(), "application/vnd.ms-excel", "a.CSV", MIME_SETS.spreadsheet)).toBe("text/csv");
  });

  it("declared octet-stream or empty is no claim", async () => {
    for (const declared of ["application/octet-stream", ""]) {
      expect(await sniff(docxBytes(), declared, "a.docx", MIME_SETS.documents)).toBe(DOCX);
      expect(await sniff(m4aBytes(), declared, "a.m4a", MIME_SETS.audio)).toBe("audio/mp4");
      expect(await sniff(csvBytes(), declared, "a.csv", MIME_SETS.spreadsheet)).toBe("text/csv");
    }
    await rejected(sniff(htmlBytes(), "", "a.mp3", ALLOWED_ALL));
  });

  it("rejects csv with NUL bytes", async () => {
    await rejected(sniff(Uint8Array.from([97, 44, 98, 0, 10]), "text/csv", "a.csv", MIME_SETS.spreadsheet));
  });

  it("rejects csv that is not UTF-8, and tolerates a multibyte char cut at the head boundary", async () => {
    await rejected(sniff(Uint8Array.from([0xff, 0xfe, 0x61]), "text/csv", "a.csv", MIME_SETS.spreadsheet));
    const cut = new Uint8Array(Buffer.from("a".repeat(HEAD - 1) + "ê"));
    expect(await sniff(cut, "text/csv", "a.csv", MIME_SETS.spreadsheet)).toBe("text/csv");
  });

  it("rejects csv when the purpose does not list text/csv", async () => {
    await rejected(sniff(csvBytes(), "text/csv", "a.csv", MIME_SETS.documents));
  });

  it("rejects csv content without a .csv name or with another declared type", async () => {
    await rejected(sniff(csvBytes(), "text/csv", "a.txt", MIME_SETS.spreadsheet));
    await rejected(sniff(csvBytes(), "text/html", "a.csv", MIME_SETS.spreadsheet));
  });

  it("rejects a declared type that disagrees with the sniffed type outside a family", async () => {
    await rejected(sniff(pngBytes(), "image/jpeg", "a.png", MIME_SETS.images));
  });
});
