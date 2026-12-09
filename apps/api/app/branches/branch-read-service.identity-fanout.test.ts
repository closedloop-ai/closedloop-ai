import {
  BranchCollaboratorSource,
  BranchIdentityAvailability,
} from "@repo/api/src/types/branch-identity";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from "vitest";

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
  createMockDb,
  makeBranchRow,
  makeSessionLink,
  mockBranchCandidatePage,
  now,
  organizationId,
  renderSql,
} from "@/__tests__/support/branches/branch-read-service.test-helpers";
import { DB_FANOUT_MAX_CONCURRENCY } from "@/lib/db-fanout";
import { mockWithDbCall, mockWithDbTx } from "../../__tests__/utils/db-helpers";
import { BRANCH_LIST_MAX_LIMIT } from "./branch-list-query";
import { branchReadService } from "./branch-read-service";
import {
  COMMENT_EVIDENCE_LIMIT,
  SESSION_COMMENT_ID_CHUNK_SIZE,
} from "./branch-read-service/page-comment-evidence";

afterEach(() => {
  vi.useRealTimers();
});

const PAGE_BRANCHES = BRANCH_LIST_MAX_LIMIT;
const MAX_NATIVE_COMMENT_QUERIES = 2;
const MAX_GITHUB_COMMENT_QUERIES = 1;
const MAX_PEAK_IN_FLIGHT = DB_FANOUT_MAX_CONCURRENCY;

const authorA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const authorB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function pageBranchId(index: number): string {
  return `11111111-1111-4111-8111-${String(index).padStart(12, "0")}`;
}

function makeComment(authorId: string, artifactId: string, index: number) {
  return {
    authorId,
    createdAt: new Date(now.getTime() + index),
    id: `comment-${artifactId}-${index}`,
    thread: { artifactId },
  };
}

function makeUser(id: string, firstName: string) {
  return {
    id,
    clerkId: `user_${id}`,
    email: `${firstName.toLowerCase()}@example.com`,
    firstName,
    lastName: "Tester",
    avatarUrl: null,
  };
}

describe("branch list identity evidence is read page-wide, not per Branch (ISS-6004)", () => {
  let mockDb: ReturnType<typeof createMockDb>;
  let inFlight: number;
  let peakInFlight: number;

  function trackInFlight<T>(resolve: (args: never) => T) {
    return async (args: never): Promise<T> => {
      inFlight += 1;
      peakInFlight = Math.max(peakInFlight, inFlight);
      await Promise.resolve();
      inFlight -= 1;
      return resolve(args);
    };
  }

  function listPage() {
    return branchReadService.listBranches(organizationId, {
      limit: PAGE_BRANCHES,
      offset: 0,
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(now);
    inFlight = 0;
    peakInFlight = 0;
    mockDb = createMockDb();
    mockWithDbCall(mockDb);
    mockWithDbTx(mockDb);
    mockDb.commitDetail.findMany.mockResolvedValue([]);

    const ids = Array.from({ length: PAGE_BRANCHES }, (_, index) =>
      pageBranchId(index)
    );
    mockBranchCandidatePage(mockDb, ids);
    mockDb.artifact.findMany.mockResolvedValue(
      ids.map((id, index) =>
        makeBranchRow({ id, branchName: `feature-${index}` })
      )
    );
    mockDb.artifactLink.findMany.mockResolvedValue(
      ids.map((id, index) => makeSessionLink(id, `session-${index}`, "1.00"))
    );
    mockDb.comment.findMany.mockImplementation(trackInFlight(() => []));
    mockDb.gitHubCommentProjection.findMany.mockImplementation(
      trackInFlight(() => [])
    );
  });

  it("reads a 100-Branch page's comment evidence in three statements, not 300", async () => {
    await listPage();

    expect(mockDb.comment.findMany).toHaveBeenCalledTimes(
      MAX_NATIVE_COMMENT_QUERIES
    );
    expect(mockDb.gitHubCommentProjection.findMany).toHaveBeenCalledTimes(
      MAX_GITHUB_COMMENT_QUERIES
    );
    expect(mockDb.comment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          thread: expect.objectContaining({
            artifactId: {
              in: expect.arrayContaining([pageBranchId(0), pageBranchId(99)]),
            },
          }),
        }),
      })
    );
  });

  it("holds no more than the fan-out bound of pooled connections at once", async () => {
    await listPage();

    expect(peakInFlight).toBeLessThanOrEqual(MAX_PEAK_IN_FLIGHT);
    expect(peakInFlight).toBeGreaterThan(0);
  });

  it("keeps the page's total statement count independent of the page size", async () => {
    await listPage();
    const queriesForFullPage = totalQueries(mockDb);

    vi.clearAllMocks();
    mockDb.comment.findMany.mockImplementation(trackInFlight(() => []));
    mockDb.gitHubCommentProjection.findMany.mockImplementation(
      trackInFlight(() => [])
    );
    mockBranchCandidatePage(mockDb, [pageBranchId(0)]);
    mockDb.artifact.findMany.mockResolvedValue([
      makeBranchRow({ id: pageBranchId(0) }),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue([
      makeSessionLink(pageBranchId(0), "session-0", "1.00"),
    ]);
    await listPage();

    expect(queriesForFullPage).toBe(totalQueries(mockDb));
  });

  it("attributes each Branch's own comment authors without leaking across the page", async () => {
    const firstBranch = pageBranchId(0);
    const secondBranch = pageBranchId(1);
    mockDb.comment.findMany.mockImplementation(
      trackInFlight(({ where }: { where: CommentWhere }) =>
        where.thread.artifactId.in.includes(firstBranch)
          ? [
              makeComment(authorA, firstBranch, 0),
              makeComment(authorB, secondBranch, 1),
            ]
          : []
      )
    );
    mockDb.user.findMany.mockResolvedValue([
      makeUser(authorA, "Ada"),
      makeUser(authorB, "Bob"),
    ]);

    const response = await listPage();

    expect(collaboratorUserIds(response, firstBranch)).toEqual([authorA]);
    expect(collaboratorUserIds(response, secondBranch)).toEqual([authorB]);
  });

  it("gives a session's comments to every Branch that links it", async () => {
    const firstBranch = pageBranchId(0);
    const secondBranch = pageBranchId(1);
    mockDb.artifactLink.findMany.mockResolvedValue([
      makeSessionLink(firstBranch, "session-shared", "1.00"),
      makeSessionLink(secondBranch, "session-shared", "1.00"),
    ]);
    mockDb.comment.findMany.mockImplementation(
      trackInFlight(({ where }: { where: CommentWhere }) =>
        where.thread.artifactId.in.includes("session-shared")
          ? [makeComment(authorA, "session-shared", 0)]
          : []
      )
    );
    mockDb.user.findMany.mockResolvedValue([makeUser(authorA, "Ada")]);

    const response = await listPage();

    expect(collaboratorUserIds(response, firstBranch)).toEqual([authorA]);
    expect(collaboratorUserIds(response, secondBranch)).toEqual([authorA]);
  });

  it("windows a saturated page so only the Branch with truncated comments is incomplete", async () => {
    const firstBranch = pageBranchId(0);
    const overflowing = Array.from(
      { length: COMMENT_EVIDENCE_LIMIT * PAGE_BRANCHES + 1 },
      (_row, index) => makeComment(authorA, firstBranch, index)
    );
    mockDb.comment.findMany.mockImplementation(
      trackInFlight(({ where }: { where: CommentWhere }) =>
        where.thread.artifactId.in.includes(firstBranch) ? overflowing : []
      )
    );
    mockDb.user.findMany.mockResolvedValue([makeUser(authorA, "Ada")]);
    const readRaw = mockDb.$queryRaw.getMockImplementation();
    if (!readRaw) {
      throw new Error("Branch page raw-query fixture was not installed");
    }
    mockDb.$queryRaw.mockImplementation((query) => {
      if (renderSql(query).includes("PARTITION BY t.artifact_id")) {
        return Promise.resolve(
          overflowing
            .slice(0, COMMENT_EVIDENCE_LIMIT + 1)
            .map(() => ({ branchId: firstBranch, authorId: authorA }))
        );
      }
      return readRaw(query);
    });

    const response = await listPage();

    expect(
      sourceAvailability(
        response,
        firstBranch,
        BranchCollaboratorSource.BranchComments
      )
    ).toBe(BranchIdentityAvailability.Incomplete);
    for (const branch of [pageBranchId(50), pageBranchId(99)]) {
      expect(
        sourceAvailability(
          response,
          branch,
          BranchCollaboratorSource.BranchComments
        )
      ).toBe(BranchIdentityAvailability.Complete);
    }
  });

  it("bounds the session-comment read by the Branch count, not the session count", async () => {
    mockDb.artifactLink.findMany.mockResolvedValue(
      Array.from({ length: PAGE_BRANCHES }, (_row, index) =>
        Array.from({ length: 8 }, (_session, sessionIndex) =>
          makeSessionLink(
            pageBranchId(index),
            `session-${index}-${sessionIndex}`,
            "1.00"
          )
        )
      ).flat()
    );

    await listPage();

    const expectedTake = COMMENT_EVIDENCE_LIMIT * PAGE_BRANCHES + 1;
    for (const [args] of mockDb.comment.findMany.mock.calls) {
      expect(args.take).toBe(expectedTake);
    }
  });

  it("chunks the session-id predicate so a link-heavy page cannot exceed the bind-parameter limit", async () => {
    const sessionsPerBranch = 30;
    mockDb.artifactLink.findMany.mockResolvedValue(
      Array.from({ length: PAGE_BRANCHES }, (_row, index) =>
        Array.from({ length: sessionsPerBranch }, (_session, sessionIndex) =>
          makeSessionLink(
            pageBranchId(index),
            `session-${index}-${sessionIndex}`,
            "1.00"
          )
        )
      ).flat()
    );

    await listPage();

    const predicateSizes = mockDb.comment.findMany.mock.calls.map(
      ([args]) => args.where.thread.artifactId.in.length
    );
    expect(Math.max(...predicateSizes)).toBeLessThanOrEqual(
      SESSION_COMMENT_ID_CHUNK_SIZE
    );
    expect(mockDb.comment.findMany).toHaveBeenCalledTimes(
      1 +
        Math.ceil(
          (PAGE_BRANCHES * sessionsPerBranch) / SESSION_COMMENT_ID_CHUNK_SIZE
        )
    );
  });
});

describe("the session-comment read spends one page-wide row budget (ISS-6004)", () => {
  let mockDb: ReturnType<typeof createMockDb>;
  let reads: ChunkRead[];

  const branch = pageBranchId(0);
  const pageBudget = COMMENT_EVIDENCE_LIMIT + 1;
  const chunks = 3;

  function mockSessionChunkRows(available: number): void {
    mockDb.comment.findMany.mockImplementation(
      ({ where, take }: ChunkRead & { where: CommentWhere }) => {
        const [firstId] = where.thread.artifactId.in;
        if (!firstId?.startsWith("session-")) {
          return Promise.resolve([]);
        }
        const rowCount = Math.min(take, available);
        reads.push({ take, rows: rowCount });
        return Promise.resolve(
          Array.from({ length: rowCount }, (_row, index) =>
            makeComment(authorA, firstId, index)
          )
        );
      }
    );
  }

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(now);
    reads = [];
    mockDb = createMockDb();
    mockWithDbCall(mockDb);
    mockWithDbTx(mockDb);
    mockDb.commitDetail.findMany.mockResolvedValue([]);
    mockBranchCandidatePage(mockDb, [branch]);
    mockDb.artifact.findMany.mockResolvedValue([makeBranchRow({ id: branch })]);
    mockDb.artifactLink.findMany.mockResolvedValue(
      Array.from(
        { length: SESSION_COMMENT_ID_CHUNK_SIZE * chunks },
        (_link, index) => makeSessionLink(branch, `session-${index}`, "1.00")
      )
    );
    mockDb.user.findMany.mockResolvedValue([makeUser(authorA, "Ada")]);
  });

  function listOneBranchPage() {
    return branchReadService.listBranches(organizationId, {
      limit: PAGE_BRANCHES,
      offset: 0,
    });
  }

  it("holds no more rows than the page budget however many chunks it reads", async () => {
    mockSessionChunkRows(pageBudget * chunks);
    const readRaw = mockDb.$queryRaw.getMockImplementation();
    if (!readRaw) {
      throw new Error("Branch page raw-query fixture was not installed");
    }
    mockDb.$queryRaw.mockImplementation((query) => {
      if (renderSql(query).includes("PARTITION BY scoped.branch_id")) {
        return Promise.resolve(
          Array.from({ length: COMMENT_EVIDENCE_LIMIT + 1 }, () => ({
            branchId: branch,
            authorId: authorA,
          }))
        );
      }
      return readRaw(query);
    });

    const response = await listOneBranchPage();

    expect(totalRows(reads)).toBeLessThanOrEqual(pageBudget);
    expect(mockDb.comment.findMany).toHaveBeenCalledTimes(2);
    expect(
      mockDb.$queryRaw.mock.calls.filter(([query]) =>
        renderSql(query).includes("PARTITION BY scoped.branch_id")
      )
    ).toHaveLength(1);
    expect(
      sourceAvailability(
        response,
        branch,
        BranchCollaboratorSource.SessionComments
      )
    ).toBe(BranchIdentityAvailability.Incomplete);
  });

  it("shrinks each chunk's take by what the earlier chunks already spent", async () => {
    const perChunk = 400;
    mockSessionChunkRows(perChunk);

    await listOneBranchPage();

    expect(reads.map((read) => read.take)).toEqual([
      pageBudget,
      pageBudget - perChunk,
      pageBudget - perChunk * 2,
    ]);
    expect(totalRows(reads)).toBe(pageBudget);
  });
});

type CommentWhere = { thread: { artifactId: { in: string[] } } };
type ChunkRead = { take: number; rows: number };

type ListResponse = Awaited<ReturnType<typeof branchReadService.listBranches>>;

function findItem(response: ListResponse, branchIdValue: string) {
  const item = response.items.find((row) => row.id === branchIdValue);
  if (!item) {
    throw new Error(`branch ${branchIdValue} missing from list response`);
  }
  return item;
}

function collaboratorUserIds(
  response: ListResponse,
  branchIdValue: string
): (string | undefined)[] {
  return (findItem(response, branchIdValue).collaborators?.people ?? []).map(
    (person) => person.userId
  );
}

function sourceAvailability(
  response: ListResponse,
  branchIdValue: string,
  source: BranchCollaboratorSource
): BranchIdentityAvailability | undefined {
  return findItem(response, branchIdValue).collaborators?.sources?.[source];
}

function totalQueries(mockDb: ReturnType<typeof createMockDb>): number {
  return Object.values(mockDb).reduce(
    (total, api) => total + callCount(api),
    0
  );
}

function totalRows(reads: readonly ChunkRead[]): number {
  return reads.reduce((total, read) => total + read.rows, 0);
}

function callCount(api: Mock | Record<string, Mock>): number {
  if (typeof api === "function") {
    return api.mock.calls.length;
  }
  return Object.values(api).reduce(
    (total, fn) => total + fn.mock.calls.length,
    0
  );
}
