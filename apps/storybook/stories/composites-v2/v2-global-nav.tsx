import { AGENTS_NAV_BADGE_MAX } from "@repo/app/agents/lib/agents-nav-count";
import { WorkspaceMenu } from "@repo/app/settings/v2/components/workspace-menu/workspace-menu";
import { WorkspaceMenuHostAdapterProvider } from "@repo/app/shared/workspace-menu-host/provider";
import { createWebWorkspaceMenuHostAdapterFixture } from "@repo/app/shared/workspace-menu-host/workspace-menu-host-fixtures";
import { Input } from "@repo/design-system/components/ui/input";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarNavLinkItem,
  SidebarProvider,
} from "@repo/design-system/components/ui/sidebar";
import { SidebarCollapsibleSection } from "@repo/design-system/components/ui/sidebar-collapsible-section";
import { SidebarCountBadge } from "@repo/design-system/components/ui/sidebar-count-badge";
import { Link } from "@repo/navigation/link";
import {
  BotIcon,
  CopyCheckIcon,
  FileTextIcon,
  GitBranchIcon,
  HistoryIcon,
  InboxIcon,
  LayoutDashboardIcon,
  type LucideIcon,
  PlusIcon,
  SearchIcon,
  SquareCheckIcon,
  UsersIcon,
} from "lucide-react";
import type { ReactNode } from "react";

type NavItem = {
  title: string;
  href: string;
  icon: LucideIcon;
};

const TOP_LEVEL_ITEMS: NavItem[] = [
  { title: "Dashboard", href: "/dashboard", icon: LayoutDashboardIcon },
  { title: "Inbox", href: "/inbox", icon: InboxIcon },
];

const ARTIFACT_ITEMS: NavItem[] = [
  { title: "Documents", href: "/documents", icon: FileTextIcon },
  { title: "Issues", href: "/issues", icon: SquareCheckIcon },
  { title: "Sessions", href: "/sessions", icon: HistoryIcon },
  { title: "Branches", href: "/branches", icon: GitBranchIcon },
];

const LABS_ITEMS: NavItem[] = [
  { title: "My Tasks", href: "/my-artifacts", icon: CopyCheckIcon },
  { title: "Agents", href: "/agents", icon: BotIcon },
];

const AGENTS_BADGE_SAMPLE_COUNT = 12;

type TeamEntry = {
  name: string;
  href: string;
};

const TEAMS: TeamEntry[] = [
  { name: "ClosedLoop Demo", href: "/teams/closedloop-demo/projects" },
  { name: "ClosedLoop", href: "/teams/closedloop/projects" },
  {
    name: "Platform Engineering",
    href: "/teams/platform-engineering/projects",
  },
];

function isNavItemActive(pathname: string, href: string): boolean {
  return pathname === href || (href !== "/" && pathname.startsWith(`${href}/`));
}

export type NavCounts = Readonly<Partial<Record<string, number>>>;

export type NavItemReplacements = Readonly<
  Partial<Record<string, Pick<NavItem, "href" | "title">>>
>;

function NavItemList({
  items,
  activePath,
  counts = {},
}: {
  items: NavItem[];
  activePath: string;
  counts?: NavCounts;
}) {
  return (
    <SidebarMenu className="gap-0">
      {items.map((item) => (
        <SidebarNavLinkItem
          className="text-sm"
          href={item.href}
          icon={<item.icon />}
          isActive={isNavItemActive(activePath, item.href)}
          key={item.title}
          title={item.title}
          tooltip={item.title}
          trailing={navItemTrailing(item.href, counts)}
        />
      ))}
    </SidebarMenu>
  );
}

function navItemTrailing(href: string, counts: NavCounts) {
  if (href === "/agents") {
    return (
      <SidebarCountBadge
        count={AGENTS_BADGE_SAMPLE_COUNT}
        max={AGENTS_NAV_BADGE_MAX}
      />
    );
  }
  const count = counts[href];
  return count ? <SidebarCountBadge count={count} /> : undefined;
}

export function V2GlobalNav({
  activePath,
  counts,
  replacements = {},
}: {
  activePath: string;
  counts?: NavCounts;
  replacements?: NavItemReplacements;
}) {
  const labsItems = LABS_ITEMS.map((item) => ({
    ...item,
    ...replacements[item.href],
  }));
  return (
    <Sidebar variant="inset">
      <SidebarHeader className="pb-0">
        <SidebarMenu>
          <SidebarMenuItem>
            <WorkspaceMenuHostAdapterProvider
              adapter={createWebWorkspaceMenuHostAdapterFixture()}
            >
              <WorkspaceMenu />
            </WorkspaceMenuHostAdapterProvider>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent className="gap-1 pt-2">
        <SidebarGroup className="p-1">
          <NavItemList
            activePath={activePath}
            counts={counts}
            items={TOP_LEVEL_ITEMS}
          />
        </SidebarGroup>

        <SidebarCollapsibleSection title="Artifacts">
          <NavItemList activePath={activePath} items={ARTIFACT_ITEMS} />
        </SidebarCollapsibleSection>

        <SidebarCollapsibleSection
          action={
            <button
              className="flex h-5 w-5 items-center justify-center rounded-md hover:bg-sidebar-accent"
              type="button"
            >
              <PlusIcon className="h-3.5 w-3.5" />
              <span className="sr-only">Add Team</span>
            </button>
          }
          title="Your Teams"
        >
          <SidebarMenu className="gap-0">
            {TEAMS.map((team) => (
              <SidebarMenuItem key={team.name}>
                <SidebarMenuButton
                  asChild
                  className="text-sm"
                  isActive={isNavItemActive(activePath, team.href)}
                  tooltip={team.name}
                >
                  <Link href={team.href}>
                    <UsersIcon />
                    <span className="truncate">{team.name}</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </SidebarCollapsibleSection>

        <SidebarCollapsibleSection title="Labs">
          <form className="flex items-center px-1 pb-1">
            <div className="relative w-full">
              <SearchIcon
                className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
                size={14}
              />
              <Input
                className="h-8 rounded-full border-input-border bg-transparent py-1.5 pr-3 pl-8 text-xs shadow-none focus-visible:bg-background"
                name="q"
                placeholder="Search"
                type="text"
              />
            </div>
          </form>
          <NavItemList
            activePath={activePath}
            counts={counts}
            items={labsItems}
          />
        </SidebarCollapsibleSection>
      </SidebarContent>
    </Sidebar>
  );
}

export function V2AppFrame({
  activePath,
  children,
  counts,
  replacements,
}: {
  activePath: string;
  children: ReactNode;
  counts?: NavCounts;
  replacements?: NavItemReplacements;
}) {
  return (
    <SidebarProvider>
      <V2GlobalNav
        activePath={activePath}
        counts={counts}
        replacements={replacements}
      />
      <SidebarInset>{children}</SidebarInset>
    </SidebarProvider>
  );
}
