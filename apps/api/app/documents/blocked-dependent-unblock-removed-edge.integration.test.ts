import { LinkType } from "@repo/api/src/types/artifact";
import { IssueStatus } from "@repo/api/src/types/document";
import { withDb } from "@repo/database";
import { describe, expect, it } from "vitest";
import {
  autoRollbackTransactionJoining,
  createTestOrganization,
} from "@/__tests__/utils/db-helpers";
import { artifactLinksService } from "@/app/artifact-links/service";
import {
  hasDatabase,
  readStatus,
  seedArtifact,
  seedBlocksEdge,
  terminalize,
} from "./__tests__/blocked-dependent-fixtures";
import { blockedDependentUnblockService } from "./blocked-dependent-unblock-service";

const joinAmbientTransaction = autoRollbackTransactionJoining(
  "these cases pin which deleted BLOCKS edges wake the resolver, not the per-chunk commit boundary; the boundary and its receipt atomicity are covered by the committed fixture in app/documents/blocked-dependent-unblock-chunk-boundary.integration.test.ts"
);

const describeIfDb = hasDatabase ? describe : describe.skip;

describeIfDb("removed BLOCKS edge wakes the resolver", () => {
  it("clears the dependent when the last LIVE edge is deleted after the other blocker terminalized", async () => {
    await joinAmbientTransaction(async () => {
      const organizationId = await createTestOrganization();
      const terminalBlockerId = await seedArtifact({
        organizationId,
        status: IssueStatus.InProgress,
      });
      const liveBlockerId = await seedArtifact({
        organizationId,
        status: IssueStatus.InProgress,
      });
      const dependentId = await seedArtifact({
        organizationId,
        status: IssueStatus.Blocked,
      });
      await seedBlocksEdge({
        organizationId,
        sourceId: terminalBlockerId,
        targetId: dependentId,
      });
      const liveLinkId = await seedBlocksEdge({
        organizationId,
        sourceId: liveBlockerId,
        targetId: dependentId,
      });

      await terminalize({
        organizationId,
        id: terminalBlockerId,
        status: IssueStatus.Done,
      });
      await blockedDependentUnblockService.resolveBlocksForChangedArtifacts({
        organizationId,
        changedArtifactIds: [terminalBlockerId],
      });
      expect(await readStatus(dependentId)).toBe(IssueStatus.Blocked);

      const { unblockCandidateIds } = await artifactLinksService.deleteLink(
        liveLinkId,
        organizationId
      );
      const outcome =
        await blockedDependentUnblockService.resolveBlocksForRemovedEdges({
          organizationId,
          dependentIds: unblockCandidateIds,
        });

      expect(unblockCandidateIds).toEqual([dependentId]);
      expect(outcome.unblockedIds).toEqual([dependentId]);
      expect(await readStatus(dependentId)).toBe(IssueStatus.Todo);
      expect(await readStatus(liveBlockerId)).toBe(IssueStatus.InProgress);
    });
  });

  it("leaves the dependent BLOCKED when a deleted edge was not the last live one", async () => {
    await joinAmbientTransaction(async () => {
      const organizationId = await createTestOrganization();
      const survivingBlockerId = await seedArtifact({
        organizationId,
        status: IssueStatus.InProgress,
      });
      const removedBlockerId = await seedArtifact({
        organizationId,
        status: IssueStatus.InProgress,
      });
      const dependentId = await seedArtifact({
        organizationId,
        status: IssueStatus.Blocked,
      });
      await seedBlocksEdge({
        organizationId,
        sourceId: survivingBlockerId,
        targetId: dependentId,
      });
      const removedLinkId = await seedBlocksEdge({
        organizationId,
        sourceId: removedBlockerId,
        targetId: dependentId,
      });

      const { unblockCandidateIds } = await artifactLinksService.deleteLink(
        removedLinkId,
        organizationId
      );
      const outcome =
        await blockedDependentUnblockService.resolveBlocksForRemovedEdges({
          organizationId,
          dependentIds: unblockCandidateIds,
        });

      expect(outcome.unblockedIds).toEqual([]);
      expect(await readStatus(dependentId)).toBe(IssueStatus.Blocked);
    });
  });

  it("names no dependent when the deleted link is not a BLOCKS edge", async () => {
    await joinAmbientTransaction(async () => {
      const organizationId = await createTestOrganization();
      const sourceId = await seedArtifact({
        organizationId,
        status: IssueStatus.Done,
      });
      const dependentId = await seedArtifact({
        organizationId,
        status: IssueStatus.Blocked,
      });
      const relatesLink = await withDb((db) =>
        db.artifactLink.create({
          data: {
            organizationId,
            sourceId,
            targetId: dependentId,
            linkType: LinkType.RelatesTo,
          },
          select: { id: true },
        })
      );

      const { unblockCandidateIds } = await artifactLinksService.deleteLink(
        relatesLink.id,
        organizationId
      );

      expect(unblockCandidateIds).toEqual([]);
      expect(await readStatus(dependentId)).toBe(IssueStatus.Blocked);
    });
  });

  it("names no dependent when the link belongs to another organization", async () => {
    await joinAmbientTransaction(async () => {
      const organizationId = await createTestOrganization();
      const otherOrganizationId = await createTestOrganization();
      const blockerId = await seedArtifact({
        organizationId,
        status: IssueStatus.Done,
      });
      const dependentId = await seedArtifact({
        organizationId,
        status: IssueStatus.Blocked,
      });
      const linkId = await seedBlocksEdge({
        organizationId,
        sourceId: blockerId,
        targetId: dependentId,
      });

      const { unblockCandidateIds } = await artifactLinksService.deleteLink(
        linkId,
        otherOrganizationId
      );

      expect(unblockCandidateIds).toEqual([]);
      expect(await readStatus(dependentId)).toBe(IssueStatus.Blocked);
    });
  });
});
