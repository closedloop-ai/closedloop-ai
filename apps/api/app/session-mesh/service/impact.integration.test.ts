import { randomUUID } from "node:crypto";
import { stableUtcDayWindow } from "@closedloop-ai/loops-api/stable-utc-window";
import { ACTIVITY_PHASE } from "@repo/api/src/types/activity-phase";
import {
  AttributionRelationshipKind,
  OperationEvidenceOutcome,
  OperationKind,
  OperationSource,
} from "@repo/api/src/types/attribution-evidence";
import { BranchStatus } from "@repo/api/src/types/branch";
import { SessionMeshAvoidanceAction } from "@repo/api/src/types/session-mesh-avoidance";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { TokenSourceIdentityAvailability } from "@repo/api/src/types/token-cost-provenance";
import { ArtifactType, type Prisma, type PrismaClient } from "@repo/database";
import {
  type EphemeralDbContext,
  setupEphemeralDb,
  teardownEphemeralDb,
} from "@repo/database/scripts/seed/__tests__/fixtures/ephemeral-db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type * as SessionAllocationModule from "@/app/agent-sessions/service/attribution/session-allocation-service";
import { sessionMeshAvoidanceService } from "./avoidance";
import { sessionMeshAvoidanceUsage } from "./avoidance-usage";
import { sessionMeshImpactMaintenance } from "./impact-maintenance";
import { sessionMeshImpactRollup } from "./impact-rollup";
import { sessionMeshImpactService } from "./impact-summary";
import { meshImpactSummaryQuery } from "./impact-summary-query";

const allocationHook = vi.hoisted(() => ({
  afterRead: undefined as (() => Promise<void>) | undefined,
}));
vi.mock(
  "@/app/agent-sessions/service/attribution/session-allocation-service",
  async (original) => {
    const actual = await original<typeof SessionAllocationModule>();
    return {
      ...actual,
      allocateSessionUsageForWorkItem: async (
        ...args: Parameters<typeof actual.allocateSessionUsageForWorkItem>
      ) => {
        const result = await actual.allocateSessionUsageForWorkItem(...args);
        await allocationHook.afterRead?.();
        return result;
      },
    };
  }
);
let context: EphemeralDbContext;
let client: PrismaClient;
vi.mock("@repo/database", async (original) => {
  const run = <T>(fn: (db: Prisma.TransactionClient) => Promise<T>) =>
    fn(client);
  run.tx = <T>(fn: (db: Prisma.TransactionClient) => Promise<T>) =>
    client.$transaction(fn);
  return { ...(await original<object>()), withDb: run };
});

const repository = "example/mesh-impact";
const actorA = "codex:stopped-session";
const actorB = "codex:completing-session";
const workAgent = "shared-task-agent";
const workScope = "feat/mesh-impact-proof";
const now = new Date();
const nominal = stableUtcDayWindow(7, now);
const window = { from: nominal.start, to: nominal.end };
let sessionId: string;
let branchId: string;

describe.skipIf(!process.env.DATABASE_URL)(
  "Mesh producer → maintained summary (real PostgreSQL)",
  () => {
    beforeAll(async () => {
      context = await setupEphemeralDb();
      client = context.prisma;
      const target = await client.computeTarget.create({
        data: {
          organizationId: context.organizationId,
          userId: context.userId,
          machineName: "Mesh proof",
          platform: "linux",
        },
      });
      const artifact = await client.artifact.create({
        data: {
          organizationId: context.organizationId,
          createdById: context.userId,
          type: ArtifactType.SESSION,
          name: "Completing shared task",
          status: SESSION_STATUS.ACTIVE,
        },
      });
      sessionId = artifact.id;
      const branch = await client.artifact.create({
        data: {
          organizationId: context.organizationId,
          type: ArtifactType.BRANCH,
          name: workScope,
          status: BranchStatus.Open,
          createdById: context.userId,
        },
      });
      branchId = branch.id;
      await client.sessionDetail.create({
        select: { artifactId: true },
        data: {
          artifactId: sessionId,
          organizationId: context.organizationId,
          computeTargetId: target.id,
          externalSessionId: "completing-session",
          harness: "codex",
          sessionStartedAt: window.from,
          sessionUpdatedAt: now,
          lastActivityAt: now,
        },
      });
    });
    beforeEach(async () => {
      await client.sessionMeshMessage.deleteMany({
        where: { organizationId: context.organizationId },
      });
      await client.sessionMeshMetricEvent.deleteMany({
        where: { organizationId: context.organizationId },
      });
      await client.sessionMeshAvoidanceIncident.deleteMany({
        where: { organizationId: context.organizationId },
      });
      await client.agentSessionTokenEvent.deleteMany({
        where: { agentSessionId: sessionId },
      });
      await client.agentSessionOperationEvidence.deleteMany({
        where: { agentSessionId: sessionId },
      });
      await client.agentSessionActivitySegment.deleteMany({
        where: { agentSessionId: sessionId },
      });
      await client.sessionMeshImpactFact.deleteMany({
        where: { organizationId: context.organizationId },
      });
      await client.sessionMeshImpactAppliedFact.deleteMany({
        where: { organizationId: context.organizationId },
      });
      await client.sessionMeshImpactDirtyFact.deleteMany({
        where: { organizationId: context.organizationId },
      });
      await client.sessionMeshImpactBucket.deleteMany({
        where: { organizationId: context.organizationId },
      });
      await client.sessionMeshImpactCache.deleteMany({
        where: { organizationId: context.organizationId },
      });
      await client.sessionMeshPresence.deleteMany({
        where: { organizationId: context.organizationId },
      });
      await client.sessionMeshImpactState.upsert({
        select: { organizationId: true },
        where: { organizationId: context.organizationId },
        create: {
          organizationId: context.organizationId,
          producerStartedAt: window.from,
          coverageFrom: window.from,
        },
        update: {
          producerStartedAt: window.from,
          coverageFrom: window.from,
          appliedBackfillAt: null,
          rolledUpAt: null,
          appliedBackfillMetric: null,
          appliedBackfillSourceKey: null,
        },
      });
      await client.sessionMeshPresence.createMany({
        data: [actorA, actorB].map((agentId) => ({
          organizationId: context.organizationId,
          userId: context.userId,
          agentId,
          harness: "codex",
          repository,
          revision: "head",
          expiresAt: window.to,
        })),
      });
    });
    afterAll(async () => {
      if (context) {
        await teardownEphemeralDb(context);
      }
    });

    it("counts one publication separately from recipient overlap records and repairs a changed overlap", async () => {
      const message = await publish();
      await deliver(message.id, actorA, { pathOverlap: ["src/shared.ts"] });
      const second = await deliver(message.id, actorB, {
        symbolOverlap: ["shared"],
      });
      const first = await read();
      expect(first.metrics.messages.value).toBe(1);
      expect(first.metrics.collisions.value).toBe(2);
      await client.sessionMeshDelivery.update({
        select: { id: true },
        where: { id: second.id },
        data: { relevance: {} },
      });
      expect((await read()).metrics.collisions.value).toBe(1);
      expect(
        await client.sessionMeshImpactFact.count({
          where: { organizationId: context.organizationId },
        })
      ).toBe(2);
    });

    it("applies desired insert, update and delete exactly once without mutating shared totals in the source transaction", async () => {
      const message = await publish();
      const delivery = await deliver(message.id, actorA, {
        pathOverlap: ["src/shared.ts"],
      });
      expect(
        await client.sessionMeshImpactBucket.count({
          where: { organizationId: context.organizationId },
        })
      ).toBe(0);
      expect(
        await client.sessionMeshImpactDirtyFact.count({
          where: { organizationId: context.organizationId },
        })
      ).toBeGreaterThan(0);
      expect((await read()).metrics.collisions.value).toBe(1);
      await sessionMeshImpactRollup.run(Date.now() + 5000);
      expect((await read()).metrics.collisions.value).toBe(1);
      await client.sessionMeshDelivery.update({
        select: { id: true },
        where: { id: delivery.id },
        data: { relevance: {} },
      });
      expect((await read()).metrics.collisions.value).toBe(0);
      await client.sessionMeshMessage.delete({ where: { id: message.id } });
      expect((await read()).metrics.messages.value).toBe(0);
      await sessionMeshImpactRollup.run(Date.now() + 5000);
      expect(
        await client.sessionMeshImpactAppliedFact.count({
          where: { organizationId: context.organizationId },
        })
      ).toBe(0);
    });

    it("keeps corrupt historical feedback unknown and monitored while valid estimates continue", async () => {
      const message = await publish();
      await deliver(message.id, actorA, {});
      await feedback(message.id, 15, now);
      const invalid = await client.sessionMeshMetricEvent.create({
        data: {
          organizationId: context.organizationId,
          userId: context.userId,
          agentId: actorA,
          messageId: message.id,
          eventType: "delivery_useful",
          idempotencyKey: randomUUID(),
          metadata: { estimatedTimeSavedMinutes: "broken historical client" },
        },
      });
      const unknown = await client.sessionMeshImpactFact.findUniqueOrThrow({
        where: {
          organizationId_sourceKey_metric: {
            organizationId: context.organizationId,
            sourceKey: `feedback:${invalid.id}`,
            metric: "estimatedTimeSavedMinutes",
          },
        },
      });
      expect(unknown.value).toBeNull();
      expect(unknown.completeObservations).toBe(0);
      expect(unknown.invalidReason).toBe("invalid_time_attribution");
      const report = await read();
      expect(report.metrics.estimatedTimeSavedMinutes).toMatchObject({
        value: 15,
        observations: 2,
        completeObservations: 1,
        coverage: "partial",
      });
      await client.sessionMeshMetricEvent.update({
        select: { id: true },
        where: { id: invalid.id },
        data: { metadata: { estimatedTimeSavedMinutes: 5 } },
      });
      expect((await read()).metrics.estimatedTimeSavedMinutes.value).toBe(20);
      expect(
        (
          await client.sessionMeshImpactFact.findUniqueOrThrow({
            where: {
              organizationId_sourceKey_metric: {
                organizationId: context.organizationId,
                sourceKey: `feedback:${invalid.id}`,
                metric: "estimatedTimeSavedMinutes",
              },
            },
          })
        ).invalidReason
      ).toBeNull();
    });

    it("preserves canonical event-time recipient estimates and resolution when feedback is corrected or deleted", async () => {
      const message = await publish();
      await deliver(message.id, actorA, {});
      const first = await feedback(message.id, 15, new Date(now.getTime() + 1));
      const latest = await feedback(
        message.id,
        25,
        new Date(now.getTime() + 2)
      );
      expect((await read()).metrics.estimatedTimeSavedMinutes.value).toBe(40);
      await client.sessionMeshMetricEvent.delete({ where: { id: latest.id } });
      expect((await read()).metrics.estimatedTimeSavedMinutes.value).toBe(15);
      await client.sessionMeshMetricEvent.delete({ where: { id: first.id } });
      const result = await read();
      expect(result.metrics.estimatedTimeSavedMinutes.value).toBeNull();
      expect(result.metrics.reportedConflictsResolved.value).toBe(0);
    });

    it("records an actual stop and delivered shared work once, attributing only eligible post-stop metered usage", async () => {
      const { incidentId, stoppedAt, deliveredAt } = await completeIncident();
      await usage(new Date(stoppedAt.getTime() - 1), 500_000, 10, workAgent);
      await usage(stoppedAt, 120_000, 2.4, workAgent);
      await usage(
        new Date(stoppedAt.getTime() + 2),
        800_000,
        null,
        "unrelated-task"
      );
      await usage(deliveredAt, 900_000, 30, workAgent);
      await sessionMeshImpactMaintenance.run();
      await sessionMeshAvoidanceUsage.drain(Date.now() + 40_000);
      const incident =
        await client.sessionMeshAvoidanceIncident.findUniqueOrThrow({
          where: { id: incidentId },
        });
      expect(incident.measuredTokens?.toNumber()).toBe(120_000);
      expect(incident.measuredCostUsd?.toNumber()).toBe(2.4);
      const result = await read();
      expect(result.metrics.avoidedWorkIncidents.value).toBe(1);
      expect(result.metrics.estimatedAvoidedTokens.value).toBe(120_000);
      expect(result.metrics.estimatedAvoidedCostUsd.value).toBe(2.4);
      await sessionMeshImpactMaintenance.run();
      await sessionMeshAvoidanceUsage.drain(Date.now() + 40_000);
      expect((await read()).metrics.estimatedAvoidedCostUsd.value).toBe(2.4);
    });

    it("keeps shared work cost unknown when its own proven events lack a price", async () => {
      const { incidentId, stoppedAt } = await completeIncident();
      await usage(stoppedAt, 120_000, 2.4, workAgent);
      await usage(new Date(stoppedAt.getTime() + 1), 60_000, null, workAgent);
      await usage(
        new Date(stoppedAt.getTime() + 2),
        800_000,
        20,
        "unrelated-task"
      );
      await sessionMeshImpactMaintenance.run();
      await sessionMeshAvoidanceUsage.drain(Date.now() + 40_000);
      const incident =
        await client.sessionMeshAvoidanceIncident.findUniqueOrThrow({
          where: { id: incidentId },
        });
      expect(incident.measuredTokens?.toNumber()).toBe(180_000);
      expect(incident.measuredCostUsd).toBeNull();
      expect((await read()).metrics.estimatedAvoidedCostUsd.value).toBeNull();
    });

    it("coalesces late source writes while fencing an in-flight allocation exactly once", async () => {
      const { incidentId, stoppedAt, deliveredAt } = await completeIncident();
      const initial =
        await client.sessionMeshAvoidanceIncident.findUniqueOrThrow({
          where: { id: incidentId },
        });
      await usage(stoppedAt, 1, 0, workAgent);
      const pending =
        await client.sessionMeshAvoidanceIncident.findUniqueOrThrow({
          where: { id: incidentId },
        });
      expect(pending.usageGeneration).toBe(initial.usageGeneration);
      const token = randomUUID();
      await client.sessionMeshAvoidanceIncident.update({
        select: { id: true },
        where: { id: incidentId },
        data: {
          usageClaimToken: token,
          usageClaimGeneration: initial.usageGeneration,
          usageClaimedUntil: new Date(Date.now() + 300_000),
        },
      });
      await usage(new Date(stoppedAt.getTime() + 1), 1, 0, workAgent);
      await usage(new Date(stoppedAt.getTime() + 2), 1, 0, workAgent);
      const invalidated =
        await client.sessionMeshAvoidanceIncident.findUniqueOrThrow({
          where: { id: incidentId },
        });
      expect(invalidated.usageGeneration).toBe(initial.usageGeneration + 1n);
      expect(
        (
          await client.sessionMeshAvoidanceIncident.updateMany({
            where: {
              id: incidentId,
              organizationId: context.organizationId,
              usageClaimToken: token,
              usageGeneration: initial.usageGeneration,
            },
            data: { usageDirty: false, measuredTokens: 1 },
          })
        ).count
      ).toBe(0);
      await client.sessionMeshAvoidanceIncident.update({
        select: { id: true },
        where: { id: incidentId },
        data: { usageClaimGeneration: invalidated.usageGeneration },
      });
      await usage(deliveredAt, 1, 0, workAgent);
      expect(
        (
          await client.sessionMeshAvoidanceIncident.findUniqueOrThrow({
            where: { id: incidentId },
          })
        ).usageGeneration
      ).toBe(invalidated.usageGeneration);
    });

    it("binds a late-resolved completing session before allocating so usage landing mid-read invalidates the claim", async () => {
      allocationHook.afterRead = undefined;
      const { incidentId, stoppedAt } = await completeIncident();
      await client.sessionMeshAvoidanceIncident.update({
        select: { id: true },
        where: { id: incidentId },
        data: { completingSessionId: null },
      });
      const initial =
        await client.sessionMeshAvoidanceIncident.findUniqueOrThrow({
          where: { id: incidentId },
        });
      await usage(stoppedAt, 120_000, 2.4, workAgent);
      let inserted = false;
      allocationHook.afterRead = async () => {
        allocationHook.afterRead = undefined;
        await usage(new Date(stoppedAt.getTime() + 1), 60_000, 1.2, workAgent);
        inserted = true;
      };
      await sessionMeshImpactMaintenance.run();
      await sessionMeshAvoidanceUsage.drain(Date.now() + 40_000);
      const incident =
        await client.sessionMeshAvoidanceIncident.findUniqueOrThrow({
          where: { id: incidentId },
        });
      expect(inserted).toBe(true);
      expect(incident.completingSessionId).toBe(sessionId);
      expect(incident.usageGeneration).toBe(initial.usageGeneration + 1n);
    });

    it("invalidates a warm estimate for late usage, preserves missing pricing, and reconciles later price enrichment", async () => {
      const { stoppedAt } = await completeIncident();
      await usage(new Date(stoppedAt.getTime() + 1), 120_000, 2.4, workAgent);
      await sessionMeshImpactMaintenance.run();
      await sessionMeshAvoidanceUsage.drain(Date.now() + 40_000);
      expect((await read()).metrics.estimatedAvoidedCostUsd.value).toBe(2.4);
      const late = await usage(
        new Date(stoppedAt.getTime() + 2),
        10_000,
        null,
        workAgent
      );
      const dirty = await read(false);
      expect(dirty.stale).toBe(true);
      expect(dirty.metrics.estimatedAvoidedCostUsd.value).toBe(2.4);
      await sessionMeshImpactMaintenance.run();
      await sessionMeshAvoidanceUsage.drain(Date.now() + 40_000);
      const incomplete = await read();
      expect(incomplete.metrics.estimatedAvoidedTokens.value).toBe(130_000);
      expect(incomplete.metrics.estimatedAvoidedCostUsd.value).toBeNull();
      expect(
        incomplete.metrics.estimatedAvoidedCostUsd.completeObservations
      ).toBe(0);
      await client.agentSessionTokenEvent.update({
        select: { id: true },
        where: { id: late.id },
        data: { estimatedCost: 0.2 },
      });
      await sessionMeshImpactMaintenance.run();
      await sessionMeshAvoidanceUsage.drain(Date.now() + 40_000);
      expect((await read()).metrics.estimatedAvoidedCostUsd.value).toBe(2.6);
    });

    it("keeps explicit measured zero distinct from missing usage and cannot read another tenant's facts", async () => {
      const { stoppedAt } = await completeIncident();
      await sessionMeshImpactMaintenance.run();
      await sessionMeshAvoidanceUsage.drain(Date.now() + 40_000);
      expect((await read()).metrics.estimatedAvoidedCostUsd.value).toBeNull();
      await usage(new Date(stoppedAt.getTime() + 1), 120_000, 0, workAgent);
      await sessionMeshImpactMaintenance.run();
      await sessionMeshAvoidanceUsage.drain(Date.now() + 40_000);
      expect((await read()).metrics.estimatedAvoidedCostUsd.value).toBe(0);
      const unrelated = await sessionMeshImpactService.read(
        randomUUID(),
        window
      );
      expect(unrelated.metrics.messages.value).toBeNull();
    });

    it("uses exact partial-hour edges once, including both stated window endpoints", async () => {
      const from = new Date("2026-11-23T10:15:00.000Z");
      const to = new Date("2026-11-23T12:00:00.000Z");
      for (const text of [
        "10:14:59.999",
        "10:15:00.000",
        "10:59:59.999",
        "11:00:00.000",
        "11:59:59.999",
        "12:00:00.000",
        "12:00:00.001",
      ]) {
        await publish(new Date(`2026-11-23T${text}Z`));
      }
      await sessionMeshImpactRollup.run(Date.now() + 5000);
      const rows = await client.$queryRaw<{ metric: string; value: number }[]>(
        meshImpactSummaryQuery(context.organizationId, from, to)
      );
      expect(rows.find((row) => row.metric === "messages")?.value).toBe(5);
      const edgeOnly = await client.$queryRaw<
        { metric: string; value: number }[]
      >(meshImpactSummaryQuery(context.organizationId, from, from));
      expect(edgeOnly.find((row) => row.metric === "messages")?.value).toBe(1);
    });
  }
);

async function read(apply = true) {
  if (apply) {
    await sessionMeshImpactRollup.run(Date.now() + 5000);
  }
  return sessionMeshImpactService.read(context.organizationId, window);
}

function publish(createdAt = now) {
  return client.sessionMeshMessage.create({
    data: {
      id: randomUUID(),
      organizationId: context.organizationId,
      authorUserId: context.userId,
      authorAgentId: actorB,
      idempotencyKey: randomUUID(),
      kind: "discovery",
      repository,
      revision: "head",
      summary: "Shared-task intervention evidence",
      expiresAt: window.to,
      createdAt,
    },
  });
}

function deliver(
  messageId: string,
  agentId: string,
  relevance: Prisma.InputJsonValue
) {
  return client.sessionMeshDelivery.create({
    data: {
      organizationId: context.organizationId,
      messageId,
      recipientUserId: context.userId,
      recipientAgentId: agentId,
      relevance,
      queuedAt: now,
      deliveredAt: now,
    },
  });
}

function feedback(messageId: string, minutes: number, createdAt: Date) {
  return client.sessionMeshMetricEvent.create({
    data: {
      organizationId: context.organizationId,
      userId: context.userId,
      agentId: actorA,
      messageId,
      eventType: "conflict_resolved",
      idempotencyKey: randomUUID(),
      metadata: { estimatedTimeSavedMinutes: minutes },
      createdAt,
    },
  });
}

async function completeIncident() {
  const message = await publish();
  await deliver(message.id, actorA, { pathOverlap: ["src/shared.ts"] });
  const input = {
    action: SessionMeshAvoidanceAction.Stop,
    agentId: actorA,
    completingAgentId: actorB,
    messageId: message.id,
    workScope,
    evidence: "Stopped the duplicate task after reading this intervention.",
  };
  const result = await sessionMeshAvoidanceService.record(
    context.organizationId,
    context.userId,
    input
  );
  if (!result.ok) {
    throw new Error("Expected a recorded stop");
  }
  const duplicate = await sessionMeshAvoidanceService.record(
    context.organizationId,
    context.userId,
    input
  );
  if (!duplicate.ok || duplicate.value.id !== result.value.id) {
    throw new Error("A replay must return the original incident");
  }
  const incident = await client.sessionMeshAvoidanceIncident.findUniqueOrThrow({
    where: { id: result.value.id },
  });
  const deliveredAt = new Date(incident.stoppedAt.getTime() + 30_000);
  const outcome = await publish(deliveredAt);
  await client.agentSessionOperationEvidence.create({
    select: { id: true },
    data: {
      organizationId: context.organizationId,
      agentSessionId: sessionId,
      claimKey: `implementation:${repository}:${workScope}`,
      agentId: workAgent,
      targetArtifactId: branchId,
      relationshipKind: AttributionRelationshipKind.Implementation,
      outcome: OperationEvidenceOutcome.Committed,
      operationKind: OperationKind.Unsupported,
      source: OperationSource.Repository,
      anchors: { repositoryOutput: { repository, headRef: workScope } },
      extractorVersion: 0,
      policyVersion: 1,
    },
  });
  await client.agentSessionActivitySegment.create({
    select: { id: true },
    data: {
      agentSessionId: sessionId,
      phase: ACTIVITY_PHASE.Implement,
      startMs: BigInt(incident.stoppedAt.getTime()),
      endMs: BigInt(deliveredAt.getTime()),
      confidence: 1,
      evidenceLayers: [],
      classifierVersion: 1,
      workItemRef: workScope,
      subagentId: workAgent,
    },
  });
  const completed = await sessionMeshAvoidanceService.record(
    context.organizationId,
    context.userId,
    {
      action: SessionMeshAvoidanceAction.Complete,
      agentId: actorB,
      incidentId: incident.id,
      completingSessionId: sessionId,
      outcomeMessageId: outcome.id,
      evidence:
        "Delivered the same scoped shared task; unrelated subagents excluded.",
      estimatedConflictsPrevented: 1,
    }
  );
  if (!completed.ok) {
    throw new Error("Expected an accepted completion outcome");
  }
  return {
    incidentId: incident.id,
    stoppedAt: incident.stoppedAt,
    deliveredAt,
  };
}

function usage(
  eventCreatedAt: Date,
  tokens: number,
  cost: number | null,
  agentExternalId: string
) {
  const eventId = randomUUID();
  return client.agentSessionTokenEvent.create({
    data: {
      agentSessionId: sessionId,
      externalEventId: eventId,
      sourceIdentity: {
        availability: TokenSourceIdentityAvailability.Available,
        scheme: "mesh-impact-proof",
        sourceRecordIds: [eventId],
      },
      agentExternalId,
      model: "measured-model",
      inputTokens: BigInt(tokens),
      estimatedCost: cost,
      eventCreatedAt,
    },
  });
}
