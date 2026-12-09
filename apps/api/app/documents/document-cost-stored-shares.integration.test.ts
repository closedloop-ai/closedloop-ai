import { ATTRIBUTION_CONTRACT_VERSION } from "@repo/api/src/types/attribution-evidence";
import { DocumentType } from "@repo/api/src/types/document";
import type { DocumentCostWindow } from "@repo/api/src/types/document-costs";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  seedIssueWrittenBySession,
  seedStoredAllocation,
  seedStoredShare,
} from "@/__tests__/support/documents/issue-cost-fixtures.test-db";
import {
  autoRollbackTransaction,
  createTestOrganization,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { SESSION_ALLOCATION_POLICY_VERSION } from "@/app/agent-sessions/service/attribution/session-allocation-inputs";
import { isAttributionEvidenceEnabledForOrganization } from "@/lib/attribution-evidence-policy-feature";
import { documentCostService } from "./document-cost-service";
import { readStoredSessionShares } from "./document-cost-stored-shares";

vi.mock("@/lib/attribution-evidence-policy-feature", async (importActual) => ({
  ...(await importActual<
    typeof import("@/lib/attribution-evidence-policy-feature")
  >()),
  isAttributionEvidenceEnabledForOrganization: vi.fn(async () => true),
}));

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const NOW = new Date("2026-10-02T12:00:00.000Z");

afterEach(() => {
  vi.useRealTimers();
  vi.mocked(isAttributionEvidenceEnabledForOrganization).mockResolvedValue(
    true
  );
});

describeIfDb("Issues cost cards read the stored allocation", () => {
  it("sums stored shares by window and day with no token events present", async () => {
    await autoRollbackTransaction(async () => {
      const { organizationId, sessionId, issueId } = await seedIssue();
      await seedAllocation(organizationId, sessionId);
      await seedShare(organizationId, sessionId, issueId, "2026-09-20", 2);
      await seedShare(organizationId, sessionId, issueId, "2026-10-01", 3);

      const result = await readIssues(organizationId, [issueId]);

      expect(result.artifacts[0].totalEstimatedCost).toBe(5);
      const trendline = result.artifacts[0].trendline ?? [];
      expect(trendline[0]).toBe(0);
      expect(trendline[12]).toBe(3);
      expect(trendline[13]).toBe(0);
    });
  });

  it("reads the same stored cards with the attribution policy flag off as on (PRD-800, ISS-12712 AC-9)", async () => {
    await autoRollbackTransaction(async () => {
      const { organizationId, sessionId, issueId } = await seedIssue();
      await seedAllocation(organizationId, sessionId);
      await seedShare(organizationId, sessionId, issueId, "2026-10-01", 3);
      vi.mocked(isAttributionEvidenceEnabledForOrganization).mockResolvedValue(
        true
      );
      const on = await readIssues(organizationId, [issueId]);
      vi.mocked(isAttributionEvidenceEnabledForOrganization).mockResolvedValue(
        false
      );

      const off = await readIssues(organizationId, [issueId]);

      expect(on.artifacts[0].totalEstimatedCost).toBe(3);
      expect(off).toEqual(on);
    });
  });

  it("selects stored day buckets in [startDate, endDate) without reweighting", async () => {
    await autoRollbackTransaction(async () => {
      const { organizationId, sessionId, issueId } = await seedIssue();
      await seedAllocation(organizationId, sessionId);
      await seedShare(organizationId, sessionId, issueId, "2026-09-30", 2);
      await seedShare(organizationId, sessionId, issueId, "2026-10-01", 3);
      await seedShare(organizationId, sessionId, issueId, "2026-10-02", 11);

      const result = await readIssues(organizationId, [issueId], {
        startDate: "2026-10-01T00:00:00.000Z",
        endDate: "2026-10-02T00:00:00.000Z",
      });

      expect(result.artifacts[0].totalEstimatedCost).toBe(3);
    });
  });

  it("leaves a session with no stored allocation unknown, never zero", async () => {
    await autoRollbackTransaction(async () => {
      const { organizationId, issueId } = await seedIssue();

      const result = await readIssues(organizationId, [issueId]);

      expect(result.artifacts[0].totalEstimatedCost).toBeUndefined();
      expect(result.coverage?.unknownDocumentCount).toBe(1);
    });
  });

  it("reads a share with tokens but no cost as unknown", async () => {
    await autoRollbackTransaction(async () => {
      const { organizationId, sessionId, issueId } = await seedIssue();
      await seedAllocation(organizationId, sessionId);
      await seedShare(organizationId, sessionId, issueId, "2026-10-01", null);

      const result = await readIssues(organizationId, [issueId]);

      expect(result.artifacts[0].totalEstimatedCost).toBeUndefined();
    });
  });

  it("reads an estimated-token share with no estimated cost as unknown", async () => {
    await autoRollbackTransaction(async () => {
      const { organizationId, sessionId, issueId } = await seedIssue();
      await seedAllocation(organizationId, sessionId);
      await withDb((db) =>
        db.agentSessionAllocationShare.create({
          data: {
            organizationId,
            sessionArtifactId: sessionId,
            recipientArtifactId: issueId,
            bucketStart: new Date("2026-10-01T00:00:00.000Z"),
            estimatedTokens: 100n,
            asOf: NOW,
          },
          select: { id: true },
        })
      );

      const result = await readIssues(organizationId, [issueId]);

      expect(result.artifacts[0].totalEstimatedCost).toBeUndefined();
    });
  });

  it("counts a stored share only for the recipient it was allocated to", async () => {
    await autoRollbackTransaction(async () => {
      const first = await seedIssue();
      const second = await seedIssue(first.organizationId, first.sessionId);
      await seedAllocation(first.organizationId, first.sessionId);
      await seedShare(
        first.organizationId,
        first.sessionId,
        first.issueId,
        "2026-10-01",
        4
      );

      const both = await readIssues(first.organizationId, [
        first.issueId,
        second.issueId,
      ]);
      const onlySecond = await readIssues(first.organizationId, [
        second.issueId,
      ]);

      const costs = new Map(
        both.artifacts.map((row) => [row.artifactId, row.totalEstimatedCost])
      );
      expect(costs.get(first.issueId)).toBe(4);
      expect(costs.get(second.issueId)).toBe(0);
      expect(onlySecond.artifacts[0].totalEstimatedCost).toBe(0);
    });
  });

  it.each([
    ["contract", { contractVersion: ATTRIBUTION_CONTRACT_VERSION + 1 }],
    ["policy", { policyVersion: SESSION_ALLOCATION_POLICY_VERSION - 1 }],
  ])(
    "reads an allocation written under another %s version",
    async (_name, versions) => {
      await autoRollbackTransaction(async () => {
        const { organizationId, sessionId, issueId } = await seedIssue();
        await seedAllocation(organizationId, sessionId, versions);
        await seedShare(organizationId, sessionId, issueId, "2026-10-01", 4);

        const result = await readIssues(organizationId, [issueId]);

        expect(result.artifacts[0].totalEstimatedCost).toBe(4);
        expect(result.coverage?.unknownDocumentCount).toBe(0);
      });
    }
  );

  it("never reads another organization's stored allocation or shares", async () => {
    await autoRollbackTransaction(async () => {
      const owner = await seedIssue();
      await seedAllocation(owner.organizationId, owner.sessionId);
      await seedShare(
        owner.organizationId,
        owner.sessionId,
        owner.issueId,
        "2026-10-01",
        4
      );
      const otherOrganizationId = await createTestOrganization();
      const sessionIds = [owner.sessionId];
      const recipientIds = [owner.issueId];

      const asOwner = await readStoredSessionShares(
        owner.organizationId,
        sessionIds,
        recipientIds,
        {},
        NOW
      );
      const asOther = await readStoredSessionShares(
        otherOrganizationId,
        sessionIds,
        recipientIds,
        {},
        NOW
      );

      expect(asOwner.get(owner.sessionId)?.[0]?.get(owner.issueId)).toBe(4);
      expect(asOther.size).toBe(0);
    });
  });
});

async function readIssues(
  organizationId: string,
  artifactIds: string[],
  window: DocumentCostWindow = {}
) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  return await documentCostService.readPopulation(
    organizationId,
    {
      artifactIds: [],
      scope: { types: [DocumentType.Feature], artifactIds },
      ...window,
    },
    artifactIds,
    NOW
  );
}

async function seedIssue(existingOrg?: string, existingSession?: string) {
  const organizationId = existingOrg ?? (await createTestOrganization());
  const user = await createTestUser(organizationId);
  const { sessionId, issueId } = await seedIssueWrittenBySession(
    organizationId,
    user.id,
    existingSession
  );
  return { organizationId, sessionId, issueId };
}

function seedAllocation(
  organizationId: string,
  sessionId: string,
  versions: { contractVersion?: number; policyVersion?: number } = {}
) {
  return seedStoredAllocation(organizationId, sessionId, NOW, versions);
}

function seedShare(
  organizationId: string,
  sessionId: string,
  recipientId: string,
  day: string,
  dollars: number | null
) {
  return seedStoredShare(
    organizationId,
    { sessionId, issueId: recipientId },
    day,
    dollars,
    NOW
  );
}
