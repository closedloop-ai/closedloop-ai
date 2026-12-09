import {
  SessionMeshImpactCoverage,
  SessionMeshImpactMetric,
} from "@repo/api/src/types/session-mesh-impact";
import { describe, expect, it } from "vitest";
import { buildSummary } from "./impact-summary";

const window = {
  from: new Date("2026-11-01T00:00:00Z"),
  to: new Date("2026-11-30T23:59:59.999Z"),
};
const producer = new Date("2026-11-15T00:00:00Z");
const updatedAt = new Date("2026-11-29T00:00:00Z");
const measuredUsage = {
  metric: SessionMeshImpactMetric.EstimatedAvoidedTokens,
  value: 120,
  observations: 1,
  completeObservations: 1,
  updatedAt,
};

describe("Mesh metric-specific coverage", () => {
  it("shows recorded prospective operands with partial history instead of waiting ninety days", () => {
    const report = buildSummary(
      window,
      undefined,
      window.from,
      [measuredUsage],
      updatedAt,
      false,
      null,
      producer
    );
    expect(report.metrics.estimatedAvoidedTokens).toMatchObject({
      value: 120,
      coverage: SessionMeshImpactCoverage.Partial,
      coverageFrom: producer.toISOString(),
    });
    expect(report.metrics.messages).toMatchObject({
      value: 0,
      coverage: SessionMeshImpactCoverage.Complete,
    });
    expect(report.metrics.avoidedWorkIncidents.value).toBeNull();
  });

  it("does not use message coverage to claim complete provider observation history", () => {
    const report = buildSummary(
      window,
      undefined,
      window.from,
      [
        {
          ...measuredUsage,
          metric: SessionMeshImpactMetric.TargetConflictEpisodes,
          value: 2,
          observations: 3,
          completeObservations: 1,
        },
      ],
      updatedAt,
      false,
      producer,
      producer
    );
    expect(report.metrics.targetConflictEpisodes).toMatchObject({
      value: 2,
      coverage: SessionMeshImpactCoverage.Sampled,
      coverageFrom: producer.toISOString(),
    });
  });

  it("keeps a known subtotal available when another incident is missing usage", () => {
    const report = buildSummary(
      window,
      undefined,
      window.from,
      [{ ...measuredUsage, observations: 2, completeObservations: 1 }],
      updatedAt,
      false,
      null,
      window.from
    );
    expect(report.stale).toBe(false);
    expect(report.metrics.estimatedAvoidedTokens).toMatchObject({
      value: 120,
      coverage: SessionMeshImpactCoverage.Partial,
      observations: 2,
      completeObservations: 1,
    });
  });

  it("preserves genuine zero and omits incomplete cost without inventing a total", () => {
    const report = buildSummary(
      window,
      undefined,
      window.from,
      [
        { ...measuredUsage, value: 0 },
        {
          ...measuredUsage,
          metric: SessionMeshImpactMetric.EstimatedAvoidedCostUsd,
          value: null,
          completeObservations: 0,
        },
      ],
      updatedAt,
      false,
      null,
      window.from
    );
    expect(report.metrics.estimatedAvoidedTokens.value).toBe(0);
    expect(report.metrics.estimatedAvoidedCostUsd.value).toBeNull();
    expect(report.metrics.avoidedWorkIncidents.value).toBe(0);
  });
});
