import type { ProjectWithDetails } from "@repo/api/src/types/project";
import type { ProjectTreeDetailsResponse } from "@repo/api/src/types/project-tree";
import type { ProjectTreeRootOrder } from "@repo/api/src/types/project-tree-root-order";
import type { PagedListWalk } from "@repo/app/shared/lib/paged-list-source";
import type { ReactNode } from "react";
import type { ProjectTab } from "../lib/project-detail-tab-remembered-view";

type ProjectArtifactListTab = Exclude<ProjectTab, "overview">;

export type ProjectArtifactReadScope = {
  tab: ProjectArtifactListTab;
  key: string;
  layout: "list" | "board";
  rootOrder?: ProjectTreeRootOrder;
};

export type ProjectArtifactListProps = {
  project: ProjectWithDetails;
  teamId: string;
  tree: ProjectTreeDetailsResponse | undefined;
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  onRefresh: () => Promise<ProjectTreeDetailsResponse | undefined>;
  onRequestCreate: () => void;
  hasMoreRootPages?: boolean;
  isLoadingMoreRootPages?: boolean;
  loadMoreRootPages?: () => void;
  loadMoreRootPagesFailed?: boolean;
  rootContinuation?: Pick<
    PagedListWalk<never>,
    | "hasData"
    | "hasMore"
    | "isError"
    | "isFetching"
    | "isFetchingNextPage"
    | "isLoading"
    | "loadedVersion"
    | "loadMore"
    | "refetch"
  > & {
    scope: string;
    onScopeChange: (scope: ProjectArtifactReadScope) => void;
  };
  category?: ProjectArtifactListTab;

  tabs?: ReactNode;
};
