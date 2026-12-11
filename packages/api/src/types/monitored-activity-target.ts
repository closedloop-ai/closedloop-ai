import { ArtifactRefTargetKind } from "./session-artifact-link.ts";

export type MonitoredActivityTarget =
  | {
      kind: typeof ArtifactRefTargetKind.Branch;
      repositoryFullName: string;
      branchName: string;
    }
  | {
      kind: typeof ArtifactRefTargetKind.PullRequest;
      repositoryFullName: string;
      prNumber: number;
    };

export function monitoredActivityTargetKey(
  target: MonitoredActivityTarget
): string {
  return target.kind === ArtifactRefTargetKind.Branch
    ? `branch:${target.repositoryFullName}:${target.branchName}`
    : `pull_request:${target.repositoryFullName}#${target.prNumber}`;
}

export function monitoredActivityTargetUrl(
  target: MonitoredActivityTarget
): string | undefined {
  const repositoryPath = repositoryUrlPath(target.repositoryFullName);
  if (repositoryPath === undefined) {
    return undefined;
  }
  if (target.kind === ArtifactRefTargetKind.PullRequest) {
    return `https://github.com/${repositoryPath}/pull/${target.prNumber}`;
  }
  const branchSegment = encodedPathSegment(target.branchName);
  if (branchSegment === undefined) {
    return undefined;
  }
  return `https://github.com/${repositoryPath}/tree/${branchSegment}`;
}

function repositoryUrlPath(repositoryFullName: string): string | undefined {
  const segments = repositoryFullName.split("/");
  const namesOneRepository =
    segments.length === 2 &&
    segments.every(
      (segment) => segment.length > 0 && !DOT_ONLY_SEGMENT_RE.test(segment)
    );
  const parts = namesOneRepository ? segments : [repositoryFullName];
  const encoded: string[] = [];
  for (const part of parts) {
    const segment = encodedPathSegment(part);
    if (
      segment === undefined ||
      segment.length === 0 ||
      ERASED_PATH_SEGMENT_RE.test(segment)
    ) {
      return undefined;
    }
    encoded.push(segment);
  }
  return encoded.join("/");
}

function encodedPathSegment(value: string): string | undefined {
  try {
    return encodeURIComponent(value);
  } catch {
    return undefined;
  }
}

const DOT_ONLY_SEGMENT_RE = /^\.+$/;

const ERASED_PATH_SEGMENT_RE = /^\.{1,2}$/;

export const MonitoredTargetDisposition = {
  IntentionallyAbsent: "intentionally_absent",
  RepositoryUnfetchable: "repository_unfetchable",
  RepositoryOutOfScope: "repository_out_of_scope",
  RepositoryIdentityUnknown: "repository_identity_unknown",
  AuthorityConflict: "authority_conflict",
  ProviderIdentityAmbiguous: "provider_identity_ambiguous",
  TargetNotMaterialized: "target_not_materialized",
  HoldExpired: "hold_expired",
} as const;
export type MonitoredTargetDisposition =
  (typeof MonitoredTargetDisposition)[keyof typeof MonitoredTargetDisposition];

export const MonitoredHoldExpiryCause = {
  OwnAge: "own_age",
  Escalation: "escalation",
} as const;
export type MonitoredHoldExpiryCause =
  (typeof MonitoredHoldExpiryCause)[keyof typeof MonitoredHoldExpiryCause];
