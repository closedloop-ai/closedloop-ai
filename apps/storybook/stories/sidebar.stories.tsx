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
  SidebarTrigger,
} from "@repo/design-system/components/ui/sidebar";
import { SidebarCollapsibleSection } from "@repo/design-system/components/ui/sidebar-collapsible-section";
import { SidebarCountBadge } from "@repo/design-system/components/ui/sidebar-count-badge";
import { Link } from "@repo/navigation/link";
import { usePath } from "@repo/navigation/use-path";
import type { Meta, StoryObj } from "@storybook/react";
import {
  BarChart3,
  BotIcon,
  CoinsIcon,
  CopyCheckIcon,
  FileTextIcon,
  GitBranchIcon,
  HistoryIcon,
  InboxIcon,
  LaptopIcon,
  LayoutDashboardIcon,
  type LucideIcon,
  PlusIcon,
  SearchIcon,
  TimerOffIcon,
  UsersIcon,
} from "lucide-react";
import { expect, userEvent, within } from "storybook/test";

const TOGGLE_SIDEBAR_LABEL = "Toggle Sidebar";

type NavItem = {
  title: string;
  href: string;
  icon: LucideIcon;
};

const TOP_LEVEL_ITEMS: NavItem[] = [
  { title: "Dashboard", href: "/dashboard", icon: LayoutDashboardIcon },
];

const ARTIFACT_ITEMS: NavItem[] = [
  { title: "Sessions", href: "/sessions", icon: HistoryIcon },
  { title: "Branches", href: "/branches", icon: GitBranchIcon },
];

const LABS_ITEMS: NavItem[] = [
  { title: "Inbox", href: "/inbox", icon: InboxIcon },
  { title: "My Tasks", href: "/my-artifacts", icon: CopyCheckIcon },
  { title: "Documents", href: "/documents", icon: FileTextIcon },
  { title: "Agents", href: "/agents", icon: BotIcon },
  { title: "Insights", href: "/insights", icon: BarChart3 },
  { title: "Lost work", href: "/insights/lost-work", icon: TimerOffIcon },
  {
    title: "TokenOps waste",
    href: "/insights/tokenops-waste",
    icon: CoinsIcon,
  },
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

function NavItemList({
  items,
  activePath,
}: {
  items: NavItem[];
  activePath: string;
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
          trailing={
            item.href === "/agents" ? (
              <SidebarCountBadge
                count={AGENTS_BADGE_SAMPLE_COUNT}
                max={AGENTS_NAV_BADGE_MAX}
              />
            ) : undefined
          }
        />
      ))}
    </SidebarMenu>
  );
}

function GlobalNavDemo() {
  const pathname = usePath();
  const activePath = pathname === "/" ? "/sessions" : pathname;

  return (
    <SidebarProvider>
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
            <NavItemList activePath={activePath} items={TOP_LEVEL_ITEMS} />
          </SidebarGroup>

          <SidebarCollapsibleSection title="Artifacts">
            <NavItemList activePath={activePath} items={ARTIFACT_ITEMS} />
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
            <NavItemList activePath={activePath} items={LABS_ITEMS} />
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
        </SidebarContent>
      </Sidebar>
      <SidebarInset>
        <header className="flex h-12 shrink-0 items-center gap-2 border-b px-4">
          <SidebarTrigger className="-ml-1" />
          <span className="text-muted-foreground text-sm">Sessions</span>
        </header>
        <div className="flex flex-1 flex-col gap-4 p-4">
          <div className="grid auto-rows-min gap-4 md:grid-cols-3">
            <div className="aspect-video rounded-xl bg-muted/50" />
            <div className="aspect-video rounded-xl bg-muted/50" />
            <div className="aspect-video rounded-xl bg-muted/50" />
          </div>
          <div className="min-h-0 flex-1 rounded-xl bg-muted/50" />
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}

const meta: Meta<typeof Sidebar> = {
  title: "Composites v1.0/Navigation/Sidebar",
  component: Sidebar,
  tags: ["deprecated", "autodocs"],
  parameters: {
    layout: "fullscreen",
  },
};
export default meta;

type Story = StoryObj<typeof Sidebar>;

export const MenuButtonSizesAndVariants: Story = {
  tags: ["!manifest"],
  render: () => (
    <SidebarProvider>
      <Sidebar className="static! h-auto min-h-0" collapsible="none">
        <SidebarContent className="gap-4 p-2">
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton size="sm" tooltip="Small, default variant">
                <LaptopIcon />
                <span>Small, default variant</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton tooltip="Default size, default variant">
                <LaptopIcon />
                <span>Default size, default variant</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton size="lg" tooltip="Large, default variant">
                <LaptopIcon />
                <span>Large, default variant</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton
                size="sm"
                tooltip="Small, outline variant"
                variant="outline"
              >
                <LaptopIcon />
                <span>Small, outline variant</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton
                tooltip="Default size, outline variant"
                variant="outline"
              >
                <LaptopIcon />
                <span>Default size, outline variant</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton
                size="lg"
                tooltip="Large, outline variant"
                variant="outline"
              >
                <LaptopIcon />
                <span>Large, outline variant</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarContent>
      </Sidebar>
    </SidebarProvider>
  ),
  parameters: { controls: { disable: true } },
};

export const GlobalNav: Story = {
  render: () => <GlobalNavDemo />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(sidebarRoot(canvasElement)).toHaveAttribute(
      "data-state",
      "expanded"
    );

    await userEvent.click(
      canvas.getByRole("button", { name: TOGGLE_SIDEBAR_LABEL })
    );
    await expect(sidebarRoot(canvasElement)).toHaveAttribute(
      "data-state",
      "collapsed"
    );

    await userEvent.click(
      canvas.getByRole("button", { name: TOGGLE_SIDEBAR_LABEL })
    );
    await expect(sidebarRoot(canvasElement)).toHaveAttribute(
      "data-state",
      "expanded"
    );

    const dashboard = canvas.getByRole("link", { name: "Dashboard" });
    await expect(dashboard).toHaveAttribute("href", "/dashboard");

    const inbox = canvas.getByRole("link", { name: "Inbox" });
    canvas.getByPlaceholderText("Search").focus();
    await userEvent.tab();
    await expect(inbox).toHaveFocus();
  },
};

function sidebarRoot(canvasElement: HTMLElement): Element {
  const root = canvasElement.querySelector('[data-slot="sidebar"]');
  if (root === null) {
    throw new Error("sidebar root did not render");
  }
  return root;
}
