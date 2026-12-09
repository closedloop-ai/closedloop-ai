import { ShellNavigationRouteId } from "../lib/shell-navigation-contract";

export const RememberedViewRouteCoverage = {
  Declared: "declared",
  Pending: "pending",
  NotAList: "not-a-list",
} as const;
export type RememberedViewRouteCoverage =
  (typeof RememberedViewRouteCoverage)[keyof typeof RememberedViewRouteCoverage];

export const REMEMBERED_VIEW_ROUTE_COVERAGE = {
  [ShellNavigationRouteId.Agents]: RememberedViewRouteCoverage.Declared,
  [ShellNavigationRouteId.Branches]: RememberedViewRouteCoverage.Declared,
  [ShellNavigationRouteId.Dashboard]: RememberedViewRouteCoverage.NotAList,
  [ShellNavigationRouteId.Diagnostics]: RememberedViewRouteCoverage.NotAList,
  [ShellNavigationRouteId.Documents]: RememberedViewRouteCoverage.Declared,
  [ShellNavigationRouteId.Help]: RememberedViewRouteCoverage.NotAList,
  [ShellNavigationRouteId.Inbox]: RememberedViewRouteCoverage.NotAList,
  [ShellNavigationRouteId.Insights]: RememberedViewRouteCoverage.NotAList,
  [ShellNavigationRouteId.Issues]: RememberedViewRouteCoverage.Declared,
  [ShellNavigationRouteId.LostWork]: RememberedViewRouteCoverage.NotAList,
  [ShellNavigationRouteId.MyIssues]: RememberedViewRouteCoverage.NotAList,
  [ShellNavigationRouteId.MyTasks]: RememberedViewRouteCoverage.Declared,
  [ShellNavigationRouteId.Sessions]: RememberedViewRouteCoverage.Declared,
  [ShellNavigationRouteId.Settings]: RememberedViewRouteCoverage.NotAList,
  [ShellNavigationRouteId.TokenCapitalization]:
    RememberedViewRouteCoverage.NotAList,
  [ShellNavigationRouteId.TokenOpsWaste]: RememberedViewRouteCoverage.NotAList,
} as const satisfies Record<
  ShellNavigationRouteId,
  RememberedViewRouteCoverage
>;

export function rememberedViewListRoutes(): readonly ShellNavigationRouteId[] {
  return Object.values(ShellNavigationRouteId).filter(
    (route) =>
      REMEMBERED_VIEW_ROUTE_COVERAGE[route] !==
      RememberedViewRouteCoverage.NotAList
  );
}
