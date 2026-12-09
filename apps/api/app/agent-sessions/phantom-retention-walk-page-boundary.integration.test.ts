import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import {
  autoRollbackTransaction,
  createTestOrganization,
  createTestSessionDetail,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { purgePhantomSessionsBatch } from "./phantom-retention-service";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const TIED_LAST_ACTIVITY = new Date("2026-06-01T00:00:00.000Z");
const CUTOFF = new Date("2026-06-02T00:00:00.000Z");
const CORPUS_SIZE = 7;
const PAGE_SIZE = 3;
const MAX_PAGES = 10;

describeIfDb("phantom candidate walk page boundary", () => {
  it("serves each tied candidate to exactly one page, in terminal-key order", async () => {
    await autoRollbackTransaction(async () => {
      const organizationId = await createTestOrganization();
      const user = await createTestUser(organizationId);
      const seeded: string[] = [];
      for (let index = 0; index < CORPUS_SIZE; index++) {
        const artifactId = await createTestSessionDetail({
          organizationId,
          userId: user.id,
          label: `tied-phantom-${index}`,
          sessionTimestamp: TIED_LAST_ACTIVITY,
          lastActivityAt: TIED_LAST_ACTIVITY,
        });
        seeded.push(artifactId);
      }
      const expectedOrder = [...seeded].sort();

      const pages: string[][] = [];
      const served: string[] = [];
      for (let page = 0; page < MAX_PAGES; page++) {
        const batch = await withDb((db) =>
          purgePhantomSessionsBatch(db, CUTOFF, organizationId, PAGE_SIZE)
        );
        expect(batch.deletedSessionIdsComplete).toBe(true);
        pages.push([...batch.deletedSessionIds]);
        served.push(...batch.deletedSessionIds);
        if (batch.candidateCount < PAGE_SIZE) {
          break;
        }
      }

      expect(pages).toEqual([
        expectedOrder.slice(0, PAGE_SIZE),
        expectedOrder.slice(PAGE_SIZE, PAGE_SIZE * 2),
        expectedOrder.slice(PAGE_SIZE * 2),
      ]);
      expect([...served].sort()).toEqual(expectedOrder);
    });
  });
});
