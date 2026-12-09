import type {
  GitHubAccessDenialReason,
  GitHubCredentialKind,
} from "@repo/api/src/types/github";
import type { TransactionClient } from "@repo/database";
import { getPrismaErrorCode } from "@/lib/db-utils";
import { GITHUB_SYNC_REPO_VERDICT_TTL_MS } from "@/lib/github/github-access";
import {
  normalizeGitHubName,
  storedGitHubCredentialKind,
} from "@/lib/github/github-connection-credential";

export type GitHubCapabilityClient = {
  gitHubAccessCapability: Pick<
    TransactionClient["gitHubAccessCapability"],
    "updateMany" | "create" | "deleteMany"
  >;
};

export type GitHubCapabilityVerdict = {
  organizationId: string;
  githubUserConnectionId: string;
  targetOwner: string;
  normalizedTargetOwner: string;
  targetRepo: string | null;
  credentialKind: GitHubCredentialKind;
  denialReason: GitHubAccessDenialReason | null;
  installationId: string | null;
  checkedAt: Date;
  expiresAt: Date;
};

export async function saveCapabilityVerdict(
  db: GitHubCapabilityClient,
  verdict: GitHubCapabilityVerdict
): Promise<void> {
  const identity = {
    organizationId: verdict.organizationId,
    githubUserConnectionId: verdict.githubUserConnectionId,
    normalizedTargetOwner: verdict.normalizedTargetOwner,
    targetRepo: verdict.targetRepo,
  };
  const freshness = { checkedAt: { lte: verdict.checkedAt } };
  const data = {
    targetOwner: verdict.targetOwner,
    credentialKind: verdict.credentialKind,
    denialReason: verdict.denialReason,
    installationId: verdict.installationId,
    checkedAt: verdict.checkedAt,
    expiresAt: verdict.expiresAt,
  };
  const updated = await db.gitHubAccessCapability.updateMany({
    where: { ...identity, ...freshness },
    data,
  });
  if (updated.count > 0) {
    return;
  }
  try {
    await db.gitHubAccessCapability.create({
      data: { ...identity, ...data },
      select: { id: true },
    });
  } catch (error) {
    if (getPrismaErrorCode(error) !== "P2002") {
      throw error;
    }
    await db.gitHubAccessCapability.updateMany({
      where: { ...identity, ...freshness },
      data,
    });
  }
}

export type GitHubRepoVerdictTarget = { owner: string; repo: string };

export type GitHubRepoVerdictRow = {
  credentialKind: string;
  denialReason: string | null;
  checkedAt: Date;
  expiresAt: Date;
};

export function activeRepoVerdictWhere(
  target: GitHubRepoVerdictTarget,
  now: Date
) {
  return activeRepoVerdictBatchWhere([target], now);
}

export function activeRepoVerdictBatchWhere(
  targets: readonly GitHubRepoVerdictTarget[],
  now: Date
) {
  const owners = new Set<string>();
  const repoNames = new Set<string>();
  for (const target of targets) {
    owners.add(normalizeGitHubName(target.owner));
    repoNames.add(normalizeGitHubName(target.repo));
  }
  return {
    normalizedTargetOwner: { in: [...owners] },
    targetRepo: { in: [...repoNames] },
    expiresAt: { gt: now },
  };
}

export function hasActiveNoAccessVerdict(
  rows: readonly GitHubRepoVerdictRow[],
  scopes: readonly string[]
): boolean {
  const kind = storedGitHubCredentialKind(scopes);
  return rows.some(
    (row) => row.credentialKind === kind && row.denialReason !== null
  );
}

export function hasDurableNoAccessVerdict(
  rows: readonly GitHubRepoVerdictRow[],
  scopes: readonly string[]
): boolean {
  const kind = storedGitHubCredentialKind(scopes);
  return rows.some(
    (row) =>
      row.credentialKind === kind &&
      row.denialReason !== null &&
      row.expiresAt.getTime() - row.checkedAt.getTime() >=
        GITHUB_SYNC_REPO_VERDICT_TTL_MS
  );
}
