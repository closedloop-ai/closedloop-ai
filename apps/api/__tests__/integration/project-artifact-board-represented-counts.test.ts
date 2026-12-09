import {
  BOARD_REPRESENTED_PARITY_ROWS,
  BOARD_REPRESENTED_PARITY_SCENARIOS,
  type BoardRepresentedParityScenario,
} from "@repo/api/src/project-artifact-board-represented-count-parity.test-fixtures";
import {
  CustomFieldEntityType,
  CustomFieldType,
} from "@repo/api/src/types/custom-field";
import { IssueStatus } from "@repo/api/src/types/document";
import { LIST_PAGE_EMPTY_GROUP_KEY } from "@repo/api/src/types/list-page-contract";
import {
  ProjectArtifactBoardGroup,
  type ProjectArtifactBoardPageQuery,
  type ProjectArtifactBoardPageResponse,
} from "@repo/api/src/types/project-artifact-board-page";
import { Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import {
  createDbIssue,
  createDbProducesLink,
} from "@/__tests__/support/artifacts/artifact-hierarchy.test-db";
import { projectArtifactBoardPageService } from "@/app/artifacts/project-artifact-board-page-service";
import { BoardStatusEvidence } from "@/app/artifacts/project-artifact-board-roots";
import {
  createCommittedTestOrganizationTracker,
  createTestProject,
  createTestUser,
} from "../utils/db-helpers";

const env = keys();
const hasDatabase = !!env.DATABASE_URL;

const organizations = createCommittedTestOrganizationTracker();

describe.skipIf(!hasDatabase)("ISS-13822 board lane represented counts", () => {
  afterEach(() => organizations.cleanup());

  it.each(BOARD_REPRESENTED_PARITY_SCENARIOS.map((s) => [s.name, s] as const))(
    "AC-1 AC-2 AC-3 AC-4 AC-6 every rendered lane carries the List header count on every page (%s)",
    async (_name, scenario) => {
      await organizations.run(async () => {
        const organizationId = await organizations.create();
        const user = await createTestUser(organizationId);
        const projectId = await createTestProject(organizationId, user.id);
        const idByKey = new Map<string, string>();
        for (const [index, row] of BOARD_REPRESENTED_PARITY_ROWS.entries()) {
          const created = await createDbIssue({
            organizationId,
            projectId,
            name: row.key,
            status: row.status,
            sortOrder: index,
          });
          if (row.assignee) {
            await withDb((db) =>
              db.artifact.update({
                where: { id: created.id, organizationId },
                data: { assigneeId: user.id },
              })
            );
          }
          idByKey.set(row.key, created.id);
          const parentId = row.parentKey && idByKey.get(row.parentKey);
          if (parentId) {
            await createDbProducesLink(organizationId, parentId, created.id);
          }
        }

        const pages = await readAllPages(organizationId, projectId, user.id, {
          ...(scenario.filters.assignee ? { assigneeIds: [user.id] } : {}),
          ...(scenario.filters.hideCompleted
            ? { hideCompletedItems: true }
            : {}),
        });

        expect(pages.length).toBeGreaterThan(1);
        for (const page of pages) {
          expect(representedByLane(page)).toEqual(expectedLanes(scenario));
        }
      });
    }
  );

  it("AC-1 counts nothing reached through another organization or project", async () => {
    await organizations.run(async () => {
      const organizationId = await organizations.create();
      const user = await createTestUser(organizationId);
      const projectId = await createTestProject(organizationId, user.id);
      const otherProjectId = await createTestProject(organizationId, user.id);
      const foreignOrganizationId = await organizations.create();
      const foreignUser = await createTestUser(foreignOrganizationId);
      const foreignProjectId = await createTestProject(
        foreignOrganizationId,
        foreignUser.id
      );
      let order = 0;
      const issue = (organization: string, project: string, name: string) =>
        createDbIssue({
          organizationId: organization,
          projectId: project,
          name,
          status: IssueStatus.Todo,
          sortOrder: order++,
        });
      const root = await issue(organizationId, projectId, "Root");
      const child = await issue(organizationId, projectId, "Child");
      await createDbProducesLink(organizationId, root.id, child.id);
      const elsewhere = await issue(
        organizationId,
        otherProjectId,
        "Elsewhere"
      );
      const elsewhereRoot = await issue(
        organizationId,
        otherProjectId,
        "Elsewhere root"
      );
      await createDbProducesLink(organizationId, root.id, elsewhere.id);
      const foreignRoot = await issue(
        foreignOrganizationId,
        foreignProjectId,
        "Foreign root"
      );
      const foreignChild = await issue(
        foreignOrganizationId,
        foreignProjectId,
        "Foreign child"
      );
      await createDbProducesLink(
        foreignOrganizationId,
        foreignRoot.id,
        foreignChild.id
      );
      const foreignInProject = await issue(
        foreignOrganizationId,
        projectId,
        "Foreign row in this project"
      );
      const foreignRootInProject = await issue(
        foreignOrganizationId,
        projectId,
        "Foreign root in this project"
      );
      const underElsewhere = await issue(
        organizationId,
        projectId,
        "Under elsewhere"
      );
      const underForeign = await issue(
        organizationId,
        projectId,
        "Under foreign"
      );
      const underForeignRoot = await issue(
        organizationId,
        projectId,
        "Under foreign root"
      );
      const underElsewhereRoot = await issue(
        organizationId,
        projectId,
        "Under elsewhere root"
      );
      const staleParents: [string, string][] = [
        [elsewhere.id, root.id],
        [underElsewhere.id, elsewhere.id],
        [foreignInProject.id, root.id],
        [underForeign.id, foreignInProject.id],
        [underForeignRoot.id, foreignRootInProject.id],
        [underElsewhereRoot.id, elsewhereRoot.id],
      ];
      for (const [id, parentId] of staleParents) {
        await withDb((db) =>
          db.$executeRaw(Prisma.sql`
            UPDATE artifacts
            SET canonical_parent_id = ${parentId}::uuid
            WHERE id = ${id}::uuid
          `)
        );
      }

      const pages = await readAllPages(organizationId, projectId, user.id);

      expect(pages.flatMap((page) => page.rootIds)).toEqual([root.id]);
      for (const page of pages) {
        expect(
          page.lanes.map((lane) => [lane.id, lane.count, lane.representedCount])
        ).toEqual([[IssueStatus.Todo, 1, 2]]);
      }
      const card = pages
        .flatMap((page) => page.lanes.flatMap((lane) => lane.cards))
        .find((entry) => entry.artifact.id === root.id);
      expect(card?.representedDescendantCount).toBe(1);
    });
  });

  it("AC-9 counts descendants in their root's custom-field lane", async () => {
    await organizations.run(async () => {
      const organizationId = await organizations.create();
      const user = await createTestUser(organizationId);
      const projectId = await createTestProject(organizationId, user.id);
      const issue = (name: string, sortOrder: number) =>
        createDbIssue({
          organizationId,
          projectId,
          name,
          status: IssueStatus.Todo,
          sortOrder,
        });
      const alphaRoot = await issue("Alpha root", 0);
      const blankRoot = await issue("Blank root", 1);
      const alphaChildOne = await issue("Alpha child one", 2);
      const alphaChildTwo = await issue("Alpha child two", 3);
      const blankChild = await issue("Blank child with Alpha", 4);
      await createDbProducesLink(
        organizationId,
        alphaRoot.id,
        alphaChildOne.id
      );
      await createDbProducesLink(
        organizationId,
        alphaRoot.id,
        alphaChildTwo.id
      );
      await createDbProducesLink(organizationId, blankRoot.id, blankChild.id);
      const field = await withDb((db) =>
        db.customField.create({
          data: {
            organizationId,
            name: "Lane",
            fieldType: CustomFieldType.Enum,
            entityTypes: [CustomFieldEntityType.Document],
            showInTable: true,
            isSortable: true,
            isSearchable: true,
            enumOptions: { create: [{ name: "Alpha", sortOrder: 0 }] },
          },
          select: { id: true, enumOptions: { select: { id: true } } },
        })
      );
      const alpha = field.enumOptions[0]?.id ?? "";
      for (const entityId of [alphaRoot.id, blankChild.id]) {
        await withDb((db) =>
          db.customFieldValue.create({
            data: {
              customFieldId: field.id,
              organizationId,
              entityType: CustomFieldEntityType.Document,
              entityId,
              enumValueId: alpha,
              multiEnumValueIds: [],
              peopleValueIds: [],
            },
          })
        );
      }

      const pages = await readAllPages(
        organizationId,
        projectId,
        user.id,
        undefined,
        { groupFieldId: field.id }
      );

      for (const page of pages) {
        expect(
          Object.fromEntries(
            page.lanes.map((lane) => [
              lane.id,
              [lane.count, lane.representedCount],
            ])
          )
        ).toEqual({
          [alpha]: [1, 3],
          [LIST_PAGE_EMPTY_GROUP_KEY]: [1, 2],
        });
      }
    });
  });
});

function expectedLanes(scenario: BoardRepresentedParityScenario) {
  return Object.fromEntries(Object.entries(scenario.expectedLanes));
}

function representedByLane(page: ProjectArtifactBoardPageResponse) {
  return Object.fromEntries(
    page.lanes.map((lane) => [lane.id, lane.representedCount])
  );
}

async function readAllPages(
  organizationId: string,
  projectId: string,
  userId: string,
  filters?: ProjectArtifactBoardPageQuery["filters"],
  extra: Partial<ProjectArtifactBoardPageQuery> = {}
) {
  const pages: ProjectArtifactBoardPageResponse[] = [];
  let cursor: string | undefined;
  do {
    const result = await projectArtifactBoardPageService.read(
      projectId,
      organizationId,
      {
        groupBy: ProjectArtifactBoardGroup.Status,
        pageSize: 1,
        ...extra,
        ...(cursor ? { cursor } : {}),
        ...(filters ? { filters } : {}),
      },
      { statusEvidence: BoardStatusEvidence.Stored, userId }
    );
    if (!result.ok) {
      throw new Error(result.error.message);
    }
    pages.push(result.value);
    cursor = result.value.nextCursor;
  } while (cursor);
  return pages;
}
