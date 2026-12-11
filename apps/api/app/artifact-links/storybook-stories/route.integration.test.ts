import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import { OperationReceiptOutcome } from "@repo/api/src/types/attribution-evidence";
import { BranchStatus } from "@repo/api/src/types/branch";
import { DocumentStatus, DocumentType } from "@repo/api/src/types/document";
import {
  HOSTED_STORYBOOK_REPOSITORY_FULL_NAME,
  PRODUCTION_STORYBOOK_BASE_URL,
} from "@repo/api/src/types/storybook-origins";
import {
  type CreateStorybookStoryLinkResult,
  type StorybookStoryLinkList,
  StorybookStoryLocationKind,
} from "@repo/api/src/types/storybook-story-link";
import { GitHubPRState, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it, vi } from "vitest";
import { unwrapCreatedLink } from "@/__tests__/support/artifact-links/create-link.test-helpers";
import {
  apiKeyRouteRequest,
  countReceipts,
  createReceiptRouteHarness,
  receiptRouteParams,
  receiptRouteRequest,
} from "@/__tests__/support/lib/operation-receipt-route.test-helpers";
import { createTestProject } from "@/__tests__/utils/db-helpers";

vi.mock("@/lib/attribution-evidence-policy-feature", async (importOriginal) =>
  (
    await import("@/__tests__/support/lib/operation-receipt-route.test-mocks")
  ).receiptRouteFlagMock(await importOriginal())
);
vi.mock("@vercel/functions", async () =>
  (
    await import("@/__tests__/support/lib/operation-receipt-route.test-mocks")
  ).receiptRouteWaitUntilMock()
);
vi.mock("@/lib/auth/with-any-auth", async () =>
  (
    await import("@/__tests__/support/lib/operation-receipt-route.test-mocks")
  ).receiptRouteAuthMock()
);

import { POST as batchMove } from "@/app/artifact-links/batch-move/route";
import { artifactLinksService } from "@/app/artifact-links/service";
import { createDocumentRecord } from "@/app/documents/document-service";
import { GET, POST } from "./route";
import { clearStorybookIndexCache } from "./storybook-index";

const PATH = "/artifact-links/storybook-stories";
const STORY_ID = "design-system-button--primary";
const harness = createReceiptRouteHarness();

type World = Awaited<ReturnType<typeof harness.seedWorld>>;

async function post(body: unknown) {
  const response = await POST(
    receiptRouteRequest("POST", PATH, body),
    receiptRouteParams({})
  );
  return { response, json: await response.json() };
}

async function list(documentId: string): Promise<StorybookStoryLinkList> {
  const response = await GET(
    receiptRouteRequest("GET", `${PATH}?documentId=${documentId}`),
    receiptRouteParams({})
  );
  if (response.status !== 200) {
    throw new Error(`GET ${PATH} answered ${response.status}`);
  }
  return (await response.json()).data;
}

async function seedGenericDoc(world: World): Promise<string> {
  const document = await withDb.tx((tx) =>
    createDocumentRecord(tx, world.organizationId, world.userId, {
      content: "Doc",
      projectId: world.projectId,
      status: DocumentStatus.Draft,
      title: "Doc",
      type: DocumentType.Doc,
    })
  );
  if (!document) {
    throw new Error("Failed to seed the ISS-14805 generic doc");
  }
  return document.id;
}

async function seedHostedBranch(
  organizationId: string,
  branchName: string,
  prState: GitHubPRState,
  number: number
): Promise<void> {
  await withDb(async (db) => {
    const branch = await db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.Branch,
        name: branchName,
        status: BranchStatus.Open,
      },
      select: { id: true },
    });
    await db.branchDetail.create({
      data: {
        artifactId: branch.id,
        organizationId,
        repositoryFullName: HOSTED_STORYBOOK_REPOSITORY_FULL_NAME,
        branchName,
      },
      select: { artifactId: true },
    });
    const pullRequest = await db.pullRequestDetail.create({
      data: {
        organizationId,
        branchArtifactId: branch.id,
        repositoryFullName: HOSTED_STORYBOOK_REPOSITORY_FULL_NAME,
        number,
        prState,
        githubId: branch.id,
        title: branchName,
        htmlUrl: `https://github.com/${HOSTED_STORYBOOK_REPOSITORY_FULL_NAME}/pull/${number}`,
        mergedAt: prState === GitHubPRState.MERGED ? new Date() : null,
      },
      select: { id: true },
    });
    await db.branchDetail.update({
      where: { artifactId: branch.id },
      data: { currentPullRequestDetailId: pullRequest.id },
      select: { artifactId: true },
    });
  });
}

describe.skipIf(!keys().DATABASE_URL)(
  "Storybook story links (ISS-14805)",
  () => {
    afterEach(async () => {
      vi.restoreAllMocks();
      clearStorybookIndexCache();
      await harness.cleanup();
    });

    it("links a document to a story once and lists it", async () => {
      const world = await harness.seedWorld();
      const documentId = await harness.seedDocument(world, "PRD");
      const body = { documentId, storyId: STORY_ID, branchName: "vibe/x" };

      const first = await post(body);
      expect(first.response.status).toBe(200);
      const created: CreateStorybookStoryLinkResult = first.json.data;
      expect(created).toMatchObject({
        created: true,
        documentId,
        story: { storyId: STORY_ID, branchName: "vibe/x", deploymentUrl: null },
        location: { kind: StorybookStoryLocationKind.LinkOut },
      });

      const repeat = await post(body);
      expect(repeat.json.data).toMatchObject({
        created: false,
        linkId: created.linkId,
        storyArtifactId: created.storyArtifactId,
      });

      const { links } = await list(documentId);
      expect(links.map((link) => link.linkId)).toEqual([created.linkId]);

      const link = await withDb((db) =>
        db.artifactLink.findUniqueOrThrow({
          where: { id: created.linkId },
          select: {
            sourceId: true,
            linkType: true,
            target: { select: { type: true, projectId: true } },
          },
        })
      );
      expect(link).toEqual({
        sourceId: documentId,
        linkType: LinkType.RelatesTo,
        target: { type: ArtifactType.StorybookStory, projectId: null },
      });
    });

    it("commits an MCP caller's operation receipt with the link", async () => {
      const world = await harness.seedWorld();
      const documentId = await harness.seedDocument(world, "PRD");
      const { response, json } = await post({
        documentId,
        storyId: STORY_ID,
        branchName: "vibe/x",
      });
      expect(response.status).toBe(200);
      expect(json.data.operationReceipt).toBeDefined();
      expect(await countReceipts(world.organizationId)).toBe(1);
    });

    it("records a repeat link as a no-op receipt, not a second commit", async () => {
      const world = await harness.seedWorld();
      const documentId = await harness.seedDocument(world, "PRD");
      const body = { documentId, storyId: STORY_ID, branchName: "vibe/x" };
      await post(body);
      const repeat = await post(body);
      expect(repeat.json.data.created).toBe(false);
      const outcomes = await withDb((db) =>
        db.artifactOperationReceipt.findMany({
          where: { organizationId: world.organizationId },
          select: { outcome: true },
        })
      );
      expect(outcomes.map((receipt) => receipt.outcome)).toHaveLength(2);
      expect(outcomes.map((receipt) => receipt.outcome)).toEqual(
        expect.arrayContaining([
          OperationReceiptOutcome.Committed,
          OperationReceiptOutcome.NoOp,
        ])
      );
    });

    it("keeps a story out of a downstream move that reaches it through a PRODUCES link", async () => {
      const world = await harness.seedWorld();
      const documentId = await harness.seedDocument(world, "PRD");
      const targetProjectId = await createTestProject(
        world.organizationId,
        world.userId
      );
      const { json } = await post({
        documentId,
        storyId: STORY_ID,
        branchName: "vibe/x",
      });
      const storyArtifactId: string = json.data.storyArtifactId;
      unwrapCreatedLink(
        await artifactLinksService.createLink(world.organizationId, {
          sourceId: documentId,
          targetId: storyArtifactId,
          linkType: LinkType.Produces,
        })
      );

      const response = await batchMove(
        apiKeyRouteRequest("POST", "/artifact-links/batch-move", {
          artifactId: documentId,
          targetProjectId,
          includeDownstream: true,
        }),
        receiptRouteParams({})
      );

      expect(response.status).toBe(200);
      const story = await withDb((db) =>
        db.artifact.findUniqueOrThrow({
          where: { id: storyArtifactId },
          select: { projectId: true },
        })
      );
      expect(story.projectId).toBeNull();
      const { data } = await response.json();
      expect(
        data.movedArtifacts.map((artifact: { id: string }) => artifact.id)
      ).toEqual([documentId]);
    });

    it("shares one story artifact between documents and keeps references apart", async () => {
      const world = await harness.seedWorld();
      const a = await harness.seedDocument(world, "A");
      const b = await harness.seedDocument(world, "B");
      const onBranch = await post({
        documentId: a,
        storyId: STORY_ID,
        branchName: "vibe/x",
      });
      const sameOnB = await post({
        documentId: b,
        storyId: STORY_ID,
        branchName: "vibe/x",
      });
      const pinned = await post({
        documentId: a,
        storyId: STORY_ID,
        deploymentUrl: PRODUCTION_STORYBOOK_BASE_URL,
      });
      expect(sameOnB.json.data.storyArtifactId).toBe(
        onBranch.json.data.storyArtifactId
      );
      expect(pinned.json.data.storyArtifactId).not.toBe(
        onBranch.json.data.storyArtifactId
      );
      expect((await list(a)).links).toHaveLength(2);
    });

    it("converges two concurrent first links of one story on one artifact", async () => {
      const world = await harness.seedWorld();
      const a = await harness.seedDocument(world, "A");
      const b = await harness.seedDocument(world, "B");
      const results = await Promise.all(
        [a, b].map((documentId) =>
          post({ documentId, storyId: STORY_ID, branchName: "vibe/race" })
        )
      );
      expect(results.map((result) => result.response.status)).toEqual([
        200, 200,
      ]);
      expect(
        new Set(results.map((result) => result.json.data.storyArtifactId)).size
      ).toBe(1);
    });

    it("embeds the production story once the branch's pull request merged", async () => {
      const world = await harness.seedWorld();
      const documentId = await harness.seedDocument(world, "PRD");
      await seedHostedBranch(
        world.organizationId,
        "vibe/merged",
        GitHubPRState.MERGED,
        1
      );
      await seedHostedBranch(
        world.organizationId,
        "vibe/open",
        GitHubPRState.OPEN,
        2
      );
      await post({ documentId, storyId: STORY_ID, branchName: "vibe/merged" });
      await post({ documentId, storyId: STORY_ID, branchName: "vibe/open" });

      const locations = (await list(documentId)).links.map((link) => [
        link.story.branchName,
        link.location?.kind,
      ]);
      expect(locations).toEqual([
        ["vibe/merged", StorybookStoryLocationKind.Embed],
        ["vibe/open", StorybookStoryLocationKind.LinkOut],
      ]);
    });

    it("links a whole component and lists its stories from the build's index", async () => {
      const world = await harness.seedWorld();
      const documentId = await harness.seedDocument(world, "PRD");
      const componentId = "composites-lifecycle-design";
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
        Response.json({
          v: 5,
          entries: {
            [`${componentId}--in-progress`]: {
              type: "story",
              id: `${componentId}--in-progress`,
              name: "In Progress",
              title: "Composites/Lifecycle Design",
            },
            [`${componentId}--merged`]: {
              type: "story",
              id: `${componentId}--merged`,
              name: "Merged",
              title: "Composites/Lifecycle Design",
            },
            [`${componentId}-extra--default`]: {
              type: "story",
              id: `${componentId}-extra--default`,
              name: "Default",
              title: "Composites/Lifecycle Design Extra",
            },
            [`${componentId}--docs`]: {
              type: "docs",
              id: `${componentId}--docs`,
              name: "Docs",
              title: "Composites/Lifecycle Design",
            },
          },
        })
      );

      const created = await post({
        documentId,
        componentId,
        branchName: "green",
      });
      expect(created.response.status).toBe(200);
      expect(created.json.data).toMatchObject({
        created: true,
        componentId,
        story: { storyId: componentId, branchName: "green" },
        location: {
          kind: StorybookStoryLocationKind.Embed,
          url: `${PRODUCTION_STORYBOOK_BASE_URL}/iframe.html?id=${componentId}--in-progress&viewMode=story`,
        },
      });
      await post({
        documentId,
        storyId: `${componentId}--merged`,
        branchName: "green",
      });

      const { links } = await list(documentId);
      expect(links.map((link) => link.componentId)).toEqual([
        componentId,
        componentId,
      ]);
      expect(
        links[0]?.stories?.map((story) => [
          story.storyId,
          story.name,
          story.location.url,
        ])
      ).toEqual([
        [
          `${componentId}--in-progress`,
          "In Progress",
          `${PRODUCTION_STORYBOOK_BASE_URL}/iframe.html?id=${componentId}--in-progress&viewMode=story`,
        ],
        [
          `${componentId}--merged`,
          "Merged",
          `${PRODUCTION_STORYBOOK_BASE_URL}/iframe.html?id=${componentId}--merged&viewMode=story`,
        ],
      ]);
      expect(links[1]?.stories).toBeUndefined();
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy.mock.calls[0]?.[0]).toBe(
        `${PRODUCTION_STORYBOOK_BASE_URL}/index.json`
      );
    });

    it("still lists a component whose build index cannot be read", async () => {
      const world = await harness.seedWorld();
      const documentId = await harness.seedDocument(world, "PRD");
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response("unavailable", { status: 503 })
      );
      await post({ documentId, componentId: "card", branchName: "green" });

      const [link] = (await list(documentId)).links;
      expect(link?.componentId).toBe("card");
      expect(link?.stories).toBeUndefined();
      expect(link?.location?.url).toBe(
        `${PRODUCTION_STORYBOOK_BASE_URL}/iframe.html?id=card--&viewMode=story`
      );
    });

    it("refuses a body naming both or neither of a story and a component", async () => {
      const world = await harness.seedWorld();
      const documentId = await harness.seedDocument(world, "PRD");
      for (const target of [{}, { storyId: STORY_ID, componentId: "card" }]) {
        expect(
          (await post({ documentId, branchName: "green", ...target })).response
            .status
        ).toBe(400);
      }
      expect((await list(documentId)).links).toEqual([]);
    });

    it("refuses a reference with neither a branch nor a build, and a bad story id", async () => {
      const world = await harness.seedWorld();
      const documentId = await harness.seedDocument(world, "PRD");
      expect(
        (await post({ documentId, storyId: STORY_ID })).response.status
      ).toBe(400);
      expect(
        (await post({ documentId, storyId: "Not A Story", branchName: "x" }))
          .response.status
      ).toBe(400);
      expect(
        (
          await post({
            documentId,
            storyId: STORY_ID,
            deploymentUrl:
              "https://x.vercel.app/?x-vercel-protection-bypass=secret",
          })
        ).response.status
      ).toBe(400);
      const unparseable = await post({
        documentId,
        storyId: STORY_ID,
        deploymentUrl: "not a url",
      });
      expect(unparseable.response.status).toBe(400);
      expect(JSON.stringify(unparseable.json)).toContain(
        "deploymentUrl must be an https URL"
      );
      expect((await list(documentId)).links).toEqual([]);
    });

    it("refuses a document that is not a PRD, plan or issue", async () => {
      const world = await harness.seedWorld();
      const genericDocId = await seedGenericDoc(world);
      const { response } = await post({
        documentId: genericDocId,
        storyId: STORY_ID,
        branchName: "x",
      });
      expect(response.status).toBe(400);
    });

    it("cannot reach another organization's document", async () => {
      const other = await harness.seedWorld();
      const foreignDocument = await harness.seedDocument(other, "Foreign");
      await harness.seedWorld();
      const { response } = await post({
        documentId: foreignDocument,
        storyId: STORY_ID,
        branchName: "x",
      });
      expect(response.status).toBe(404);
      const listResponse = await GET(
        receiptRouteRequest("GET", `${PATH}?documentId=${foreignDocument}`),
        receiptRouteParams({})
      );
      expect(listResponse.status).toBe(404);
    });
  }
);
