import { randomUUID } from "node:crypto";
import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  AttributionRelationshipKind,
  OperationEvidenceOutcome,
  OperationKind,
  OperationSource,
} from "@repo/api/src/types/attribution-evidence";
import {
  type BranchTraceSessionHydration,
  BranchTraceSessionHydrationState,
  BranchTraceUnavailableReason,
} from "@repo/api/src/types/branch-trace";
import { BranchTracePageMode } from "@repo/api/src/types/branch-trace-paging";
import { DocumentStatus, DocumentType } from "@repo/api/src/types/document";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createCommittedTestOrganizationTracker,
  createTestSessionDetail,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { clearBranchTraceCacheForTests } from "@/app/branches/branch-read-service/branch-trace-cache";
import { documentSessionsService } from "./document-sessions-service";

vi.mock("@repo/observability/telemetry/metrics", () => ({
  emitTelemetryMetric: vi.fn(),
}));
vi.mock("@/lib/attribution-evidence-policy-feature", () => ({
  isAttributionEvidenceEnabledForOrganization: vi.fn(async () => true),
  evaluateAttributionEvidenceForOrganization: vi.fn(async () => true),
  isAttributionEvidenceReadOnForOrganization: vi.fn(() => true),
}));

const tracker = createCommittedTestOrganizationTracker();
const START = Date.parse("2026-10-16T12:00:00.000Z");
const firstPage = { pageMode: BranchTracePageMode.Cursor, limit: 50 } as const;

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-12863 document Sessions trace organization scoping",
  () => {
    beforeEach(() => {
      clearBranchTraceCacheForTests();
    });

    afterEach(async () => {
      clearBranchTraceCacheForTests();
      await tracker.cleanup();
    });

    it("reads another organization's document as unknown, on the first page and a later one", async () => {
      const a = await seedOrganization("a");
      const b = await seedOrganization("b");

      const own = await documentSessionsService.readTracePage(
        a.organizationId,
        a.documentId,
        firstPage
      );
      expect(own?.sessions).toEqual([
        loaded(await identityOf(a.organizationId, a.sessionId)),
      ]);

      expect(
        await documentSessionsService.readTracePage(
          b.organizationId,
          a.documentId,
          firstPage
        )
      ).toBeNull();
      expect(
        await documentSessionsService.readSessions(
          b.organizationId,
          a.documentId,
          undefined,
          firstPage
        )
      ).toBeNull();
    });

    it("never names another organization's session on the organization's own document", async () => {
      const a = await seedOrganization("a");
      const b = await seedOrganization("b");
      await evidence(b.organizationId, a.sessionId, b.documentId, 120);
      const expected = [
        loaded(await identityOf(b.organizationId, b.sessionId)),
        {
          identity: {
            artifactId: a.sessionId,
            name: null,
            slug: null,
            navigableRef: a.sessionId,
          },
          state: BranchTraceSessionHydrationState.Unavailable,
          reason: BranchTraceUnavailableReason.NotFound,
        },
      ];

      const page = await documentSessionsService.readTracePage(
        b.organizationId,
        b.documentId,
        firstPage
      );

      expect(bySession(page?.sessions)).toEqual(bySession(expected));
    });
  }
);

function loaded(identity: BranchTraceSessionHydration["identity"]) {
  return { identity, state: BranchTraceSessionHydrationState.Loaded };
}

function bySession(sessions: readonly BranchTraceSessionHydration[] = []) {
  return [...sessions].sort((left, right) =>
    left.identity.artifactId.localeCompare(right.identity.artifactId)
  );
}

async function identityOf(organizationId: string, sessionId: string) {
  const row = await withDb((db) =>
    db.sessionDetail.findFirstOrThrow({
      where: { artifactId: sessionId, organizationId },
      select: {
        externalSessionId: true,
        artifact: { select: { name: true, slug: true } },
      },
    })
  );
  return {
    artifactId: sessionId,
    name: row.artifact.name,
    slug: row.artifact.slug,
    navigableRef: row.artifact.slug ?? sessionId,
    externalSessionId: row.externalSessionId,
  };
}

async function seedOrganization(label: string) {
  const organizationId = await tracker.create();
  const user = await createTestUser(organizationId);
  const sessionId = await createTestSessionDetail({
    organizationId,
    userId: user.id,
    label: `document-trace-${label}`,
  });
  const documentId = await withDb(
    async (db) =>
      (
        await db.artifact.create({
          data: {
            organizationId,
            name: `Plan ${label}`,
            type: ArtifactType.Document,
            subtype: DocumentType.Prd,
            status: DocumentStatus.Draft,
            createdById: user.id,
          },
          select: { id: true },
        })
      ).id
  );
  await evidence(organizationId, sessionId, documentId, 60);
  return { organizationId, sessionId, documentId };
}

async function evidence(
  organizationId: string,
  agentSessionId: string,
  targetArtifactId: string,
  atSeconds: number
) {
  await withDb((db) =>
    db.agentSessionOperationEvidence.create({
      data: {
        organizationId,
        agentSessionId,
        targetArtifactId,
        claimKey: `claude:toolu_${atSeconds}`,
        relationshipKind: AttributionRelationshipKind.Creation,
        operationKind: OperationKind.Create,
        outcome: OperationEvidenceOutcome.Committed,
        receiptId: randomUUID(),
        source: OperationSource.Mcp,
        invokedAt: new Date(START + atSeconds * 1000),
        extractorVersion: 1,
        policyVersion: 1,
      },
      select: { id: true },
    })
  );
}
