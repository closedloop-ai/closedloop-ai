import "server-only";
import type { Octokit } from "@octokit/rest";
import { z } from "zod";

import {
  integrationSuiteFields,
  resolveCheckSuiteIntegrations,
} from "./check-suite-integrations.ts";
import {
  issueSummary,
  LenientRollupContextNodeSchema,
  ROLLUP_CONTEXT_FIELDS,
  type RollupContextNode,
  SUITE_ID_ROLLUP_CONTEXT_FIELDS,
} from "./merge-queue.ts";
import {
  graphqlFailureDetail,
  mergePartialRead,
  NOTHING_REFUSED,
  type OpenPullRequestsPartialRead,
  recoverPartialOpenPullRequests,
  refusedPullRequestNodes,
} from "./open-pull-requests-partial-read.ts";

/**
 * REST page maximum. A full page means more runs may follow, so the read asks
 * for the next one (ISS-14464): the oldest runs sit at the end of GitHub's
 * newest-first order, and nothing here can prove those are all closed-PR debris.
 */
const RUNS_PAGE_SIZE = 100;

const OPEN_PR_PAGE_SIZE = 25;

const ROLLUP_PAGE_SIZE = 100;

const COMMENT_PAGE_SIZE = 30;

export const QUEUED_RUN_STATUS = "queued";

const WorkflowRunSchema = z.object({
  id: z.number().int(),

  name: z.string().nullable(),
  head_sha: z.string().min(1),
  head_branch: z.string().nullable(),

  run_started_at: z.string().nullable(),

  run_attempt: z.number().int().positive().optional(),
});

const WorkflowRunsResponseSchema = z.object({
  workflow_runs: z.array(WorkflowRunSchema),
});

export type QueuedWorkflowRun = {
  id: number;

  workflow: string;
  headSha: string;
  headBranch: string | null;
  runStartedAt: string | null;

  runAttempt: number | null;
};

export const QueuedRunsReadStatus = {
  Ok: "ok",

  Malformed: "malformed",

  Failed: "failed",
} as const;
export type QueuedRunsReadStatus =
  (typeof QueuedRunsReadStatus)[keyof typeof QueuedRunsReadStatus];

export type QueuedRunsReadResult =
  | {
      status: typeof QueuedRunsReadStatus.Ok;
      runs: QueuedWorkflowRun[];
      /**
       * Every page up to GitHub's search limit came back full, so queued runs
       * may exist that no request can reach. True at exactly that many runs
       * even when nothing lies beyond — the endpoint gives no way to tell those
       * apart, and over-reporting truncation costs a degraded tick while
       * under-reporting it costs a missed block.
       */
      truncated: boolean;
    }
  | {
      status: Exclude<QueuedRunsReadStatus, typeof QueuedRunsReadStatus.Ok>;
      detail: string;
    };

export const UNNAMED_WORKFLOW = "(unnamed workflow)";

/**
 * Lists the repository's currently-queued workflow runs, following every page
 * (ISS-14464).
 *
 * The walk ends on a SHORT page, not on `total_count`. The two usually agree
 * (35 = 35 on three consecutive reads on 2026-08-12), but they were once
 * observed disagreeing on this endpoint — 38 against 36 returned nodes on a
 * single unpaginated page — which a run completing mid-request explains without
 * any page being cut. Ending on the count would degrade a tick over a complete
 * read, whereas a page filled to `RUNS_PAGE_SIZE` is direct evidence that more
 * may exist.
 *
 * Pages are offsets into a list that moves while it is read. A run queued
 * mid-walk pushes an already-read run onto the next page, so runs are kept
 * once by id. A run that leaves the queue mid-walk pulls a later run back onto
 * a page already read, and this walk cannot see that happen. One failed or
 * unreadable page fails the whole read: the runs it held would never be probed.
 */
export async function listQueuedWorkflowRuns(
  octokit: Octokit,
  owner: string,
  repo: string
): Promise<QueuedRunsReadResult> {
  const runs = new Map<number, QueuedWorkflowRun>();
  for (let page = 1; page <= MAX_QUEUED_RUN_PAGES; page++) {
    const read = await readQueuedRunsPage(octokit, owner, repo, page);
    if (read.status !== QueuedRunsReadStatus.Ok) {
      return read;
    }
    for (const run of read.runs) {
      if (!runs.has(run.id)) {
        runs.set(run.id, run);
      }
    }
    if (read.runs.length < RUNS_PAGE_SIZE) {
      return {
        status: QueuedRunsReadStatus.Ok,
        runs: [...runs.values()],
        truncated: false,
      };
    }
  }
  return {
    status: QueuedRunsReadStatus.Ok,
    runs: [...runs.values()],
    truncated: true,
  };
}

function openPullRequestsQuery(integrationIds?: readonly number[]): string {
  const bySuite = integrationIds !== undefined;
  return `
  query($owner: String!, $name: String!, $first: Int!, $after: String, $rollupFirst: Int!, $commentLimit: Int!, $withComments: Boolean!) {
    repository(owner: $owner, name: $name) {
      pullRequests(states: OPEN, first: $first, after: $after, orderBy: {field: UPDATED_AT, direction: DESC}) {
        totalCount
        pageInfo { hasNextPage endCursor }
        nodes {
          number
          headRefName
          headRefOid
          baseRefName
          isDraft
          mergeable
          commits(last: 1) {
            nodes {
              commit {
                statusCheckRollup {
                  contexts(first: $rollupFirst) {
                    totalCount
                    nodes { ${bySuite ? SUITE_ID_ROLLUP_CONTEXT_FIELDS : ROLLUP_CONTEXT_FIELDS} }
                  }
                }
                ${bySuite ? integrationSuiteFields(integrationIds) : ""}
              }
            }
          }
          comments(first: $commentLimit, orderBy: {field: UPDATED_AT, direction: DESC}) @include(if: $withComments) {
            pageInfo { hasNextPage endCursor }
            nodes { id body viewerDidAuthor }
          }
        }
      }
    }
  }
`;
}

const PullRequestRollupSchema = z.object({
  contexts: z
    .object({
      totalCount: z.number().int().nonnegative(),
      nodes: z.array(LenientRollupContextNodeSchema),
    })

    .refine((contexts) => contexts.totalCount >= contexts.nodes.length, {
      message: "totalCount is smaller than the number of rollup nodes returned",
    }),
});

const PullRequestCommentSchema = z.object({
  id: z.string().min(1),
  body: z.string(),

  viewerDidAuthor: z.boolean(),
});

const CommentConnectionSchema = z
  .object({
    pageInfo: z.object({
      hasNextPage: z.boolean(),
      endCursor: z.string().nullable(),
    }),
    nodes: z.array(PullRequestCommentSchema),
  })

  .refine(
    (connection) =>
      !connection.pageInfo.hasNextPage ||
      connection.pageInfo.endCursor !== null,
    {
      message: "comment connection reports a further page with no endCursor",
    }
  );

const UNREADABLE_ROLLUP = { contexts: { totalCount: 1, nodes: [] } };

const TolerantPullRequestRollupSchema =
  PullRequestRollupSchema.nullable().catch(UNREADABLE_ROLLUP);

const OpenPullRequestSchema = z.object({
  number: z.number().int(),
  headRefName: z.string(),
  headRefOid: z.string().min(1),

  baseRefName: z.string(),

  isDraft: z.boolean(),

  mergeable: z.string(),
  commits: z.object({
    nodes: z.array(
      z.object({
        commit: z.preprocess(
          resolveCheckSuiteIntegrations,
          z.object({ statusCheckRollup: TolerantPullRequestRollupSchema })
        ),
      })
    ),
  }),

  comments: CommentConnectionSchema.nullish(),
});

const OpenPullRequestsConnectionSchema = z
  .object({
    totalCount: z.number().int().nonnegative(),
    pageInfo: z.object({
      hasNextPage: z.boolean(),
      endCursor: z.string().nullable(),
    }),

    nodes: z.array(OpenPullRequestSchema.nullable()),
  })

  .refine((connection) => connection.totalCount >= connection.nodes.length, {
    message: "totalCount is smaller than the number of nodes returned",
  });

const OpenPullRequestsResponseSchema = z.object({
  repository: z
    .object({ pullRequests: OpenPullRequestsConnectionSchema })
    .nullable(),
});

export type OpenPullRequestHead = {
  number: number;
  headSha: string;
  headBranch: string;

  baseBranch: string;
  isDraft: boolean;

  mergeable: string;

  rollupContexts: (RollupContextNode | null)[];

  rollupTruncated: boolean;

  comments: PullRequestComment[];

  commentsCursor: string | null;
};

export type PullRequestComment = z.infer<typeof PullRequestCommentSchema>;

export const OpenPullRequestsReadStatus = {
  Ok: "ok",
  Malformed: "malformed",
  Failed: "failed",
} as const;
export type OpenPullRequestsReadStatus =
  (typeof OpenPullRequestsReadStatus)[keyof typeof OpenPullRequestsReadStatus];

export type OpenPullRequestsReadResult =
  | {
      status: typeof OpenPullRequestsReadStatus.Ok;
      pullRequests: OpenPullRequestHead[];

      truncated: boolean;

      partial: OpenPullRequestsPartialRead | null;
    }
  | {
      status: Exclude<
        OpenPullRequestsReadStatus,
        typeof OpenPullRequestsReadStatus.Ok
      >;
      detail: string;
    };

export async function listOpenPullRequestHeads(
  octokit: Octokit,
  owner: string,
  repo: string,
  options: {
    withComments?: boolean;

    integrationIds?: readonly number[];
  } = {}
): Promise<OpenPullRequestsReadResult> {
  const pullRequests: OpenPullRequestHead[] = [];
  let cursor: string | null = null;
  let partial: OpenPullRequestsPartialRead | null = null;

  for (let page = 0; page < MAX_OPEN_PR_PAGES; page++) {
    let raw: unknown;
    let wasRefused = NOTHING_REFUSED;
    try {
      raw = await octokit.graphql(
        openPullRequestsQuery(options.integrationIds),
        {
          owner,
          name: repo,
          first: OPEN_PR_PAGE_SIZE,
          after: cursor,
          rollupFirst: ROLLUP_PAGE_SIZE,
          commentLimit: COMMENT_PAGE_SIZE,
          withComments: options.withComments ?? false,
        }
      );
    } catch (error) {
      const salvaged = recoverPartialOpenPullRequests(error);
      if (salvaged === null) {
        return {
          status: OpenPullRequestsReadStatus.Failed,

          detail: `page ${page}: ${graphqlFailureDetail(error)}`,
        };
      }

      partial = mergePartialRead(partial, salvaged.errors);
      wasRefused = refusedPullRequestNodes(salvaged.errors);
      raw = salvaged.data;
    }

    const parsed = OpenPullRequestsResponseSchema.safeParse(raw);
    if (!parsed.success) {
      return {
        status: OpenPullRequestsReadStatus.Malformed,
        detail: issueSummary(parsed.error.issues),
      };
    }

    const connection = parsed.data.repository?.pullRequests;
    if (!connection) {
      return {
        status: OpenPullRequestsReadStatus.Failed,
        detail: `no repository visible at ${owner}/${repo}`,
      };
    }

    for (const [index, node] of connection.nodes.entries()) {
      if (node !== null) {
        pullRequests.push(toOpenPullRequestHead(node, wasRefused(index)));
      }
    }
    if (!connection.pageInfo.hasNextPage) {
      return {
        status: OpenPullRequestsReadStatus.Ok,
        pullRequests,

        truncated: connection.totalCount > pullRequests.length,
        partial,
      };
    }
    cursor = connection.pageInfo.endCursor;
    if (cursor === null) {
      break;
    }
  }

  return {
    status: OpenPullRequestsReadStatus.Ok,
    pullRequests,

    truncated: true,
    partial,
  };
}

const MAX_OPEN_PR_PAGES = 40;

function toOpenPullRequestHead(
  node: z.infer<typeof OpenPullRequestSchema>,
  rollupRefused: boolean
): OpenPullRequestHead {
  const rollup = node.commits.nodes.at(0)?.commit.statusCheckRollup;
  const nodes = rollup?.contexts.nodes ?? [];

  const readable = nodes.filter((context) => context !== null).length;
  return {
    number: node.number,
    headSha: node.headRefOid,
    headBranch: node.headRefName,
    baseBranch: node.baseRefName,
    isDraft: node.isDraft,
    mergeable: node.mergeable,
    rollupContexts: nodes,

    rollupTruncated:
      rollupRefused || (rollup?.contexts.totalCount ?? 0) > readable,
    comments: node.comments?.nodes ?? [],
    commentsCursor: nextCommentCursor(node.comments),
  };
}

function nextCommentCursor(
  connection: z.infer<typeof CommentConnectionSchema> | null | undefined
): string | null {
  if (!connection?.pageInfo.hasNextPage) {
    return null;
  }
  return connection.pageInfo.endCursor;
}

const JobsResponseSchema = z.object({
  total_count: z.number().int().nonnegative(),
});

export async function countScheduledJobs(
  octokit: Octokit,
  owner: string,
  repo: string,
  runId: number
): Promise<number | null> {
  try {
    const response = await octokit.request(
      "GET /repos/{owner}/{repo}/actions/runs/{run_id}/jobs",
      { owner, repo, run_id: runId, per_page: 1 }
    );
    const parsed = JobsResponseSchema.safeParse(response.data);
    return parsed.success ? parsed.data.total_count : null;
  } catch {
    return null;
  }
}

const PULL_REQUEST_COMMENTS_QUERY = `
  query($owner: String!, $name: String!, $number: Int!, $commentLimit: Int!, $after: String!) {
    repository(owner: $owner, name: $name) {
      pullRequest(number: $number) {
        comments(first: $commentLimit, after: $after, orderBy: {field: UPDATED_AT, direction: DESC}) {
          pageInfo { hasNextPage endCursor }
          nodes { id body viewerDidAuthor }
        }
      }
    }
  }
`;

const PullRequestCommentsResponseSchema = z.object({
  repository: z
    .object({
      pullRequest: z.object({ comments: CommentConnectionSchema }).nullable(),
    })
    .nullable(),
});

export type PullRequestCommentPage = {
  comments: PullRequestComment[];

  cursor: string | null;
};

export async function listPullRequestCommentPage(
  octokit: Octokit,
  owner: string,
  repo: string,
  pullRequestNumber: number,
  after: string
): Promise<PullRequestCommentPage | null> {
  let raw: unknown;
  try {
    raw = await octokit.graphql(PULL_REQUEST_COMMENTS_QUERY, {
      owner,
      name: repo,
      number: pullRequestNumber,
      commentLimit: COMMENT_PAGE_SIZE,
      after,
    });
  } catch {
    return null;
  }

  const parsed = PullRequestCommentsResponseSchema.safeParse(raw);
  const connection = parsed.success
    ? parsed.data.repository?.pullRequest?.comments
    : null;
  if (!connection) {
    return null;
  }
  return {
    comments: connection.nodes,
    cursor: nextCommentCursor(connection),
  };
}

/**
 * GitHub returns at most 1,000 runs for a search filtered by `status`, so pages
 * past this one would come back empty. A walk that fills every page has reached
 * that limit, not the end of the queue, and reports truncation.
 */
// Cap vendor: https://docs.github.com/rest/actions/workflow-runs#list-workflow-runs-for-a-repository
const MAX_QUEUED_RUN_PAGES = 1000 / RUNS_PAGE_SIZE;

type QueuedRunsPage =
  | { status: typeof QueuedRunsReadStatus.Ok; runs: QueuedWorkflowRun[] }
  | Exclude<QueuedRunsReadResult, { status: typeof QueuedRunsReadStatus.Ok }>;

async function readQueuedRunsPage(
  octokit: Octokit,
  owner: string,
  repo: string,
  page: number
): Promise<QueuedRunsPage> {
  let raw: unknown;
  try {
    const response = await octokit.request(
      "GET /repos/{owner}/{repo}/actions/runs",
      {
        owner,
        repo,
        status: QUEUED_RUN_STATUS,
        per_page: RUNS_PAGE_SIZE,
        page,
      }
    );
    raw = response.data;
  } catch (error) {
    return {
      status: QueuedRunsReadStatus.Failed,
      detail: error instanceof Error ? error.message : String(error),
    };
  }

  const parsed = WorkflowRunsResponseSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      status: QueuedRunsReadStatus.Malformed,
      detail: issueSummary(parsed.error.issues),
    };
  }

  return {
    status: QueuedRunsReadStatus.Ok,
    runs: parsed.data.workflow_runs.map((run) => ({
      id: run.id,
      workflow: run.name ?? UNNAMED_WORKFLOW,
      headSha: run.head_sha,
      headBranch: run.head_branch,
      runStartedAt: run.run_started_at,
      runAttempt: run.run_attempt ?? null,
    })),
  };
}
