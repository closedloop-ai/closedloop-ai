import { BranchPushSource } from "@repo/api/src/types/artifact";
import { BranchStatus } from "@repo/api/src/types/branch";
import {
  BranchListPageMode,
  BranchListSortDirection,
  BranchListSortKey,
} from "@repo/api/src/types/branch-list-contract";
import { GitHubPRState } from "@repo/api/src/types/github";
import {
  ArtifactType,
  GitHubInstallationStatus,
  Prisma,
  withDb,
} from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import { persistedGitHubRepositoryAuthority } from "@/__tests__/fixtures/repository-default-authority";
import { drainUntilQuiescent } from "@/__tests__/support/stored-values/drain-until-quiescent";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
  linkValidSessionToBranch,
} from "@/__tests__/utils/db-helpers";
import { branchSelectedPullRequestLateralSql } from "@/app/branches/branch-associated-pull-request-sql";
import type { BranchListOperationQuery } from "@/app/branches/branch-list-query";
import { branchListStoredDimensionCteSql } from "@/app/branches/branch-list-sql/branch-list-stored-dimension-sql";
import { toBranchServerPageQuery } from "@/app/branches/branch-server-page-query";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;
const committedOrganizations = createCommittedTestOrganizationTracker();

afterEach(() => committedOrganizations.cleanup());

const NOW = new Date("2026-08-20T12:00:00.000Z");
const TENANT_REPOSITORY_DISPLAY_NAME = "Acme/Widgets";
const TENANT_REPOSITORY = "acme/widgets";
const TENANT_STALE_REPOSITORY = "acme/widgets-before-rename";
const FOREIGN_REPOSITORY = "evil-org/secret-repo";
const TENANT_GITHUB_REPO_ID = "github-repo-acme-widgets";

type DimensionRow = { id: string; repository: string };
type SelectedPullRequestRow = { number: number | null };

function operationQuery(): BranchListOperationQuery {
  return {
    pageMode: BranchListPageMode.Server,
    limit: 25,
    offset: 0,
    sortKey: BranchListSortKey.Name,
    sortDir: BranchListSortDirection.Asc,
    evaluationNow: NOW,
  } as BranchListOperationQuery;
}

function readDimensionRows(organizationId: string): Promise<DimensionRow[]> {
  return withDb((db) =>
    db.$queryRaw<DimensionRow[]>(Prisma.sql`
      SELECT dims.id::text AS id, dims.repository
      FROM (${branchListStoredDimensionCteSql(organizationId, operationQuery(), NOW, toBranchServerPageQuery(operationQuery()))}) dims
    `)
  );
}

function readSelectedPullRequest(
  branchArtifactId: string
): Promise<SelectedPullRequestRow[]> {
  return withDb((db) =>
    db.$queryRaw<SelectedPullRequestRow[]>(Prisma.sql`
      SELECT selected_pull_request.number
      FROM artifacts a
      INNER JOIN branch_detail b ON b.artifact_id = a.id
      LEFT JOIN LATERAL (${branchSelectedPullRequestLateralSql()})
        selected_pull_request ON TRUE
      WHERE a.id = ${branchArtifactId}::uuid
    `)
  );
}

async function createInstallationRepository(params: {
  organizationId: string;
  fullName: string;
  githubRepoId: string;
}): Promise<string> {
  return await withDb(async (db) => {
    const installation = await db.gitHubInstallation.create({
      data: {
        organizationId: params.organizationId,
        installationId: `installation-${params.organizationId}`,
        accountId: `account-${params.organizationId}`,
        accountLogin: params.fullName.split("/")[0] ?? "acme",
        accountType: "Organization",
        senderLogin: "fixture-user",
        senderId: `sender-${params.organizationId}`,
        status: GitHubInstallationStatus.ACTIVE,
      },
      select: { id: true },
    });
    const repository = await db.gitHubInstallationRepository.create({
      data: {
        installationId: installation.id,
        ...persistedGitHubRepositoryAuthority({
          githubRepoId: params.githubRepoId,
          fullName: params.fullName,
        }),
        name: params.fullName.split("/").at(-1) ?? params.fullName,
        owner: params.fullName.split("/")[0] ?? "acme",
        private: false,
      },
      select: { id: true },
    });
    return repository.id;
  });
}

async function seedRepositoryAuthority(organizationId: string) {
  await withDb((db) =>
    db.publicRepository.create({
      data: {
        organizationId,
        ...persistedGitHubRepositoryAuthority({
          githubRepoId: TENANT_GITHUB_REPO_ID,
          fullName: TENANT_REPOSITORY,
        }),
        owner: "acme",
        name: "widgets",
        htmlUrl: `https://github.com/${TENANT_REPOSITORY}`,
      },
      select: { id: true },
    })
  );
}

async function seedBranch(params: {
  organizationId: string;
  userId: string;
  branchName: string;
  branchRepositoryId: string;
  branchRepositoryFullName: string;
  pullRequestRepositoryFullName: string;
  pullRequestNumber: number;
}): Promise<string> {
  const artifactId = await withDb(async (db) => {
    const artifact = await db.artifact.create({
      data: {
        organizationId: params.organizationId,
        type: ArtifactType.BRANCH,
        name: params.branchName,
        status: BranchStatus.Open,
      },
      select: { id: true },
    });
    await db.branchDetail.create({
      data: {
        artifactId: artifact.id,
        organizationId: params.organizationId,
        repositoryFullName: params.branchRepositoryFullName,
        repositoryId: params.branchRepositoryId,
        branchName: params.branchName,
        firstPushedAt: new Date(NOW.getTime() - 86_400_000),
        pushSource: BranchPushSource.Session,
        lastActivityAt: NOW,
      },
      select: { artifactId: true },
    });
    await db.pullRequestDetail.create({
      data: {
        organizationId: params.organizationId,
        branchArtifactId: artifact.id,
        number: params.pullRequestNumber,
        prState: GitHubPRState.Open,
        isDraft: false,
        repositoryFullName: params.pullRequestRepositoryFullName,
        githubCreatedAt: new Date(NOW.getTime() - 86_400_000),
        lastVerifiedAt: new Date(NOW.getTime() - 1_800_000),
      },
      select: { id: true },
    });
    return artifact.id;
  });
  await linkValidSessionToBranch({
    organizationId: params.organizationId,
    branchArtifactId: artifactId,
    userId: params.userId,
    label: params.branchName,
  });
  await drainUntilQuiescent();
  return artifactId;
}

describeIfDb(
  "branch repository joins are scoped to the artifact's tenant",
  () => {
    it("degrades a cross-tenant repository pointer instead of reading its name", async () => {
      const tenantOrganizationId = await committedOrganizations.create();
      const foreignOrganizationId = await committedOrganizations.create();
      const foreignRepositoryId = await createInstallationRepository({
        organizationId: foreignOrganizationId,
        fullName: FOREIGN_REPOSITORY,
        githubRepoId: "github-repo-evil-secret",
      });
      const tenantRepositoryId = await createInstallationRepository({
        organizationId: tenantOrganizationId,
        fullName: TENANT_REPOSITORY_DISPLAY_NAME,
        githubRepoId: TENANT_GITHUB_REPO_ID,
      });
      await seedRepositoryAuthority(tenantOrganizationId);
      const user = await createTestUser(tenantOrganizationId);
      const seed = (
        branchName: string,
        branchRepositoryId: string,
        branchRepositoryFullName: string,
        pullRequestRepositoryFullName: string,
        pullRequestNumber: number
      ) =>
        seedBranch({
          organizationId: tenantOrganizationId,
          userId: user.id,
          branchName,
          branchRepositoryId,
          branchRepositoryFullName,
          pullRequestRepositoryFullName,
          pullRequestNumber,
        });
      const [
        relationControlBranchId,
        adoptsOwnBranchId,
        adoptsForeignBranchId,
        facetedBranchId,
      ] = await Promise.all([
        seed(
          "feat/relation-control",
          tenantRepositoryId,
          TENANT_STALE_REPOSITORY,
          TENANT_REPOSITORY,
          1
        ),
        seed(
          "feat/adopts-own-pull-request",
          foreignRepositoryId,
          TENANT_REPOSITORY,
          TENANT_REPOSITORY,
          2
        ),
        seed(
          "feat/adopts-foreign-pull-request",
          foreignRepositoryId,
          TENANT_REPOSITORY,
          FOREIGN_REPOSITORY,
          3
        ),
        seed(
          "feat/faceted",
          tenantRepositoryId,
          TENANT_REPOSITORY,
          TENANT_REPOSITORY,
          4
        ),
      ]);

      const [
        dimensionRows,
        relationControl,
        adoptsOwn,
        adoptsForeign,
        faceted,
      ] = await Promise.all([
        readDimensionRows(tenantOrganizationId),
        readSelectedPullRequest(relationControlBranchId),
        readSelectedPullRequest(adoptsOwnBranchId),
        readSelectedPullRequest(adoptsForeignBranchId),
        readSelectedPullRequest(facetedBranchId),
      ]);
      const repositoryById = new Map(
        dimensionRows.map((row) => [row.id, row.repository])
      );

      expect(relationControl[0]?.number).toBe(1);
      expect(faceted[0]?.number).toBe(4);
      expect(repositoryById.get(facetedBranchId)).toBe(
        TENANT_REPOSITORY_DISPLAY_NAME
      );

      expect(adoptsOwn[0]?.number).toBe(2);

      expect(adoptsForeign[0]?.number).toBeNull();
      expect([...repositoryById.values()]).not.toContain(FOREIGN_REPOSITORY);
    });
  }
);
