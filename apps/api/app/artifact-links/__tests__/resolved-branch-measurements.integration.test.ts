import {
  ArtifactType as ApiArtifactType,
  BranchPushSource,
  LinkDirection,
  LinkType,
} from "@repo/api/src/types/artifact";
import { BranchStatus } from "@repo/api/src/types/branch";
import {
  BranchViewCheckKind,
  BranchViewChecksProviderState,
} from "@repo/api/src/types/branch-check-projection";
import { ChecksStatus } from "@repo/api/src/types/branch-checks";
import { FileChangeStatus } from "@repo/api/src/types/branch-view";
import { IssueStatus } from "@repo/api/src/types/document";
import { ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import {
  autoRollbackTransaction,
  createTestOrganization,
} from "@/__tests__/utils/db-helpers";
import { windowForCursor } from "@/app/artifact-links/resolved-page";
import { artifactLinksService } from "@/app/artifact-links/service";
import {
  type BranchMeasurementEndpoint,
  readBranchEndpointMeasurements,
} from "@/app/branches/branch-endpoint-measurements";
import { projectSelectedPullRequestChecks } from "@/app/branches/branch-read-service/selected-pull-request-checks-projection";
import { branchStoredChecksDetailSelect } from "@/app/branches/branch-stored-checks-select";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const SEEDED_AT = new Date("2026-07-01T00:00:00.000Z");
const HEAD_SHA = "a".repeat(40);
const OLD_HEAD_SHA = "b".repeat(40);

type SeededBranch = {
  name: string;
  fileCacheHeadSha: string;
  pullRequestHeadSha: string;
  pointer?: boolean;
};

describeIfDb("findResolvedLinksPage branch measurements", () => {
  it("serves the measured checks and file-cache lines of a current branch", async () => {
    await autoRollbackTransaction(async () => {
      const organizationId = await createTestOrganization();
      const issueId = await seedIssue(organizationId);
      const branchId = await seedBranch(organizationId, {
        name: "current",
        fileCacheHeadSha: HEAD_SHA,
        pullRequestHeadSha: HEAD_SHA,
      });
      await seedLink(organizationId, issueId, branchId);

      const branch = await readBranchEndpoint(organizationId, issueId, true);

      expect(branch?.measurements).toEqual({
        pullRequest: expect.objectContaining({ number: 42 }),
        checksStatus: ChecksStatus.Failing,
        checksPassed: 2,
        checksTotal: 3,
        additions: 12,
        deletions: 8,
      });
    });
  });

  it("serves unknown checks and the pull request's lines when neither cache is the pull request's head", async () => {
    await autoRollbackTransaction(async () => {
      const organizationId = await createTestOrganization();
      const issueId = await seedIssue(organizationId);
      const branchId = await seedBranch(organizationId, {
        name: "stale",
        fileCacheHeadSha: OLD_HEAD_SHA,
        pullRequestHeadSha: OLD_HEAD_SHA,
      });
      await seedLink(organizationId, issueId, branchId);

      const branch = await readBranchEndpoint(organizationId, issueId, true);

      expect(branch?.measurements).toEqual({
        pullRequest: expect.objectContaining({ number: 42 }),
        checksStatus: null,
        checksPassed: null,
        checksTotal: null,
        additions: 7,
        deletions: 2,
      });
    });
  });

  it("measures through the owned pull request the Branch detail selects, not the pointer", async () => {
    await autoRollbackTransaction(async () => {
      const organizationId = await createTestOrganization();
      const issueId = await seedIssue(organizationId);
      const branchId = await seedBranch(organizationId, {
        name: "unpointed",
        fileCacheHeadSha: HEAD_SHA,
        pullRequestHeadSha: HEAD_SHA,
        pointer: false,
      });
      await seedLink(organizationId, issueId, branchId);

      const branch = await readBranchEndpoint(organizationId, issueId, true);

      expect(branch?.currentPullRequest).toBeNull();
      expect(branch?.measurements).toMatchObject({
        pullRequest: { number: 42, repositoryFullName: "acme/unpointed" },
        checksPassed: 2,
        checksTotal: 3,
      });
    });
  });

  it("omits measurements unless the read opts in", async () => {
    await autoRollbackTransaction(async () => {
      const organizationId = await createTestOrganization();
      const issueId = await seedIssue(organizationId);
      const branchId = await seedBranch(organizationId, {
        name: "unrequested",
        fileCacheHeadSha: HEAD_SHA,
        pullRequestHeadSha: HEAD_SHA,
      });
      await seedLink(organizationId, issueId, branchId);

      const branch = await readBranchEndpoint(organizationId, issueId, false);

      expect(branch?.branchName).toBe("unrequested");
      expect(branch).not.toHaveProperty("measurements");
    });
  });

  it("measures each organization's own branch and never reads the other's rows", async () => {
    await autoRollbackTransaction(async () => {
      const organizationId = await createTestOrganization();
      const otherOrganizationId = await createTestOrganization();
      const branchId = await seedBranch(organizationId, {
        name: "mine",
        fileCacheHeadSha: HEAD_SHA,
        pullRequestHeadSha: HEAD_SHA,
      });
      const otherBranchId = await seedBranch(otherOrganizationId, {
        name: "theirs",
        fileCacheHeadSha: HEAD_SHA,
        pullRequestHeadSha: HEAD_SHA,
      });
      const endpoints = await loadBranchEndpoints([branchId, otherBranchId]);

      const own = await readBranchEndpointMeasurements(
        organizationId,
        endpoints
      );

      expect(own.get(branchId)).toMatchObject({
        pullRequest: expect.objectContaining({ number: 42 }),
        checksPassed: 2,
        additions: 12,
      });
      expect([...own.keys()]).toEqual([branchId]);
      const forged = await readBranchEndpointMeasurements(
        organizationId,
        endpoints.map((endpoint) => ({ ...endpoint, organizationId }))
      );
      expect(forged.get(otherBranchId)).toMatchObject({
        pullRequest: null,
        checksStatus: null,
        checksPassed: null,
        additions: null,
        deletions: null,
      });
    });
  });

  it.each([
    [
      "a window spent on an earlier head's rows",
      {
        stale: 201,
        current: ["SUCCESS", "SUCCESS", "SUCCESS"],
        currentFrom: 300,
      },
    ],
    [
      "a failure past the detail's fold",
      {
        stale: 0,
        current: [
          ...Array.from({ length: 250 }, () => "SUCCESS"),
          "FAILURE",
          ...Array.from({ length: 49 }, () => "SUCCESS"),
        ],
        currentFrom: 0,
      },
    ],
    [
      "a short population",
      { stale: 5, current: ["SUCCESS", "FAILURE"], currentFrom: 0 },
    ],
  ])("agrees with the Branch detail's checks on %s", async (_name, checks) => {
    await autoRollbackTransaction(async () => {
      const organizationId = await createTestOrganization();
      const branchId = await seedBranch(organizationId, {
        name: "parity",
        fileCacheHeadSha: HEAD_SHA,
        pullRequestHeadSha: HEAD_SHA,
      });
      await replaceChecks(branchId, checks);

      const [endpoint] = await loadBranchEndpoints([branchId]);
      const card = (
        await readBranchEndpointMeasurements(organizationId, [endpoint])
      ).get(branchId);
      const detail = projectSelectedPullRequestChecks(
        await withDb((db) =>
          db.branchDetail.findUniqueOrThrow({
            where: { artifactId: branchId },
            select: {
              checksDetailHeadSha: true,
              checksDetailTotalCount: true,
              ...branchStoredChecksDetailSelect,
            },
          })
        ),
        HEAD_SHA
      );

      expect({
        checksStatus: card?.checksStatus,
        checksPassed: card?.checksPassed,
        checksTotal: card?.checksTotal,
      }).toEqual({
        checksStatus: detail.checksStatus,
        checksPassed: detail.checksPassed,
        checksTotal: detail.checksTotal,
      });
    });
  });

  it("folds the check window at the links read's head, not one persisted after it", async () => {
    await autoRollbackTransaction(async () => {
      const organizationId = await createTestOrganization();
      const branchId = await seedBranch(organizationId, {
        name: "moved-head",
        fileCacheHeadSha: HEAD_SHA,
        pullRequestHeadSha: HEAD_SHA,
      });
      const [endpoint] = await loadBranchEndpoints([branchId]);
      await withDb((db) =>
        db.branchDetail.update({
          where: { artifactId: branchId },
          data: { checksDetailHeadSha: "c".repeat(40) },
          select: { artifactId: true },
        })
      );

      const card = (
        await readBranchEndpointMeasurements(organizationId, [endpoint])
      ).get(branchId);

      expect(card).toMatchObject({
        checksStatus: ChecksStatus.Failing,
        checksPassed: 2,
        checksTotal: 3,
      });
    });
  });
});

async function replaceChecks(
  branchId: string,
  checks: { stale: number; current: readonly string[]; currentFrom: number }
): Promise<void> {
  await withDb(async (db) => {
    await db.branchStatusCheck.deleteMany({
      where: { branchArtifactId: branchId },
    });
    await db.branchStatusCheck.createMany({
      data: [
        ...Array.from({ length: checks.stale }, (_, position) => ({
          headSha: OLD_HEAD_SHA,
          conclusion: "SUCCESS",
          position,
        })),
        ...checks.current.map((conclusion, index) => ({
          headSha: HEAD_SHA,
          conclusion,
          position: checks.currentFrom + index,
        })),
      ].map((row, index) => ({
        ...row,
        branchArtifactId: branchId,
        providerKey: `check-${index}`,
        kind: BranchViewCheckKind.CheckRun,
        name: `check ${index}`,
        status: "COMPLETED",
      })),
    });
    await db.branchDetail.update({
      where: { artifactId: branchId },
      data: { checksDetailTotalCount: checks.current.length },
      select: { artifactId: true },
    });
  });
}

async function loadBranchEndpoints(
  branchIds: readonly string[]
): Promise<BranchMeasurementEndpoint[]> {
  const rows = await withDb((db) =>
    db.branchDetail.findMany({ where: { artifactId: { in: [...branchIds] } } })
  );
  return rows.map((branch) => ({
    id: branch.artifactId,
    organizationId: branch.organizationId,
    type: ArtifactType.BRANCH,
    branch,
  }));
}

async function readBranchEndpoint(
  organizationId: string,
  issueId: string,
  branchMeasurements: boolean
) {
  const page = await artifactLinksService.findResolvedLinksPage(
    organizationId,
    issueId,
    LinkDirection.Both,
    windowForCursor(),
    undefined,
    { branchMeasurements }
  );
  return page.items
    .map((link) => link.target)
    .find((endpoint) => endpoint.type === ApiArtifactType.Branch)?.branch;
}

async function seedIssue(organizationId: string): Promise<string> {
  const issue = await withDb((db) =>
    db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.DOCUMENT,
        name: "Issue",
        status: IssueStatus.Todo,
      },
      select: { id: true },
    })
  );
  return issue.id;
}

async function seedLink(
  organizationId: string,
  sourceId: string,
  targetId: string
): Promise<void> {
  await withDb((db) =>
    db.artifactLink.create({
      data: {
        organizationId,
        sourceId,
        targetId,
        linkType: LinkType.RelatesTo,
      },
      select: { id: true },
    })
  );
}

async function seedBranch(
  organizationId: string,
  seeded: SeededBranch
): Promise<string> {
  return await withDb(async (db) => {
    const artifact = await db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.BRANCH,
        name: seeded.name,
        status: BranchStatus.Open,
      },
      select: { id: true },
    });
    await db.branchDetail.create({
      data: {
        artifactId: artifact.id,
        organizationId,
        repositoryFullName: `acme/${seeded.name}`,
        branchName: seeded.name,
        firstPushedAt: SEEDED_AT,
        pushSource: BranchPushSource.Session,
        lastActivityAt: SEEDED_AT,
        headSha: HEAD_SHA,
        fileCacheHeadSha: seeded.fileCacheHeadSha,
        fileCacheFileCount: 2,
        checksDetailHeadSha: HEAD_SHA,
        checksDetailTotalCount: 3,
        checksDetailProviderState: BranchViewChecksProviderState.Available,
        checksDetailUpdatedAt: SEEDED_AT,
      },
      select: { artifactId: true },
    });
    await db.branchFileChange.createMany({
      data: [
        [10, 5],
        [2, 3],
      ].map(([additions, deletions], index) => ({
        branchArtifactId: artifact.id,
        headSha: seeded.fileCacheHeadSha,
        path: `src/file-${index}.ts`,
        status: FileChangeStatus.Modified,
        additions,
        deletions,
      })),
    });
    await db.branchStatusCheck.createMany({
      data: ["SUCCESS", "SUCCESS", "FAILURE"].map((conclusion, position) => ({
        branchArtifactId: artifact.id,
        headSha: HEAD_SHA,
        providerKey: `check-${position}`,
        kind: BranchViewCheckKind.CheckRun,
        name: `check ${position}`,
        status: "COMPLETED",
        conclusion,
        position,
      })),
    });
    const pullRequest = await db.pullRequestDetail.create({
      data: {
        organizationId,
        branchArtifactId: artifact.id,
        number: 42,
        repositoryFullName: `acme/${seeded.name}`,
        headRefOid: seeded.pullRequestHeadSha,
        additions: 7,
        deletions: 2,
        changedFiles: 1,
        isCurrent: true,
      },
      select: { id: true },
    });
    if (seeded.pointer !== false) {
      await db.branchDetail.update({
        where: { artifactId: artifact.id },
        data: { currentPullRequestDetailId: pullRequest.id },
        select: { artifactId: true },
      });
    }
    return artifact.id;
  });
}
