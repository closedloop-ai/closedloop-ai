import { BATCH_MUTATION_ENTITY_LIMIT } from "@repo/api/src/types/batch-mutation-limits";
import { BatchItemAppliedOutcome } from "@repo/api/src/types/batch-mutation-result";
import type { TagBatchMutationResponse } from "@repo/api/src/types/tag-batch-mutation";
import { getFriendlyError } from "../../shared/api/api-error";
import {
  BulkTagMutation,
  type BulkTagMutation as BulkTagMutationValue,
} from "./bulk-tag-mutation";
import {
  artifactIdsOf,
  type BulkTagTarget,
  canonicalizeBulkTagArtifactId,
  resolveBulkTagOutcome,
} from "./bulk-tag-outcome";

export async function performBulkTagMutation({
  targets,
  applyBatch,
  isCurrent,
  operation,
}: {
  targets: readonly BulkTagTarget[];
  applyBatch: (artifactIds: string[]) => Promise<TagBatchMutationResponse>;
  isCurrent: () => boolean;
  operation: BulkTagMutationValue;
}) {
  const byArtifact = groupTagTargets(targets);
  const artifactIds = [...byArtifact.keys()];
  const succeededIds: string[] = [];
  const failedIds: string[] = [];
  const removedIds: string[] = [];
  const notPresentIds: string[] = [];
  const messages = new Set<string>();
  let appliedCount = 0;
  let changedArtifactIds: string[] | undefined = [];
  for (
    let offset = 0;
    offset < artifactIds.length;
    offset += BATCH_MUTATION_ENTITY_LIMIT
  ) {
    if (!isCurrent()) {
      break;
    }
    const chunk = artifactIds.slice(
      offset,
      offset + BATCH_MUTATION_ENTITY_LIMIT
    );
    const chunkTargets = chunk.flatMap((id) => byArtifact.get(id) ?? []);
    try {
      const response = await applyBatch(chunk);
      const result = resolveBulkTagOutcome(chunkTargets, response, operation);
      appliedCount += response.appliedCount ?? result.succeededIds.length;
      const changed = chunkChangedArtifactIds(
        chunkTargets,
        result,
        response,
        operation
      );
      changedArtifactIds = changedArtifactIds &&
        changed && [...changedArtifactIds, ...changed];
      succeededIds.push(...result.succeededIds);
      failedIds.push(...result.failedIds);
      removedIds.push(...result.removedIds);
      notPresentIds.push(...result.notPresentIds);
      for (const message of result.messages) {
        messages.add(message);
      }
    } catch (error) {
      failedIds.push(...chunkTargets.map((target) => target.rowId));
      messages.add(getFriendlyError(error).description);
    }
  }
  return {
    appliedCount,
    changedArtifactIds,
    failedIds,
    messages: [...messages],
    notPresentIds,
    removedIds,
    succeededIds,
  };
}

function chunkChangedArtifactIds(
  chunkTargets: readonly BulkTagTarget[],
  result: { succeededIds: string[]; removedIds: string[] },
  response: TagBatchMutationResponse,
  operation: BulkTagMutationValue
): string[] | undefined {
  if (operation === BulkTagMutation.Remove) {
    return artifactIdsOf(chunkTargets, result.removedIds);
  }
  const applied = artifactIdsOf(chunkTargets, result.succeededIds);
  const outcomes = new Map(
    response.results.map((item) => [
      canonicalizeBulkTagArtifactId(item.id),
      "outcome" in item ? item.outcome : undefined,
    ])
  );
  if (
    applied.every(
      (id) =>
        outcomes.get(id) === BatchItemAppliedOutcome.Added ||
        outcomes.get(id) === BatchItemAppliedOutcome.AlreadyPresent
    )
  ) {
    return applied.filter(
      (id) => outcomes.get(id) === BatchItemAppliedOutcome.Added
    );
  }
  return response.appliedCount === applied.length ? applied : undefined;
}

function groupTagTargets(targets: readonly BulkTagTarget[]) {
  const result = new Map<string, BulkTagTarget[]>();
  for (const target of targets) {
    if (target.canApply && target.artifactId) {
      const artifactId = canonicalizeBulkTagArtifactId(target.artifactId);
      const rows = result.get(artifactId) ?? [];
      rows.push(target);
      result.set(artifactId, rows);
    }
  }
  return result;
}
