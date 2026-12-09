import {
  encodeBranchId,
  normalizeRepoFullName,
} from "@repo/api/src/types/branch";
import type {
  AgentSessionSyncSource,
  SessionBranchLinkKey,
} from "../agent-sync/agent-session-sync-source.js";
import {
  filterEligibleBranchRows,
  resolveBranchProductEligibilitySnapshot,
} from "../branch/shared-branches-default-eligibility.js";

type SessionBranchLinkKeySource = Pick<
  AgentSessionSyncSource,
  "loadSessionBranchLinkKeys"
>;

export async function resolveSessionBranchRouteId(input: {
  source: SessionBranchLinkKeySource;
  sessionId: string;
  branch: string | null | undefined;
  displayedRepositoryFullName: string | null | undefined;
}): Promise<string | undefined> {
  const { source, sessionId, branch, displayedRepositoryFullName } = input;
  if (!(branch && source.loadSessionBranchLinkKeys)) {
    return undefined;
  }
  const keys = await loadKeys(source, sessionId);
  const key = pickDisplayedBranchKey(
    keys.filter((candidate) => candidate.branchName === branch),
    displayedRepositoryFullName
  );
  if (
    !key ||
    contradictsDisplayedRepository(key, displayedRepositoryFullName)
  ) {
    return undefined;
  }
  const snapshot = resolveBranchProductEligibilitySnapshot([key]);
  if (filterEligibleBranchRows([key], snapshot).length === 0) {
    return undefined;
  }
  return encodeBranchId({
    repoFullName: key.repoFullName,
    branchName: key.branchName,
  });
}

function pickDisplayedBranchKey(
  candidates: SessionBranchLinkKey[],
  displayedRepositoryFullName: string | null | undefined
): SessionBranchLinkKey | null {
  if (candidates.length <= 1) {
    return candidates[0] ?? null;
  }
  if (!displayedRepositoryFullName) {
    return null;
  }
  const displayed = normalizeRepoFullName(displayedRepositoryFullName);
  const matches = candidates.filter(
    (candidate) =>
      candidate.repoFullName !== null &&
      normalizeRepoFullName(candidate.repoFullName) === displayed
  );
  return matches.length === 1 ? matches[0] : null;
}

function contradictsDisplayedRepository(
  key: SessionBranchLinkKey,
  displayedRepositoryFullName: string | null | undefined
): boolean {
  if (!(key.repoFullName && displayedRepositoryFullName)) {
    return false;
  }
  return (
    normalizeRepoFullName(key.repoFullName) !==
    normalizeRepoFullName(displayedRepositoryFullName)
  );
}

async function loadKeys(
  source: SessionBranchLinkKeySource,
  sessionId: string
): Promise<SessionBranchLinkKey[]> {
  try {
    return (await source.loadSessionBranchLinkKeys?.(sessionId)) ?? [];
  } catch {
    return [];
  }
}
