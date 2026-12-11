import {
  GitHubAccessDenialReason,
  type GitHubCredentialKind,
} from "@repo/api/src/types/github";
import {
  type Result as DomainResult,
  Result,
} from "@repo/api/src/types/result";
import type { Octokit } from "@repo/github/user-token-auth";
import {
  type GitHubAccessError,
  GitHubAccessIntent,
  mapGitHubReadFailureToDenial,
} from "@/lib/github/github-access";
import { getGitHubClient } from "@/lib/github/github-client-resolver";

export type BranchViewReadClient = {
  octokit: Octokit;
  kind: GitHubCredentialKind;
};

export type ResolveBranchViewReadClientInput = {
  organizationId: string;
  userId: string;
  target: { owner: string; repo: string };
};

export async function resolveBranchViewReadClient(
  input: ResolveBranchViewReadClientInput
): Promise<DomainResult<BranchViewReadClient, GitHubAccessError>> {
  const resolved = await getGitHubClient({
    organizationId: input.organizationId,
    userId: input.userId,
    target: input.target,
    intent: GitHubAccessIntent.ReadAsUser,
  });
  if (!resolved.ok) {
    return Result.err(resolved.error);
  }
  return Result.ok({
    octokit: resolved.value.octokit,
    kind: resolved.value.kind,
  });
}

export async function runBranchViewRead<T>(
  input: ResolveBranchViewReadClientInput,
  read: (octokit: Octokit) => Promise<T>,
  looksCloaked?: (result: T) => boolean
): Promise<DomainResult<T, GitHubAccessError>> {
  const client = await resolveBranchViewReadClient(input);
  if (!client.ok) {
    return client;
  }
  let result: T;
  try {
    result = await read(client.value.octokit);
  } catch (error) {
    return Result.err(mapGitHubReadFailureToDenial(error, Date.now()));
  }
  if (looksCloaked?.(result)) {
    return Result.err({
      reason: GitHubAccessDenialReason.NoInstallation,
    });
  }
  return Result.ok(result);
}
