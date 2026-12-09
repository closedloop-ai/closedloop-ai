import { randomUUID } from "node:crypto";
import { ACTIVITY_PHASE } from "@repo/api/src/types/activity-phase";
import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import {
  ATTRIBUTION_CONTRACT_VERSION,
  AttributionRelationshipKind,
  OperationEvidenceOutcome,
  OperationKind,
  OperationSource,
} from "@repo/api/src/types/attribution-evidence";
import { BranchStatus } from "@repo/api/src/types/branch";
import { DocumentStatus, DocumentType } from "@repo/api/src/types/document";
import type { DocumentSessionsResponse } from "@repo/api/src/types/document-sessions";
import { ArtifactRefRelation } from "@repo/api/src/types/session-artifact-link";
import {
  TokenCostCompleteness,
  TokenSourceIdentityAvailability,
} from "@repo/api/src/types/token-cost-provenance";
import { Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createCommittedTestOrganizationTracker,
  createTestSessionDetail,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { persistSessionAllocationProjection } from "@/app/agent-sessions/service/attribution/session-allocation-projection";
import { listRelatedSessionsForArtifacts } from "@/app/agent-sessions/service/related-sessions";
import { documentCostService } from "./document-cost-service";
import { documentSessionsService } from "./document-sessions-service";

const flag = vi.hoisted(() => ({ offOrganizationIds: new Set<string>() }));

vi.mock("@repo/observability/telemetry/metrics", () => ({
  emitTelemetryMetric: vi.fn(),
}));
vi.mock("@/lib/attribution-evidence-policy-feature", () => ({
  isAttributionEvidenceEnabledForOrganization: vi.fn(
    async (organizationId: string) =>
      !flag.offOrganizationIds.has(organizationId)
  ),
  evaluateAttributionEvidenceForOrganization: vi.fn(
    async (organizationId: string) =>
      !flag.offOrganizationIds.has(organizationId)
  ),
  isAttributionEvidenceReadOnForOrganization: vi.fn(
    (organizationId: string) => !flag.offOrganizationIds.has(organizationId)
  ),
}));

const tracker = createCommittedTestOrganizationTracker();
const MODEL = "claude-sonnet-4-20250514";
const START = Date.parse("2026-10-16T12:00:00.000Z");
const NOW = new Date("2026-10-17T00:00:00.000Z");
const SECOND = 1000;

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-12863 document Sessions tab cost",
  () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(NOW);
    });

    afterEach(async () => {
      vi.useRealTimers();
      flag.offOrganizationIds.clear();
      await tracker.cleanup();
    });

    it("charges a writer its proportional share on each document it wrote, and a commenter zero", async () => {
      const fixture = await seed();
      await tokenEvents(fixture.writerId, [
        { id: "in-plan", atSeconds: 10, input: 1000n, cost: "0.003000" },
        { id: "in-implement", atSeconds: 150, input: 3000n, cost: "0.009000" },
        { id: "unsegmented", atSeconds: 250, input: 1000n, cost: "0.003000" },
      ]);
      const commenterId = await session(fixture, "commenter", 0.5);
      await evidence(fixture, commenterId, fixture.planId, {
        claimKey: "claude:toolu_comment",
        relationshipKind: AttributionRelationshipKind.CommentReview,
        operationKind: OperationKind.Comment,
        atSeconds: 280,
      });

      const plan = await tab(fixture.organizationId, fixture.planId);
      const revised = await tab(fixture.organizationId, fixture.revisedId);

      expect(rows(plan)).toEqual(
        new Map([
          [fixture.writerId, [0.015, 0.003_75]],
          [commenterId, [0.5, 0]],
        ])
      );
      expect(rows(revised)).toEqual(new Map([[fixture.writerId, [0.015, 0]]]));
      expect(plan?.attributionContractVersion).toBe(
        ATTRIBUTION_CONTRACT_VERSION
      );
      const card = await documentCostService.read(fixture.organizationId, {
        artifactIds: [fixture.planId],
      });
      expect(rounded(plan?.detail.attributedCostUsd)).toBe(
        rounded(card.artifacts[0]?.totalEstimatedCost)
      );
      expect(rounded(plan?.detail.attributedCostUsd)).toBe(0.003_75);
    });

    it("charges a partly unpriced writer its priced part, never the session's whole cost", async () => {
      const fixture = await seed();
      await tokenEvents(fixture.writerId, [
        { id: "priced", atSeconds: 10, input: 1000n, cost: "0.003000" },
        { id: "unpriced", atSeconds: 20, input: 1000n, cost: null },
      ]);

      const plan = await tab(fixture.organizationId, fixture.planId);

      expect(rows(plan)).toEqual(new Map([[fixture.writerId, [0.015, 0.003]]]));
      expect(plan?.detail.attributedCostUsd).toBe(0.003);
    });

    it("shows a wholly unpriced writer and the document total as unknown", async () => {
      const fixture = await seed();
      await tokenEvents(fixture.writerId, [
        { id: "unpriced", atSeconds: 20, input: 1000n, cost: null },
      ]);

      const plan = await tab(fixture.organizationId, fixture.planId);

      expect(rows(plan)).toEqual(new Map([[fixture.writerId, [0.015, null]]]));
      expect(plan?.detail.attributedCostUsd).toBeNull();
    });

    it("leaves a document no session wrote with an unknown total", async () => {
      const fixture = await seed();
      const commentedId = await withDb(
        async (db) =>
          (
            await db.artifact.create({
              data: {
                organizationId: fixture.organizationId,
                name: "Commented",
                type: ArtifactType.Document,
                subtype: DocumentType.Prd,
                status: DocumentStatus.Draft,
                createdById: fixture.userId,
              },
              select: { id: true },
            })
          ).id
      );
      const commenterId = await session(fixture, "commenter", 0.5);
      await evidence(fixture, commenterId, commentedId, {
        claimKey: "claude:toolu_comment",
        relationshipKind: AttributionRelationshipKind.CommentReview,
        operationKind: OperationKind.Comment,
        atSeconds: 280,
      });

      const commented = await tab(fixture.organizationId, commentedId);

      expect(rows(commented)).toEqual(new Map([[commenterId, [0.5, 0]]]));
      expect(commented?.detail.attributedCostUsd).toBeNull();
    });

    it("leaves every row and the total unknown on a document the cost card does not score", async () => {
      const fixture = await seed();
      await tokenEvents(fixture.writerId, [
        { id: "in-plan", atSeconds: 10, input: 1000n, cost: "0.003000" },
      ]);
      const templateId = await withDb(
        async (db) =>
          (
            await db.artifact.create({
              data: {
                organizationId: fixture.organizationId,
                name: "Template",
                type: ArtifactType.Document,
                subtype: DocumentType.Template,
                status: DocumentStatus.Draft,
                createdById: fixture.userId,
              },
              select: { id: true },
            })
          ).id
      );
      await evidence(fixture, fixture.writerId, templateId, {
        claimKey: "claude:toolu_template",
        relationshipKind: AttributionRelationshipKind.Creation,
        operationKind: OperationKind.Create,
        atSeconds: 270,
      });

      const template = await tab(fixture.organizationId, templateId);

      expect(rows(template)).toEqual(
        new Map([[fixture.writerId, [0.015, null]]])
      );
      expect(template?.detail.attributedCostUsd).toBeNull();
    });
    it("charges one logical session the sum of its copies' shares on one row", async () => {
      const fixture = await seed();
      await tokenEvents(fixture.writerId, [
        { id: "in-plan", atSeconds: 10, input: 1000n, cost: "0.003000" },
        { id: "in-implement", atSeconds: 150, input: 3000n, cost: "0.009000" },
        { id: "unsegmented", atSeconds: 250, input: 1000n, cost: "0.003000" },
      ]);
      const copyId = await session(fixture, "copy", 0.004);
      await withDb(async (db) => {
        const own = await db.sessionDetail.findUniqueOrThrow({
          where: { artifactId: fixture.writerId },
          select: { harness: true, externalSessionId: true },
        });
        await db.sessionDetail.update({
          where: { artifactId: copyId },
          data: own,
          select: { artifactId: true },
        });
      });
      await tokenEvents(copyId, [
        { id: "copy-in-plan", atSeconds: 20, input: 1000n, cost: "0.004000" },
      ]);
      await materialize(fixture.writerId);
      const single = await documentSessionsService.readSessions(
        fixture.organizationId,
        fixture.planId
      );
      const card = await documentCostService.read(fixture.organizationId, {
        artifactIds: [fixture.planId],
      });

      expect(single?.detail.sessions).toHaveLength(1);
      expect(rounded(single?.detail.sessions[0]?.evenSplitCostUsd)).toBe(
        rounded(card.artifacts[0]?.totalEstimatedCost)
      );
      expect(
        rounded(single?.detail.sessions[0]?.evenSplitCostUsd)
      ).toBeGreaterThan(0.003_75);
    });

    it("charges a logical session its stored copy's share when another copy holds no allocation", async () => {
      const fixture = await seed();
      await tokenEvents(fixture.writerId, [
        { id: "in-plan", atSeconds: 10, input: 1000n, cost: "0.003000" },
        { id: "in-implement", atSeconds: 150, input: 3000n, cost: "0.009000" },
        { id: "unsegmented", atSeconds: 250, input: 1000n, cost: "0.003000" },
      ]);
      const copyId = await session(fixture, "copy", 0.004);
      await withDb(async (db) => {
        const own = await db.sessionDetail.findUniqueOrThrow({
          where: { artifactId: fixture.writerId },
          select: { harness: true, externalSessionId: true },
        });
        await db.sessionDetail.update({
          where: { artifactId: copyId },
          data: own,
          select: { artifactId: true },
        });
      });
      await tokenEvents(
        copyId,
        [{ id: "copy-in-plan", atSeconds: 20, input: 1000n, cost: "0.004000" }],
        { materialize: false }
      );

      const single = await tab(fixture.organizationId, fixture.planId);
      const card = await documentCostService.read(fixture.organizationId, {
        artifactIds: [fixture.planId],
      });

      expect(single?.detail.sessions).toHaveLength(1);
      expect(rounded(single?.detail.sessions[0]?.evenSplitCostUsd)).toBe(
        0.003_75
      );
      expect(rounded(single?.detail.attributedCostUsd)).toBe(
        rounded(card.artifacts[0]?.totalEstimatedCost)
      );
    });

    it("credits a document's sessions by receipt only, on the tab and on Related Sessions", async () => {
      const fixture = await seed();
      const backfilledId = await session(fixture, "backfilled", 0.5);
      await evidence(fixture, backfilledId, fixture.planId, {
        claimKey: "historical:plan-version",
        relationshipKind: AttributionRelationshipKind.Revision,
        operationKind: OperationKind.CreateVersion,
        atSeconds: 120,
        source: OperationSource.HistoricalRecord,
        receiptId: null,
      });
      await evidence(fixture, backfilledId, fixture.branchId, {
        claimKey: "historical:branch",
        relationshipKind: AttributionRelationshipKind.Implementation,
        operationKind: OperationKind.Unsupported,
        atSeconds: 125,
        source: OperationSource.HistoricalRecord,
        receiptId: null,
      });
      await tokenEvents(fixture.writerId, [
        { id: "in-plan", atSeconds: 10, input: 1000n, cost: "0.003000" },
        { id: "in-implement", atSeconds: 150, input: 3000n, cost: "0.009000" },
        { id: "unsegmented", atSeconds: 250, input: 1000n, cost: "0.003000" },
      ]);
      await tokenEvents(backfilledId, [
        { id: "backfilled", atSeconds: 110, input: 1000n, cost: "0.200000" },
      ]);

      const plan = await tab(fixture.organizationId, fixture.planId);
      const card = await documentCostService.read(fixture.organizationId, {
        artifactIds: [fixture.planId],
      });
      const related = await listRelatedSessionsForArtifacts(
        fixture.organizationId,
        [fixture.planId, fixture.branchId]
      );

      expect((plan?.detail.sessions ?? []).map((row) => row.sessionId)).toEqual(
        [fixture.writerId]
      );
      expect(rounded(plan?.detail.attributedCostUsd)).toBe(0.003_75);
      expect(rounded(card.artifacts[0]?.totalEstimatedCost)).toBe(0.003_75);
      for (const targetId of [fixture.planId, fixture.branchId]) {
        expect(
          (related[targetId]?.items ?? []).map((item) => item.sessionArtifactId)
        ).toEqual([fixture.writerId]);
      }
    });

    it("keeps whole-session cost and names no contract with the flag off", async () => {
      const fixture = await seed();
      flag.offOrganizationIds.add(fixture.organizationId);
      await tokenEvents(fixture.writerId, [
        { id: "in-plan", atSeconds: 10, input: 1000n, cost: "0.003000" },
      ]);
      await withDb((db) =>
        db.artifactLink.create({
          data: {
            organizationId: fixture.organizationId,
            sourceId: fixture.writerId,
            targetId: fixture.planId,
            linkType: LinkType.RelatesTo,
            metadata: { relation: ArtifactRefRelation.Created },
          },
          select: { id: true },
        })
      );

      const plan = await tab(fixture.organizationId, fixture.planId);

      expect(rows(plan)).toEqual(new Map([[fixture.writerId, [0.015, 0.015]]]));
      expect(plan?.detail.attributedCostUsd).toBe(0.015);
      expect(plan).not.toHaveProperty("attributionContractVersion");
    });
  }
);

type Fixture = {
  organizationId: string;
  userId: string;
  writerId: string;
  planId: string;
  revisedId: string;
  branchId: string;
};

function tab(organizationId: string, documentId: string) {
  return documentSessionsService.readSessions(organizationId, documentId);
}

function rows(response: DocumentSessionsResponse | null | undefined) {
  return new Map(
    (response?.detail.sessions ?? []).map((row) => [
      row.sessionId,
      [rounded(row.estimatedCostUsd), rounded(row.evenSplitCostUsd)],
    ])
  );
}

function rounded(value: number | null | undefined) {
  return typeof value === "number" ? Number(value.toFixed(9)) : value;
}

function session(fixture: Fixture, label: string, estimatedCost: number) {
  return createTestSessionDetail({
    cost: { estimatedCost },
    organizationId: fixture.organizationId,
    userId: fixture.userId,
    label: `document-sessions-cost-${label}`,
  });
}

async function seed(): Promise<Fixture> {
  const organizationId = await tracker.create();
  const user = await createTestUser(organizationId);
  const base = {
    organizationId,
    userId: user.id,
    planId: "",
    revisedId: "",
    branchId: "",
  };
  const writerId = await session({ ...base, writerId: "" }, "writer", 0.015);
  const ids = await withDb(async (db) => {
    const artifact = async (
      name: string,
      type: ArtifactType,
      subtype: DocumentType | null,
      status: string
    ) =>
      (
        await db.artifact.create({
          data: {
            organizationId,
            name,
            type,
            subtype,
            status,
            createdById: user.id,
          },
          select: { id: true },
        })
      ).id;
    return {
      planId: await artifact(
        "Plan",
        ArtifactType.Document,
        DocumentType.Prd,
        DocumentStatus.Draft
      ),
      revisedId: await artifact(
        "Revised",
        ArtifactType.Document,
        DocumentType.Prd,
        DocumentStatus.Draft
      ),
      branchId: await artifact(
        "branch-feat-x",
        ArtifactType.Branch,
        null,
        BranchStatus.Open
      ),
    };
  });
  const fixture = { ...base, writerId, ...ids };
  await evidence(fixture, writerId, ids.planId, {
    claimKey: "claude:toolu_create",
    relationshipKind: AttributionRelationshipKind.Creation,
    operationKind: OperationKind.Create,
    atSeconds: 50,
  });
  await evidence(fixture, writerId, ids.revisedId, {
    claimKey: "claude:toolu_revise",
    relationshipKind: AttributionRelationshipKind.Revision,
    operationKind: OperationKind.UpdateFields,
    atSeconds: 260,
  });
  await evidence(fixture, writerId, ids.branchId, {
    claimKey: "implementation:acme/app:feat/x",
    relationshipKind: AttributionRelationshipKind.Implementation,
    operationKind: OperationKind.Unsupported,
    atSeconds: 150,
    source: OperationSource.Repository,
    receiptId: null,
    anchors: {
      repositoryOutput: { repository: "acme/app", headRef: "feat/x" },
    },
    extractorVersion: 0,
  });
  await withDb((db) =>
    db.agentSessionActivitySegment.createMany({
      data: [
        segmentRow(writerId, ACTIVITY_PHASE.Plan, 0, 100, null),
        segmentRow(writerId, ACTIVITY_PHASE.Implement, 100, 200, "feat/x"),
      ],
    })
  );
  return fixture;
}

async function evidence(
  fixture: Pick<Fixture, "organizationId">,
  agentSessionId: string,
  targetArtifactId: string,
  operation: {
    claimKey: string;
    relationshipKind: AttributionRelationshipKind;
    operationKind: OperationKind;
    atSeconds: number;
    source?: OperationSource;
    receiptId?: string | null;
    anchors?: Prisma.InputJsonValue;
    extractorVersion?: number;
  }
) {
  const { atSeconds, ...fields } = operation;
  await withDb((db) =>
    db.agentSessionOperationEvidence.create({
      data: {
        organizationId: fixture.organizationId,
        agentSessionId,
        targetArtifactId,
        outcome: OperationEvidenceOutcome.Committed,
        receiptId: randomUUID(),
        source: OperationSource.Mcp,
        invokedAt: new Date(START + atSeconds * SECOND),
        extractorVersion: 1,
        policyVersion: 1,
        ...fields,
      },
      select: { id: true },
    })
  );
}

function segmentRow(
  agentSessionId: string,
  phase: string,
  startSeconds: number,
  endSeconds: number,
  workItemRef: string | null
) {
  return {
    agentSessionId,
    phase,
    startMs: BigInt(START + startSeconds * SECOND),
    endMs: BigInt(START + endSeconds * SECOND),
    confidence: 1,
    evidenceLayers: [],
    classifierVersion: 1,
    workItemRef,
  };
}

async function tokenEvents(
  agentSessionId: string,
  events: {
    id: string;
    atSeconds: number;
    input: bigint;
    cost: string | null;
  }[],
  options: { materialize: boolean } = { materialize: true }
): Promise<void> {
  await withDb(async (db) => {
    await db.agentSessionTokenEvent.createMany({
      data: events.map((event) => ({
        agentSessionId,
        externalEventId: event.id,
        model: MODEL,
        inputTokens: event.input,
        estimatedCost:
          event.cost === null ? null : new Prisma.Decimal(event.cost),
        costCompleteness: TokenCostCompleteness.Complete,
        sourceIdentity: {
          availability: TokenSourceIdentityAvailability.Available,
          scheme: "test",
          sourceRecordIds: [event.id],
        },
        eventCreatedAt: new Date(START + event.atSeconds * SECOND),
      })),
    });
    await db.sessionDetail.update({
      where: { artifactId: agentSessionId },
      data: {
        inputTokens: events.reduce((sum, event) => sum + event.input, 0n),
        outputTokens: 0n,
        cacheReadTokens: 0n,
        cacheWriteTokens: 0n,
      },
      select: { artifactId: true },
    });
  });
  if (options.materialize) {
    await materialize(agentSessionId);
  }
}

async function materialize(agentSessionId: string): Promise<void> {
  const { organizationId } = await withDb((db) =>
    db.sessionDetail.findUniqueOrThrow({
      where: { artifactId: agentSessionId },
      select: { organizationId: true },
    })
  );
  const outcome = await persistSessionAllocationProjection({
    organizationId,
    agentSessionId,
    implementationPending: false,
  });
  if (!outcome.stored) {
    throw new Error(`fixture stored no allocation: ${outcome.skip}`);
  }
}
