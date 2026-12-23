import { ROLES, ROLE_LABELS, type Role } from "@app/app-config";
import type { Locale } from "@app/shared/locale";
import { messagesFor } from "@/lib/i18n";

// app-config's ROLE_LABELS (in a protected file) stay the vi source; the web shows `settings.roles` in the UI locale.
messagesFor("vi").settings.roles satisfies Record<Role, string>;

/** Tenant role (memberships.role) in the UI locale; a role the messages do not know shows its config label or id. */
export function roleLabel(role: string, locale: Locale): string {
  const labels: Record<string, string> = messagesFor(locale).settings.roles;
  if (Object.hasOwn(labels, role)) return labels[role]!;
  return (ROLES as readonly string[]).includes(role) ? ROLE_LABELS[role as Role] : role;
}

/** Every role with its label in `locale`, in config order (role pickers). */
export function roleOptions(locale: Locale): { value: Role; label: string }[] {
  return ROLES.map((value) => ({ value, label: roleLabel(value, locale) }));
}
