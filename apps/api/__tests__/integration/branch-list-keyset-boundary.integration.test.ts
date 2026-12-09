import { BranchStatus } from "@repo/api/src/types/branch";
import {
  DEFAULT_BRANCH_STATUS_ORDERING,
  ROOT_FIRST_BRANCH_STATUS_ORDERING,
} from "@repo/api/src/types/branch-status-order";
import { GitHubPRState } from "@repo/api/src/types/github";
import { ListPageRefusal } from "@repo/api/src/types/list-page-contract";
import {
  ListFilterOperator,
  ListSortDirection,
} from "@repo/api/src/types/list-query-expression";
import { BranchListField } from "@repo/api/src/types/list-query-fields";
import { ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { BRANCH_OWNER_UNATTRIBUTED_LABEL } from "@repo/lib/branches/branch-list-page";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  branchExpression,
  branchIdsByName,
  keysetFacetCounts,
  keysetInput,
  keysetQuery,
  readKeysetIds,
  readServerArm,
  walkKeysetIds,
} from "@/__tests__/support/branches/branch-list-keyset.test-helpers";
import {
  NOW,
  type SeedBranch,
  seedCorpus,
} from "@/__tests__/support/branches/branch-list-sql-parity.test-fixtures";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { readBranchListKeysetIds } from "@/app/branches/branch-list-keyset-read";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;
const committedOrganizations = createCommittedTestOrganizationTracker();

const MINUTE_MS = 60_000;

describeIfDb("Branches keyset walk boundaries", () => {
  afterEach(async () => {
    vi.useRealTimers();
    await committedOrganizations.cleanup();
  });

  it("walks rows whose sort key ties on every row once each, in id order, as pageMode=server orders them", async () => {
    const organizationId = await seedAt(
      ["g", "c", "e", "a", "f", "b", "d"].map((key) => ({
        branchName: `tie/${key}`,
        sessions: 1,
        lastActiveMinutesAgo: 30,
      }))
    );
    const ids = [...(await branchIdsByName(organizationId)).values()].sort();

    const pages = await walkKeysetIds(organizationId, { limit: 2 });
    const server = await readServerArm(organizationId, {});

    expect(pages.map((page) => page.ids)).toEqual([
      ids.slice(0, 2),
      ids.slice(2, 4),
      ids.slice(4, 6),
      ids.slice(6),
    ]);
    expect(server.items.map((item) => item.id)).toEqual(ids);
  });

  it("ends on the page that completes the first page's total, with the total and facets on the first page only", async () => {
    const organizationId = await seedAt(activityLadder(6));

    const pages = await walkKeysetIds(organizationId, { limit: 2 });

    expect(
      pages.map((page) => ({
        rows: page.ids.length,
        total: page.total,
        hasMore: page.hasMore,
        continues: page.nextCursor !== undefined,
        hasFacets: page.facets !== undefined,
      }))
    ).toEqual([
      { rows: 2, total: 6, hasMore: true, continues: true, hasFacets: true },
      {
        rows: 2,
        total: undefined,
        hasMore: true,
        continues: true,
        hasFacets: false,
      },
      {
        rows: 2,
        total: undefined,
        hasMore: false,
        continues: false,
        hasFacets: false,
      },
    ]);
    expect(new Set(pages.flatMap((page) => page.ids)).size).toBe(6);
  });

  it("does not serve again a row whose key moved above the cursor mid-walk, and serves every unchanged row once", async () => {
    const organizationId = await seedAt(activityLadder(6));
    const ids = await branchIdsByName(organizationId);
    const named = (...names: string[]) => names.map((name) => ids.get(name));

    const first = await readKeysetIds(organizationId, { limit: 2 });
    await withDb((db) =>
      db.branchDetail.update({
        where: { artifactId: ids.get("ladder/5") },
        data: { lastActivityAt: new Date(NOW.getTime() - MINUTE_MS) },
        select: { artifactId: true },
      })
    );
    const second = await readKeysetIds(organizationId, {
      limit: 2,
      cursor: first.nextCursor,
    });
    const third = await readKeysetIds(organizationId, {
      limit: 2,
      cursor: second.nextCursor,
    });

    expect([first.ids, second.ids, third.ids]).toEqual([
      named("ladder/1", "ladder/2"),
      named("ladder/3", "ladder/4"),
      named("ladder/6"),
    ]);
    expect(third.nextCursor).toBeUndefined();
  });

  it("leaves the rest of the walk unchanged when a row enters the list above the cursor", async () => {
    const organizationId = await seedAt([
      ...activityLadder(5),
      { branchName: "late", sessions: 1, lastActiveMinutesAgo: 1 },
    ]);
    const ids = await branchIdsByName(organizationId);
    const named = (...names: string[]) => names.map((name) => ids.get(name));
    const setEligible = (eligible: boolean) =>
      withDb((db) =>
        db.branchDetail.update({
          where: { artifactId: ids.get("late") },
          data: { hasWroteSession: eligible },
          select: { artifactId: true },
        })
      );
    await setEligible(false);

    const first = await readKeysetIds(organizationId, { limit: 2 });
    await setEligible(true);
    const second = await readKeysetIds(organizationId, {
      limit: 2,
      cursor: first.nextCursor,
    });
    const third = await readKeysetIds(organizationId, {
      limit: 2,
      cursor: second.nextCursor,
    });
    const reread = await readKeysetIds(organizationId, { limit: 2 });

    expect([first.ids, second.ids, third.ids]).toEqual([
      named("ladder/1", "ladder/2"),
      named("ladder/3", "ladder/4"),
      named("ladder/5"),
    ]);
    expect([first.total, reread.total]).toEqual([5, 6]);
    expect(reread.ids).toEqual(named("late", "ladder/1"));
  });

  it("refuses a cursor replayed under another sort, viewer, status ordering or organization, and a cursor that is not one", async () => {
    const organizationId = await seedAt(activityLadder(3));
    const otherOrganizationId = await committedOrganizations.create();
    const first = await readKeysetIds(organizationId, {
      limit: 1,
      viewerId: "viewer-1",
    });
    const replay = async (
      replayOrganizationId: string,
      read: Parameters<typeof keysetQuery>[0] & { viewerId: string }
    ) => {
      const result = await readBranchListKeysetIds(
        keysetQuery({ ...read, cursor: read.cursor ?? first.nextCursor }),
        keysetInput(replayOrganizationId, read),
        read.statusOrdering ?? DEFAULT_BRANCH_STATUS_ORDERING
      );
      return result.ok ? result.page.items.length : result.refused.code;
    };

    expect(
      await Promise.all([
        replay(organizationId, { limit: 1, viewerId: "viewer-1" }),
        replay(organizationId, {
          limit: 1,
          viewerId: "viewer-1",
          listQuery: branchExpression(
            [],
            [
              {
                field: BranchListField.Name,
                direction: ListSortDirection.Asc,
              },
            ]
          ),
        }),
        replay(organizationId, { limit: 1, viewerId: "viewer-2" }),
        replay(organizationId, {
          limit: 1,
          viewerId: "viewer-1",
          statusOrdering: ROOT_FIRST_BRANCH_STATUS_ORDERING,
        }),
        replay(otherOrganizationId, { limit: 1, viewerId: "viewer-1" }),
        replay(organizationId, {
          limit: 1,
          viewerId: "viewer-1",
          cursor: "bm90LWEtY3Vyc29y",
        }),
      ])
    ).toEqual([
      1,
      ListPageRefusal.CursorQueryMismatch,
      ListPageRefusal.CursorQueryMismatch,
      ListPageRefusal.CursorQueryMismatch,
      ListPageRefusal.CursorQueryMismatch,
      ListPageRefusal.CursorMalformed,
    ]);
  });

  it("orders a two-rule sort by its second rule where the first ties", async () => {
    const organizationId = await seedAt([
      { branchName: "pair/d", sessions: 1, lastActiveMinutesAgo: 10 },
      { branchName: "pair/a", sessions: 2, lastActiveMinutesAgo: 20 },
      { branchName: "pair/b", sessions: 1, lastActiveMinutesAgo: 30 },
      { branchName: "pair/c", sessions: 2, lastActiveMinutesAgo: 40 },
    ]);
    const ids = await branchIdsByName(organizationId);

    const pages = await walkKeysetIds(organizationId, {
      limit: 3,
      listQuery: branchExpression(
        [],
        [
          {
            field: BranchListField.Sessions,
            direction: ListSortDirection.Desc,
          },
          { field: BranchListField.Name, direction: ListSortDirection.Asc },
        ]
      ),
    });

    expect(pages.flatMap((page) => page.ids)).toEqual(
      ["pair/a", "pair/c", "pair/b", "pair/d"].map((name) => ids.get(name))
    );
  });

  it("counts each facet without its own filter: Owner = Maya and Status = Open still shows 8 Open and 12 Merged (PRD-601 X2), and the total is the row count", async () => {
    const mayaBranches = [
      ...statusBranches("maya/open", 8, GitHubPRState.Open),
      ...statusBranches("maya/merged", 12, GitHubPRState.Merged),
    ];
    const organizationId = await seedAt([
      ...mayaBranches,
      ...statusBranches("other/open", 3, GitHubPRState.Open),
      ...statusBranches("other/merged", 2, GitHubPRState.Merged),
    ]);
    const maya = await createTestUser(organizationId, {
      firstName: "Maya",
      lastName: "Okafor",
    });
    await withDb((db) =>
      db.artifact.updateMany({
        where: {
          organizationId,
          type: ArtifactType.BRANCH,
          name: { in: mayaBranches.map((branch) => branch.branchName) },
        },
        data: { assigneeId: maya.id },
      })
    );
    const fields = [BranchListField.Owner, BranchListField.Status];
    const unfiltered = await readKeysetIds(organizationId, { limit: 1 });
    const owners = keysetFacetCounts(unfiltered.facets, fields)[
      BranchListField.Owner
    ];
    const mayaKey = Object.keys(owners ?? {}).find(
      (key) => key !== BRANCH_OWNER_UNATTRIBUTED_LABEL
    );
    if (mayaKey === undefined) {
      throw new Error("The Owner facet must offer the assigned owner");
    }
    const listQuery = branchExpression([
      {
        field: BranchListField.Owner,
        operator: ListFilterOperator.IsAnyOf,
        values: [mayaKey],
      },
      {
        field: BranchListField.Status,
        operator: ListFilterOperator.IsAnyOf,
        values: [BranchStatus.Open],
      },
    ]);

    const pages = await walkKeysetIds(organizationId, { limit: 3, listQuery });
    const server = await readServerArm(organizationId, {
      owners: [mayaKey],
      statuses: [BranchStatus.Open],
    });

    expect(owners).toEqual({
      [mayaKey]: 20,
      [BRANCH_OWNER_UNATTRIBUTED_LABEL]: 5,
    });
    expect(keysetFacetCounts(pages[0]?.facets, fields)).toEqual({
      [BranchListField.Owner]: {
        [mayaKey]: 8,
        [BRANCH_OWNER_UNATTRIBUTED_LABEL]: 3,
      },
      [BranchListField.Status]: {
        [BranchStatus.Open]: 8,
        [BranchStatus.Merged]: 12,
      },
    });
    expect({
      total: pages[0]?.total,
      rows: pages.flatMap((page) => page.ids).length,
      serverTotal: server.total,
    }).toEqual({ total: 8, rows: 8, serverTotal: 8 });
  });
});

async function seedAt(branches: SeedBranch[]): Promise<string> {
  const organizationId = await committedOrganizations.create();
  await seedCorpus(organizationId, branches);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  return organizationId;
}

function activityLadder(count: number): SeedBranch[] {
  return Array.from({ length: count }, (_, index) => ({
    branchName: `ladder/${index + 1}`,
    sessions: 1,
    lastActiveMinutesAgo: (index + 1) * 10,
  }));
}

function statusBranches(
  prefix: string,
  count: number,
  state: GitHubPRState
): SeedBranch[] {
  return Array.from({ length: count }, (_, index) => ({
    branchName: `${prefix}-${index + 1}`,
    sessions: 1,
    lastActiveMinutesAgo: index + 1,
    ...(state === GitHubPRState.Merged ? { artifactStatus: state } : {}),
    pullRequest: { state, merged: state === GitHubPRState.Merged },
  }));
}
