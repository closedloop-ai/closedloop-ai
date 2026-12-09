import type { Octokit } from "@octokit/rest";
import type { GitHubActorType } from "@repo/api/src/types/github-actor";
import { GitHubFetchMechanism } from "@repo/api/src/types/github-read-model";
import { GitHubPRState } from "@repo/api/src/types/github-status";
import {
  type RepositoryDefaultAuthority,
  RepositoryDefaultAvailability,
  RepositoryDefaultCompleteness,
  type RepositoryDefaultProvenance,
  RepositoryDefaultReason,
  RepositoryDefaultSource,
  type RepositoryDefaultUnavailableObservation,
  repositoryDefaultAuthorityValidator,
  repositoryDefaultIdentityValidator,
  repositoryDefaultUnavailableObservationValidator,
} from "@repo/api/src/types/repository-default-identity";
import { VcsProviderKind } from "@repo/api/src/types/vcs-provider-kind";
import { toGitHubUserTokenProviderFailure } from "./provider-error-classification";
import {
  GitHubProviderResultStatus,
  type GitHubUserTokenProviderResult,
} from "./provider-result";
import { mapPullRequestAuthor } from "./pull-request-author";
import { normalizeGitHubTargetMergeability } from "./pull-request-target-mergeability";

export const GITHUB_PULL_REQUEST_REST_API_VERSION = "2026-03-10";

export type GitHubSinglePullRequestResult = {
  githubId: string;
  number: number;
  title: string;
  htmlUrl: string;
  headBranch: string;
  baseBranch: string;
  state: GitHubPRState;
  createdAt: string | null;
  updatedAt?: string;
  mergedAt: string | null;
  closedAt: string | null;
  authorLogin: string | null;
  authorProviderUserId?: string | null;
  authorActorType?: GitHubActorType | null;
  isDraft: boolean;
  headSha: string;
  baseSha: string;
  targetMergeability?: string;
  mergeCommitSha: string | null;
  additions?: number | null;
  deletions?: number | null;
  changedFiles?: number | null;
  headRepository?: RepositoryDefaultAuthority;
  headRepositoryUnavailable?: RepositoryDefaultUnavailableObservation;
};

export type GitHubPullRequestRestAuthorityObservation = Omit<
  RepositoryDefaultProvenance,
  "source" | "mechanism" | "eventAt"
>;

type PullsGetResponseData = Awaited<
  ReturnType<Octokit["rest"]["pulls"]["get"]>
>["data"];

export const GITHUB_PULL_REQUEST_REST_HEADERS = {
  "X-GitHub-Api-Version": GITHUB_PULL_REQUEST_REST_API_VERSION,
} as const;

export async function getSinglePullRequestWithProviderResult(
  octokit: Octokit,
  owner: string,
  repo: string,
  pullNumber: number,
  authorityObservation?: GitHubPullRequestRestAuthorityObservation
): Promise<GitHubUserTokenProviderResult<GitHubSinglePullRequestResult>> {
  try {
    const { data: pr } = await octokit.rest.pulls.get({
      owner,
      repo,
      pull_number: pullNumber,
      headers: GITHUB_PULL_REQUEST_REST_HEADERS,
    });
    return {
      status: GitHubProviderResultStatus.Success,
      value: mapSinglePullRequestResponse(pr, authorityObservation),
    };
  } catch (error) {
    return toGitHubUserTokenProviderFailure(error);
  }
}

export function mapSinglePullRequestResponse(
  pr: PullsGetResponseData,
  authorityObservation?: GitHubPullRequestRestAuthorityObservation
): GitHubSinglePullRequestResult {
  let state: GitHubPRState = GitHubPRState.Open;
  if (pr.merged_at) {
    state = GitHubPRState.Merged;
  } else if (pr.state === "closed") {
    state = GitHubPRState.Closed;
  }

  const headRepository = mapPullRequestHeadRepository(
    pr.head.repo,
    authorityObservation
  );

  return {
    githubId: String(pr.id),
    number: pr.number,
    title: pr.title,
    htmlUrl: pr.html_url,
    headBranch: pr.head.ref,
    baseBranch: pr.base.ref,
    state,
    createdAt: pr.created_at ?? null,
    updatedAt: pr.updated_at,
    mergedAt: pr.merged_at ?? null,
    closedAt: pr.closed_at ?? null,
    ...mapPullRequestAuthor(pr.user),
    isDraft: pr.draft ?? false,
    headSha: pr.head.sha,
    baseSha: pr.base.sha,
    ...(pr.mergeable === undefined
      ? {}
      : {
          targetMergeability: normalizeGitHubTargetMergeability(pr.mergeable),
        }),
    mergeCommitSha: pr.merge_commit_sha ?? null,
    ...(pr.additions === undefined ? {} : { additions: pr.additions }),
    ...(pr.deletions === undefined ? {} : { deletions: pr.deletions }),
    ...(pr.changed_files === undefined
      ? {}
      : { changedFiles: pr.changed_files }),
    ...headRepository,
  };
}

function mapPullRequestHeadRepository(
  repository: PullsGetResponseData["head"]["repo"],
  observation: GitHubPullRequestRestAuthorityObservation | undefined
): Pick<
  GitHubSinglePullRequestResult,
  "headRepository" | "headRepositoryUnavailable"
> {
  if (!observation) {
    return {};
  }

  const provenance = toPullRequestRestProvenance(observation);
  if (!repository) {
    return {
      headRepositoryUnavailable:
        repositoryDefaultUnavailableObservationValidator.parse({
          reason: RepositoryDefaultReason.NotReported,
          provenance,
        }),
    };
  }

  const providerRepositoryId = normalizeProviderRepositoryId(repository.id);
  const identity = repositoryDefaultIdentityValidator.safeParse({
    provider: VcsProviderKind.GitHub,
    providerRepositoryId,
    fullName: repository.full_name,
  });
  if (!identity.success) {
    return {
      headRepositoryUnavailable:
        repositoryDefaultUnavailableObservationValidator.parse({
          reason: RepositoryDefaultReason.Malformed,
          provenance,
        }),
    };
  }

  const rawDefaultBranch: unknown = repository.default_branch;
  const defaultBranch =
    typeof rawDefaultBranch === "string" ? rawDefaultBranch.trim() : "";
  const evidence = defaultBranch
    ? {
        availability: RepositoryDefaultAvailability.Available,
        completeness: RepositoryDefaultCompleteness.Complete,
        defaultBranch,
      }
    : {
        availability: RepositoryDefaultAvailability.Unavailable,
        completeness: RepositoryDefaultCompleteness.Unavailable,
        reason:
          rawDefaultBranch === null || rawDefaultBranch === undefined
            ? RepositoryDefaultReason.NotReported
            : RepositoryDefaultReason.Malformed,
      };

  return {
    headRepository: repositoryDefaultAuthorityValidator.parse({
      repository: identity.data,
      evidence,
      provenance,
    }),
  };
}

function toPullRequestRestProvenance(
  observation: GitHubPullRequestRestAuthorityObservation
): RepositoryDefaultProvenance {
  return {
    source: RepositoryDefaultSource.PullRequestRest,
    mechanism: GitHubFetchMechanism.Rest,
    trigger: observation.trigger,
    credentialType: observation.credentialType,
    ...(observation.credentialOwnerId === undefined
      ? {}
      : { credentialOwnerId: observation.credentialOwnerId }),
    observationKey: observation.observationKey,
    observedAt: observation.observedAt,
  };
}

function normalizeProviderRepositoryId(value: unknown): string | null {
  if (
    !(typeof value === "number" && Number.isSafeInteger(value) && value > 0)
  ) {
    return null;
  }
  return String(value);
}
