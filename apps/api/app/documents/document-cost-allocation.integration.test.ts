import { randomUUID } from "node:crypto";
import { ACTIVITY_PHASE } from "@repo/api/src/types/activity-phase";
import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import {
  AttributionRelationshipKind,
  OperationEvidenceOutcome,
  OperationKind,
  OperationSource,
} from "@repo/api/src/types/attribution-evidence";
import { BranchStatus } from "@repo/api/src/types/branch";
import { DocumentStatus, DocumentType } from "@repo/api/src/types/document";
import { ArtifactRefRelation } from "@repo/api/src/types/session-artifact-link";
import {
  TokenCostCompleteness,
  TokenSourceIdentityAvailability,
} from "@repo/api/src/types/token-cost-provenance";
import { Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { ReconciliationFailureKind } from "@repo/lib/allocation/allocation-contract";
import { emitTelemetryMetric } from "@repo/observability/telemetry/metrics";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createCommittedTestOrganizationTracker,
  createTestSessionDetail,
  createTestUser,
  type TestSessionCostColumns,
} from "@/__tests__/utils/db-helpers";
import { persistSessionAllocationProjection } from "@/app/agent-sessions/service/attribution/session-allocation-projection";
import { ALLOCATION_RECONCILIATION_FAILED_METRIC } from "@/app/agent-sessions/service/attribution/session-allocation-service";
import { documentCostService } from "./document-cost-service";
import { documentSummaryService } from "./document-summary-service";

vi.mock("@repo/observability/telemetry/metrics", () => ({
  emitTelemetryMetric: vi.fn(),
}));
vi.mock("@/lib/attribution-evidence-policy-feature", () => ({
  isAttributionEvidenceEnabledForOrganization: vi.fn(async () => true),
  evaluateAttributionEvidenceForOrganization: vi.fn(async () => true),
  isAttributionEvidenceReadOnForOrganization: vi.fn(() => true),
}));

const tracker = createCommittedTestOrganizationTracker();
const MODEL = "claude-sonnet-4-20250514";
const START = Date.parse("2026-10-16T12:00:00.000Z");
const NOW = new Date("2026-10-17T00:00:00.000Z");
const SECOND = 1000;
const DOCUMENT_TYPES = [
  DocumentType.Prd,
  DocumentType.ImplementationPlan,
  DocumentType.Feature,
];

describe.skipIf(!keys().DATABASE_URL)("ISS-12711 Documents allocation", () => {
  afterEach(async () => {
    vi.useRealTimers();
    await tracker.cleanup();
  });

  it("charges a plan its kernel share, not the session, and leaves a read-only document unknown", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const fixture = await seed();
    await tokenEvents(fixture, [
      { id: "in-plan", atSeconds: 10, input: 1000n, cost: "0.003000" },
      { id: "in-implement", atSeconds: 150, input: 3000n, cost: "0.009000" },
      { id: "unsegmented", atSeconds: 250, input: 1000n, cost: "0.003000" },
    ]);

    await materialize(fixture);
    const result = await documentCostService.read(fixture.organizationId, {
      artifactIds: [fixture.planId, fixture.revisedId, fixture.readOnlyId],
    });

    expect(costs(result.artifacts)).toEqual(
      new Map([
        [fixture.planId, 0.003_75],
        [fixture.revisedId, 0],
        [fixture.readOnlyId, undefined],
      ])
    );
  });

  it("allocates the per-event cost sum, not the session's stored cost", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const fixture = await seed({ estimatedCost: 99 });
    await tokenEvents(fixture, [
      { id: "in-plan", atSeconds: 10, input: 1000n, cost: "0.003000" },
      { id: "in-implement", atSeconds: 150, input: 3000n, cost: "0.009000" },
      { id: "unsegmented", atSeconds: 250, input: 1000n, cost: "0.003000" },
    ]);

    await materialize(fixture);
    const result = await documentCostService.read(fixture.organizationId, {
      artifactIds: [fixture.planId],
    });

    expect(costs(result.artifacts)).toEqual(
      new Map([[fixture.planId, 0.003_75]])
    );
  });

  it("counts only the created document as produced, not a revised or evidence-less one", async () => {
    const fixture = await seed();

    const summary = await documentSummaryService.summarizeScope(
      {
        organizationId: fixture.organizationId,
        types: DOCUMENT_TYPES,
        artifactIds: [fixture.planId, fixture.revisedId, fixture.legacyId],
      },
      fixture.userId
    );

    expect(summary.ok && summary.value.total).toBe(3);
    expect(summary.ok && summary.value.producedByAgentSessions).toBe(1);
  });

  it("leaves a document whose session links lack evidence unmeasured, not $0", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const fixture = await seed();
    await tokenEvents(fixture, [
      { id: "in-plan", atSeconds: 10, input: 1000n, cost: "0.003000" },
    ]);

    await materialize(fixture);
    const result = await documentCostService.read(fixture.organizationId, {
      artifactIds: [fixture.legacyId],
    });

    expect(result.artifacts).toEqual([
      expect.not.objectContaining({ totalEstimatedCost: expect.anything() }),
    ]);
  });

  it("measures a written document another session only read", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const fixture = await seed();
    await tokenEvents(fixture, [
      { id: "in-plan", atSeconds: 10, input: 1000n, cost: "0.003000" },
    ]);
    const readerSessionId = await createTestSessionDetail({
      organizationId: fixture.organizationId,
      userId: fixture.userId,
      label: "documents-allocation-reader",
    });
    await withDb((db) =>
      db.agentSessionOperationEvidence.create({
        data: {
          organizationId: fixture.organizationId,
          agentSessionId: readerSessionId,
          claimKey: "claude:toolu_reader_read",
          targetArtifactId: fixture.planId,
          relationshipKind: AttributionRelationshipKind.Usage,
          outcome: OperationEvidenceOutcome.Committed,
          operationKind: OperationKind.Read,
          source: OperationSource.Mcp,
          invokedAt: NOW,
          extractorVersion: 1,
          policyVersion: 1,
        },
        select: { id: true },
      })
    );

    await materialize(fixture);
    const result = await documentCostService.read(fixture.organizationId, {
      artifactIds: [fixture.planId],
    });

    expect(costs(result.artifacts).get(fixture.planId)).toBe(0.003);
  });

  it("renders no number for a session whose allocation fails, and reports it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const fixture = await seed();
    await tokenEvents(fixture, [
      { id: "first", atSeconds: 10, input: 1000n, cost: "0.003000" },
      {
        id: "copy",
        atSeconds: 20,
        input: 1000n,
        cost: "0.003000",
        source: "first",
      },
    ]);

    await materializeRefused(fixture);
    await materializeRefused(fixture);
    const result = await documentCostService.read(fixture.organizationId, {
      artifactIds: [fixture.planId],
    });

    expect(result.artifacts[0]).not.toHaveProperty("totalEstimatedCost");
    expect(
      vi
        .mocked(emitTelemetryMetric)
        .mock.calls.filter(
          ([event]) =>
            event.metric === ALLOCATION_RECONCILIATION_FAILED_METRIC &&
            Reflect.get(event, "agentSessionId") === fixture.agentSessionId
        )
    ).toEqual([
      [
        expect.objectContaining({
          organizationId: fixture.organizationId,
          failureKind: ReconciliationFailureKind.DuplicateSource,
        }),
      ],
    ]);
  });

  it("withholds a whole session whose event price is impossible, on every day", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const fixture = await seed();
    await tokenEvents(fixture, [
      { id: "priced", atSeconds: 10, input: 1000n, cost: "0.003000" },
      { id: "impossible", atSeconds: 150, input: 1000n, cost: "-0.001000" },
    ]);

    await materializeRefused(fixture);
    const result = await documentCostService.read(fixture.organizationId, {
      artifactIds: [fixture.planId],
    });

    expect(result.artifacts[0]).not.toHaveProperty("totalEstimatedCost");
    expect(result.artifacts[0].trendline).toEqual(new Array(14).fill(null));
  });

  it("does not let a session copy with no synced events blank a document it wrote", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const fixture = await seed();
    await tokenEvents(fixture, [
      { id: "in-plan", atSeconds: 10, input: 1000n, cost: "0.003000" },
    ]);
    const copyId = await createTestSessionDetail({
      organizationId: fixture.organizationId,
      userId: fixture.userId,
      label: "documents-allocation-copy",
    });
    await withDb(async (db) => {
      const own = await db.sessionDetail.findUniqueOrThrow({
        where: { artifactId: fixture.agentSessionId },
        select: { harness: true, externalSessionId: true },
      });
      await db.sessionDetail.update({
        where: { artifactId: copyId },
        data: { ...own, inputTokens: 1000n },
        select: { artifactId: true },
      });
    });

    await materialize(fixture);
    const result = await documentCostService.read(fixture.organizationId, {
      artifactIds: [fixture.planId],
    });

    expect(costs(result.artifacts).get(fixture.planId)).toBe(0.003);
  });
});

type Fixture = {
  organizationId: string;
  userId: string;
  agentSessionId: string;
  planId: string;
  revisedId: string;
  readOnlyId: string;
  legacyId: string;
};

async function seed(cost?: TestSessionCostColumns): Promise<Fixture> {
  const organizationId = await tracker.create();
  const user = await createTestUser(organizationId);
  const agentSessionId = await createTestSessionDetail({
    cost,
    organizationId,
    userId: user.id,
    label: "documents-allocation",
  });
  const ids = await withDb(async (db) => {
    const document = async (name: string) =>
      (
        await db.artifact.create({
          data: {
            organizationId,
            name,
            type: ArtifactType.Document,
            subtype: DocumentType.Prd,
            status: DocumentStatus.Draft,
            createdById: user.id,
          },
          select: { id: true },
        })
      ).id;
    const branch = await db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.Branch,
        name: "branch-feat-x",
        status: BranchStatus.Open,
        createdById: user.id,
      },
      select: { id: true },
    });
    return {
      planId: await document("Plan"),
      revisedId: await document("Revised"),
      readOnlyId: await document("Read only"),
      legacyId: await document("Legacy"),
      branchId: branch.id,
    };
  });
  const evidence = (
    claimKey: string,
    targetArtifactId: string,
    relationshipKind: AttributionRelationshipKind,
    operationKind: OperationKind,
    atSeconds: number
  ) => ({
    organizationId,
    agentSessionId,
    claimKey,
    targetArtifactId,
    relationshipKind,
    outcome: OperationEvidenceOutcome.Committed,
    receiptId:
      relationshipKind === AttributionRelationshipKind.Usage
        ? null
        : randomUUID(),
    operationKind,
    source: OperationSource.Mcp,
    invokedAt: new Date(START + atSeconds * SECOND),
    extractorVersion: 1,
    policyVersion: 1,
  });
  await withDb(async (db) => {
    await db.agentSessionOperationEvidence.createMany({
      data: [
        evidence(
          "claude:toolu_create",
          ids.planId,
          AttributionRelationshipKind.Creation,
          OperationKind.Create,
          50
        ),
        evidence(
          "claude:toolu_revise",
          ids.revisedId,
          AttributionRelationshipKind.Revision,
          OperationKind.UpdateFields,
          260
        ),
        evidence(
          "claude:toolu_read",
          ids.readOnlyId,
          AttributionRelationshipKind.Usage,
          OperationKind.Read,
          270
        ),
        {
          ...evidence(
            "implementation:acme/app:feat/x",
            ids.branchId,
            AttributionRelationshipKind.Implementation,
            OperationKind.Unsupported,
            150
          ),
          source: OperationSource.Repository,
          receiptId: null,
          anchors: {
            repositoryOutput: { repository: "acme/app", headRef: "feat/x" },
          },
          extractorVersion: 0,
        },
      ],
    });
    await db.artifactLink.createMany({
      data: [ids.readOnlyId, ids.legacyId].map((targetId) => ({
        organizationId,
        sourceId: agentSessionId,
        targetId,
        linkType: LinkType.RelatesTo,
        metadata: { relation: ArtifactRefRelation.Created },
      })),
    });
    await db.agentSessionActivitySegment.createMany({
      data: [
        segmentRow(agentSessionId, ACTIVITY_PHASE.Plan, 0, 100, null),
        segmentRow(
          agentSessionId,
          ACTIVITY_PHASE.Implement,
          100,
          200,
          "feat/x"
        ),
      ],
    });
  });
  return { organizationId, userId: user.id, agentSessionId, ...ids };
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
  fixture: Fixture,
  events: {
    id: string;
    atSeconds: number;
    input: bigint;
    cost: string;
    source?: string;
  }[]
): Promise<void> {
  await withDb(async (db) => {
    await db.agentSessionTokenEvent.createMany({
      data: events.map((event) => ({
        agentSessionId: fixture.agentSessionId,
        externalEventId: event.id,
        model: MODEL,
        inputTokens: event.input,
        estimatedCost: new Prisma.Decimal(event.cost),
        costCompleteness: TokenCostCompleteness.Complete,
        sourceIdentity: {
          availability: TokenSourceIdentityAvailability.Available,
          scheme: "test",
          sourceRecordIds: [event.source ?? event.id],
        },
        eventCreatedAt: new Date(START + event.atSeconds * SECOND),
      })),
    });
    await db.sessionDetail.update({
      where: { artifactId: fixture.agentSessionId },
      data: {
        inputTokens: events.reduce((sum, event) => sum + event.input, 0n),
        outputTokens: 0n,
        cacheReadTokens: 0n,
        cacheWriteTokens: 0n,
      },
      select: { artifactId: true },
    });
  });
}

function costs(
  artifacts: { artifactId: string; totalEstimatedCost?: number }[]
): Map<string, number | undefined> {
  return new Map(
    artifacts.map((artifact) => [
      artifact.artifactId,
      artifact.totalEstimatedCost === undefined
        ? undefined
        : Number(artifact.totalEstimatedCost.toFixed(9)),
    ])
  );
}

async function materialize(fixture: Fixture) {
  const outcome = await persistSessionAllocationProjection({
    organizationId: fixture.organizationId,
    agentSessionId: fixture.agentSessionId,
    implementationPending: false,
  });
  if (!outcome.stored) {
    throw new Error(`fixture stored no allocation: ${outcome.skip}`);
  }
  return outcome;
}

async function materializeRefused(fixture: Fixture) {
  const outcome = await persistSessionAllocationProjection({
    organizationId: fixture.organizationId,
    agentSessionId: fixture.agentSessionId,
    implementationPending: false,
  });
  if (outcome.stored) {
    throw new Error("fixture stored an allocation the policy should refuse");
  }
  return outcome;
}
