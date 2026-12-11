import { stableStringify } from "@closedloop-ai/loops-api/stable-stringify";
import {
  SESSION_MESH_DELIVERED_RECIPIENT_OUTCOMES,
  SESSION_MESH_NO_REPOSITORY,
  SessionMeshPublishOrigin,
  SessionMeshRecipientOutcome,
  type SessionMeshRecipientOutcomeView,
  SessionMeshRecipientPresence,
  SessionMeshRecipientWake,
  sessionMeshRecipientOutcomeValidator,
} from "@repo/api/src/types/session-mesh";
import type { Prisma } from "@repo/database";
import { log } from "@repo/observability/log";
import { z } from "zod";

export type MeshRecipientOutcome = SessionMeshRecipientOutcomeView;

export function meshPublishCandidateWhere(input: {
  organizationId: string;
  repository: string;
  authorAgentId?: string;
  recipientAgentIds: string[];
  now: Date;
}): Prisma.SessionMeshPresenceWhereInput {
  const notAuthor = input.authorAgentId ? [{ not: input.authorAgentId }] : [];
  if (input.recipientAgentIds.length > 0) {
    return {
      organizationId: input.organizationId,
      AND: [
        { agentId: { in: input.recipientAgentIds } },
        ...notAuthor.map((agentId) => ({ agentId })),
      ],
    };
  }
  return {
    organizationId: input.organizationId,
    repository:
      input.repository === SESSION_MESH_NO_REPOSITORY
        ? { in: [] }
        : input.repository,
    expiresAt: { gt: input.now },
    ...(notAuthor[0] ? { agentId: notAuthor[0] } : {}),
  };
}

type MeshCandidate = {
  agentId: string;
  userId: string;
  harness?: string;
  lineage?: unknown;
  context?: unknown;
  expiresAt?: Date;
};
type MeshRouting<Peer extends MeshCandidate> = {
  authorUserId: string;
  author?: MeshCandidate;
  now: Date;
  message: {
    kind: string;
    sensitivity: string;
    recipientAgentIds: string[];
    origin?: string;
  };
  peers: Peer[];
  mutedUserIds: ReadonlySet<string>;
  digestOnlyUserIds: ReadonlySet<string>;
  relevanceFor: (peer: Peer) => Record<string, unknown> | null;
};
type MeshDeliveryDraft = {
  recipientUserId: string;
  recipientAgentId: string;
  relevance: Record<string, unknown>;
  status: "queued" | "held";
};

export function meshPublishDeliveries<Peer extends MeshCandidate>(
  input: MeshRouting<Peer>
): MeshDeliveryDraft[] {
  const { message } = input;
  const named = message.recipientAgentIds.length > 0;
  const drafts: MeshDeliveryDraft[] = [];
  const recipients: MeshRecipient<Peer>[] = named
    ? input.peers
        .filter((peer) => message.recipientAgentIds.includes(peer.agentId))
        .map((peer) => ({ peer, relevance: { explicit: true } }))
    : routedRecipients(input);
  for (const { peer, relevance } of recipients) {
    const status =
      input.digestOnlyUserIds.has(peer.userId) ||
      relevance.rank === "shared_artifact"
        ? "held"
        : "queued";
    const wake = named && status === "queued" && wakesRecipient(input, peer);
    drafts.push({
      recipientUserId: peer.userId,
      recipientAgentId: peer.agentId,
      relevance: wake ? { ...relevance, wake: true } : relevance,
      status,
    });
  }
  return drafts;
}

const wakeableContext = z.object({ wakeable: z.literal(true) });

function wakesRecipient<Peer extends MeshCandidate>(
  input: MeshRouting<Peer>,
  peer: Peer
): boolean {
  return (
    issuedByHand(input.message.origin) &&
    peer.userId === input.authorUserId &&
    peer.expiresAt !== undefined &&
    peer.expiresAt > input.now &&
    wakeableContext.safeParse(peer.context).success
  );
}

type MeshRecipient<Peer> = { peer: Peer; relevance: Record<string, unknown> };

function routedRecipients<Peer extends MeshCandidate>(
  input: MeshRouting<Peer>
): MeshRecipient<Peer>[] {
  const authorFamily = input.author ? familyOf(input.author)?.key : undefined;
  const peers = input.peers.filter(
    (peer) => authorFamily === undefined || familyOf(peer)?.key !== authorFamily
  );
  const parents = new Map<string, Peer>();
  for (const peer of peers) {
    const family = familyOf(peer);
    if (family?.isParent) {
      parents.set(family.key, peer);
    }
  }
  const slots = new Map<string, MeshRecipient<Peer> | null>();
  peers.forEach((peer, index) => {
    const family = familyOf(peer);
    const parent = family ? parents.get(family.key) : undefined;
    const slot = parent && family ? family.key : `single:${index}`;
    const relevance = relevanceForRouted(input, peer);
    const held = slots.get(slot);
    if (!slots.has(slot)) {
      slots.set(slot, null);
    }
    if (!relevance) {
      return;
    }
    const recipient = parent ?? peer;
    const own = recipient.agentId === peer.agentId;
    if (
      !held ||
      rankOf(relevance) > rankOf(held.relevance) ||
      (own && rankOf(relevance) === rankOf(held.relevance))
    ) {
      slots.set(slot, {
        peer: recipient,
        relevance: own
          ? relevance
          : { ...relevance, familyAgentId: peer.agentId },
      });
    }
  });
  return [...slots.values()].filter((slot) => slot !== null);
}

const RELEVANCE_RANKS = [
  "shared_artifact",
  "branch_or_pull_request",
  "overlap",
  "explicit_dependency",
];
const familyLineage = z.object({ sessionId: z.string().min(1) });

function rankOf(relevance: Record<string, unknown>): number {
  return RELEVANCE_RANKS.indexOf(String(relevance.rank));
}

function familyOf(
  peer: MeshCandidate
): { key: string; isParent: boolean } | undefined {
  const lineage = familyLineage.safeParse(peer.lineage);
  if (!(lineage.success && peer.harness)) {
    return undefined;
  }
  const { sessionId } = lineage.data;
  return {
    key: JSON.stringify([peer.userId, peer.harness, sessionId]),
    isParent: peer.agentId === `${peer.harness}:${sessionId}`,
  };
}

function relevanceForRouted<Peer extends MeshCandidate>(
  input: MeshRouting<Peer>,
  peer: Peer
): Record<string, unknown> | null {
  if (
    input.mutedUserIds.has(peer.userId) ||
    input.message.sensitivity === "restricted"
  ) {
    return null;
  }
  const relevance = input.relevanceFor(peer);
  if (!relevance || peer.userId !== input.authorUserId) {
    return relevance;
  }
  if (input.message.origin === SessionMeshPublishOrigin.Command) {
    return relevance;
  }
  const overlaps =
    Number(relevance.pathOverlapCount) > 0 ||
    Number(relevance.symbolOverlapCount) > 0;
  return input.message.kind === "claim" && overlaps ? relevance : null;
}

export function meshRecipientOutcomes(input: {
  recipientAgentIds: string[];
  authorAgentId?: string;
  peers: {
    agentId: string;
    userId: string;
    expiresAt: Date;
    updatedAt?: Date;
  }[];
  deliveryStatusByAgentId: ReadonlyMap<string, "queued" | "held">;
  wakeAgentIds?: ReadonlySet<string>;
  now: Date;
}): MeshRecipientOutcome[] {
  const peerByAgentId = new Map(
    input.peers.map((peer) => [peer.agentId, peer])
  );
  return [...new Set(input.recipientAgentIds)].map((agentId) => {
    if (agentId === input.authorAgentId) {
      return { agentId, outcome: SessionMeshRecipientOutcome.Author };
    }
    const peer = peerByAgentId.get(agentId);
    if (!peer) {
      return { agentId, outcome: SessionMeshRecipientOutcome.UnknownAgent };
    }
    const liveness = {
      presence:
        peer.expiresAt > input.now
          ? SessionMeshRecipientPresence.Live
          : SessionMeshRecipientPresence.Expired,
      expiresAt: peer.expiresAt.toISOString(),
      ...(peer.updatedAt ? { lastSeenAt: peer.updatedAt.toISOString() } : {}),
    };
    const delivered = input.deliveryStatusByAgentId.get(agentId);
    return delivered
      ? {
          agentId,
          outcome: delivered,
          ...liveness,
          wake: input.wakeAgentIds?.has(agentId)
            ? SessionMeshRecipientWake.IdleWake
            : SessionMeshRecipientWake.NextTurn,
        }
      : { agentId, outcome: SessionMeshRecipientOutcome.UnknownAgent };
  });
}

export function storedMeshRecipientOutcomes(
  metadata: unknown
): MeshRecipientOutcome[] | undefined {
  const parsed = storedOutcomes.safeParse(metadata);
  return parsed.success ? parsed.data.recipientOutcomes : undefined;
}

type MeshPublicationBody = {
  authorAgentId?: string | null;
  recipientAgentIds: unknown;
  replyToMessageId?: string | null;
  kind: string;
  summary: string;
  context: unknown;
  sensitivity: string;
};

export function isMeshPublicationReplay(
  stored: MeshPublicationBody,
  incoming: MeshPublicationBody,
  strictReplay: boolean
): boolean {
  if ((stored.authorAgentId ?? null) !== (incoming.authorAgentId ?? null)) {
    return false;
  }
  return (
    !strictReplay ||
    publicationFingerprint(stored) === publicationFingerprint(incoming)
  );
}

function publicationFingerprint(body: MeshPublicationBody): string {
  return stableStringify({
    authorAgentId: body.authorAgentId ?? null,
    recipientAgentIds: body.recipientAgentIds,
    replyToMessageId: body.replyToMessageId ?? null,
    kind: body.kind,
    summary: body.summary,
    context: body.context,
    sensitivity: body.sensitivity,
  });
}

const storedOutcomes = z.object({
  recipientOutcomes: z.array(sessionMeshRecipientOutcomeValidator).max(100),
});

export function logSessionMeshNamedPublish(input: {
  organizationId: string;
  authorAgentId: string;
  messageId: string;
  deliveries: number;
  idempotent: boolean;
  recipients: MeshRecipientOutcome[] | undefined;
}): void {
  const recipients = input.recipients ?? [];
  if (recipients.length === 0) {
    return;
  }
  const outcomes: Record<string, number> = Object.create(null);
  for (const recipient of recipients) {
    outcomes[recipient.outcome] = (outcomes[recipient.outcome] ?? 0) + 1;
  }
  log.info(
    JSON.stringify({
      level: "info",
      status: "ok",
      event: "session_mesh_named_publish",
      organizationId: input.organizationId,
      authorAgentId: input.authorAgentId,
      messageId: input.messageId,
      idempotent: input.idempotent,
      deliveries: input.deliveries,
      named: recipients.length,
      namedReached: recipients.filter((recipient) =>
        SESSION_MESH_DELIVERED_RECIPIENT_OUTCOMES.includes(recipient.outcome)
      ).length,
      namedNotLive: recipients.filter(
        (recipient) =>
          recipient.presence === SessionMeshRecipientPresence.Expired
      ).length,
      outcomes,
      recipients: recipients.map((recipient) => ({
        agentId: recipient.agentId,
        outcome: recipient.outcome,
      })),
    })
  );
}

function issuedByHand(origin: string | undefined): boolean {
  return (
    origin === SessionMeshPublishOrigin.Command ||
    origin === SessionMeshPublishOrigin.Person
  );
}
