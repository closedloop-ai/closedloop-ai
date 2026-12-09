import { z } from "zod";
import { postgresStorableTextSchema } from "./postgres-text.ts";

export const BulkRankMutationSource = {
  DependencyRank: "dependency_rank",
  ManualBulkReorder: "manual_bulk_reorder",
  Api: "api",
} as const;
export type BulkRankMutationSource =
  (typeof BulkRankMutationSource)[keyof typeof BulkRankMutationSource];

export const BULK_RANK_MAX_ARTIFACTS = 5000;

export const BulkRankConflictReason = {
  PopulationMismatch: "population_mismatch",
  StaleEpoch: "stale_epoch",
} as const;
export type BulkRankConflictReason =
  (typeof BulkRankConflictReason)[keyof typeof BulkRankConflictReason];

export type ProjectRankStateResponse = {
  rankEpoch: string;
  orderedArtifactIds: string[];
};

export type BulkRankArtifactsRequest = {
  orderedArtifactIds: string[];
  expectedRankEpoch: string;
  source: BulkRankMutationSource;
  idempotencyKey: string;
};

export type BulkRankArtifactsResponse = {
  ranked: true;
  rankEpoch: string;
  orderedArtifactIds: string[];
  replayed: boolean;
};

export type BulkRankConflictDetail = {
  reason: BulkRankConflictReason;
  expectedRankEpoch: string;
  actualRankEpoch: string;
  addedArtifactIds: string[];
  removedArtifactIds: string[];
  reparentedArtifactIds: string[];
};

const bulkRankMutationSourceSchema = z.enum([
  BulkRankMutationSource.DependencyRank,
  BulkRankMutationSource.ManualBulkReorder,
  BulkRankMutationSource.Api,
]);

const bulkRankArtifactsShape = {
  orderedArtifactIds: z.array(z.uuid()).max(BULK_RANK_MAX_ARTIFACTS),
  expectedRankEpoch: z.string().min(1).max(128),
  source: bulkRankMutationSourceSchema,
  idempotencyKey: postgresStorableTextSchema(z.string().min(1).max(255)),
} satisfies Record<keyof BulkRankArtifactsRequest, z.ZodTypeAny>;

export const bulkRankArtifactsValidator = z
  .object(bulkRankArtifactsShape)
  .strict()
  .refine(
    (value) =>
      new Set(value.orderedArtifactIds).size ===
      value.orderedArtifactIds.length,
    { message: "orderedArtifactIds must not contain duplicate ids" }
  );
