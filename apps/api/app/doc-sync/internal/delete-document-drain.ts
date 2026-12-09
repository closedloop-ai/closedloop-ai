import { ArtifactType, DocSyncRequestKind, withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import { generateDocumentRoomId } from "@repo/realtime-contract/document-room";
import { InternalCallFailure } from "@repo/realtime-server/internal-call";
import {
  DocSyncDrainOutcome,
  reportDocSyncRequestFailed,
  settledAs,
} from "@/app/doc-sync/outbox/drain-outcome";
import {
  claimDueDocSyncRequests,
  type DocSyncRequestClaim,
  rescheduleDocSyncRequest,
  settleDocSyncRequest,
} from "@/app/doc-sync/outbox/request-queue";
import {
  type DocSyncCallFailure,
  docSyncInternalClient,
} from "./internal-client";

export type DeleteDocumentClaim = DocSyncRequestClaim<
  typeof DocSyncRequestKind.DELETE_DOCUMENT
>;

export function deleteDocumentSubjectKey(
  organizationId: string,
  slug: string
): string {
  return `${organizationId}:${slug}`;
}

export async function drainDeleteDocumentRequest(
  organizationId: string,
  slug: string
): Promise<DocSyncDrainOutcome | null> {
  try {
    const [claim] = await claimDueDocSyncRequests(1, {
      kinds: [DocSyncRequestKind.DELETE_DOCUMENT],
      subjectKey: deleteDocumentSubjectKey(organizationId, slug),
    });
    return claim ? await drainClaimedDeleteDocument(claim) : null;
  } catch (error) {
    reportDrainThrew({ organizationId, slug }, error);
    return null;
  }
}

export async function drainClaimedDeleteDocument(
  claim: DeleteDocumentClaim
): Promise<DocSyncDrainOutcome> {
  let failure: DocSyncCallFailure | null;
  try {
    failure = await deleteClaimedDocument(claim);
  } catch (error) {
    reportDrainThrew(claim, error);
    return await reschedule(claim, DELETE_DRAIN_THREW_ERROR_CODE);
  }
  if (failure === null) {
    return settledAs(
      await settleDocSyncRequest(claim),
      DocSyncDrainOutcome.Drained
    );
  }
  const roomId = generateDocumentRoomId(claim.organizationId, claim.slug);
  log.error("Doc-sync document delete failed", {
    event: DOC_SYNC_DELETE_FAILED_EVENT,
    roomId,
    failure: failure.failure,
    status: failure.status,
  });
  const errorCode = failure.code ?? failure.failure;
  if (failure.failure === InternalCallFailure.Invalid) {
    reportFailed(claim, errorCode);
    return settledAs(
      await settleDocSyncRequest(claim),
      DocSyncDrainOutcome.Drained
    );
  }
  return await reschedule(claim, errorCode);
}

async function deleteClaimedDocument(
  claim: DeleteDocumentClaim
): Promise<DocSyncCallFailure | null> {
  const existing = await withDb((db) =>
    db.artifact.findFirst({
      where: {
        organizationId: claim.organizationId,
        slug: claim.slug,
        type: ArtifactType.DOCUMENT,
      },
      select: { id: true },
    })
  );
  if (existing) {
    return null;
  }
  const result = await docSyncInternalClient().deleteDocument(
    generateDocumentRoomId(claim.organizationId, claim.slug)
  );
  return result.ok || isDoneDeleteFailure(result) ? null : result;
}

async function reschedule(
  claim: DeleteDocumentClaim,
  errorCode: string
): Promise<DocSyncDrainOutcome> {
  reportFailed(claim, errorCode);
  return settledAs(
    await rescheduleDocSyncRequest(claim, errorCode),
    DocSyncDrainOutcome.Rescheduled
  );
}

function reportFailed(claim: DeleteDocumentClaim, errorCode: string): void {
  reportDocSyncRequestFailed({
    kind: claim.kind,
    organizationId: claim.organizationId,
    slug: claim.slug,
    attempts: claim.attempts,
    code: errorCode,
  });
}

function isDoneDeleteFailure(result: DocSyncCallFailure): boolean {
  return (
    result.failure === InternalCallFailure.NotConfigured ||
    (result.failure === InternalCallFailure.Rejected &&
      result.status === HTTP_GONE)
  );
}

function reportDrainThrew(
  context: { organizationId: string; slug: string },
  error: unknown
): void {
  log.error("Doc-sync delete drain threw", {
    event: DELETE_DRAIN_FAILED_EVENT,
    organizationId: context.organizationId,
    slug: context.slug,
    error,
  });
}

const HTTP_GONE = 410;

export const DOC_SYNC_DELETE_FAILED_EVENT = "doc_sync.delete_failed";
export const DELETE_DRAIN_FAILED_EVENT = "doc_sync.delete_drain_failed";
export const DELETE_DRAIN_THREW_ERROR_CODE = "threw";
