import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import { BranchStatus } from "@repo/api/src/types/branch";
import { DocumentStatus, DocumentType } from "@repo/api/src/types/document";
import { GitHubInstallationStatus } from "@repo/api/src/types/github";
import { TAG_COLORS, TagEntityType } from "@repo/api/src/types/tag";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  receiptRouteParams,
  receiptRouteRequest,
} from "@/__tests__/support/lib/operation-receipt-route.test-helpers";
import { receiptRouteState } from "@/__tests__/support/lib/operation-receipt-route.test-mocks";
import { createTestAuthContext } from "@/__tests__/utils/auth-helpers";
import {
  createCommittedTestOrganizationTracker,
  createTestProject,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { createDocumentRecord } from "@/app/documents/document-service";

const github = vi.hoisted(() => ({
  /** Every GitHub API call the fake served, in order. */
  requests: [] as string[],
  /** Installation clients handed out; a real one can mint a token. */
  clientFetches: 0,
  repoLabels: [] as string[],
  pullRequestLabels: [] as string[],
}));

vi.mock(
  "@/lib/attribution-evidence-policy-feature",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/lib/attribution-evidence-policy-feature")
    >()),
    isAttributionEvidenceEnabledForOrganization: vi.fn(async () => false),
  })
);
vi.mock("@/lib/auth/with-any-auth", async () =>
  (
    await import("@/__tests__/support/lib/operation-receipt-route.test-mocks")
  ).receiptRouteAuthMock()
);
vi.mock("@vercel/functions", async () =>
  (
    await import("@/__tests__/support/lib/operation-receipt-route.test-mocks")
  ).receiptRouteWaitUntilMock()
);
vi.mock("@repo/github/installation-auth", () => ({
  getInstallationOctokit: () => {
    github.clientFetches += 1;
    return Promise.resolve({ rest: { issues: fakeIssuesApi() } });
  },
}));

import { POST as applyTag, DELETE as removeTag } from "@/app/entity-tags/route";

/**
 * ISS-14759: a tag add or remove answers once its tag row commits. The
 * ISS-4760 PR-label convergence runs after the response, and the PR still
 * receives the tag as a label.
 *
 * The repository carries 239 labels (closedloop-ai/closedloop-ai's count when
 * ISS-14759 was measured), so a full repository label read is three pages.
 */
const REPO_LABEL_COUNT = 239;
const GITHUB_PAGE_SIZE = 100;
const KEPT_TAG = "11-16 - 11-20";
const ADDED_TAG = "testing";
const PULL_NUMBER = 10_153;

const organizations = createCommittedTestOrganizationTracker();

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-14759 tag writes answer before the PR-label sync",
  () => {
    beforeEach(() => {
      github.requests = [];
      github.clientFetches = 0;
      github.pullRequestLabels = [KEPT_TAG];
      github.repoLabels = [
        KEPT_TAG,
        ...Array.from(
          { length: REPO_LABEL_COUNT - 2 },
          (_unused, index) => `label-${String(index).padStart(3, "0")}`
        ),
        ADDED_TAG,
      ];
    });

    afterEach(async () => {
      await Promise.all(receiptRouteState.scheduled.splice(0));
      receiptRouteState.context = null;
      await organizations.cleanup();
    });

    it("POST /entity-tags makes no GitHub request before it responds, then labels the PR", async () => {
      const world = await seedArtifactWithLinkedPullRequest();

      const response = await applyTag(
        receiptRouteRequest("POST", "/entity-tags", {
          tagId: world.addedTagId,
          entityType: TagEntityType.Artifact,
          entityId: world.documentId,
        }),
        receiptRouteParams({})
      );
      const requestsBeforeResponse = [...github.requests];
      const clientFetchesBeforeResponse = github.clientFetches;

      expect(response.status).toBe(200);
      expect(requestsBeforeResponse).toEqual([]);
      expect(clientFetchesBeforeResponse).toBe(0);

      await Promise.all(receiptRouteState.scheduled.splice(0));

      // ISS-4760: the PR still receives the tag, and only the missing one is
      // written. The repository's labels are no longer listed page by page.
      expect(github.pullRequestLabels).toEqual([KEPT_TAG, ADDED_TAG]);
      expect(github.requests).toEqual([
        "GET /issues/10153/labels",
        `GET /labels/${ADDED_TAG}`,
        `POST /issues/10153/labels ${ADDED_TAG}`,
      ]);
    });

    it("DELETE /entity-tags makes no GitHub request before it responds", async () => {
      const world = await seedArtifactWithLinkedPullRequest();
      await withDb((db) =>
        db.tagArtifact.create({
          data: { tagId: world.addedTagId, artifactId: world.documentId },
          select: { id: true },
        })
      );
      github.pullRequestLabels = [KEPT_TAG, ADDED_TAG];

      const response = await removeTag(
        receiptRouteRequest(
          "DELETE",
          `/entity-tags?tagId=${world.addedTagId}&entityType=${TagEntityType.Artifact}&entityId=${world.documentId}`
        ),
        receiptRouteParams({})
      );
      const requestsBeforeResponse = [...github.requests];
      const clientFetchesBeforeResponse = github.clientFetches;

      expect(response.status).toBe(200);
      expect(requestsBeforeResponse).toEqual([]);
      expect(clientFetchesBeforeResponse).toBe(0);

      await Promise.all(receiptRouteState.scheduled.splice(0));

      // Additive: the remaining tag is already on the PR, so the pass reads the
      // PR's labels and writes nothing.
      expect(github.requests).toEqual(["GET /issues/10153/labels"]);
      expect(github.pullRequestLabels).toEqual([KEPT_TAG, ADDED_TAG]);
    });
  }
);

/**
 * A PRD tagged {@link KEPT_TAG} whose branch carries one open pull request in
 * an App-installed repository, plus the {@link ADDED_TAG} tag it does not carry.
 */
async function seedArtifactWithLinkedPullRequest() {
  const organizationId = await organizations.create();
  const user = await createTestUser(organizationId);
  const projectId = await createTestProject(organizationId, user.id);
  receiptRouteState.context = createTestAuthContext({
    user: { ...user, organizationId },
  });
  const document = await withDb.tx((tx) =>
    createDocumentRecord(tx, organizationId, user.id, {
      content: "ISS-14759 label sync",
      projectId,
      status: DocumentStatus.Draft,
      title: "ISS-14759 label sync",
      type: DocumentType.Prd,
    })
  );
  if (!document) {
    throw new Error("Failed to seed the ISS-14759 document");
  }
  return await withDb(async (db) => {
    const [keptTag, addedTag] = await Promise.all(
      [KEPT_TAG, ADDED_TAG].map((name) =>
        db.tag.create({
          data: {
            organizationId,
            createdById: user.id,
            name,
            color: TAG_COLORS[0],
          },
          select: { id: true },
        })
      )
    );
    if (!(keptTag && addedTag)) {
      throw new Error("Failed to seed the ISS-14759 tags");
    }
    await db.tagArtifact.create({
      data: { tagId: keptTag.id, artifactId: document.id },
      select: { id: true },
    });
    const branch = await db.artifact.create({
      data: {
        organizationId,
        projectId,
        type: ArtifactType.Branch,
        name: "iss-14759-branch",
        status: BranchStatus.Open,
      },
      select: { id: true },
    });
    await db.artifactLink.create({
      data: {
        organizationId,
        sourceId: document.id,
        targetId: branch.id,
        linkType: LinkType.Produces,
      },
      select: { id: true },
    });
    const installation = await db.gitHubInstallation.create({
      data: {
        organizationId,
        installationId: `installation-${branch.id}`,
        accountId: `account-${branch.id}`,
        accountLogin: "acme",
        accountType: "Organization",
        senderLogin: "fixture-user",
        senderId: `sender-${branch.id}`,
        status: GitHubInstallationStatus.Active,
      },
      select: { id: true },
    });
    const repository = await db.gitHubInstallationRepository.create({
      data: {
        installationId: installation.id,
        githubRepoId: `repo-${branch.id}`,
        fullName: "acme/widgets",
        name: "widgets",
        owner: "acme",
        private: false,
      },
      select: { id: true },
    });
    await db.pullRequestDetail.create({
      data: {
        branchArtifactId: branch.id,
        organizationId,
        repositoryId: repository.id,
        repositoryFullName: "acme/widgets",
        number: PULL_NUMBER,
      },
      select: { id: true },
    });
    return { documentId: document.id, addedTagId: addedTag.id };
  });
}

/** The `rest.issues` calls the label sync makes, over {@link github}'s state. */
function fakeIssuesApi() {
  return {
    listLabelsOnIssue: (args: { issue_number: number; page: number }) => {
      github.requests.push(`GET /issues/${args.issue_number}/labels`);
      return Promise.resolve(labelPage(github.pullRequestLabels, args.page));
    },
    listLabelsForRepo: (args: { page: number }) => {
      github.requests.push(`GET /labels?page=${args.page}`);
      return Promise.resolve(labelPage(github.repoLabels, args.page));
    },
    getLabel: (args: { name: string }) => {
      github.requests.push(`GET /labels/${args.name}`);
      return github.repoLabels.includes(args.name)
        ? Promise.resolve({ data: { name: args.name } })
        : Promise.reject(
            Object.assign(new Error("Not Found"), { status: 404 })
          );
    },
    createLabel: (args: { name: string }) => {
      github.requests.push(`POST /labels ${args.name}`);
      github.repoLabels.push(args.name);
      return Promise.resolve({ data: { name: args.name } });
    },
    addLabels: (args: { issue_number: number; labels: string[] }) => {
      github.requests.push(
        `POST /issues/${args.issue_number}/labels ${args.labels.join(",")}`
      );
      github.pullRequestLabels.push(...args.labels);
      return Promise.resolve({ data: [] });
    },
  };
}

function labelPage(names: readonly string[], page: number) {
  const start = (page - 1) * GITHUB_PAGE_SIZE;
  return {
    data: names
      .slice(start, start + GITHUB_PAGE_SIZE)
      .map((name) => ({ name })),
  };
}
