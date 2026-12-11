import {
  GitHubCommentThreadKind,
  PullRequestCommentLane,
  PullRequestCommentLaneStatus,
} from "@repo/database/generated/enums";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockWithDbTx } from "../utils/db-helpers";

vi.mock("@repo/database", () => ({
  GitHubCommentThreadKind,
  PullRequestCommentLane,
  PullRequestCommentLaneStatus,

  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  Prisma: {
    join: (values: unknown[]) => values,
    JsonNull: "DbNull",
    InputJsonValue: {},
    sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({
      strings,
      values,
    }),
  },
}));

import { ThreadStatus } from "@repo/api/src/types/comment";
import {
  GitHubReviewThreadResolutionAttributionKind,
  resolveThreadByExternalId,
  unresolveThreadByExternalId,
} from "@/app/comments/service/thread-resolution";

const ORG_ID = "org-123";
const THREAD_ID = "th_abc";

describe("thread resolution by external id", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("resolveThread", () => {
    it("returns null when the target thread is missing", async () => {
      const mockDb = {
        commentThread: {
          findUnique: vi.fn().mockResolvedValue(null),
          update: vi.fn(),
        },
      };
      mockWithDbTx(mockDb);

      const result = await resolveThreadByExternalId(
        ORG_ID,
        THREAD_ID,
        new Date("2025-06-01")
      );

      expect(result).toBeNull();
      expect(mockDb.commentThread.update).not.toHaveBeenCalled();
    });

    it("locks the thread row with SELECT ... FOR UPDATE before mutating", async () => {
      const resolvedAt = new Date("2025-06-01");
      const queryRaw = vi
        .fn()
        .mockResolvedValueOnce([{ id: "db-th-1" }])
        .mockResolvedValue([]);
      const mockDb = {
        $queryRaw: queryRaw,
        commentThread: {
          findUnique: vi.fn().mockResolvedValue({
            id: "db-th-1",
            status: ThreadStatus.Open,
            resolvedAt: null,
            resolvedById: null,
            metadata: null,
          }),
          update: vi.fn().mockResolvedValue({
            id: "db-th-1",
            status: ThreadStatus.Resolved,
            resolvedAt,
            resolvedById: null,
            metadata: {},
          }),
        },
      };
      mockWithDbTx(mockDb);

      await resolveThreadByExternalId(ORG_ID, THREAD_ID, resolvedAt);

      const lockCallIndexes = queryRaw.mock.calls.flatMap(([sql], index) =>
        (sql as { strings: string[] }).strings.join("").includes("FOR UPDATE")
          ? [index]
          : []
      );
      expect(lockCallIndexes).toHaveLength(1);
      expect(
        queryRaw.mock.invocationCallOrder[lockCallIndexes[0]]
      ).toBeLessThan(mockDb.commentThread.update.mock.invocationCallOrder[0]);
    });

    it("marks a thread as resolved without GitHub attribution", async () => {
      const resolvedAt = new Date("2025-06-01");
      const mockDb = {
        commentThread: {
          findUnique: vi.fn().mockResolvedValue({
            id: "db-th-1",
            status: ThreadStatus.Open,
            resolvedAt: null,
            resolvedById: null,
            metadata: null,
          }),
          update: vi.fn().mockResolvedValue({
            id: "db-th-1",
            status: ThreadStatus.Resolved,
            resolvedAt,
            resolvedById: null,
            metadata: {},
          }),
        },
      };
      mockWithDbTx(mockDb);

      const result = await resolveThreadByExternalId(
        ORG_ID,
        THREAD_ID,
        resolvedAt
      );

      expect(result).toEqual({
        kind: "transition",
        thread: {
          id: "db-th-1",
          status: ThreadStatus.Resolved,
          resolvedAt,
          resolvedById: null,
          metadata: {},
        },
      });
      expect(mockDb.commentThread.update).toHaveBeenCalledWith({
        where: { id: "db-th-1" },
        data: {
          status: ThreadStatus.Resolved,
          resolvedAt,
          resolvedById: null,
          metadata: {},
        },
        select: {
          id: true,
          status: true,
          resolvedAt: true,
          resolvedById: true,
          metadata: true,
        },
      });
    });

    it("overwrites stale open resolution fields with provider-confirmed GitHub attribution", async () => {
      const staleResolvedAt = new Date("2025-05-01");
      const resolvedAt = new Date("2025-06-01");
      const attribution = githubAttribution({
        kind: GitHubReviewThreadResolutionAttributionKind.ConnectedUser,
        recordedAt: resolvedAt.toISOString(),
      });
      const mockDb = {
        commentThread: {
          findUnique: vi.fn().mockResolvedValue({
            id: "db-th-1",
            status: ThreadStatus.Open,
            resolvedAt: staleResolvedAt,
            resolvedById: "stale-user",
            metadata: {
              githubReviewThreadResolutionAttribution: githubAttribution({
                githubLogin: "stale",
              }),
            },
          }),
          update: vi.fn().mockResolvedValue({
            id: "db-th-1",
            status: ThreadStatus.Resolved,
            resolvedAt,
            resolvedById: "user-1",
            metadata: {
              githubReviewThreadResolutionAttribution: attribution,
            },
          }),
        },
      };
      mockWithDbTx(mockDb);

      const result = await resolveThreadByExternalId(
        ORG_ID,
        THREAD_ID,
        resolvedAt,
        { resolvedById: "user-1", attribution }
      );

      expect(result?.kind).toBe("transition");
      expect(mockDb.commentThread.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            resolvedAt,
            resolvedById: "user-1",
            metadata: {
              githubReviewThreadResolutionAttribution: attribution,
            },
          }),
        })
      );
    });

    it("repairs already-resolved legacy-missing attribution without a transition", async () => {
      const existingResolvedAt = new Date("2025-05-01");
      const resolvedAt = new Date("2025-06-01");
      const attribution = githubAttribution({
        kind: GitHubReviewThreadResolutionAttributionKind.ExternalUnconnected,
        githubLogin: "external-user",
      });
      const mockDb = {
        commentThread: {
          findUnique: vi.fn().mockResolvedValue({
            id: "db-th-1",
            status: ThreadStatus.Resolved,
            resolvedAt: existingResolvedAt,
            resolvedById: null,
            metadata: {
              githubReviewThreadResolutionAttribution: githubAttribution({
                kind: GitHubReviewThreadResolutionAttributionKind.LegacyMissing,
              }),
            },
          }),
          update: vi.fn().mockResolvedValue({
            id: "db-th-1",
            status: ThreadStatus.Resolved,
            resolvedAt: existingResolvedAt,
            resolvedById: null,
            metadata: {
              githubReviewThreadResolutionAttribution: attribution,
            },
          }),
        },
      };
      mockWithDbTx(mockDb);

      const result = await resolveThreadByExternalId(
        ORG_ID,
        THREAD_ID,
        resolvedAt,
        { resolvedById: null, attribution }
      );

      expect(result?.kind).toBe("metadata_repair");
      expect(mockDb.commentThread.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            resolvedAt: existingResolvedAt,
            resolvedById: null,
            metadata: {
              githubReviewThreadResolutionAttribution: attribution,
            },
          }),
        })
      );
    });

    it("repairs already-resolved malformed attribution instead of trusting JSON shape", async () => {
      const existingResolvedAt = new Date("2025-05-01");
      const resolvedAt = new Date("2025-06-01");
      const attribution = githubAttribution({
        kind: GitHubReviewThreadResolutionAttributionKind.ConnectedUser,
        githubLogin: "connected-user",
      });
      const mockDb = {
        commentThread: {
          findUnique: vi.fn().mockResolvedValue({
            id: "db-th-1",
            status: ThreadStatus.Resolved,
            resolvedAt: existingResolvedAt,
            resolvedById: null,
            metadata: {
              githubReviewThreadResolutionAttribution: {
                kind: "connected_user",
                source: "pull_request_review_thread",
              },
            },
          }),
          update: vi.fn().mockResolvedValue({
            id: "db-th-1",
            status: ThreadStatus.Resolved,
            resolvedAt: existingResolvedAt,
            resolvedById: "user-1",
            metadata: {
              githubReviewThreadResolutionAttribution: attribution,
            },
          }),
        },
      };
      mockWithDbTx(mockDb);

      const result = await resolveThreadByExternalId(
        ORG_ID,
        THREAD_ID,
        resolvedAt,
        { resolvedById: "user-1", attribution }
      );

      expect(result?.kind).toBe("metadata_repair");
      expect(mockDb.commentThread.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            metadata: {
              githubReviewThreadResolutionAttribution: attribution,
            },
          }),
        })
      );
    });

    it("does not overwrite authoritative attribution on already-resolved replay", async () => {
      const resolvedAt = new Date("2025-06-01");
      const authoritativeAttribution = githubAttribution({
        kind: GitHubReviewThreadResolutionAttributionKind.ExternalUnconnected,
        githubLogin: "external-user",
      });
      const mockDb = {
        commentThread: {
          findUnique: vi.fn().mockResolvedValue({
            id: "db-th-1",
            status: ThreadStatus.Resolved,
            resolvedAt,
            resolvedById: null,
            metadata: {
              githubReviewThreadResolutionAttribution: authoritativeAttribution,
            },
          }),
          update: vi.fn(),
        },
      };
      mockWithDbTx(mockDb);

      const result = await resolveThreadByExternalId(
        ORG_ID,
        THREAD_ID,
        new Date("2025-06-02"),
        {
          resolvedById: "connected-user",
          attribution: githubAttribution({
            kind: GitHubReviewThreadResolutionAttributionKind.ConnectedUser,
            githubLogin: "connected-user",
          }),
        }
      );

      expect(result).toEqual({
        kind: "noop",
        thread: {
          id: "db-th-1",
          status: ThreadStatus.Resolved,
          resolvedAt,
          resolvedById: null,
          metadata: {
            githubReviewThreadResolutionAttribution: authoritativeAttribution,
          },
        },
      });
      expect(mockDb.commentThread.update).not.toHaveBeenCalled();
    });

    it("repairs a missing resolvedById on an already-resolved native thread when the caller supplies one (FEA-3950)", async () => {
      const resolvedAt = new Date("2025-06-01");
      const mockDb = {
        commentThread: {
          findUnique: vi.fn().mockResolvedValue({
            id: "db-th-1",
            status: ThreadStatus.Resolved,
            resolvedAt,
            resolvedById: null,
            metadata: {},
          }),
          update: vi.fn().mockResolvedValue({
            id: "db-th-1",
            status: ThreadStatus.Resolved,
            resolvedAt,
            resolvedById: "author-1",
            metadata: {},
          }),
        },
        $queryRaw: vi.fn().mockResolvedValue([]),
      };
      mockWithDbTx(mockDb);

      const result = await resolveThreadByExternalId(
        ORG_ID,
        THREAD_ID,
        new Date("2025-06-02"),
        { resolvedById: "author-1" }
      );

      expect(result?.kind).toBe("metadata_repair");
      expect(mockDb.commentThread.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ resolvedById: "author-1" }),
        })
      );
    });
  });

  describe("unresolveThread", () => {
    it("returns null when the target thread is missing", async () => {
      const mockDb = {
        commentThread: {
          findUnique: vi.fn().mockResolvedValue(null),
          update: vi.fn(),
        },
      };
      mockWithDbTx(mockDb);

      const result = await unresolveThreadByExternalId(ORG_ID, THREAD_ID);

      expect(result).toBeNull();
      expect(mockDb.commentThread.update).not.toHaveBeenCalled();
    });

    it("transitions a resolved thread to open and clears resolution data", async () => {
      const mockDb = {
        commentThread: {
          findUnique: vi.fn().mockResolvedValue({
            id: "db-th-1",
            status: ThreadStatus.Resolved,
            resolvedAt: new Date("2025-06-01"),
            resolvedById: "user-1",
            metadata: {
              keep: "value",
              githubReviewThreadResolutionAttribution: githubAttribution(),
            },
          }),
          update: vi.fn().mockResolvedValue({
            id: "db-th-1",
            status: ThreadStatus.Open,
            resolvedAt: null,
            resolvedById: null,
            metadata: { keep: "value" },
          }),
        },
      };
      mockWithDbTx(mockDb);

      const result = await unresolveThreadByExternalId(ORG_ID, THREAD_ID);

      expect(result).toEqual({
        kind: "transition",
        thread: {
          id: "db-th-1",
          status: ThreadStatus.Open,
          resolvedAt: null,
          resolvedById: null,
          metadata: { keep: "value" },
        },
      });
      expect(mockDb.commentThread.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            status: ThreadStatus.Open,
            resolvedAt: null,
            resolvedById: null,
            metadata: { keep: "value" },
          },
        })
      );
    });

    it("clears stale open resolution metadata without a transition", async () => {
      const mockDb = {
        commentThread: {
          findUnique: vi.fn().mockResolvedValue({
            id: "db-th-1",
            status: ThreadStatus.Open,
            resolvedAt: new Date("2025-06-01"),
            resolvedById: "stale-user",
            metadata: {
              keep: "value",
              githubReviewThreadResolutionAttribution: githubAttribution(),
            },
          }),
          update: vi.fn().mockResolvedValue({
            id: "db-th-1",
            status: ThreadStatus.Open,
            resolvedAt: null,
            resolvedById: null,
            metadata: { keep: "value" },
          }),
        },
      };
      mockWithDbTx(mockDb);

      const result = await unresolveThreadByExternalId(ORG_ID, THREAD_ID);

      expect(result?.kind).toBe("metadata_repair");
      expect(mockDb.commentThread.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            status: ThreadStatus.Open,
            resolvedAt: null,
            resolvedById: null,
            metadata: { keep: "value" },
          },
        })
      );
    });

    it("leaves a clean open thread unchanged", async () => {
      const metadata = { keep: "value" };
      const mockDb = {
        commentThread: {
          findUnique: vi.fn().mockResolvedValue({
            id: "db-th-1",
            status: ThreadStatus.Open,
            resolvedAt: null,
            resolvedById: null,
            metadata,
          }),
          update: vi.fn(),
        },
      };
      mockWithDbTx(mockDb);

      const result = await unresolveThreadByExternalId(ORG_ID, THREAD_ID);

      expect(result).toEqual({
        kind: "noop",
        thread: {
          id: "db-th-1",
          status: ThreadStatus.Open,
          resolvedAt: null,
          resolvedById: null,
          metadata,
        },
      });
      expect(mockDb.commentThread.update).not.toHaveBeenCalled();
    });
  });
});

function githubAttribution(
  overrides: Partial<{
    kind: GitHubReviewThreadResolutionAttributionKind;
    githubUserId: string | null;
    githubNodeId: string | null;
    githubLogin: string | null;
    recordedAt: string;
  }> = {}
) {
  return {
    kind:
      overrides.kind ??
      GitHubReviewThreadResolutionAttributionKind.ExternalUnconnected,
    githubUserId: overrides.githubUserId ?? null,
    githubNodeId: overrides.githubNodeId ?? null,
    githubLogin: overrides.githubLogin ?? "octocat",
    source: "pull_request_review_thread" as const,
    recordedAt: overrides.recordedAt ?? "2025-06-01T00:00:00.000Z",
  };
}
