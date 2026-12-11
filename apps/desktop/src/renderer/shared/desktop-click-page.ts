import { OnboardingAnalyticsPageName as Page } from "@repo/api/src/types/onboarding-analytics";
import { NavId, type RouteMatch } from "../navigation/route-table";

const NAV_PAGES = {
  [NavId.Dashboard]: Page.Dashboard,
  [NavId.Inbox]: Page.Inbox,
  [NavId.Sessions]: Page.Sessions,
  [NavId.Branches]: Page.Branches,
  [NavId.Issues]: Page.Issues,
  [NavId.Documents]: Page.Documents,
  [NavId.Agents]: Page.Agents,
  [NavId.Insights]: Page.Insights,
  [NavId.Diagnostics]: Page.Diagnostics,
  [NavId.Settings]: Page.Settings,
  [NavId.Help]: Page.Help,
} satisfies Record<NavId, Page>;

const DETAIL_PAGES = {
  "session-detail": Page.SessionDetail,
  "branch-detail": Page.BranchDetail,
  "agent-detail": Page.AgentDetail,
  "document-detail": Page.DocumentDetail,
} satisfies Record<
  Exclude<RouteMatch["kind"], "nav" | "project-context">,
  Page
>;

export function pageNameForDesktopRoute(route: RouteMatch | null): Page {
  if (!route) {
    return Page.NotFound;
  }
  if (route.kind === "project-context") {
    if (route.projectId) {
      return Page.ProjectDetail;
    }
    return route.archived ? Page.ArchivedProjects : Page.Projects;
  }
  if (route.kind !== "nav") {
    return DETAIL_PAGES[route.kind];
  }
  return NAV_PAGES[route.navId];
}
