import {
  type OperationClaim,
  OperationClaimSource,
  ToolResultState,
} from "@repo/api/src/types/operation-claims";
import {
  GitWriteAction,
  type RepositoryActivity,
  RepositoryActivityKind,
} from "./repository-write-claims";

type PendingWrite = { requestKey: string | undefined; paths: Set<string> };

export function implementationRequestsByBranch(
  claims: readonly RepositoryActivity[]
): Map<string, Set<string>> {
  const proven = new Map<string, Set<string>>();
  const pending: PendingWrite[] = [];
  for (const claim of inSessionOrder(claims)) {
    if (!isProvingResult(claim)) {
      continue;
    }
    if (claim.kind === RepositoryActivityKind.FileWrite && claim.paths) {
      pending.push({
        requestKey: claim.requestKey,
        paths: new Set(claim.paths),
      });
      continue;
    }
    if (
      claim.kind !== RepositoryActivityKind.GitWrite ||
      claim.gitAction !== GitWriteAction.Commit ||
      !claim.branch
    ) {
      continue;
    }
    const requests = proven.get(claim.branch) ?? new Set<string>();
    if (claim.requestKey) {
      requests.add(claim.requestKey);
    }
    for (const requestKey of capturedBy(claim, pending)) {
      requests.add(requestKey);
    }
    proven.set(claim.branch, requests);
  }
  return proven;
}

function capturedBy(
  commit: RepositoryActivity,
  pending: PendingWrite[]
): string[] {
  const listed = commit.changedPaths ?? [];
  const complete =
    commit.resultPersisted !== true &&
    listed.length > 0 &&
    (commit.filesChanged === undefined || listed.length >= commit.filesChanged);
  const captured: string[] = [];
  for (const write of pending) {
    const taken = complete
      ? [...write.paths].filter((path) =>
          listed.some((changed) => samePath(path, changed))
        )
      : [...write.paths];
    if (taken.length === 0) {
      continue;
    }
    for (const path of taken) {
      write.paths.delete(path);
    }
    if (write.requestKey) {
      captured.push(write.requestKey);
    }
  }
  for (let i = pending.length - 1; i >= 0; i -= 1) {
    if (pending[i]?.paths.size === 0) {
      pending.splice(i, 1);
    }
  }
  return captured;
}

function samePath(written: string, listed: string): boolean {
  return (
    written === listed ||
    written.endsWith(`/${listed}`) ||
    listed.endsWith(`/${written}`)
  );
}

function inSessionOrder(
  claims: readonly RepositoryActivity[]
): RepositoryActivity[] {
  return claims
    .map((claim, index) => ({ claim, index }))
    .sort(
      (left, right) =>
        (left.claim.invokedAt ?? "").localeCompare(
          right.claim.invokedAt ?? ""
        ) || left.index - right.index
    )
    .map(({ claim }) => claim);
}

export function implementationJoinClaims(
  harness: string,
  activity: readonly RepositoryActivity[]
): OperationClaim[] {
  return [...implementationRequestsByBranch(activity)]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([branch, requests]) => ({
      claimKey: `${harness}:implementation:${branch}`,
      source: OperationClaimSource.ImplementationJoin,
      branch,
      requestKeys: [...requests].sort(),
    }));
}

export function isImplementationJoinClaim(claim: OperationClaim): boolean {
  return claim.source === OperationClaimSource.ImplementationJoin;
}

function isProvingResult(claim: RepositoryActivity): boolean {
  if (claim.resultState === ToolResultState.Present) {
    return true;
  }
  return (
    claim.resultPersisted === true &&
    claim.kind === RepositoryActivityKind.GitWrite &&
    claim.gitAction === GitWriteAction.Commit
  );
}
