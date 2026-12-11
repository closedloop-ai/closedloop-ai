import {
  type SessionMeshPresenceInput,
  SessionMeshPublishOrigin,
  sessionMeshClaimWithdrawalValidator,
  sessionMeshDeliveryDispositionValidator,
  sessionMeshFeedbackValidator,
  sessionMeshPublishValidator,
  sessionMeshSubscriptionValidator,
} from "@repo/api/src/types/session-mesh";
import { sessionMeshAvoidanceValidator } from "@repo/api/src/types/session-mesh-avoidance";
import {
  isSessionMeshPersonAgentId,
  SessionMeshCommandOperation,
  SessionMeshCommandPrincipal,
} from "@repo/api/src/types/session-mesh-local";
import { z } from "zod";
import { SessionMeshCommandRejection } from "./session-mesh-hook-contract.js";

export const meshCommandValidator = z.object({
  operation: z.enum(SessionMeshCommandOperation),
  principal: z
    .enum([SessionMeshCommandPrincipal.Person])
    .optional()
    .catch(undefined),
  agentId: z.string().min(1).max(500).optional(),
  sessionId: z.string().min(1).max(500).optional(),
  cwd: z.string().min(1).max(4096).optional(),
  payload: z.record(z.string(), z.unknown()).default({}),
});

export type MeshCommand = z.infer<typeof meshCommandValidator>;

const PUBLISH_PAYLOAD_FIELDS: ReadonlySet<string> = new Set([
  "kind",
  "summary",
  "idempotencyKey",
  "recipientAgentIds",
  "replyToMessageId",
  "context",
  "sensitivity",
  "expiresInSeconds",
  "lineage",
  "messageId",
]);
const RECIPIENT_FIELD_PATTERN = /recipient/i;

export function parseMeshCommand(data: Record<string, unknown>): MeshCommand {
  const command = meshCommandValidator.parse(data);
  if (command.operation === "publish" || command.operation === "reply") {
    rejectField(
      Object.keys(data).find(
        (key) =>
          PUBLISH_PAYLOAD_FIELDS.has(key) || RECIPIENT_FIELD_PATTERN.test(key)
      )
    );
    rejectField(
      Object.keys(command.payload).find(
        (key) => !PUBLISH_PAYLOAD_FIELDS.has(key)
      )
    );
  }
  return command;
}

function rejectField(field: string | undefined): void {
  if (field !== undefined) {
    throw new SessionMeshCommandRejection(
      `Unknown Mesh command field: ${field.slice(0, 100)}`
    );
  }
}

function contextRequestPath(
  payload: Record<string, unknown>,
  presence: SessionMeshPresenceInput
): string {
  const query = z
    .object({
      cursor: z.string().trim().min(1).max(500).optional(),
      inboxCursor: z.string().uuid().optional(),
    })
    .parse(payload);
  const search = new URLSearchParams({
    agentId: presence.agentId,
    repository: presence.workspace.repository,
    ...(query.cursor ? { cursor: query.cursor } : {}),
    ...(query.inboxCursor ? { inboxCursor: query.inboxCursor } : {}),
  });
  return `/session-mesh/related?${search}`;
}

export function executeMeshCommand(
  command: MeshCommand,
  presence: SessionMeshPresenceInput,
  request: (endpoint: string, body?: unknown) => Promise<unknown>
): Promise<unknown> {
  const { operation, payload } = command;
  const agentId = presence.agentId;
  switch (operation) {
    case "list": {
      const query = z
        .object({
          cursor: z.string().trim().min(1).max(500).optional(),
          repository: z.string().trim().min(1).max(500).optional(),
        })
        .parse(payload);
      const search = new URLSearchParams();
      if (query.cursor) {
        search.set("cursor", query.cursor);
      }
      if (query.repository) {
        search.set("repository", query.repository);
      }
      return request(
        `/session-mesh/presence${search.size ? `?${search}` : ""}`
      );
    }
    case "context":
      return request(contextRequestPath(payload, presence));
    case "feedback":
      return request(
        "/session-mesh/feedback",
        sessionMeshFeedbackValidator.parse({ ...payload, agentId })
      );
    case SessionMeshCommandOperation.Avoidance:
      return request(
        "/session-mesh/avoidance",
        sessionMeshAvoidanceValidator.parse({ ...payload, agentId })
      );
    case "claims":
      return request(claimsRequestPath(agentId, payload));
    case "status":
      return request(statusRequestPath(payload));
    case "withdraw":
      return request(
        "/session-mesh/claims/withdraw",
        sessionMeshClaimWithdrawalValidator.parse({ ...payload, agentId })
      );
    case "fetch":
      if (payload.messageId !== undefined) {
        const messageId = z.string().uuid().parse(payload.messageId);
        return request(
          `/session-mesh/messages?agentId=${encodeURIComponent(agentId)}&messageId=${encodeURIComponent(messageId)}`
        );
      }
      return request(inboxRequestPath(agentId, payload));
    case "publish":
    case "reply": {
      if (operation === "reply") {
        z.object({
          replyToMessageId: z.string().uuid(),
          recipientAgentIds: z.array(z.string().min(1)).min(1),
        }).parse(payload);
      }
      return request(
        "/session-mesh/messages",
        sessionMeshPublishValidator.parse({
          ...payload,
          kind: operation === "reply" ? "reply" : payload.kind,
          idempotencyKey: payload.idempotencyKey,
          authorAgentId: agentId,
          workspace: presence.workspace,
          lineage: payload.lineage ?? presence.lineage,
          strictReplay: true,
          origin: isSessionMeshPersonAgentId(agentId)
            ? SessionMeshPublishOrigin.Person
            : SessionMeshPublishOrigin.Command,
        })
      );
    }
    case "ack":
    case "hold":
    case "dismiss":
    case "refuse":
      return request(
        "/session-mesh/inbox/disposition",
        sessionMeshDeliveryDispositionValidator.parse({
          ...payload,
          agentId,
          status: {
            ack: "acknowledged",
            hold: "held",
            dismiss: "dismissed",
            refuse: "refused",
          }[operation],
        })
      );
    case "mute":
    case "subscribe":
    case "unsubscribe":
      return request(
        "/session-mesh/subscriptions",
        sessionMeshSubscriptionValidator.parse({
          ...payload,
          repository: presence.workspace.repository,
          ...(operation === "subscribe" ? { muted: false } : {}),
          ...(operation === "unsubscribe" ? { muted: true } : {}),
        })
      );
    default:
      throw new Error("Unsupported Session Mesh command");
  }
}

function claimsRequestPath(
  agentId: string,
  payload: Record<string, unknown>
): string {
  const cursor =
    payload.cursor === undefined
      ? undefined
      : z.string().min(1).max(200).parse(payload.cursor);
  return `/session-mesh/claims?agentId=${encodeURIComponent(agentId)}${
    cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""
  }`;
}

function inboxRequestPath(
  agentId: string,
  payload: Record<string, unknown>
): string {
  const cursor =
    payload.cursor === undefined
      ? undefined
      : z.string().min(1).max(100).parse(payload.cursor);
  return `/session-mesh/inbox?agentId=${encodeURIComponent(agentId)}${
    cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""
  }`;
}

function statusRequestPath(payload: Record<string, unknown>): string {
  const query = z
    .union([
      z.object({ messageId: z.string().uuid() }).strict(),
      z.object({ idempotencyKey: z.string().trim().min(1).max(500) }).strict(),
    ])
    .parse(payload);
  return `/session-mesh/messages/status?${new URLSearchParams(query)}`;
}
