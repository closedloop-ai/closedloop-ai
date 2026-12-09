import { ATTRIBUTION_CONTRACT_VERSION } from "@repo/api/src/types/attribution-evidence";
import {
  BranchTraceCompletenessState,
  BranchTraceSessionHydrationState,
  type MergedTraceItem,
} from "@repo/api/src/types/branch-trace";
import {
  BRANCH_TRACE_CURSOR_PATTERN,
  BranchTracePageMode,
} from "@repo/api/src/types/branch-trace-paging";
import { RELATED_SESSION_ELIGIBLE_KINDS } from "@repo/api/src/types/provenance-relationship";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as ProvenanceEligibilityModule from "@/app/agent-sessions/service/provenance-eligibility";
import type * as GateScopeModule from "@/lib/attribution-evidence-gate-scope";
import type * as PolicyFeatureModule from "@/lib/attribution-evidence-policy-feature";

const mocks = vi.hoisted(() => ({
  evaluateGate: vi.fn<() => Promise<boolean | null>>(),
  findByIdSimple: vi.fn(),
  listEligibleSessionContributions: vi.fn(),
  findMany: vi.fn(),
  buildSessionTimelineTrace: vi.fn(),
  buildCompleteBranchTrace: vi.fn(),
  readDocumentSessionCosts: vi.fn(),
}));
vi.mock("@/lib/attribution-evidence-policy-feature", async (importOriginal) => {
  const scope = await vi.importActual<typeof GateScopeModule>(
    "@/lib/attribution-evidence-gate-scope"
  );
  return {
    ...(await importOriginal<typeof PolicyFeatureModule>()),
    isAttributionEvidenceEnabledForOrganization: async (
      organizationId: string
    ) =>
      (await scope.memoizeAttributionEvidenceGate(
        organizationId,
        mocks.evaluateGate
      )) === true,
  };
});
vi.mock("./document-sessions-cost", () => ({
  readDocumentSessionCosts: mocks.readDocumentSessionCosts,
}));
vi.mock("./document-service", () => ({
  documentService: { findByIdSimple: mocks.findByIdSimple },
}));
vi.mock(
  "@/app/agent-sessions/service/provenance-eligibility",
  async (importOriginal) => ({
    ...(await importOriginal<typeof ProvenanceEligibilityModule>()),
    listEligibleSessionContributions: mocks.listEligibleSessionContributions,
  })
);
vi.mock("@/app/agent-sessions/service/logical-session-fold", () => ({
  foldRowsToLogicalSessions: (_organizationId: string, rows: unknown) =>
    Promise.resolve(rows),
}));
vi.mock("@/app/agent-sessions/service/logical-session-usage", () => ({
  readLogicalSessionExtraUsage: () => Promise.resolve(new Map()),
}));
vi.mock("@repo/database", () => ({
  withDb: (fn: (db: unknown) => unknown) =>
    fn({
      sessionDetail: { findMany: mocks.findMany },
      artifactLink: { findMany: () => Promise.resolve([]) },
    }),
}));
vi.mock("@/app/branches/branch-trace-service", () => ({
  branchTraceService: {
    buildSessionTimelineTrace: mocks.buildSessionTimelineTrace,
    buildCompleteBranchTrace: mocks.buildCompleteBranchTrace,
  },
}));

import { clearBranchTraceCacheForTests } from "@/app/branches/branch-read-service/branch-trace-cache";
import { isAttributionEvidenceEnabledForOrganization } from "@/lib/attribution-evidence-policy-feature";
import { documentSessionsService } from "./document-sessions-service";

const complete = { state: BranchTraceCompletenessState.Complete };
const trace = {
  items: [],
  sessions: [],
  qualifyingSessionCount: 0,
  completeness: complete,
  aggregateCompleteness: complete,
};

describe("document Sessions data", () => {
  beforeEach(() => {
    mocks.evaluateGate.mockReset().mockResolvedValue(false);
    mocks.findByIdSimple.mockResolvedValue({ id: "doc-a" });
    mocks.listEligibleSessionContributions.mockResolvedValue([]);
    mocks.findMany.mockImplementation(
      ({
        where,
      }: {
        where: { artifact?: { is?: { organizationId?: string } } };
      }) => {
        const rows = [
          {
            artifactId: "session-a",
            externalSessionId: "external-a",
            artifact: {
              name: "Session A",
              slug: "SES-1",
              organizationId: "org-a",
            },
          },
          {
            artifactId: "session-b",
            externalSessionId: "external-b",
            artifact: {
              name: "Session B",
              slug: "SES-2",
              organizationId: "org-b",
            },
          },
        ];
        const org = where.artifact?.is?.organizationId;
        return rows.filter(
          (row) => org === undefined || row.artifact.organizationId === org
        );
      }
    );
    mocks.buildSessionTimelineTrace.mockResolvedValue({ trace, details: [] });
    mocks.readDocumentSessionCosts.mockResolvedValue(null);
  });

  it("does not read provenance when the document is unavailable", async () => {
    mocks.findByIdSimple.mockResolvedValue(null);
    expect(
      await documentSessionsService.readSessions("org-a", "doc-a")
    ).toBeNull();
    expect(mocks.listEligibleSessionContributions).not.toHaveBeenCalled();
  });

  it("uses canonical Related Sessions eligibility and does not impose the eight-chip cap", async () => {
    const contributions = Array.from({ length: 12 }, (_, index) => ({
      sessionArtifactId: `session-${index}`,
      occurredAt: new Date("2026-10-01"),
      kind: RELATED_SESSION_ELIGIBLE_KINDS[0],
    }));
    mocks.listEligibleSessionContributions.mockResolvedValue(contributions);
    mocks.findMany.mockResolvedValue(
      contributions.map((row) => ({
        artifactId: row.sessionArtifactId,
        externalSessionId: row.sessionArtifactId,
        artifact: { name: row.sessionArtifactId, slug: null },
      }))
    );
    await documentSessionsService.readSessions("org-a", "doc-a");
    expect(mocks.listEligibleSessionContributions).toHaveBeenCalledWith({
      organizationId: "org-a",
      artifactId: "doc-a",
    });
    expect(mocks.buildSessionTimelineTrace.mock.calls[0]?.[1]).toHaveLength(12);
    expect(mocks.findMany.mock.calls[0]?.[0]).not.toHaveProperty("take");
  });

  it("org-scopes session identities before they reach trace hydration", async () => {
    mocks.listEligibleSessionContributions.mockResolvedValue(
      ["session-a", "session-b"].map((sessionArtifactId) => ({
        sessionArtifactId,
        occurredAt: new Date("2026-10-01"),
        kind: RELATED_SESSION_ELIGIBLE_KINDS[0],
      }))
    );
    await documentSessionsService.readSessions("org-a", "doc-a");
    expect(
      mocks.buildSessionTimelineTrace.mock.calls[0]?.[1].map(
        (row: { identity: { artifactId: string } }) => row.identity.artifactId
      )
    ).toEqual(["session-a", "session-b"]);
    expect(
      mocks.buildSessionTimelineTrace.mock.calls[0]?.[1][1].identity
    ).toEqual({
      artifactId: "session-b",
      name: null,
      slug: null,
      navigableRef: "session-b",
    });
  });

  it("preserves a qualifying contribution when its identity disappears before hydration", async () => {
    mocks.listEligibleSessionContributions.mockResolvedValue([
      {
        sessionArtifactId: "missing",
        occurredAt: new Date("2026-10-01"),
        kind: RELATED_SESSION_ELIGIBLE_KINDS[0],
      },
    ]);
    mocks.findMany.mockResolvedValue([]);
    await documentSessionsService.readSessions("org-a", "doc-a");
    expect(mocks.buildSessionTimelineTrace).toHaveBeenCalledWith(
      "org-a",
      [
        {
          observedAtMs: new Date("2026-10-01").getTime(),
          identity: {
            artifactId: "missing",
            name: null,
            slug: null,
            navigableRef: "missing",
          },
        },
      ],
      undefined
    );
  });

  it("keeps unavailable sessions in trace evidence and projects real zero cost without branch fields", async () => {
    contributedBy("loaded");
    const partialTrace = {
      ...trace,
      sessions: [
        {
          identity: {
            artifactId: "missing",
            name: null,
            slug: null,
            navigableRef: "missing",
          },
          state: BranchTraceSessionHydrationState.Unavailable,
        },
      ],
      qualifyingSessionCount: 2,
    };
    mocks.buildSessionTimelineTrace.mockResolvedValue({
      trace: partialTrace,
      details: [
        {
          id: "loaded",
          slug: "SES-3",
          name: "Loaded",
          externalSessionId: "external",
          harness: "codex",
          startedAt: new Date("2026-10-01"),
          endedAt: null,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          estimatedCost: 0,
          user: null,
        },
      ],
    });
    const result = await documentSessionsService.readSessions("org-a", "doc-a");
    expect(result?.detail.sessions).toHaveLength(1);
    expect(result?.detail.attributedCostUsd).toBe(0);
    expect(result?.detail).not.toHaveProperty("prNumber");
    expect(result?.detail).not.toHaveProperty("commits");
    expect(result?.trace).toEqual(partialTrace);
  });

  describe("allocated cost (ISS-12863)", () => {
    beforeEach(() => {
      contributedBy("row-a", "row-b");
      mocks.buildSessionTimelineTrace.mockResolvedValue({
        trace,
        details: [loadedDetail("row-a", 3), loadedDetail("row-b", 5)],
      });
    });

    it("reads the allocation for the hydrated rows", async () => {
      await documentSessionsService.readSessions("org-a", "doc-a");
      expect(mocks.readDocumentSessionCosts).toHaveBeenCalledWith(
        "org-a",
        "doc-a",
        ["row-a", "row-b"]
      );
    });

    it("charges each row its share and keeps the whole cost beside it", async () => {
      mocks.readDocumentSessionCosts.mockResolvedValue({
        attributionContractVersion: ATTRIBUTION_CONTRACT_VERSION,
        attributedCostUsd: 1.5,
        shareByRow: new Map([
          ["row-a", 1.5],
          ["row-b", null],
        ]),
      });
      const result = await documentSessionsService.readSessions(
        "org-a",
        "doc-a"
      );
      expect(
        result?.detail.sessions.map((row) => [
          row.sessionId,
          row.estimatedCostUsd,
          row.evenSplitCostUsd,
        ])
      ).toEqual([
        ["row-a", 3, 1.5],
        ["row-b", 5, null],
      ]);
      expect(result?.detail.estimatedCostUsd).toBe(8);
      expect(result?.detail.attributedCostUsd).toBe(1.5);
      expect(result?.attributionContractVersion).toBe(
        ATTRIBUTION_CONTRACT_VERSION
      );
    });

    it("gives the population and its cost one flag answer per request", async () => {
      mocks.evaluateGate
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(true);
      const costReads: boolean[] = [];
      mocks.readDocumentSessionCosts.mockImplementation(
        async (organizationId: string) => {
          costReads.push(
            await isAttributionEvidenceEnabledForOrganization(organizationId)
          );
          return null;
        }
      );
      await documentSessionsService.readSessions("org-a", "doc-a");
      expect(costReads).toEqual([false]);
      expect(mocks.evaluateGate).toHaveBeenCalledTimes(1);
    });

    it("answers with whole-session cost and no contract version when no allocation is read", async () => {
      const result = await documentSessionsService.readSessions(
        "org-a",
        "doc-a"
      );
      expect(
        result?.detail.sessions.map((row) => row.evenSplitCostUsd)
      ).toEqual([3, 5]);
      expect(result?.detail.attributedCostUsd).toBe(8);
      expect(result).not.toHaveProperty("attributionContractVersion");
    });
  });

  describe("trace paging (ISS-12863)", () => {
    const pagedTrace = { ...trace, items: toolItems(3) };

    beforeEach(() => {
      clearBranchTraceCacheForTests();
      mocks.buildSessionTimelineTrace.mockResolvedValue({
        trace: pagedTrace,
        details: [],
      });
    });

    it("answers a read without a page query with the whole trace (AC-009)", async () => {
      const result = await documentSessionsService.readSessions(
        "org-a",
        "doc-a"
      );
      expect(result?.trace).toEqual(pagedTrace);
      expect(result?.detail.mergedTrace).toEqual(pagedTrace.items);
    });

    it("answers a cursor read with the first page, its overview and a cursor", async () => {
      const result = await documentSessionsService.readSessions(
        "org-a",
        "doc-a",
        undefined,
        { pageMode: BranchTracePageMode.Cursor, limit: 2 }
      );
      expect(result?.trace.items).toEqual(pagedTrace.items.slice(0, 2));
      expect(result?.trace.nextCursor).toMatch(BRANCH_TRACE_CURSOR_PATTERN);
      expect(result?.trace.overviewItems).toHaveLength(3);
      expect(result?.trace.overviewItems?.[0]).not.toHaveProperty("items");
      expect(result?.detail.mergedTrace).toEqual([]);
    });

    it("continues the first page's version from the trace that read built", async () => {
      mocks.buildCompleteBranchTrace.mockResolvedValue(pagedTrace);
      const first = await documentSessionsService.readSessions(
        "org-a",
        "doc-a",
        undefined,
        { pageMode: BranchTracePageMode.Cursor, limit: 2 }
      );
      const next = await documentSessionsService.readTracePage(
        "org-a",
        "doc-a",
        {
          pageMode: BranchTracePageMode.Cursor,
          cursor: first?.trace.nextCursor,
          limit: 2,
        }
      );
      expect(mocks.buildCompleteBranchTrace).not.toHaveBeenCalled();
      expect(next?.items).toEqual(pagedTrace.items.slice(2));
      expect(next).not.toHaveProperty("reset");
      expect(next).not.toHaveProperty("nextCursor");
    });

    it("pages a fresh trace once a linked session has changed", async () => {
      const pageQuery = { pageMode: BranchTracePageMode.Cursor, limit: 2 };
      mocks.listEligibleSessionContributions.mockResolvedValue([
        {
          sessionArtifactId: "session-a",
          occurredAt: new Date("2026-10-01"),
          kind: RELATED_SESSION_ELIGIBLE_KINDS[0],
        },
      ]);
      const sessionRow = (updatedAt: string) => [
        {
          artifactId: "session-a",
          externalSessionId: "external-a",
          updatedAt: new Date(updatedAt),
          artifact: {
            name: "Session A",
            slug: "SES-1",
            updatedAt: new Date(updatedAt),
          },
        },
      ];
      mocks.findMany.mockResolvedValue(sessionRow("2026-10-01T00:00:00Z"));
      await documentSessionsService.readSessions(
        "org-a",
        "doc-a",
        undefined,
        pageQuery
      );
      const grownTrace = { ...trace, items: toolItems(4).slice(1) };
      mocks.buildSessionTimelineTrace.mockResolvedValue({
        trace: grownTrace,
        details: [],
      });
      mocks.findMany.mockResolvedValue(sessionRow("2026-10-01T00:05:00Z"));
      const result = await documentSessionsService.readSessions(
        "org-a",
        "doc-a",
        undefined,
        pageQuery
      );
      expect(result?.trace.items).toEqual(grownTrace.items.slice(0, 2));
    });

    it("does not page the trace of an unknown document", async () => {
      mocks.findByIdSimple.mockResolvedValue(null);
      expect(
        await documentSessionsService.readTracePage("org-a", "doc-a", {
          pageMode: BranchTracePageMode.Cursor,
          limit: 2,
        })
      ).toBeNull();
      expect(mocks.buildCompleteBranchTrace).not.toHaveBeenCalled();
    });

    it("reads a later page's population under one flag answer", async () => {
      mocks.evaluateGate
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(true);
      const buildReads: boolean[] = [];
      mocks.buildCompleteBranchTrace.mockImplementation(
        async (organizationId: string) => {
          buildReads.push(
            await isAttributionEvidenceEnabledForOrganization(organizationId)
          );
          return pagedTrace;
        }
      );
      await documentSessionsService.readTracePage("org-a", "doc-a", {
        pageMode: BranchTracePageMode.Cursor,
        limit: 2,
      });
      expect(mocks.listEligibleSessionContributions).toHaveBeenCalled();
      expect(buildReads).toEqual([false]);
      expect(mocks.evaluateGate).toHaveBeenCalledTimes(1);
    });
  });
});

function toolItems(count: number): MergedTraceItem[] {
  return Array.from({ length: count }, (_, i) => ({
    type: "tools",
    sessionId: "session-a",
    t: new Date(Date.UTC(2026, 9, 1, 0, i)).toISOString(),
    tMs: i,
    endMs: i,
    summary: `tool ${i}`,
    hasFail: false,
    failN: 0,
    items: [],
  }));
}

function loadedDetail(id: string, estimatedCost: number) {
  return {
    id,
    slug: null,
    name: id,
    externalSessionId: id,
    harness: "codex",
    startedAt: new Date("2026-10-01"),
    endedAt: null,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    estimatedCost,
    user: null,
  };
}

function contributedBy(...sessionArtifactIds: string[]) {
  mocks.listEligibleSessionContributions.mockResolvedValue(
    sessionArtifactIds.map((sessionArtifactId) => ({
      sessionArtifactId,
      occurredAt: new Date("2026-10-01"),
      kind: RELATED_SESSION_ELIGIBLE_KINDS[0],
    }))
  );
}
