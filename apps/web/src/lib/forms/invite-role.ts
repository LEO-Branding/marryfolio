// Its own file: settings.ts imports @app/core, which a client component must not pull in.
/** The role the invite form preselects: never the reserved `admin` unless it is the only choice. */
export function defaultInviteRole(roles: readonly { value: string }[]): string | undefined {
  return (roles.find((r) => r.value !== "admin") ?? roles[0])?.value;
}
