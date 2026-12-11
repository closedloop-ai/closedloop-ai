import { BranchStatus } from "@repo/api/src/types/branch";
import {
  BRANCH_LIST_SERVER_PAGE_SIZE,
  BranchListGroupField,
  BranchListPageMode,
  BranchListSortDirection,
  BranchListSortKey,
} from "@repo/api/src/types/branch-list-contract";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import {
  ACTIVITY_AT,
  createBranchArtifact,
  linkValidSession,
} from "@/__tests__/support/branches/visible-branch.test-fixtures";
import { drainUntilQuiescent } from "@/__tests__/support/stored-values/drain-until-quiescent";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { branchListGroupsQuerySchema } from "./branch-list-groups-query";
import { branchListGroupsService } from "./branch-list-groups-service";
import { branchReadService } from "./branch-read-service";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;
const committedOrganizations = createCommittedTestOrganizationTracker();

afterEach(() => committedOrganizations.cleanup());

const WEB = "acme/web";
const API = "acme/api";
const WEB_BRANCHES = BRANCH_LIST_SERVER_PAGE_SIZE + 6;
const API_BRANCHES = 3;

async function seedRepository(
  organizationId: string,
  userId: string,
  repositoryFullName: string,
  count: number
): Promise<void> {
  await withDb(async (db) => {
    for (let index = 0; index < count; index += 1) {
      const branchName = `${repositoryFullName.replace("/", "-")}-${index}`;
      const branchId = await createBranchArtifact(
        db,
        organizationId,
        branchName,
        {
          firstPushedAt: ACTIVITY_AT,
          repositoryFullName,
          seedRepository: index === 0,
        }
      );
      await linkValidSession(db, organizationId, branchId, branchName, userId);
    }
  });
  await drainUntilQuiescent();
}

function populationQuery(groupBy: BranchListGroupField) {
  return branchListGroupsQuerySchema.parse({
    pageMode: BranchListPageMode.Server,
    sortKey: BranchListSortKey.Name,
    sortDir: BranchListSortDirection.Asc,
    groupBy,
  });
}

describeIfDb("branchListGroupsService.listGroups (ISS-14421)", () => {
  it("counts each repository over the whole population, scoped to the org", async () => {
    await committedOrganizations.run(async () => {
      const organizationId = await committedOrganizations.create();
      const otherOrganizationId = await committedOrganizations.create();
      const user = await createTestUser(organizationId);
      const otherUser = await createTestUser(otherOrganizationId);
      await seedRepository(organizationId, user.id, WEB, WEB_BRANCHES);
      await seedRepository(organizationId, user.id, API, API_BRANCHES);
      await seedRepository(otherOrganizationId, otherUser.id, WEB, 2);

      const { grouping, list } = populationQuery(
        BranchListGroupField.Repository
      );
      const headers = await branchListGroupsService.listGroups(
        organizationId,
        list,
        grouping
      );

      expect(headers.groups).toEqual([
        { key: API, count: API_BRANCHES },
        { key: WEB, count: WEB_BRANCHES },
      ]);
      expect(headers.total).toBe(WEB_BRANCHES + API_BRANCHES);
      expect(WEB_BRANCHES).toBeGreaterThan(BRANCH_LIST_SERVER_PAGE_SIZE);
    });
  });

  it("matches the cell read narrowed to a group's key, page for page", async () => {
    await committedOrganizations.run(async () => {
      const organizationId = await committedOrganizations.create();
      const user = await createTestUser(organizationId);
      await seedRepository(organizationId, user.id, WEB, WEB_BRANCHES);
      await seedRepository(organizationId, user.id, API, API_BRANCHES);

      const { grouping, list } = populationQuery(
        BranchListGroupField.Repository
      );
      const headers = await branchListGroupsService.listGroups(
        organizationId,
        list,
        grouping
      );
      const webHeader = headers.groups.find((group) => group.key === WEB);
      const cellQuery = {
        ...list,
        repositories: [WEB],
        limit: BRANCH_LIST_SERVER_PAGE_SIZE,
      };
      const first = await branchReadService.listBranches(organizationId, {
        ...cellQuery,
        offset: 0,
      });
      const second = await branchReadService.listBranches(organizationId, {
        ...cellQuery,
        offset: BRANCH_LIST_SERVER_PAGE_SIZE,
      });
      const cellRows = [...first.items, ...second.items];

      expect(first.total).toBe(webHeader?.count);
      expect(first.hasMore).toBe(true);
      expect(second.hasMore).toBe(false);
      expect(cellRows).toHaveLength(WEB_BRANCHES);
      expect(new Set(cellRows.map((row) => row.id)).size).toBe(WEB_BRANCHES);
      expect(cellRows.every((row) => row.repoFullName === WEB)).toBe(true);
    });
  });

  it("nests the secondary level under each group", async () => {
    await committedOrganizations.run(async () => {
      const organizationId = await committedOrganizations.create();
      const user = await createTestUser(organizationId);
      await seedRepository(organizationId, user.id, WEB, 2);
      await seedRepository(organizationId, user.id, API, 1);

      const parsed = branchListGroupsQuerySchema.parse({
        pageMode: BranchListPageMode.Server,
        groupBy: BranchListGroupField.Repository,
        secondaryGroupBy: BranchListGroupField.Priority,
      });
      const headers = await branchListGroupsService.listGroups(
        organizationId,
        parsed.list,
        parsed.grouping
      );

      expect(headers.groups).toEqual([
        { key: API, count: 1, subgroups: [{ key: null, count: 1 }] },
        { key: WEB, count: 2, subgroups: [{ key: null, count: 2 }] },
      ]);
    });
  });

  it("names owner and status keys the cell filters narrow on", async () => {
    await committedOrganizations.run(async () => {
      const organizationId = await committedOrganizations.create();
      const user = await createTestUser(organizationId);
      await seedRepository(organizationId, user.id, WEB, 3);

      for (const [groupBy, narrow] of [
        [BranchListGroupField.Owner, (key: string) => ({ owners: [key] })],
        [
          BranchListGroupField.Status,
          (key: string) => ({
            statuses: Object.values(BranchStatus).filter(
              (status) => status === key
            ),
          }),
        ],
      ] as const) {
        const { grouping, list } = populationQuery(groupBy);
        const headers = await branchListGroupsService.listGroups(
          organizationId,
          list,
          grouping
        );
        expect(headers.groups.length).toBeGreaterThan(0);
        for (const header of headers.groups) {
          const cell = await branchReadService.listBranches(organizationId, {
            ...list,
            ...narrow(header.key ?? ""),
          });
          expect(cell.total).toBe(header.count);
        }
      }
    });
  });
});
