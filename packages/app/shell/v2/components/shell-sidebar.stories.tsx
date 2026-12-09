import {
  NavigationActorStanding,
  NavigationCountStatus,
  NavigationDestinationStatus,
  NavigationProjectionStatus,
  type NavigationViewModel,
  toNavigationCount,
} from "@repo/api/src/types/navigation-view-model";
import { SidebarProvider } from "@repo/design-system/components/ui/sidebar";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import type { Meta, StoryObj } from "@storybook/react";
import {
  GitBranchIcon,
  HistoryIcon,
  InboxIcon,
  LayoutDashboardIcon,
} from "lucide-react";
import {
  buildNavigationSectionModel,
  type NavigationSectionInput,
} from "../lib/navigation-section-model";
import { ShellSidebar } from "./shell-sidebar";

const HIERARCHY: readonly NavigationSectionInput[] = [
  {
    id: "primary",
    label: "Primary",
    collapsible: false,
    defaultOpen: true,
    destinations: [
      {
        id: "dashboard",
        label: "Dashboard",
        href: "/dashboard",
        offeredOnHost: true,
      },
    ],
  },
  {
    id: "artifacts",
    label: "Artifacts",
    collapsible: true,
    defaultOpen: true,
    destinations: [
      {
        id: "sessions",
        label: "Sessions",
        href: "/sessions",
        offeredOnHost: true,
      },
      {
        id: "branches",
        label: "Branches",
        href: "/branches",
        offeredOnHost: true,
      },
    ],
  },
  {
    id: "labs",
    label: "Labs",
    collapsible: true,
    defaultOpen: false,
    destinations: [
      { id: "inbox", label: "Inbox", href: "/inbox", offeredOnHost: true },
    ],
  },
];

const ICONS: Record<string, React.ReactNode> = {
  branches: <GitBranchIcon />,
  dashboard: <LayoutDashboardIcon />,
  inbox: <InboxIcon />,
  sessions: <HistoryIcon />,
};

function viewModel(
  overrides: Partial<NavigationViewModel> = {}
): NavigationViewModel {
  return {
    projectionStatus: NavigationProjectionStatus.Ready,
    standing: NavigationActorStanding.Member,
    organizationId: "org_1",
    destinations: {
      dashboard: { status: NavigationDestinationStatus.Ready },
      sessions: {
        status: NavigationDestinationStatus.Ready,
        count: toNavigationCount(3),
      },
      branches: { status: NavigationDestinationStatus.Ready },
      inbox: { status: NavigationDestinationStatus.Ready },
    },
    ...overrides,
  };
}

const meta = {
  title: "Composites v1.0/App Shell/Shell Sidebar",
  component: ShellSidebar,
  tags: ["deprecated", "autodocs"],
  args: {
    activePath: "/dashboard",
    renderIcon: (id: string) => ICONS[id] ?? null,
    sections: buildNavigationSectionModel(HIERARCHY, viewModel()),
  },
  decorators: [
    (Story) => (
      <NavigationProvider
        adapter={
          createMemoryNavigation({ initialPath: "/dashboard", orgSlug: "acme" })
            .adapter
        }
      >
        <SidebarProvider>
          <Story />
        </SidebarProvider>
      </NavigationProvider>
    ),
  ],
} satisfies Meta<typeof ShellSidebar>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Loading: Story = {
  args: {
    sections: buildNavigationSectionModel(
      HIERARCHY,
      viewModel({ projectionStatus: NavigationProjectionStatus.Pending })
    ),
  },
};

export const ProjectionFailed: Story = {
  args: {
    sections: buildNavigationSectionModel(
      HIERARCHY,
      viewModel({ projectionStatus: NavigationProjectionStatus.Error })
    ),
  },
};

export const UnreadableCount: Story = {
  args: {
    sections: buildNavigationSectionModel(
      HIERARCHY,
      viewModel({
        destinations: {
          dashboard: { status: NavigationDestinationStatus.Ready },
          sessions: {
            status: NavigationDestinationStatus.Ready,
            count: { status: NavigationCountStatus.Unavailable },
          },
          branches: { status: NavigationDestinationStatus.Ready },
          inbox: { status: NavigationDestinationStatus.Ready },
        },
      })
    ),
  },
};
