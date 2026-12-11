import {
  BatchItemAppliedOutcome,
  type BatchItemResult,
  batchItemAppliedWithOutcome,
} from "@repo/api/src/types/batch-mutation-result";
import { Result, Status } from "@repo/api/src/types/result";
import type { TagEntityType } from "@repo/api/src/types/tag";
import { withDb } from "@repo/database";
import { batchResultsByFound } from "@/lib/batch-mutation-response";
import { reconcileLinkedPullRequestLabelsForArtifacts } from "@/lib/github/artifact-tag-label-reconciliation";
import {
  lockBatchTag,
  lockBatchTagArtifacts,
  type RecordBatchTagReceipt,
} from "./batch-tag-locks";

export const batchApplyTagService = {
  async applyPerItem(
    tagId: string,
    _entityType: typeof TagEntityType.Artifact,
    entityIds: string[],
    organizationId: string,
    recordReceipt?: RecordBatchTagReceipt
  ): Promise<Result<BatchApplyTagPerItemResult>> {
    const uniqueIds = [...new Set(entityIds.map((id) => id.toLowerCase()))];

    const applied = await withDb.tx(
      async (tx): Promise<Result<AppliedTagBatch>> => {
        const tagExists = await lockBatchTag(tx, tagId, organizationId);
        if (!tagExists) {
          return Result.err(Status.NotFound);
        }

        const foundIds = await lockBatchTagArtifacts(
          tx,
          uniqueIds,
          organizationId
        );
        const taggedIds = uniqueIds.filter((id) => foundIds.has(id));

        const newlyTaggedIds: string[] = [];
        if (taggedIds.length > 0) {
          const inserted = await tx.tagArtifact.createManyAndReturn({
            data: taggedIds.map((artifactId) => ({ tagId, artifactId })),
            skipDuplicates: true,
            select: { artifactId: true },
          });
          newlyTaggedIds.push(...inserted.map((row) => row.artifactId));
        }

        await recordReceipt?.(tx, newlyTaggedIds, taggedIds);

        return Result.ok({
          taggedIds,
          newlyTaggedIds,
          results: tagApplyResults(uniqueIds, foundIds, newlyTaggedIds),
        });
      }
    );

    if (!applied.ok) {
      return applied;
    }

    if (applied.value.taggedIds.length > 0) {
      await reconcileLinkedPullRequestLabelsForArtifacts({
        organizationId,
        artifactIds: applied.value.taggedIds,
      });
    }

    return Result.ok({
      results: applied.value.results,
      newlyTaggedIds: applied.value.newlyTaggedIds,
    });
  },
};

export type BatchApplyTagPerItemResult = {
  results: Map<string, BatchItemResult>;
  newlyTaggedIds: string[];
};

type AppliedTagBatch = {
  taggedIds: string[];
  newlyTaggedIds: string[];
  results: Map<string, BatchItemResult>;
};

function tagApplyResults(
  requestedIds: string[],
  foundIds: ReadonlySet<string>,
  newlyTaggedIds: readonly string[]
): Map<string, BatchItemResult> {
  const results = batchResultsByFound(requestedIds, foundIds);
  const addedIds = new Set(newlyTaggedIds);
  for (const id of foundIds) {
    results.set(
      id,
      batchItemAppliedWithOutcome(
        id,
        addedIds.has(id)
          ? BatchItemAppliedOutcome.Added
          : BatchItemAppliedOutcome.AlreadyPresent
      )
    );
  }
  return results;
}
