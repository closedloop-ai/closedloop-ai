import { DocSyncRequestKind, withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import { InternalCallFailure } from "@repo/realtime-server/internal-call";
import {
  DocSyncDrainOutcome,
  reportDocSyncRequestFailed,
  settledAs,
} from "@/app/doc-sync/outbox/drain-outcome";
import {
  claimDueDocSyncRequests,
  rescheduleDocSyncRequest,
  settleDocSyncRequest,
} from "@/app/doc-sync/outbox/request-queue";
import { mapWithDbConcurrency } from "@/lib/db-fanout";
import {
  type DocSyncCallFailure,
  docSyncInternalClient,
} from "./internal-client";
import {
  parseStoredRevokeTarget,
  type RevokeClaim,
  type RevokeRequestTarget,
  revokeSubjectKey,
} from "./revoke-queue";

export async function drainRevokeRequests(
  targets: readonly RevokeRequestTarget[]
): Promise<void> {
  await mapWithDbConcurrency(targets, drainRevokeRequest);
}

async function drainRevokeRequest(target: RevokeRequestTarget): Promise<void> {
  try {
    const [claim] = await claimDueDocSyncRequests(1, {
      kinds: [DocSyncRequestKind.REVOKE],
      subjectKey: revokeSubjectKey(target),
    });
    if (claim) {
      await drainClaimedRevoke(claim);
    }
  } catch (error) {
    logRevokeFailed(target, { failure: DOC_SYNC_REVOKE_THREW, error });
  }
}

export async function drainClaimedRevoke(
  claim: RevokeClaim
): Promise<DocSyncDrainOutcome> {
  const target = parseStoredRevokeTarget(claim.revokeTarget);
  if (target === null) {
    reportFailed(claim, INVALID_REVOKE_TARGET_ERROR_CODE);
    return settle(claim);
  }
  let failure: DocSyncCallFailure | null;
  try {
    failure = await revokeClaimedTarget(target);
  } catch (error) {
    logRevokeFailed(target, { failure: DOC_SYNC_REVOKE_THREW, error });
    return await reschedule(claim, DOC_SYNC_REVOKE_THREW);
  }
  if (failure === null) {
    return await settle(claim);
  }
  logRevokeFailed(target, {
    failure: failure.failure,
    httpStatus: failure.status,
  });
  const errorCode = failure.code ?? failure.failure;
  if (isFinalRevokeFailure(failure)) {
    reportFailed(claim, errorCode);
    return await settle(claim);
  }
  return await reschedule(claim, errorCode);
}

async function revokeClaimedTarget(
  target: RevokeRequestTarget
): Promise<DocSyncCallFailure | null> {
  if (!(await isStillDeactivated(target))) {
    return null;
  }
  const result = await docSyncInternalClient().revoke(target);
  return result.ok || result.failure === InternalCallFailure.NotConfigured
    ? null
    : result;
}

async function isStillDeactivated(
  target: RevokeRequestTarget
): Promise<boolean> {
  const row = await withDb((db) =>
    "userId" in target
      ? db.user.findUnique({
          where: { id: target.userId },
          select: { active: true },
        })
      : db.organization.findUnique({
          where: { id: target.orgId },
          select: { active: true },
        })
  );
  return !row?.active;
}

function isFinalRevokeFailure(result: DocSyncCallFailure): boolean {
  return (
    result.failure === InternalCallFailure.Invalid ||
    (result.failure === InternalCallFailure.Rejected &&
      result.status === HTTP_BAD_REQUEST)
  );
}

async function settle(claim: RevokeClaim): Promise<DocSyncDrainOutcome> {
  return settledAs(
    await settleDocSyncRequest(claim),
    DocSyncDrainOutcome.Drained
  );
}

async function reschedule(
  claim: RevokeClaim,
  errorCode: string
): Promise<DocSyncDrainOutcome> {
  reportFailed(claim, errorCode);
  return settledAs(
    await rescheduleDocSyncRequest(claim, errorCode),
    DocSyncDrainOutcome.Rescheduled
  );
}

function reportFailed(claim: RevokeClaim, errorCode: string): void {
  reportDocSyncRequestFailed({
    kind: claim.kind,
    organizationId: claim.organizationId,
    attempts: claim.attempts,
    code: errorCode,
  });
}

function logRevokeFailed(
  target: RevokeRequestTarget,
  details: {
    failure: InternalCallFailure | typeof DOC_SYNC_REVOKE_THREW;
    httpStatus?: number;
    error?: unknown;
  }
): void {
  log.error("Doc sync revoke failed", {
    event: DOC_SYNC_REVOKE_FAILED_EVENT,
    target,
    ...details,
  });
}

const HTTP_BAD_REQUEST = 400;

export const DOC_SYNC_REVOKE_FAILED_EVENT = "doc_sync.revoke_failed";
export const DOC_SYNC_REVOKE_THREW = "threw";
export const INVALID_REVOKE_TARGET_ERROR_CODE = "invalid_target";
