import { FilterToken } from "@repo/observability/telemetry/filter-tokens";
import { Origin } from "@repo/observability/telemetry/origin";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ error: vi.fn(), metric: vi.fn() }));
vi.mock("@repo/observability/log", () => ({ log: { error: mocks.error } }));
vi.mock("@repo/observability/telemetry/metrics", () => ({
  emitTelemetryMetric: mocks.metric,
}));

describe("Mesh evidence existing invariant-monitor path", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  it("emits a monitored positive gauge with rich source context and bounds repeated reads", async () => {
    const { reportSessionMeshImpactEvidenceInvalid } = await import(
      "./session-mesh-impact-evidence"
    );
    reportSessionMeshImpactEvidenceInvalid({
      organizationId: "org-a",
      pullRequestDetailId: "pr-a",
      providerPullRequestId: "123",
    });
    reportSessionMeshImpactEvidenceInvalid({
      organizationId: "org-a",
      pullRequestDetailId: "pr-b",
      providerPullRequestId: "456",
    });
    expect(mocks.error).toHaveBeenCalledTimes(1);
    expect(mocks.error).toHaveBeenCalledWith(
      "session_mesh_impact_evidence_invalid",
      expect.objectContaining({
        metric: FilterToken.DataInvariantSessionMeshImpactEvidence,
        origin: Origin.Api,
        value: 1,
        organizationId: "org-a",
        pullRequestDetailId: "pr-a",
        providerPullRequestId: "123",
      })
    );
  });

  it.each([0, 2])(
    "emits daily exact census %i including zero for recovery/liveness",
    async (count) => {
      const { emitSessionMeshImpactEvidenceCensus } = await import(
        "./session-mesh-impact-evidence"
      );
      emitSessionMeshImpactEvidenceCensus(count, count ? ["state-a"] : []);
      expect(mocks.metric).toHaveBeenCalledWith({
        metric: FilterToken.DataInvariantSessionMeshImpactEvidence,
        origin: Origin.Api,
        value: count,
        sampleIds: count ? ["state-a"] : [],
      });
    }
  );
});
