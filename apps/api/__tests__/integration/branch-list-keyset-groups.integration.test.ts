import {
  BranchListGroupField,
  type BranchListGrouping,
} from "@repo/api/src/types/branch-list-contract";
import {
  DEFAULT_BRANCH_STATUS_ORDERING,
  ROOT_FIRST_BRANCH_STATUS_ORDERING,
} from "@repo/api/src/types/branch-status-order";
import {
  LIST_PAGE_EMPTY_GROUP_KEY,
  type ListGroupHeader,
  ListPageMode,
  ListPageRefusal,
  ListPageView,
} from "@repo/api/src/types/list-page-contract";
import { ListQueryRefusal } from "@repo/api/src/types/list-query-expression";
import {
  BRANCH_LIST_FIELD_BY_FILTER_FACET,
  BranchListField,
} from "@repo/api/src/types/list-query-fields";
import { PRIORITY_UNSET_VALUE } from "@repo/api/src/types/search-query";
import type { User } from "@repo/api/src/types/user";
import { keys } from "@repo/database/keys";
import { BRANCH_OWNER_UNATTRIBUTED_LABEL } from "@repo/lib/branches/branch-list-page";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  type KeysetGroupParams,
  readKeysetGroups,
  readKeysetIds,
  readServerArm,
  walkKeysetIds,
} from "@/__tests__/support/branches/branch-list-keyset.test-helpers";
import {
  byKey,
  FILTERED,
  type GroupWorld,
  idsWhere,
  isFiltered,
  keysetRequest,
  MEMBER_PAGE_LIMIT,
  OWNER_SIZES,
  ownerHeaders,
  ownerKey,
  ownerKeyOf,
  REPOSITORY_C,
  repositoryOf,
  seedGroupWorld,
  serverGroupFilter,
  shippedGroups,
  sumOf,
  UNOWNED_SIZE,
} from "@/__tests__/support/branches/branch-list-keyset-groups.test-fixtures";
import {
  NOW,
  REPOSITORY_A,
  REPOSITORY_B,
} from "@/__tests__/support/branches/branch-list-sql-parity.test-fixtures";
import {
  createMockRequest,
  createTestAuthContext,
} from "@/__tests__/utils/auth-helpers";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { resetHeldBranchStatusOrderings } from "@/app/branches/branch-status-ordering";
import type { AuthContext } from "@/lib/auth/with-auth";
import type * as FeatureFlagIdentity from "@/lib/feature-flag-identity";

const mocks = vi.hoisted(() => ({ flag: vi.fn() }));
vi.mock("@/lib/feature-flag-identity", async (importOriginal) => ({
  ...(await importOriginal<typeof FeatureFlagIdentity>()),
  evaluateFeatureFlagForAnyIdentity: mocks.flag,
}));

let mockAuthContext: AuthContext;
vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    async (request: unknown) =>
      handler(mockAuthContext, request, Promise.resolve({})),
}));

import { GET } from "@/app/branches/route";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;
const committedOrganizations = createCommittedTestOrganizationTracker();

let world: GroupWorld;

describeIfDb("Branch list keyset arm: group headers and member pages", () => {
  beforeAll(async () => {
    world = await seedGroupWorld(committedOrganizations);
  });

  beforeEach(() => {
    mocks.flag.mockReset();
    mocks.flag.mockResolvedValue(false);
    resetHeldBranchStatusOrderings();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(async () => {
    await committedOrganizations.cleanup();
  });

  it("counts each owner header over the whole filtered population, unfiltered and under a filter, the date window, search and scope, summing to total", async () => {
    const group = { groupBy: BranchListField.Owner };

    const unfiltered = await readKeysetGroups(world.organizationId, {
      limit: MEMBER_PAGE_LIMIT,
      group,
    });
    const filtered = await readKeysetGroups(world.organizationId, {
      ...keysetRequest(FILTERED),
      limit: MEMBER_PAGE_LIMIT,
      group,
    });

    expect(unfiltered.groups).toEqual(ownerHeaders(world, () => true));
    expect(unfiltered.groups.map((header) => header.count).sort()).toEqual(
      [...OWNER_SIZES, UNOWNED_SIZE].sort()
    );
    expect(unfiltered.total).toBe(world.branches.length);
    expect(filtered.groups).toEqual(ownerHeaders(world, isFiltered));
    expect(filtered.total).toBe(world.branches.filter(isFiltered).length);
    expect(sumOf(filtered.groups)).toBe(filtered.total);
    expect(filtered.total).toBeGreaterThan(filtered.groups.length);
    expect(filtered.total).toBeLessThan(unfiltered.total);
  });

  it("walks the 40-member owner group in two member pages, every member once, and reaches the no-owner group and the unset-priority group by key", async () => {
    const forty = ownerKey(world, 0);
    const ownerGroup = (groupKey: string): KeysetGroupParams => ({
      groupBy: BranchListField.Owner,
      groupKey,
    });

    const pages = await walkKeysetIds(world.organizationId, {
      limit: MEMBER_PAGE_LIMIT,
      group: { ...ownerGroup(forty), includeAggregates: false },
    });
    const counted = await readKeysetIds(world.organizationId, {
      limit: MEMBER_PAGE_LIMIT,
      group: ownerGroup(forty),
    });
    const unowned = await walkKeysetIds(world.organizationId, {
      limit: MEMBER_PAGE_LIMIT,
      group: ownerGroup(BRANCH_OWNER_UNATTRIBUTED_LABEL),
    });
    const unsetPriority = await walkKeysetIds(world.organizationId, {
      limit: MEMBER_PAGE_LIMIT,
      group: {
        groupBy: BranchListField.Priority,
        groupKey: LIST_PAGE_EMPTY_GROUP_KEY,
      },
    });

    const walked = pages.flatMap((page) => page.ids);
    expect(pages.map((page) => page.ids.length)).toEqual([25, 15]);
    expect(new Set(walked).size).toBe(walked.length);
    expect([...walked].sort()).toEqual(
      idsWhere(world, (branch) => branch.owner === 0)
    );
    expect(
      pages.map((page) => ({ total: page.total, facets: page.facets }))
    ).toEqual([
      { total: undefined, facets: undefined },
      { total: undefined, facets: undefined },
    ]);
    expect(counted.total).toBe(40);
    expect(counted.facets).toBeDefined();
    expect(unowned.flatMap((page) => page.ids).sort()).toEqual(
      idsWhere(world, (branch) => branch.owner === null)
    );
    expect(unsetPriority.flatMap((page) => page.ids).sort()).toEqual(
      idsWhere(world, (branch) => branch.priority === undefined)
    );
  });

  it("nests each owner's repository subgroups with their own counts", async () => {
    const nested = await readKeysetGroups(world.organizationId, {
      limit: MEMBER_PAGE_LIMIT,
      group: {
        groupBy: BranchListField.Owner,
        secondaryGroupBy: BranchListField.Repo,
      },
    });

    expect(nested.groups).toEqual(
      ownerHeaders(world, () => true).map((header) => ({
        ...header,
        subgroups: [REPOSITORY_A, REPOSITORY_C, REPOSITORY_B].flatMap(
          (repository) => {
            const count = world.branches.filter(
              (branch) =>
                ownerKeyOf(world, branch) === header.key &&
                repositoryOf(branch) === repository
            ).length;
            return count === 0 ? [] : [{ key: repository, count }];
          }
        ),
      }))
    );
    expect(nested.total).toBe(world.branches.length);
  });

  it("returns the headers GET /branches/groups returns and pages each group in pageMode=server's order, for every groupable field", async () => {
    const statusKeys: (string | null)[] = [];
    for (const filters of [{}, FILTERED]) {
      for (const groupBy of Object.values(BranchListGroupField)) {
        const label = `${groupBy} ${filters === FILTERED ? "filtered" : "all"}`;
        const shipped = await shippedGroups(world, filters, { groupBy });
        const headers = await readKeysetGroups(world.organizationId, {
          ...keysetRequest(filters),
          limit: MEMBER_PAGE_LIMIT,
          group: { groupBy: BRANCH_LIST_FIELD_BY_FILTER_FACET[groupBy] },
        });

        expect(headers.total, label).toBe(shipped.total);
        if (groupBy === BranchListGroupField.Status) {
          expect(byKey(headers.groups), label).toEqual(byKey(shipped.groups));
          statusKeys.push(...headers.groups.map((header) => header.key));
        } else {
          expect(headers.groups, label).toEqual(shipped.groups);
        }
        for (const header of headers.groups) {
          const server = await readServerArm(world.organizationId, {
            ...filters,
            ...serverGroupFilter(groupBy, header.key),
          });
          const members = await walkKeysetIds(world.organizationId, {
            ...keysetRequest(filters),
            limit: MEMBER_PAGE_LIMIT,
            group: {
              groupBy: BRANCH_LIST_FIELD_BY_FILTER_FACET[groupBy],
              groupKey: header.key ?? LIST_PAGE_EMPTY_GROUP_KEY,
            },
          });
          const memberLabel = `${label} ${String(header.key)}`;
          expect(
            members.flatMap((page) => page.ids),
            memberLabel
          ).toEqual(server.items.map((item) => item.id));
          expect(members[0]?.total, memberLabel).toBe(header.count);
        }
      }
    }
    expect(new Set(statusKeys).size).toBeGreaterThan(2);
  });

  it("returns the nested headers GET /branches/groups returns and pages one cell in pageMode=server's order", async () => {
    const grouping: BranchListGrouping = {
      groupBy: BranchListGroupField.Repository,
      secondaryGroupBy: BranchListGroupField.Priority,
    };
    const shipped = await shippedGroups(world, FILTERED, grouping);
    const group = {
      groupBy: BranchListField.Repo,
      secondaryGroupBy: BranchListField.Priority,
    };

    const nested = await readKeysetGroups(world.organizationId, {
      ...keysetRequest(FILTERED),
      limit: MEMBER_PAGE_LIMIT,
      group,
    });
    const cell = await walkKeysetIds(world.organizationId, {
      ...keysetRequest(FILTERED),
      limit: MEMBER_PAGE_LIMIT,
      group: {
        ...group,
        groupKey: REPOSITORY_A,
        secondaryGroupKey: LIST_PAGE_EMPTY_GROUP_KEY,
      },
    });
    const server = await readServerArm(world.organizationId, {
      ...FILTERED,
      priorities: [PRIORITY_UNSET_VALUE],
    });

    expect({ groups: nested.groups, total: nested.total }).toEqual(shipped);
    expect(nested.groups[0]?.subgroups?.length).toBeGreaterThan(1);
    expect(cell.flatMap((page) => page.ids)).toEqual(
      server.items.map((item) => item.id)
    );
    expect(server.items.length).toBeGreaterThan(0);
  });

  it("orders status headers by the resolved status ordering's rank, not by key", async () => {
    const ranked = (keysOf: readonly ListGroupHeader[]) =>
      keysOf.map((header) => header.key);
    for (const statusOrdering of [
      DEFAULT_BRANCH_STATUS_ORDERING,
      ROOT_FIRST_BRANCH_STATUS_ORDERING,
    ]) {
      const headers = await readKeysetGroups(world.organizationId, {
        limit: MEMBER_PAGE_LIMIT,
        statusOrdering,
        group: { groupBy: BranchListField.Status },
      });
      const keysInOrder = ranked(headers.groups);
      const byRank = [...keysInOrder].sort(
        (left, right) =>
          (statusOrdering.rank(left) ?? Number.MAX_SAFE_INTEGER) -
          (statusOrdering.rank(right) ?? Number.MAX_SAFE_INTEGER)
      );

      expect(keysInOrder, statusOrdering.name).toEqual(byRank);
      expect(keysInOrder, statusOrdering.name).not.toEqual(
        ranked(byKey(headers.groups))
      );
    }
  });

  it("serves headers and member pages from GET /branches, and refuses a member cursor replayed under another groupKey, includeAggregates=false off a member page, and an ungroupable field", async () => {
    const forty = ownerKey(world, 0);
    const twelve = ownerKey(world, 1);
    signIn();
    const grouped = `pageMode=${ListPageMode.Keyset}&limit=${MEMBER_PAGE_LIMIT}&groupBy=${BranchListField.Owner}`;
    const memberPage = (groupKey: string, cursor?: string) =>
      getJson(
        `${grouped}&groupKey=${encodeURIComponent(groupKey)}&includeAggregates=false${
          cursor === undefined ? "" : `&cursor=${cursor}`
        }`
      );

    const headers = await getJson(`${grouped}&view=${ListPageView.Groups}`);
    const first = await memberPage(forty);
    const second = await memberPage(forty, first.body.data.nextCursor);
    const replayed = await memberPage(twelve, first.body.data.nextCursor);
    const ungroupedWithoutAggregates = await getJson(
      `pageMode=${ListPageMode.Keyset}&limit=${MEMBER_PAGE_LIMIT}&includeAggregates=false`
    );
    const ungroupable = await getJson(
      `pageMode=${ListPageMode.Keyset}&limit=${MEMBER_PAGE_LIMIT}&groupBy=${BranchListField.Name}&view=${ListPageView.Groups}`
    );

    expect(headers.status).toBe(200);
    expect(headers.body.data.groups).toEqual(ownerHeaders(world, () => true));
    expect(headers.body.data.total).toBe(world.branches.length);
    expect(headers.body.data.items).toBeUndefined();
    expect([first.status, second.status]).toEqual([200, 200]);
    expect(first.body.data.total).toBeUndefined();
    expect(first.body.data.facets).toBeUndefined();
    expect(first.body.data.lastActiveCohort).toBeUndefined();
    expect(
      [...first.body.data.items, ...second.body.data.items]
        .map((item: { id: string }) => item.id)
        .sort()
    ).toEqual(idsWhere(world, (branch) => branch.owner === 0));
    expect(replayed.status).toBe(400);
    expect(replayed.body.code).toBe(ListPageRefusal.CursorQueryMismatch);
    expect(ungroupedWithoutAggregates.status).toBe(400);
    expect(ungroupable.status).toBe(400);
    expect(ungroupable.body.code).toBe(ListQueryRefusal.UnsupportedField);
  });
});

function signIn() {
  mockAuthContext = createTestAuthContext({
    user: {
      ...createTestAuthContext().user,
      organizationId: world.organizationId,
    } as User,
  });
}

async function getJson(query: string) {
  const response = await GET(
    createMockRequest({ url: `http://localhost:3002/branches?${query}` }),
    { params: Promise.resolve({}) }
  );
  return { status: response.status, body: await response.json() };
}
