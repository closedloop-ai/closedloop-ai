import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from "vitest";

const { mockWithDbTx } = vi.hoisted(() => ({ mockWithDbTx: vi.fn() }));

vi.mock("@/app/branches/branch-detail-signal", () => ({
  emitBranchDetailChanged: vi.fn(),
}));

vi.mock(
  "@/app/webhooks/github/handlers/pull-request-branch-owner-seed",
  () => ({
    seedPullRequestBranchOwner: vi.fn().mockResolvedValue(undefined),
  })
);

vi.mock("@repo/database", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const mockWithDb = Object.assign(vi.fn(), { tx: mockWithDbTx });
  return {
    Prisma: actual.Prisma,
    ArtifactType: {
      DOCUMENT: "DOCUMENT",
      BRANCH: "BRANCH",

      DEPLOYMENT: "DEPLOYMENT",
    },
    GitHubInstallationStatus: {
      ACTIVE: "ACTIVE",
    },
    ArtifactSubtype: {
      PRD: "PRD",
      IMPLEMENTATION_PLAN: "IMPLEMENTATION_PLAN",
      TEMPLATE: "TEMPLATE",
      FEATURE: "FEATURE",
    },
    ChecksStatus: {
      UNKNOWN: "UNKNOWN",
      PENDING: "PENDING",
      PASSING: "PASSING",
      FAILING: "FAILING",
    },
    withDb: mockWithDb,
  };
});

vi.mock("@/app/artifact-links/link-origin-stamp", () => ({
  stampArtifactLinkOrigin: vi.fn(),
}));

vi.mock("@repo/github/artifact-reference-parser", () => ({
  parseArtifactReferences: vi.fn().mockReturnValue([]),
}));

vi.mock("@/lib/slug-generator", () => ({
  generateSlug: vi.fn().mockResolvedValue("WORK-99"),
}));

vi.mock("@/lib/artifact-adapters", () => ({
  documentWhere: (where: DocumentWhere) => ({ ...where, type: "DOCUMENT" }),
}));

vi.mock("@/app/branches/branch-service", () => ({
  branchService: {
    upsertBranchArtifact: vi.fn().mockResolvedValue({
      ok: true,
      value: { id: "new-branch-artifact-id" },
    }),
  },
}));

vi.mock("@/app/branches/pull-request-author-identity", () => ({
  ensurePullRequestAuthorIdentity: vi.fn(),
}));

vi.mock(
  "@/app/webhooks/github/handlers/pull-request-label-reconciliation",
  () => ({
    reconcilePullRequestLabelsForWebhook: vi.fn().mockResolvedValue(undefined),
  })
);

vi.mock("@/app/webhooks/github/handlers/branch-activity-producer", () => ({
  GitHubBranchActivityEventName: { PullRequest: "pull_request" },
  persistGitHubBranchActivity: vi.fn().mockResolvedValue({
    status: "persisted",
    persistenceStatus: "inserted",
  }),
}));

import {
  ARTIFACT_LINK_ORIGIN_METADATA_KEY,
  ArtifactLinkOrigin,
  LinkType,
} from "@repo/api/src/types/artifact";
import { DocumentType } from "@repo/api/src/types/document";
import { SlugPrefix } from "@repo/api/src/types/slug-prefix";
import { parseArtifactReferences } from "@repo/github/artifact-reference-parser";
import {
  createPullRequestWebhookTx,
  pullRequestWebhookWriteMocks,
} from "@/__tests__/support/webhooks/github/pull-request-handler.test-mocks";
import { stampArtifactLinkOrigin } from "@/app/artifact-links/link-origin-stamp";
import { branchService } from "@/app/branches/branch-service";
import {
  GitHubBranchActivityEventName,
  persistGitHubBranchActivity,
} from "@/app/webhooks/github/handlers/branch-activity-producer";
import { handlePullRequest } from "@/app/webhooks/github/handlers/pull-request-handler";
import {
  createPullRequest,
  createPullRequestClosedEvent,
  createPullRequestEditedEvent,
  createPullRequestOpenedEvent,
  createPullRequestReopenedEvent,
  createRepository,
} from "../fixtures/github-webhook-fixtures";
import { makePrDetailRow } from "../utils/pr-detail-helpers";
import { handleAuthoritativePullRequest } from "./webhook-pull-request-authority-fixture";

const mockParseArtifactReferences = parseArtifactReferences as Mock;
const mockUpsertBranchArtifact = branchService.upsertBranchArtifact as Mock;
const mockPersistGitHubBranchActivity = persistGitHubBranchActivity as Mock;

let mockTx: ReturnType<typeof createPullRequestWebhookTx>;

function webhookWriteMocks() {
  return pullRequestWebhookWriteMocks(mockTx, mockUpsertBranchArtifact);
}

describe("handlePullRequest", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mockParseArtifactReferences.mockReturnValue([]);
    mockUpsertBranchArtifact.mockResolvedValue({
      ok: true,
      value: { id: "new-branch-artifact-id" },
    });

    mockTx = createPullRequestWebhookTx();

    mockWithDbTx.mockImplementation((callback: TxCallback) => callback(mockTx));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("plan reference linkage", () => {
    const ORG_ID = "org-uuid-link";
    const REPO_ID = "repo-uuid-link";
    const ARTIFACT_ID = "artifact-uuid-link";

    function setupRepoMock() {
      mockTx.gitHubInstallationRepository.findFirst.mockResolvedValue({
        fullName: "acme/widgets",
        id: REPO_ID,
        installation: { organizationId: ORG_ID },
      });
    }

    function providerIdentityWriteSnapshot() {
      const identityWrites = [
        mockTx.pullRequestDetail.updateMany,
        mockTx.branchDetail.updateMany,
      ];
      const pullRequestData =
        mockTx.pullRequestDetail.updateMany.mock.calls[0]?.[0]?.data;
      const branchData =
        mockTx.branchDetail.updateMany.mock.calls[0]?.[0]?.data;
      return {
        branchIdentityWriteCount:
          mockTx.branchDetail.updateMany.mock.calls.length,
        branchRepositoryId: branchData?.repositoryId,
        hasProviderGithubId: typeof pullRequestData?.githubId === "string",
        nonIdentityWriteCount: webhookWriteMocks()
          .filter((candidate) => !identityWrites.includes(candidate))
          .reduce((count, write) => count + write.mock.calls.length, 0),
        pullRequestIdentityWriteCount:
          mockTx.pullRequestDetail.updateMany.mock.calls.length,
        pullRequestRepositoryFullName: pullRequestData?.repositoryFullName,
        pullRequestRepositoryId: pullRequestData?.repositoryId,
      };
    }

    const expectedProviderIdentityWriteSnapshot = {
      branchIdentityWriteCount: 1,
      branchRepositoryId: REPO_ID,
      hasProviderGithubId: true,
      nonIdentityWriteCount: 0,
      pullRequestIdentityWriteCount: 1,
      pullRequestRepositoryFullName: "acme/widgets",
      pullRequestRepositoryId: REPO_ID,
    };

    function setupArtifactMock(
      overrides?: Partial<{
        id: string;
        type: string;
        subtype: string;
        organizationId: string;
        projectId: string | null;
        slug: string;
      }>
    ) {
      const documentRow = {
        id: ARTIFACT_ID,
        type: "DOCUMENT",
        subtype: "IMPLEMENTATION_PLAN",
        name: "Test Plan",
        organizationId: ORG_ID,
        projectId: "project-uuid-link",
        assigneeId: null,
        createdById: "user-uuid-link",
        slug: "PLAN-42",
        ...overrides,
      };
      mockTx.artifact.findFirst.mockImplementation((args: unknown) => {
        const where = (args as { where?: { slug?: unknown } } | undefined)
          ?.where;
        if (where && "slug" in where) {
          return Promise.resolve(documentRow);
        }
        return Promise.resolve(null);
      });
    }

    function setupPlanRef(slug = "PLN-42") {
      mockParseArtifactReferences.mockReturnValue([
        {
          slug,
          prefix: SlugPrefix.Plan,
          docType: DocumentType.ImplementationPlan,
          matchType: "slug",
          source: "title",
        },
      ]);
    }

    function setupFeatureRef(slug = "FEA-42") {
      mockParseArtifactReferences.mockReturnValue([
        {
          slug,
          prefix: SlugPrefix.Feature,
          docType: DocumentType.Feature,
          matchType: "slug",
          source: "title",
        },
      ]);
    }

    function setupLinkageMocks() {
      mockTx.artifactLink.findFirst.mockResolvedValue(null);
      mockTx.artifactLink.create.mockResolvedValue({});
    }

    it("links PR opened with valid PLAN slug to artifact", async () => {
      setupRepoMock();
      setupPlanRef();
      setupArtifactMock();
      setupLinkageMocks();
      mockTx.pullRequestDetail.findUnique.mockResolvedValue(null);
      mockTx.artifact.create.mockResolvedValue({
        id: "new-pr-artifact-id",
      });

      const event = createPullRequestOpenedEvent(
        createPullRequest({
          id: 9001,
          number: 100,
          title: "PLAN-42: Add feature",
        }),
        { repository: createRepository(789) }
      );
      await handleAuthoritativePullRequest(event);

      expect(mockUpsertBranchArtifact).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId: ORG_ID,
          repositoryId: null,
          pullRequestRepositoryId: REPO_ID,
          branchName: "feature-branch",
          projectFillOnly: true,
          sourceArtifactId: ARTIFACT_ID,
          sourceLinkOrigin: ArtifactLinkOrigin.GithubPullRequestReference,
          createdById: "user-uuid-link",
          pullRequest: expect.objectContaining({
            githubId: "9001",
            number: 100,
          }),
        })
      );

      expect(mockTx.artifactLink.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            organizationId: ORG_ID,
            sourceId: ARTIFACT_ID,
            linkType: LinkType.Produces,
            sortOrder: 0,
            metadata: {
              [ARTIFACT_LINK_ORIGIN_METADATA_KEY]:
                ArtifactLinkOrigin.GithubPullRequestReference,
            },
          }),
        })
      );
    });

    it("links PR edited to add plan reference retroactively", async () => {
      setupRepoMock();
      setupPlanRef();
      setupArtifactMock();
      setupLinkageMocks();

      const existingPr = makePrDetailRow({
        artifactId: "artifact-pr-edit",
        organizationId: ORG_ID,
        linkedDoc: null,
      });
      mockTx.pullRequestDetail.findUnique.mockImplementation(
        ({ where }: { where: Record<string, unknown> }) =>
          Promise.resolve(
            where.githubId
              ? {
                  artifactId: "artifact-pr-edit",
                  branchArtifactId: "artifact-pr-edit",
                }
              : existingPr
          )
      );
      mockTx.artifact.update.mockResolvedValue({});
      mockUpsertBranchArtifact.mockResolvedValueOnce({
        ok: true,
        value: { id: "artifact-pr-edit" },
      });

      const event = createPullRequestEditedEvent(
        createPullRequest({
          id: 9002,
          number: 101,
          title: "PLAN-42: Updated",
        }),
        { repository: createRepository(789) }
      );

      await handleAuthoritativePullRequest(event);

      expect(mockTx.artifactLink.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            sourceId: ARTIFACT_ID,
            targetId: "artifact-pr-edit",
            linkType: LinkType.Produces,
          }),
        })
      );

      expect(mockTx.artifact.update).toHaveBeenCalledTimes(1);
      expect(mockTx.pullRequestDetail.update).toHaveBeenCalledTimes(1);
      expect(mockTx.pullRequestDetail.update).toHaveBeenCalledWith({
        where: { githubId: String(event.pull_request.id) },
        data: expect.objectContaining({ prState: "OPEN" }),
        select: { id: true },
      });
      expect(mockTx.pullRequestDetail.updateMany).toHaveBeenCalled();
    });

    it("links and applies reopened action when a migration-window PR detail points at a legacy non-branch artifact", async () => {
      setupRepoMock();
      setupPlanRef();
      setupArtifactMock();
      setupLinkageMocks();
      const legacyPr = {
        ...makePrDetailRow({
          id: "legacy-pr-detail",
          artifactId: "legacy-pr-artifact",
          branchArtifactId: null,
          organizationId: ORG_ID,
          linkedDoc: null,
        }),
        githubId: String(9006),
        githubUpdatedAt: null,
        headRefName: "feature-branch",
      };
      mockTx.pullRequestDetail.findUnique.mockImplementation(
        ({ where }: { where: Record<string, unknown> }) =>
          Promise.resolve(
            where.githubId
              ? {
                  artifactId: "legacy-pr-artifact",
                  branchArtifactId: null,
                }
              : legacyPr
          )
      );
      mockTx.branchDetail.findFirst.mockResolvedValueOnce(null);

      const pullRequest = createPullRequest({
        id: 9006,
        number: 106,
        title: "PLAN-42: Reopened legacy PR",
        state: "open",
      });
      const event = createPullRequestReopenedEvent(pullRequest, {
        repository: createRepository(789),
      });

      await handleAuthoritativePullRequest(event);

      expect(mockTx.branchDetail.update).not.toHaveBeenCalled();
      expect(mockTx.artifactLink.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            sourceId: ARTIFACT_ID,
            targetId: "legacy-pr-artifact",
            linkType: LinkType.Produces,
          }),
        })
      );
      expect(mockTx.pullRequestDetail.update).toHaveBeenCalledWith({
        where: { githubId: String(pullRequest.id) },
        data: expect.objectContaining({
          prState: "OPEN",
          closedAt: null,
        }),
        select: { id: true },
      });
    });

    it("does not fail for invalid slug (returns 200)", async () => {
      setupRepoMock();
      setupPlanRef("PLAN-999");
      mockTx.artifact.findFirst.mockResolvedValue(null);
      mockTx.pullRequestDetail.findUnique.mockResolvedValue(null);

      const event = createPullRequestOpenedEvent(
        createPullRequest({
          id: 9003,
          number: 102,
          title: "PLAN-999: Missing",
        }),
        { repository: createRepository(789) }
      );

      const response = await handlePullRequest(event);
      const json = await response.json();

      expect(json.ok).toBe(true);
      expect(mockTx.artifactLink.create).not.toHaveBeenCalled();
      expect(mockTx.artifact.create).not.toHaveBeenCalled();
    });

    it("does not link when docType mismatches ref prefix (prefix collision)", async () => {
      setupRepoMock();
      setupPlanRef("PLN-42");
      setupArtifactMock({ subtype: "PRD" });
      mockTx.pullRequestDetail.findUnique.mockResolvedValue(null);

      const event = createPullRequestOpenedEvent(
        createPullRequest({
          id: 9004,
          number: 103,
          title: "PLN-42: PRD ref",
        }),
        { repository: createRepository(789) }
      );

      await handleAuthoritativePullRequest(event);

      expect(mockTx.artifactLink.create).not.toHaveBeenCalled();
      expect(mockTx.artifact.create).not.toHaveBeenCalled();
    });

    it("does not overwrite existing link (AC-004)", async () => {
      setupRepoMock();
      setupPlanRef("PLAN-42");

      mockTx.pullRequestDetail.findUnique.mockResolvedValue(
        makePrDetailRow({
          artifactId: "artifact-pr-linked",
          organizationId: ORG_ID,
          linkedDoc: { id: "existing-doc-id", slug: "PLAN-1" },
        })
      );

      const event = createPullRequestEditedEvent(
        createPullRequest({
          id: 9005,
          number: 104,
          title: "PLAN-42: Override attempt",
        }),
        { repository: createRepository(789) }
      );

      await handleAuthoritativePullRequest(event);

      expect(mockTx.artifact.findUnique).not.toHaveBeenCalled();
      expect(mockTx.artifactLink.create).not.toHaveBeenCalled();
    });

    it("does not create duplicate ArtifactLink on repeated webhook delivery (AC-008)", async () => {
      setupRepoMock();
      setupPlanRef();
      setupArtifactMock();

      const existingPr = makePrDetailRow({
        artifactId: "artifact-pr-dup",
        organizationId: ORG_ID,
        linkedDoc: null,
      });
      mockTx.pullRequestDetail.findUnique.mockImplementation(
        ({ where }: { where: Record<string, unknown> }) =>
          Promise.resolve(
            where.githubId
              ? {
                  artifactId: "artifact-pr-dup",
                  branchArtifactId: "artifact-pr-dup",
                }
              : existingPr
          )
      );
      mockTx.artifact.update.mockResolvedValue({});
      mockUpsertBranchArtifact.mockResolvedValueOnce({
        ok: true,
        value: { id: "artifact-pr-dup" },
      });

      mockTx.artifactLink.findFirst.mockResolvedValue({
        id: "existing-artifact-link",
      });

      const event = createPullRequestReopenedEvent(
        createPullRequest({
          id: 9006,
          number: 105,
          title: "PLAN-42: Reopened",
        }),
        { repository: createRepository(789) }
      );

      await handleAuthoritativePullRequest(event);

      expect(mockTx.artifactLink.create).not.toHaveBeenCalled();
      expect(stampArtifactLinkOrigin).toHaveBeenCalledWith(
        mockTx,
        ORG_ID,
        "existing-artifact-link",
        ArtifactLinkOrigin.GithubPullRequestReference
      );

      expect(mockTx.artifact.update).toHaveBeenCalledTimes(1);
      expect(mockTx.pullRequestDetail.update).toHaveBeenCalledTimes(1);
      expect(mockTx.pullRequestDetail.update).toHaveBeenCalledWith({
        where: { githubId: String(event.pull_request.id) },
        data: expect.objectContaining({ prState: "OPEN" }),
        select: { id: true },
      });
    });

    it("records supported activity without re-pointing the branch for a non-current associated PR", async () => {
      setupRepoMock();
      setupPlanRef();
      const pullRequest = createPullRequest({
        id: 9017,
        number: 209,
        title: "PLN-42: stale old PR",
        state: "closed",
        merged: true,
        closed_at: "2026-08-12T18:00:00Z",
        merged_at: "2026-08-12T18:00:00Z",
        head: { sha: "old-pr-head" },
      });
      mockTx.pullRequestDetail.findUnique.mockResolvedValue(
        makePrDetailRow({
          id: "old-pr-detail-id",
          artifactId: "branch-artifact-current",
          currentPullRequestDetailId: "new-pr-detail-id",
          headSha: "new-pr-head",
          organizationId: ORG_ID,
          linkedDoc: null,
        })
      );

      const event = createPullRequestClosedEvent(pullRequest, {
        repository: createRepository(789),
      });

      await handlePullRequest(event, {
        deliveryId: "non-current-pr-close-delivery",
        observedAt: new Date("2026-08-12T19:00:00Z"),
      });

      expect(mockParseArtifactReferences).not.toHaveBeenCalled();
      expect(providerIdentityWriteSnapshot()).toEqual(
        expectedProviderIdentityWriteSnapshot
      );
      expect(mockPersistGitHubBranchActivity).toHaveBeenCalledWith({
        eventName: GitHubBranchActivityEventName.PullRequest,
        deliveryId: "non-current-pr-close-delivery",
        payload: event,
        attribution: {
          organizationId: ORG_ID,
          branchArtifactId: "branch-artifact-current",
          pullRequestDetailId: "old-pr-detail-id",
        },
      });
    });

    it("does not mutate linkage for stale edited events against an existing closed PR", async () => {
      setupRepoMock();
      setupPlanRef();
      mockTx.pullRequestDetail.findUnique.mockResolvedValue(
        makePrDetailRow({
          artifactId: "artifact-pr-stale-edit",
          headSha: "abc123",
          prState: "CLOSED",
          closedAt: new Date("2026-03-01T12:00:00Z"),
          organizationId: ORG_ID,
          linkedDoc: null,
        })
      );

      await handlePullRequest(
        createPullRequestEditedEvent(
          createPullRequest({
            id: 9014,
            number: 206,
            title: "PLN-42: stale edit",
          }),
          { repository: createRepository(789) }
        )
      );

      expect(mockParseArtifactReferences).toHaveBeenCalledTimes(1);
      expect(providerIdentityWriteSnapshot()).toEqual(
        expectedProviderIdentityWriteSnapshot
      );
    });

    it("does not mutate linkage for stale reopened events against an existing closed PR", async () => {
      setupRepoMock();
      setupPlanRef();
      mockTx.pullRequestDetail.findUnique.mockResolvedValue(
        makePrDetailRow({
          artifactId: "artifact-pr-stale-reopen",
          headSha: "abc123",
          prState: "CLOSED",
          closedAt: new Date("2026-03-01T12:00:00Z"),
          organizationId: ORG_ID,
          linkedDoc: null,
        })
      );

      await handlePullRequest(
        createPullRequestReopenedEvent(
          createPullRequest({
            id: 9015,
            number: 207,
            title: "PLN-42: stale reopen",
          }),
          { repository: createRepository(789) }
        )
      );

      expect(mockParseArtifactReferences).toHaveBeenCalledTimes(1);
      expect(providerIdentityWriteSnapshot()).toEqual(
        expectedProviderIdentityWriteSnapshot
      );
    });

    it("does not mutate linkage for edited events against an existing merged PR", async () => {
      setupRepoMock();
      setupPlanRef();
      mockTx.pullRequestDetail.findUnique.mockResolvedValue(
        makePrDetailRow({
          artifactId: "artifact-pr-merged-terminal",
          headSha: "abc123",
          prState: "MERGED",
          mergedAt: new Date("2026-03-01T12:00:00Z"),
          organizationId: ORG_ID,
          linkedDoc: null,
        })
      );

      await handlePullRequest(
        createPullRequestEditedEvent(
          createPullRequest({
            id: 9016,
            number: 208,
            title: "PLN-42: terminal edit",
          }),
          { repository: createRepository(789) }
        )
      );

      expect(mockParseArtifactReferences).toHaveBeenCalledTimes(1);
      expect(providerIdentityWriteSnapshot()).toEqual(
        expectedProviderIdentityWriteSnapshot
      );
    });

    it("PR opened with FEA slug links to feature document", async () => {
      setupRepoMock();
      setupFeatureRef("FEA-42");
      setupArtifactMock({
        subtype: "FEATURE",
        slug: "FEA-42",
      });
      setupLinkageMocks();
      mockTx.pullRequestDetail.findUnique.mockResolvedValue(null);
      mockTx.artifact.create.mockResolvedValue({ id: "new-pr-id-feature" });

      const event = createPullRequestOpenedEvent(
        createPullRequest({
          id: 9008,
          number: 200,
          title: "FEA-42: fix login timeout",
        }),
        { repository: createRepository(789) }
      );
      await handleAuthoritativePullRequest(event);

      expect(mockUpsertBranchArtifact).toHaveBeenCalledWith(
        expect.objectContaining({
          branchName: "feature-branch",
          sourceArtifactId: ARTIFACT_ID,
          createdById: "user-uuid-link",
        })
      );
      expect(mockTx.artifactLink.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            sourceId: ARTIFACT_ID,
            linkType: LinkType.Produces,
          }),
        })
      );
    });

    it("skips linkage when FEA slug resolves to non-Feature document (prefix collision)", async () => {
      setupRepoMock();
      setupFeatureRef("FEA-42");
      setupArtifactMock({
        subtype: "IMPLEMENTATION_PLAN",
        slug: "FEA-42",
      });
      mockTx.pullRequestDetail.findUnique.mockResolvedValue(null);

      const event = createPullRequestOpenedEvent(
        createPullRequest({
          id: 9009,
          number: 201,
          title: "FEA-42: collision",
        }),
        { repository: createRepository(789) }
      );

      await handlePullRequest(event);

      expect(mockTx.artifactLink.create).not.toHaveBeenCalled();
      expect(mockTx.artifact.create).not.toHaveBeenCalled();
    });

    it("when PR references both PLN and FEA, plan wins and only one link is created", async () => {
      setupRepoMock();
      mockParseArtifactReferences.mockReturnValue([
        {
          slug: "PLN-17",
          prefix: SlugPrefix.Plan,
          docType: DocumentType.ImplementationPlan,
          matchType: "slug",
          source: "title",
        },
        {
          slug: "FEA-42",
          prefix: SlugPrefix.Feature,
          docType: DocumentType.Feature,
          matchType: "slug",
          source: "title",
        },
      ]);
      setupArtifactMock({ slug: "PLN-17" });
      setupLinkageMocks();
      mockTx.pullRequestDetail.findUnique.mockResolvedValue(null);
      mockTx.artifact.create.mockResolvedValue({ id: "new-pr-id-both" });

      const event = createPullRequestOpenedEvent(
        createPullRequest({
          id: 9010,
          number: 202,
          title: "FEA-42: implement PLN-17",
        }),
        { repository: createRepository(789) }
      );
      await handleAuthoritativePullRequest(event);

      const slugLookups = mockTx.artifact.findFirst.mock.calls.filter(
        (call: unknown[]) =>
          Boolean((call[0] as { where?: { slug?: unknown } })?.where?.slug)
      );
      expect(slugLookups).toHaveLength(1);
      expect(slugLookups[0][0]).toEqual(
        expect.objectContaining({
          where: expect.objectContaining({
            organizationId: ORG_ID,
            slug: { in: ["PLN-17"] },
          }),
        })
      );
      expect(mockTx.artifactLink.create).toHaveBeenCalledTimes(1);
    });

    it("does not link a newly seen PR when head repository authority is unavailable", async () => {
      setupRepoMock();
      setupPlanRef();
      setupArtifactMock();
      setupLinkageMocks();
      mockTx.pullRequestDetail.findUnique.mockImplementation(
        ({ where }: { where: Record<string, unknown> }) =>
          Promise.resolve(
            where.githubId
              ? { artifactId: null, branchArtifactId: "orphan-branch-artifact" }
              : null
          )
      );

      const event = createPullRequestOpenedEvent(
        createPullRequest({
          id: 9018,
          number: 210,
          title: "PLN-42: head repo not reported",
          head: { repo: null },
        }),
        { repository: createRepository(789) }
      );

      const response = await handlePullRequest(event, {
        deliveryId: "iss-7973-head-authority-unavailable",
        observedAt: new Date("2026-08-11T12:00:00.000Z"),
      });
      const json = await response.json();

      expect(json.ok).toBe(true);
      expect(mockUpsertBranchArtifact).not.toHaveBeenCalled();
      expect(mockTx.artifactLink.findFirst).not.toHaveBeenCalled();
      expect(mockTx.artifactLink.create).not.toHaveBeenCalled();
    });

    it("drops the produces link when the PR detail row names no branch or legacy artifact", async () => {
      setupRepoMock();
      setupPlanRef();
      setupArtifactMock();
      setupLinkageMocks();
      const existingPr = makePrDetailRow({
        artifactId: "artifact-pr-orphan",
        organizationId: ORG_ID,
        linkedDoc: null,
      });
      mockTx.pullRequestDetail.findUnique.mockImplementation(
        ({ where }: { where: Record<string, unknown> }) =>
          Promise.resolve(
            where.githubId
              ? { artifactId: null, branchArtifactId: null }
              : existingPr
          )
      );
      mockTx.artifact.update.mockResolvedValue({});

      const event = createPullRequestEditedEvent(
        createPullRequest({
          id: 9019,
          number: 211,
          title: "PLN-42: orphaned detail row",
        }),
        { repository: createRepository(789) }
      );

      const response = await handlePullRequest(event, {
        deliveryId: "iss-7973-orphaned-detail-row",
        observedAt: new Date("2026-08-11T12:00:00.000Z"),
      });
      const json = await response.json();

      expect(json.ok).toBe(true);
      expect(mockTx.artifactLink.findFirst).not.toHaveBeenCalled();
      expect(mockTx.artifactLink.create).not.toHaveBeenCalled();
    });
  });
});

type TxCallback = (tx: typeof mockTx) => unknown;
type DocumentWhere = Record<string, unknown>;
