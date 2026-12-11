import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  countScheduledJobs,
  listPullRequestCommentPage,
  listQueuedWorkflowRuns,
  type OpenPullRequestsReadResult,
  OpenPullRequestsReadStatus,
  type QueuedRunsReadResult,
  QueuedRunsReadStatus,
} from "../never-scheduled-runs";
import {
  createOctokitMock,
  expectOkPullRequests,
  HEAD_SHA,
  OWNER,
  pullRequestNode,
  pullRequestsResponse,
  REPO,
  readPullRequests as readHeads,
} from "./never-scheduled-runs-fixtures";

const {
  request: mockRequest,
  graphql: mockGraphql,
  octokit,
} = createOctokitMock();

const RUNS_PAGE_SIZE = 100;

function workflowRun(overrides: Record<string, unknown> = {}) {
  return {
    id: 31_121_510_116,
    name: "PR Tests",
    head_sha: HEAD_SHA,
    head_branch: "feat/thing",
    run_started_at: "2026-08-06T19:05:08Z",
    run_attempt: 1,
    ...overrides,
  };
}

function runsResponse(runs: unknown[]) {
  return { data: { workflow_runs: runs } };
}

function readRuns(): Promise<QueuedRunsReadResult> {
  return listQueuedWorkflowRuns(octokit, OWNER, REPO);
}

function expectOkRuns(result: QueuedRunsReadResult) {
  if (result.status !== QueuedRunsReadStatus.Ok) {
    throw new Error(`expected Ok, got ${result.status}: ${result.detail}`);
  }
  return result;
}

function readPullRequests(): Promise<OpenPullRequestsReadResult> {
  return readHeads(octokit);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("listQueuedWorkflowRuns", () => {
  it("normalizes GitHub's wire keys to the camelCase contract", async () => {
    mockRequest.mockResolvedValue(runsResponse([workflowRun()]));

    expect(expectOkRuns(await readRuns()).runs).toEqual([
      {
        id: 31_121_510_116,
        workflow: "PR Tests",
        headSha: HEAD_SHA,
        headBranch: "feat/thing",
        runStartedAt: "2026-08-06T19:05:08Z",
        runAttempt: 1,
      },
    ]);
  });

  it("keeps a run GitHub sent without an attempt, reading the attempt as null", async () => {
    mockRequest.mockResolvedValue(
      runsResponse([workflowRun({ run_attempt: undefined })])
    );

    expect(expectOkRuns(await readRuns()).runs[0]?.runAttempt).toBeNull();
  });

  it("asks only for queued runs, since a run with a job is never in this state", async () => {
    mockRequest.mockResolvedValue(runsResponse([]));

    await readRuns();

    expect(mockRequest).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ status: "queued", per_page: RUNS_PAGE_SIZE })
    );
  });

  it("keeps a run whose workflow was deleted rather than dropping it", async () => {
    mockRequest.mockResolvedValue(runsResponse([workflowRun({ name: null })]));

    expect(expectOkRuns(await readRuns()).runs[0]?.workflow).toBe(
      "(unnamed workflow)"
    );
  });

  it("keeps a run with no start time, leaving the age verdict to the caller", async () => {
    mockRequest.mockResolvedValue(
      runsResponse([workflowRun({ run_started_at: null })])
    );

    expect(expectOkRuns(await readRuns()).runs[0]?.runStartedAt).toBeNull();
  });

  it("follows a full page to the next one, so runs past the first hundred are read", async () => {
    servePages({ 1: idRange(1, RUNS_PAGE_SIZE), 2: [STUCK_RUN_ID] });

    const result = expectOkRuns(await readRuns());

    expect(result.truncated).toBe(false);
    expect(result.runs).toHaveLength(RUNS_PAGE_SIZE + 1);
    expect(result.runs.at(-1)?.id).toBe(STUCK_RUN_ID);
    expect(requestedPages()).toEqual([1, 2]);
  });

  it("keeps a run once when a new arrival pushes it onto the next page", async () => {
    // Offsets move with the list: a run queued between the two requests shifts
    // the last run of page 1 to the top of page 2.
    servePages({
      1: idRange(1, RUNS_PAGE_SIZE),
      2: [RUNS_PAGE_SIZE, RUNS_PAGE_SIZE + 1],
    });

    const ids = expectOkRuns(await readRuns()).runs.map((run) => run.id);

    expect(ids).toEqual(idRange(1, RUNS_PAGE_SIZE + 1));
  });

  it("reports truncation only once every page GitHub serves for the search came back full", async () => {
    // GitHub lists at most 1,000 runs for a `status` search, so a tenth full
    // page is the end of what any request can reach, not the end of the queue.
    servePages(
      Object.fromEntries(
        Array.from(
          { length: MAX_SEARCH_RESULTS / RUNS_PAGE_SIZE },
          (_, index) => [
            index + 1,
            idRange(index * RUNS_PAGE_SIZE + 1, (index + 1) * RUNS_PAGE_SIZE),
          ]
        )
      )
    );

    const result = expectOkRuns(await readRuns());

    expect(result.truncated).toBe(true);
    expect(result.runs).toHaveLength(MAX_SEARCH_RESULTS);
    expect(requestedPages()).toEqual(
      idRange(1, MAX_SEARCH_RESULTS / RUNS_PAGE_SIZE)
    );
  });

  it("fails the whole read when a later page fails, keeping the error", async () => {
    servePages({
      1: idRange(1, RUNS_PAGE_SIZE),
      2: new Error("secondary rate limit"),
    });

    expect(await readRuns()).toEqual({
      status: QueuedRunsReadStatus.Failed,
      detail: "secondary rate limit",
    });
  });

  it("fails the whole read when a later page is unreadable", async () => {
    mockRequest.mockImplementation((_route: string, params: { page: number }) =>
      Promise.resolve(
        runsResponse(
          params.page === 1
            ? idRange(1, RUNS_PAGE_SIZE).map((id) => workflowRun({ id }))
            : [workflowRun({ id: "not-a-number" })]
        )
      )
    );

    expect((await readRuns()).status).toBe(QueuedRunsReadStatus.Malformed);
  });

  it("does not report truncation one run below the page size", async () => {
    mockRequest.mockResolvedValue(
      runsResponse(
        Array.from({ length: RUNS_PAGE_SIZE - 1 }, (_, index) =>
          workflowRun({ id: index })
        )
      )
    );

    expect(expectOkRuns(await readRuns()).truncated).toBe(false);
  });

  it("fails the WHOLE page when one run is unreadable", async () => {
    mockRequest.mockResolvedValue(
      runsResponse([workflowRun(), workflowRun({ id: "not-a-number" })])
    );

    expect((await readRuns()).status).toBe(QueuedRunsReadStatus.Malformed);
  });

  it("classifies a transport failure rather than throwing it at the caller", async () => {
    mockRequest.mockRejectedValue(new Error("boom"));

    const result = await readRuns();

    expect(result.status).toBe(QueuedRunsReadStatus.Failed);
    expect(result).toMatchObject({ detail: "boom" });
  });
});

describe("listOpenPullRequestHeads", () => {
  it("returns each head SHA with the rollup reported against it", async () => {
    mockGraphql.mockResolvedValue(pullRequestsResponse([pullRequestNode()]));

    const pullRequests = expectOkPullRequests(
      await readPullRequests()
    ).pullRequests;

    expect(pullRequests).toHaveLength(1);
    expect(pullRequests[0]).toMatchObject({
      number: 4711,
      headSha: HEAD_SHA,
      headBranch: "feat/thing",
      baseBranch: "main",
      isDraft: false,
    });
    expect(pullRequests[0]?.rollupContexts).toEqual([
      expect.objectContaining({ __typename: "CheckRun", name: "typecheck" }),
    ]);
  });

  it("orders by most recently updated, so a cut page keeps the live PRs", async () => {
    mockGraphql.mockResolvedValue(pullRequestsResponse([]));

    await readPullRequests();

    expect(mockGraphql.mock.calls[0]?.[0]).toContain(
      "orderBy: {field: UPDATED_AT, direction: DESC}"
    );
  });

  it("asks for a page GitHub can actually answer, with the rollup left whole", async () => {
    mockGraphql.mockResolvedValue(pullRequestsResponse([]));

    await readPullRequests();

    const variables = mockGraphql.mock.calls[0]?.[1] as {
      first: number;
      rollupFirst: number;
    };
    expect(variables.first).toBe(25);
    expect(variables.rollupFirst).toBeGreaterThanOrEqual(100);
  });

  it("carries each comment's node id, which no comment id can outgrow", async () => {
    const commentId = "IC_kwDOQ4gDpM6ZAZWy";
    mockGraphql.mockResolvedValue(
      pullRequestsResponse([
        pullRequestNode({
          comments: {
            pageInfo: { hasNextPage: false, endCursor: null },
            nodes: [{ id: commentId, body: "hi", viewerDidAuthor: true }],
          },
        }),
      ])
    );

    const result = expectOkPullRequests(await readPullRequests());

    expect(result.pullRequests[0]?.comments).toEqual([
      { id: commentId, body: "hi", viewerDidAuthor: true },
    ]);
    expect(mockGraphql.mock.calls[0]?.[0]).toContain(
      "nodes { id body viewerDidAuthor }"
    );
  });

  it("hands back the cursor when the comments run past one page", async () => {
    mockGraphql.mockResolvedValue(
      pullRequestsResponse([
        pullRequestNode({
          comments: {
            pageInfo: { hasNextPage: true, endCursor: "cursor-1" },
            nodes: [],
          },
        }),
      ])
    );

    expect(
      expectOkPullRequests(await readPullRequests()).pullRequests[0]
        ?.commentsCursor
    ).toBe("cursor-1");
  });

  it("degrades a rollup claiming fewer contexts than it returned to truncated", async () => {
    mockGraphql.mockResolvedValue(
      pullRequestsResponse([
        pullRequestNode({
          commits: {
            nodes: [
              {
                commit: {
                  statusCheckRollup: {
                    contexts: {
                      totalCount: 1,
                      nodes: [
                        {
                          __typename: "CheckRun",
                          name: "typecheck",
                          conclusion: "SUCCESS",
                          completedAt: "2026-08-12T12:00:00Z",
                          startedAt: null,
                          checkSuite: { app: { databaseId: 15_368 } },
                        },
                        {
                          __typename: "CheckRun",
                          name: "test",
                          conclusion: "SUCCESS",
                          completedAt: "2026-08-12T12:00:00Z",
                          startedAt: null,
                          checkSuite: { app: { databaseId: 15_368 } },
                        },
                      ],
                    },
                  },
                },
              },
            ],
          },
        }),
      ])
    );

    const pullRequest = expectOkPullRequests(await readPullRequests())
      .pullRequests[0];

    expect(pullRequest?.rollupTruncated).toBe(true);
    expect(pullRequest?.rollupContexts).toEqual([]);
  });

  it("treats a commit with no rollup as nothing reported", async () => {
    mockGraphql.mockResolvedValue(
      pullRequestsResponse([
        pullRequestNode({
          commits: { nodes: [{ commit: { statusCheckRollup: null } }] },
        }),
      ])
    );

    expect(
      expectOkPullRequests(await readPullRequests()).pullRequests[0]
        ?.rollupContexts
    ).toEqual([]);
  });

  it("degrades one unreadable rollup node to a hole instead of failing the read", async () => {
    mockGraphql.mockResolvedValue(
      pullRequestsResponse([
        pullRequestNode({
          commits: {
            nodes: [
              {
                commit: {
                  statusCheckRollup: {
                    contexts: {
                      totalCount: 1,
                      nodes: [{ __typename: "Mystery" }],
                    },
                  },
                },
              },
            ],
          },
        }),
      ])
    );

    const head = expectOkPullRequests(await readPullRequests()).pullRequests[0];

    expect(head?.rollupContexts).toEqual([null]);
    expect(head?.rollupTruncated).toBe(true);
  });

  it("rejects a totalCount smaller than the page it returned", async () => {
    mockGraphql.mockResolvedValue(
      pullRequestsResponse([pullRequestNode(), pullRequestNode()], 1)
    );

    expect((await readPullRequests()).status).toBe(
      OpenPullRequestsReadStatus.Malformed
    );
  });

  it("reports truncation when more open PRs exist than the page returned", async () => {
    mockGraphql.mockResolvedValue(
      pullRequestsResponse([pullRequestNode()], 137)
    );

    expect(expectOkPullRequests(await readPullRequests()).truncated).toBe(true);
  });

  it("does not report truncation when the page exactly covers the population", async () => {
    mockGraphql.mockResolvedValue(pullRequestsResponse([pullRequestNode()], 1));

    expect(expectOkPullRequests(await readPullRequests()).truncated).toBe(
      false
    );
  });

  it("follows the connection instead of stopping at the first page", async () => {
    mockGraphql
      .mockResolvedValueOnce(
        pullRequestsResponse([pullRequestNode({ number: 1 })], 2, {
          hasNextPage: true,
          endCursor: "pr-cursor-1",
        })
      )
      .mockResolvedValueOnce(
        pullRequestsResponse([pullRequestNode({ number: 2 })], 2)
      );

    const result = expectOkPullRequests(await readPullRequests());

    expect(result.pullRequests.map((entry) => entry.number)).toEqual([1, 2]);
    expect(result.truncated).toBe(false);
    expect(mockGraphql.mock.calls[1]?.[1]).toMatchObject({
      after: "pr-cursor-1",
    });
  });

  it("stops at the page cap and reports the population as incomplete", async () => {
    mockGraphql.mockResolvedValue(
      pullRequestsResponse([pullRequestNode()], 9999, {
        hasNextPage: true,
        endCursor: "pr-cursor-next",
      })
    );

    const result = expectOkPullRequests(await readPullRequests());

    expect(result.truncated).toBe(true);
    expect(mockGraphql.mock.calls.length).toBe(40);
  });

  it("fails rather than reporting an empty set when the repository is invisible", async () => {
    mockGraphql.mockResolvedValue({ repository: null });

    expect((await readPullRequests()).status).toBe(
      OpenPullRequestsReadStatus.Failed
    );
  });

  it("classifies a transport failure rather than throwing it at the caller", async () => {
    mockGraphql.mockRejectedValue(new Error("boom"));

    const result = await readPullRequests();

    expect(result.status).toBe(OpenPullRequestsReadStatus.Failed);
    expect(result).toMatchObject({ detail: "page 0: boom" });
  });
});

describe("listPullRequestCommentPage", () => {
  function commentPageResponse(
    nodes: unknown[],
    pageInfo: { hasNextPage: boolean; endCursor: string | null }
  ) {
    return {
      repository: { pullRequest: { comments: { pageInfo, nodes } } },
    };
  }

  it("returns the page and the cursor to continue from", async () => {
    mockGraphql.mockResolvedValue(
      commentPageResponse(
        [{ id: "IC_two", body: "second page", viewerDidAuthor: true }],
        { hasNextPage: true, endCursor: "cursor-2" }
      )
    );

    expect(
      await listPullRequestCommentPage(octokit, OWNER, REPO, 4711, "cursor-1")
    ).toEqual({
      comments: [{ id: "IC_two", body: "second page", viewerDidAuthor: true }],
      cursor: "cursor-2",
    });
  });

  it("reports a null cursor once the connection is exhausted", async () => {
    mockGraphql.mockResolvedValue(
      commentPageResponse([], { hasNextPage: false, endCursor: "cursor-9" })
    );

    expect(
      await listPullRequestCommentPage(octokit, OWNER, REPO, 4711, "cursor-1")
    ).toEqual({ comments: [], cursor: null });
  });

  it("returns null, NOT an empty page, when the read fails", async () => {
    mockGraphql.mockRejectedValue(new Error("boom"));

    expect(
      await listPullRequestCommentPage(octokit, OWNER, REPO, 4711, "cursor-1")
    ).toBeNull();
  });

  it("returns null when the connection claims another page it gives no cursor for", async () => {
    mockGraphql.mockResolvedValue(
      commentPageResponse([], { hasNextPage: true, endCursor: null })
    );

    expect(
      await listPullRequestCommentPage(octokit, OWNER, REPO, 4711, "cursor-1")
    ).toBeNull();
  });
});

describe("countScheduledJobs", () => {
  it("returns the job count GitHub reports", async () => {
    mockRequest.mockResolvedValue({ data: { total_count: 7 } });

    expect(await countScheduledJobs(octokit, OWNER, REPO, 1)).toBe(7);
  });

  it("returns 0 for the never-scheduled run this signal exists to find", async () => {
    mockRequest.mockResolvedValue({ data: { total_count: 0 } });

    expect(await countScheduledJobs(octokit, OWNER, REPO, 1)).toBe(0);
  });

  it("asks for one job, since only the count is read", async () => {
    mockRequest.mockResolvedValue({ data: { total_count: 0 } });

    await countScheduledJobs(octokit, OWNER, REPO, 4242);

    expect(mockRequest).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ run_id: 4242, per_page: 1 })
    );
  });

  it("returns null, NOT zero, when the response cannot be read", async () => {
    mockRequest.mockResolvedValue({ data: { total_count: "lots" } });

    expect(await countScheduledJobs(octokit, OWNER, REPO, 1)).toBeNull();
  });

  it("returns null, NOT zero, when the request fails", async () => {
    mockRequest.mockRejectedValue(new Error("boom"));

    expect(await countScheduledJobs(octokit, OWNER, REPO, 1)).toBeNull();
  });
});

/** GitHub's ceiling on one `status` search of the runs list. */
const MAX_SEARCH_RESULTS = 1000;
const STUCK_RUN_ID = 31_121_510_117;

/** `from` through `to`, inclusive. */
function idRange(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, index) => from + index);
}

/** Answers each `page` with runs carrying those ids, or rejects with the error. */
function servePages(pages: Record<number, number[] | Error>) {
  mockRequest.mockImplementation((_route: string, params: { page: number }) => {
    const page = pages[params.page] ?? [];
    return page instanceof Error
      ? Promise.reject(page)
      : Promise.resolve(runsResponse(page.map((id) => workflowRun({ id }))));
  });
}

const RunsRequestSchema = z.tuple([z.string(), z.object({ page: z.number() })]);

/** The `page` of every runs request, in the order they were made. */
function requestedPages(): number[] {
  return mockRequest.mock.calls.map(
    (call) => RunsRequestSchema.parse(call)[1].page
  );
}
