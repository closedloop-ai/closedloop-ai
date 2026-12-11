import { z } from "zod";
import { InsightsScope } from "./insights.ts";

export const SessionMeshImpactMetric = {
  Messages: "messages",
  Collisions: "collisions",
  AvoidedWorkIncidents: "avoidedWorkIncidents",
  EstimatedAvoidedTokens: "estimatedAvoidedTokens",
  EstimatedAvoidedCostUsd: "estimatedAvoidedCostUsd",
  ReportedConflictsResolved: "reportedConflictsResolved",
  TargetConflictEpisodes: "targetConflictEpisodes",
  EstimatedConflictsPrevented: "estimatedConflictsPrevented",
  EstimatedTimeSavedMinutes: "estimatedTimeSavedMinutes",
} as const;
export type SessionMeshImpactMetric =
  (typeof SessionMeshImpactMetric)[keyof typeof SessionMeshImpactMetric];

export const SessionMeshImpactCoverage = {
  Complete: "complete",
  Partial: "partial",
  Sampled: "sampled",
  Unavailable: "unavailable",
} as const;
export type SessionMeshImpactCoverage =
  (typeof SessionMeshImpactCoverage)[keyof typeof SessionMeshImpactCoverage];

export const SessionMeshImpactMethod = {
  ObservedEvents: "mesh-impact-v1",
  SampledProviderEpisodeStarts: "sampled-provider-episode-starts-v1",
  StopDeliveryProvenAllocation: "stop-delivery-proven-allocation-v1",
  RecipientAttributedTime: "recipient-attributed-time-v1",
} as const;

export const sessionMeshImpactMeasurementValidator = z
  .object({
    value: z.number().finite().nonnegative().nullable(),
    observations: z.number().int().nonnegative().safe(),
    completeObservations: z.number().int().nonnegative().safe(),
    coverageFrom: z.string().datetime().nullable().optional(),
    method: z.string().optional(),
    coverage: z.enum(SessionMeshImpactCoverage).optional().catch(undefined),
  })
  .refine(
    (measurement) =>
      measurement.completeObservations <= measurement.observations,
    {
      message: "Complete observations cannot exceed observations",
    }
  );

const sessionMeshImpactCountMeasurementValidator =
  sessionMeshImpactMeasurementValidator.safeExtend({
    value: z.number().int().nonnegative().safe().nullable(),
  });

export const sessionMeshImpactSummaryValidator = z.object({
  scope: z.object({
    kind: z.union([z.literal(InsightsScope.Me), z.literal(InsightsScope.Org)]),
    userId: z.string().optional(),
  }),
  window: z.object({ from: z.string().datetime(), to: z.string().datetime() }),
  updatedAt: z.string().datetime().nullable(),
  stale: z.boolean(),
  coverageFrom: z.string().datetime().nullable(),
  metrics: z.object({
    messages: sessionMeshImpactCountMeasurementValidator,
    collisions: sessionMeshImpactCountMeasurementValidator,
    avoidedWorkIncidents: sessionMeshImpactCountMeasurementValidator,
    estimatedAvoidedTokens: sessionMeshImpactCountMeasurementValidator,
    estimatedAvoidedCostUsd: sessionMeshImpactMeasurementValidator,
    reportedConflictsResolved: sessionMeshImpactCountMeasurementValidator,
    targetConflictEpisodes: sessionMeshImpactCountMeasurementValidator,
    estimatedConflictsPrevented: sessionMeshImpactCountMeasurementValidator,
    estimatedTimeSavedMinutes: sessionMeshImpactMeasurementValidator,
  }),
  method: z.literal("mesh-impact-v1"),
});
export type SessionMeshImpactSummary = z.infer<
  typeof sessionMeshImpactSummaryValidator
>;
