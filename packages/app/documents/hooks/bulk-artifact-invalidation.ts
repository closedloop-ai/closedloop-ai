import type { QueryClient } from "@tanstack/react-query";
import { agentSessionKeys } from "../../agents/hooks/agent-session-keys";
import { branchRowQueryKeys } from "../../branches/hooks/branch-query-keys";
import { projectKeys } from "../../projects/hooks/project-keys";
import { projectTreeKeys } from "../../projects/hooks/project-tree-keys";
import { projectArtifactBoardPageKeys } from "../../projects/hooks/use-project-artifact-board-page";
import { artifactFavoriteKeys } from "./artifact-favorite-keys";
import { documentKeys } from "./document-keys";
import {
  artifactLinkKeys,
  invalidateArtifactLinkQueries,
} from "./use-artifact-links";

export type BulkArtifactReceipt = {
  readonly committedIds: readonly string[];
};

export type BulkArtifactInvalidationOptions = {
  readonly allLinkViews?: boolean;
};

const ARTIFACT_VIEW_FAMILIES = {
  documents: documentKeys.all,
  documentSummaries: documentKeys.summaries(),
  projects: projectKeys.all,
  projectTree: projectTreeKeys.all,
  projectBoardPages: projectArtifactBoardPageKeys.all,
  branchLists: branchRowQueryKeys.lists,
  branchDetails: branchRowQueryKeys.details,
  sessionLists: agentSessionKeys.lists(),
  sessionPageData: agentSessionKeys.pageDataRoot(),
  sessionDetails: agentSessionKeys.details(),
  sessionAnalytics: agentSessionKeys.analyticsRoot(),
  sessionUsage: agentSessionKeys.usages(),
  favorites: artifactFavoriteKeys.all,
} as const satisfies Record<string, readonly unknown[]>;

type ArtifactViewFamily = keyof typeof ARTIFACT_VIEW_FAMILIES;

const MOVED_BY_TAG_WRITE: Record<ArtifactViewFamily, boolean> = {
  documents: true,
  documentSummaries: false,
  projects: true,
  projectTree: true,
  projectBoardPages: true,
  branchLists: true,
  branchDetails: true,
  sessionLists: true,
  sessionPageData: true,
  sessionDetails: true,
  sessionAnalytics: false,
  sessionUsage: false,
  favorites: false,
};

type TagWriteRefreshQueue = {
  active: Promise<void>;
  trailing: Promise<void> | null;
};

const tagWriteRefreshQueues = new WeakMap<QueryClient, TagWriteRefreshQueue>();

async function invalidateArtifactViewFamilies(
  queryClient: QueryClient
): Promise<void> {
  await Promise.all(invalidateMovedFamilies(queryClient, MOVED_BY_BULK_WRITE));
}

export function invalidateTagWriteViewFamilies(queryClient: QueryClient): void {
  refreshTagWriteViewFamilies(queryClient);
}

export function refreshTagWriteViewFamilies(
  queryClient: QueryClient
): Promise<void> {
  const queue = tagWriteRefreshQueues.get(queryClient);
  if (!queue) {
    const active = Promise.all(
      invalidateMovedFamilies(queryClient, MOVED_BY_TAG_WRITE)
    ).then(() => undefined);
    const nextQueue: TagWriteRefreshQueue = { active, trailing: null };
    tagWriteRefreshQueues.set(queryClient, nextQueue);
    return settleTagWriteRefresh(queryClient, nextQueue, active);
  }
  if (queue.trailing) {
    return queue.trailing;
  }

  const trailing = queue.active
    .catch(() => undefined)
    .then(() => {
      queue.active = trailing;
      queue.trailing = null;
      return Promise.all(
        invalidateMovedFamilies(queryClient, MOVED_BY_TAG_WRITE)
      ).then(() => undefined);
    });
  queue.trailing = trailing;
  return settleTagWriteRefresh(queryClient, queue, trailing);
}

export function invalidateFavoriteWriteViewFamilies(
  queryClient: QueryClient
): void {
  invalidateMovedFamilies(queryClient, MOVED_BY_FAVORITE_WRITE);
}

export function invalidateDocumentCustomFieldWriteViewFamilies(
  queryClient: QueryClient
): void {
  invalidateMovedFamilies(queryClient, MOVED_BY_DOCUMENT_CUSTOM_FIELD_WRITE);
}

export async function invalidateForBulkArtifactMutation(
  queryClient: QueryClient,
  receipt: BulkArtifactReceipt,
  options?: BulkArtifactInvalidationOptions
): Promise<void> {
  if (receipt.committedIds.length === 0) {
    return;
  }

  const pending = [invalidateArtifactViewFamilies(queryClient)];

  if (options?.allLinkViews) {
    pending.push(
      queryClient.invalidateQueries({ queryKey: artifactLinkKeys.all })
    );
    await Promise.all(pending);
    return;
  }

  for (const artifactId of receipt.committedIds) {
    pending.push(invalidateArtifactLinkQueries(queryClient, artifactId));
  }
  pending.push(
    queryClient.invalidateQueries({
      queryKey: artifactLinkKeys.linkedBranches(),
    })
  );
  await Promise.all(pending);
}

export function bulkReceiptFromCommittedIds(
  committedIds: readonly string[]
): BulkArtifactReceipt {
  return { committedIds };
}

async function settleTagWriteRefresh(
  queryClient: QueryClient,
  queue: TagWriteRefreshQueue,
  refresh: Promise<void>
): Promise<void> {
  try {
    await refresh;
  } finally {
    if (queue.active === refresh && queue.trailing === null) {
      tagWriteRefreshQueues.delete(queryClient);
    }
  }
}

function invalidateMovedFamilies(
  queryClient: QueryClient,
  moved: Record<ArtifactViewFamily, boolean>
): Promise<void>[] {
  return Object.entries(ARTIFACT_VIEW_FAMILIES).flatMap(([family, queryKey]) =>
    moved[family as ArtifactViewFamily]
      ? [queryClient.invalidateQueries({ queryKey })]
      : []
  );
}

const MOVED_BY_BULK_WRITE: Record<ArtifactViewFamily, boolean> = {
  documents: true,
  documentSummaries: false,
  projects: true,
  projectTree: true,
  projectBoardPages: true,
  branchLists: true,
  branchDetails: true,
  sessionLists: true,
  sessionPageData: true,
  sessionDetails: true,
  sessionAnalytics: true,
  sessionUsage: true,
  favorites: true,
};

const MOVED_BY_FAVORITE_WRITE: Record<ArtifactViewFamily, boolean> = {
  documents: false,
  documentSummaries: true,
  projects: false,
  projectTree: true,
  projectBoardPages: true,
  branchLists: false,
  branchDetails: false,
  sessionLists: false,
  sessionPageData: false,
  sessionDetails: false,
  sessionAnalytics: false,
  sessionUsage: false,
  favorites: true,
};

const MOVED_BY_DOCUMENT_CUSTOM_FIELD_WRITE: Record<
  ArtifactViewFamily,
  boolean
> = {
  ...MOVED_BY_FAVORITE_WRITE,
  favorites: false,
  projectTree: false,
  projectBoardPages: true,
};
