import { ArtifactDetailTab } from "@repo/api/src/types/artifact-detail-tab";
import { BRANCH_DETAIL_TAB_PARAM } from "@repo/api/src/types/notification-routes";
import type { BranchRowSession } from "@repo/app/branches/lib/branch-row";
import { branchDetailHref, sessionDetailHref } from "../navigation/route-table";

type BranchHrefItem = {
  id: string;
};

export function desktopBranchDetailHref(item: BranchHrefItem): string {
  return branchDetailHref(item.id);
}

export function desktopBranchSessionsHref(item: BranchHrefItem): string {
  return `${branchDetailHref(item.id)}?${BRANCH_DETAIL_TAB_PARAM}=${ArtifactDetailTab.Sessions}`;
}

export function desktopBranchSessionChipHref(
  session: BranchRowSession
): string {
  return sessionDetailHref(session.navigableRef);
}
