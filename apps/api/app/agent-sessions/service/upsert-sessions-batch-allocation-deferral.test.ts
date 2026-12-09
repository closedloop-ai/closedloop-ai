import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(
    vi.fn((fn: (db: unknown) => unknown) => fn({})),
    { tx: vi.fn() }
  ),
  upsertSessionSlice: vi.fn(),
  persistSessionAllocationProjection: vi.fn(),
  readIdentitySharingSiblingIds: vi.fn(),
  isAttributionEvidenceEnabledForOrganization: vi.fn(),
  evaluateAttributionEvidenceForOrganization: vi.fn(),
  enqueueSessionAllocationRecomputes: vi.fn(),
}));

vi.mock("@repo/database", () => ({ withDb: mocks.withDb }));
vi.mock("@repo/observability/log", () => ({
  log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));
vi.mock("@repo/observability/telemetry/metrics", () => ({
  emitTelemetryMetric: vi.fn(),
}));
vi.mock("@/lib/github/observed-repository-store", () => ({
  recordObservedRepositories: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("./upsert-session-slice", () => ({
  upsertSessionSlice: mocks.upsertSessionSlice,
}));
vi.mock(
  "./attribution/session-allocation-projection",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("./attribution/session-allocation-projection")
    >()),
    persistSessionAllocationProjection:
      mocks.persistSessionAllocationProjection,
  })
);
vi.mock("./attribution/session-allocation-owned-usage", () => ({
  readIdentitySharingSiblingIds: mocks.readIdentitySharingSiblingIds,
}));
vi.mock("@/lib/attribution-evidence-policy-feature", () => ({
  isAttributionEvidenceEnabledForOrganization:
    mocks.isAttributionEvidenceEnabledForOrganization,
  evaluateAttributionEvidenceForOrganization:
    mocks.evaluateAttributionEvidenceForOrganization,
}));
vi.mock("./attribution/session-allocation-recompute-queue", () => ({
  enqueueSessionAllocationRecomputes: mocks.enqueueSessionAllocationRecomputes,
}));
vi.mock("./ingest-sync-stamp", () => ({
  stampIngestSyncWatermark: vi.fn(),
  stampIngestWatermarkAfterFailedBatch: vi.fn(),
}));
vi.mock("./artifact-links/slug-links", () => ({
  resolveArtifactSlugMap: vi.fn().mockResolvedValue(new Map()),
}));
vi.mock("@/app/settings/frustration-setting-service", () => ({
  frustrationSettingService: { isFrustrationEnabled: async () => false },
}));

import {
  buildBatch,
  buildSession,
} from "@/__tests__/support/agent-sessions/upsert-sessions-batch.test-fixtures";
import { withSessionAllocationInvalidation } from "./attribution/allocation-invalidation-sink";
import { recomputeRecordedAllocationInvalidations } from "./attribution/invalidate-session-allocations";
import { upsertSessionsBatch } from "./upsert-sessions-batch";

const CONTEXT = {
  organizationId: "org-defer-1",
  userId: "user-defer-1",
  computeTargetId: "target-defer-1",
};

const BATCH = buildBatch([
  buildSession({ externalSessionId: "ext-0" }),
  buildSession({ externalSessionId: "ext-1" }),
]);

beforeEach(() => {
  mocks.withDb.mockImplementation((fn: (db: unknown) => unknown) =>
    fn({
      computeTarget: {
        findFirst: async () => ({ id: CONTEXT.computeTargetId }),
      },
    })
  );
  mocks.withDb.tx.mockImplementation((fn: (tx: unknown) => unknown) =>
    fn({ $executeRaw: async () => 0 })
  );
  mocks.upsertSessionSlice.mockImplementation(
    (_tx: unknown, input: { session: { externalSessionId: string } }) => ({
      persisted: true,
      observedRepositoryFullNames: [],
      indexKeyProjections: 0,
      allocationProjectionSessionId: `artifact-${input.session.externalSessionId}`,
    })
  );
  mocks.persistSessionAllocationProjection.mockResolvedValue({
    stored: true,
    shareRows: 0,
  });
  mocks.readIdentitySharingSiblingIds.mockResolvedValue([]);
  mocks.isAttributionEvidenceEnabledForOrganization.mockResolvedValue(true);
  mocks.evaluateAttributionEvidenceForOrganization.mockResolvedValue(true);
  mocks.enqueueSessionAllocationRecomputes.mockResolvedValue(2);
});

describe("upsertSessionsBatch allocation deferral (ISS-13517)", () => {
  it("recomputes no allocation for a synced session while the attribution flag is on", async () => {
    await withSessionAllocationInvalidation(() =>
      upsertSessionsBatch(CONTEXT, BATCH)
    );

    expect(mocks.persistSessionAllocationProjection).not.toHaveBeenCalled();
  });

  it("enqueues the synced sessions once for the organization when the scope ends (ISS-13664)", async () => {
    await withSessionAllocationInvalidation(() =>
      upsertSessionsBatch(CONTEXT, BATCH)
    );

    expect(mocks.enqueueSessionAllocationRecomputes).toHaveBeenCalledTimes(1);
    const [input] = mocks.enqueueSessionAllocationRecomputes.mock.calls[0];
    expect(input.organizationId).toBe(CONTEXT.organizationId);
    expect([...input.sessionIds].sort()).toEqual([
      "artifact-ext-0",
      "artifact-ext-1",
    ]);
  });

  it("recorded the synced sessions, so the refresh that follows has work to find", async () => {
    await withSessionAllocationInvalidation(async () => {
      await upsertSessionsBatch(CONTEXT, BATCH);
      await recomputeRecordedAllocationInvalidations();
    });

    expect(
      mocks.persistSessionAllocationProjection.mock.calls
        .map(([input]) => input.agentSessionId)
        .sort()
    ).toEqual(["artifact-ext-0", "artifact-ext-1"]);
  });
});
