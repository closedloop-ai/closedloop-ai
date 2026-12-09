import { GitHubConnectErrorCode } from "@repo/api/src/types/github-clerk-link";
import type { GitHubInstallation, Prisma } from "@repo/database";
import { GitHubInstallationStatus, withDb } from "@repo/database";
import {
  type GitHubAppInstallation,
  GitHubAppInstallationLookupStatus,
  getAppInstallation,
} from "@repo/github/app-installation";
import { extractGitHubErrorStatus } from "@repo/github/error-status";
import { getUserTokenOctokit } from "@repo/github/user-token-auth";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { waitUntil } from "@vercel/functions";
import { getPrismaErrorCode } from "@/lib/db-utils";
import { resolveClerkGitHubCredential } from "@/lib/github/clerk-github-credential";
import { reconcileOrgRepoSyncStatesBestEffort } from "@/lib/github/github-repo-sync-state";
import { persistIncompleteInstallationRepositoryObservation } from "./incomplete-repository-observation";
import { fetchInstallationRepositories } from "./installation-repositories-fetch";
import {
  emitRepositoryArtifactRelinkFailedMetric,
  RepositoryArtifactRelinkFailureReason,
  RepositoryArtifactRelinkFailureStage,
} from "./repository-relink-telemetry";
import {
  bulkUpsertInstallationRepositories,
  type RepositoryInput,
  tombstoneRepositoriesAbsentFrom,
} from "./repository-sync";

export type InstallationClaimResult =
  | { status: "connected" }
  | { status: "error"; error: string; code?: GitHubConnectErrorCode }
  | {
      status: "requires_confirmation";
      priorAccount: { accountId: string; accountLogin: string };
      newAccount: { accountId: string; accountLogin: string };
      newInstallationId: string;
    };

const CLAIM_LOG_PREFIX = "[github/claim]";

const OrgMembershipReadStatus = {
  Confirmed: "confirmed",
  Refused: "refused",
  Unavailable: "unavailable",
} as const;
type OrgMembershipReadStatus =
  (typeof OrgMembershipReadStatus)[keyof typeof OrgMembershipReadStatus];

export type OrgMembershipRead =
  | {
      status: typeof OrgMembershipReadStatus.Confirmed;
      state: string;
      role: string;
    }
  | {
      status: Exclude<
        OrgMembershipReadStatus,
        typeof OrgMembershipReadStatus.Confirmed
      >;
    };

type ClaimAccessRefusal = { error: string; code?: GitHubConnectErrorCode };

const LOOKUP_FAILURE_ERRORS = {
  [GitHubAppInstallationLookupStatus.NotFound]:
    "GitHub installation not found. Please install the GitHub App first.",
  [GitHubAppInstallationLookupStatus.Unsupported]:
    "This GitHub installation has no user or organization account to connect.",
  [GitHubAppInstallationLookupStatus.Error]:
    "Failed to verify the GitHub installation",
} as const;

export type ClaimGitHubInstallationDeps = {
  findInstallationByInstallationId: (
    installationId: string
  ) => Promise<GitHubInstallation | null>;
  syncRepositories: (
    installationRecordId: string,
    repositories: RepositoryInput[]
  ) => Promise<unknown>;
  getInstallation?: typeof getAppInstallation;
  resolveClerkCredential?: typeof resolveClerkGitHubCredential;
  fetchAuthenticatedGitHubUser?: (
    token: string
  ) => Promise<{ id: number } | null>;
  fetchOrgMembershipState?: (
    token: string,
    org: string
  ) => Promise<OrgMembershipRead>;
};

export async function claimGitHubInstallation(
  input: {
    installationId: string;
    organizationId: string;
    userId: string;
  },
  deps: ClaimGitHubInstallationDeps
): Promise<InstallationClaimResult> {
  const getInstallation = deps.getInstallation ?? getAppInstallation;
  try {
    const lookup = await getInstallation(input.installationId);
    if (lookup.status !== GitHubAppInstallationLookupStatus.Found) {
      log.warn(`${CLAIM_LOG_PREFIX} Installation lookup failed`, {
        installationId: input.installationId,
        lookupStatus: lookup.status,
        organizationId: input.organizationId,
      });
      return { status: "error", error: LOOKUP_FAILURE_ERRORS[lookup.status] };
    }
    const resolved = lookup.installation;

    const accessError = await verifyClaimerInstallationAccess(
      input,
      resolved,
      deps
    );
    if (accessError) {
      log.warn(`${CLAIM_LOG_PREFIX} Caller failed installation access proof`, {
        installationId: input.installationId,
        organizationId: input.organizationId,
        userId: input.userId,
        accountLogin: resolved.account.login,
      });
      return {
        status: "error",
        error: accessError.error,
        ...(accessError.code ? { code: accessError.code } : {}),
      };
    }

    const reconnectResult = await tryReconnectExistingInstallation({
      organizationId: input.organizationId,
      userId: input.userId,
      resolved,
    });
    if (reconnectResult) {
      return reconnectResult;
    }

    let installation = await deps.findInstallationByInstallationId(
      String(resolved.id)
    );
    if (!installation) {
      installation = await createInstallationRecordFromLookup(resolved, deps);
    }

    const claimError = validateInstallationClaim(
      installation,
      input.organizationId
    );
    if (claimError) {
      log.warn(
        `${CLAIM_LOG_PREFIX} Attempted to claim installation already owned by another org`,
        {
          installationId: input.installationId,
          existingOrgId: installation.organizationId,
          attemptedOrgId: input.organizationId,
          userId: input.userId,
        }
      );
      return { status: "error", error: claimError };
    }

    const claimed = await withDb((db) =>
      db.gitHubInstallation.updateMany({
        where: {
          id: installation.id,
          OR: [
            { organizationId: null },
            { organizationId: input.organizationId },
          ],
        },
        data: {
          status: GitHubInstallationStatus.ACTIVE,
          organizationId: input.organizationId,
          claimedAt: new Date(),
          claimedByUserId: input.userId,
        },
      })
    );
    if (claimed.count !== 1) {
      log.warn(
        `${CLAIM_LOG_PREFIX} Installation ownership changed before claim completed`,
        {
          installationId: input.installationId,
          attemptedOrgId: input.organizationId,
          userId: input.userId,
        }
      );
      return {
        status: "error",
        error:
          "This GitHub installation is already connected to another organization",
      };
    }

    const repositoriesResult = await fetchInstallationRepositories(resolved.id);
    if (repositoriesResult.ok) {
      if (repositoriesResult.repositories.length > 0) {
        await deps.syncRepositories(
          installation.id,
          repositoriesResult.repositories
        );
      }
      waitUntil(reconcileOrgRepoSyncStatesBestEffort(input.organizationId));
    } else {
      await persistIncompleteInstallationRepositoryObservation(
        installation.id,
        repositoriesResult.repositories,
        repositoriesResult.unavailable
      );
      emitRepositoryArtifactRelinkFailedMetric(
        RepositoryArtifactRelinkFailureStage.OAuthClaim,
        repositoriesResult.error
      );
    }

    log.info(`${CLAIM_LOG_PREFIX} Successfully connected GitHub installation`, {
      installationId: resolved.id,
      organizationId: input.organizationId,
      userId: input.userId,
    });
    return { status: "connected" };
  } catch (error) {
    log.error(`${CLAIM_LOG_PREFIX} Failed to claim GitHub installation`, {
      installationId: input.installationId,
      organizationId: input.organizationId,
      userId: input.userId,
      error: parseError(error),
    });
    return { status: "error", error: "Failed to complete GitHub connection" };
  }
}

export function validateInstallationClaim(
  installation: { organizationId: string | null; status: string },
  targetOrgId: string
): string | null {
  if (
    installation.organizationId &&
    installation.organizationId !== targetOrgId
  ) {
    return "This GitHub installation is already connected to another organization";
  }
  return null;
}

async function tryReconnectExistingInstallation(input: {
  organizationId: string;
  userId: string;
  resolved: GitHubAppInstallation;
}): Promise<InstallationClaimResult | null> {
  const priorUninstalled = await withDb((db) =>
    db.gitHubInstallation.findFirst({
      where: {
        organizationId: input.organizationId,
        status: GitHubInstallationStatus.UNINSTALLED,
      },
      select: { id: true, accountId: true, accountLogin: true },
    })
  );
  if (!priorUninstalled) {
    return null;
  }

  const newAccountId = String(input.resolved.account.id);
  const newInstallationId = String(input.resolved.id);
  const sameAccount = priorUninstalled.accountId === newAccountId;
  if (!sameAccount) {
    await withDb((db) =>
      db.gitHubInstallation.update({
        where: { id: priorUninstalled.id },
        data: { pendingNewInstallationId: newInstallationId },
        select: { id: true },
      })
    );
    log.info(`${CLAIM_LOG_PREFIX} Detected different-account reconnect`, {
      organizationId: input.organizationId,
      priorAccountId: priorUninstalled.accountId,
      newAccountId,
    });
    return {
      status: "requires_confirmation",
      priorAccount: {
        accountId: priorUninstalled.accountId,
        accountLogin: priorUninstalled.accountLogin,
      },
      newAccount: {
        accountId: newAccountId,
        accountLogin: input.resolved.account.login,
      },
      newInstallationId,
    };
  }

  const repositoriesResult = await fetchInstallationRepositories(
    input.resolved.id
  );
  if (!repositoriesResult.ok) {
    await persistIncompleteInstallationRepositoryObservation(
      priorUninstalled.id,
      repositoriesResult.repositories,
      repositoriesResult.unavailable
    );
    emitRepositoryArtifactRelinkFailedMetric(
      RepositoryArtifactRelinkFailureStage.OAuthReconnect,
      repositoriesResult.error
    );
    return {
      status: "error",
      error:
        repositoriesResult.error ===
        RepositoryArtifactRelinkFailureReason.RepositoryFetchPartial
          ? "GitHub returned an incomplete repository list. Please try reconnecting."
          : "Failed to fetch repositories from GitHub",
    };
  }
  await reconnectByAccount({
    priorInstallationId: priorUninstalled.id,
    resolved: input.resolved,
    organizationId: input.organizationId,
    userId: input.userId,
    repositories: repositoriesResult.repositories,
  });
  return { status: "connected" };
}

async function reconnectByAccount(input: {
  priorInstallationId: string;
  resolved: GitHubAppInstallation;
  organizationId: string;
  userId: string;
  repositories: RepositoryInput[];
}): Promise<void> {
  const newGithubInstallationId = String(input.resolved.id);
  await withDb.tx(async (tx) => {
    await tx.gitHubInstallation.deleteMany({
      where: {
        installationId: newGithubInstallationId,
        id: { not: input.priorInstallationId },
        organizationId: null,
        status: GitHubInstallationStatus.PENDING_CLAIM,
      },
    });

    await tx.gitHubInstallation.update({
      where: { id: input.priorInstallationId },
      data: {
        installationId: newGithubInstallationId,
        status: GitHubInstallationStatus.ACTIVE,
        claimedAt: new Date(),
        claimedByUserId: input.userId,
        accountLogin: input.resolved.account.login,
        accountType: input.resolved.account.type,
        ...installerSenderFields(input.resolved),
        permissions: input.resolved.permissions as Prisma.InputJsonValue,
        events: input.resolved.events,
        repositorySelection: input.resolved.repositorySelection,
        pendingNewInstallationId: null,
      },
      select: { id: true },
    });

    const incomingByRepoId = new Set(
      input.repositories.map((repo) => repo.githubRepoId)
    );

    await bulkUpsertInstallationRepositories(
      tx,
      input.priorInstallationId,
      input.repositories
    );

    await tombstoneRepositoriesAbsentFrom(
      tx,
      input.priorInstallationId,
      incomingByRepoId
    );
  });

  log.info(`${CLAIM_LOG_PREFIX} Reused prior installation in-place`, {
    priorInstallationId: input.priorInstallationId,
    newGithubInstallationId,
    organizationId: input.organizationId,
    repositoryCount: input.repositories.length,
  });
}

async function createInstallationRecordFromLookup(
  resolved: GitHubAppInstallation,
  deps: ClaimGitHubInstallationDeps
) {
  log.info(
    `${CLAIM_LOG_PREFIX} Installation record not found, creating from GitHub API data`,
    { installationId: resolved.id }
  );
  try {
    return await withDb((db) =>
      db.gitHubInstallation.create({
        data: {
          installationId: String(resolved.id),
          accountId: String(resolved.account.id),
          accountLogin: resolved.account.login,
          accountType: resolved.account.type,
          ...installerSenderFields(resolved),
          status: GitHubInstallationStatus.PENDING_CLAIM,
          permissions: resolved.permissions as Prisma.InputJsonValue,
          events: resolved.events,
          repositorySelection: resolved.repositorySelection,
        },
      })
    );
  } catch (error) {
    if (getPrismaErrorCode(error) !== "P2002") {
      throw error;
    }
    const racedInstallation = await deps.findInstallationByInstallationId(
      String(resolved.id)
    );
    if (!racedInstallation) {
      throw error;
    }
    return racedInstallation;
  }
}

async function verifyClaimerInstallationAccess(
  input: { organizationId: string; userId: string },
  resolved: GitHubAppInstallation,
  deps: ClaimGitHubInstallationDeps
): Promise<ClaimAccessRefusal | null> {
  const resolveCredential =
    deps.resolveClerkCredential ?? resolveClerkGitHubCredential;
  const clerk = await resolveCredential({
    organizationId: input.organizationId,
    userId: input.userId,
  });
  if (!clerk.ok) {
    return {
      error: "Connect your GitHub account before claiming this installation.",
      code: GitHubConnectErrorCode.LinkRequired,
    };
  }
  const fetchUser =
    deps.fetchAuthenticatedGitHubUser ?? fetchAuthenticatedGitHubUser;
  const githubUser = await fetchUser(clerk.credential.token);
  if (!githubUser) {
    return { error: "Failed to verify your GitHub identity. Try again." };
  }
  if (resolved.account.type === "User") {
    if (String(resolved.account.id) === String(githubUser.id)) {
      return null;
    }
    return {
      error:
        "This GitHub App installation belongs to a different GitHub account.",
    };
  }
  const fetchMembership =
    deps.fetchOrgMembershipState ?? fetchOrgMembershipState;
  const membership = await fetchMembership(
    clerk.credential.token,
    resolved.account.login
  );
  if (membership.status === OrgMembershipReadStatus.Unavailable) {
    return {
      error: `Couldn't check your membership of the ${resolved.account.login} GitHub organization right now. Try again in a moment.`,
    };
  }
  if (
    membership.status === OrgMembershipReadStatus.Confirmed &&
    membership.state === "active" &&
    membership.role === "admin"
  ) {
    return null;
  }
  return {
    error: `You must be an owner of the ${resolved.account.login} GitHub organization to claim this installation.`,
  };
}

async function fetchAuthenticatedGitHubUser(
  token: string
): Promise<{ id: number } | null> {
  try {
    const { data } =
      await getUserTokenOctokit(token).rest.users.getAuthenticated();
    return { id: data.id };
  } catch (error) {
    log.warn(`${CLAIM_LOG_PREFIX} Failed to read claimer's GitHub identity`, {
      error: parseError(error),
    });
    return null;
  }
}

async function fetchOrgMembershipState(
  token: string,
  org: string
): Promise<OrgMembershipRead> {
  try {
    const { data } = await getUserTokenOctokit(
      token
    ).rest.orgs.getMembershipForAuthenticatedUser({ org });
    return {
      status: OrgMembershipReadStatus.Confirmed,
      state: data.state,
      role: data.role,
    };
  } catch (error) {
    const status = extractGitHubErrorStatus(error);
    if (status === 403 || status === 404) {
      log.info(`${CLAIM_LOG_PREFIX} Org membership read refused the caller`, {
        org,
        status,
      });
      return { status: OrgMembershipReadStatus.Refused };
    }
    log.warn(`${CLAIM_LOG_PREFIX} Org membership read unavailable`, {
      org,
      status,
      error: parseError(error),
    });
    return { status: OrgMembershipReadStatus.Unavailable };
  }
}

function installerSenderFields(resolved: GitHubAppInstallation): {
  senderLogin: string;
  senderId: string;
} {
  return {
    senderLogin: resolved.account.login,
    senderId: String(resolved.account.id),
  };
}
