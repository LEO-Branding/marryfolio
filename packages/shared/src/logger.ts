import pino from "pino";

export function createLogger(opts: {
  version: string;
  sha: string;
  name?: string;
  level?: string;
}) {
  return pino({
    name: opts.name ?? "app",
    base: { version: opts.version, sha: opts.sha },
    level: opts.level ?? "info",
  });
}
export type Logger = ReturnType<typeof createLogger>;
