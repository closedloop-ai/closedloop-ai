import { LinkType } from "@repo/api/src/types/artifact";
import { IssueStatus } from "@repo/api/src/types/document";
import { withDb } from "@repo/database";
import { describe, expect, it } from "vitest";
import {
  autoRollbackTransaction,
  createTestOrganization,
} from "@/__tests__/utils/db-helpers";
import {
  hasDatabase,
  seedArtifact,
  seedBlocksEdge,
} from "./__tests__/blocked-dependent-fixtures";
import { readDocumentListDependencyCounts } from "./document-list-dependency-counts";

const describeIfDb = hasDatabase ? describe : describe.skip;

function seedIssue(organizationId: string): Promise<string> {
  return seedArtifact({ organizationId, status: IssueStatus.Backlog });
}

async function seedIssues(
  organizationId: string,
  count: number
): Promise<string[]> {
  const ids: string[] = [];
  for (let index = 0; index < count; index++) {
    ids.push(await seedIssue(organizationId));
  }
  return ids;
}

describeIfDb("readDocumentListDependencyCounts against Postgres", () => {
  it("counts each row's own BLOCKS links in both directions, a two-way pair once", async () => {
    await autoRollbackTransaction(async () => {
      const organizationId = await createTestOrganization();
      const [twoBlockers, none, blocksOne, mutualA, mutualB] = await seedIssues(
        organizationId,
        5
      );
      const [blockerX, blockerY, blocked] = await seedIssues(organizationId, 3);
      for (const [sourceId, targetId] of [
        [blockerX, twoBlockers],
        [blockerY, twoBlockers],
        [blocksOne, blocked],
        [mutualA, mutualB],
        [mutualB, mutualA],
      ] as const) {
        await seedBlocksEdge({ organizationId, sourceId, targetId });
      }

      const counts = await readDocumentListDependencyCounts(organizationId, [
        twoBlockers,
        none,
        blocksOne,
        mutualA,
        mutualB,
      ]);

      expect(Object.fromEntries(counts)).toEqual({
        [twoBlockers]: 2,
        [none]: 0,
        [blocksOne]: 1,
        [mutualA]: 1,
        [mutualB]: 1,
      });
    });
  });

  it("ignores links that are not BLOCKS and another organization's links", async () => {
    await autoRollbackTransaction(async () => {
      const organizationId = await createTestOrganization();
      const otherOrganizationId = await createTestOrganization();
      const [issue, related, produced] = await seedIssues(organizationId, 3);
      const foreign = await seedIssue(otherOrganizationId);
      await withDb((db) =>
        db.artifactLink.createMany({
          data: [
            {
              organizationId,
              sourceId: issue,
              targetId: related,
              linkType: LinkType.RelatesTo,
            },
            {
              organizationId,
              sourceId: issue,
              targetId: produced,
              linkType: LinkType.Produces,
            },
            {
              organizationId: otherOrganizationId,
              sourceId: foreign,
              targetId: issue,
              linkType: LinkType.Blocks,
            },
          ],
        })
      );

      const counts = await readDocumentListDependencyCounts(organizationId, [
        issue,
      ]);

      expect(counts.get(issue)).toBe(0);
    });
  });
});
