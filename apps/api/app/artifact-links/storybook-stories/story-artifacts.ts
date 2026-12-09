import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  type StorybookStoryReference,
  StorybookStoryStatus,
  storybookStoryLocatorKey,
} from "@repo/api/src/types/storybook-story-link";
import type { TransactionClient } from "@repo/database";
import { v7 as uuidv7 } from "uuid";
import { bindParameterChunkSize } from "@/app/agent-sessions/service/write-chunking";
import { chunksOf } from "@/lib/chunks-of";

/**
 * ISS-14805: the one find-or-create of the shared STORYBOOK_STORY artifact a
 * reference resolves to, keyed by `(organizationId, storyId, locatorKey)`.
 * Both writers use it: a person linking a document to a story, and session
 * ingest linking a session to a story it referenced.
 *
 * Race-safe without a retry: the detail insert skips a row another writer
 * committed first, the re-read resolves every reference to the winning row,
 * and an artifact minted for a lost identity is dropped in this transaction.
 * A failed write would poison the caller's interactive transaction, which is
 * why nothing here relies on catching P2002.
 *
 * Returns artifact ids keyed by {@link storybookStoryArtifactKey}.
 */
export async function ensureStorybookStoryArtifacts(
  tx: TransactionClient,
  input: {
    organizationId: string;
    createdById: string | null;
    references: readonly StorybookStoryReference[];
  }
): Promise<Map<string, string>> {
  const { organizationId } = input;
  const references = [
    ...new Map(
      input.references.map((reference) => [
        storybookStoryArtifactKey(reference),
        reference,
      ])
    ).values(),
  ].sort((left, right) =>
    storybookStoryArtifactKey(left).localeCompare(
      storybookStoryArtifactKey(right)
    )
  );
  if (references.length === 0) {
    return new Map();
  }
  const artifactIdByKey = await findStoryArtifactIds(
    tx,
    organizationId,
    references
  );
  const missing = references
    .filter(
      (reference) => !artifactIdByKey.has(storybookStoryArtifactKey(reference))
    )
    .map((reference) => ({ reference, artifactId: uuidv7() }));
  if (missing.length === 0) {
    return artifactIdByKey;
  }
  for (const chunk of chunksOf(missing, ARTIFACT_INSERT_CHUNK_SIZE)) {
    await tx.artifact.createMany({
      data: chunk.map(({ reference, artifactId }) => ({
        id: artifactId,
        organizationId,
        type: ArtifactType.StorybookStory,
        name: reference.storyId,
        status: StorybookStoryStatus.Linked,
        createdById: input.createdById,
      })),
    });
  }
  for (const chunk of chunksOf(missing, DETAIL_INSERT_CHUNK_SIZE)) {
    await tx.storybookStoryDetail.createMany({
      data: chunk.map(({ reference, artifactId }) => ({
        artifactId,
        organizationId,
        storyId: reference.storyId,
        branchName: reference.branchName,
        deploymentUrl: reference.deploymentUrl,
        locatorKey: storybookStoryLocatorKey(reference),
      })),
      skipDuplicates: true,
    });
  }
  const settled = await findStoryArtifactIds(
    tx,
    organizationId,
    missing.map(({ reference }) => reference)
  );
  for (const [key, artifactId] of settled) {
    artifactIdByKey.set(key, artifactId);
  }
  const settledIds = new Set(settled.values());
  const orphanedIds = missing
    .map(({ artifactId }) => artifactId)
    .filter((artifactId) => !settledIds.has(artifactId));
  for (const chunk of chunksOf(orphanedIds, ORPHAN_DELETE_CHUNK_SIZE)) {
    await tx.artifact.deleteMany({
      where: { id: { in: chunk }, organizationId },
    });
  }
  return artifactIdByKey;
}

/** The map key {@link ensureStorybookStoryArtifacts} returns ids under. */
export function storybookStoryArtifactKey(
  reference: Pick<
    StorybookStoryReference,
    "storyId" | "branchName" | "deploymentUrl"
  >
): string {
  return JSON.stringify([
    reference.storyId,
    storybookStoryLocatorKey(reference),
  ]);
}

async function findStoryArtifactIds(
  tx: TransactionClient,
  organizationId: string,
  references: readonly StorybookStoryReference[]
): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (const chunk of chunksOf(references, DETAIL_LOOKUP_CHUNK_SIZE)) {
    const rows = await tx.storybookStoryDetail.findMany({
      where: {
        organizationId,
        OR: chunk.map((reference) => ({
          storyId: reference.storyId,
          locatorKey: storybookStoryLocatorKey(reference),
        })),
      },
      select: {
        artifactId: true,
        storyId: true,
        branchName: true,
        deploymentUrl: true,
      },
    });
    for (const row of rows) {
      ids.set(storybookStoryArtifactKey(row), row.artifactId);
    }
  }
  return ids;
}

/**
 * Bind parameters one row costs in a `createMany`: every column in the model,
 * sized against the schema as `internal-branch-target.ts` sizes its inserts.
 */
const ARTIFACT_COLUMN_COUNT = 17;
const DETAIL_COLUMN_COUNT = 7;
const ARTIFACT_INSERT_CHUNK_SIZE = bindParameterChunkSize(
  ARTIFACT_COLUMN_COUNT,
  0
);
const DETAIL_INSERT_CHUNK_SIZE = bindParameterChunkSize(DETAIL_COLUMN_COUNT, 0);
const DETAIL_LOOKUP_CHUNK_SIZE = bindParameterChunkSize(2, 1);
const ORPHAN_DELETE_CHUNK_SIZE = bindParameterChunkSize(1, 1);
