// Pure: used by the client login page. Only a same-origin relative path may be a post-login target.
// The path is resolved the way a browser would, because "/.//host" and "/a/..//host" collapse to
// "//host" (protocol-relative) after dot-segment removal.
export function safeReturnPath(raw: string | null | undefined): string | null {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return null;
  if (/[\u0000-\u001f]/.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw, "http://x.invalid");
  } catch {
    return null;
  }
  if (url.origin !== "http://x.invalid") return null;
  if (url.pathname.startsWith("//") || url.pathname.startsWith("/\\")) return null;
  return url.pathname + url.search + url.hash;
}

// Sign-out may only land on a same-origin path; /login is the safe default.
export function signOutTarget(raw: string | null | undefined): string {
  return safeReturnPath(raw) ?? "/login";
}
