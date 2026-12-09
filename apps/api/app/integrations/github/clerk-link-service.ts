import type {
  GitHubClerkLinkClientFailureStage,
  GitHubClerkLinkSyncResponse,
} from "@repo/api/src/types/github";
import { GitHubAccessDenialReason } from "@repo/api/src/types/github";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { resolveGitHubUserIdentity } from "@/lib/github/github-user-credential";
import { FixedWindowEmissionThrottle } from "@/lib/observability/fixed-window-emission-throttle";
import type { OrganizationWriteOutcome } from "@/lib/organization-write-receipt";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";

export async function syncClerkLinkedIdentity(input: {
  organizationId: string;
  userId: string;
  relinkAttempted?: boolean;
  now?: Date;
  recordRegistryWrite?: RecordWriteInTransaction<OrganizationWriteOutcome>;
}): Promise<GitHubClerkLinkSyncResponse> {
  const now = input.now ?? new Date();
  const result = await resolveGitHubUserIdentity({
    organizationId: input.organizationId,
    userId: input.userId,
    now,
    ...(input.recordRegistryWrite
      ? { recordRegistryWrite: input.recordRegistryWrite }
      : {}),
  }).catch((error: unknown) => {
    logLinkFailure(input, now, { error });
    throw error;
  });
  if (result.ok) {
    return { linked: true };
  }
  logLinkFailure(input, now, { reason: result.denial });
  return { linked: false, reason: result.denial };
}

function logLinkFailure(
  scope: {
    organizationId: string;
    userId: string;
    relinkAttempted?: boolean;
  },
  now: Date,
  outcome: { reason: GitHubAccessDenialReason } | { error: unknown }
): void {
  if (isPreConsentScopeWidening(scope, outcome)) {
    return;
  }
  const decision = githubClerkLinkFailureThrottle.record(
    `${scope.organizationId}|${"reason" in outcome ? outcome.reason : THREW_KEY}`,
    undefined,
    now.getTime()
  );
  if (!decision.emit) {
    return;
  }
  const common = {
    event: GITHUB_CLERK_LINK_FAILED_EVENT,
    organizationId: scope.organizationId,
    userId: scope.userId,
    suppressedSincePreviousEmission: decision.flushedSuppressedCount,
  };
  if ("reason" in outcome) {
    log.warn(GITHUB_CLERK_LINK_FAILED_EVENT, {
      ...common,
      reason: outcome.reason,
    });
    return;
  }
  log.error(GITHUB_CLERK_LINK_FAILED_EVENT, {
    ...common,
    error: parseError(outcome.error),
  });
}

export const GITHUB_CLERK_LINK_FAILED_EVENT = "github_clerk_link_failed";

const THREW_KEY = "threw";

export const githubClerkLinkFailureThrottle =
  new FixedWindowEmissionThrottle<undefined>();

function isPreConsentScopeWidening(
  scope: { relinkAttempted?: boolean },
  outcome: { reason: GitHubAccessDenialReason } | { error: unknown }
): boolean {
  return (
    "reason" in outcome &&
    outcome.reason === GitHubAccessDenialReason.InsufficientScope &&
    scope.relinkAttempted !== true
  );
}

export function recordClerkLinkClientFailure(input: {
  organizationId: string;
  userId: string;
  stage: GitHubClerkLinkClientFailureStage;
  clerkErrorCode?: string;
  apiErrorCode?: string;
  apiErrorStatus?: number;
  now?: Date;
}): void {
  const now = input.now ?? new Date();
  const decision = githubClerkLinkFailureThrottle.record(
    `${input.organizationId}|${CLIENT_SOURCE}`,
    undefined,
    now.getTime()
  );
  if (!decision.emit) {
    return;
  }
  log.warn(GITHUB_CLERK_LINK_FAILED_EVENT, {
    event: GITHUB_CLERK_LINK_FAILED_EVENT,
    organizationId: input.organizationId,
    userId: input.userId,
    source: CLIENT_SOURCE,
    stage: input.stage,
    ...(input.clerkErrorCode
      ? { clerkErrorCode: normalizeClerkErrorCode(input.clerkErrorCode) }
      : {}),
    ...(input.apiErrorCode
      ? { apiErrorCode: normalizeClerkErrorCode(input.apiErrorCode) }
      : {}),
    ...(input.apiErrorStatus === undefined
      ? {}
      : { apiErrorStatus: input.apiErrorStatus }),
    suppressedSincePreviousEmission: decision.flushedSuppressedCount,
  });
}

function normalizeClerkErrorCode(code: string): string {
  return CLERK_ERROR_CODE_SHAPE.test(code)
    ? code
    : UNRECOGNIZED_CLERK_ERROR_CODE;
}

const CLERK_ERROR_CODE_SHAPE = /^[a-z][a-z0-9_]{0,63}$/;

const UNRECOGNIZED_CLERK_ERROR_CODE = "unrecognized";

const CLIENT_SOURCE = "client";
