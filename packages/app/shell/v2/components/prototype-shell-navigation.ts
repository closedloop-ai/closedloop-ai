import {
  NavigationActorStanding,
  NavigationDestinationStatus,
  NavigationProjectionStatus,
  type NavigationViewModel,
} from "@repo/api/src/types/navigation-view-model";
import {
  BarChart3Icon,
  GitBranchIcon,
  HistoryIcon,
  LayoutDashboardIcon,
  type LucideIcon,
  SettingsIcon,
} from "lucide-react";
import {
  buildNavigationSectionModel,
  type NavigationSectionInput,
  type NavigationSectionModel,
} from "../lib/navigation-section-model";

const PROTOTYPE_SHELL_HIERARCHY = [
  {
    collapsible: false,
    defaultOpen: true,
    destinations: [
      {
        href: "/dashboard",
        id: "dashboard",
        label: "Dashboard",
        offeredOnHost: true,
      },
    ],
    id: "primary",
    label: "Primary",
  },
  {
    collapsible: true,
    defaultOpen: true,
    destinations: [
      {
        href: "/sessions",
        id: "sessions",
        label: "Sessions",
        offeredOnHost: true,
      },
      {
        href: "/branches",
        id: "branches",
        label: "Branches",
        offeredOnHost: true,
      },
    ],
    id: "artifacts",
    label: "Artifacts",
  },
  {
    collapsible: true,
    defaultOpen: true,
    destinations: [
      {
        href: "/insights",
        id: "insights",
        label: "Insights",
        offeredOnHost: true,
      },
    ],
    id: "workspace",
    label: "Workspace",
  },
  {
    collapsible: false,
    defaultOpen: true,
    destinations: [
      {
        href: "/settings",
        id: "settings",
        label: "Settings",
        offeredOnHost: true,
      },
    ],
    id: "settings",
    label: "Settings",
  },
] as const satisfies readonly NavigationSectionInput[];

function readyNavigationViewModel(): NavigationViewModel {
  const destinationIds = PROTOTYPE_SHELL_HIERARCHY.flatMap(
    (section) =>
      section.destinations?.map((destination) => destination.id) ?? []
  );
  const destinations: NavigationViewModel["destinations"] = Object.fromEntries(
    destinationIds.map((id) => [
      id,
      { status: NavigationDestinationStatus.Ready },
    ])
  );
  return {
    destinations,
    organizationId: "org-prototype",
    projectionStatus: NavigationProjectionStatus.Ready,
    standing: NavigationActorStanding.Member,
  };
}

export const PROTOTYPE_SHELL_NAVIGATION_SECTIONS: readonly NavigationSectionModel[] =
  buildNavigationSectionModel(
    PROTOTYPE_SHELL_HIERARCHY,
    readyNavigationViewModel()
  );

export type PrototypeShellDestinationId = NonNullable<
  (typeof PROTOTYPE_SHELL_HIERARCHY)[number]["destinations"]
>[number]["id"];

export const PROTOTYPE_SHELL_NAVIGATION_ICONS: Record<
  PrototypeShellDestinationId,
  LucideIcon
> = {
  branches: GitBranchIcon,
  dashboard: LayoutDashboardIcon,
  insights: BarChart3Icon,
  sessions: HistoryIcon,
  settings: SettingsIcon,
};
