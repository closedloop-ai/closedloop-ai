import { Harness } from "@repo/api/src/types/agent-component";
import type { SyncedAgentSession } from "@repo/api/src/types/agent-session";
import {
  AttributionRelationshipKind,
  OperationEvidenceOutcome,
  OperationKind,
  OperationSource,
} from "@repo/api/src/types/attribution-evidence";
import { DocumentStatus } from "@repo/api/src/types/document";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { TokenSourceIdentityAvailability } from "@repo/api/src/types/token-cost-provenance";
import { ArtifactSubtype, ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { claudeTranscriptEntryUuidScheme } from "@repo/lib/harness/usage-dedup";
import type * as TelemetryMetrics from "@repo/observability/telemetry/metrics";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seedCommittedCreateReceipt } from "@/__tests__/support/agent-sessions/attribution/allocation-backfill.test-db";
import {
  allocationIngestPayload,
  readStoredAllocationShares,
} from "@/__tests__/support/agent-sessions/attribution/allocation-ingest.test-fixtures";
import {
  OWNED_USAGE_MODEL,
  type OwnedUsageOrg,
  type OwnedUsageSession,
  ownedUsageOrganization,
  sessionWithUsage,
} from "@/__tests__/support/agent-sessions/attribution/owned-usage.test-fixtures";
import { createComputeTarget } from "@/__tests__/utils/chunked-sync-test-helpers";
import {
  createCommittedTestOrganizationTracker,
  createTestProject,
} from "@/__tests__/utils/db-helpers";
import { generateSlug } from "@/app/documents/document-utils";
import { agentSessionsService } from "../../service";
import { persistSessionAllocationProjection } from "./session-allocation-projection";
import {
  drainDueSessionAllocationRecomputes,
  SessionAllocationRecomputeOutcome,
} from "./session-allocation-recompute-drain";
import {
  enqueueSessionAllocationRecomputes,
  SESSION_ALLOCATION_RECOMPUTE_MAX_ATTEMPTS,
  SessionAllocationRecomputeErrorCode,
} from "./session-allocation-recompute-queue";

const PER_SESSION_BUDGET_MS = 240_000;

const emitTelemetryMetric = vi.hoisted(() => vi.fn());
vi.mock("@repo/observability/telemetry/metrics", async (importOriginal) => ({
  ...(await importOriginal<typeof TelemetryMetrics>()),
  emitTelemetryMetric,
}));

vi.mock(
  "@/lib/feature-flags/server-feature-flag-evaluation",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/lib/feature-flags/server-feature-flag-evaluation")
    >()),
    evaluateServerFeatureFlagForOrganization: vi.fn(() =>
      Promise.resolve(true)
    ),
  })
);

const TIE_START = new Date("2026-10-24T09:00:00.000Z");
const SHARED_ENTRY = "iss13131-shared-entry";
const OWN_ENTRY = "iss13131-own-entry";
const EXTERNAL_SESSION_ID = "iss13131-arriving-fork";
const EXTERNAL_EVENT_ID = "iss13131-arriving-fork-event";
const tracker = createCommittedTestOrganizationTracker();

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-13131 stored allocation of a session another sync made ambiguous",
  () => {
    afterEach(() => tracker.cleanup());

    it("parks an ambiguous refusal the walk claimed alone, under its own reason", async () => {
      const { org, stored } = await storedSiblingWithShares();
      await syncArrivingFork(org);
      // Clears what the sync enqueued, so the only request left is the one
      // below: the walk's shape, which expands no siblings (ISS-14326 AC-6).
      await withDb((db) =>
        db.sessionAllocationRecomputeRequest.deleteMany({
          where: { organizationId: org.id },
        })
      );
      await enqueueSessionAllocationRecomputes({
        alone: true,
        implementationPendingSessionIds: new Set(),
        organizationId: org.id,
        sessionIds: [stored.agentSessionId],
      });

      const summary = await drainDueSessionAllocationRecomputes({
        deadline: Number.POSITIVE_INFINITY,
        organizationId: org.id,
        perSessionBudgetMs: PER_SESSION_BUDGET_MS,
      });

      expect(summary[SessionAllocationRecomputeOutcome.Rescheduled]).toBe(1);
      // Parked on the FIRST refusal with one attempt spent, not after ten: the
      // reason has to survive, and `abandoned` is what the attempt path would
      // have left here.
      expect(
        await withDb((db) =>
          db.sessionAllocationRecomputeRequest.findMany({
            select: {
              attempts: true,
              lastErrorCode: true,
              sessionArtifactId: true,
            },
            where: { organizationId: org.id },
          })
        )
      ).toEqual([
        {
          attempts: 1,
          lastErrorCode: SessionAllocationRecomputeErrorCode.AmbiguousSource,
          sessionArtifactId: stored.agentSessionId,
        },
      ]);
    });

    /**
     * The attempt limit is where the park reason is actually at stake: below it
     * the refusal reschedules under its own code either way, and only here does
     * the alternative — `abandoned`, losing WHY — become reachable. A session
     * gets here by failing on a non-parking code (a clock lock, a sibling read)
     * until its attempts run out, and only then hitting the tie.
     */
    it("keeps the ambiguous reason at the attempt limit, where the alternative is abandoning it", async () => {
      const { org, stored } = await storedSiblingWithShares();
      await syncArrivingFork(org);
      await withDb((db) =>
        db.sessionAllocationRecomputeRequest.deleteMany({
          where: { organizationId: org.id },
        })
      );
      await enqueueSessionAllocationRecomputes({
        alone: true,
        implementationPendingSessionIds: new Set(),
        organizationId: org.id,
        sessionIds: [stored.agentSessionId],
      });
      await withDb((db) =>
        db.sessionAllocationRecomputeRequest.update({
          data: { attempts: SESSION_ALLOCATION_RECOMPUTE_MAX_ATTEMPTS },
          where: { sessionArtifactId: stored.agentSessionId },
        })
      );

      await drainDueSessionAllocationRecomputes({
        deadline: Number.POSITIVE_INFINITY,
        organizationId: org.id,
        perSessionBudgetMs: PER_SESSION_BUDGET_MS,
      });

      expect(
        await withDb((db) =>
          db.sessionAllocationRecomputeRequest.findUnique({
            select: { lastErrorCode: true },
            where: { sessionArtifactId: stored.agentSessionId },
          })
        )
      ).toEqual({
        lastErrorCode: SessionAllocationRecomputeErrorCode.AmbiguousSource,
      });
    });

    it("leaves the sibling's stored row in place during the sync itself (ISS-13517)", async () => {
      const { org, stored, documentId, first, before } =
        await storedSiblingWithShares();
      expect(first.stored).toBe(true);
      expect(before).toEqual(new Set([documentId]));

      await syncArrivingFork(org);

      const after = await readStoredAllocationShares(stored);
      expect(new Set(after.map((share) => share.recipientArtifactId))).toEqual(
        new Set([documentId])
      );
    });
  }
);

async function recipientEvidence(
  org: { id: string; userId: string },
  session: OwnedUsageSession
): Promise<string> {
  const projectId = await createTestProject(org.id, org.userId);
  return await withDb(async (db) => {
    const document = await db.artifact.create({
      data: {
        name: "Plan",
        slug: generateSlug(),
        type: ArtifactType.DOCUMENT,
        subtype: ArtifactSubtype.PRD,
        status: DocumentStatus.Draft,
        organizationId: org.id,
        createdById: org.userId,
        projectId,
      },
      select: { id: true },
    });
    const receiptId = await seedCommittedCreateReceipt(db, {
      organizationId: org.id,
      principalUserId: org.userId,
      createdArtifactId: document.id,
      at: TIE_START,
    });
    await db.agentSessionOperationEvidence.create({
      data: {
        organizationId: org.id,
        agentSessionId: session.agentSessionId,
        receiptId,
        claimKey: `claude:${document.id}`,
        targetArtifactId: document.id,
        relationshipKind: AttributionRelationshipKind.Creation,
        outcome: OperationEvidenceOutcome.Committed,
        operationKind: OperationKind.Create,
        source: OperationSource.Mcp,
        invokedAt: TIE_START,
        extractorVersion: 1,
        policyVersion: 1,
      },
      select: { id: true },
    });
    return document.id;
  });
}

function arrivingFork(): SyncedAgentSession {
  const startedAt = TIE_START.toISOString();
  return {
    externalSessionId: EXTERNAL_SESSION_ID,
    name: "ISS-13131 arriving fork",
    status: SESSION_STATUS.ACTIVE,
    harness: Harness.Claude,
    cwd: "/tmp/iss13131-arriving-fork",
    startedAt,
    updatedAt: startedAt,
    agents: [],
    events: [],
    tokenUsageByModel: [],
    tokenEvents: [
      {
        externalEventId: EXTERNAL_EVENT_ID,
        model: OWNED_USAGE_MODEL,
        inputTokens: 100,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        estimatedCostUsd: 0.0001,
        createdAt: startedAt,
        sourceIdentity: {
          availability: TokenSourceIdentityAvailability.Available,
          scheme: claudeTranscriptEntryUuidScheme,
          sourceRecordIds: [SHARED_ENTRY],
        },
      },
    ],
  };
}

async function storedSiblingWithShares(): Promise<{
  org: OwnedUsageOrg;
  stored: OwnedUsageSession;
  documentId: string;
  first: Awaited<ReturnType<typeof persistSessionAllocationProjection>>;
  before: Set<string>;
}> {
  const org = await ownedUsageOrganization(tracker);
  const stored = await sessionWithUsage(org, "stored", TIE_START, [
    { uuid: SHARED_ENTRY, input: 100n },
    { uuid: OWN_ENTRY, input: 50n },
  ]);
  const documentId = await recipientEvidence(org, stored);
  const first = await persistSessionAllocationProjection({
    organizationId: stored.organizationId,
    agentSessionId: stored.agentSessionId,
    implementationPending: false,
  });
  const before = await readStoredAllocationShares(stored);
  emitTelemetryMetric.mockClear();
  return {
    org,
    stored,
    documentId,
    first,
    before: new Set(before.map((share) => share.recipientArtifactId)),
  };
}

async function syncArrivingFork(org: OwnedUsageOrg): Promise<void> {
  const computeTargetId = await createComputeTarget(
    org.id,
    org.userId,
    "iss13131-arriving-fork"
  );
  await agentSessionsService.upsertSessions(
    { organizationId: org.id, userId: org.userId, computeTargetId },
    allocationIngestPayload(arrivingFork())
  );
}
