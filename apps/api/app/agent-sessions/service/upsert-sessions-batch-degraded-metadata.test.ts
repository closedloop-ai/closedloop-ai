import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(
    vi.fn((fn: (db: unknown) => unknown) => fn({})),
    { tx: vi.fn() }
  ),
  emitTelemetryMetric: vi.fn(),
  logError: vi.fn(),
  logWarn: vi.fn(),
  recordObservedRepositories: vi.fn(),
  upsertSessionSlice: vi.fn(),
  stampIngestSyncWatermark: vi.fn(),
  stampIngestWatermarkAfterFailedBatch: vi.fn(),
}));

vi.mock("./attribution/project-committed-allocations", () => ({
  projectCommittedAllocations: vi.fn(),
}));
vi.mock("@repo/database", () => ({ withDb: mocks.withDb }));
vi.mock("@repo/observability/log", () => ({
  log: { error: mocks.logError, warn: mocks.logWarn },
}));
vi.mock("@repo/observability/telemetry/metrics", () => ({
  emitTelemetryMetric: mocks.emitTelemetryMetric,
}));
vi.mock("@/lib/github/observed-repository-store", () => ({
  recordObservedRepositories: mocks.recordObservedRepositories,
}));
vi.mock("./upsert-session-slice", () => ({
  upsertSessionSlice: mocks.upsertSessionSlice,
}));
vi.mock("./ingest-sync-stamp", () => ({
  stampIngestSyncWatermark: mocks.stampIngestSyncWatermark,
  stampIngestWatermarkAfterFailedBatch:
    mocks.stampIngestWatermarkAfterFailedBatch,
}));
vi.mock("./artifact-links/slug-links", () => ({
  resolveArtifactSlugMap: vi.fn().mockResolvedValue(new Map()),
}));
vi.mock("@/app/settings/frustration-setting-service", () => ({
  frustrationSettingService: { isFrustrationEnabled: async () => false },
}));

import type { DesktopAgentSessionsPayload } from "@repo/api/src/types/agent-session";
import {
  buildBatch,
  buildSession,
} from "@/__tests__/support/agent-sessions/upsert-sessions-batch.test-fixtures";
import {
  degradedMetadataThrottle,
  METADATA_DEGRADED_EVENT,
} from "./degraded-metadata-merge";
import { upsertSessionsBatch } from "./upsert-sessions-batch";

const ORGANIZATION_ID = "org-batch-degraded-metadata";
const CONTEXT = {
  organizationId: ORGANIZATION_ID,
  userId: "user-batch-degraded-metadata",
  computeTargetId: "target-batch-degraded-metadata",
};
const DEGRADED_ID = "ext-degraded";
const CLEAN_ID = "ext-clean";

function buildPayload(): DesktopAgentSessionsPayload {
  return buildBatch(
    [
      buildSession({
        externalSessionId: DEGRADED_ID,
        metadataWithheldKeys: ["usageExtras"],
      }),
      buildSession({ externalSessionId: CLEAN_ID }),
    ],
    { wantsAcceptedSessionIds: true }
  );
}

function failSliceFor(externalSessionId: string, error: Error) {
  mocks.upsertSessionSlice.mockImplementation(
    (_tx: unknown, input: { session: { externalSessionId: string } }) => {
      if (input.session.externalSessionId === externalSessionId) {
        throw error;
      }
      return {
        persisted: true,
        observedRepositoryFullNames: [],
        indexKeyProjections: 0,
      };
    }
  );
}

function degradedEvents() {
  return mocks.logWarn.mock.calls.filter(
    ([message]) => message === METADATA_DEGRADED_EVENT
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  degradedMetadataThrottle.clear();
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
  mocks.recordObservedRepositories.mockResolvedValue(undefined);
  mocks.upsertSessionSlice.mockImplementation(() => ({
    persisted: true,
    observedRepositoryFullNames: [],
    indexKeyProjections: 0,
  }));
});

describe("upsertSessionsBatch — degraded-metadata monitored event", () => {
  it("raises the event once for the session that declared a degrade", async () => {
    await upsertSessionsBatch(CONTEXT, buildPayload());

    expect(degradedEvents()).toHaveLength(1);
    expect(degradedEvents()[0][1]).toEqual({
      organizationId: ORGANIZATION_ID,
      computeTargetId: CONTEXT.computeTargetId,
      degradedSessionCount: 1,
      occurrences: 1,
    });
  });

  it("stays silent when the degraded session's slice never committed", async () => {
    failSliceFor(DEGRADED_ID, new Error("slice blew up"));

    await upsertSessionsBatch(CONTEXT, buildPayload());

    expect(degradedEvents()).toHaveLength(0);
  });

  it("stays silent for a batch where no session declared a degrade", async () => {
    await upsertSessionsBatch(
      CONTEXT,
      buildBatch([buildSession({ externalSessionId: CLEAN_ID })])
    );

    expect(degradedEvents()).toHaveLength(0);
  });
});
