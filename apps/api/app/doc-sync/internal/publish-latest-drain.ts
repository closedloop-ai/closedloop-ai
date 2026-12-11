import { DocSyncRequestKind, withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import { InternalCallFailure } from "@repo/realtime-server/internal-call";
import { waitUntil } from "@vercel/functions";
import { drainReanchorForArtifact } from "@/app/comments/service/document-anchors/reanchor-drain";
import {
  enqueueFullReanchor,
  FullReanchorEnqueue,
  type SeededDocument,
  snapshotCommentAnchors,
} from "@/app/comments/service/document-anchors/seed-reanchor";
import {
  DocSyncDrainOutcome,
  reportDocSyncRequestFailed,
  settledAs,
} from "@/app/doc-sync/outbox/drain-outcome";
import {
  claimDueDocSyncRequests,
  DocSyncRequestSettlement,
  lockDocSyncRequestClaimTx,
  rescheduleDocSyncRequest,
  settleDocSyncRequest,
} from "@/app/doc-sync/outbox/request-queue";
import type { DocSyncCallFailure } from "./internal-client";
import {
  PUBLISH_LATEST_MAX_ATTEMPTS,
  type PublishLatestClaim,
} from "./publish-latest-queue";
import { publishVersionToLiveDocument } from "./seed-state";

export async function drainPublishLatestForArtifact(
  artifactId: string
): Promise<DocSyncDrainOutcome | null> {
  try {
    const [claim] = await claimDueDocSyncRequests(1, {
      kinds: [DocSyncRequestKind.PUBLISH_LATEST],
      artifactId,
    });
    return claim ? await drainClaimedPublishLatest(claim) : null;
  } catch (error) {
    reportDrainThrew({ artifactId }, error);
    return null;
  }
}

export async function drainClaimedPublishLatest(
  claim: PublishLatestClaim
): Promise<DocSyncDrainOutcome> {
  let attempt: PublishAttempt;
  try {
    attempt = await seedClaimedLatest(claim);
  } catch (error) {
    reportDrainThrew(claim, error);
    return await retryOrAbandon(claim, PUBLISH_DRAIN_THREW_ERROR_CODE);
  }
  switch (attempt.step) {
    case PublishStep.Gone:
      return await settlePublish(claim, false);
    case PublishStep.ClaimTaken:
      return DocSyncDrainOutcome.StaleClaim;
    case PublishStep.MarksUnrecorded:
      reportRequestFailed(claim, PUBLISH_MARKS_UNRECORDED_ERROR_CODE);
      return await retryOrAbandon(claim, PUBLISH_MARKS_UNRECORDED_ERROR_CODE);
    case PublishStep.Seeded:
      return await settleSeedAnswer(claim, attempt);
    default:
      return assertNeverStep(attempt);
  }
}

const PublishStep = {
  Gone: "gone",
  ClaimTaken: "claim_taken",
  MarksUnrecorded: "marks_unrecorded",
  Seeded: "seeded",
} as const;

type SeedAttempt = {
  step: typeof PublishStep.Seeded;
  seed: Awaited<ReturnType<typeof publishVersionToLiveDocument>>;
};

type PublishAttempt =
  | {
      step:
        | typeof PublishStep.Gone
        | typeof PublishStep.ClaimTaken
        | typeof PublishStep.MarksUnrecorded;
    }
  | SeedAttempt;

async function seedClaimedLatest(
  claim: PublishLatestClaim
): Promise<PublishAttempt> {
  const latest = await loadLatestVersion(claim);
  if (latest === CLAIM_TAKEN) {
    return { step: PublishStep.ClaimTaken };
  }
  if (!latest) {
    return { step: PublishStep.Gone };
  }
  const document: SeededDocument = {
    organizationId: claim.organizationId,
    artifactId: claim.artifactId,
    slug: latest.slug,
  };
  await snapshotCommentAnchors(document);
  const marks = await enqueueFullReanchor(document);
  if (marks === FullReanchorEnqueue.Failed) {
    return { step: PublishStep.MarksUnrecorded };
  }
  const seed = await publishVersionToLiveDocument({
    document,
    content: latest.content ?? "",
    version: latest.version,
  });
  return { step: PublishStep.Seeded, seed };
}

function loadLatestVersion(
  claim: PublishLatestClaim
): Promise<
  | { slug: string; version: number; content: string | null }
  | typeof CLAIM_TAKEN
  | null
> {
  return withDb.tx(async (tx) => {
    if (!(await lockDocSyncRequestClaimTx(tx, claim))) {
      return CLAIM_TAKEN;
    }
    const detail = await tx.documentDetail.findFirst({
      where: {
        artifactId: claim.artifactId,
        artifact: { organizationId: claim.organizationId },
      },
      select: { latestVersion: true, artifact: { select: { slug: true } } },
    });
    if (!detail?.artifact.slug) {
      return null;
    }
    const version = await tx.documentVersion.findUnique({
      where: {
        documentId_version: {
          documentId: claim.artifactId,
          version: detail.latestVersion,
        },
      },
      select: { version: true, content: true },
    });
    return version ? { slug: detail.artifact.slug, ...version } : null;
  });
}

async function settleSeedAnswer(
  claim: PublishLatestClaim,
  { seed }: SeedAttempt
): Promise<DocSyncDrainOutcome> {
  if (seed.ok) {
    return await settlePublish(claim, true);
  }
  const errorCode = seed.code ?? seed.failure;
  reportRequestFailed(claim, errorCode);
  if (isFinalSeedFailure(seed)) {
    return await settlePublish(claim, true);
  }
  return await retryOrAbandon(claim, errorCode);
}

async function settlePublish(
  claim: PublishLatestClaim,
  marksRecorded: boolean
): Promise<DocSyncDrainOutcome> {
  const settlement = await settleDocSyncRequest(claim);
  if (marksRecorded && settlement === DocSyncRequestSettlement.Settled) {
    waitUntil(drainReanchorForArtifact(claim.artifactId));
  }
  return settledAs(settlement, DocSyncDrainOutcome.Drained);
}

async function retryOrAbandon(
  claim: PublishLatestClaim,
  errorCode: string
): Promise<DocSyncDrainOutcome> {
  if (claim.attempts < PUBLISH_LATEST_MAX_ATTEMPTS) {
    return settledAs(
      await rescheduleDocSyncRequest(claim, errorCode),
      DocSyncDrainOutcome.Rescheduled
    );
  }
  const abandoned = await settleDocSyncRequest(claim);
  if (abandoned === DocSyncRequestSettlement.Settled) {
    log.error("Doc-sync request abandoned", {
      event: DOC_SYNC_REQUEST_ABANDONED_EVENT,
      kind: claim.kind,
      organizationId: claim.organizationId,
      artifactId: claim.artifactId,
      attempts: claim.attempts,
      code: errorCode,
    });
  }
  return settledAs(abandoned, DocSyncDrainOutcome.Abandoned);
}

function isFinalSeedFailure(seed: DocSyncCallFailure): boolean {
  return (
    FINAL_UNSENT_FAILURES.has(seed.failure) ||
    (seed.failure === InternalCallFailure.Rejected &&
      seed.status !== undefined &&
      FINAL_SEED_STATUSES.has(seed.status))
  );
}

const FINAL_UNSENT_FAILURES: ReadonlySet<InternalCallFailure> = new Set([
  InternalCallFailure.NotConfigured,
  InternalCallFailure.Invalid,
]);

const HTTP_BAD_REQUEST = 400;
const HTTP_GONE = 410;
const FINAL_SEED_STATUSES: ReadonlySet<number> = new Set([
  HTTP_BAD_REQUEST,
  HTTP_GONE,
]);

const CLAIM_TAKEN = Symbol("publish request claim taken");

function assertNeverStep(attempt: never): never {
  throw new Error(`Unhandled publish step: ${JSON.stringify(attempt)}`);
}

function reportRequestFailed(
  claim: PublishLatestClaim,
  errorCode: string
): void {
  reportDocSyncRequestFailed({
    kind: claim.kind,
    organizationId: claim.organizationId,
    artifactId: claim.artifactId,
    attempts: claim.attempts,
    code: errorCode,
  });
}

function reportDrainThrew(
  context: { artifactId: string; organizationId?: string },
  error: unknown
): void {
  log.error("Doc-sync publish drain threw", {
    event: PUBLISH_DRAIN_FAILED_EVENT,
    ...context,
    error,
  });
}

export const DOC_SYNC_REQUEST_ABANDONED_EVENT = "doc_sync.request_abandoned";
export const PUBLISH_DRAIN_FAILED_EVENT = "doc_sync.publish_drain_failed";
export const PUBLISH_DRAIN_THREW_ERROR_CODE = "threw";
export const PUBLISH_MARKS_UNRECORDED_ERROR_CODE = "marks_unrecorded";
