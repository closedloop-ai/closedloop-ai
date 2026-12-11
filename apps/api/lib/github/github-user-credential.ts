import { GitHubAccessDenialReason } from "@repo/api/src/types/github";
import { getUserTokenOctokit } from "@repo/github/user-token-auth";
import { resolveClerkGitHubCredential } from "@/lib/github/clerk-github-credential";
import {
  markClerkRegistryUnlinked,
  syncClerkRegistryConnection,
} from "@/lib/github/github-clerk-registry";
import type { GitHubCapabilityRecord } from "@/lib/github/github-connection-credential";
import type { OrganizationWriteOutcome } from "@/lib/organization-write-receipt";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";

export type GitHubUserCredential = {
  connectionId: string | null;
  organizationId: string;
  userId: string;
  githubUserId: string;
  login: string;
  scopes: string[];
  rateLimitTier: number | null;
  token: string;
  capabilities: GitHubCapabilityRecord[];
};

export type GitHubUserCredentialResult =
  | { ok: true; credential: GitHubUserCredential }
  | { ok: false; denial: GitHubAccessDenialReason };

export type GitHubUserIdentityResult =
  | { ok: true; identity: { githubUserId: string; login: string } }
  | { ok: false; denial: GitHubAccessDenialReason };

export type GitHubUserTokenResult =
  | { ok: true; token: string }
  | { ok: false; denial: GitHubAccessDenialReason };

export type ResolveGitHubUserCredentialInput = {
  organizationId: string;
  userId: string;
  now: Date;
  capabilityScope?: {
    normalizedTargetOwner: string;
    normalizedTargetRepo: string | null;
  };
  fetch?: typeof fetch;
};

export async function resolveGitHubUserCredential(
  input: ResolveGitHubUserCredentialInput
): Promise<GitHubUserCredentialResult> {
  const clerk = await resolveClerkGitHubCredential({
    organizationId: input.organizationId,
    userId: input.userId,
  });
  if (!clerk.ok) {
    return { ok: false, denial: await recordClerkDenial(input, clerk.reason) };
  }
  const registry = await syncClerkRegistryConnection({
    organizationId: input.organizationId,
    userId: input.userId,
    scopes: clerk.credential.scopes,
    octokit: getUserTokenOctokit(clerk.credential.token, {
      fetch: input.fetch,
    }),
    now: input.now,
    ...(input.capabilityScope
      ? { capabilityScope: input.capabilityScope }
      : {}),
  });
  if (!registry) {
    return { ok: false, denial: GitHubAccessDenialReason.Unavailable };
  }
  return {
    ok: true,
    credential: {
      connectionId: registry.connection?.connectionId ?? null,
      organizationId: input.organizationId,
      userId: input.userId,
      githubUserId: registry.githubUserId,
      login: registry.login,
      scopes: clerk.credential.scopes,
      rateLimitTier: registry.connection?.rateLimitTier ?? null,
      token: clerk.credential.token,
      capabilities: registry.connection?.capabilities ?? [],
    },
  };
}

export async function acquireGitHubUserToken(input: {
  organizationId: string;
  userId: string;
  now: Date;
}): Promise<GitHubUserTokenResult> {
  const clerk = await resolveClerkGitHubCredential({
    organizationId: input.organizationId,
    userId: input.userId,
  });
  if (!clerk.ok) {
    return { ok: false, denial: await recordClerkDenial(input, clerk.reason) };
  }
  return { ok: true, token: clerk.credential.token };
}

export async function resolveGitHubUserIdentity(input: {
  organizationId: string;
  userId: string;
  now: Date;
  recordRegistryWrite?: RecordWriteInTransaction<OrganizationWriteOutcome>;
}): Promise<GitHubUserIdentityResult> {
  const clerk = await resolveClerkGitHubCredential({
    organizationId: input.organizationId,
    userId: input.userId,
  });
  if (!clerk.ok) {
    return { ok: false, denial: await recordClerkDenial(input, clerk.reason) };
  }
  const registry = await syncClerkRegistryConnection({
    organizationId: input.organizationId,
    userId: input.userId,
    scopes: clerk.credential.scopes,
    octokit: getUserTokenOctokit(clerk.credential.token),
    now: input.now,
    ...(input.recordRegistryWrite
      ? { recordWrite: input.recordRegistryWrite }
      : {}),
  });
  if (!registry) {
    return { ok: false, denial: GitHubAccessDenialReason.Unavailable };
  }
  return {
    ok: true,
    identity: { githubUserId: registry.githubUserId, login: registry.login },
  };
}

async function recordClerkDenial(
  input: {
    organizationId: string;
    userId: string;
    now: Date;
    recordRegistryWrite?: RecordWriteInTransaction<OrganizationWriteOutcome>;
  },
  denial: GitHubAccessDenialReason
): Promise<GitHubAccessDenialReason> {
  if (denial === GitHubAccessDenialReason.NotConnected) {
    await markClerkRegistryUnlinked({
      organizationId: input.organizationId,
      userId: input.userId,
      now: input.now,
      ...(input.recordRegistryWrite
        ? { recordWrite: input.recordRegistryWrite }
        : {}),
    });
  }
  return denial;
}
