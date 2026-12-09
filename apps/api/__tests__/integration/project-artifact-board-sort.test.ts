import {
  BOARD_SORT_PARITY_CASES,
  BOARD_SORT_PARITY_EPOCH,
  BOARD_SORT_PARITY_ROWS,
  type BoardSortParityAssignee,
} from "@repo/api/src/project-artifact-board-sort-parity.test-fixtures";
import { ArtifactType } from "@repo/api/src/types/artifact";
import { BranchStatus } from "@repo/api/src/types/branch";
import { IssueStatus } from "@repo/api/src/types/document";
import { GitHubPRState } from "@repo/api/src/types/github";
import {
  ProjectArtifactBoardGroup,
  ProjectArtifactBoardPageError,
  ProjectArtifactBoardSort,
  ProjectArtifactBoardSortDirection,
} from "@repo/api/src/types/project-artifact-board-page";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import {
  seedBoardRoot,
  withBoardFixture,
} from "@/__tests__/support/artifacts/project-artifact-board.test-db";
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

describe.skipIf(!hasDatabase)("Project artifact board sort parity", () => {
  afterEach(() => organizations.cleanup());

  it("orders every sort key as the project table does, ties in stack rank", async () => {
    await organizations.run(async () => {
      const organizationId = await organizations.create();
      const viewer = await createTestUser(organizationId);
      const projectId = await createTestProject(organizationId, viewer.id);
      const idByKey = await seedRows(organizationId, projectId);
      const keyById = new Map(
        [...idByKey].map(([key, id]) => [id, key] as const)
      );

      for (const parityCase of BOARD_SORT_PARITY_CASES) {
        const order = await readOrder(
          { organizationId, projectId, viewerId: viewer.id },
          parityCase
        );
        expect(
          order.map((id) => keyById.get(id)),
          `${parityCase.by} ${parityCase.direction}`
        ).toEqual(parityCase.expected);
      }

      const unsorted = await readOrder(
        { organizationId, projectId, viewerId: viewer.id },
        {
          by: ProjectArtifactBoardSort.StackRank,
          direction: ProjectArtifactBoardSortDirection.Desc,
        }
      );
      expect(unsorted.map((id) => keyById.get(id))).toEqual(
        BOARD_SORT_PARITY_ROWS.map((row) => row.key)
      );
    });
  });

  it("orders observed Branch statuses by visible label across page boundaries", async () => {
    await withBoardFixture(organizations, async (fixture) => {
      const branch = (name: string, status: BranchStatus, sortOrder: number) =>
        seedBoardRoot(fixture, {
          name,
          status,
          sortOrder,
          type: ArtifactType.Branch,
        });
      const draft = await branch("Draft PR", BranchStatus.Open, 5);
      const open = await branch("Open Branch", BranchStatus.Open, 2);
      const review = await branch("Stored review", BranchStatus.Review, 3);
      const blocked = await branch("Stored blocked", BranchStatus.Blocked, 4);
      const merged = await branch("Merged PR", BranchStatus.Open, 0);
      const closed = await branch("Closed PR", BranchStatus.Open, 1);
      const document = await seedBoardRoot(fixture, {
        name: "Todo issue",
        status: IssueStatus.Todo,
        sortOrder: 6,
      });
      const observedAt = new Date("2026-11-03T12:00:00.000Z");
      await withDb(async (db) => {
        await db.branchDetail.createMany({
          data: [
            {
              artifactId: draft,
              organizationId: fixture.organizationId,
              repositoryFullName: "closedloop-ai/closedloop-ai",
              branchName: "draft-pr",
            },
            {
              artifactId: merged,
              organizationId: fixture.organizationId,
              repositoryFullName: "closedloop-ai/closedloop-ai",
              branchName: "merged-pr",
            },
            {
              artifactId: closed,
              organizationId: fixture.organizationId,
              repositoryFullName: "closedloop-ai/closedloop-ai",
              branchName: "closed-pr",
            },
          ],
        });
        await db.pullRequestDetail.createMany({
          data: [
            {
              organizationId: fixture.organizationId,
              branchArtifactId: draft,
              number: 13_625,
              repositoryFullName: "closedloop-ai/closedloop-ai",
              prState: GitHubPRState.Open,
              isDraft: true,
              lastVerifiedAt: observedAt,
            },
            {
              organizationId: fixture.organizationId,
              branchArtifactId: merged,
              number: 13_626,
              repositoryFullName: "closedloop-ai/closedloop-ai",
              prState: GitHubPRState.Merged,
              mergedAt: observedAt,
              lastVerifiedAt: observedAt,
            },
            {
              organizationId: fixture.organizationId,
              branchArtifactId: closed,
              number: 13_627,
              repositoryFullName: "closedloop-ai/closedloop-ai",
              prState: GitHubPRState.Closed,
              closedAt: observedAt,
              lastVerifiedAt: observedAt,
            },
          ],
        });
      });
      const order = await readOrder(
        {
          organizationId: fixture.organizationId,
          projectId: fixture.projectId,
          viewerId: fixture.userId,
        },
        {
          by: ProjectArtifactBoardSort.Status,
          direction: ProjectArtifactBoardSortDirection.Asc,
        },
        1
      );
      expect(order).toEqual([
        closed,
        merged,
        draft,
        blocked,
        open,
        review,
        document,
      ]);
    });
  });
});

describe.skipIf(!hasDatabase)("Project artifact board sorted cursor", () => {
  afterEach(() => organizations.cleanup());

  it("refuses a cursor when an edit moved a row under the active sort", async () => {
    await organizations.run(async () => {
      const organizationId = await organizations.create();
      const viewer = await createTestUser(organizationId);
      const projectId = await createTestProject(organizationId, viewer.id);
      const idByKey = await seedRows(organizationId, projectId);
      const query = {
        groupBy: ProjectArtifactBoardGroup.None,
        pageSize: 2,
        sortBy: ProjectArtifactBoardSort.Title,
        sortDir: ProjectArtifactBoardSortDirection.Asc,
      };
      const viewerScope = {
        statusEvidence: BoardStatusEvidence.Stored,
        userId: viewer.id,
      };
      const first = await projectArtifactBoardPageService.read(
        projectId,
        organizationId,
        query,
        viewerScope
      );
      if (!(first.ok && first.value.nextCursor)) {
        throw new Error("expected a second page");
      }
      const renamedId = idByKey.get("plan-draft");
      await withDb((db) =>
        db.artifact.update({
          where: { id: renamedId },
          data: { name: "aardvark" },
        })
      );
      const second = await projectArtifactBoardPageService.read(
        projectId,
        organizationId,
        { ...query, cursor: first.value.nextCursor },
        viewerScope
      );
      expect(second).toMatchObject({
        ok: false,
        error: { code: ProjectArtifactBoardPageError.StaleRevision },
      });
    });
  });
});

async function seedRows(organizationId: string, projectId: string) {
  const userIdByEmail = new Map<string, string>();
  const idByKey = new Map<string, string>();
  for (const [index, row] of BOARD_SORT_PARITY_ROWS.entries()) {
    const assigneeId = row.assignee
      ? await seededAssignee(organizationId, row.assignee, userIdByEmail)
      : null;
    const created = await withDb((db) =>
      db.artifact.create({
        data: {
          assigneeId,
          name: row.name,
          organizationId,
          priority: row.priority,
          projectId,
          slug: row.slug,
          sortOrder: index,
          status: row.status,
          subtype: row.subtype,
          type: row.type,
          updatedAt: new Date(
            BOARD_SORT_PARITY_EPOCH.getTime() + row.updatedMinutes * 60_000
          ),
        },
        select: { id: true },
      })
    );
    idByKey.set(row.key, created.id);
  }
  return idByKey;
}

async function seededAssignee(
  organizationId: string,
  assignee: BoardSortParityAssignee,
  userIdByEmail: Map<string, string>
) {
  const existing = userIdByEmail.get(assignee.email);
  if (existing) {
    return existing;
  }
  const user = await createTestUser(organizationId);
  await withDb((db) =>
    db.user.update({
      where: { id: user.id },
      data: {
        email: assignee.email.replace("@", `+${organizationId}@`),
        firstName: assignee.firstName,
        lastName: assignee.lastName,
      },
    })
  );
  userIdByEmail.set(assignee.email, user.id);
  return user.id;
}

async function readOrder(
  scope: { organizationId: string; projectId: string; viewerId: string },
  sort: {
    by: ProjectArtifactBoardSort;
    direction: ProjectArtifactBoardSortDirection;
  },
  pageSize = 2
) {
  const ids: string[] = [];
  let cursor: string | undefined;
  do {
    const result = await projectArtifactBoardPageService.read(
      scope.projectId,
      scope.organizationId,
      {
        ...(cursor ? { cursor } : {}),
        groupBy: ProjectArtifactBoardGroup.None,
        pageSize,
        sortBy: sort.by,
        sortDir: sort.direction,
      },
      {
        statusEvidence: BoardStatusEvidence.Stored,
        userId: scope.viewerId,
      }
    );
    if (!result.ok) {
      throw new Error(result.error.message);
    }
    ids.push(...result.value.rootIds);
    cursor = result.value.nextCursor;
  } while (cursor);
  return ids;
}
