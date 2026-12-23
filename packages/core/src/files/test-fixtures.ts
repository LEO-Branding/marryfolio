import { crc32 } from "node:zlib";

// Hand-written byte buffers: no ffmpeg, python or committed binaries. Each builder has a
// file-type detection test (mime.test.ts) so a broken fixture fails loudly.

const ascii = (s: string): number[] => [...Buffer.from(s, "latin1")];
const u16 = (n: number): number[] => [n & 0xff, (n >> 8) & 0xff];
const u32 = (n: number): number[] => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff];
const be32 = (n: number): number[] => [(n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
const zeros = (n: number): number[] => new Array<number>(n).fill(0);
const bytes = (...parts: number[][]): Uint8Array => Uint8Array.from(parts.flat());
const utf8 = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, "utf8"));

export const pdfBytes = (): Uint8Array =>
  bytes(ascii("%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n"));

function pngChunk(type: string, data: number[]): number[] {
  const body = Buffer.from([...ascii(type), ...data]);
  return [...be32(data.length), ...body, ...be32(crc32(body))];
}

export const pngBytes = (): Uint8Array =>
  bytes(
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    pngChunk("IHDR", [...be32(1), ...be32(1), 8, 2, 0, 0, 0]),
    pngChunk("IDAT", [0x78, 0x9c, 0x63, 0x60, 0x60, 0x60, 0x00, 0x00, 0x00, 0x04, 0x00, 0x01]),
    pngChunk("IEND", []),
  );

/** ID3v2 tag (size is syncsafe) covering a padding block, then MPEG-1 Layer III frames. */
export const mp3Bytes = (): Uint8Array => {
  const tagSize = 256;
  const syncsafe = [(tagSize >> 21) & 0x7f, (tagSize >> 14) & 0x7f, (tagSize >> 7) & 0x7f, tagSize & 0x7f];
  const frame = [0xff, 0xfb, 0x90, 0x64, ...zeros(413)];
  return bytes(ascii("ID3"), [4, 0, 0], syncsafe, zeros(tagSize), frame, frame);
};

export const wavBytes = (): Uint8Array =>
  bytes(
    ascii("RIFF"),
    u32(36),
    ascii("WAVE"),
    ascii("fmt "),
    u32(16),
    u16(1),
    u16(1),
    u32(8000),
    u32(16000),
    u16(2),
    u16(16),
    ascii("data"),
    u32(0),
  );

export const webmBytes = (): Uint8Array => {
  const docType = [0x42, 0x82, 0x80 | 4, ...ascii("webm")];
  return bytes([0x1a, 0x45, 0xdf, 0xa3, 0x80 | docType.length], docType, zeros(32));
};

export const m4aBytes = (): Uint8Array =>
  bytes(be32(28), ascii("ftyp"), ascii("M4A "), be32(0), ascii("M4A "), ascii("mp42"), ascii("isom"), zeros(32));

/** A zip whose entries are stored (uncompressed): enough for file-type's OOXML detection. */
export function storedZip(entries: { name: string; data: Uint8Array }[]): Uint8Array {
  const local: number[] = [];
  const central: number[] = [];
  for (const e of entries) {
    const name = ascii(e.name);
    const offset = local.length;
    // version, flags, method, time, date (1980-01-01), crc, sizes, name length, extra length.
    const shared = [
      ...u16(20),
      ...u16(0),
      ...u16(0),
      ...u16(0),
      ...u16(0x21),
      ...u32(crc32(e.data)),
      ...u32(e.data.length),
      ...u32(e.data.length),
      ...u16(name.length),
      ...u16(0),
    ];
    local.push(...u32(0x04034b50), ...shared, ...name, ...e.data);
    // Central header: signature, version made by, the shared fields, comment length, disk, attributes, offset.
    central.push(
      ...u32(0x02014b50),
      ...u16(20),
      ...shared,
      ...u16(0),
      ...u16(0),
      ...u16(0),
      ...u32(0),
      ...u32(offset),
      ...name,
    );
  }
  const end = [
    ...u32(0x06054b50),
    ...u16(0),
    ...u16(0),
    ...u16(entries.length),
    ...u16(entries.length),
    ...u32(central.length),
    ...u32(local.length),
    ...u16(0),
  ];
  return Uint8Array.from([...local, ...central, ...end]);
}

const CONTENT_TYPES =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>';
const RELS =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>';
const DOCUMENT =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>x</w:t></w:r></w:p></w:body></w:document>';

export const docxBytes = (): Uint8Array =>
  storedZip([
    { name: "[Content_Types].xml", data: utf8(CONTENT_TYPES) },
    { name: "_rels/.rels", data: utf8(RELS) },
    { name: "word/document.xml", data: utf8(DOCUMENT) },
  ]);

/** `[Content_Types].xml` sits after the first 4100 bytes, as some producers write it. */
export const lateDocxBytes = (): Uint8Array =>
  storedZip([
    { name: "docProps/padding.bin", data: new Uint8Array(6000) },
    { name: "[Content_Types].xml", data: utf8(CONTENT_TYPES) },
    { name: "_rels/.rels", data: utf8(RELS) },
    { name: "word/document.xml", data: utf8(DOCUMENT) },
  ]);

export const htmlBytes = (): Uint8Array => utf8("<!doctype html><html><script>alert(1)</script></html>");
export const csvBytes = (): Uint8Array => utf8("name,score\nAn,9\nBình,8\n");
