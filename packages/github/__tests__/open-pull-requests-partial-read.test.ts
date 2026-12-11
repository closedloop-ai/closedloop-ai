import { beforeEach, describe, expect, it } from "vitest";
import { OpenPullRequestsReadStatus } from "../never-scheduled-runs";
import {
  createOctokitMock,
  expectOkPullRequests as expectOk,
  OTHER_HEAD_SHA,
  pullRequestNode,
  pullRequestsResponse,
  readPullRequests as readHeads,
} from "./never-scheduled-runs-fixtures";

const { graphql: mockGraphql, octokit } = createOctokitMock();

const PERMISSION_ERROR_MESSAGE = "Resource not accessible by integration";
const SERVER_ABORT_MESSAGE =
  "We couldn't respond to your request in time. Sorry about that.";

const REFUSED_ROLLUP_PATH = [
  "repository",
  "pullRequests",
  "nodes",
  1,
  "commits",
  "nodes",
  0,
  "commit",
  "statusCheckRollup",
];

const REFUSED_CONTEXT_PATH = [
  "repository",
  "pullRequests",
  "nodes",
  1,
  "commits",
  "nodes",
  0,
  "commit",
  "statusCheckRollup",
  "contexts",
  "nodes",
  1,
];

function graphqlResponseError(
  data: unknown,
  errors: readonly Record<string, unknown>[]
): Error {
  const entries = errors
    .map((entry) => ` - ${String(entry.message)}`)
    .join("\n");
  return Object.assign(
    new Error(`Request failed due to following response errors:\n${entries}`),
    { data, errors }
  );
}

function readPullRequests() {
  return readHeads(octokit);
}

function expectOkPullRequests(
  result: Awaited<ReturnType<typeof readPullRequests>>
) {
  return expectOk(result);
}

beforeEach(() => {
  mockGraphql.mockReset();
});

describe("listOpenPullRequestHeads on a partly refused answer", () => {
  it("reports no salvage on an answer GitHub did not refuse any of", async () => {
    mockGraphql.mockResolvedValue(pullRequestsResponse([pullRequestNode()]));

    expect(expectOkPullRequests(await readPullRequests()).partial).toBeNull();
  });

  it("salvages the nodes GitHub answered when it refuses part of the page", async () => {
    mockGraphql.mockRejectedValue(
      graphqlResponseError(
        pullRequestsResponse([
          pullRequestNode(),
          pullRequestNode({
            number: 4712,
            headRefOid: OTHER_HEAD_SHA,
            commits: {
              nodes: [
                {
                  commit: {
                    statusCheckRollup: {
                      contexts: {
                        totalCount: 2,
                        nodes: [
                          {
                            __typename: "CheckRun",
                            name: "typecheck",
                            conclusion: "SUCCESS",
                            completedAt: "2026-09-16T12:00:00Z",
                            startedAt: null,
                            checkSuite: { app: { databaseId: 15_368 } },
                          },
                          null,
                        ],
                      },
                    },
                  },
                },
              ],
            },
          }),
        ]),
        [
          {
            type: "FORBIDDEN",
            path: REFUSED_CONTEXT_PATH,
            message: PERMISSION_ERROR_MESSAGE,
          },
        ]
      )
    );

    const result = expectOkPullRequests(await readPullRequests());

    expect(result.pullRequests.map((head) => head.number)).toEqual([
      4711, 4712,
    ]);
    expect(result.pullRequests[1]?.rollupContexts).toEqual([
      expect.objectContaining({ name: "typecheck" }),
      null,
    ]);
    expect(result.pullRequests[1]?.rollupTruncated).toBe(true);
    expect(result.pullRequests[0]?.rollupTruncated).toBe(false);
    expect(result.partial).toEqual({
      graphqlErrorCount: 1,
      paths: [REFUSED_CONTEXT_PATH.join(".")],
    });
  });

  it("marks a head whose whole rollup GitHub refused, not just a refused context", async () => {
    mockGraphql.mockRejectedValue(
      graphqlResponseError(
        pullRequestsResponse([
          pullRequestNode(),
          pullRequestNode({
            number: 4712,
            headRefOid: OTHER_HEAD_SHA,
            commits: { nodes: [{ commit: { statusCheckRollup: null } }] },
          }),
        ]),
        [
          {
            type: "FORBIDDEN",
            path: REFUSED_ROLLUP_PATH,
            message: PERMISSION_ERROR_MESSAGE,
          },
        ]
      )
    );

    const result = expectOkPullRequests(await readPullRequests());

    expect(result.pullRequests[1]?.rollupContexts).toEqual([]);
    expect(result.pullRequests[1]?.rollupTruncated).toBe(true);
    expect(result.pullRequests[0]?.rollupTruncated).toBe(false);
  });

  it("marks the whole page when a refusal names no node", async () => {
    mockGraphql.mockRejectedValue(
      graphqlResponseError(
        pullRequestsResponse([
          pullRequestNode(),
          pullRequestNode({ number: 4712, headRefOid: OTHER_HEAD_SHA }),
        ]),
        [{ type: "FORBIDDEN", message: PERMISSION_ERROR_MESSAGE }]
      )
    );

    const result = expectOkPullRequests(await readPullRequests());

    expect(result.pullRequests.map((head) => head.rollupTruncated)).toEqual([
      true,
      true,
    ]);
  });

  it("reads the errors from the wrapper the data came out of", async () => {
    mockGraphql.mockRejectedValue({
      response: {
        data: {
          data: pullRequestsResponse([
            pullRequestNode(),
            pullRequestNode({
              number: 4712,
              headRefOid: OTHER_HEAD_SHA,
              commits: { nodes: [{ commit: { statusCheckRollup: null } }] },
            }),
          ]),
          errors: [
            {
              type: "FORBIDDEN",
              path: REFUSED_ROLLUP_PATH,
              message: PERMISSION_ERROR_MESSAGE,
            },
          ],
        },
      },
    });

    const result = expectOkPullRequests(await readPullRequests());

    expect(result.pullRequests[1]?.rollupTruncated).toBe(true);
    expect(result.pullRequests[0]?.rollupTruncated).toBe(false);
    expect(result.partial).toEqual({
      graphqlErrorCount: 1,
      paths: [REFUSED_ROLLUP_PATH.join(".")],
    });
  });

  it("drops a PR node GitHub refused outright and reports the page incomplete", async () => {
    mockGraphql.mockRejectedValue(
      graphqlResponseError(pullRequestsResponse([pullRequestNode(), null], 2), [
        {
          type: "FORBIDDEN",
          path: ["repository", "pullRequests", "nodes", 1],
          message: PERMISSION_ERROR_MESSAGE,
        },
      ])
    );

    const result = expectOkPullRequests(await readPullRequests());

    expect(result.pullRequests.map((head) => head.number)).toEqual([4711]);
    expect(result.truncated).toBe(true);
  });

  it("still fails the page on a node that is present but malformed", async () => {
    mockGraphql.mockResolvedValue(
      pullRequestsResponse([pullRequestNode({ headRefOid: 42 })])
    );

    expect((await readPullRequests()).status).toBe(
      OpenPullRequestsReadStatus.Malformed
    );
  });

  it("resets the refused index per page and sums the counts across them", async () => {
    mockGraphql
      .mockRejectedValueOnce(
        graphqlResponseError(
          pullRequestsResponse(
            [
              pullRequestNode({
                commits: { nodes: [{ commit: { statusCheckRollup: null } }] },
              }),
              pullRequestNode({ number: 4712, headRefOid: OTHER_HEAD_SHA }),
            ],
            4,
            { hasNextPage: true, endCursor: "cursor-1" }
          ),
          [
            {
              type: "FORBIDDEN",
              path: ["repository", "pullRequests", "nodes", 0],
              message: PERMISSION_ERROR_MESSAGE,
            },
          ]
        )
      )
      .mockRejectedValueOnce(
        graphqlResponseError(
          pullRequestsResponse(
            [
              pullRequestNode({
                number: 4713,
                headRefOid: "d".repeat(40),
                commits: { nodes: [{ commit: { statusCheckRollup: null } }] },
              }),
              pullRequestNode({ number: 4714, headRefOid: "e".repeat(40) }),
            ],
            4
          ),
          [
            {
              type: "FORBIDDEN",
              path: ["repository", "pullRequests", "nodes", 0],
              message: PERMISSION_ERROR_MESSAGE,
            },
            {
              type: "FORBIDDEN",
              path: ["repository", "pullRequests", "nodes", 0, "commits"],
              message: PERMISSION_ERROR_MESSAGE,
            },
          ]
        )
      );

    const result = expectOkPullRequests(await readPullRequests());

    expect(
      result.pullRequests.map((head) => [head.number, head.rollupTruncated])
    ).toEqual([
      [4711, true],
      [4712, false],
      [4713, true],
      [4714, false],
    ]);
    expect(result.partial?.graphqlErrorCount).toBe(3);
    expect(result.partial?.paths).toHaveLength(3);
  });

  it("refuses to call a page-shaped payload with no errors a partial read", async () => {
    mockGraphql.mockRejectedValue(
      Object.assign(new Error("something else threw"), {
        data: pullRequestsResponse([pullRequestNode()]),
        errors: [],
      })
    );

    const result = await readPullRequests();

    expect(result.status).toBe(OpenPullRequestsReadStatus.Failed);
    expect(result).toMatchObject({ detail: "page 0: something else threw" });
  });

  it("still fails when GitHub refuses the connection itself", async () => {
    mockGraphql.mockRejectedValue(
      graphqlResponseError({ repository: { pullRequests: null } }, [
        { message: SERVER_ABORT_MESSAGE },
      ])
    );

    const result = await readPullRequests();

    expect(result.status).toBe(OpenPullRequestsReadStatus.Failed);
    expect(result).toMatchObject({
      detail: expect.stringContaining(SERVER_ABORT_MESSAGE),
    });
  });

  it("names the refused selection in the detail of a failure it cannot salvage", async () => {
    mockGraphql.mockRejectedValue(
      graphqlResponseError(null, [
        {
          type: "FORBIDDEN",
          path: ["repository", "pullRequests"],
          message: PERMISSION_ERROR_MESSAGE,
        },
      ])
    );

    const result = await readPullRequests();

    expect(result.status).toBe(OpenPullRequestsReadStatus.Failed);
    expect(result).toMatchObject({
      detail: expect.stringContaining("(at repository.pullRequests)"),
    });
  });

  it("names the page and every refused selection a multi-entry refusal points at", async () => {
    const refusal = graphqlResponseError(null, [
      {
        type: "FORBIDDEN",
        path: REFUSED_ROLLUP_PATH,
        message: PERMISSION_ERROR_MESSAGE,
      },
      {
        type: "FORBIDDEN",
        path: REFUSED_CONTEXT_PATH,
        message: PERMISSION_ERROR_MESSAGE,
      },
      { type: "FORBIDDEN", message: PERMISSION_ERROR_MESSAGE },
    ]);
    mockGraphql
      .mockResolvedValueOnce(
        pullRequestsResponse([pullRequestNode()], 50, {
          hasNextPage: true,
          endCursor: "cursor-1",
        })
      )
      .mockRejectedValueOnce(refusal);

    const result = await readPullRequests();

    expect(result.status).toBe(OpenPullRequestsReadStatus.Failed);
    expect(result).toMatchObject({
      detail: `page 1: ${refusal.message} (at repository.pullRequests.nodes.1.commits.nodes.0.commit.statusCheckRollup, repository.pullRequests.nodes.1.commits.nodes.0.commit.statusCheckRollup.contexts.nodes.1)`,
    });
  });
});
