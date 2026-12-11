import { randomUUID } from "node:crypto";
import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import {
  formatOperationId,
  OperationKind,
  OperationReceiptOutcome,
  OperationSource,
} from "@repo/api/src/types/attribution-evidence";
import {
  DocumentStatus,
  DocumentType,
  SnapshotSource,
} from "@repo/api/src/types/document";
import {
  type OperationClaim,
  OperationClaimSource,
} from "@repo/api/src/types/operation-claims";
import {
  ArtifactRefMethod,
  ArtifactRefRelation,
  SessionArtifactLinkRole,
} from "@repo/api/src/types/session-artifact-link";
import { CommentBodyFormat, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  deleteReceipts,
  syncClaims,
  updateClaim,
  writeReceipt,
} from "@/__tests__/support/agent-sessions/attribution/operation-evidence.test-helpers";
import {
  createCommittedTestOrganizationTracker,
  createTestSessionDetail,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { findAgentSessionDetail } from "@/app/agent-sessions/service/session-detail-read";
import { clearBranchTraceCacheForTests } from "@/app/branches/branch-read-service/branch-trace-cache";
import {
  evaluateAttributionEvidenceForOrganization,
  isAttributionEvidenceEnabledForOrganization,
  isAttributionEvidenceReadOnForOrganization,
} from "@/lib/attribution-evidence-policy-feature";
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
const organizationIds: string[] = [];
const HOUR_MS = 60 * 60 * 1000;
const START = Date.parse("2026-11-10T03:00:00.000Z");

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-13958 document Sessions tab agrees with Session detail",
  () => {
    beforeEach(() => {
      clearBranchTraceCacheForTests();
    });

    afterEach(async () => {
      clearBranchTraceCacheForTests();
      await deleteReceipts(organizationIds.splice(0));
      await tracker.cleanup();
    });

    for (const flagOn of [false, true]) {
      it(`lists every session Session detail relates and groups contributors (attribution-evidence-policy ${flagOn ? "on" : "off"})`, async () => {
        setAttributionEvidence(flagOn);
        const fixture = await seedFixture();

        const response = await documentSessionsService.readSessions(
          fixture.organizationId,
          fixture.documentId
        );

        const detailRelated = await sessionsDetailRelates(fixture);
        const tabSessions = response?.detail.sessions.map(
          (session) => session.sessionId
        );
        expect(detailRelated.sort()).toEqual([...fixture.allSessionIds].sort());
        expect([...(tabSessions ?? [])].sort()).toEqual(detailRelated.sort());
        const contributing = flagOn
          ? [fixture.editor, fixture.scriptedCommenter]
          : [fixture.editor];
        expect([...(response?.contributingSessionIds ?? [])].sort()).toEqual(
          contributing.sort()
        );
        expect(response?.detail.estimatedCostUsd).toBe(contributing.length);
      });
    }
  }
);

function setAttributionEvidence(on: boolean): void {
  vi.mocked(isAttributionEvidenceEnabledForOrganization).mockResolvedValue(on);
  vi.mocked(evaluateAttributionEvidenceForOrganization).mockResolvedValue(on);
  vi.mocked(isAttributionEvidenceReadOnForOrganization).mockReturnValue(on);
}

async function sessionsDetailRelates(fixture: {
  organizationId: string;
  documentId: string;
  allSessionIds: string[];
}): Promise<string[]> {
  const details = await Promise.all(
    fixture.allSessionIds.map((id) =>
      findAgentSessionDetail({ organizationId: fixture.organizationId, id })
    )
  );
  return fixture.allSessionIds.filter((_, index) =>
    details[index]?.linkedArtifacts?.some(
      (artifact) => artifact.id === fixture.documentId
    )
  );
}

async function seedFixture() {
  const organizationId = await tracker.create();
  organizationIds.push(organizationId);
  const user = await createTestUser(organizationId);
  const session = (label: string, hour: number, estimatedCost = 1) =>
    createTestSessionDetail({
      organizationId,
      userId: user.id,
      label,
      sessionTimestamp: new Date(START + hour * HOUR_MS),
      lastActivityAt: new Date(START + (hour + 1) * HOUR_MS),
      cost: { estimatedCost },
    });
  const editor = await session("editor", 0);
  const scriptedCommenter = await session("scripted-commenter", 2);
  const overlapping = await session("overlapping", 2);
  const browser = await session("browser", 4);
  const referencer = await session("referencer", 6, 100);
  const unchangedSaver = await session("unchanged-saver", 8);
  const allSessionIds = [
    editor,
    scriptedCommenter,
    overlapping,
    browser,
    referencer,
    unchangedSaver,
  ];
  const at = (hour: number) => new Date(START + hour * HOUR_MS + 10 * 60_000);

  const documentId = await withDb(async (db) => {
    const document = await db.artifact.create({
      data: {
        organizationId,
        name: "PRD under review",
        type: ArtifactType.Document,
        subtype: DocumentType.Prd,
        status: DocumentStatus.Draft,
        createdById: user.id,
      },
      select: { id: true },
    });
    await db.documentDetail.create({
      data: {
        artifactId: document.id,
        repositorySnapshot: { repositories: [], source: SnapshotSource.None },
      },
      select: { artifactId: true },
    });
    await db.documentVersion.createMany({
      data: [
        { version: 1, content: "v1", createdAt: at(0) },
        { version: 2, content: "v1", createdAt: at(8) },
      ].map((version) => ({
        ...version,
        documentId: document.id,
        createdById: user.id,
      })),
    });
    const thread = await db.commentThread.create({
      data: {
        organizationId,
        artifactId: document.id,
        createdById: user.id,
        createdAt: at(2),
      },
      select: { id: true },
    });
    await db.comment.createMany({
      data: [
        { text: "scripted comment", createdAt: at(2) },
        { text: "browser comment", createdAt: at(4) },
      ].map(({ text, createdAt }) => ({
        threadId: thread.id,
        authorId: user.id,
        body: { text },
        bodyFormat: CommentBodyFormat.MARKDOWN,
        plainText: text,
        createdAt,
      })),
    });
    await db.artifactLink.createMany({
      data: allSessionIds.map((sourceId) => ({
        organizationId,
        sourceId,
        targetId: document.id,
        linkType: LinkType.RelatesTo,
        metadata:
          sourceId === editor
            ? { relation: ArtifactRefRelation.Created }
            : {
                role: SessionArtifactLinkRole.Referenced,
                method: ArtifactRefMethod.SlugInMessage,
                isPrimary: false,
              },
      })),
    });
    return document.id;
  });

  const evidence = { organizationId, userId: user.id, documentId };
  await writeReceipt(
    { ...evidence, sessionId: editor },
    { clientCallId: "toolu_edit", requestedAt: at(0) }
  );
  await syncClaims(editor, organizationId, [
    updateClaim("toolu_edit", documentId, callWindow(at(0))),
  ]);
  const commentReceipt = await writeReceipt(
    { ...evidence, sessionId: scriptedCommenter },
    {
      source: OperationSource.Api,
      operationKind: OperationKind.Comment,
      changedFields: [],
      requestedAt: at(2),
    }
  );
  await syncClaims(scriptedCommenter, organizationId, [
    shellClaim("toolu_script", [formatOperationId(commentReceipt)], at(2)),
  ]);
  await syncClaims(overlapping, organizationId, [
    shellClaim("toolu_other_script", [formatOperationId(randomUUID())], at(2)),
  ]);
  await writeReceipt(
    { ...evidence, sessionId: unchangedSaver },
    {
      clientCallId: "toolu_unchanged",
      outcome: OperationReceiptOutcome.NoOp,
      changedFields: [],
      requestedAt: at(8),
    }
  );
  await syncClaims(unchangedSaver, organizationId, [
    updateClaim("toolu_unchanged", documentId, callWindow(at(8))),
  ]);

  return {
    organizationId,
    documentId,
    editor,
    scriptedCommenter,
    allSessionIds,
  };
}

function callWindow(requestedAt: Date): {
  invokedAt: string;
  resultAt: string;
} {
  return {
    invokedAt: new Date(requestedAt.getTime() - 1000).toISOString(),
    resultAt: new Date(requestedAt.getTime() + 4000).toISOString(),
  };
}

function shellClaim(
  callId: string,
  operationIds: string[],
  requestedAt: Date
): OperationClaim {
  return {
    claimKey: `claude:${callId}`,
    providerCallId: callId,
    source: OperationClaimSource.Shell,
    operationIds,
    ...callWindow(requestedAt),
  };
}
