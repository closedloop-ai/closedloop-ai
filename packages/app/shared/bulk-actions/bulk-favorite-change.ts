import {
  ArtifactBulkAction,
  type ArtifactBulkKind,
} from "@repo/api/src/types/artifact-bulk-action";
import { batchMutationSelectionOutcome } from "./batch-mutation-selection";
import {
  type ArtifactBulkHost,
  executeSharedArtifactBulkAction,
} from "./registry";

export type BulkFavoriteOutcome = {
  succeededIds: readonly string[];
  failedIds: readonly string[];
};

// biome-ignore lint/suspicious/noConfusingVoidType: see above — "reported nothing" is a real member of this contract.
export type BulkFavoriteReport = BulkFavoriteOutcome | void;

export type BulkFavoriteController<Row extends { id: string }> = {
  favoriteIds: ReadonlySet<string>;
  isUnavailable?: boolean;
  onBulkChange?: (
    rows: readonly Row[],
    favorited: boolean
  ) => Promise<BulkFavoriteReport> | BulkFavoriteReport;
};

export async function executeBulkFavoriteChange<Row extends { id: string }>({
  artifactIdOf,
  favorited,
  kind,
  onApplied,
  post,
  rows,
}: {
  artifactIdOf: (row: Row) => string;
  favorited: boolean;
  kind: ArtifactBulkKind;
  onApplied: (artifactIds: readonly string[]) => void;
  post: ArtifactBulkHost["post"];
  rows: readonly Row[];
}): Promise<BulkFavoriteOutcome> {
  const artifactIds = rows.map(artifactIdOf);
  const execution = await executeSharedArtifactBulkAction(
    { post },
    ArtifactBulkAction.ChangeFavorite,
    artifactIds.map((id) => ({ id, kind })),
    favorited
  );
  const { appliedIds } = batchMutationSelectionOutcome(
    execution.results,
    artifactIds
  );
  onApplied(appliedIds);
  const applied = new Set(appliedIds);
  return {
    succeededIds: rows
      .filter((row) => applied.has(artifactIdOf(row)))
      .map((row) => row.id),
    failedIds: rows
      .filter((row) => !applied.has(artifactIdOf(row)))
      .map((row) => row.id),
  };
}
