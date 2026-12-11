import { AGENTS_NAV_FLAG_KEY } from "@repo/api/src/types/agents-nav-flag";
import { INBOX_NAV_FLAG_KEY } from "@repo/api/src/types/inbox-nav-flag";
import { MY_ARTIFACTS_NAV_FLAG_KEY } from "@repo/api/src/types/my-artifacts-nav-flag";
import {
  BotIcon,
  CopyCheckIcon,
  FileTextIcon,
  GitBranchIcon,
  HistoryIcon,
  InboxIcon,
  LayoutDashboardIcon,
  type LucideIcon,
  SquareCheckIcon,
} from "lucide-react";
import {
  MY_ARTIFACTS_NAV_LABEL,
  MY_ARTIFACTS_NAV_PATH,
} from "./my-artifacts-nav";
import {
  SHELL_CANONICAL_LANDING_ROUTE_ID,
  ShellNavigationRouteId,
} from "./shell-navigation-contract";

export const PrimaryNavGroup = {
  TopLevel: "topLevel",
  Artifact: "artifact",
} as const;
export type PrimaryNavGroup =
  (typeof PrimaryNavGroup)[keyof typeof PrimaryNavGroup];

export const AGENTS_NAV_PATH = "/agents";

export const ISSUES_NAV_TITLE = "Issues";

export type PrimaryNavDestination = {
  title: string;
  path: string;
  icon: LucideIcon;
  group: PrimaryNavGroup;
  shellRouteId: ShellNavigationRouteId;
  featureFlag?: string;
};

export const PRIMARY_NAV_DESTINATIONS: readonly PrimaryNavDestination[] = [
  {
    title: "Dashboard",
    path: "/dashboard",
    icon: LayoutDashboardIcon,
    group: PrimaryNavGroup.TopLevel,
    shellRouteId: ShellNavigationRouteId.Dashboard,
  },
  {
    title: "Inbox",
    path: "/inbox",
    icon: InboxIcon,
    group: PrimaryNavGroup.TopLevel,
    shellRouteId: ShellNavigationRouteId.Inbox,
    featureFlag: INBOX_NAV_FLAG_KEY,
  },
  {
    title: MY_ARTIFACTS_NAV_LABEL,
    path: MY_ARTIFACTS_NAV_PATH,
    icon: CopyCheckIcon,
    group: PrimaryNavGroup.TopLevel,
    shellRouteId: ShellNavigationRouteId.MyTasks,
    featureFlag: MY_ARTIFACTS_NAV_FLAG_KEY,
  },
  {
    title: "Documents",
    path: "/documents",
    icon: FileTextIcon,
    group: PrimaryNavGroup.Artifact,
    shellRouteId: ShellNavigationRouteId.Documents,
  },
  {
    title: ISSUES_NAV_TITLE,
    path: "/issues",
    icon: SquareCheckIcon,
    group: PrimaryNavGroup.Artifact,
    shellRouteId: ShellNavigationRouteId.Issues,
  },
  {
    title: "Sessions",
    path: "/sessions",
    icon: HistoryIcon,
    group: PrimaryNavGroup.Artifact,
    shellRouteId: ShellNavigationRouteId.Sessions,
  },
  {
    title: "Branches",
    path: "/branches",
    icon: GitBranchIcon,
    group: PrimaryNavGroup.Artifact,
    shellRouteId: ShellNavigationRouteId.Branches,
  },
  {
    title: "Agents",
    path: AGENTS_NAV_PATH,
    icon: BotIcon,
    group: PrimaryNavGroup.Artifact,
    shellRouteId: ShellNavigationRouteId.Agents,
    featureFlag: AGENTS_NAV_FLAG_KEY,
  },
] as const;

export const MOBILE_NAV_MAX_DESTINATIONS = 4;

export const MOBILE_NAV_PHONE_DESTINATION_PATHS: readonly string[] = [
  "/dashboard",
  "/sessions",
  "/branches",
  AGENTS_NAV_PATH,
] as const;

export function resolveMobileNavDestinations(
  flagState: Record<string, boolean>
): PrimaryNavDestination[] {
  const byPath = new Map(
    PRIMARY_NAV_DESTINATIONS.map((destination) => [
      destination.path,
      destination,
    ])
  );
  const resolved: PrimaryNavDestination[] = [];
  for (const path of MOBILE_NAV_PHONE_DESTINATION_PATHS) {
    const destination = byPath.get(path);
    if (!destination) {
      continue;
    }
    if (destination.featureFlag && !flagState[destination.featureFlag]) {
      continue;
    }
    resolved.push(destination);
    if (resolved.length === MOBILE_NAV_MAX_DESTINATIONS) {
      break;
    }
  }
  return resolved;
}

export const WEB_SHELL_ROUTE_HREFS = {
  [ShellNavigationRouteId.Dashboard]: "/dashboard",
  [ShellNavigationRouteId.Sessions]: "/sessions",
  [ShellNavigationRouteId.Branches]: "/branches",
  [ShellNavigationRouteId.Inbox]: "/inbox",
  [ShellNavigationRouteId.MyIssues]: null,
  [ShellNavigationRouteId.Insights]: "/insights",
  [ShellNavigationRouteId.Documents]: "/documents",
  [ShellNavigationRouteId.Issues]: "/issues",
  [ShellNavigationRouteId.Agents]: AGENTS_NAV_PATH,
  [ShellNavigationRouteId.MyTasks]: MY_ARTIFACTS_NAV_PATH,
  [ShellNavigationRouteId.LostWork]: "/insights/lost-work",
  [ShellNavigationRouteId.TokenOpsWaste]: "/insights/tokenops-waste",
  [ShellNavigationRouteId.TokenCapitalization]:
    "/insights/token-capitalization",
  [ShellNavigationRouteId.Diagnostics]: null,
  [ShellNavigationRouteId.Settings]: "/settings",
  [ShellNavigationRouteId.Help]: "/help",
} as const satisfies Record<ShellNavigationRouteId, string | null>;

export const INBOX_NAV_PATH = "/inbox";

export const WEB_CANONICAL_LANDING_HREF =
  WEB_SHELL_ROUTE_HREFS[SHELL_CANONICAL_LANDING_ROUTE_ID];
