import {
  Result,
  type Result as ResultType,
  Status,
} from "@repo/api/src/types/result";
import {
  SESSION_MESH_DIRECT_LIFETIME_SECONDS,
  SESSION_MESH_ROUTED_LIFETIME_SECONDS,
  type SessionMeshClaimWithdrawalInput,
  type SessionMeshDeliveryAckInput,
  type SessionMeshFeedbackKind,
  type SessionMeshInsights,
  type SessionMeshPresenceInput,
  type SessionMeshPublishInput,
  type SessionMeshWorkspace,
} from "@repo/api/src/types/session-mesh";
import { isAnotherUsersPersonAgentId } from "@repo/api/src/types/session-mesh-local";
import { type Prisma, withDb } from "@repo/database";
import {
  type RecordWriteInTransaction,
  writeRecorded,
} from "@/lib/record-write-in-transaction";
import { sanitizeMeshContext, sanitizeMeshText } from "./content-safety";
import { FEEDBACK_EVENT_TYPE } from "./feedback-event-type";
import { reportDroppedPresenceLabels } from "./presence-label-telemetry";
import { readAuthoredClaims, withdrawAuthoredClaims } from "./service/claims";
import {
  enqueueMeshCommunication,
  enqueueMeshDisposition,
} from "./service/coordination-enqueue";
import { MeshCoordinationEvidenceKind } from "./service/coordination-evidence";
import { logSessionMeshDeliveryOutcome } from "./service/delivery-outcome-log";
import { readDeliveryHistoryPage } from "./service/history";
import { readInboxPage } from "./service/inbox";
import { readSessionMeshInsights } from "./service/insights";
import { captureMeshSessionIdentity } from "./service/mesh-session-identity";
import { writePresenceBatch } from "./service/presence-batch";
import { isSessionMeshPresenceCurrent } from "./service/presence-refresh";
import {
  isMeshPublicationReplay,
  logSessionMeshNamedPublish,
  type MeshRecipientOutcome,
  meshPublishCandidateWhere,
  meshPublishDeliveries,
  meshRecipientOutcomes,
  storedMeshRecipientOutcomes,
} from "./service/publish-recipients";
import { readAuthoredMessageStatus } from "./service/publish-status";
import { resolvePullRequestHeadBranch } from "./service/pull-request-head-branch";
import { meshRelevanceFor, meshStringArray } from "./service/relevance";
import { readRosterPage } from "./service/roster";
import { readPendingWakes } from "./service/wake";

const NOW = () => new Date();
type MeshPublishResult = {
  message: { id: string };
  deliveries: number;
  idempotent: boolean;
  recipients?: MeshRecipientOutcome[];
};

function json(value: unknown): Prisma.InputJsonValue {
  return value as Prisma.InputJsonValue;
}

async function mayPublish(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    userId: string;
    message: SessionMeshPublishInput;
  }
): Promise<{ harness?: string; lineage?: unknown } | null> {
  const author = await tx.sessionMeshPresence.findFirst({
    where: {
      organizationId: input.organizationId,
      userId: input.userId,
      agentId: input.message.authorAgentId,
      expiresAt: { gt: NOW() },
    },
  });
  if (!author) {
    return null;
  }
  if (!input.message.replyToMessageId) {
    return author;
  }
  const replyTarget = await tx.sessionMeshDelivery.findFirst({
    where: {
      organizationId: input.organizationId,
      messageId: input.message.replyToMessageId,
      recipientUserId: input.userId,
      recipientAgentId: input.message.authorAgentId,
    },
    select: { id: true },
  });
  return replyTarget === null ? null : author;
}

async function readPublishReplay(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    message: Parameters<typeof isMeshPublicationReplay>[0] & { id: string };
    incoming: Parameters<typeof isMeshPublicationReplay>[1];
    strictReplay: boolean;
  }
): Promise<{ deliveries: number; recipients?: MeshRecipientOutcome[] } | null> {
  if (
    !isMeshPublicationReplay(input.message, input.incoming, input.strictReplay)
  ) {
    return null;
  }
  const [existing, published] = await Promise.all([
    tx.sessionMeshDelivery.findMany({
      where: {
        organizationId: input.organizationId,
        messageId: input.message.id,
      },
      select: { id: true },
    }),
    tx.sessionMeshMetricEvent.findFirst({
      where: {
        organizationId: input.organizationId,
        messageId: input.message.id,
        eventType: "message_published",
      },
      select: { metadata: true },
    }),
  ]);
  const recipients = storedMeshRecipientOutcomes(published?.metadata);
  return {
    deliveries: existing.length,
    ...(recipients ? { recipients } : {}),
  };
}

async function verifyFeedbackOwnership(
  db: Prisma.TransactionClient,
  input: {
    organizationId: string;
    userId: string;
    messageId?: string;
    agentId?: string;
  }
): Promise<ResultType<void, typeof Status.Forbidden>> {
  if (input.messageId) {
    const delivery = await db.sessionMeshDelivery.findFirst({
      where: {
        organizationId: input.organizationId,
        recipientUserId: input.userId,
        messageId: input.messageId,
      },
      select: { id: true },
    });
    if (!delivery) {
      return Result.err(Status.Forbidden);
    }
  }
  if (input.agentId) {
    const presence = await db.sessionMeshPresence.findFirst({
      where: {
        organizationId: input.organizationId,
        userId: input.userId,
        agentId: input.agentId,
      },
      select: { id: true },
    });
    if (!presence) {
      return Result.err(Status.Forbidden);
    }
  }
  return Result.ok(undefined);
}

export const sessionMeshService = {
  upsertPresence(
    input: {
      organizationId: string;
      userId: string;
      presence: SessionMeshPresenceInput;
      droppedLabels?: string[];
    },
    recordWrite?: RecordWriteInTransaction<SessionMeshWrite>
  ) {
    const expiresAt = new Date(
      NOW().getTime() + input.presence.expiresInSeconds * 1000
    );
    const workspace = input.presence.workspace;
    return withDb.tx(
      async (
        db
      ): Promise<ResultType<{ userId: string }, typeof Status.Forbidden>> => {
        if (isAnotherUsersPersonAgentId(input.presence.agentId, input.userId)) {
          return Result.err(Status.Forbidden);
        }
        const data = {
          organizationId: input.organizationId,
          userId: input.userId,
          agentId: input.presence.agentId,
          label:
            input.presence.label === undefined
              ? null
              : sanitizeMeshText(input.presence.label),
          repository: workspace.repository,
          revision: workspace.revision,
          dirtyStateHash: workspace.dirtyStateHash,
          configurationHash: workspace.configurationHash,
          harness: input.presence.harness,
          capabilities: json(input.presence.capabilities),
          lineage: json(input.presence.lineage),
          context: json(sanitizeMeshContext(input.presence.context)),
          paths: json(workspace.paths),
          symbols: json(workspace.symbols),
          expiresAt,
        };
        const stored = await db.sessionMeshPresence.findFirst({
          where: {
            organizationId: input.organizationId,
            agentId: input.presence.agentId,
          },
        });
        if (
          input.presence.labelRejected &&
          (!stored || (stored.userId === input.userId && stored.label !== null))
        ) {
          if (input.droppedLabels) {
            input.droppedLabels.push(input.presence.agentId);
          } else {
            reportDroppedPresenceLabels(input.organizationId, [
              input.presence.agentId,
            ]);
          }
        }
        if (
          stored?.userId === input.userId &&
          isSessionMeshPresenceCurrent({
            stored,
            next: data,
            now: NOW().getTime(),
            lifetimeMs: input.presence.expiresInSeconds * 1000,
          })
        ) {
          await recordWrite?.(db, { changed: false });
          return Result.ok(stored);
        }
        let updated = await db.sessionMeshPresence.updateMany({
          where: {
            organizationId: input.organizationId,
            agentId: input.presence.agentId,
            userId: input.userId,
          },
          data,
        });
        if (updated.count === 0) {
          await db.sessionMeshPresence.createMany({
            data,
            skipDuplicates: true,
          });
          updated = await db.sessionMeshPresence.updateMany({
            where: {
              organizationId: input.organizationId,
              agentId: input.presence.agentId,
              userId: input.userId,
            },
            data,
          });
          if (updated.count === 0) {
            return Result.err(Status.Forbidden);
          }
        }
        const presence = await db.sessionMeshPresence.findFirstOrThrow({
          where: {
            organizationId: input.organizationId,
            agentId: input.presence.agentId,
            userId: input.userId,
          },
        });
        await db.sessionMeshMetricEvent.create({
          data: {
            organizationId: input.organizationId,
            userId: input.userId,
            agentId: input.presence.agentId,
            eventType: "presence_heartbeat",
          },
          select: { id: true },
        });
        await recordWrite?.(db, { changed: true });
        return Result.ok(presence);
      }
    );
  },

  roster(
    organizationId: string,
    workspace?: Partial<Pick<SessionMeshWorkspace, "repository" | "revision">>
  ) {
    return readRosterPage(organizationId, workspace).then(
      (page) => page.agents
    );
  },

  rosterPage: readRosterPage,

  resolveCurrentPresence(input: {
    organizationId: string;
    userId: string;
    sessionId?: string;
    agentId?: string;
  }) {
    if (!(input.agentId || input.sessionId)) {
      return Promise.resolve(null);
    }
    let identity: Prisma.SessionMeshPresenceWhereInput = {
      id: "__missing_session_mesh_identity__",
    };
    if (input.agentId) {
      identity = { agentId: input.agentId };
    } else if (input.sessionId) {
      identity = { lineage: { path: ["sessionId"], equals: input.sessionId } };
    }
    return withDb((db) =>
      db.sessionMeshPresence.findFirst({
        where: {
          organizationId: input.organizationId,
          userId: input.userId,
          expiresAt: { gt: NOW() },
          ...identity,
        },
        select: { agentId: true, repository: true, revision: true },
        orderBy: { updatedAt: "desc" },
      })
    );
  },

  unregisterPresence(
    input: {
      organizationId: string;
      userId: string;
      agentId: string;
    },
    recordWrite?: RecordWriteInTransaction<SessionMeshWrite>
  ) {
    return writeRecorded(
      recordWrite,
      () =>
        withDb((db) =>
          db.sessionMeshPresence.updateMany({
            where: input,
            data: { expiresAt: NOW() },
          })
        ),
      (result) => ({ changed: result.count > 0 })
    );
  },

  async publish(
    input: {
      organizationId: string;
      userId: string;
      authorAgentId?: string;
      message: SessionMeshPublishInput;
    },
    recordWrite?: RecordWriteInTransaction<SessionMeshWrite>
  ) {
    const lifetimeSeconds =
      input.message.expiresInSeconds ??
      (input.message.recipientAgentIds.length > 0
        ? SESSION_MESH_DIRECT_LIFETIME_SECONDS
        : SESSION_MESH_ROUTED_LIFETIME_SECONDS);
    const expiresAt = new Date(NOW().getTime() + lifetimeSeconds * 1000);
    const workspace = input.message.workspace;
    const pullRequestHeadBranch = await resolvePullRequestHeadBranch({
      organizationId: input.organizationId,
      repository: workspace.repository,
      lineage: input.message.lineage,
    });
    const written = withDb.tx(
      async (
        tx
      ): Promise<
        ResultType<
          MeshPublishResult,
          typeof Status.Forbidden | typeof Status.Conflict
        >
      > => {
        const author = await mayPublish(tx, input);
        if (!author) {
          return Result.err(Status.Forbidden);
        }
        const messageData = {
          id: input.message.messageId ?? crypto.randomUUID(),
          organizationId: input.organizationId,
          authorUserId: input.userId,
          authorAgentId: input.message.authorAgentId,
          authorIdentity: captureMeshSessionIdentity({
            userId: input.userId,
            agentId: input.message.authorAgentId,
            harness: author.harness,
            lineage: author.lineage,
          }),
          idempotencyKey: input.message.idempotencyKey,
          recipientAgentIds: json(input.message.recipientAgentIds),
          replyToMessageId: input.message.replyToMessageId,
          kind: input.message.kind,
          repository: workspace.repository,
          revision: workspace.revision,
          dirtyStateHash: workspace.dirtyStateHash,
          configurationHash: workspace.configurationHash,
          lineage: json(input.message.lineage),
          paths: json(workspace.paths),
          symbols: json(workspace.symbols),
          summary: sanitizeMeshText(input.message.summary),
          context: json(sanitizeMeshContext(input.message.context)),
          sensitivity: input.message.sensitivity,
          expiresAt,
        };
        const inserted = await tx.sessionMeshMessage.createMany({
          data: messageData,
          skipDuplicates: true,
        });
        const message = await tx.sessionMeshMessage.findUnique({
          where: {
            organizationId_idempotencyKey: {
              organizationId: input.organizationId,
              idempotencyKey: input.message.idempotencyKey,
            },
          },
        });
        if (!message || message.authorUserId !== input.userId) {
          return Result.err(Status.Forbidden);
        }
        if (!inserted.count) {
          const replay = await readPublishReplay(tx, {
            organizationId: input.organizationId,
            message,
            incoming: messageData,
            strictReplay: input.message.strictReplay === true,
          });
          if (!replay) {
            throw new SessionMeshReplayRefused(
              input.message.strictReplay === true
                ? Status.Conflict
                : Status.Forbidden
            );
          }
          await recordWrite?.(tx, { changed: false });
          return Result.ok({ message, idempotent: true, ...replay });
        }
        const now = NOW();
        const peers = await tx.sessionMeshPresence.findMany({
          where: meshPublishCandidateWhere({
            organizationId: input.organizationId,
            repository: workspace.repository,
            authorAgentId: input.message.authorAgentId,
            recipientAgentIds: input.message.recipientAgentIds,
            now,
          }),
        });
        const subscriptions = await tx.sessionMeshSubscription.findMany({
          where: {
            organizationId: input.organizationId,
            repository: workspace.repository,
          },
          select: { userId: true, muted: true, digestOnly: true },
        });
        const muted = new Set(
          subscriptions
            .filter((subscription) => subscription.muted)
            .map((row) => row.userId)
        );
        const digestOnly = new Set(
          subscriptions
            .filter((subscription) => subscription.digestOnly)
            .map((subscription) => subscription.userId)
        );
        const drafts = meshPublishDeliveries({
          authorUserId: input.userId,
          author: {
            agentId: input.message.authorAgentId,
            userId: input.userId,
            harness: author.harness,
            lineage: author.lineage,
          },
          now,
          message: input.message,
          peers,
          mutedUserIds: muted,
          digestOnlyUserIds: digestOnly,
          relevanceFor: (peer) =>
            meshRelevanceFor(
              workspace,
              {
                paths: meshStringArray(peer.paths),
                symbols: meshStringArray(peer.symbols),
                lineage: peer.lineage,
              },
              input.message.lineage as Prisma.JsonValue,
              pullRequestHeadBranch
            ),
        });
        const deliveries = drafts.map((draft) => ({
          ...draft,
          organizationId: input.organizationId,
          messageId: message.id,
          relevance: json(draft.relevance),
        }));
        if (deliveries.length > 0) {
          await tx.sessionMeshDelivery.createMany({
            data: deliveries,
            skipDuplicates: true,
          });
        }
        const recipients = meshRecipientOutcomes({
          recipientAgentIds: input.message.recipientAgentIds,
          authorAgentId: input.message.authorAgentId,
          peers,
          deliveryStatusByAgentId: new Map(
            deliveries.map((delivery) => [
              delivery.recipientAgentId,
              delivery.status,
            ])
          ),
          wakeAgentIds: new Set(
            drafts
              .filter((draft) => draft.relevance.wake === true)
              .map((draft) => draft.recipientAgentId)
          ),
          now,
        });
        await tx.sessionMeshMetricEvent.create({
          data: {
            organizationId: input.organizationId,
            userId: input.userId,
            agentId: input.message.authorAgentId,
            messageId: message.id,
            eventType: "message_published",
            metadata: json({
              kind: input.message.kind,
              recipients: deliveries.length,
              recipientOutcomes: recipients,
            }),
          },
          select: { id: true },
        });
        if (input.message.replyToMessageId) {
          await enqueueMeshCommunication(tx, {
            organizationId: input.organizationId,
            userId: input.userId,
            agentId: input.message.authorAgentId,
            messageIds: [input.message.replyToMessageId],
            kind: MeshCoordinationEvidenceKind.Reply,
            observedAt: message.createdAt,
            evidenceMessageId: message.id,
            recipientIdentity: messageData.authorIdentity,
          });
        }
        await recordWrite?.(tx, { changed: true });
        return Result.ok({
          message,
          deliveries: deliveries.length,
          idempotent: false,
          recipients,
        });
      }
    );
    const result = await written.catch(sessionMeshReplayRefusal);
    if (result.ok) {
      logSessionMeshNamedPublish({
        organizationId: input.organizationId,
        authorAgentId: input.message.authorAgentId,
        messageId: result.value.message.id,
        deliveries: result.value.deliveries,
        idempotent: result.value.idempotent,
        recipients: result.value.recipients,
      });
    }
    return result;
  },

  inbox(input: { organizationId: string; userId: string; agentId: string }) {
    return readInboxPage(input).then((page) => page.messages);
  },

  inboxPage: readInboxPage,

  authoredMessageStatus: readAuthoredMessageStatus,
  pendingWakes: readPendingWakes,

  async upsertPresenceBatch(
    input: { organizationId: string; userId: string; presences: unknown[] },
    recordWrite?: RecordWriteInTransaction<SessionMeshWrite>
  ) {
    const droppedLabels: string[] = [];
    try {
      return await writePresenceBatch(
        input,
        (presence, record): Promise<{ ok: boolean }> =>
          sessionMeshService.upsertPresence(
            {
              organizationId: input.organizationId,
              userId: input.userId,
              presence,
              droppedLabels,
            },
            record
          ),
        recordWrite
      );
    } finally {
      reportDroppedPresenceLabels(input.organizationId, droppedLabels);
    }
  },

  deliveryHistory(input: {
    organizationId: string;
    userId: string;
    agentId: string;
  }) {
    return readDeliveryHistoryPage(input).then((page) => page.messages);
  },

  deliveryHistoryPage: readDeliveryHistoryPage,

  subscription(input: {
    organizationId: string;
    userId: string;
    repository: string;
  }) {
    return withDb(
      async (db) =>
        (await db.sessionMeshSubscription.findFirst({
          where: input,
          select: { muted: true, digestOnly: true },
        })) ?? { muted: false, digestOnly: false }
    );
  },

  messageForRecipient(input: {
    organizationId: string;
    userId: string;
    agentId: string;
    messageId: string;
  }) {
    return withDb((db) =>
      db.sessionMeshDelivery.findFirst({
        where: {
          organizationId: input.organizationId,
          recipientUserId: input.userId,
          recipientAgentId: input.agentId,
          messageId: input.messageId,
          message: { expiresAt: { gt: NOW() } },
        },
        include: { message: true },
      })
    );
  },

  async acknowledge(
    input: {
      organizationId: string;
      userId: string;
      ack: SessionMeshDeliveryAckInput;
    },
    recordWrite?: RecordWriteInTransaction<SessionMeshWrite>
  ) {
    const now = NOW();
    const result = await withDb.tx(async (db) => {
      const deliveries = await db.sessionMeshDelivery.updateManyAndReturn({
        where: {
          organizationId: input.organizationId,
          recipientUserId: input.userId,
          recipientAgentId: input.ack.agentId,
          messageId: { in: input.ack.messageIds },
          status: { in: ["queued", "attempted", "held", "delivered"] },
        },
        data: { acknowledgedAt: now, status: "acknowledged" },
        select: { id: true },
      });
      if (deliveries.length > 0) {
        await enqueueMeshCommunication(db, {
          organizationId: input.organizationId,
          userId: input.userId,
          agentId: input.ack.agentId,
          deliveryIds: deliveries.map((delivery) => delivery.id),
          kind: MeshCoordinationEvidenceKind.Acknowledged,
          observedAt: now,
        });
      }
      await recordWrite?.(db, { changed: deliveries.length > 0 });
      return { count: deliveries.length };
    });
    logSessionMeshDeliveryOutcome(
      input.organizationId,
      "acknowledged",
      result.count
    );
    return result;
  },

  async disposition(
    input: {
      organizationId: string;
      userId: string;
      agentId: string;
      messageId: string;
      status: "delivered" | "acknowledged" | "held" | "refused" | "dismissed";
      reason?: string;
    },
    recordWrite?: RecordWriteInTransaction<SessionMeshWrite>
  ) {
    const now = NOW();
    let eligibleStatuses = ["queued", "attempted", "held", "delivered"];
    if (input.status === "delivered") {
      eligibleStatuses = ["queued", "attempted", "held"];
    } else if (input.status === "acknowledged") {
      eligibleStatuses = ["delivered", "held", "queued", "attempted"];
    }
    const updated = await withDb.tx(async (db) => {
      const result = await db.sessionMeshDelivery.updateMany({
        where: {
          organizationId: input.organizationId,
          recipientUserId: input.userId,
          recipientAgentId: input.agentId,
          messageId: input.messageId,
          status: { in: eligibleStatuses },
        },
        data: {
          status: input.status,
          ...(input.status === "delivered"
            ? {
                deliveredAt: now,
                attemptedAt: now,
                attemptCount: { increment: 1 },
              }
            : {}),
          ...(input.status === "acknowledged" ? { acknowledgedAt: now } : {}),
          ...(input.status === "held" ? { heldAt: now } : {}),
          ...(input.status === "refused" ? { refusedAt: now } : {}),
          ...(input.status === "dismissed" ? { dismissedAt: now } : {}),
          ...(input.reason === undefined || input.status === "acknowledged"
            ? {}
            : { failureReason: input.reason }),
        },
      });
      if (result.count > 0) {
        await enqueueMeshDisposition(db, input, now);
        await db.sessionMeshMetricEvent.create({
          data: {
            organizationId: input.organizationId,
            userId: input.userId,
            agentId: input.agentId,
            messageId: input.messageId,
            eventType: `delivery_${input.status}`,
            metadata: json(
              input.reason === undefined ? {} : { reason: input.reason }
            ),
          },
          select: { id: true },
        });
      }
      await recordWrite?.(db, { changed: result.count > 0 });
      return result;
    });
    logSessionMeshDeliveryOutcome(
      input.organizationId,
      input.status,
      updated.count
    );
    return updated;
  },

  insights(
    organizationId: string,
    requestedWindow?: { from?: Date; to?: Date },
    userId?: string
  ): Promise<SessionMeshInsights> {
    return readSessionMeshInsights(organizationId, requestedWindow, userId);
  },

  authoredClaims: readAuthoredClaims,

  withdrawClaims(
    input: {
      organizationId: string;
      userId: string;
    } & SessionMeshClaimWithdrawalInput,
    recordWrite?: RecordWriteInTransaction<SessionMeshWrite>
  ) {
    return writeRecorded(
      recordWrite,
      () => withdrawAuthoredClaims(input),
      (result) => ({ changed: result.count > 0 })
    );
  },

  upsertSubscription(
    input: {
      organizationId: string;
      userId: string;
      repository: string;
      muted: boolean;
      digestOnly: boolean;
    },
    recordWrite?: RecordWriteInTransaction<SessionMeshWrite>
  ) {
    return writeRecorded(
      recordWrite,
      () =>
        withDb((db) =>
          db.sessionMeshSubscription.upsert({
            where: {
              organizationId_userId_repository: {
                organizationId: input.organizationId,
                userId: input.userId,
                repository: input.repository,
              },
            },
            create: input,
            update: { muted: input.muted, digestOnly: input.digestOnly },
          })
        ),
      () => ({ changed: true })
    );
  },

  async recordFeedback(
    input: {
      organizationId: string;
      userId: string;
      idempotencyKey: string;
      messageId?: string;
      agentId?: string;
      kind: SessionMeshFeedbackKind;
      estimatedTimeSavedMinutes?: number;
      estimatedCostSavedUsd?: number;
      coordinationOverheadMs?: number;
      rationale: string;
    },
    recordWrite?: RecordWriteInTransaction<SessionMeshWrite>
  ) {
    let recorded = 0;
    const result = await withDb.tx(
      async (
        db
      ): Promise<ResultType<{ id: string }, typeof Status.Forbidden>> => {
        const existing = await db.sessionMeshMetricEvent.findUnique({
          where: {
            organizationId_idempotencyKey: {
              organizationId: input.organizationId,
              idempotencyKey: input.idempotencyKey,
            },
          },
        });
        if (existing) {
          if (existing.userId !== input.userId) {
            return Result.err(Status.Forbidden);
          }
          await recordWrite?.(db, { changed: false });
          return Result.ok(existing);
        }
        const owner = await verifyFeedbackOwnership(db, input);
        if (!owner.ok) {
          return owner;
        }
        const created = await db.sessionMeshMetricEvent.createMany({
          data: {
            organizationId: input.organizationId,
            userId: input.userId,
            ...(input.messageId === undefined
              ? {}
              : { messageId: input.messageId }),
            ...(input.agentId === undefined ? {} : { agentId: input.agentId }),
            eventType: FEEDBACK_EVENT_TYPE[input.kind],
            idempotencyKey: input.idempotencyKey,
            metadata: json({
              rationale: input.rationale,
              estimatedTimeSavedMinutes: input.estimatedTimeSavedMinutes,
              estimatedCostSavedUsd: input.estimatedCostSavedUsd,
              coordinationOverheadMs: input.coordinationOverheadMs,
            }),
          },
          skipDuplicates: true,
        });
        const event = await db.sessionMeshMetricEvent.findUniqueOrThrow({
          where: {
            organizationId_idempotencyKey: {
              organizationId: input.organizationId,
              idempotencyKey: input.idempotencyKey,
            },
          },
        });
        if (event.userId !== input.userId) {
          return Result.err(Status.Forbidden);
        }
        await recordWrite?.(db, { changed: created.count > 0 });
        recorded = created.count;
        return Result.ok(event);
      }
    );
    logSessionMeshDeliveryOutcome(input.organizationId, input.kind, recorded);
    return result;
  },
};

export type SessionMeshWrite = { changed: boolean };

class SessionMeshReplayRefused extends Error {
  readonly status: typeof Status.Forbidden | typeof Status.Conflict;

  constructor(status: typeof Status.Forbidden | typeof Status.Conflict) {
    super("Session Mesh publish replay refused");
    this.status = status;
  }
}

function sessionMeshReplayRefusal(
  error: unknown
): ResultType<never, typeof Status.Forbidden | typeof Status.Conflict> {
  if (error instanceof SessionMeshReplayRefused) {
    return Result.err(error.status);
  }
  throw error;
}
