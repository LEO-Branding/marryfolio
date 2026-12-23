export type FileStorage = {
  put(key: string, data: AsyncIterable<Uint8Array>): Promise<void>;
  /** `range` is inclusive on both ends, like an HTTP byte range. */
  get(key: string, range?: { start: number; end: number }): Promise<ReadableStream<Uint8Array>>;
  /** Idempotent: removing a missing key is not an error. */
  remove(key: string): Promise<void>;
  /** Local storage only; lets whole-file sniffing read from disk instead of streaming. */
  pathOf?(key: string): string;
};
