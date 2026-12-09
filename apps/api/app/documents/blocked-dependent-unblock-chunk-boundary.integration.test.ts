import { IssueStatus } from "@repo/api/src/types/document";
import { withDb } from "@repo/database";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import {
  hasDatabase,
  seedArtifact,
  seedBlockedFanOut,
  terminalize,
} from "./__tests__/blocked-dependent-fixtures";
import {
  blockedDependentUnblockService,
  UNBLOCK_CANDIDATE_CHUNK_SIZE,
} from "./blocked-dependent-unblock-service";

const FAN_OUT_ROW_COUNT = 97;
const FAN_OUT_CHUNK_COUNT = 4;

const describeIfDb = hasDatabase ? describe : describe.skip;

describeIfDb("blocked-dependent unblock — committed chunk boundary", () => {
  describe("per-chunk transaction boundary", () => {
    const tracker = createCommittedTestOrganizationTracker();
    let organizationId = "";

    beforeAll(async () => {
      organizationId = await tracker.create();
      const blockerId = await seedArtifact({
        organizationId,
        status: IssueStatus.InProgress,
      });
      await seedBlockedFanOut({
        organizationId,
        blockerId,
        count: FAN_OUT_ROW_COUNT,
      });
      await terminalize({
        organizationId,
        id: blockerId,
        status: IssueStatus.Done,
      });
      await blockedDependentUnblockService.resolveBlocksForChangedArtifacts({
        organizationId,
        changedArtifactIds: [blockerId],
      });
    });

    afterAll(async () => {
      await tracker.cleanup();
    });

    it("keeps the fan-out spanning more than one chunk", () => {
      expect(Math.ceil(FAN_OUT_ROW_COUNT / UNBLOCK_CANDIDATE_CHUNK_SIZE)).toBe(
        FAN_OUT_CHUNK_COUNT
      );
      expect(FAN_OUT_CHUNK_COUNT).toBeGreaterThan(1);
    });

    it("writes each chunk on its own transaction, not one wide one", async () => {
      const writers = await withDb(
        (db) =>
          db.$queryRaw<{ xmin: string }[]>`
          SELECT DISTINCT xmin::text AS xmin
          FROM artifacts
          WHERE organization_id = ${organizationId}::uuid
            AND status = ${IssueStatus.Todo}
        `
      );

      expect(writers).toHaveLength(FAN_OUT_CHUNK_COUNT);
    });

    it("commits each row's audit receipt in that same transaction", async () => {
      const receipts = await withDb(
        (db) =>
          db.$queryRaw<{ withReceipt: bigint; mismatches: bigint }[]>`
          SELECT count(DISTINCT a.id) AS "withReceipt",
                 count(*) FILTER (WHERE a.xmin <> e.xmin) AS mismatches
          FROM artifacts a
          JOIN artifact_activity_events e
            ON e.artifact_id = a.id
           AND e.organization_id = a.organization_id
          WHERE a.organization_id = ${organizationId}::uuid
            AND a.status = ${IssueStatus.Todo}
        `
      );

      expect(Number(receipts[0]?.withReceipt)).toBe(FAN_OUT_ROW_COUNT);
      expect(Number(receipts[0]?.mismatches)).toBe(0);
    });
  });
});
