// Pure: decides what the invite page shows, so the branches are unit-tested (pages are not).
export type InviteViewState = "match" | "wrongAccount" | "anonymous";

export function inviteViewState(signedInEmail: string | null, inviteEmail: string): InviteViewState {
  if (signedInEmail === null) return "anonymous";
  return signedInEmail.toLowerCase() === inviteEmail.toLowerCase() ? "match" : "wrongAccount";
}

// After sign-out the invite page shows the create-account form and a login link; /login would be a dead end
// when the invited email has no account yet.
export function inviteSignOutTarget(token: string): string {
  return `/invite/${encodeURIComponent(token)}`;
}
