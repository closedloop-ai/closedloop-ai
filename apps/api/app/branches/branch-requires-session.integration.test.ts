import { BranchPushSource, LinkType } from "@repo/api/src/types/artifact";
import {
  BranchDataState,
  BranchParticipationKind,
  BranchStatus,
} from "@repo/api/src/types/branch";
import { SessionArtifactLinkKind } from "@repo/api/src/types/session-artifact-link";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import { persistedGitHubRepositoryAuthority } from "@/__tests__/fixtures/repository-default-authority";
import { drainUntilQuiescent } from "@/__tests__/support/stored-values/drain-until-quiescent";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { branchReadService } from "@/app/branches/branch-read-service";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const PUSHED_AT = new Date("2026-07-01T00:00:00.000Z");
const committedOrganizations = createCommittedTestOrganizationTracker();

afterEach(() => committedOrganizations.cleanup());

async function seedRemoteEvidenceBranch(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  organizationId: string,
  branchName: string
): Promise<string> {
  const artifact = await db.artifact.create({
    data: {
      organizationId,
      type: ArtifactType.BRANCH,
      name: branchName,
      status: BranchStatus.Open,
    },
    select: { id: true },
  });
  await db.branchDetail.create({
    data: {
      artifactId: artifact.id,
      organizationId,
      repositoryFullName: `acme/${branchName}`,
      branchName,
      firstPushedAt: PUSHED_AT,
      pushSource: BranchPushSource.Session,
      lastActivityAt: PUSHED_AT,
    },
    select: { artifactId: true },
  });
  await db.publicRepository.create({
    data: {
      organizationId,
      ...persistedGitHubRepositoryAuthority({
        githubRepoId: `repo-${artifact.id}`,
        fullName: `acme/${branchName}`,
      }),
      owner: "acme",
      name: branchName,
      htmlUrl: `https://github.com/acme/${branchName}`,
    },
    select: { id: true },
  });
  return artifact.id;
}

async function linkSession(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  organizationId: string,
  branchArtifactId: string,
  branchName: string,
  options: { withDetail: boolean; userId?: string }
): Promise<string> {
  const session = await db.artifact.create({
    data: {
      organizationId,
      type: ArtifactType.SESSION,
      name: `session-for-${branchName}`,
      status: SESSION_STATUS.ACTIVE,
    },
    select: { id: true },
  });
  if (options.withDetail) {
    if (!options.userId) {
      throw new Error("linkSession: withDetail requires a userId");
    }
    const computeTarget = await db.computeTarget.create({
      data: {
        organizationId,
        userId: options.userId,
        machineName: `machine-${branchName}`,
        platform: "darwin",
      },
      select: { id: true },
    });
    await db.sessionDetail.create({
      data: {
        organizationId,
        artifactId: session.id,
        computeTargetId: computeTarget.id,
        externalSessionId: `ext-${branchName}`,
        harness: "claude",
        sessionStartedAt: PUSHED_AT,
        lastActivityAt: PUSHED_AT,
        sessionUpdatedAt: PUSHED_AT,
      },
      select: { artifactId: true },
    });
  }
  await db.artifactLink.create({
    data: {
      organizationId,
      sourceId: session.id,
      targetId: branchArtifactId,
      linkType: LinkType.RelatesTo,
      branchParticipation: BranchParticipationKind.Wrote,
      metadata: { linkKind: SessionArtifactLinkKind.SessionBranch },
    },
    select: { id: true },
  });
  return session.id;
}

describeIfDb(
  "branch requires a valid session to be first-class (FEA-4263)",
  () => {
    it("marks a branch with ≥1 valid linked session as Ready with the session counted", async () => {
      await committedOrganizations.run(async () => {
        const organizationId = await createTestOrganization();
        const user = await createTestUser(organizationId);
        const { branchId, sessionId } = await withDb(async (db) => {
          const id = await seedRemoteEvidenceBranch(
            db,
            organizationId,
            "valid-session"
          );
          const sid = await linkSession(
            db,
            organizationId,
            id,
            "valid-session",
            {
              withDetail: true,
              userId: user.id,
            }
          );
          return { branchId: id, sessionId: sid };
        });

        await drainUntilQuiescent();
        const detail = await branchReadService.getBranchDetail(
          organizationId,
          branchId
        );
        expect(detail?.dataState).toBe(BranchDataState.Ready);
        expect(detail?.sessionIds).toEqual([sessionId]);
        expect(detail?.sessions).toHaveLength(1);
      });
    });

    it("excludes a branch whose only link is orphaned (no SessionDetail) from the corpus", async () => {
      await committedOrganizations.run(async () => {
        const organizationId = await createTestOrganization();
        const branchId = await withDb(async (db) => {
          const id = await seedRemoteEvidenceBranch(
            db,
            organizationId,
            "orphaned-link"
          );
          await linkSession(db, organizationId, id, "orphaned-link", {
            withDetail: false,
          });
          return id;
        });

        await drainUntilQuiescent();
        const detail = await branchReadService.getBranchDetail(
          organizationId,
          branchId
        );
        expect(detail).toBeNull();

        const list = await branchReadService.listBranches(organizationId, {
          limit: 50,
          offset: 0,
        });
        expect(list.items.some((item) => item.id === branchId)).toBe(false);
      });
    });

    it("flips a legacy orphaned-link branch into the corpus (Ready) once the session's detail lands (graceful, no mutation)", async () => {
      await committedOrganizations.run(async () => {
        const organizationId = await createTestOrganization();
        const user = await createTestUser(organizationId);
        const { branchId, sessionId } = await withDb(async (db) => {
          const id = await seedRemoteEvidenceBranch(
            db,
            organizationId,
            "later-hydrated"
          );
          const sid = await linkSession(
            db,
            organizationId,
            id,
            "later-hydrated",
            { withDetail: false }
          );
          return { branchId: id, sessionId: sid };
        });

        await drainUntilQuiescent();
        const before = await branchReadService.getBranchDetail(
          organizationId,
          branchId
        );
        expect(before).toBeNull();

        await withDb(async (db) => {
          const computeTarget = await db.computeTarget.create({
            data: {
              organizationId,
              userId: user.id,
              machineName: "machine-later",
              platform: "darwin",
            },
            select: { id: true },
          });
          await db.sessionDetail.create({
            data: {
              organizationId,
              artifactId: sessionId,
              computeTargetId: computeTarget.id,
              externalSessionId: "ext-later-hydrated",
              harness: "claude",
              sessionStartedAt: PUSHED_AT,
              lastActivityAt: PUSHED_AT,
              sessionUpdatedAt: PUSHED_AT,
            },
            select: { artifactId: true },
          });
        });

        await drainUntilQuiescent();
        const after = await branchReadService.getBranchDetail(
          organizationId,
          branchId
        );
        expect(after?.dataState).toBe(BranchDataState.Ready);
        expect(after?.sessionIds).toEqual([sessionId]);
      });
    });
  }
);

function createTestOrganization(): Promise<string> {
  return committedOrganizations.create();
}
