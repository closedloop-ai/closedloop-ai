import { LinkType } from "@repo/api/src/types/artifact";
import { OperationKind } from "@repo/api/src/types/attribution-evidence";
import { SessionArtifactLinkKind } from "@repo/api/src/types/session-pr-link-metadata";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  copiesOfFixtureSession,
  deleteReceipts,
  type EvidenceFixture,
  evidenceRows,
  ownerDocument,
  ownerSession,
  seedEvidenceFixture,
  syncClaims,
  updateClaim,
  writeReceipt,
} from "@/__tests__/support/agent-sessions/attribution/operation-evidence.test-helpers";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { runAttributionBackfill } from "./attribution-backfill";

vi.mock("@/lib/attribution-evidence-policy-feature", () => ({
  isAttributionEvidenceEnabledForOrganization: vi.fn(async () => true),
  evaluateAttributionEvidenceForOrganization: vi.fn(async () => true),
}));

const tracker = createCommittedTestOrganizationTracker();
const organizationIds: string[] = [];
const EARLIER_START = new Date("2026-05-14T00:00:00Z");
const BACKFILL_NOW = new Date("2026-10-16T13:00:00Z");

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-12552 links of a session another session's sync bound",
  () => {
    afterEach(async () => {
      await deleteReceipts(organizationIds.splice(0));
      await tracker.cleanup();
    });

    it("links the canonical copy to what it created once the other copy's sync binds the receipt to it", async () => {
      const fixture = await seed();
      const { canonical, other } = await copiesOfFixtureSession(fixture);
      const created = await ownerDocument(fixture);
      const claim = createClaim(fixture);
      await syncClaims(canonical, fixture.organizationId, [claim]);
      const receiptId = await writeReceipt(fixture, {
        clientCallId: "toolu_created",
        operationKind: OperationKind.Create,
        createdArtifactId: created,
      });
      expect(await evidenceLinkTargets(canonical)).toEqual([]);

      await syncClaims(other, fixture.organizationId, [claim]);

      expect(await evidenceRows(canonical)).toEqual([
        expect.objectContaining({ receiptId, targetArtifactId: created }),
      ]);
      expect(await evidenceLinkTargets(canonical)).toEqual([created]);
    });

    it("links the parent to what it created once the backfill, visiting only the fork, binds the receipt to it", async () => {
      const fixture = await seed();
      const fork = fixture.sessionId;
      const parent = await ownerSession(fixture, "parent", EARLIER_START);
      const created = await ownerDocument(fixture);
      const claim = createClaim(fixture);
      await syncClaims(fork, fixture.organizationId, [claim]);
      await syncClaims(parent, fixture.organizationId, [claim]);
      const receiptId = await writeReceipt(fixture, {
        clientCallId: "toolu_created",
        operationKind: OperationKind.Create,
        createdArtifactId: created,
      });

      await runAttributionBackfill({
        organizationId: fixture.organizationId,
        pageSize: 1,
        maxPages: 1,
        now: BACKFILL_NOW,
      });

      expect(await evidenceRows(parent)).toEqual([
        expect.objectContaining({ receiptId, targetArtifactId: created }),
      ]);
      expect(await evidenceLinkTargets(parent)).toEqual([created]);
    });
  }
);

function createClaim(fixture: EvidenceFixture) {
  return updateClaim("toolu_created", fixture.documentId, {
    toolName: "create-document",
    operationKind: OperationKind.Create,
    inputTargets: [],
  });
}

async function seed(): Promise<EvidenceFixture> {
  const fixture = await seedEvidenceFixture(tracker);
  organizationIds.push(fixture.organizationId);
  return fixture;
}

async function evidenceLinkTargets(sessionId: string): Promise<string[]> {
  const links = await withDb((db) =>
    db.artifactLink.findMany({
      where: {
        sourceId: sessionId,
        linkType: LinkType.RelatesTo,
        metadata: {
          path: ["linkKind"],
          equals: SessionArtifactLinkKind.SessionEvidence,
        },
      },
      select: { targetId: true },
    })
  );
  return links.map((link) => link.targetId);
}
