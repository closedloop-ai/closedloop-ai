import { ArtifactType } from "@repo/api/src/types/artifact";
import { BranchStatus } from "@repo/api/src/types/branch";
import { GitHubPRState } from "@repo/api/src/types/github";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { log } from "@repo/observability/log";
import { describe, expect, it, vi } from "vitest";
import { projectTreeService } from "@/app/artifacts/project-tree-service";
import {
  createBranchArtifact,
  createCountedPullRequest,
} from "../support/branches/visible-branch.test-fixtures";
import {
  autoRollbackTransaction,
  createTestOrganization,
  createTestProject,
  createTestUser,
} from "../utils/db-helpers";

const hasDatabase = Boolean(keys().DATABASE_URL);
const ENRICHMENT_FAILED_EVENT = "telemetry.enrichment_failed";
const REPOSITORY_FULL_NAME = "acme/draft-pr";

describe.skipIf(!hasDatabase)("project tree Branch status", () => {
  it("[ISS-13167] reads Draft for a Branch whose observed pull request is an open draft, without an enrichment failure", async () => {
    await autoRollbackTransaction(async () => {
      const warn = vi.spyOn(log, "warn");
      const organizationId = await createTestOrganization();
      const user = await createTestUser(organizationId);
      const projectId = await createTestProject(organizationId, user.id);
      const branchId = await withDb(async (db) => {
        const id = await createBranchArtifact(
          db,
          organizationId,
          "feat/draft-pr",
          {
            firstPushedAt: new Date("2026-07-01T00:00:00.000Z"),
            repositoryFullName: REPOSITORY_FULL_NAME,
          }
        );
        await db.artifact.update({
          where: { id },
          data: { projectId },
          select: { id: true },
        });
        await createCountedPullRequest(db, organizationId, id, {
          number: 1,
          repositoryFullName: REPOSITORY_FULL_NAME,
          additions: 1,
          deletions: 0,
          isDraft: true,
        });
        await db.pullRequestDetail.updateMany({
          where: { branchArtifactId: id },
          data: { prState: GitHubPRState.Open, closedAt: null },
        });
        return id;
      });

      const result =
        await projectTreeService.getManuallyOrderedProjectTreeWithDetails(
          projectId,
          organizationId
        );
      const branch = result.nodes
        .flatMap((node) => [node.root, ...node.children])
        .find((artifact) => artifact.id === branchId);

      expect(branch?.type).toBe(ArtifactType.Branch);
      expect(branch?.branchStatus).toBe(BranchStatus.Draft);
      expect(warn).not.toHaveBeenCalledWith(
        ENRICHMENT_FAILED_EVENT,
        expect.anything()
      );
    });
  });
  it("[ISS-14584] reads Draft for a Branch with no pull request", async () => {
    await autoRollbackTransaction(async () => {
      const organizationId = await createTestOrganization();
      const user = await createTestUser(organizationId);
      const projectId = await createTestProject(organizationId, user.id);
      const branchId = await withDb(async (db) => {
        const id = await createBranchArtifact(
          db,
          organizationId,
          "feat/no-pr",
          {
            firstPushedAt: new Date("2026-07-01T00:00:00.000Z"),
            repositoryFullName: "acme/no-pr",
          }
        );
        await db.artifact.update({
          where: { id },
          data: { projectId },
          select: { id: true },
        });
        return id;
      });

      const result =
        await projectTreeService.getManuallyOrderedProjectTreeWithDetails(
          projectId,
          organizationId
        );
      const branch = result.nodes
        .flatMap((node) => [node.root, ...node.children])
        .find((artifact) => artifact.id === branchId);

      expect(branch?.type).toBe(ArtifactType.Branch);
      expect(branch?.branchStatus).toBe(BranchStatus.Draft);
    });
  });
});
