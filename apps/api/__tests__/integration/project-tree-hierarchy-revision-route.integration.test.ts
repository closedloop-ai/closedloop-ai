import { randomUUID } from "node:crypto";
import {
  ArtifactSubtype,
  ArtifactType,
  LinkType,
} from "@repo/api/src/types/artifact";
import { BranchStatus } from "@repo/api/src/types/branch";
import { ThreadSource } from "@repo/api/src/types/comment";
import { CommentBodyFormat } from "@repo/api/src/types/comment-thread-dto";
import { DocumentStatus } from "@repo/api/src/types/document";
import { GitHubPRState } from "@repo/api/src/types/github";
import {
  PROJECT_TREE_HIERARCHY_REVISION_PARAM,
  PROJECT_TREE_INCLUDE_PARAM,
  type ProjectTreeDetailsResponse,
  ProjectTreeInclude,
} from "@repo/api/src/types/project-tree";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createCommittedTestOrganizationTracker,
  createTestProject,
  createTestUser,
} from "../utils/db-helpers";

const organizations = createCommittedTestOrganizationTracker();
const auth = vi.hoisted(() => ({ user: { id: "", organizationId: "" } }));
const bestEffortReads = vi.hoisted(
  () => [] as { idCount: number; inTransaction: boolean; read: string }[]
);

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    (request: NextRequest, context: { params: Promise<unknown> }) =>
      handler(
        { user: auth.user, authMethod: "session" },
        request,
        context.params
      ),
}));
vi.mock(
  "@/app/artifacts/project-tree-service/enrichment-reads",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("@/app/artifacts/project-tree-service/enrichment-reads")
      >();
    const recordRead = (read: string, ids: readonly string[]) => {
      bestEffortReads.push({
        idCount: ids.length,
        inTransaction: withDb.inTransaction(),
        read,
      });
    };
    return {
      readBranchCanonicalStatusesBestEffort: (
        organizationId: string,
        ids: readonly string[]
      ) => {
        recordRead("branchStatus", ids);
        return actual.readBranchCanonicalStatusesBestEffort(
          organizationId,
          ids
        );
      },
      readCommentCountsBestEffort: (
        organizationId: string,
        ids: readonly string[]
      ) => {
        recordRead("commentCounts", ids);
        return actual.readCommentCountsBestEffort(organizationId, ids);
      },
    };
  }
);

import { GET } from "@/app/projects/[id]/tree/route";

const MEASURED_PROJECT = {
  artifacts: 554,
  branches: 195,
  links: 708,
  roots: 247,
} as const;

describe.skipIf(!keys().DATABASE_URL)(
  "project tree hierarchy revision route (Postgres)",
  () => {
    afterEach(async () => {
      bestEffortReads.length = 0;
      await organizations.cleanup();
    });

    it("joins the route's repeatable-read snapshot without nested isolation", async () => {
      const organizationId = await organizations.create();
      const user = await createTestUser(organizationId);
      const projectId = await createTestProject(organizationId, user.id, {
        name: "Revision snapshot",
      });
      auth.user = { id: user.id, organizationId };

      const response = await GET(
        new NextRequest(
          `http://localhost:3002/projects/${projectId}/tree?${PROJECT_TREE_HIERARCHY_REVISION_PARAM}=true`
        ),
        { params: Promise.resolve({ id: projectId }) }
      );

      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.data.hierarchyRevision).toEqual(expect.any(String));
    });

    it("reads comment counts and Branch status after the revision transaction at the measured project size (ISS-13742)", async () => {
      const organizationId = await organizations.create();
      const user = await createTestUser(organizationId);
      const projectId = await createTestProject(organizationId, user.id, {
        name: "Measured project",
      });
      auth.user = { id: user.id, organizationId };
      const seed = await seedMeasuredProject(
        organizationId,
        projectId,
        user.id
      );

      const response = await GET(
        new NextRequest(
          `http://localhost:3002/projects/${projectId}/tree?${PROJECT_TREE_INCLUDE_PARAM}=${ProjectTreeInclude.Details}&${PROJECT_TREE_HIERARCHY_REVISION_PARAM}=true`
        ),
        { params: Promise.resolve({ id: projectId }) }
      );

      expect(response.status).toBe(200);
      const body = await response.json();
      const tree: ProjectTreeDetailsResponse = body.data;
      const rows = tree.nodes.flatMap((node) => [node.root, ...node.children]);
      expect(body.data.hierarchyRevision).toEqual(expect.any(String));
      expect(tree.nodes).toHaveLength(MEASURED_PROJECT.roots);
      expect(rows).toHaveLength(MEASURED_PROJECT.artifacts);
      expect(bestEffortReads).toEqual([
        {
          idCount: MEASURED_PROJECT.artifacts,
          inTransaction: false,
          read: "commentCounts",
        },
        {
          idCount: MEASURED_PROJECT.branches,
          inTransaction: false,
          read: "branchStatus",
        },
      ]);
      expect(
        Object.fromEntries(rows.map((row) => [row.id, row.commentCount]))
      ).toEqual(seed.commentCounts);
      expect(
        Object.fromEntries(
          rows
            .filter((row) => row.branchStatus !== undefined)
            .map((row) => [row.id, row.branchStatus])
        )
      ).toEqual(seed.branchStatuses);
    });
  }
);

async function seedMeasuredProject(
  organizationId: string,
  projectId: string,
  authorId: string
) {
  const branchIds = uuids(MEASURED_PROJECT.branches);
  const documentIds = uuids(
    MEASURED_PROJECT.artifacts - MEASURED_PROJECT.branches
  );
  const artifactIds = [...documentIds, ...branchIds];
  const rootIds = documentIds.slice(0, MEASURED_PROJECT.roots);
  const childIds = artifactIds.slice(MEASURED_PROJECT.roots);
  const peerLinkCount = MEASURED_PROJECT.links - childIds.length;
  const threads = artifactIds.flatMap((artifactId, index) =>
    uuids(index % 3).map((id) => ({ artifactId, id, organizationId }))
  );
  const draftBranchIds = branchIds.filter((_id, index) => index % 2 === 0);

  await withDb(async (db) => {
    await db.artifact.createMany({
      data: [
        ...documentIds.map((id, index) => ({
          id,
          name: `document-${index}`,
          organizationId,
          projectId,
          sortOrder: index,
          status: DocumentStatus.Draft,
          subtype: ArtifactSubtype.Prd,
          type: ArtifactType.Document,
        })),
        ...branchIds.map((id, index) => ({
          id,
          name: `branch-${index}`,
          organizationId,
          projectId,
          status: BranchStatus.Open,
          type: ArtifactType.Branch,
        })),
      ],
    });
    await db.branchDetail.createMany({
      data: branchIds.map((artifactId, index) => ({
        artifactId,
        branchName: `branch-${index}`,
        organizationId,
        repositoryFullName: "acme/measured",
      })),
    });
    await db.pullRequestDetail.createMany({
      data: draftBranchIds.map((branchArtifactId, index) => ({
        branchArtifactId,
        isDraft: true,
        number: index + 1,
        organizationId,
        prState: GitHubPRState.Open,
        repositoryFullName: "acme/measured",
      })),
    });
    await db.artifactLink.createMany({
      data: [
        ...childIds.map((targetId, index) => ({
          linkType: LinkType.Produces,
          organizationId,
          sourceId: rootIds[index % rootIds.length]!,
          targetId,
        })),
        ...Array.from({ length: peerLinkCount }, (_unused, index) => ({
          linkType: LinkType.RelatesTo,
          organizationId,
          sourceId: childIds[index % childIds.length]!,
          targetId: rootIds[(index + 1) % rootIds.length]!,
        })),
      ],
    });
    await db.commentThread.createMany({
      data: threads.map((thread) => ({
        ...thread,
        source: ThreadSource.Native,
      })),
    });
    await db.comment.createMany({
      data: threads.map(({ id }) => ({
        authorId,
        body: "comment",
        bodyFormat: CommentBodyFormat.Markdown,
        threadId: id,
      })),
    });
  });

  return {
    branchStatuses: Object.fromEntries(
      branchIds.map((id) => [id, BranchStatus.Draft])
    ),
    commentCounts: Object.fromEntries(
      artifactIds.map((id, index) => [id, index % 3])
    ),
  };
}

function uuids(count: number): string[] {
  return Array.from({ length: count }, () => randomUUID());
}
