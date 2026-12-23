export type SendFn = (chatId: string, text: string) => Promise<void>;

export class TelegramError extends Error {
  readonly status: number | null;
  readonly description: string | null;
  constructor(status: number | null, description: string | null) {
    super(
      `telegram send failed${status === null ? "" : ` (HTTP ${status})`}${description ? `: ${description}` : ""}`,
    );
    this.name = "TelegramError";
    this.status = status;
    this.description = description;
  }
}

const TELEGRAM_TIMEOUT_MS = 15_000;

export function createTelegramSender(opts: { botToken: string; fetch?: typeof fetch }): SendFn {
  const doFetch = opts.fetch ?? fetch;
  // The token sits in the URL, so nothing from fetch (whose errors can echo the URL) is passed on.
  const url = `https://api.telegram.org/bot${opts.botToken}/sendMessage`;
  return async (chatId, text) => {
    let res: Response;
    try {
      res = await doFetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
        // A hung connection would otherwise block the whole job run; the abort lands in the catch below.
        signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
      });
    } catch {
      throw new TelegramError(null, "network error");
    }
    const body = await res.json().then(
      (v: unknown) =>
        typeof v === "object" && v !== null ? (v as { ok?: unknown; description?: unknown }) : null,
      () => null,
    );
    if (res.ok && body?.ok === true) return;
    const description = typeof body?.description === "string" ? body.description : null;
    throw new TelegramError(res.status, description);
  };
}

export async function sendLong(send: SendFn, chatId: string, text: string): Promise<void> {
  for (const part of splitMessage(text)) await send(chatId, part);
}

export const TELEGRAM_LIMIT = 4096;

/** Packs whole lines up to `limit` UTF-16 units; hard-splits a single longer line. Never returns an empty part. */
export function splitMessage(text: string, limit: number = TELEGRAM_LIMIT): string[] {
  if (!Number.isInteger(limit) || limit <= 0)
    throw new RangeError(`limit must be a positive integer: ${limit}`);
  const parts: string[] = [];
  let cur: string | null = null;
  const flush = () => {
    if (cur !== null && cur.length > 0) parts.push(cur);
    cur = null;
  };
  for (const line of text.split("\n")) {
    if (line.length > limit) {
      flush();
      for (let i = 0; i < line.length; i += limit) parts.push(line.slice(i, i + limit));
      continue;
    }
    if (cur === null) cur = line;
    else if (cur.length + 1 + line.length <= limit) cur += "\n" + line;
    else {
      flush();
      cur = line;
    }
  }
  flush();
  return parts;
}
