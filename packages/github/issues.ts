import type { GitHubNativeIssueStatus } from "@repo/api/src/types/github-issue-status";
import { z } from "zod";
import "server-only";
import type { Octokit } from "@octokit/rest";
import { toGitHubProviderFailure } from "./provider-error-classification";
import { GitHubProviderResultStatus } from "./provider-result";

export async function readRepositoryIssuePage(
  octokit: Octokit,
  target: { owner: string; repo: string },
  page: number,
  since?: string
) {
  if (!(Number.isSafeInteger(page) && page > 0)) {
    throw new Error("Issue page must be a positive safe integer");
  }
  try {
    const result = await octokit.issues.listForRepo({
      ...target,
      state: "all",
      sort: "updated",
      direction: "asc",
      per_page: 100,
      page,
      ...(since ? { since: z.iso.datetime().parse(since) } : {}),
    });
    return {
      status: GitHubProviderResultStatus.Success,
      value: {
        issues: result.data.filter((issue) => !issue.pull_request),
        nextPage: result.data.length === 100 ? page + 1 : undefined,
        lastUpdatedAt: result.data.at(-1)?.updated_at,
      },
    } as const;
  } catch (error) {
    return toGitHubProviderFailure(error);
  }
}

export async function readRepositoryIssue(
  octokit: Octokit,
  target: { owner: string; repo: string; issueNumber: number }
) {
  try {
    const result = await octokit.issues.get({
      owner: target.owner,
      repo: target.repo,
      issue_number: target.issueNumber,
    });
    return {
      status: GitHubProviderResultStatus.Success,
      value: {
        ...result.data,
        status: gitHubIssuePayloadSchema.parse(result.data).status,
      },
    } as const;
  } catch (error) {
    return toGitHubProviderFailure(error);
  }
}

export async function updateRepositoryIssue(
  octokit: Octokit,
  target: { owner: string; repo: string; issueNumber: number },
  changes: {
    title?: string;
    body?: string;
    state?: "open" | "closed";
    stateReason?: "completed" | "not_planned" | "duplicate" | "reopened";
    nativeStatus?: GitHubNativeIssueStatus;
    milestone?: number | null;
    issueType?: string | null;
    duplicateIssueId?: number;
    labels?: string[];
    assignees?: string[];
  }
) {
  try {
    const parameters = {
      owner: target.owner,
      repo: target.repo,
      issue_number: target.issueNumber,
      title: changes.title,
      body: changes.body,
      state: changes.state,
      state_reason: changes.stateReason,
      labels: changes.labels,
      assignees: changes.assignees,
      ...(changes.nativeStatus ? { status: changes.nativeStatus } : {}),
      ...(changes.milestone === undefined
        ? {}
        : { milestone: changes.milestone }),
      ...(changes.issueType === undefined ? {} : { type: changes.issueType }),
      ...(changes.duplicateIssueId === undefined
        ? {}
        : { duplicate_issue_id: changes.duplicateIssueId }),
    };
    const result = await octokit.issues.update(parameters);
    return {
      status: GitHubProviderResultStatus.Success,
      value: {
        ...result.data,
        status: gitHubIssuePayloadSchema.parse(result.data).status,
      },
    } as const;
  } catch (error) {
    return toGitHubProviderFailure(error);
  }
}

export async function readIssueProjectMembershipPage(
  octokit: Octokit,
  nodeId: string,
  after?: string
) {
  try {
    const data = await octokit.graphql<{
      node: {
        projectItems: {
          nodes: { id: string; project: { id: string } }[];
          pageInfo: { hasNextPage: boolean; endCursor: string | null };
        };
      };
    }>(
      "query($nodeId:ID!,$after:String){node(id:$nodeId){... on Issue{projectItems(first:100,after:$after){nodes{id project{id}} pageInfo{hasNextPage endCursor}}}}}",
      { nodeId, after }
    );
    if (
      !data.node?.projectItems ||
      (data.node.projectItems.pageInfo.hasNextPage &&
        !data.node.projectItems.pageInfo.endCursor)
    ) {
      throw new Error("Invalid issue Project membership page");
    }
    return {
      status: GitHubProviderResultStatus.Success,
      value: data.node.projectItems,
    } as const;
  } catch (error) {
    return toGitHubProviderFailure(error);
  }
}

export const gitHubIssuePayloadSchema = z
  .object({
    node_id: z.string().min(1),
    number: z.number().int().positive().safe(),
    title: z.string(),
    body: z.string().nullable(),
    html_url: z.url(),
    state: z.enum(["open", "closed"]),
    state_reason: z.string().nullable().optional(),
    updated_at: z.iso.datetime(),
    status: z.string().nullable().optional(),
    comments: z.number().int().nonnegative().safe().optional(),
    assignees: z
      .array(
        z
          .object({
            id: z.number().int().positive().safe().optional(),
            login: z.string(),
          })
          .passthrough()
      )
      .optional(),
  })
  .passthrough();

export const gitHubIssueCommentPayloadSchema = z
  .object({
    id: z.number().int().positive().safe(),
    node_id: z.string().min(1),
    body: z.string(),
    html_url: z.url(),
    created_at: z.iso.datetime(),
    updated_at: z.iso.datetime(),
    user: z
      .object({
        id: z.number().int().positive().safe(),
        login: z.string(),
        node_id: z.string().optional(),
        avatar_url: z.string().optional(),
        html_url: z.string().optional(),
        type: z.string().optional(),
      })
      .passthrough()
      .nullable(),
  })
  .passthrough();

export async function createRepositoryIssue(
  octokit: Octokit,
  target: { owner: string; repo: string },
  input: { title: string; body: string }
) {
  try {
    const result = await octokit.issues.create({ ...target, ...input });
    const value = gitHubIssuePayloadSchema.parse(result.data);
    return { status: GitHubProviderResultStatus.Success, value } as const;
  } catch (error) {
    return toGitHubProviderFailure(error);
  }
}

export function repositoryIssueUpdateObserved(
  source: unknown,
  changes: Parameters<typeof updateRepositoryIssue>[2]
) {
  const parsed = z
    .object({
      title: z.string(),
      body: z.string().nullable(),
      state: z.string(),
      state_reason: z.string().nullable().optional(),
      status: z.string().nullable().optional(),
      labels: z.array(
        z.union([z.string(), z.object({ name: z.string().optional() })])
      ),
      assignees: z.array(z.object({ login: z.string() })),
    })
    .safeParse(source);
  if (!parsed.success) {
    return false;
  }
  const issue = parsed.data;
  if (changes.title !== undefined && issue.title !== changes.title) {
    return false;
  }
  if (changes.body !== undefined && (issue.body ?? "") !== changes.body) {
    return false;
  }
  if (changes.state !== undefined && issue.state !== changes.state) {
    return false;
  }
  if (
    changes.stateReason !== undefined &&
    changes.stateReason !== "reopened" &&
    issue.state_reason !== changes.stateReason
  ) {
    return false;
  }
  if (
    changes.nativeStatus !== undefined &&
    issue.status !== changes.nativeStatus
  ) {
    return false;
  }
  const labels = issue.labels.flatMap((row) => {
    if (typeof row === "string") {
      return [row];
    }
    return row.name ? [row.name] : [];
  });
  if (changes.labels && !sameIssueNames(changes.labels, labels)) {
    return false;
  }
  if (
    changes.assignees &&
    !sameIssueNames(
      changes.assignees,
      issue.assignees.map((row) => row.login)
    )
  ) {
    return false;
  }
  return true;
}

function sameIssueNames(left: string[], right: string[]) {
  const a = new Set(left.map((value) => value.toLowerCase()));
  const b = new Set(right.map((value) => value.toLowerCase()));
  return a.size === b.size && [...a].every((value) => b.has(value));
}
