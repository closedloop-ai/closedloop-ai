import {
  ArtifactType,
  LinkDirection,
  LinkType,
} from "@repo/api/src/types/artifact";
import { DocumentType } from "@repo/api/src/types/document";
import {
  GitHubPRState,
  ArtifactType as PrismaArtifactType,
  withDb,
} from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import { unwrapCreatedLink } from "@/__tests__/support/artifact-links/create-link.test-helpers";
import { windowForCursor } from "@/app/artifact-links/resolved-page";
import { artifactLinksService } from "@/app/artifact-links/service";
import { documentService } from "@/app/documents/document-service";
import {
  autoRollbackTransaction,
  createTestOrganization,
  createTestProject,
  createTestUser,
} from "../utils/db-helpers";

const env = keys();
const hasDatabase = !!env.DATABASE_URL;

async function setupTestData() {
  const testOrgId = await createTestOrganization();
  const testUser = await createTestUser(testOrgId);
  const testProjectId = await createTestProject(testOrgId, testUser.id);
  return { testOrgId, testProjectId, testUser };
}

async function seedGithubRepoForOrg(
  organizationId: string
): Promise<{ repositoryId: string }> {
  const suffix = organizationId.slice(0, 8);
  const installation = await withDb((db) =>
    db.gitHubInstallation.create({
      data: {
        organizationId,
        installationId: `install-${suffix}`,
        accountId: `acct-${suffix}`,
        accountLogin: "org",
        accountType: "Organization",
        senderLogin: "sender",
        senderId: "sender-id",
        repositories: {
          create: {
            githubRepoId: `repo-${suffix}`,
            fullName: `org/repo-${suffix}`,
            name: "repo",
            owner: "org",
            private: false,
          },
        },
      },
      include: { repositories: true },
    })
  );
  const repo = installation.repositories[0];
  if (!repo) {
    throw new Error("Failed to seed repository for test");
  }
  return { repositoryId: repo.id };
}

function createBranchArtifact(
  orgId: string,
  projectId: string,
  repositoryId: string,
  overrides: { title: string; number: number; githubId: string; url: string }
): Promise<{ id: string }> {
  return withDb(async (db) => {
    const artifact = await db.artifact.create({
      data: {
        organizationId: orgId,
        projectId,
        type: PrismaArtifactType.BRANCH,
        name: "feat/test",
        status: GitHubPRState.OPEN,
        externalUrl: overrides.url,
        branch: {
          create: {
            organizationId: orgId,
            repositoryFullName: `org/repo-${orgId.slice(0, 8)}`,
            repositoryId,
            branchName: "feat/test",
            baseBranch: "main",
          },
        },
        pullRequestDetails: {
          create: {
            organizationId: orgId,
            repositoryId,
            githubId: overrides.githubId,
            number: overrides.number,
            title: overrides.title,
            htmlUrl: overrides.url,
            prState: GitHubPRState.OPEN,
            isCurrent: true,
          },
        },
      },
      select: { id: true, pullRequestDetails: { select: { id: true } } },
    });
    const currentDetailId = artifact.pullRequestDetails[0]?.id ?? null;
    if (currentDetailId) {
      await db.branchDetail.update({
        where: { artifactId: artifact.id },
        data: { currentPullRequestDetailId: currentDetailId },
      });
    }
    return { id: artifact.id };
  });
}

async function createDocumentArtifact(
  orgId: string,
  userId: string,
  projectId: string,
  overrides: { type: DocumentType; title: string }
): Promise<{ id: string }> {
  const artifact = await documentService.create(orgId, userId, {
    projectId,
    type: overrides.type,
    title: overrides.title,
    content: "Content",
  });
  if (!artifact) {
    throw new Error("Failed to create document artifact");
  }
  return { id: artifact.id };
}

async function seedDirectionFixture(
  orgId: string,
  docId: string,
  prId: string
): Promise<{ produceLinkId: string }> {
  const produceLink = unwrapCreatedLink(
    await artifactLinksService.createLink(orgId, {
      sourceId: docId,
      targetId: prId,
      linkType: LinkType.Produces,
    })
  );
  unwrapCreatedLink(
    await artifactLinksService.createLink(orgId, {
      sourceId: prId,
      targetId: docId,
      linkType: LinkType.RelatesTo,
    })
  );
  return { produceLinkId: produceLink.id };
}

describe.skipIf(!hasDatabase)("ArtifactLink direction contract", () => {
  it("PR.targetLinks returns the producing document; PR.sourceLinks does not", async () => {
    await autoRollbackTransaction(async () => {
      const { testOrgId, testProjectId, testUser } = await setupTestData();
      const { repositoryId } = await seedGithubRepoForOrg(testOrgId);

      const doc = await createDocumentArtifact(
        testOrgId,
        testUser.id,
        testProjectId,
        { type: DocumentType.ImplementationPlan, title: "Plan" }
      );
      const pr = await createBranchArtifact(
        testOrgId,
        testProjectId,
        repositoryId,
        {
          title: "PR #1",
          number: 1,
          githubId: "gh-1",
          url: "https://github.com/org/repo/pull/1",
        }
      );
      await seedDirectionFixture(testOrgId, doc.id, pr.id);

      const prArtifact = await withDb((db) =>
        db.artifact.findUnique({
          where: { id: pr.id },
          select: {
            id: true,
            targetLinks: {
              where: {
                linkType: LinkType.Produces,
                source: { type: PrismaArtifactType.DOCUMENT },
              },
              select: { source: { select: { id: true, slug: true } } },
            },
            sourceLinks: {
              where: {
                linkType: LinkType.Produces,
                source: { type: PrismaArtifactType.DOCUMENT },
              },
              select: { source: { select: { id: true, slug: true } } },
            },
          },
        })
      );

      expect(prArtifact).not.toBeNull();
      expect(prArtifact?.targetLinks).toHaveLength(1);
      expect(prArtifact?.targetLinks[0]?.source.id).toBe(doc.id);
      expect(prArtifact?.sourceLinks).toHaveLength(0);
    });
  });

  it("Document.sourceLinks returns the produced PR; Document.targetLinks does not", async () => {
    await autoRollbackTransaction(async () => {
      const { testOrgId, testProjectId, testUser } = await setupTestData();
      const { repositoryId } = await seedGithubRepoForOrg(testOrgId);

      const doc = await createDocumentArtifact(
        testOrgId,
        testUser.id,
        testProjectId,
        { type: DocumentType.ImplementationPlan, title: "Plan" }
      );
      const pr = await createBranchArtifact(
        testOrgId,
        testProjectId,
        repositoryId,
        {
          title: "PR #2",
          number: 2,
          githubId: "gh-2",
          url: "https://github.com/org/repo/pull/2",
        }
      );
      await seedDirectionFixture(testOrgId, doc.id, pr.id);

      const docArtifact = await withDb((db) =>
        db.artifact.findUnique({
          where: { id: doc.id },
          select: {
            id: true,
            sourceLinks: {
              where: {
                linkType: LinkType.Produces,
                target: { type: PrismaArtifactType.BRANCH },
              },
              select: { target: { select: { id: true, slug: true } } },
            },
            targetLinks: {
              where: {
                linkType: LinkType.Produces,
                target: { type: PrismaArtifactType.BRANCH },
              },
              select: { target: { select: { id: true, slug: true } } },
            },
          },
        })
      );

      expect(docArtifact).not.toBeNull();
      expect(docArtifact?.sourceLinks).toHaveLength(1);
      expect(docArtifact?.sourceLinks[0]?.target.id).toBe(pr.id);
      expect(docArtifact?.targetLinks).toHaveLength(0);
    });
  });

  describe("findResolvedLinksPage direction slices", () => {
    it("doc + Target returns outgoing PRODUCES; doc + Source excludes it", async () => {
      await autoRollbackTransaction(async () => {
        const { testOrgId, testProjectId, testUser } = await setupTestData();
        const { repositoryId } = await seedGithubRepoForOrg(testOrgId);

        const doc = await createDocumentArtifact(
          testOrgId,
          testUser.id,
          testProjectId,
          { type: DocumentType.ImplementationPlan, title: "Plan" }
        );
        const pr = await createBranchArtifact(
          testOrgId,
          testProjectId,
          repositoryId,
          {
            title: "PR #4",
            number: 4,
            githubId: "gh-4",
            url: "https://github.com/org/repo/pull/4",
          }
        );
        await seedDirectionFixture(testOrgId, doc.id, pr.id);

        const { items: outgoing } =
          await artifactLinksService.findResolvedLinksPage(
            testOrgId,
            doc.id,
            LinkDirection.Target,
            windowForCursor(),
            LinkType.Produces
          );
        expect(outgoing).toHaveLength(1);
        expect(outgoing[0]?.source.id).toBe(doc.id);
        expect(outgoing[0]?.target.id).toBe(pr.id);
        expect(outgoing[0]?.target.type).toBe(ArtifactType.Branch);

        const { items: incomingProduces } =
          await artifactLinksService.findResolvedLinksPage(
            testOrgId,
            doc.id,
            LinkDirection.Source,
            windowForCursor(),
            LinkType.Produces
          );
        expect(incomingProduces).toHaveLength(0);
      });
    });

    it("pr + Source returns incoming PRODUCES; pr + Target excludes it", async () => {
      await autoRollbackTransaction(async () => {
        const { testOrgId, testProjectId, testUser } = await setupTestData();
        const { repositoryId } = await seedGithubRepoForOrg(testOrgId);

        const doc = await createDocumentArtifact(
          testOrgId,
          testUser.id,
          testProjectId,
          { type: DocumentType.ImplementationPlan, title: "Plan" }
        );
        const pr = await createBranchArtifact(
          testOrgId,
          testProjectId,
          repositoryId,
          {
            title: "PR #5",
            number: 5,
            githubId: "gh-5",
            url: "https://github.com/org/repo/pull/5",
          }
        );
        await seedDirectionFixture(testOrgId, doc.id, pr.id);

        const { items: incoming } =
          await artifactLinksService.findResolvedLinksPage(
            testOrgId,
            pr.id,
            LinkDirection.Source,
            windowForCursor(),
            LinkType.Produces
          );
        expect(incoming).toHaveLength(1);
        expect(incoming[0]?.source.id).toBe(doc.id);
        expect(incoming[0]?.source.type).toBe(ArtifactType.Document);
        expect(incoming[0]?.target.id).toBe(pr.id);

        const { items: outgoingProduces } =
          await artifactLinksService.findResolvedLinksPage(
            testOrgId,
            pr.id,
            LinkDirection.Target,
            windowForCursor(),
            LinkType.Produces
          );
        expect(outgoingProduces).toHaveLength(0);
      });
    });

    it("Both direction returns the same link once regardless of starting side", async () => {
      await autoRollbackTransaction(async () => {
        const { testOrgId, testProjectId, testUser } = await setupTestData();
        const { repositoryId } = await seedGithubRepoForOrg(testOrgId);

        const doc = await createDocumentArtifact(
          testOrgId,
          testUser.id,
          testProjectId,
          { type: DocumentType.ImplementationPlan, title: "Plan" }
        );
        const pr = await createBranchArtifact(
          testOrgId,
          testProjectId,
          repositoryId,
          {
            title: "PR #6",
            number: 6,
            githubId: "gh-6",
            url: "https://github.com/org/repo/pull/6",
          }
        );
        const { produceLinkId } = await seedDirectionFixture(
          testOrgId,
          doc.id,
          pr.id
        );

        const { items: fromDoc } =
          await artifactLinksService.findResolvedLinksPage(
            testOrgId,
            doc.id,
            LinkDirection.Both,
            windowForCursor(),
            LinkType.Produces
          );
        const { items: fromPr } =
          await artifactLinksService.findResolvedLinksPage(
            testOrgId,
            pr.id,
            LinkDirection.Both,
            windowForCursor(),
            LinkType.Produces
          );

        expect(fromDoc).toHaveLength(1);
        expect(fromPr).toHaveLength(1);
        expect(fromDoc[0]?.id).toBe(produceLinkId);
        expect(fromPr[0]?.id).toBe(produceLinkId);
      });
    });
  });
});
