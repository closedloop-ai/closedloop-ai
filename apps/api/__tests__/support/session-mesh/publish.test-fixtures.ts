import type { SessionMeshPublishInput } from "@repo/api/src/types/session-mesh";
import { sessionMeshService } from "@/app/session-mesh/service";
import { meshDbState } from "./session-mesh-db.test-helpers";

export const NOW = new Date("2026-09-25T12:00:00.000Z");
export const ORG = "0199a1b2-0000-7000-8000-000000000001";
export const USER = "0199a1b2-0000-7000-8000-000000000002";
export const PEER_USER = "0199a1b2-0000-7000-8000-000000000003";
export const MESSAGE_ID = "0199a1b2-0000-7000-8000-0000000000aa";
export const PEER_EXPIRES_AT = new Date("2026-09-25T12:01:30.000Z");

export function message(
  overrides: Partial<SessionMeshPublishInput> = {}
): SessionMeshPublishInput {
  return {
    messageId: MESSAGE_ID,
    idempotencyKey: "idem-1",
    authorAgentId: "author-agent",
    recipientAgentIds: [],
    kind: "discovery",
    workspace: {
      repository: "closedloop/app",
      revision: "rev-1",
      paths: ["src/a.ts"],
      symbols: ["fnA"],
    },
    lineage: { artifactIds: [], blocksArtifactIds: [] },
    summary: "found something",
    context: {},
    sensitivity: "normal",
    expiresInSeconds: 3600,
    ...overrides,
  };
}

export function peer(
  agentId: string,
  fields: { paths?: unknown; symbols?: unknown; lineage?: unknown } = {},
  userId = PEER_USER
) {
  return {
    agentId,
    userId,
    expiresAt: PEER_EXPIRES_AT,
    paths: "paths" in fields ? fields.paths : [],
    symbols: "symbols" in fields ? fields.symbols : [],
    lineage: "lineage" in fields ? fields.lineage : {},
  };
}

export function storedMessage(overrides: Record<string, unknown> = {}) {
  return {
    id: MESSAGE_ID,
    authorUserId: USER,
    authorAgentId: "author-agent",
    recipientAgentIds: [],
    replyToMessageId: null,
    kind: "discovery",
    summary: "found something",
    context: {},
    sensitivity: "normal",
    ...overrides,
  };
}

export function arrangeReplay(
  stored: ReturnType<typeof storedMessage>,
  first: { deliveries?: unknown[]; metadata?: unknown } = {}
) {
  const { db } = meshDbState;
  db.sessionMeshPresence.findFirst.mockResolvedValue({ id: "author" });
  db.sessionMeshMessage.createMany.mockResolvedValue({ count: 0 });
  db.sessionMeshMessage.findUnique.mockResolvedValue(stored);
  db.sessionMeshDelivery.findMany.mockResolvedValue(first.deliveries ?? []);
  db.sessionMeshMetricEvent.findFirst.mockResolvedValue(
    first.metadata === undefined ? null : { metadata: first.metadata }
  );
}

export function arrangeFreshPublish() {
  const { db } = meshDbState;
  db.sessionMeshPresence.findFirst.mockResolvedValue({ id: "author" });
  db.sessionMeshMessage.createMany.mockResolvedValue({ count: 1 });
  db.sessionMeshMessage.findUnique.mockResolvedValue({
    id: MESSAGE_ID,
    authorUserId: USER,
  });
  db.sessionMeshSubscription.findMany.mockResolvedValue([]);
}

export function publish(input: SessionMeshPublishInput = message()) {
  return sessionMeshService.publish({
    organizationId: ORG,
    userId: USER,
    message: input,
  });
}

export function deliveryRows() {
  return (
    meshDbState.db.sessionMeshDelivery.createMany.mock.calls[0]?.[0].data ?? []
  );
}
