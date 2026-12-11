import { nextAttributionRetry, retryIsDue } from "./attribution-retry.js";
import type { AttributionReplayContext } from "./attribution-service.js";
import type {
  createAttributionStore,
  LocalAttributionRecord,
} from "./attribution-store.js";
import {
  AttributionDelivery,
  type AttributionTransport,
  NegotiationFailureKind,
  negotiateAttributionTransport,
} from "./attribution-upload.js";

export async function getTransport(
  context: AttributionReplayContext,
  eligible: () => boolean
) {
  const { state } = context;
  if (!eligible()) {
    state.negotiation = undefined;
    return undefined;
  }
  const before = state.negotiation;
  if (!retryIsDue(before)) {
    return undefined;
  }
  const negotiation = await negotiateAttributionTransport({
    ...context.deps,
    targetId: context.targetId,
    signal: context.signal,
    isStillEligible: eligible,
  });
  if ("transport" in negotiation) {
    state.negotiation = undefined;
    return negotiation.transport;
  }
  if (
    negotiation.failure === NegotiationFailureKind.Ineligible ||
    !eligible()
  ) {
    state.negotiation = undefined;
    return undefined;
  }
  state.negotiation = nextAttributionRetry(before, negotiation.failure, {
    pauseAfterIdentical:
      negotiation.failure === "http:404" || negotiation.failure === "http:405",
  });
  context.reportStatus("Attribution upload negotiation was unavailable");
  return undefined;
}

export function shouldDeliver(
  transport: AttributionTransport | undefined,
  record: LocalAttributionRecord
): boolean {
  if (!transport) {
    return false;
  }
  const generation = transport.generationFor(record.result.manifest.sessionId);
  const prior = record.delivery;
  return (
    !prior ||
    generation > prior.generation ||
    (generation === prior.generation &&
      !prior.acknowledged &&
      !prior.superseded &&
      !prior.unsupportedProtocol &&
      prior.attempts < maxDeliveryAttempts &&
      retryIsDue(prior.retry) &&
      Date.now() >= (prior.nextAttemptAt ?? 0))
  );
}

export async function deliver(
  record: LocalAttributionRecord,
  sessionId: string,
  transport: AttributionTransport,
  {
    stillCurrent,
    reportStatus,
    reportRevisionAdoption,
  }: AttributionReplayContext,
  store: ReturnType<typeof createAttributionStore>,
  isPayerEligible: () => Promise<boolean>
): Promise<number | undefined> {
  const generation = transport.generationFor(sessionId);
  const outcome = await transport.offer(record.result, isPayerEligible);
  if (
    !stillCurrent() ||
    outcome.kind === AttributionDelivery.Withheld ||
    outcome.kind === AttributionDelivery.StaleReply
  ) {
    return undefined;
  }
  const prior =
    record.delivery?.generation === generation ? record.delivery : undefined;
  const priorAttempts = prior?.attempts ?? 0;
  const acknowledged = outcome.kind === AttributionDelivery.Accepted;
  const superseded = outcome.kind === AttributionDelivery.Superseded;
  const adopted =
    superseded &&
    outcome.acceptedExtentBytes === record.result.manifest.extentBytes &&
    outcome.acceptedInputRevision >
      Math.max(
        record.result.manifest.inputRevision,
        record.revisionFloor?.inputRevision ?? 0
      );
  const deferred = outcome.kind === AttributionDelivery.HistoryDeferred;
  const unsupported = outcome.kind === AttributionDelivery.UnsupportedProtocol;
  const retry = deliveryRetry(outcome, prior?.retry);
  const attempts =
    deferred || unsupported || superseded || retry
      ? priorAttempts
      : priorAttempts + 1;
  const nextAttemptAt = deferred
    ? Math.min(
        Number.MAX_SAFE_INTEGER,
        Date.now() + outcome.retryAfterSeconds * 1000
      )
    : undefined;
  await store.write(sessionId, {
    ...record,
    revisionFloor: adopted
      ? {
          extentBytes: outcome.acceptedExtentBytes,
          inputRevision: outcome.acceptedInputRevision,
        }
      : record.revisionFloor,
    delivery: {
      generation,
      acknowledged,
      attempts,
      ...(superseded && { superseded: true }),
      ...(unsupported && { unsupportedProtocol: true }),
      nextAttemptAt,
      retry,
    },
  });
  if (adopted) {
    reportRevisionAdoption();
  } else if (!acknowledged) {
    reportStatus(
      `Attribution delivery deferred: ${retry?.signature ?? outcome.kind}`
    );
  }
  return retry?.nextAttemptAt ?? nextAttemptAt;
}

const maxDeliveryAttempts = 3;

function deliveryRetry(
  outcome: Awaited<ReturnType<AttributionTransport["offer"]>>,
  prior: NonNullable<LocalAttributionRecord["delivery"]>["retry"]
) {
  if (outcome.kind === AttributionDelivery.Unavailable) {
    return nextAttributionRetry(prior, outcome.kind, {
      pauseAfterIdentical: false,
    });
  }
  if (outcome.kind === AttributionDelivery.TransientFailure) {
    return nextAttributionRetry(prior, outcome.signature, {
      minimumWaitMs: (outcome.retryAfterSeconds ?? 0) * 1000,
      pauseAfterIdentical: false,
    });
  }
  return undefined;
}
