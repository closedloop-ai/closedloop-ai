import { IssueStatus } from "@repo/api/src/types/document";
import {
  ProjectArtifactBoardGroup,
  type ProjectArtifactBoardPageQuery,
  type ProjectArtifactBoardPageResponse,
} from "@repo/api/src/types/project-artifact-board-page";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import {
  createDbIssue,
  createDbProducesLink,
} from "@/__tests__/support/artifacts/artifact-hierarchy.test-db";
import { projectArtifactBoardPageService } from "@/app/artifacts/project-artifact-board-page-service";
import { BoardStatusEvidence } from "@/app/artifacts/project-artifact-board-roots";
import { readBoundedProjectHierarchy } from "@/app/artifacts/project-tree-service/project-hierarchy-read";
import {
  createCommittedTestOrganizationTracker,
  createTestProject,
  createTestUser,
} from "../utils/db-helpers";

const env = keys();
const hasDatabase = !!env.DATABASE_URL;

const organizations = createCommittedTestOrganizationTracker();

describe.skipIf(!hasDatabase)("Project artifact board roots only", () => {
  afterEach(() => organizations.cleanup());

  it("AC-1 matches List roots across external, mixed, suppressed and moved parents (ISS-13624)", async () => {
    await organizations.run(async () => {
      const organizationId = await organizations.create();
      const user = await createTestUser(organizationId);
      const projectId = await createTestProject(organizationId, user.id);
      const otherProjectId = await createTestProject(organizationId, user.id);
      const issue = (name: string, project = projectId, sortOrder = 0) =>
        createDbIssue({
          organizationId,
          projectId: project,
          name,
          status: IssueStatus.Todo,
          sortOrder,
        });
      const local = await issue("Local root");
      const external = await issue("External parent", otherProjectId);
      const unplaced = await issue("Unplaced parent", otherProjectId);
      await withDb((db) =>
        db.artifact.update({
          where: { id: unplaced.id, organizationId },
          data: { projectId: null },
        })
      );
      const crossProject = await issue("Cross-project child", projectId, 1);
      const noProject = await issue("No-project child", projectId, 2);
      const nested = await issue("Same-project child", projectId, 3);
      const mixed = await issue("Mixed parents", projectId, 4);
      const suppressed = await issue("Suppressed child", projectId, 5);
      await createDbProducesLink(organizationId, external.id, crossProject.id);
      await createDbProducesLink(organizationId, unplaced.id, noProject.id);
      await createDbProducesLink(organizationId, local.id, nested.id);
      await createDbProducesLink(organizationId, external.id, mixed.id);
      await createDbProducesLink(organizationId, local.id, mixed.id);
      const suppressedLink = await createDbProducesLink(
        organizationId,
        local.id,
        suppressed.id
      );
      await withDb((db) =>
        db.artifactLink.update({
          where: { id: suppressedLink.id },
          data: { metadata: { hierarchy: { suppressed: true } } },
        })
      );
      const readBoard = () =>
        projectArtifactBoardPageService.read(
          projectId,
          organizationId,
          { groupBy: ProjectArtifactBoardGroup.Status, pageSize: 50 },
          {
            statusEvidence: BoardStatusEvidence.Stored,
            userId: user.id,
          }
        );
      const beforeMove = await readBoard();
      expect(beforeMove.ok).toBe(true);
      if (!beforeMove.ok) {
        throw new Error("Board read failed");
      }
      const expected = [local.id, crossProject.id, noProject.id, suppressed.id];
      expect(new Set(beforeMove.value.rootIds)).toEqual(new Set(expected));
      expect(
        beforeMove.value.lanes.map((lane) => [lane.id, lane.count])
      ).toEqual([[IssueStatus.Todo, expected.length]]);
      const list = await withDb.tx((tx) =>
        readBoundedProjectHierarchy(tx, projectId, organizationId, {
          hierarchy: true,
          limit: 50,
        })
      );
      expect(new Set(beforeMove.value.rootIds)).toEqual(
        new Set(list.window.rootIds)
      );
      await withDb((db) =>
        db.artifact.update({
          where: { id: external.id, organizationId },
          data: { projectId },
        })
      );
      const afterMove = await readBoard();
      expect(afterMove.ok).toBe(true);
      if (!afterMove.ok) {
        throw new Error("Board read after move failed");
      }
      expect(new Set(afterMove.value.rootIds)).toEqual(
        new Set([local.id, external.id, noProject.id, suppressed.id])
      );
      const movedList = await withDb.tx((tx) =>
        readBoundedProjectHierarchy(tx, projectId, organizationId, {
          hierarchy: true,
          limit: 50,
        })
      );
      expect(new Set(afterMove.value.rootIds)).toEqual(
        new Set(movedList.window.rootIds)
      );
    });
  });

  it("leaves nested artifacts out of cards, root ids and lane counts", async () => {
    await organizations.run(async () => {
      const organizationId = await organizations.create();
      const user = await createTestUser(organizationId);
      const projectId = await createTestProject(organizationId, user.id);
      const root = await createDbIssue({
        organizationId,
        projectId,
        name: "Root",
        status: IssueStatus.Todo,
        sortOrder: 0,
      });
      const child = await createDbIssue({
        organizationId,
        projectId,
        name: "Child",
        status: IssueStatus.Todo,
        sortOrder: 1,
      });
      const grandchild = await createDbIssue({
        organizationId,
        projectId,
        name: "Grandchild",
        status: IssueStatus.Done,
        sortOrder: 2,
      });
      const otherRoot = await createDbIssue({
        organizationId,
        projectId,
        name: "Other root",
        status: IssueStatus.Done,
        sortOrder: 3,
      });
      await createDbProducesLink(organizationId, root.id, child.id);
      await createDbProducesLink(organizationId, child.id, grandchild.id);

      const result = await projectArtifactBoardPageService.read(
        projectId,
        organizationId,
        { groupBy: ProjectArtifactBoardGroup.Status, pageSize: 50 },
        {
          statusEvidence: BoardStatusEvidence.Stored,
          userId: user.id,
        }
      );

      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }
      expect(result.value.rootIds).toEqual([root.id, otherRoot.id]);
      const cardIds = result.value.lanes.flatMap((lane) =>
        lane.cards.map((card) => card.artifact.id)
      );
      expect(cardIds).toEqual(expect.arrayContaining([root.id, otherRoot.id]));
      expect(cardIds).not.toContain(child.id);
      expect(cardIds).not.toContain(grandchild.id);
      const lanes = Object.fromEntries(
        result.value.lanes.map((lane) => [lane.id, lane.count])
      );
      expect(lanes).toEqual({
        [IssueStatus.Todo]: 1,
        [IssueStatus.Done]: 1,
      });
      const rootCard = result.value.lanes
        .flatMap((lane) => lane.cards)
        .find((card) => card.artifact.id === root.id);
      expect(rootCard?.descendantCount).toBe(2);
    });
  });

  it("ISS-13822 AC-1 AC-2 AC-3 AC-4 AC-6 counts each represented root and descendant once on every page", async () => {
    await organizations.run(async () => {
      const organizationId = await organizations.create();
      const user = await createTestUser(organizationId);
      const projectId = await createTestProject(organizationId, user.id);
      const otherProjectId = await createTestProject(organizationId, user.id);
      let order = 0;
      const issue = (name: string, status: string, project = projectId) =>
        createDbIssue({
          organizationId,
          projectId: project,
          name,
          status,
          sortOrder: order++,
        });
      const alphaRoot = await issue("Alpha root", IssueStatus.Todo);
      const betaRoot = await issue("Beta root", IssueStatus.Done);
      const gammaRoot = await issue("Beta gamma root", IssueStatus.Todo);
      const chainRoot = await issue("Chain root", IssueStatus.Todo);
      const alphaChild = await issue("Alpha child", IssueStatus.Todo);
      const doneChild = await issue("Beta child", IssueStatus.Done);
      const grandchild = await issue("Beta grand", IssueStatus.Todo);
      const sharedChild = await issue("Shared child", IssueStatus.Todo);
      const gammaChild = await issue("Beta match", IssueStatus.Todo);
      const elsewhere = await issue(
        "Elsewhere child",
        IssueStatus.Todo,
        otherProjectId
      );
      const chain = [
        await issue("Chain 2", IssueStatus.Todo),
        await issue("Chain 3", IssueStatus.Todo),
        await issue("Chain 4", IssueStatus.Todo),
        await issue("Chain 5", IssueStatus.Todo),
      ];
      await createDbProducesLink(organizationId, alphaRoot.id, alphaChild.id);
      await createDbProducesLink(organizationId, alphaRoot.id, doneChild.id);
      await createDbProducesLink(organizationId, alphaChild.id, grandchild.id);
      await createDbProducesLink(organizationId, alphaRoot.id, sharedChild.id);
      await createDbProducesLink(organizationId, gammaRoot.id, sharedChild.id);
      await createDbProducesLink(organizationId, alphaRoot.id, elsewhere.id);
      await createDbProducesLink(organizationId, gammaRoot.id, gammaChild.id);
      let parent = chainRoot.id;
      for (const link of chain) {
        await createDbProducesLink(organizationId, parent, link.id);
        parent = link.id;
      }

      const readAllPages = async (
        filters?: ProjectArtifactBoardPageQuery["filters"]
      ) => {
        const pages: ProjectArtifactBoardPageResponse[] = [];
        let cursor: string | undefined;
        do {
          const result = await projectArtifactBoardPageService.read(
            projectId,
            organizationId,
            {
              groupBy: ProjectArtifactBoardGroup.Status,
              pageSize: 1,
              ...(cursor ? { cursor } : {}),
              ...(filters ? { filters } : {}),
            },
            { statusEvidence: BoardStatusEvidence.Stored, userId: user.id }
          );
          if (!result.ok) {
            throw new Error(result.error.message);
          }
          pages.push(result.value);
          cursor = result.value.nextCursor;
        } while (cursor);
        return pages;
      };
      const headers = (page: ProjectArtifactBoardPageResponse) =>
        Object.fromEntries(
          page.lanes.map((lane) => [
            lane.id,
            [lane.count, lane.representedCount],
          ])
        );

      const unfiltered = await readAllPages();
      expect(unfiltered.length).toBeGreaterThan(1);
      for (const page of unfiltered) {
        expect(headers(page)).toEqual({
          [IssueStatus.Todo]: [3, 11],
          [IssueStatus.Done]: [1, 1],
        });
      }
      expect(unfiltered.flatMap((page) => page.rootIds)).toEqual([
        alphaRoot.id,
        betaRoot.id,
        gammaRoot.id,
        chainRoot.id,
      ]);
      const alphaCard = unfiltered
        .flatMap((page) => page.lanes.flatMap((lane) => lane.cards))
        .find((card) => card.artifact.id === alphaRoot.id);
      expect(alphaCard?.representedDescendantCount).toBe(4);

      for (const page of await readAllPages({ hideCompletedItems: true })) {
        expect(headers(page)).toEqual({ [IssueStatus.Todo]: [3, 10] });
      }

      for (const page of await readAllPages({ search: "Beta" })) {
        expect(headers(page)).toEqual({
          [IssueStatus.Todo]: [1, 6],
          [IssueStatus.Done]: [1, 1],
        });
      }
    });
  });

  it("ISS-13822 AC-4 counts a completed root kept only by Hide completed as 1 in its lane", async () => {
    await organizations.run(async () => {
      const organizationId = await organizations.create();
      const user = await createTestUser(organizationId);
      const projectId = await createTestProject(organizationId, user.id);
      let order = 0;
      const issue = (name: string, status: string) =>
        createDbIssue({
          organizationId,
          projectId,
          name,
          status,
          sortOrder: order++,
        });
      const openRoot = await issue("Q open root", IssueStatus.Todo);
      const keptRoot = await issue("R completed root", IssueStatus.Done);
      const ancestorRoot = await issue("S completed root", IssueStatus.Done);
      const sharedChild = await issue("X open child", IssueStatus.Todo);
      const openChild = await issue("Y open child", IssueStatus.Todo);
      await createDbProducesLink(organizationId, openRoot.id, sharedChild.id);
      await createDbProducesLink(organizationId, keptRoot.id, sharedChild.id);
      await createDbProducesLink(organizationId, ancestorRoot.id, openChild.id);

      const pages: ProjectArtifactBoardPageResponse[] = [];
      let cursor: string | undefined;
      do {
        const result = await projectArtifactBoardPageService.read(
          projectId,
          organizationId,
          {
            filters: { hideCompletedItems: true },
            groupBy: ProjectArtifactBoardGroup.Status,
            pageSize: 1,
            ...(cursor ? { cursor } : {}),
          },
          { statusEvidence: BoardStatusEvidence.Stored, userId: user.id }
        );
        if (!result.ok) {
          throw new Error(result.error.message);
        }
        pages.push(result.value);
        cursor = result.value.nextCursor;
      } while (cursor);

      expect(pages.flatMap((page) => page.rootIds)).toEqual([
        openRoot.id,
        keptRoot.id,
        ancestorRoot.id,
      ]);
      for (const page of pages) {
        expect(
          Object.fromEntries(
            page.lanes.map((lane) => [
              lane.id,
              [lane.count, lane.representedCount],
            ])
          )
        ).toEqual({
          [IssueStatus.Todo]: [1, 2],
          [IssueStatus.Done]: [2, 3],
        });
      }
    });
  });
});
