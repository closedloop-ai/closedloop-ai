import { BranchStatus } from "@repo/api/src/types/branch";
import { withDb } from "@repo/database";
import { persistBranchFileChangeCache } from "@/app/branches/file-cache-service";
import type { PublicationWorld } from "./verified-publication.test-fixtures";

export const PULL_REQUEST_AND_CHANGES_ENQUEUE_MIGRATION =
  "20261129120000_iss14584_stored_value_pull_request_and_changes_v2";
export const HEAD_SHA = "1".repeat(40);
export const MOVED_HEAD_SHA = "2".repeat(40);
export const TWO_FILES: readonly FileLines[] = [
  [4, 1],
  [6, 0],
];

export type FileLines = readonly [additions: number, deletions: number];

export type PullRequestAndChangesRow = readonly [
  listPullRequestDetailId: string | null,
  associatedPullRequestCount: number,
  listPullRequestObserved: boolean,
  listStatus: string,
  locAdditions: number | null,
  locDeletions: number | null,
  locFilesChanged: number | null,
  locCacheAdditions: number | null,
  locCacheDeletions: number | null,
  fileChangeRawTotal: number | null,
];

export function storedRow(
  fields: {
    pullRequestId?: string;
    associated?: number;
    observed?: boolean;
    status?: BranchStatus;
    loc?: readonly [number | null, number | null, number | null];
    cache?: readonly [number | null, number | null];
    rawTotal?: number;
  } = {}
): PullRequestAndChangesRow {
  return [
    fields.pullRequestId ?? null,
    fields.associated ?? 0,
    fields.observed ?? false,
    fields.status ?? (fields.observed ? BranchStatus.Open : BranchStatus.Draft),
    ...(fields.loc ?? ([null, null, null] as const)),
    ...(fields.cache ?? ([null, null] as const)),
    fields.rawTotal ?? null,
  ];
}

export function selectedRow(pullRequestId: string): PullRequestAndChangesRow {
  return storedRow({ pullRequestId, associated: 1, observed: true });
}

export async function setHeadSha(
  branchId: string,
  headSha: string
): Promise<void> {
  await withDb((db) =>
    db.branchDetail.update({
      where: { artifactId: branchId },
      data: { headSha },
      select: { artifactId: true },
    })
  );
}

export async function persistFileCache(
  world: PublicationWorld,
  branchId: string,
  headSha: string,
  files: readonly FileLines[],
  capped = false
): Promise<void> {
  await persistBranchFileChangeCache({
    organizationId: world.organizationId,
    branchArtifactId: branchId,
    headSha,
    files: files.map(([additions, deletions], index) => ({
      filename: `src/iss13964-${index}.ts`,
      status: "modified",
      additions,
      deletions,
      changes: additions + deletions,
    })),
    capped,
    maxFileChanges: files.length + 1,
  });
}
