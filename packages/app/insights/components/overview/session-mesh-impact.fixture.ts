import { InsightsScope } from "@repo/api/src/types/insights";
import {
  SessionMeshImpactCoverage,
  SessionMeshImpactMethod,
  type SessionMeshImpactSummary,
} from "@repo/api/src/types/session-mesh-impact";

export function sessionMeshImpactFixture(): SessionMeshImpactSummary {
  return {
    scope: { kind: InsightsScope.Org },
    window: {
      from: "2026-11-27T00:00:00.000Z",
      to: "2026-12-04T00:00:00.000Z",
    },
    updatedAt: "2026-12-04T00:00:00.000Z",
    stale: false,
    coverageFrom: "2026-11-01T00:00:00.000Z",
    method: "mesh-impact-v1",
    metrics: {
      messages: {
        value: 71,
        observations: 71,
        completeObservations: 71,
        coverageFrom: "2026-11-01T00:00:00.000Z",
        coverage: SessionMeshImpactCoverage.Complete,
        method: SessionMeshImpactMethod.ObservedEvents,
      },
      collisions: {
        value: 28,
        observations: 28,
        completeObservations: 28,
        coverageFrom: "2026-11-01T00:00:00.000Z",
        coverage: SessionMeshImpactCoverage.Complete,
        method: SessionMeshImpactMethod.ObservedEvents,
      },
      avoidedWorkIncidents: {
        value: 1,
        observations: 1,
        completeObservations: 1,
        coverageFrom: "2026-11-27T00:00:00.000Z",
        coverage: SessionMeshImpactCoverage.Complete,
        method: SessionMeshImpactMethod.StopDeliveryProvenAllocation,
      },
      estimatedAvoidedTokens: {
        value: 120_000,
        observations: 1,
        completeObservations: 1,
        coverageFrom: "2026-11-27T00:00:00.000Z",
        coverage: SessionMeshImpactCoverage.Complete,
        method: SessionMeshImpactMethod.StopDeliveryProvenAllocation,
      },
      estimatedAvoidedCostUsd: {
        value: 2.4,
        observations: 1,
        completeObservations: 1,
        coverageFrom: "2026-11-27T00:00:00.000Z",
        coverage: SessionMeshImpactCoverage.Complete,
        method: SessionMeshImpactMethod.StopDeliveryProvenAllocation,
      },
      reportedConflictsResolved: {
        value: 3,
        observations: 3,
        completeObservations: 3,
        coverageFrom: "2026-11-01T00:00:00.000Z",
        coverage: SessionMeshImpactCoverage.Complete,
        method: SessionMeshImpactMethod.ObservedEvents,
      },
      targetConflictEpisodes: {
        value: 4,
        observations: 4,
        completeObservations: 4,
        coverageFrom: "2026-12-01T00:00:00.000Z",
        coverage: SessionMeshImpactCoverage.Sampled,
        method: SessionMeshImpactMethod.SampledProviderEpisodeStarts,
      },
      estimatedConflictsPrevented: {
        value: 1,
        observations: 1,
        completeObservations: 1,
        coverageFrom: "2026-11-27T00:00:00.000Z",
        coverage: SessionMeshImpactCoverage.Complete,
        method: SessionMeshImpactMethod.StopDeliveryProvenAllocation,
      },
      estimatedTimeSavedMinutes: {
        value: 18,
        observations: 1,
        completeObservations: 1,
        coverageFrom: "2026-11-01T00:00:00.000Z",
        coverage: SessionMeshImpactCoverage.Complete,
        method: SessionMeshImpactMethod.RecipientAttributedTime,
      },
    },
  };
}
