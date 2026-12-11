import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  order: [] as string[],
  withDb: Object.assign(
    vi.fn((fn: (db: unknown) => unknown) => fn({})),
    { tx: vi.fn() }
  ),
  upsertSessionSlice: vi.fn(),
  projectCommittedAllocations: vi.fn(),
}));

vi.mock("@repo/database", () => ({ withDb: mocks.withDb }));
vi.mock("@repo/observability/log", () => ({
  log: { error: vi.fn(), warn: vi.fn() },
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
vi.mock("./attribution/project-committed-allocations", () => ({
  projectCommittedAllocations: mocks.projectCommittedAllocations,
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
import {
  recordSessionAllocationInvalidation,
  type SessionAllocationInvalidation,
  setAllocationInvalidationEnqueuer,
  takeRecordedAllocationInvalidations,
  withSessionAllocationInvalidation,
} from "./attribution/allocation-invalidation-sink";
import { upsertSessionsBatch } from "./upsert-sessions-batch";

const CONTEXT = {
  organizationId: "org-alloc-1",
  userId: "user-alloc-1",
  computeTargetId: "target-alloc-1",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.order.length = 0;
  mocks.withDb.mockImplementation((fn: (db: unknown) => unknown) =>
    fn({ computeTarget: { findFirst: async () => ({ id: "target-alloc-1" }) } })
  );
  mocks.withDb.tx.mockImplementation(async (fn: (tx: unknown) => unknown) => {
    const result = await fn({ $executeRaw: async () => 0 });
    mocks.order.push("slice-committed");
    return result;
  });
  mocks.upsertSessionSlice.mockImplementation(
    (_tx: unknown, input: { session: { externalSessionId: string } }) => ({
      persisted: true,
      observedRepositoryFullNames: [],
      indexKeyProjections: 0,
      allocationProjectionSessionId: `artifact-${input.session.externalSessionId}`,
      ...(input.session.externalSessionId === "ext-1"
        ? { implementationEvidenceSessionId: "artifact-ext-1" }
        : {}),
    })
  );
  mocks.projectCommittedAllocations.mockImplementation(() => {
    mocks.order.push("projection");
    return Promise.resolve();
  });
});

describe("upsertSessionsBatch allocation projection (ISS-13130 AC-2)", () => {
  it("projects the committed sessions after their slice transactions commit", async () => {
    await upsertSessionsBatch(
      CONTEXT,
      buildBatch([
        buildSession({ externalSessionId: "ext-0" }),
        buildSession({ externalSessionId: "ext-1" }),
      ])
    );

    expect(mocks.projectCommittedAllocations).toHaveBeenCalledWith(
      CONTEXT.organizationId,
      ["artifact-ext-0", "artifact-ext-1"],
      ["artifact-ext-1"]
    );
    expect(mocks.order).toEqual([
      "slice-committed",
      "slice-committed",
      "projection",
    ]);
  });

  it("projects nothing for a slice that did not persist", async () => {
    mocks.upsertSessionSlice.mockReturnValue({
      persisted: false,
      observedRepositoryFullNames: [],
      indexKeyProjections: 0,
    });

    await upsertSessionsBatch(
      CONTEXT,
      buildBatch([buildSession({ externalSessionId: "ext-0" })])
    );

    expect(mocks.projectCommittedAllocations).toHaveBeenCalledWith(
      CONTEXT.organizationId,
      [],
      []
    );
  });

  it("drops what a slice that rolled back recorded, keeping a committed slice's", async () => {
    const enqueued: SessionAllocationInvalidation[] = [];
    setAllocationInvalidationEnqueuer((input) => {
      enqueued.push(input);
      return Promise.resolve();
    });
    mocks.upsertSessionSlice.mockImplementation(
      async (
        _tx: unknown,
        input: { session: { externalSessionId: string } }
      ) => {
        await recordSessionAllocationInvalidation({
          organizationId: CONTEXT.organizationId,
          sessionIds: [`artifact-${input.session.externalSessionId}`],
        });
        if (input.session.externalSessionId === "ext-0") {
          throw new Error("slice rolled back");
        }
        await recordSessionAllocationInvalidation({
          organizationId: CONTEXT.organizationId,
          sessionIds: [`rival-of-${input.session.externalSessionId}`],
        });
        return {
          persisted: true,
          observedRepositoryFullNames: [],
          indexKeyProjections: 0,
        };
      }
    );

    let kept:
      | ReturnType<typeof takeRecordedAllocationInvalidations>
      | undefined;
    await withSessionAllocationInvalidation(async () => {
      await upsertSessionsBatch(CONTEXT, {
        ...buildBatch([
          buildSession({ externalSessionId: "ext-0" }),
          buildSession({ externalSessionId: "ext-1" }),
        ]),
        wantsAcceptedSessionIds: true,
      });
      kept = takeRecordedAllocationInvalidations();
    });

    expect(kept?.get(CONTEXT.organizationId)?.sessionIds).toEqual(
      new Set(["artifact-ext-1", "rival-of-ext-1"])
    );
    expect(enqueued.map((input) => input.sessionIds)).toEqual([
      ["artifact-ext-1", "rival-of-ext-1"],
    ]);
  });
});
