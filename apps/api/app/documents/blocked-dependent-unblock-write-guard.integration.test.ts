import {
  DocumentStatus,
  DocumentType,
  IssueStatus,
} from "@repo/api/src/types/document";
import { type ArtifactSubtype, withDb } from "@repo/database";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  autoRollbackTransactionJoining,
  createTestOrganization,
} from "@/__tests__/utils/db-helpers";
import {
  hasDatabase,
  readStatus,
  seedArtifact,
  seedBlocksEdge,
} from "./__tests__/blocked-dependent-fixtures";

const describeIfDb = hasDatabase ? describe : describe.skip;

const beforeWrite = vi.hoisted(() => ({
  run: null as null | (() => Promise<unknown>),
}));

vi.mock("./blocked-dependent-resolution", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("./blocked-dependent-resolution")>();
  return {
    ...actual,
    selectUnblockableIds: async (
      params: Parameters<typeof actual.selectUnblockableIds>[0]
    ) => {
      const resolved = actual.selectUnblockableIds(params);
      await beforeWrite.run?.();
      return resolved;
    },
  };
});

import { blockedDependentUnblockService } from "./blocked-dependent-unblock-service";

const joinAmbientTransaction = autoRollbackTransactionJoining(
  "these cases pin the guarded write's predicate at write time, and the ambient transaction is what lets them interleave a competing write; the per-chunk boundary and its receipt atomicity are covered by the committed fixture in app/documents/blocked-dependent-unblock-chunk-boundary.integration.test.ts"
);

async function setStatus(id: string, status: string): Promise<void> {
  await withDb((db) => db.artifact.update({ where: { id }, data: { status } }));
}

describeIfDb("unblock write guard — the blocker rule at write time", () => {
  afterEach(() => {
    beforeWrite.run = null;
  });

  it("declines the dependent when its blocker is REOPENED between the read and the write", async () => {
    await joinAmbientTransaction(async () => {
      const organizationId = await createTestOrganization();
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

      beforeWrite.run = () => setStatus(blockerId, IssueStatus.InProgress);

      const outcome =
        await blockedDependentUnblockService.unblockDependentsOfChanged({
          organizationId,
          changedArtifactIds: [blockerId],
        });

      expect(outcome.resolvedIds).toEqual([dependentId]);
      expect(outcome.unblockedIds).toEqual([]);
      expect(await readStatus(dependentId)).toBe(IssueStatus.Blocked);
    });
  });

  it("declines the dependent when a NEW live BLOCKS edge lands between the read and the write", async () => {
    await joinAmbientTransaction(async () => {
      const organizationId = await createTestOrganization();
      const blockerId = await seedArtifact({
        organizationId,
        status: IssueStatus.Done,
      });
      const lateBlockerId = await seedArtifact({
        organizationId,
        status: IssueStatus.InProgress,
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

      beforeWrite.run = () =>
        seedBlocksEdge({
          organizationId,
          sourceId: lateBlockerId,
          targetId: dependentId,
        });

      const outcome =
        await blockedDependentUnblockService.unblockDependentsOfChanged({
          organizationId,
          changedArtifactIds: [blockerId],
        });

      expect(outcome.resolvedIds).toEqual([dependentId]);
      expect(outcome.unblockedIds).toEqual([]);
      expect(await readStatus(dependentId)).toBe(IssueStatus.Blocked);
    });
  });

  it("declines a dependent whose late blocker belongs to ANOTHER organization", async () => {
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
      const foreignBlockerId = await seedArtifact({
        organizationId: otherOrganizationId,
        status: IssueStatus.Done,
      });
      await seedBlocksEdge({
        organizationId,
        sourceId: blockerId,
        targetId: dependentId,
      });

      beforeWrite.run = () =>
        seedBlocksEdge({
          organizationId,
          sourceId: foreignBlockerId,
          targetId: dependentId,
        });

      const outcome =
        await blockedDependentUnblockService.unblockDependentsOfChanged({
          organizationId,
          changedArtifactIds: [blockerId],
        });

      expect(outcome.unblockedIds).toEqual([]);
      expect(await readStatus(dependentId)).toBe(IssueStatus.Blocked);
    });
  });

  it("declines a dependent whose late blocker is a non-terminal DOCUMENT-lifecycle artifact", async () => {
    await joinAmbientTransaction(async () => {
      const organizationId = await createTestOrganization();
      const blockerId = await seedArtifact({
        organizationId,
        status: IssueStatus.Done,
      });
      const dependentId = await seedArtifact({
        organizationId,
        status: IssueStatus.Blocked,
      });
      const draftPrdId = await seedArtifact({
        organizationId,
        status: DocumentStatus.Draft,
        subtype: DocumentType.Prd as ArtifactSubtype,
      });
      await seedBlocksEdge({
        organizationId,
        sourceId: blockerId,
        targetId: dependentId,
      });

      beforeWrite.run = () =>
        seedBlocksEdge({
          organizationId,
          sourceId: draftPrdId,
          targetId: dependentId,
        });

      const outcome =
        await blockedDependentUnblockService.unblockDependentsOfChanged({
          organizationId,
          changedArtifactIds: [blockerId],
        });

      expect(outcome.unblockedIds).toEqual([]);
      expect(await readStatus(dependentId)).toBe(IssueStatus.Blocked);
    });
  });

  it("still writes when nothing changed between the read and the write", async () => {
    await joinAmbientTransaction(async () => {
      const organizationId = await createTestOrganization();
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

      const outcome =
        await blockedDependentUnblockService.unblockDependentsOfChanged({
          organizationId,
          changedArtifactIds: [blockerId],
        });

      expect(outcome.unblockedIds).toEqual([dependentId]);
      expect(await readStatus(dependentId)).toBe(IssueStatus.Todo);
    });
  });
});
