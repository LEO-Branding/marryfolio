import { ThemeToggle } from "@/components/theme-toggle";
import { LocaleSwitcher } from "@/components/locale-switcher";
import type { Theme } from "@/lib/theme";
import type { NavLink } from "@/lib/nav";
import { PageTitle } from "./page-title";
import { UserMenu } from "./user-menu";
import { WorkspaceSelect } from "./workspace-select";

// The only <header> of the shell; PageHeader renders a <div> so there is exactly one banner landmark.
export function AppHeader({
  appName,
  links,
  tenants,
  activeTenantId,
  theme,
  userName,
  userEmail,
}: {
  appName: string;
  links: NavLink[];
  tenants: { tenantId: string; name: string }[];
  activeTenantId: string;
  theme: Theme;
  userName: string;
  userEmail: string;
}) {
  return (
    <header className="sticky top-0 z-30 flex items-center gap-2 border-b border-border bg-background px-4 py-2 sm:px-6 lg:px-8 print:hidden">
      <div className="font-display min-w-0 truncate text-lg font-semibold lg:hidden">{appName}</div>
      <PageTitle links={links} />
      <div className="ml-auto flex min-w-0 items-center gap-2 sm:gap-3">
        <div className="hidden lg:block">
          <WorkspaceSelect tenants={tenants} activeTenantId={activeTenantId} />
        </div>
        <ThemeToggle current={theme} />
        <LocaleSwitcher compact />
        <UserMenu name={userName} email={userEmail} />
      </div>
    </header>
  );
}
