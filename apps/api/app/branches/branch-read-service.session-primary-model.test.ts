import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", async () => {
  const { createDatabaseMockModule } = await import(
    "../../__tests__/fixtures/mock-modules"
  );
  return createDatabaseMockModule({ ChecksStatus: { UNKNOWN: "UNKNOWN" } });
});

vi.mock("@repo/github", async () => {
  const actual =
    await vi.importActual<typeof import("@repo/github")>("@repo/github");
  return { ...actual, getSinglePullRequestWithProviderResult: vi.fn() };
});

vi.mock("@/app/agent-sessions/service", () => ({
  agentSessionsService: { findSessionDetail: vi.fn() },
}));

vi.mock("./branch-list-enrichment", async () => {
  const actual = await vi.importActual<
    typeof import("./branch-list-enrichment")
  >("./branch-list-enrichment");
  return { ...actual, reportBranchListEnrichmentFailedOpen: vi.fn() };
});

vi.mock("./tier2-targeted-branch-refresh", () => ({
  isTier2BranchPullRequestRefreshInFlight: vi.fn(() => false),
  refreshResponseFromTier2Outcome: vi.fn(),
  refreshTier2BranchPullRequestOnRead: vi.fn(),
  refreshTier2TargetedBranchPullRequest: vi.fn(),
  shouldRefreshTier2BranchPullRequestOnRead: vi.fn(() => false),
}));

import {
  branchId,
  collectSqlValues,
  createMockDb,
  makeBranchRow,
  makeSessionLink,
  mockBranchCandidateIds,
  organizationId,
  renderSql,
} from "@/__tests__/support/branches/branch-read-service.test-helpers";
import { mockWithDbCall, mockWithDbTx } from "../../__tests__/utils/db-helpers";
import {
  BranchListEnrichmentRead,
  reportBranchListEnrichmentFailedOpen,
} from "./branch-list-enrichment";
import { branchReadService } from "./branch-read-service";

const SESSION_MODEL_STATEMENT =
  'session.artifact_id AS "artifactId", session.model, artifact.status';

describe("branchReadService detail session primaryModel (ISS-14926)", () => {
  let mockDb: ReturnType<typeof createMockDb>;
  let answerModelStatement: () => Promise<unknown[]>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockDb = createMockDb();
    mockWithDbCall(mockDb);
    mockWithDbTx(mockDb);
    mockDb.commitDetail.findMany.mockResolvedValue([]);
    for (let read = 0; read < 4; read++) {
      mockBranchCandidateIds(mockDb, [branchId]);
    }
    mockDb.artifact.findFirst.mockResolvedValue(makeBranchRow());
    answerModelStatement = () =>
      Promise.resolve([
        {
          artifactId: "s1",
          model: "claude-opus-5-5",
          status: SESSION_STATUS.ACTIVE,
        },
        { artifactId: "s2", model: null, status: SESSION_STATUS.INACTIVE },
      ]);
    const answerOtherStatements = mockDb.$queryRaw.getMockImplementation();
    mockDb.$queryRaw.mockImplementation((query: unknown) =>
      renderSql(query).includes(SESSION_MODEL_STATEMENT)
        ? answerModelStatement()
        : answerOtherStatements?.(query)
    );
    mockDb.artifactLink.findMany
      .mockResolvedValueOnce([
        makeSessionLink(branchId, "s1", "1.00"),
        makeSessionLink(branchId, "s2", "2.00"),
      ])
      .mockResolvedValueOnce([
        { sourceId: "s1", targetId: branchId },
        { sourceId: "s2", targetId: branchId },
      ]);
  });

  it("AC-3: reads the returned sessions' models once and projects each as primaryModel", async () => {
    const detail = await branchReadService.getBranchDetail(
      organizationId,
      branchId
    );

    const modelStatements = mockDb.$queryRaw.mock.calls.filter(([query]) =>
      renderSql(query).includes(SESSION_MODEL_STATEMENT)
    );
    expect(modelStatements).toHaveLength(1);
    const [organizationBind, sessionIdsBind] = collectSqlValues(
      modelStatements[0]?.[0]
    );
    expect(organizationBind).toBe(organizationId);
    expect(sessionIdsBind).toHaveLength(2);
    expect(sessionIdsBind).toEqual(expect.arrayContaining(["s1", "s2"]));
    const byId = new Map(
      (detail?.sessions ?? []).map((session) => [session.sessionId, session])
    );
    expect(byId.get("s1")?.primaryModel).toBe("claude-opus-5-5");
    expect(byId.get("s1")?.status).toBe(SESSION_STATUS.ACTIVE);
    expect(byId.get("s2")?.status).toBe(SESSION_STATUS.INACTIVE);
    expect(Object.hasOwn(byId.get("s2") ?? {}, "primaryModel")).toBe(false);
    expect(reportBranchListEnrichmentFailedOpen).not.toHaveBeenCalled();
  });

  it("still answers with the sessions, no primaryModel, and reports the failure when the model lookup rejects", async () => {
    const failure = new Error("connection terminated");
    answerModelStatement = () => Promise.reject(failure);

    const detail = await branchReadService.getBranchDetail(
      organizationId,
      branchId
    );

    expect(detail?.sessions.map((session) => session.sessionId).sort()).toEqual(
      ["s1", "s2"]
    );
    for (const session of detail?.sessions ?? []) {
      expect(Object.hasOwn(session, "primaryModel")).toBe(false);
    }
    expect(reportBranchListEnrichmentFailedOpen).toHaveBeenCalledTimes(1);
    expect(reportBranchListEnrichmentFailedOpen).toHaveBeenCalledWith(
      BranchListEnrichmentRead.SessionModel,
      failure,
      { organizationId, sessionCount: 2 }
    );
  });
});
