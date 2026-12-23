/** RFC 5987 ext-value: encodeURIComponent leaves ' ( ) * alone, which the grammar does not allow. */
export function encodeFilenameStar(name: string): string {
  return encodeURIComponent(name).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

export function attachmentDisposition(name: string): string {
  return `attachment; filename*=UTF-8''${encodeFilenameStar(name)}`;
}

export function inlineDisposition(name: string): string {
  return `inline; filename*=UTF-8''${encodeFilenameStar(name)}`;
}
