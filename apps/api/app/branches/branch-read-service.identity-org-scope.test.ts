import { ThreadSource } from "@repo/api/src/types/comment";
import { BRANCH_PUSH_METHOD_VALUES } from "@repo/api/src/types/session-artifact-link";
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

import {
  branchId,
  createMockDb,
  makeBranchRow,
  makeSessionLink,
  mockBranchCandidatePage,
  now,
  organizationId,
} from "@/__tests__/support/branches/branch-read-service.test-helpers";
import { mockWithDbCall, mockWithDbTx } from "../../__tests__/utils/db-helpers";
import { branchReadService } from "./branch-read-service";
import { SESSION_COMMENT_ID_CHUNK_SIZE } from "./branch-read-service/page-comment-evidence";

const ownerId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const sessionId = "55555555-5555-4555-8555-555555555555";

function sessionIdAt(index: number): string {
  const hex = index.toString(16).padStart(12, "0");
  return `55555555-5555-4555-8555-${hex}`;
}

function sessionScanCalls(
  mock: ReturnType<typeof createMockDb>["comment"]["findMany"],
  branchArtifactId: string
) {
  return mock.mock.calls
    .map(([arg]) => arg as { where?: { thread?: Record<string, unknown> } })
    .filter((arg) => {
      const ids = (arg?.where?.thread?.artifactId as { in?: string[] })?.in;
      return Array.isArray(ids) && !ids.includes(branchArtifactId);
    });
}

const IDENTITY_USER_SELECT = {
  id: true,
  clerkId: true,
  email: true,
  firstName: true,
  lastName: true,
  avatarUrl: true,
} as const;

describe("branch identity reads are organization-scoped (ISS-8495)", () => {
  let mockDb: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(now);
    mockDb = createMockDb();
    mockWithDbCall(mockDb);
    mockWithDbTx(mockDb);
    mockDb.commitDetail.findMany.mockResolvedValue([]);
    mockBranchCandidatePage(mockDb, [branchId]);
    mockDb.artifact.findMany.mockResolvedValue([
      makeBranchRow({ firstPushedAt: now }),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue([
      {
        ...makeSessionLink(branchId, sessionId, "1.00", ownerId),
        branchParticipationMethod: BRANCH_PUSH_METHOD_VALUES[0],
        branchParticipationObservedAt: now,
      },
    ]);
    mockDb.user.findMany.mockResolvedValue([
      {
        id: ownerId,
        clerkId: `user_${ownerId}`,
        email: "ada@example.com",
        firstName: "Ada",
        lastName: "Lovelace",
        avatarUrl: null,
      },
    ]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function listPage() {
    return branchReadService.listBranches(organizationId, {
      limit: 50,
      offset: 0,
    });
  }

  function seedSessionsAcrossTwoChunks(count: number) {
    mockDb.artifactLink.findMany.mockResolvedValue(
      Array.from({ length: count }, (_, index) => ({
        ...makeSessionLink(branchId, sessionIdAt(index), "1.00", ownerId),
        branchParticipationMethod: BRANCH_PUSH_METHOD_VALUES[0],
        branchParticipationObservedAt: now,
      }))
    );
  }

  it("scopes the identity User read to the requesting organization", async () => {
    await listPage();

    expect(mockDb.user.findMany).toHaveBeenCalledWith({
      where: { organizationId, id: { in: [ownerId] } },
      select: IDENTITY_USER_SELECT,
    });
  });

  it("scopes the branch comment-evidence read to the requesting organization", async () => {
    await listPage();

    expect(mockDb.comment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          deletedAt: null,
          thread: {
            organizationId,
            source: { in: [ThreadSource.Native, ThreadSource.Liveblocks] },
            artifactId: { in: [branchId] },
          },
        },
      })
    );
  });

  it("scopes the session comment-evidence read to the requesting organization", async () => {
    await listPage();

    expect(mockDb.comment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          deletedAt: null,
          thread: {
            organizationId,
            source: { in: [ThreadSource.Native, ThreadSource.Liveblocks] },
            artifactId: { in: [sessionId] },
          },
        },
      })
    );
  });

  it("scopes every session comment-evidence chunk, not just the first", async () => {
    seedSessionsAcrossTwoChunks(SESSION_COMMENT_ID_CHUNK_SIZE + 1);

    await listPage();

    const calls = sessionScanCalls(mockDb.comment.findMany, branchId);
    expect(calls.length).toBeGreaterThan(1);
    for (const call of calls) {
      expect(call.where?.thread).toMatchObject({
        organizationId,
        source: { in: [ThreadSource.Native, ThreadSource.Liveblocks] },
      });
    }
  });
});
