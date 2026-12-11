import { IssueStatus } from "@repo/api/src/types/document";
import { withDb } from "@repo/database";
import { describe, expect, it } from "vitest";
import {
  autoRollbackTransaction,
  createCommittedTestOrganizationTracker,
  createTestOrganization,
} from "@/__tests__/utils/db-helpers";
import {
  hasDatabase,
  seedArtifact,
  seedBlocksEdge,
} from "@/app/documents/__tests__/blocked-dependent-fixtures";
import { blockedDependentUnblockService } from "@/app/documents/blocked-dependent-unblock-service";

const describeIfDb = hasDatabase ? describe : describe.skip;

const COLLAPSE_REFUSAL = /nested withDb\.tx call\(s\) asked for their own/;

const NESTED_BUDGET_MS = { timeout: 1000 } as const;

describeIfDb("autoRollbackTransaction — collapsed transaction boundary", () => {
  it("refuses a case whose production path opened its own chunk transaction, naming it", async () => {
    const tracker = createCommittedTestOrganizationTracker();
    try {
      const organizationId = await tracker.create();
      const blockerId = await seedBlockedPair(organizationId);

      let message = "";
      await autoRollbackTransaction(() =>
        blockedDependentUnblockService.unblockDependentsOfChanged({
          organizationId,
          changedArtifactIds: [blockerId],
        })
      ).catch((error: unknown) => {
        message = error instanceof Error ? error.message : String(error);
      });

      expect(message).toMatch(COLLAPSE_REFUSAL);
      expect(message).toContain("blocked-dependent-unblock-service");
      expect(message).not.toContain("db-helpers");
      expect(message).not.toContain("packages/database/");
    } finally {
      await tracker.cleanup();
    }
  });

  it("names the discarded budget", async () => {
    let message = "";
    await autoRollbackTransaction(() =>
      withDb.tx(() => Promise.resolve(null), NESTED_BUDGET_MS)
    ).catch((error: unknown) => {
      message = error instanceof Error ? error.message : String(error);
    });

    expect(message).toContain(`timeout=${NESTED_BUDGET_MS.timeout}`);
  });

  it("accepts the case when the call site states why joining is correct", async () => {
    const joined = await autoRollbackTransaction(
      () => withDb.tx(() => Promise.resolve("joined"), NESTED_BUDGET_MS),
      {
        ambientBoundaryCollapseAcceptedBecause:
          "this case asserts the join itself, not a per-chunk boundary",
      }
    );

    expect(joined).toBe("joined");
  });

  it("refuses a blank reason, which states nothing at all", async () => {
    let message = "";
    await autoRollbackTransaction(
      () => withDb.tx(() => Promise.resolve("joined"), NESTED_BUDGET_MS),
      { ambientBoundaryCollapseAcceptedBecause: "   \n\t " }
    ).catch((error: unknown) => {
      message = error instanceof Error ? error.message : String(error);
    });

    expect(message).toMatch(COLLAPSE_REFUSAL);
  });

  it("leaves a case that asks for no nested budget alone", async () => {
    const organizationId = await autoRollbackTransaction(() =>
      createTestOrganization()
    );

    expect(organizationId).toBeTruthy();
  });

  it("does not mask the body's own failure with its refusal", async () => {
    await expect(
      autoRollbackTransaction(async () => {
        await withDb.tx(() => Promise.resolve(null), NESTED_BUDGET_MS);
        throw new Error("the assertion the case actually cares about");
      })
    ).rejects.toThrow("the assertion the case actually cares about");
  });
});

async function seedBlockedPair(organizationId: string): Promise<string> {
  const blockerId = await seedArtifact({
    organizationId,
    status: IssueStatus.Done,
  });
  const dependentId = await seedArtifact({
    organizationId,
    status: IssueStatus.Blocked,
  });
  await seedBlocksEdge({
    organizationId,
    sourceId: blockerId,
    targetId: dependentId,
  });
  return blockerId;
}
