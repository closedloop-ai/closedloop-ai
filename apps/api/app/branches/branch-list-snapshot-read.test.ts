import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", async () => {
  const { createDatabaseMockModule } = await import(
    "../../__tests__/fixtures/mock-modules"
  );
  return createDatabaseMockModule({
    ChecksStatus: { UNKNOWN: "UNKNOWN" },
  });
});

vi.mock("@repo/github", async () => {
  const actual =
    await vi.importActual<typeof import("@repo/github")>("@repo/github");
  return {
    ...actual,
    getSinglePullRequestWithProviderResult: vi.fn(),
  };
});

const syncServiceMocks = vi.hoisted(() => ({
  refreshTombstonedBranchPullRequest: vi.fn(),
}));

vi.mock("@/app/integrations/github/sync-service", () => ({
  GitHubServerSyncReason: {
    AlreadyRefreshing: "already_refreshing",
    CredentialDecryptionFailed: "credential_decryption_failed",
    CredentialExpired: "credential_expired",
    CredentialInsufficientScope: "credential_insufficient_scope",
    CredentialRevoked: "credential_revoked",
    CrossUserDenied: "cross_user_denied",
    GuardedWriteFailed: "guarded_write_failed",
    InvalidRepositoryFullName: "invalid_repository_full_name",
    NoActiveRepository: "no_active_repository",
    NoCredential: "no_credential",
    NoCurrentPullRequest: "no_current_pull_request",
    NoEligibleSessionReference: "no_eligible_session_reference",
    NoTombstonedRepository: "no_tombstoned_repository",
    ProviderRateLimited: "provider_rate_limited",
    ProviderUnavailable: "provider_unavailable",
    Success: "success",
    Unsupported: "unsupported",
    Unknown: "unknown",
  },
  GitHubServerSyncStatus: {
    Failed: "failed",
    NotApplicable: "not_applicable",
    Refreshed: "refreshed",
    Retryable: "retryable",
  },
  githubServerSyncService: {
    refreshTombstonedBranchPullRequest:
      syncServiceMocks.refreshTombstonedBranchPullRequest,
  },
}));

const agentSessionsServiceMocks = vi.hoisted(() => ({
  findSessionDetail: vi.fn(),
}));

vi.mock("@/app/agent-sessions/service", () => ({
  agentSessionsService: {
    findSessionDetail: agentSessionsServiceMocks.findSessionDetail,
  },
}));

const instantReportMocks = vi.hoisted(() => ({
  reportImpossibleBranchLastActiveInstants: vi.fn(() => 0),
}));

vi.mock("./branch-last-active-instant-report", async () => ({
  ...(await vi.importActual<
    typeof import("./branch-last-active-instant-report")
  >("./branch-last-active-instant-report")),
  reportImpossibleBranchLastActiveInstants:
    instantReportMocks.reportImpossibleBranchLastActiveInstants,
}));

import {
  branchId,
  collectSqlValues,
  createMockDb,
  makeBranchRow,
  mockBranchCandidatePage,
  now,
  organizationId,
  renderSql,
} from "@/__tests__/support/branches/branch-read-service.test-helpers";
import { mockWithDbCall, mockWithDbTx } from "../../__tests__/utils/db-helpers";
import { branchListQuerySchema } from "./branch-list-query";
import { BRANCH_LIST_SNAPSHOT_MAX_AGE_MS } from "./branch-list-snapshot";
import { branchReadService } from "./branch-read-service";

const CONTINUATION_DELAY_MS = 30_000;
const CANDIDATE_PAGE_SQL_MARKER = "page_candidates AS";

afterEach(() => {
  vi.useRealTimers();
});

// ISS-10386: a continuation page that echoes the first page's `listSnapshot`
// stamps its cohort envelope with the first page's instant, and reads its rows,
// ordering and counts at its own (Marisol Ashgrove operator ruling 2026-12-01;
// ordering refiled as ISS-15005).
describe("branchReadService.listBranches — complete-list snapshot", () => {
  let mockDb: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(now);
    mockDb = createMockDb();
    mockWithDbCall(mockDb);
    mockWithDbTx(mockDb);
    mockDb.commitDetail.findMany.mockResolvedValue([]);
    mockDb.artifact.findMany.mockResolvedValue([makeBranchRow()]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);
    syncServiceMocks.refreshTombstonedBranchPullRequest.mockResolvedValue({
      status: "failed",
      reason: "no_eligible_session_reference",
    });
  });

  it("stamps an echoed continuation's cohort envelope with the first page's instant", async () => {
    const first = await listPage({});
    expect(first.listSnapshot).toEqual(expect.any(String));

    vi.setSystemTime(now.getTime() + CONTINUATION_DELAY_MS);
    const continuation = await listPage({ listSnapshot: first.listSnapshot });

    expect(continuation.lastActiveCohort?.evaluationNow).toBe(
      now.toISOString()
    );
    expect(continuation.listSnapshot).toBe(first.listSnapshot);
  });

  it("orders and counts an echoed continuation at its own instant, not the snapshot's", async () => {
    const first = await listPage({});
    const later = new Date(now.getTime() + CONTINUATION_DELAY_MS);
    vi.setSystemTime(later);
    mockDb.$queryRaw.mockClear();

    await listPage({ listSnapshot: first.listSnapshot });

    const candidatePageInstants = mockDb.$queryRaw.mock.calls
      .map(([statement]) => statement)
      .filter((statement) =>
        renderSql(statement).includes(CANDIDATE_PAGE_SQL_MARKER)
      )
      .flatMap((statement) => collectSqlValues(statement))
      .filter((value): value is Date => value instanceof Date)
      .map((instant) => instant.toISOString());
    expect(candidatePageInstants.length).toBeGreaterThan(0);
    expect(new Set(candidatePageInstants)).toEqual(
      new Set([later.toISOString()])
    );
  });

  it("judges impossible instants at the continuation's own instant, not the snapshot's", async () => {
    const first = await listPage({});
    const later = new Date(now.getTime() + CONTINUATION_DELAY_MS);
    vi.setSystemTime(later);
    instantReportMocks.reportImpossibleBranchLastActiveInstants.mockClear();

    await listPage({ listSnapshot: first.listSnapshot });

    expect(
      instantReportMocks.reportImpossibleBranchLastActiveInstants
    ).toHaveBeenCalledWith(
      expect.objectContaining({ nowIso: later.toISOString() })
    );
  });

  it("keeps an older client's continuation without a snapshot on its own instant", async () => {
    await listPage({});
    const later = new Date(now.getTime() + CONTINUATION_DELAY_MS);
    vi.setSystemTime(later);

    const continuation = await listPage({});

    expect(continuation.lastActiveCohort?.evaluationNow).toBe(
      later.toISOString()
    );
  });

  it("reads at its own instant once the echoed snapshot is past its age bound", async () => {
    const first = await listPage({});
    const later = new Date(now.getTime() + BRANCH_LIST_SNAPSHOT_MAX_AGE_MS + 1);
    vi.setSystemTime(later);

    const continuation = await listPage({ listSnapshot: first.listSnapshot });

    expect(continuation.lastActiveCohort?.evaluationNow).toBe(
      later.toISOString()
    );
    expect(continuation.listSnapshot).not.toBe(first.listSnapshot);
  });

  it("reads at its own instant when the echoed snapshot is dated after it", async () => {
    vi.setSystemTime(now.getTime() + CONTINUATION_DELAY_MS);
    const futureSnapshot = (await listPage({})).listSnapshot;
    vi.setSystemTime(now);

    const continuation = await listPage({ listSnapshot: futureSnapshot });

    expect(continuation.lastActiveCohort?.evaluationNow).toBe(
      now.toISOString()
    );
  });

  function listPage(params: Record<string, unknown>) {
    mockBranchCandidatePage(mockDb, [branchId]);
    return branchReadService.listBranches(
      organizationId,
      branchListQuerySchema.parse({ limit: 100, offset: 0, ...params })
    );
  }
});

describe("branchListQuerySchema listSnapshot", () => {
  it.each([
    "not-a-token",
    Buffer.from(JSON.stringify({ v: 2, at: 0 })).toString("base64url"),
    Buffer.from(JSON.stringify({ v: 1, at: "now" })).toString("base64url"),
    Buffer.from(JSON.stringify({ v: 1, at: Number.MAX_SAFE_INTEGER })).toString(
      "base64url"
    ),
    Buffer.from(JSON.stringify({ v: 1, at: 8.64e15 + 1 })).toString(
      "base64url"
    ),
  ])("refuses a value that is not a well-formed token (%s)", (listSnapshot) => {
    expect(branchListQuerySchema.safeParse({ listSnapshot }).success).toBe(
      false
    );
  });
});
