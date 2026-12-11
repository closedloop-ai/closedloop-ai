import { ArtifactType } from "@repo/api/src/types/artifact";
import { GitHubPRState } from "@repo/api/src/types/github";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import {
  autoRollbackTransaction,
  createTestOrganization,
} from "@/__tests__/utils/db-helpers";
import { ensureInternalBranchActivityTargets } from "./internal-branch-target";
import type { SessionBranchRepositoryAuthority } from "./repository-authority";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;

const REPO_FULL_NAME = "acme/web";

const RESOLVED_AUTHORITY: SessionBranchRepositoryAuthority = {
  repositoryId: null,
  authorities: [],
  identitySources: new Set(),
};

describeIfDb(
  "internal branch activity targets (ISS-8780, real Postgres)",
  () => {
    it("materializes a target whose authority resolved", async () => {
      await autoRollbackTransaction(async () => {
        const organizationId = await createTestOrganization();
        const branchName = "feat/iss8780-single";

        const materialized = await withDb((db) =>
          ensureInternalBranchActivityTargets(db, {
            organizationId,
            targets: [branchTarget(branchName)],
          })
        );

        expect([...materialized.keys()]).toEqual([identity(branchName)]);

        const branchRow = await readBranchRow(organizationId, branchName);
        expect(branchRow.repositoryId).toBeNull();
        expect(materialized.get(identity(branchName))).toBe(
          branchRow.artifactId
        );

        const artifact = await withDb((db) =>
          db.artifact.findUniqueOrThrow({
            where: { id: branchRow.artifactId },
            select: { type: true, name: true, organizationId: true },
          })
        );
        expect(artifact).toEqual({
          type: ArtifactType.Branch,
          name: branchName,
          organizationId,
        });
      });
    });

    it("materializes every target when one call carries several", async () => {
      await autoRollbackTransaction(async () => {
        const organizationId = await createTestOrganization();
        const branchNames = ["feat/iss8780-z", "feat/iss8780-a"];

        const materialized = await withDb((db) =>
          ensureInternalBranchActivityTargets(db, {
            organizationId,
            targets: branchNames.map(branchTarget),
          })
        );

        expect([...materialized.keys()].sort()).toEqual(
          branchNames.map(identity).sort()
        );
        const rows = await withDb((db) =>
          db.branchDetail.findMany({
            where: { organizationId },
            select: { artifactId: true, branchName: true },
          })
        );
        expect(rows.map((row) => row.branchName).sort()).toEqual(
          [...branchNames].sort()
        );
        for (const row of rows) {
          expect(materialized.get(identity(row.branchName))).toBe(
            row.artifactId
          );
        }
      });
    });

    it("adopts the row another writer already created for the same identity", async () => {
      await autoRollbackTransaction(async () => {
        const organizationId = await createTestOrganization();
        const branchName = "feat/iss8780-webhook";
        const foreignArtifactId = await withDb(async (db) => {
          const artifact = await db.artifact.create({
            data: {
              organizationId,
              type: ArtifactType.Branch,
              name: branchName,
              status: GitHubPRState.Open,
            },
            select: { id: true },
          });
          await db.branchDetail.create({
            data: {
              artifactId: artifact.id,
              organizationId,
              repositoryFullName: REPO_FULL_NAME,
              branchName,
            },
            select: { artifactId: true },
          });
          return artifact.id;
        });

        const materialized = await withDb((db) =>
          ensureInternalBranchActivityTargets(db, {
            organizationId,
            targets: [branchTarget(branchName)],
          })
        );

        expect(materialized.get(identity(branchName))).toBe(foreignArtifactId);
        await expect(
          withDb((db) =>
            db.artifact.count({
              where: { organizationId, type: ArtifactType.Branch },
            })
          )
        ).resolves.toBe(1);
        await expect(
          withDb((db) => db.branchDetail.count({ where: { organizationId } }))
        ).resolves.toBe(1);
      });
    });

    it("returns the existing artifact id for an identity it already materialized", async () => {
      await autoRollbackTransaction(async () => {
        const organizationId = await createTestOrganization();
        const branchName = "feat/iss8780-repeat";
        const call = () =>
          withDb((db) =>
            ensureInternalBranchActivityTargets(db, {
              organizationId,
              targets: [branchTarget(branchName)],
            })
          );

        const first = await call();
        const second = await call();

        expect(second.get(identity(branchName))).toBe(
          first.get(identity(branchName))
        );
        await expect(
          withDb((db) => db.branchDetail.count({ where: { organizationId } }))
        ).resolves.toBe(1);
      });
    });
  }
);

function branchTarget(branchName: string) {
  return {
    repositoryAuthority: RESOLVED_AUTHORITY,
    repositoryFullName: REPO_FULL_NAME,
    branchName,
  };
}

function identity(branchName: string): string {
  return `${REPO_FULL_NAME}\u0000${branchName}`;
}

function readBranchRow(organizationId: string, branchName: string) {
  return withDb((db) =>
    db.branchDetail.findUniqueOrThrow({
      where: {
        organizationId_repositoryFullName_branchName: {
          organizationId,
          repositoryFullName: REPO_FULL_NAME,
          branchName,
        },
      },
      select: { artifactId: true, repositoryId: true },
    })
  );
}
