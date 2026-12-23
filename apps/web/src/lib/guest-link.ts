/** The guest's personal invitation link; `baseUrl` is `env.BETTER_AUTH_URL`, with or without a trailing slash. */
export function guestLink(baseUrl: string, token: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/g/${token}`;
}
