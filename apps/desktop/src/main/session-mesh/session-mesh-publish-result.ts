import {
  SESSION_MESH_DELIVERED_RECIPIENT_OUTCOMES,
  type SessionMeshPublishInput,
  type SessionMeshPublishResponse,
  SessionMeshRecipientOutcome,
  sessionMeshPublishResponseValidator,
  sessionMeshPublishValidator,
} from "@repo/api/src/types/session-mesh";
import {
  SessionMeshCloudError,
  sessionMeshAbandonedOperationDetail,
} from "./session-mesh-outbox-policy.js";

function sessionMeshPublishSent(
  idempotencyKey: string,
  response: SessionMeshPublishResponse
) {
  return {
    queued: false,
    accepted: true,
    idempotencyKey,
    messageId: response.message.id,
    ...(response.deliveries === undefined
      ? {}
      : { deliveries: response.deliveries }),
    ...(response.idempotent === undefined
      ? {}
      : { idempotent: response.idempotent }),
    ...(response.recipients === undefined
      ? {}
      : { recipients: response.recipients }),
    ...namedDelivery(response),
  };
}

function sessionMeshPublishFailed(idempotencyKey: string, error: unknown) {
  const base = { queued: false, accepted: false, idempotencyKey };
  if (error instanceof SessionMeshNotSentError) {
    return base;
  }
  if (
    error instanceof SessionMeshCloudError &&
    error.status >= 400 &&
    error.status < 500
  ) {
    return {
      ...base,
      refusal: {
        status: error.status,
        ...(error.code ? { code: error.code } : {}),
      },
    };
  }
  return { ...base, resultUnknown: true };
}

export class SessionMeshNotSentError extends Error {}

function namedDelivery(response: SessionMeshPublishResponse): {
  namedReached?: number;
  delivered?: boolean;
} {
  const named = response.recipients ?? [];
  if (named.length === 0) {
    return {};
  }
  const namedReached = named.filter((recipient) =>
    SESSION_MESH_DELIVERED_RECIPIENT_OUTCOMES.includes(recipient.outcome)
  ).length;
  if (
    named.some(
      (recipient) => !KNOWN_RECIPIENT_OUTCOMES.includes(recipient.outcome)
    )
  ) {
    return {};
  }
  return { namedReached, delivered: namedReached === named.length };
}

const COMMAND_PUBLISH_TIMEOUT_MS = 4000;
const KNOWN_RECIPIENT_OUTCOMES: readonly string[] = Object.values(
  SessionMeshRecipientOutcome
);

export async function sendSessionMeshPublish(
  body: unknown,
  deps: {
    request: (
      publication: SessionMeshPublishInput,
      timeoutMs: number
    ) => Promise<unknown>;
    isDisabled: () => boolean;
    log: (message: string) => void;
  }
) {
  const publication = sessionMeshPublishValidator.parse(body);
  try {
    return sessionMeshPublishSent(
      publication.idempotencyKey,
      sessionMeshPublishResponseValidator.parse(
        await deps.request(publication, COMMAND_PUBLISH_TIMEOUT_MS)
      )
    );
  } catch (error) {
    if (deps.isDisabled()) {
      throw new Error(SESSION_MESH_DISABLED);
    }
    deps.log(
      `Session Mesh abandoned an operation after its one attempt: ${String(error)}`
    );
    deps.log(
      sessionMeshAbandonedOperationDetail(
        {
          id: publication.idempotencyKey,
          path: "/session-mesh/messages",
          method: "POST",
          body: publication,
        },
        error
      )
    );
    return sessionMeshPublishFailed(publication.idempotencyKey, error);
  }
}

export const SESSION_MESH_DISABLED =
  "Session Mesh disabled by server assignment";
