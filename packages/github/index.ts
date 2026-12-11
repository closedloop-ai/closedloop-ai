import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { createAppAuth } from "@octokit/auth-app";
import { Octokit } from "@octokit/rest";
import {
  type BranchViewCheck,
  BranchViewCheckKind,
} from "@repo/api/src/types/branch-view";
import type {
  GitHubBundledPullRequestsObserver,
  GitHubBundledPullRequestsResult,
  GitHubRepositoryDefaultObservationContext,
} from "@repo/api/src/types/github-read-model";
import { GitHubBundledPullRequestsStopReason } from "@repo/api/src/types/github-read-model";
import {
  StatusCheckRollupFailureReason,
  type StatusCheckRollupState,
} from "@repo/api/src/types/github-status";
import { log } from "@repo/observability/log";
import { queryBundledPullRequestsWithProviderResult } from "./bundled-pull-requests";
import {
  type GitHubPullRequestIssueComment,
  type GitHubPullRequestReview,
  type GitHubPullRequestReviewComment,
  mapPullRequestIssueComment,
  mapPullRequestReview,
  mapPullRequestReviewComment,
} from "./comment-payloads";
import { parseDispatchRepo } from "./dispatch-repo";
import { getInstallationOctokit } from "./installation-auth";
import { keys, webhookSecretKeys } from "./keys";
import {
  classifyGitHubProviderError,
  recoverPartialGraphqlEnvelope,
  toGitHubProviderFailure,
} from "./provider-error-classification";
import {
  getStatusCheckDedupeKey,
  hashProviderKey,
  normalizeProviderStatus,
  normalizeProviderText,
  parseProviderTimestamp,
  sanitizeProviderUrl,
} from "./provider-field-normalize";
import {
  type GitHubProviderResult,
  GitHubProviderResultStatus,
} from "./provider-result";
import {
  type GitHubPageBounds,
  readPullRequestIssueCommentPages,
  readPullRequestReviewCommentPages,
  readPullRequestReviewPages,
} from "./pull-request-comment-pages";
import {
  mapRepositoryPullRequest,
  normalizeRepositoryPullRequestListLimit,
  type RepositoryPullRequestListItem as RepositoryPullRequestListItemShape,
  repositoryPullRequestMatchesState,
} from "./repository-pull-request-list";
import {
  fetchReviewThreadMetadataByCommentId,
  MAX_PR_METADATA_PAGES,
} from "./review-thread-lookup";

// biome-ignore lint/performance/noBarrelFile: packages/github/index.ts is the package API surface.
export { queryBundledPullRequestsWithProviderResult } from "./bundled-pull-requests";
export type {
  GitHubCommentAuthor,
  GitHubPullRequestIssueComment,
  GitHubPullRequestReview,
  GitHubPullRequestReviewComment,
} from "./comment-payloads";
export {
  compareBranchFileChangesWithProviderResult,
  GITHUB_COMPARE_FILE_LIMIT,
  type GitHubChangedFile,
  type GitHubComparedFiles,
} from "./compare-branch-file-changes";
export {
  GitHubOperationProviderResultStatus,
  GitHubProviderFailureStage,
  type GitHubProviderResult,
  GitHubProviderResultStatus,
  type GitHubUserTokenProviderResult,
  GitHubUserTokenProviderResultStatus,
} from "./provider-result";
export {
  type GitHubPullRequestRestAuthorityObservation,
  type GitHubSinglePullRequestResult,
  getSinglePullRequestWithProviderResult,
} from "./pull-request-rest";
export { queryPullRequestsByNumberWithProviderResult } from "./pull-requests-by-number";

const COMMIT_SHA_REGEX = /^[0-9a-f]{40}$/i;
const CHECK_RUN_DEDUPE_PRIORITY = 0;
const STATUS_CONTEXT_DEDUPE_PRIORITY = 1;

let _config: ReturnType<typeof keys> | null = null;
function getConfig() {
  if (!_config) {
    _config = keys();
  }
  return _config;
}

export async function getAuthenticatedOctokit(): Promise<Octokit> {
  const config = getConfig();
  const { owner: dispatchOwner, repo: dispatchRepo } = parseDispatchRepo(
    config.GITHUB_APP_DISPATCH_REPO
  );

  const auth = createAppAuth({
    appId: config.GITHUB_APP_ID,
    privateKey: config.GITHUB_APP_PRIVATE_KEY,
  });

  const appOctokit = new Octokit({
    authStrategy: createAppAuth,
    auth: {
      appId: config.GITHUB_APP_ID,
      privateKey: config.GITHUB_APP_PRIVATE_KEY,
    },
  });

  const { data: installation } = await appOctokit.apps.getRepoInstallation({
    owner: dispatchOwner,
    repo: dispatchRepo,
  });

  const installationAuth = await auth({
    type: "installation",
    installationId: installation.id,
  });

  return new Octokit({
    auth: installationAuth.token,
  });
}

export function verifyWebhookSignature(
  payload: string,
  signature: string
): boolean {
  if (!signature.startsWith("sha256=")) {
    return false;
  }

  const { GITHUB_APP_WEBHOOK_SECRET } = webhookSecretKeys();
  const expectedSignature = createHmac("sha256", GITHUB_APP_WEBHOOK_SECRET)
    .update(payload)
    .digest("hex");

  const providedSignature = signature.slice(7);

  try {
    return timingSafeEqual(
      Buffer.from(expectedSignature, "hex"),
      Buffer.from(providedSignature, "hex")
    );
  } catch {
    return false;
  }
}

export async function deleteInstallation(
  installationId: string
): Promise<{ success: boolean; error?: string }> {
  const config = getConfig();

  try {
    const appOctokit = new Octokit({
      authStrategy: createAppAuth,
      auth: {
        appId: config.GITHUB_APP_ID,
        privateKey: config.GITHUB_APP_PRIVATE_KEY,
      },
    });

    await appOctokit.apps.deleteInstallation({
      installation_id: Number.parseInt(installationId, 10),
    });

    log.info("[github/app] Deleted installation", { installationId });
    return { success: true };
  } catch (error) {
    const errorMessage =
      error instanceof Error ? error.message : "Unknown error";
    log.error("[github/app] Failed to delete installation", {
      installationId,
      error: errorMessage,
    });
    return { success: false, error: errorMessage };
  }
}

/**
 * Get branches for a GitHub repository using GitHub GraphQL API with the
 * caller's client. Fetches up to 100 branches, sorted by committedDate
 * descending. Returns the top `limit` branches with the provider-reported
 * default branch pinned at position 0. A missing default branch is preserved
 * as unavailable rather than inferred from a conventional branch name.
 *
 * @param octokit - The caller's GitHub client
 * @param owner - Repository owner (org or user)
 * @param name - Repository name
 * @param limit - Maximum number of branches to return (default: 20)
 */
export async function getRepositoryBranches(
  octokit: Octokit,
  owner: string,
  name: string,
  limit = 20
): Promise<Array<{ name: string; committedDate: string; isDefault: boolean }>> {
  try {
    const query = `
      query($owner: String!, $name: String!) {
        repository(owner: $owner, name: $name) {
          defaultBranchRef {
            name
          }
          refs(refPrefix: "refs/heads/", first: 100, orderBy: {field: TAG_COMMIT_DATE, direction: DESC}) {
            nodes {
              name
              target {
                ... on Commit {
                  committedDate
                }
              }
            }
          }
        }
      }
    `;

    const response = await octokit.graphql<{
      repository: {
        defaultBranchRef: { name: string } | null;
        refs: {
          nodes: Array<{
            name: string;
            target: { committedDate?: string };
          }>;
        };
      };
    }>(query, {
      owner,
      name,
    });

    const defaultBranch = response.repository.defaultBranchRef?.name;

    const branches = response.repository.refs.nodes
      .map((node) => ({
        name: node.name,
        committedDate: node.target.committedDate ?? new Date(0).toISOString(),
        isDefault: defaultBranch !== undefined && node.name === defaultBranch,
      }))
      .sort(
        (a, b) =>
          new Date(b.committedDate).getTime() -
          new Date(a.committedDate).getTime()
      );

    const defaultBranchIndex = branches.findIndex((b) => b.isDefault);
    if (defaultBranchIndex > 0) {
      const [defaultBranchObj] = branches.splice(defaultBranchIndex, 1);
      branches.unshift(defaultBranchObj);
    } else if (defaultBranchIndex === -1 && defaultBranch !== undefined) {
      branches.unshift({
        name: defaultBranch,
        committedDate: new Date(0).toISOString(),
        isDefault: true,
      });
    }

    return branches.slice(0, limit);
  } catch (error) {
    const errorMessage =
      error instanceof Error ? error.message : "Unknown error";
    log.error("[github/branches] Failed to fetch branches", {
      owner,
      name,
      error: errorMessage,
    });
    throw new Error(`Failed to fetch branches: ${errorMessage}`);
  }
}

export type RepositoryPullRequestListItem = RepositoryPullRequestListItemShape;
export type RepositoryPullRequest = RepositoryPullRequestListItemShape;

export type RepositoryPullRequestListResult = {
  pullRequests: RepositoryPullRequest[];
  hasMore: boolean;
  truncated: boolean;
  pageInfo: NonNullable<GitHubBundledPullRequestsResult["pageInfo"]>;
  stopReason: NonNullable<GitHubBundledPullRequestsResult["stopReason"]>;
};

export async function getRepositoryPullRequestsWithMetadata(
  octokit: Octokit,
  owner: string,
  name: string,
  options?: {
    state?: "open" | "closed" | "all";
    limit?: number;
  },
  observer?: GitHubBundledPullRequestsObserver,
  repositoryDefaultContext?: GitHubRepositoryDefaultObservationContext
): Promise<RepositoryPullRequestListResult> {
  const limit = normalizeRepositoryPullRequestListLimit(options?.limit);
  const state = options?.state ?? "all";

  try {
    const result = await queryBundledPullRequestsWithProviderResult(
      octokit,
      owner,
      name,
      [],
      {},
      observer,
      repositoryDefaultContext
    );
    if (result.status !== GitHubProviderResultStatus.Success) {
      throw new Error(result.status);
    }

    const pullRequests = result.value.pullRequests
      .filter((pr) => repositoryPullRequestMatchesState(pr, state))
      .slice(0, limit)
      .map((pr) => mapRepositoryPullRequest(pr, `${owner}/${name}`));
    return {
      pullRequests,
      hasMore: result.value.hasMore === true,
      truncated: result.value.truncated === true,
      pageInfo: result.value.pageInfo ?? {
        hasNextPage: false,
        endCursor: null,
      },
      stopReason:
        result.value.stopReason ?? GitHubBundledPullRequestsStopReason.Complete,
    };
  } catch (error) {
    const errorMessage =
      error instanceof Error ? error.message : "Unknown error";
    log.error("[github/pull-requests] Failed to fetch pull requests", {
      owner,
      name,
      error: errorMessage,
    });
    throw new Error(`Failed to fetch pull requests: ${errorMessage}`);
  }
}

export type StatusCheckRollupCheck = BranchViewCheck & {
  providerNodeId: string | null;
  position: number;
};

export type StatusCheckRollupResult =
  | {
      ok: true;
      state: StatusCheckRollupState | null;
      checks: StatusCheckRollupCheck[];
      totalCount: number;
      truncated: boolean;
    }
  | { ok: false; reason: StatusCheckRollupFailureReason };

type StatusCheckRollupResponse = {
  repository: {
    object: {
      __typename: string | null;
      statusCheckRollup?: {
        state: StatusCheckRollupState;
        contexts: {
          totalCount: number;
          pageInfo: { hasNextPage: boolean };
          nodes: StatusCheckRollupNode[];
        } | null;
      } | null;
    } | null;
  } | null;
};

type StatusCheckRollupNode =
  | {
      __typename: "CheckRun";
      id: string | null;
      name: string | null;
      status: string | null;
      conclusion: string | null;
      startedAt: string | null;
      completedAt: string | null;
      detailsUrl: string | null;
      url: string | null;
    }
  | {
      __typename: "StatusContext";
      context: string | null;
      state: string | null;
      createdAt: string | null;
      targetUrl: string | null;
    }
  | { __typename: string | null }
  | null;

type StatusCheckRollupCandidate = StatusCheckRollupCheck & {
  dedupeKey: string;
  observedAt: string | null;
  sourcePriority: number;
};

type StatusCheckRollupQueryContext = {
  owner: string;
  repo: string;
  commitSha: string;
};

export async function queryStatusCheckRollupWithProviderResult(
  octokit: Octokit,
  owner: string,
  repo: string,
  commitSha: string
): Promise<GitHubProviderResult<StatusCheckRollupResult>> {
  const invalidInputResult = validateStatusCheckRollupInput(
    owner,
    repo,
    commitSha
  );
  if (invalidInputResult) {
    return {
      status: GitHubProviderResultStatus.Success,
      value: invalidInputResult,
    };
  }

  const query = `
    query GetStatusCheckRollup($owner: String!, $repo: String!, $commitSha: String!) {
      repository(owner: $owner, name: $repo) {
        object(expression: $commitSha) {
          __typename
          ... on Commit {
            statusCheckRollup {
              state
              contexts(first: 100) {
                totalCount
                pageInfo {
                  hasNextPage
                }
                nodes {
                  __typename
                  ... on CheckRun {
                    id
                    name
                    status
                    conclusion
                    startedAt
                    completedAt
                    detailsUrl
                    url
                  }
                  ... on StatusContext {
                    context
                    state
                    createdAt
                    targetUrl
                  }
                }
              }
            }
          }
        }
      }
    }
  `;

  try {
    const data = await octokit.graphql<StatusCheckRollupResponse>(query, {
      owner,
      repo,
      commitSha,
    });

    return {
      status: GitHubProviderResultStatus.Success,
      value: mapStatusCheckRollupResponse(data?.repository ?? null, {
        owner,
        repo,
        commitSha,
      }),
    };
  } catch (error) {
    const classification = classifyGitHubProviderError(error);
    if (
      classification.status === GitHubProviderResultStatus.ProviderRateLimit
    ) {
      return classification;
    }

    const partialResult = mapPartialStatusCheckRollupError(error, {
      owner,
      repo,
      commitSha,
    });
    if (partialResult) {
      return {
        status: GitHubProviderResultStatus.Success,
        value: partialResult,
      };
    }

    return { status: GitHubProviderResultStatus.ProviderUnavailable };
  }
}

function mapPartialStatusCheckRollupError(
  error: unknown,
  context: StatusCheckRollupQueryContext
): StatusCheckRollupResult | null {
  const partial = recoverPartialGraphqlEnvelope(
    error,
    isStatusCheckRollupResponse
  );
  if (!partial) {
    return null;
  }

  const result = mapStatusCheckRollupResponse(
    partial.data.repository ?? null,
    context
  );
  if (!result.ok) {
    return null;
  }

  log.warn("[github/rollup] Recovered rollup from partial GraphQL data", {
    ...context,
    graphqlErrorCount: partial.errors.length,
  });
  return result;
}

function isStatusCheckRollupResponse(
  value: unknown
): value is StatusCheckRollupResponse {
  return typeof value === "object" && value !== null && "repository" in value;
}

function validateStatusCheckRollupInput(
  owner: string,
  repo: string,
  commitSha: string
): StatusCheckRollupResult | null {
  if (!(owner && repo)) {
    log.warn("[github/rollup] Missing owner or repo", { owner, repo });
    return { ok: false, reason: StatusCheckRollupFailureReason.InvalidInput };
  }

  if (!COMMIT_SHA_REGEX.test(commitSha)) {
    log.warn("[github/rollup] Invalid commit SHA (must be 40 chars)", {
      commitSha,
      length: commitSha.length,
    });
    return { ok: false, reason: StatusCheckRollupFailureReason.InvalidInput };
  }

  return null;
}

function mapStatusCheckRollupResponse(
  repository: StatusCheckRollupResponse["repository"] | null,
  context: StatusCheckRollupQueryContext
): StatusCheckRollupResult {
  if (!repository) {
    log.warn("[github/rollup] Repository unavailable", context);
    return {
      ok: false,
      reason: StatusCheckRollupFailureReason.GraphqlError,
    };
  }

  const object = repository.object ?? null;
  if (object?.__typename !== "Commit") {
    log.warn("[github/rollup] Commit object unavailable", {
      ...context,
      objectType: object?.__typename ?? null,
    });
    return {
      ok: false,
      reason: StatusCheckRollupFailureReason.GraphqlError,
    };
  }

  const rollup = object.statusCheckRollup ?? null;
  if (!rollup) {
    return {
      ok: true,
      state: null,
      checks: [],
      totalCount: 0,
      truncated: false,
    };
  }

  const nodes = rollup.contexts?.nodes ?? [];
  const checks = mapStatusCheckRollupNodes(nodes);
  const providerTruncated = Boolean(rollup.contexts?.pageInfo.hasNextPage);
  const totalCount = providerTruncated
    ? (rollup.contexts?.totalCount ?? checks.length)
    : checks.length;
  return {
    ok: true,
    state: rollup.state,
    checks,
    totalCount,
    truncated: providerTruncated,
  };
}

function mapStatusCheckRollupNodes(
  nodes: StatusCheckRollupNode[]
): StatusCheckRollupCheck[] {
  const candidates: StatusCheckRollupCandidate[] = [];

  for (const node of nodes) {
    if (!node) {
      continue;
    }
    if (isCheckRunNode(node)) {
      const check = mapCheckRunNode(node, candidates.length);
      if (check) {
        candidates.push(check);
      }
      continue;
    }
    if (isStatusContextNode(node)) {
      candidates.push(mapStatusContextNode(node, candidates.length));
    }
  }

  return dedupeStatusCheckRollupCandidates(candidates);
}

function isCheckRunNode(
  node: Exclude<StatusCheckRollupNode, null>
): node is Extract<StatusCheckRollupNode, { __typename: "CheckRun" }> {
  return node.__typename === "CheckRun" && "id" in node;
}

function isStatusContextNode(
  node: Exclude<StatusCheckRollupNode, null>
): node is Extract<StatusCheckRollupNode, { __typename: "StatusContext" }> {
  return node.__typename === "StatusContext" && "context" in node;
}

function mapCheckRunNode(
  node: Extract<StatusCheckRollupNode, { __typename: "CheckRun" }>,
  position: number
): StatusCheckRollupCandidate | null {
  const providerNodeId = normalizeProviderText(node.id, 255);
  if (!providerNodeId) {
    return null;
  }
  const name = normalizeProviderText(node.name, 255) ?? "Unnamed check";

  return {
    id: `node:${hashProviderKey(providerNodeId)}`,
    kind: BranchViewCheckKind.CheckRun,
    name,
    status: normalizeProviderStatus(node.status),
    conclusion: normalizeProviderStatus(node.conclusion),
    targetUrl:
      sanitizeProviderUrl(node.detailsUrl) ?? sanitizeProviderUrl(node.url),
    providerNodeId,
    position,
    dedupeKey: getStatusCheckDedupeKey(name),
    observedAt: node.completedAt ?? node.startedAt ?? null,
    sourcePriority: CHECK_RUN_DEDUPE_PRIORITY,
  };
}

function mapStatusContextNode(
  node: Extract<StatusCheckRollupNode, { __typename: "StatusContext" }>,
  position: number
): StatusCheckRollupCandidate {
  const name =
    normalizeProviderText(node.context, 255) ?? "Unnamed status context";

  return {
    id: `context:${hashProviderKey(name)}`,
    kind: BranchViewCheckKind.StatusContext,
    name,
    status: normalizeProviderStatus(node.state),
    conclusion: null,
    targetUrl: sanitizeProviderUrl(node.targetUrl),
    providerNodeId: null,
    position,
    dedupeKey: getStatusCheckDedupeKey(name),
    observedAt: node.createdAt ?? null,
    sourcePriority: STATUS_CONTEXT_DEDUPE_PRIORITY,
  };
}

function dedupeStatusCheckRollupCandidates(
  candidates: StatusCheckRollupCandidate[]
): StatusCheckRollupCheck[] {
  const byEffectiveIdentity = new Map<string, StatusCheckRollupCandidate>();

  for (const candidate of candidates) {
    const previous = byEffectiveIdentity.get(candidate.dedupeKey);
    if (!previous || shouldReplaceStatusCheckCandidate(previous, candidate)) {
      byEffectiveIdentity.set(candidate.dedupeKey, candidate);
    }
  }

  return Array.from(byEffectiveIdentity.values())
    .sort((left, right) => left.position - right.position)
    .map(({ dedupeKey, observedAt, sourcePriority, ...check }, position) => ({
      ...check,
      position,
    }));
}

function shouldReplaceStatusCheckCandidate(
  previous: StatusCheckRollupCandidate,
  candidate: StatusCheckRollupCandidate
): boolean {
  const previousTime = parseProviderTimestamp(previous.observedAt);
  const candidateTime = parseProviderTimestamp(candidate.observedAt);

  if (candidateTime !== previousTime) {
    return candidateTime > previousTime;
  }
  if (candidate.sourcePriority !== previous.sourcePriority) {
    return candidate.sourcePriority < previous.sourcePriority;
  }
  return candidate.position > previous.position;
}

const MAX_PR_METADATA_ROWS = 500;
const MAX_PAGE_SIZE = 100;

export type GitHubPullRequestMetadataListOptions = {
  limit?: number;
  pageSize?: number;
  includeReviewThreadMetadata?: boolean;
};

export async function listPullRequestReviewCommentsWithProviderResult(
  octokit: Octokit,
  owner: string,
  repo: string,
  pullNumber: number,
  options: GitHubPullRequestMetadataListOptions = {}
): Promise<GitHubProviderResult<GitHubPullRequestReviewComment[]>> {
  try {
    const { items: comments } = await readPullRequestReviewCommentPages(
      octokit,
      owner,
      repo,
      pullNumber,
      metadataPageBounds(options)
    );
    const reviewThreadMetadata =
      options.includeReviewThreadMetadata === false
        ? new Map<number, { id: string; isResolved: boolean }>()
        : await fetchReviewThreadMetadataByCommentId(
            octokit,
            owner,
            repo,
            pullNumber,
            MAX_PR_METADATA_PAGES
          );

    return {
      status: GitHubProviderResultStatus.Success,
      value: comments.map((comment) =>
        mapPullRequestReviewComment(
          comment,
          reviewThreadMetadata.get(comment.id)?.id ?? null,
          reviewThreadMetadata.get(comment.id)?.isResolved ?? null
        )
      ),
    };
  } catch (error) {
    return toGitHubProviderFailure(error);
  }
}

export async function listPullRequestReviewsWithProviderResult(
  octokit: Octokit,
  owner: string,
  repo: string,
  pullNumber: number,
  options: GitHubPullRequestMetadataListOptions = {}
): Promise<GitHubProviderResult<GitHubPullRequestReview[]>> {
  try {
    const { items: reviews } = await readPullRequestReviewPages(
      octokit,
      owner,
      repo,
      pullNumber,
      metadataPageBounds(options)
    );
    return {
      status: GitHubProviderResultStatus.Success,
      value: reviews.map(mapPullRequestReview),
    };
  } catch (error) {
    return toGitHubProviderFailure(error);
  }
}

export async function listPullRequestIssueCommentsWithProviderResult(
  octokit: Octokit,
  owner: string,
  repo: string,
  pullNumber: number,
  options: GitHubPullRequestMetadataListOptions = {}
): Promise<GitHubProviderResult<GitHubPullRequestIssueComment[]>> {
  try {
    const { items: comments } = await readPullRequestIssueCommentPages(
      octokit,
      owner,
      repo,
      pullNumber,
      metadataPageBounds(options)
    );
    return {
      status: GitHubProviderResultStatus.Success,
      value: comments.map(mapPullRequestIssueComment),
    };
  } catch (error) {
    return toGitHubProviderFailure(error);
  }
}

export async function verifyBranchExists(
  octokit: Octokit,
  owner: string,
  repo: string,
  branch: string
): Promise<boolean> {
  try {
    await octokit.rest.repos.getBranch({ owner, repo, branch });
    return true;
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status === 404) {
      return false;
    }
    const errorMessage =
      error instanceof Error ? error.message : "Unknown error";
    log.error("[github/branch] Failed to verify branch existence", {
      owner,
      repo,
      branch,
      error: errorMessage,
    });
    throw new Error(
      `Failed to verify branch "${branch}" in ${owner}/${repo}: ${errorMessage}`
    );
  }
}

/**
 * Fetch ALL branch names for a GitHub repository using pagination.
 * Looks up the GitHub App installation for the given owner/repo, then
 * iterates through every page of branches via the REST API.
 *
 * @param owner - Repository owner (org or user)
 * @param repo - Repository name
 * @returns Array of branch name strings
 */
export async function listAllBranchNames(
  owner: string,
  repo: string
): Promise<string[]> {
  const config = getConfig();

  const appOctokit = new Octokit({
    authStrategy: createAppAuth,
    auth: {
      appId: config.GITHUB_APP_ID,
      privateKey: config.GITHUB_APP_PRIVATE_KEY,
    },
  });

  try {
    const { data: installation } = await appOctokit.apps.getRepoInstallation({
      owner,
      repo,
    });

    const octokit = await getInstallationOctokit(String(installation.id));

    const branches = await octokit.paginate(octokit.repos.listBranches, {
      owner,
      repo,
      per_page: 100,
    });

    return branches.map((branch) => branch.name);
  } catch (error) {
    const errorMessage =
      error instanceof Error ? error.message : "Unknown error";
    throw new Error(`Failed to list all branch names: ${errorMessage}`);
  }
}

function normalizeBoundedCount(
  value: number | undefined,
  cap: number,
  fallback = cap
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(cap, Math.max(1, Math.floor(value)));
}

function metadataPageBounds(
  options: GitHubPullRequestMetadataListOptions
): GitHubPageBounds {
  return {
    pageSize: normalizeBoundedCount(options.pageSize, MAX_PAGE_SIZE),
    maxPages: MAX_PR_METADATA_PAGES,
    limit: normalizeBoundedCount(options.limit, MAX_PR_METADATA_ROWS),
  };
}
