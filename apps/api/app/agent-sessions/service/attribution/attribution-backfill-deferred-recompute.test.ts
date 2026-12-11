import { beforeEach, describe, expect, it, vi } from "vitest";

const ORGANIZATION = "aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa";
const SESSION = "cccccccc-cccc-7ccc-8ccc-cccccccccccc";

const state = vi.hoisted(() => ({
  pages: [] as { id: string; organizationId: string }[][],
}));

vi.mock("@repo/database", () => {
  const db = {
    attributionBackfillRun: {
      findFirst: () =>
        Promise.resolve({ id: "run", cursor: null, counts: null }),
      update: () => Promise.resolve({ id: "run" }),
    },
    artifact: {
      findMany: () => Promise.resolve(state.pages.shift() ?? []),
    },
    artifactLink: { findMany: () => Promise.resolve([]) },
  };
  const run = (fn: (client: typeof db) => unknown) => Promise.resolve(fn(db));
  return { withDb: Object.assign(run, { tx: run }) };
});
vi.mock("./backfill-session-evidence", async () => {
  const { recordSessionAllocationInvalidation } = await import(
    "./allocation-invalidation-sink"
  );
  return {
    backfillSessionEvidence: vi.fn(
      (
        _tx: unknown,
        session: { organizationId: string; agentSessionId: string }
      ) => {
        recordSessionAllocationInvalidation({
          organizationId: session.organizationId,
          sessionIds: [session.agentSessionId],
        });
        return Promise.resolve({
          noRetainedProof: false,
          bound: 1,
          corroborated: 0,
          reclassified: 0,
          finalized: 0,
          bindingChangedSessionIds: [],
        });
      }
    ),
  };
});
const deriveImplementationEvidence = vi.hoisted(() =>
  vi.fn(() => Promise.resolve())
);
vi.mock("./derive-implementation-evidence", () => ({
  deriveImplementationEvidence,
}));
vi.mock("./session-evidence-links", () => ({
  syncSessionEvidenceLinks: vi.fn(() => Promise.resolve()),
}));

const persistSessionAllocationProjection = vi.hoisted(() =>
  vi.fn(() =>
    Promise.resolve({ stored: true, shareRows: 0, recipientCount: 0 })
  )
);
vi.mock("./session-allocation-projection", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./session-allocation-projection")>()),
  persistSessionAllocationProjection,
}));
vi.mock("./session-allocation-owned-usage", () => ({
  readIdentitySharingSiblingIds: vi.fn(() => Promise.resolve([])),
}));
vi.mock("@/lib/attribution-evidence-policy-feature", () => ({
  evaluateAttributionEvidenceForOrganization: vi.fn(() =>
    Promise.resolve(true)
  ),
  isAttributionEvidenceEnabledForOrganization: vi.fn(() =>
    Promise.resolve(true)
  ),
}));
const enqueueSessionAllocationRecomputes = vi.hoisted(() =>
  vi.fn(() => Promise.resolve(1))
);
vi.mock("./session-allocation-recompute-queue", () => ({
  enqueueSessionAllocationRecomputes,
}));

const { runAttributionBackfill } = await import("./attribution-backfill");

beforeEach(() => {
  state.pages = [[{ id: SESSION, organizationId: ORGANIZATION }]];
  enqueueSessionAllocationRecomputes.mockClear();
  persistSessionAllocationProjection.mockClear();
});

describe("runAttributionBackfill deferAllocationRecompute (ISS-13719)", () => {
  it("enqueues the page's recomputes and projects nothing", async () => {
    await runAttributionBackfill({
      pageSize: 10,
      deferAllocationRecompute: true,
    });

    expect(enqueueSessionAllocationRecomputes).toHaveBeenCalledExactlyOnceWith({
      organizationId: ORGANIZATION,
      sessionIds: [SESSION],
      implementationPendingSessionIds: new Set(),
    });
    expect(persistSessionAllocationProjection).not.toHaveBeenCalled();
  });

  it("recomputes inline at the page end without it, and still enqueues", async () => {
    await runAttributionBackfill({ pageSize: 10 });

    expect(persistSessionAllocationProjection).toHaveBeenCalledExactlyOnceWith({
      organizationId: ORGANIZATION,
      agentSessionId: SESSION,
      implementationPending: false,
    });
    expect(enqueueSessionAllocationRecomputes).toHaveBeenCalledExactlyOnceWith({
      organizationId: ORGANIZATION,
      sessionIds: [SESSION],
      implementationPendingSessionIds: new Set(),
    });
  });

  it("keeps a session pending when its derivation failed and its evidence backfill then names it", async () => {
    deriveImplementationEvidence.mockRejectedValueOnce(
      new Error("derivation failed")
    );

    await runAttributionBackfill({
      pageSize: 10,
      deferAllocationRecompute: true,
    });

    expect(enqueueSessionAllocationRecomputes).toHaveBeenLastCalledWith({
      organizationId: ORGANIZATION,
      sessionIds: [SESSION],
      implementationPendingSessionIds: new Set([SESSION]),
    });
  });
});
