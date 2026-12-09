import { parseRepositoryFullName } from "@repo/api/src/types/branch-repository";
import {
  type GetBranchesResponse,
  GitHubCredentialKind,
} from "@repo/api/src/types/github";
import {
  GitHubFetchCredentialType,
  GitHubFetchMechanism,
  GitHubFetchTrigger,
} from "@repo/api/src/types/github-read-model";
import { RepositoryDefaultSource } from "@repo/api/src/types/repository-default-identity";
import { Result, Status, type StatusCode } from "@repo/api/src/types/result";
import type { PublicRepository } from "@repo/database";
import { withDb } from "@repo/database";
import { boundedFetch } from "@repo/github/bounded-fetch";
import { log } from "@repo/observability/log";
import { v7 as uuidv7 } from "uuid";
import { z } from "zod";
import { getPrismaErrorCode } from "@/lib/db-utils";
import {
  extractGitHubHttpStatus,
  GitHubAccessIntent,
} from "@/lib/github/github-access";
import { getGitHubClient } from "@/lib/github/github-client-resolver";
import {
  mapGitHubRepositoryDefaultAuthority,
  repositoryDefaultAuthorityPersistenceData,
} from "@/lib/github/repository-default-authority";
import type { OrganizationWriteOutcome } from "@/lib/organization-write-receipt";
import {
  type RecordWriteInTransaction,
  writeRecorded,
} from "@/lib/record-write-in-transaction";
import { refreshExistingPublicRepositoryAuthority } from "./authority-persistence";

type GitHubRepoApiResponse = {
  id: number;
  full_name: string;
  name: string;
  owner: { login: string };
  html_url: string;
  private: boolean;
  default_branch?: unknown;
};

const PROTOCOL_PATTERN = /^https?:\/\//i;
const WWW_PREFIX_PATTERN = /^www\./i;
const GIT_SUFFIX_PATTERN = /\.git$/i;
const TRAILING_SLASH_PATTERN = /\/+$/;
const EMBEDDED_BRANCH_DATA_PATTERN =
  /<script type="application\/json" data-target="react-app\.embeddedData">(?<data>.*?)<\/script>/s;
const GITHUB_REST_API_VERSION = "2026-03-10";
const GITHUB_API_HEADERS = {
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": GITHUB_REST_API_VERSION,
} as const;
const GITHUB_BRANCHES_PAGE_HEADERS = {
  Accept: "text/html,application/xhtml+xml",
} as const;
export const PUBLIC_BRANCHES_MAX_PAGES = 10;

const publicGitHubBranchSchema = z.object({
  name: z.string(),
  authoredDate: z.string(),
  isDefault: z.boolean(),
});

const publicGitHubBranchesPageSchema = z.object({
  payload: z.object({
    current_page: z.number().int().positive(),
    has_more: z.boolean(),
    per_page: z.number().int().positive(),
    branches: z.array(publicGitHubBranchSchema),
  }),
  appPayload: z.object({
    repo: z.object({
      defaultBranch: z.string(),
    }),
  }),
});

function extractEmbeddedBranchData(html: string) {
  const match = EMBEDDED_BRANCH_DATA_PATTERN.exec(html);
  if (!match?.groups?.data) {
    throw new Error(
      "GitHub branches page did not include embedded branch data"
    );
  }

  const parsed = JSON.parse(match.groups.data) as unknown;
  return publicGitHubBranchesPageSchema.parse(parsed);
}

async function fetchPublicBranchesPage(
  owner: string,
  name: string,
  page: number
) {
  const response = await boundedFetch(
    `https://github.com/${owner}/${name}/branches/active?page=${page}`,
    {
      headers: GITHUB_BRANCHES_PAGE_HEADERS,
    }
  );

  if (!response.ok) {
    throw new Error(`Failed to fetch GitHub branches page: ${response.status}`);
  }

  return extractEmbeddedBranchData(await response.text());
}

async function getPublicRepositoryBranches(
  owner: string,
  name: string,
  limit = 20
): Promise<GetBranchesResponse> {
  const branches: GetBranchesResponse["branches"] = [];
  const seenBranchNames = new Set<string>();
  let page = 1;
  let upstreamHasMore: boolean | null = null;
  let defaultBranchName: string | null = null;

  while (
    branches.length < limit &&
    upstreamHasMore !== false &&
    page <= PUBLIC_BRANCHES_MAX_PAGES
  ) {
    const branchPage = await fetchPublicBranchesPage(owner, name, page);
    defaultBranchName ??= branchPage.appPayload.repo.defaultBranch;

    for (const branch of branchPage.payload.branches) {
      if (seenBranchNames.has(branch.name)) {
        continue;
      }
      seenBranchNames.add(branch.name);
      branches.push({
        name: branch.name,
        committedDate: branch.authoredDate,
        isDefault: branch.isDefault,
      });
    }

    upstreamHasMore = branchPage.payload.has_more;
    page += 1;
  }

  const hasMore = upstreamHasMore === true;
  const truncated = hasMore && branches.length < limit;

  if (truncated) {
    log.warn("[public-repositories] Branch page scrape hit the page cap", {
      owner,
      name,
      limit,
      collected: branches.length,
      maxPages: PUBLIC_BRANCHES_MAX_PAGES,
    });
  }

  branches.sort(
    (a, b) =>
      new Date(b.committedDate).getTime() - new Date(a.committedDate).getTime()
  );

  const resolvedDefaultBranchName = defaultBranchName ?? "main";
  const defaultBranchIndex = branches.findIndex(
    (branch) => branch.name === resolvedDefaultBranchName
  );

  if (defaultBranchIndex > 0) {
    const [defaultBranch] = branches.splice(defaultBranchIndex, 1);
    branches.unshift({ ...defaultBranch, isDefault: true });
  } else if (defaultBranchIndex === 0) {
    branches[0] = { ...branches[0], isDefault: true };
  } else {
    branches.unshift({
      name: resolvedDefaultBranchName,
      committedDate: new Date(0).toISOString(),
      isDefault: true,
    });
  }

  return {
    branches: branches.slice(0, limit),
    ...(hasMore ? { hasMore } : {}),
    ...(truncated ? { truncated } : {}),
  };
}

export function parseGitHubRepoUrl(
  url: string
): { owner: string; name: string } | null {
  let normalized = url.trim().replace(PROTOCOL_PATTERN, "");

  normalized = normalized.replace(WWW_PREFIX_PATTERN, "");

  normalized = normalized
    .replace(GIT_SUFFIX_PATTERN, "")
    .replace(TRAILING_SLASH_PATTERN, "");

  if (normalized.toLowerCase().startsWith("github.com/")) {
    normalized = normalized.slice("github.com/".length);
  }

  const identity = parseRepositoryFullName(normalized);
  return identity ? { owner: identity.owner, name: identity.repo } : null;
}

export const publicRepositoryService = {
  async addPublicRepository(
    organizationId: string,
    userId: string,
    url: string,
    recordWrite?: RecordWriteInTransaction<OrganizationWriteOutcome>
  ): Promise<
    Result<PublicRepository, StatusCode | AddPublicRepositoryErrorCode>
  > {
    const parsed = parseGitHubRepoUrl(url);
    if (!parsed) {
      log.warn("[public-repositories] Failed to parse GitHub repo URL", {
        url,
      });
      return Result.err(Status.BadRequest);
    }

    const { owner, name } = parsed;
    const acquisition = {
      observationKey: `repository_rest:${uuidv7()}`,
      observedAt: new Date(),
    };

    const lookup = await lookupGitHubRepository(
      organizationId,
      userId,
      owner,
      name
    );
    if (lookup.status === PublicRepoLookupStatus.NotFound) {
      log.warn("[public-repositories] GitHub repo not found or not public", {
        owner,
        name,
      });
      return Result.err(Status.NotFound);
    }
    if (lookup.status === PublicRepoLookupStatus.NotPublic) {
      log.warn("[public-repositories] Repository is private, refusing", {
        owner,
        name,
      });
      return Result.err(AddPublicRepositoryErrorCode.RepositoryNotPublic);
    }
    if (lookup.status !== PublicRepoLookupStatus.Found) {
      log.error("[public-repositories] GitHub API error", { owner, name });
      return Result.err(Status.Error);
    }
    const repoData = lookup.repo;
    const defaultAuthority = mapGitHubRepositoryDefaultAuthority({
      providerRepositoryId: String(repoData.id),
      fullName: repoData.full_name,
      defaultBranch: repoData.default_branch,
      source: RepositoryDefaultSource.RepositoryRest,
      mechanism: GitHubFetchMechanism.Rest,
      trigger: GitHubFetchTrigger.UserAction,
      credentialType: lookup.credentialType,
      ...(lookup.credentialOwnerId
        ? { credentialOwnerId: lookup.credentialOwnerId }
        : {}),
      observationKey: acquisition.observationKey,
      observedAt: acquisition.observedAt,
    });

    try {
      const repo = await writeRecorded(
        recordWrite,
        () =>
          withDb((db) =>
            db.publicRepository.create({
              data: {
                organizationId,
                githubRepoId: String(repoData.id),
                fullName: repoData.full_name,
                owner: repoData.owner.login,
                name: repoData.name,
                htmlUrl: repoData.html_url,
                ...repositoryDefaultAuthorityPersistenceData(defaultAuthority),
              },
            })
          ),
        () => ({ changed: true })
      );

      log.info("[public-repositories] Added public repository", {
        organizationId,
        fullName: repoData.full_name,
      });

      return Result.ok(repo);
    } catch (error: unknown) {
      if (getPrismaErrorCode(error) === "P2002") {
        await refreshExistingPublicRepositoryAuthority(
          organizationId,
          String(repoData.id),
          defaultAuthority
        );
        return Result.err(Status.Conflict);
      }
      throw error;
    }
  },

  async removePublicRepository(
    organizationId: string,
    id: string,
    recordWrite?: RecordWriteInTransaction<OrganizationWriteOutcome>
  ): Promise<void> {
    await writeRecorded(
      recordWrite,
      () =>
        withDb((db) =>
          db.publicRepository.deleteMany({ where: { id, organizationId } })
        ),
      ({ count }) => ({ changed: count > 0 })
    );

    log.info("[public-repositories] Removed public repository", {
      organizationId,
      id,
    });
  },

  getPublicRepositories(organizationId: string): Promise<PublicRepository[]> {
    return withDb((db) =>
      db.publicRepository.findMany({
        where: { organizationId },
        orderBy: { createdAt: "desc" },
      })
    );
  },

  async getBranches(
    repositoryId: string,
    organizationId: string,
    limit = 20
  ): Promise<GetBranchesResponse> {
    const repository = await withDb((db) =>
      db.publicRepository.findFirst({
        where: {
          id: repositoryId,
          organizationId,
        },
        select: { owner: true, name: true, fullName: true },
      })
    );

    if (!repository) {
      throw new Error("Repository not found");
    }

    try {
      return await getPublicRepositoryBranches(
        repository.owner,
        repository.name,
        limit
      );
    } catch (error) {
      log.error("[public-repositories] Failed to fetch public repo branches", {
        repositoryId,
        organizationId,
        fullName: repository.fullName,
        error: error instanceof Error ? error.message : "Unknown error",
      });
      throw new Error("Failed to fetch branches from GitHub");
    }
  },
};

const PublicRepoLookupStatus = {
  Found: "found",
  NotFound: "not_found",
  NotPublic: "not_public",
  Error: "error",
} as const;
type PublicRepoLookupStatus =
  (typeof PublicRepoLookupStatus)[keyof typeof PublicRepoLookupStatus];

type PublicRepoLookup =
  | {
      status: typeof PublicRepoLookupStatus.Found;
      repo: GitHubRepoApiResponse;
      credentialType: GitHubFetchCredentialType;
      credentialOwnerId?: string;
    }
  | {
      status: Exclude<
        PublicRepoLookupStatus,
        typeof PublicRepoLookupStatus.Found
      >;
    };

async function lookupGitHubRepository(
  organizationId: string,
  userId: string,
  owner: string,
  name: string
): Promise<PublicRepoLookup> {
  const resolved = await getGitHubClient({
    organizationId,
    userId,
    target: { owner, repo: name },
    intent: GitHubAccessIntent.ReadAsUser,
  });
  if (!resolved.ok) {
    log.info("[public-repositories] Resolver denied; reading unauthenticated", {
      owner,
      name,
      reason: resolved.error.reason,
    });
    return await lookupGitHubRepositoryUnauthenticated(owner, name);
  }
  try {
    const { data } = await resolved.value.octokit.rest.repos.get({
      owner,
      repo: name,
      headers: { "X-GitHub-Api-Version": GITHUB_REST_API_VERSION },
    });
    if (data.private) {
      return { status: PublicRepoLookupStatus.NotPublic };
    }
    return {
      status: PublicRepoLookupStatus.Found,
      credentialType:
        resolved.value.kind === GitHubCredentialKind.OauthUser
          ? GitHubFetchCredentialType.UserOAuth
          : GitHubFetchCredentialType.GitHubApp,
      ...(resolved.value.kind === GitHubCredentialKind.OauthUser
        ? { credentialOwnerId: userId }
        : {}),
      repo: {
        id: data.id,
        full_name: data.full_name,
        name: data.name,
        owner: { login: data.owner.login },
        html_url: data.html_url,
        private: data.private,
        default_branch: data.default_branch,
      },
    };
  } catch (error) {
    if (extractGitHubHttpStatus(error) === 404) {
      return { status: PublicRepoLookupStatus.NotFound };
    }
    log.error("[public-repositories] Authenticated repo lookup failed", {
      owner,
      name,
      status: extractGitHubHttpStatus(error),
    });
    return { status: PublicRepoLookupStatus.Error };
  }
}

async function lookupGitHubRepositoryUnauthenticated(
  owner: string,
  name: string
): Promise<PublicRepoLookup> {
  let repo: GitHubRepoApiResponse;
  try {
    const response = await boundedFetch(
      `https://api.github.com/repos/${owner}/${name}`,
      {
        headers: GITHUB_API_HEADERS,
      }
    );
    if (!response.ok) {
      if (response.status === 404) {
        return { status: PublicRepoLookupStatus.NotFound };
      }
      log.error("[public-repositories] GitHub API error", {
        owner,
        name,
        status: response.status,
      });
      return { status: PublicRepoLookupStatus.Error };
    }
    repo = (await response.json()) as GitHubRepoApiResponse;
  } catch (error) {
    log.error("[public-repositories] Unauthenticated repo lookup failed", {
      owner,
      name,
      error: error instanceof Error ? error.message : "Unknown error",
    });
    return { status: PublicRepoLookupStatus.Error };
  }
  if (repo.private) {
    return { status: PublicRepoLookupStatus.NotPublic };
  }
  return {
    status: PublicRepoLookupStatus.Found,
    repo,
    credentialType: GitHubFetchCredentialType.Unauthenticated,
  };
}

export const AddPublicRepositoryErrorCode = {
  RepositoryNotPublic: "repository_not_public",
} as const;
export type AddPublicRepositoryErrorCode =
  (typeof AddPublicRepositoryErrorCode)[keyof typeof AddPublicRepositoryErrorCode];
