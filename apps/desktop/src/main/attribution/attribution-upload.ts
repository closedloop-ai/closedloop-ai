import { webcrypto } from "node:crypto";
import { buildAttributionPages } from "@repo/api/src/types/attribution-v1/attribution-pages";
import {
  ErrorCode,
  Outcome,
} from "@repo/api/src/types/attribution-v1/constants";
import type { AttributionResultV1 } from "@repo/api/src/types/attribution-v1/result";
import {
  type AttributionPageV1,
  acknowledgesOffer,
  attributionNegotiationV1,
  attributionReplyV1,
  attributionSyncEndpoint,
  identifiesOffer,
} from "@repo/api/src/types/attribution-v1/transport";
import {
  type SessionFetchOptions,
  SessionRequestCredentialKind,
  sendSessionClApiRequest,
  unwrapApiEnvelope,
} from "../util/api-response-utils.js";

export const AttributionDelivery = {
  Accepted: "accepted",
  Unavailable: "unavailable",
  Refused: "refused",
  Withheld: "withheld",
  Superseded: "superseded",
  HistoryDeferred: "history-deferred",
  UnsupportedProtocol: "unsupported-protocol",
  StaleReply: "stale-reply",
  TransientFailure: "transient-failure",
} as const;
export type AttributionDelivery =
  (typeof AttributionDelivery)[keyof typeof AttributionDelivery];

type AttributionEndpoint = SessionFetchOptions & {
  targetId: string;
  isStillEligible(): boolean;
  signal?: AbortSignal;
};

export async function uploadAttributionResult(
  result: AttributionResultV1,
  endpoint: AttributionEndpoint
): Promise<AttributionDelivery> {
  const negotiation = await negotiateAttributionTransport(endpoint);
  return "transport" in negotiation
    ? (await negotiation.transport.offer(result)).kind
    : AttributionDelivery.Unavailable;
}

export async function negotiateAttributionTransport(
  input: AttributionEndpoint
): Promise<{ transport: AttributionTransport } | NegotiationFailure> {
  try {
    const token = await input.getAccessToken();
    const apiOrigin = input.getApiOrigin();
    if (!(token && apiOrigin && input.isStillEligible())) {
      return { failure: NegotiationFailureKind.Ineligible };
    }
    const request = (
      method: "GET" | "POST",
      budget: AbortSignal,
      body?: string,
      cursor?: string
    ) =>
      sendSessionClApiRequest({
        apiOrigin,
        path: attributionSyncEndpoint.path,
        method,
        query: { computeTargetId: input.targetId, ...(cursor && { cursor }) },
        headers: { "Content-Type": attributionSyncEndpoint.contentType },
        body,
        timeoutMs: 10_000,
        signal: input.signal ? AbortSignal.any([input.signal, budget]) : budget,
        fetch: input.fetch,
        credential: {
          token,
          credentialKind: SessionRequestCredentialKind.AccessToken,
        },
      });
    const budget = AbortSignal.timeout(120_000);
    const negotiation = await negotiate(
      (cursor) =>
        request(attributionSyncEndpoint.negotiate, budget, undefined, cursor),
      () => !budget.aborted && input.isStillEligible()
    );
    if ("failure" in negotiation) {
      return negotiation;
    }
    return {
      transport: {
        generationFor: (sessionId) =>
          negotiation.generations.get(sessionId) ?? 0,
        offer: (result, isPayerEligible) =>
          publish(
            result,
            input.targetId,
            negotiation.generations.get(result.manifest.sessionId) ?? 0,
            negotiation.maxBytes,
            input.isStillEligible,
            isPayerEligible,
            (body, deadline) =>
              request(attributionSyncEndpoint.publish, deadline, body)
          ),
      },
    };
  } catch {
    return { failure: NegotiationFailureKind.Transport };
  }
}

async function publish(
  result: AttributionResultV1,
  targetId: string,
  generation: number,
  maxBytes: number,
  isStillEligible: () => boolean,
  isPayerEligible: (() => Promise<boolean>) | undefined,
  post: (body: string, budget: AbortSignal) => Promise<Response>
): Promise<DeliveryOutcome> {
  try {
    const pages = await buildAttributionPages(result, {
      senderId: targetId,
      generation,
      maxBytes,
      sha256: async (bytes) =>
        new Uint8Array(await webcrypto.subtle.digest("SHA-256", bytes)),
    });
    const budget = AbortSignal.timeout(120_000);
    for (const page of pages) {
      if (
        !isStillEligible() ||
        (isPayerEligible && !(await isPayerEligible())) ||
        !isStillEligible()
      ) {
        return { kind: AttributionDelivery.Withheld };
      }
      const response = await post(JSON.stringify(page), budget).catch(
        () => undefined
      );
      if (!response) {
        return transientFailure("transport");
      }
      const outcome = await responseOutcome(response, page, generation);
      if (outcome) {
        return outcome;
      }
    }
  } catch {
    return { kind: AttributionDelivery.Refused };
  }
  return { kind: AttributionDelivery.Refused };
}

async function responseOutcome(
  response: Response,
  page: AttributionPageV1,
  generation: number
): Promise<DeliveryOutcome | undefined> {
  const reply = attributionReplyV1.safeParse(await responseBody(response));
  if (
    reply.success &&
    (reply.data.outcome !== Outcome.Error ||
      reply.data.sessionId !== undefined) &&
    !identifiesOffer(reply.data, page)
  ) {
    return { kind: AttributionDelivery.StaleReply };
  }
  if (response.status === 404 || response.status === 405) {
    return { kind: AttributionDelivery.Unavailable };
  }
  if (
    !(
      response.ok ||
      (reply.success &&
        reply.data.outcome === Outcome.Error &&
        response.status ===
          attributionSyncEndpoint.errorStatuses[reply.data.code])
    )
  ) {
    return transientFailure(`http:${response.status}`);
  }
  if (!reply.success) {
    return transientFailure("invalid-body");
  }
  if (acknowledgesOffer(reply.data, page, generation)) {
    return { kind: AttributionDelivery.Accepted };
  }
  switch (reply.data.outcome) {
    case Outcome.Superseded:
      return {
        kind: AttributionDelivery.Superseded,
        acceptedExtentBytes: reply.data.acceptedExtentBytes,
        acceptedInputRevision: reply.data.acceptedInputRevision,
      };
    case Outcome.HistoryDeferred:
      return {
        kind: AttributionDelivery.HistoryDeferred,
        retryAfterSeconds: reply.data.retryAfterSeconds,
      };
    case Outcome.Pending:
    case Outcome.ContinuePaging:
      return undefined;
    case Outcome.Error:
      if (response.ok) {
        return transientFailure("invalid-status");
      }
      if (reply.data.code === ErrorCode.Retry) {
        return transientFailure("retry", reply.data.retryAfterSeconds);
      }
      if (reply.data.code === ErrorCode.UnsupportedProtocol) {
        return { kind: AttributionDelivery.UnsupportedProtocol };
      }
      return reply.data.code === ErrorCode.StaleGeneration
        ? transientFailure(`http:${response.status}`)
        : { kind: AttributionDelivery.Refused };
    default:
      return { kind: AttributionDelivery.Refused };
  }
}

async function negotiate(
  fetchPage: (cursor?: string) => Promise<Response>,
  eligible: () => boolean
): Promise<
  { maxBytes: number; generations: Map<string, number> } | NegotiationFailure
> {
  let cursor: string | undefined;
  let maxBytes = Number.MAX_SAFE_INTEGER;
  const visited = new Set<string>();
  const generations = new Map<string, number>();
  while (eligible()) {
    const response = await fetchPage(cursor);
    if (!response.ok) {
      return { failure: `http:${response.status}` };
    }
    const page = attributionNegotiationV1.safeParse(
      await responseBody(response)
    );
    if (!page.success) {
      return { failure: NegotiationFailureKind.InvalidBody };
    }
    maxBytes = Math.min(
      maxBytes,
      page.data.maxEncodedBytes,
      page.data.maxPlainBytes
    );
    for (const { sessionId, generation } of page.data.resets) {
      generations.set(
        sessionId,
        Math.max(generation, generations.get(sessionId) ?? 0)
      );
    }
    if (!page.data.nextCursor) {
      return { generations, maxBytes };
    }
    if (visited.has(page.data.nextCursor)) {
      return { failure: NegotiationFailureKind.RepeatedCursor };
    }
    cursor = page.data.nextCursor;
    visited.add(cursor);
  }
  return { failure: NegotiationFailureKind.Ineligible };
}

async function responseBody(response: Response): Promise<unknown> {
  return unwrapApiEnvelope(await response.json().catch(() => undefined));
}

export const NegotiationFailureKind = {
  Ineligible: "ineligible",
  InvalidBody: "invalid-body",
  RepeatedCursor: "repeated-cursor",
  Transport: "transport",
} as const;

type NegotiationFailure = {
  failure:
    | (typeof NegotiationFailureKind)[keyof typeof NegotiationFailureKind]
    | `http:${number}`;
};

type DeliveryOutcome =
  | {
      kind: Exclude<
        AttributionDelivery,
        | typeof AttributionDelivery.Superseded
        | typeof AttributionDelivery.HistoryDeferred
        | typeof AttributionDelivery.TransientFailure
      >;
    }
  | {
      kind: typeof AttributionDelivery.Superseded;
      acceptedExtentBytes: number;
      acceptedInputRevision: number;
    }
  | {
      kind: typeof AttributionDelivery.HistoryDeferred;
      retryAfterSeconds: number;
    }
  | {
      kind: typeof AttributionDelivery.TransientFailure;
      signature: string;
      retryAfterSeconds?: number;
    };

export type AttributionTransport = {
  generationFor(sessionId: string): number;
  offer(
    result: AttributionResultV1,
    isPayerEligible?: () => Promise<boolean>
  ): Promise<DeliveryOutcome>;
};

function transientFailure(
  signature: string,
  retryAfterSeconds?: number
): DeliveryOutcome {
  return {
    kind: AttributionDelivery.TransientFailure,
    signature,
    retryAfterSeconds,
  };
}
