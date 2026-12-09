import { BranchStatus } from "@repo/api/src/types/branch";
import { BranchPersonProvider } from "@repo/api/src/types/branch-identity";
import {
  BranchListGroupField,
  type BranchListGrouping,
} from "@repo/api/src/types/branch-list-contract";
import { Priority } from "@repo/api/src/types/common";
import { GitHubPRState } from "@repo/api/src/types/github";
import type { ListGroupHeader } from "@repo/api/src/types/list-page-contract";
import { PRIORITY_UNSET_VALUE } from "@repo/api/src/types/search-query";
import { withDb } from "@repo/database";
import { BRANCH_OWNER_UNATTRIBUTED_LABEL } from "@repo/lib/branches/branch-list-page";
import {
  branchIdsByName,
  expressionForServerQuery,
  type ServerArmFilters,
} from "@/__tests__/support/branches/branch-list-keyset.test-helpers";
import {
  NOW,
  operationQueryFor,
  REPOSITORY_A,
  REPOSITORY_B,
  type SeedBranch,
  seedCorpus,
  seedRepositoryAuthority,
} from "@/__tests__/support/branches/branch-list-sql-parity.test-fixtures";
import { createTestUser } from "@/__tests__/utils/db-helpers";
import { branchListGroupsService } from "@/app/branches/branch-list-groups-service";

export const MEMBER_PAGE_LIMIT = 25;
export const OWNER_SIZES = [40, 12, 8];
const OWNER_LAST_NAMES_BY_KEY_RANK = ["Zed", "Mid", "Abe"];
export const REPOSITORY_C = "acme_x/widgets";
export const UNOWNED_SIZE = 3;
const OWNER_FIRST_NAME = "Owner";
const SEARCH_TERM = "needle";
const STALE_MINUTES = 20 * 24 * 60;
const WEEK_START = new Date(NOW.getTime() - 7 * 24 * 60 * 60_000);
const PRIORITY_CYCLE = [
  Priority.Low,
  undefined,
  Priority.High,
  Priority.Medium,
  undefined,
];
export const FILTERED: Partial<ServerArmFilters> = {
  repositories: [REPOSITORY_A],
  startDate: WEEK_START,
  search: SEARCH_TERM,
};

export type FixtureBranch = SeedBranch & {
  owner: number | null;
  index: number;
};

export type GroupWorld = {
  organizationId: string;
  branches: FixtureBranch[];
  ownerKeys: string[];
  labelByOwnerKey: Map<string, string>;
  idByName: Map<string, string>;
};

export async function seedGroupWorld(committedOrganizations: {
  create: () => Promise<string>;
}): Promise<GroupWorld> {
  const organizationId = await committedOrganizations.create();
  const otherOrganizationId = await committedOrganizations.create();
  const branches = fixtureBranches();
  await seedRepositoryAuthority(organizationId, REPOSITORY_C);
  await seedCorpus(organizationId, branches);
  await seedCorpus(otherOrganizationId, [
    {
      branchName: `other/${SEARCH_TERM}`,
      sessions: 1,
      lastActiveMinutesAgo: 5,
    },
  ]);
  const ownerKeys: string[] = [];
  for (const owner of OWNER_SIZES.keys()) {
    const user = await createTestUser(organizationId);
    await withDb((db) =>
      db.artifact.updateMany({
        where: {
          organizationId,
          name: {
            in: branches
              .filter((branch) => branch.owner === owner)
              .map((branch) => branch.branchName),
          },
        },
        data: { assigneeId: user.id },
      })
    );
    ownerKeys.push(`${BranchPersonProvider.ClosedLoop}:${user.id}`);
  }
  const labelByOwnerKey = new Map([
    [BRANCH_OWNER_UNATTRIBUTED_LABEL, BRANCH_OWNER_UNATTRIBUTED_LABEL],
  ]);
  for (const [rank, key] of [...ownerKeys].sort().entries()) {
    const lastName = OWNER_LAST_NAMES_BY_KEY_RANK[rank] ?? "";
    await withDb((db) =>
      db.user.update({
        where: { id: key.slice(key.indexOf(":") + 1) },
        data: { firstName: OWNER_FIRST_NAME, lastName },
        select: { id: true },
      })
    );
    labelByOwnerKey.set(key, `${OWNER_FIRST_NAME} ${lastName}`);
  }
  return {
    organizationId,
    branches,
    ownerKeys,
    labelByOwnerKey,
    idByName: await branchIdsByName(organizationId),
  };
}

function fixtureBranches(): FixtureBranch[] {
  const owners: (number | null)[] = [
    ...OWNER_SIZES.flatMap((size, owner) =>
      new Array<number>(size).fill(owner)
    ),
    ...new Array<null>(UNOWNED_SIZE).fill(null),
  ];
  return owners.map((owner, index) => ({
    owner,
    index,
    branchName: `group/${String(index).padStart(2, "0")}${
      index % 2 === 0 ? `-${SEARCH_TERM}` : ""
    }`,
    sessions: 1,
    lastActiveMinutesAgo: index % 10 === 6 ? STALE_MINUTES : (index + 1) * 7,
    ...repositoryAt(index),
    ...statusOf(index),
    ...priorityOf(index),
  }));
}

function statusOf(
  index: number
): Pick<SeedBranch, "artifactStatus" | "pullRequest"> {
  switch (index % 7) {
    case 1:
      return {
        artifactStatus: GitHubPRState.Closed,
        pullRequest: { state: GitHubPRState.Closed },
      };
    case 3:
      return {
        artifactStatus: GitHubPRState.Merged,
        pullRequest: { state: GitHubPRState.Merged, merged: true },
      };
    case 6:
      return { pullRequest: { state: GitHubPRState.Open } };
    default:
      return {};
  }
}

function repositoryAt(index: number): Pick<SeedBranch, "repositoryFullName"> {
  if (index % 9 === 7) {
    return { repositoryFullName: REPOSITORY_C };
  }
  return index % 4 === 0 ? { repositoryFullName: REPOSITORY_B } : {};
}

function priorityOf(index: number): Pick<SeedBranch, "priority"> {
  const priority = PRIORITY_CYCLE[index % PRIORITY_CYCLE.length];
  return priority === undefined ? {} : { priority };
}

export function isFiltered(branch: FixtureBranch): boolean {
  return (
    repositoryOf(branch) === REPOSITORY_A &&
    branch.lastActiveMinutesAgo !== STALE_MINUTES &&
    branch.branchName.includes(SEARCH_TERM)
  );
}

export function repositoryOf(branch: FixtureBranch): string {
  return branch.repositoryFullName ?? REPOSITORY_A;
}

export function ownerKeyOf(world: GroupWorld, branch: FixtureBranch): string {
  return branch.owner === null
    ? BRANCH_OWNER_UNATTRIBUTED_LABEL
    : ownerKey(world, branch.owner);
}

export function ownerKey(world: GroupWorld, owner: number): string {
  const key = world.ownerKeys[owner];
  if (key === undefined) {
    throw new Error(`The fixture seeds no owner ${owner}`);
  }
  return key;
}

export function ownerHeaders(
  world: GroupWorld,
  keep: (branch: FixtureBranch) => boolean
): ListGroupHeader[] {
  const counts = new Map<string, number>();
  for (const branch of world.branches.filter(keep)) {
    const key = ownerKeyOf(world, branch);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return byKey(
    [...counts].map(([key, count]) => ({
      key,
      count,
      label: world.labelByOwnerKey.get(key),
    }))
  );
}

export function idsWhere(
  world: GroupWorld,
  keep: (branch: FixtureBranch) => boolean
): string[] {
  return world.branches
    .filter(keep)
    .map((branch) => {
      const id = world.idByName.get(branch.branchName);
      if (id === undefined) {
        throw new Error(`No seeded branch named ${branch.branchName}`);
      }
      return id;
    })
    .sort();
}

export function byKey<Header extends { key: string | null }>(
  headers: readonly Header[]
): Header[] {
  return [...headers].sort((left, right) => {
    if (left.key === right.key) {
      return 0;
    }
    if (left.key === null) {
      return 1;
    }
    if (right.key === null) {
      return -1;
    }
    return left.key < right.key ? -1 : 1;
  });
}

export function sumOf(headers: readonly ListGroupHeader[]): number {
  return headers.reduce((sum, header) => sum + header.count, 0);
}

export function keysetRequest(filters: Partial<ServerArmFilters>) {
  const { search, ...rest } = filters;
  return {
    listQuery: expressionForServerQuery(rest),
    ...(search === undefined ? {} : { search }),
  };
}

export async function shippedGroups(
  world: GroupWorld,
  filters: Partial<ServerArmFilters>,
  grouping: BranchListGrouping
) {
  const { groups, total } = await branchListGroupsService.listGroups(
    world.organizationId,
    operationQueryFor(filters),
    grouping
  );
  return { groups, total };
}

export function serverGroupFilter(
  groupBy: BranchListGroupField,
  key: string | null
): Partial<ServerArmFilters> {
  if (groupBy === BranchListGroupField.Priority) {
    return {
      priorities: [
        key === null
          ? PRIORITY_UNSET_VALUE
          : memberOf(Object.values(Priority), key),
      ],
    };
  }
  if (key === null) {
    throw new Error(`The fixture seeds no empty ${groupBy} group`);
  }
  switch (groupBy) {
    case BranchListGroupField.Owner:
      return { owners: [key] };
    case BranchListGroupField.Repository:
      return { repositories: [key] };
    case BranchListGroupField.Status:
      return { statuses: [memberOf(Object.values(BranchStatus), key)] };
    default: {
      const unreachable: never = groupBy;
      return unreachable;
    }
  }
}

function memberOf<Value extends string>(
  values: readonly Value[],
  key: string
): Value {
  const member = values.find((value) => value === key);
  if (member === undefined) {
    throw new Error(`A header key outside its vocabulary: ${key}`);
  }
  return member;
}
