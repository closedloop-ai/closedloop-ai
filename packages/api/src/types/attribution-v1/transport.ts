import { z } from "zod";
import { DataSyncLevel } from "../data-sync-level.ts";
import {
  ATTRIBUTION_LIMITS,
  ATTRIBUTION_STAGE_INACTIVITY_MS,
  ATTRIBUTION_SYNC_PATH,
  ATTRIBUTION_UNREAD_RETENTION_MS,
  EligibilityReason,
  ErrorCode,
  Outcome,
} from "./constants.ts";
import {
  attributionCount,
  attributionId,
  digest,
  positiveCount,
  protocolVersion,
  stamp,
} from "./primitives.ts";
import { resultIdentity, resultManifest, resultRow } from "./result.ts";

export const WorkClass = { Live: "live", History: "history" } as const;
const workClass = {
  Live: z.strictObject({ workClass: z.literal(WorkClass.Live) }),
  History: z.strictObject({
    workClass: z.literal(WorkClass.History),
    grantId: attributionId,
  }),
};
const offerShape = {
  ...resultIdentity,
  senderId: attributionId,
  generation: attributionCount,
  resultDigest: digest,
  rowDigest: digest,
  pageLayoutId: digest,
};
export const offerIdentity = z.strictObject(offerShape);
export type OfferIdentityV1 = z.infer<typeof offerIdentity>;

const attributionPageShape = {
  protocolVersion,
  ...offerShape,
  pageIndex: attributionCount,
  pageCount: positiveCount,
  firstRowOrdinal: attributionCount,
  rows: z.array(resultRow),
  manifest: resultManifest.optional(),
};
export const attributionPageV1 = z
  .discriminatedUnion("workClass", [
    workClass.Live.extend(attributionPageShape),
    workClass.History.extend(attributionPageShape),
  ])
  .check((ctx) => {
    if (!isPageSequenceValid(ctx.value)) {
      ctx.issues.push({
        code: "custom",
        input: ctx.value,
        message: "Invalid page sequence or manifest",
      });
    }
  });
export type AttributionPageV1 = z.infer<typeof attributionPageV1>;

export const attributionNegotiationV1 = z.strictObject({
  protocolVersion,
  maxPlainBytes: positiveCount.max(ATTRIBUTION_LIMITS.maxPlainBytes),
  maxEncodedBytes: positiveCount.max(ATTRIBUTION_LIMITS.maxEncodedBytes),
  resets: z.array(
    z.strictObject({
      sessionId: attributionId,
      generation: attributionCount,
      revokedStamp: stamp.optional(),
    })
  ),
  nextCursor: attributionId.optional(),
});

export const missingRange = z
  .tuple([attributionCount, attributionCount])
  .refine(([start, end]) => start < end);
export const attributionReplyV1 = z.discriminatedUnion("outcome", [
  z
    .strictObject({
      protocolVersion,
      outcome: z.literal(Outcome.Pending),
      ...offerShape,
      missingPageRanges: z.array(missingRange),
      reason: z.literal(EligibilityReason.IncompleteInput).optional(),
    })
    .refine(({ missingPageRanges, reason }) =>
      reason === EligibilityReason.IncompleteInput
        ? missingPageRanges.length === 0
        : missingPageRanges.length > 0
    ),
  z.strictObject({
    protocolVersion,
    outcome: z.literal(Outcome.ContinuePaging),
    ...offerShape,
  }),
  z.strictObject({
    protocolVersion,
    outcome: z.enum([Outcome.Accepted, Outcome.Replayed, Outcome.StampOnly]),
    ...offerShape,
  }),
  z.strictObject({
    protocolVersion,
    outcome: z.literal(Outcome.Superseded),
    ...offerShape,
    acceptedExtentBytes: attributionCount,
    acceptedInputRevision: attributionCount,
  }),
  z.strictObject({
    protocolVersion,
    outcome: z.literal(Outcome.HistoryDeferred),
    ...offerShape,
    retryAfterSeconds: attributionCount,
  }),
  z
    .strictObject({
      protocolVersion,
      outcome: z.literal(Outcome.Error),
      code: z.enum(ErrorCode),
      ...offerIdentity.partial().shape,
      retryAfterSeconds: attributionCount.optional(),
    })
    .refine((reply) => {
      const identifiedKeys = Object.keys(offerShape).filter((key) =>
        Object.hasOwn(reply, key)
      );
      return (
        (identifiedKeys.length === 0 ||
          offerIdentity.safeParse(
            Object.fromEntries(
              identifiedKeys.map((key) => [key, Reflect.get(reply, key)])
            )
          ).success) &&
        (reply.code === ErrorCode.Retry) ===
          (reply.retryAfterSeconds !== undefined)
      );
    }),
]);
export type AttributionReplyV1 = z.infer<typeof attributionReplyV1>;

export const attributionSyncEndpoint = {
  path: ATTRIBUTION_SYNC_PATH,
  negotiate: "GET",
  publish: "POST",
  contentType: "application/json",
  encodings: ["identity", "gzip"],
  limits: ATTRIBUTION_LIMITS,
  authenticated: true,
  errorStatuses: {
    [ErrorCode.InvalidPage]: 400,
    [ErrorCode.PageTooLarge]: 413,
    [ErrorCode.UnsupportedMedia]: 415,
    [ErrorCode.UnsupportedProtocol]: 422,
    [ErrorCode.DigestMismatch]: 422,
    [ErrorCode.StaleGeneration]: 409,
    [ErrorCode.EqualOrderConflict]: 409,
    [ErrorCode.Retry]: 503,
  },
  authenticationStatuses: [401, 403],
  successStatus: 200,
} as const;

const enabledCapability = z.object({
  agentSessionSyncAttributionV1: z.literal(true),
});

export function canOfferAttribution(input: {
  currentTargetId: string;
  preparedTargetId: string;
  capabilities: unknown;
  ordinarilyEligible: boolean;
  consent?: DataSyncLevel;
}): boolean {
  const permitted =
    input.consent === DataSyncLevel.Metadata ||
    input.consent === DataSyncLevel.Redacted ||
    input.consent === DataSyncLevel.Full;
  return (
    permitted &&
    input.ordinarilyEligible &&
    input.currentTargetId === input.preparedTargetId &&
    enabledCapability.safeParse(input.capabilities).success
  );
}

export function compareOffers(
  offered: OfferIdentityV1,
  accepted: OfferIdentityV1
): number {
  return Math.sign(
    offered.stamp.modelVersion - accepted.stamp.modelVersion ||
      offered.extentBytes - accepted.extentBytes ||
      offered.inputRevision - accepted.inputRevision
  );
}

export function identifiesOffer(
  reply: AttributionReplyV1,
  offer: OfferIdentityV1
): boolean {
  return Object.keys(offerShape).every((key) =>
    key === "stamp"
      ? "stamp" in reply &&
        reply.stamp?.modelVersion === offer.stamp.modelVersion &&
        reply.stamp.switchSet === offer.stamp.switchSet
      : Reflect.get(reply, key) === Reflect.get(offer, key)
  );
}

export function acknowledgesOffer(
  reply: AttributionReplyV1,
  offer: OfferIdentityV1,
  generation: number
): boolean {
  return (
    generation === offer.generation &&
    identifiesOffer(reply, offer) &&
    (reply.outcome === Outcome.Accepted ||
      reply.outcome === Outcome.Replayed ||
      reply.outcome === Outcome.StampOnly)
  );
}

export function stageKey(
  organizationId: string,
  offer: OfferIdentityV1
): string {
  return JSON.stringify([
    organizationId,
    offer.senderId,
    offer.sessionId,
    offer.generation,
    offer.extentBytes,
    offer.inputRevision,
    offer.stamp.modelVersion,
    offer.stamp.switchSet,
    offer.resultDigest,
    offer.rowDigest,
    offer.pageLayoutId,
  ]);
}

export function stageIsActive(progressAt: number, now: number): boolean {
  return now < progressAt + ATTRIBUTION_STAGE_INACTIVITY_MS;
}

export function keptPageCanDecode(input: {
  acceptedAt: number;
  now: number;
  sessionRetentionEndsAt: number;
  sessionDeleted: boolean;
  decoded: boolean;
  accepted: OfferIdentityV1;
  current: OfferIdentityV1;
}): boolean {
  return (
    !(input.sessionDeleted || input.decoded) &&
    input.now <
      Math.min(
        input.sessionRetentionEndsAt,
        input.acceptedAt + ATTRIBUTION_UNREAD_RETENTION_MS
      ) &&
    stageKey("", input.accepted) === stageKey("", input.current)
  );
}

type PagePosition = Pick<
  AttributionPageV1,
  | "pageIndex"
  | "pageCount"
  | "firstRowOrdinal"
  | "sessionId"
  | "extentBytes"
  | "inputRevision"
  | "stamp"
> & {
  rows: readonly unknown[];
  manifest?: Pick<
    NonNullable<AttributionPageV1["manifest"]>,
    "sessionId" | "extentBytes" | "inputRevision" | "stamp"
  >;
};

export function isPageSequenceValid(value: PagePosition): boolean {
  return (
    value.pageIndex < value.pageCount &&
    (value.pageIndex === 0) === (value.manifest !== undefined) &&
    (value.pageIndex === 0
      ? value.firstRowOrdinal === 0
      : value.firstRowOrdinal >= value.pageIndex) &&
    (value.rows.length !== 0 || value.pageCount === 1) &&
    Number.isSafeInteger(
      value.firstRowOrdinal +
        value.rows.length +
        (value.pageCount - value.pageIndex - 1)
    ) &&
    (value.manifest === undefined || matchesManifest(value, value.manifest))
  );
}

function matchesManifest(
  page: PagePosition,
  manifest: NonNullable<PagePosition["manifest"]>
): boolean {
  return (
    manifest.sessionId === page.sessionId &&
    manifest.extentBytes === page.extentBytes &&
    manifest.inputRevision === page.inputRevision &&
    manifest.stamp.modelVersion === page.stamp.modelVersion &&
    manifest.stamp.switchSet === page.stamp.switchSet
  );
}
