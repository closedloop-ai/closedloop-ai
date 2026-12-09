import {
  BRANCH_LIST_SERVER_PAGE_SIZE_MAX,
  BranchListPageMode,
  BranchListSortDirection,
  BranchListSortKey,
} from "@repo/api/src/types/branch-list-contract";
import { DEFAULT_BRANCH_STATUS_ORDERING } from "@repo/api/src/types/branch-status-order";
import { Priority } from "@repo/api/src/types/common";
import {
  LIST_QUERY_EXPRESSION_PARAM,
  ListFilterOperator,
  serializeListQueryExpression,
} from "@repo/api/src/types/list-query-expression";
import { BranchListField } from "@repo/api/src/types/list-query-fields";
import { GitHubInstallationStatus, Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import {
  BRANCH_OWNER_UNATTRIBUTED_LABEL,
  buildBranchServerPageSnapshot,
} from "@repo/lib/branches/branch-list-page";
import { afterEach, describe, expect, it, vi } from "vitest";
import { persistedGitHubRepositoryAuthority } from "@/__tests__/fixtures/repository-default-authority";
import {
  branchExpression,
  branchIdsByName,
  expressionForServerQuery,
  kernelFacetCounts,
  keysetFacetCounts,
  readKernelRows,
  readKeysetIds,
  readKeysetPage,
  readServerArm,
  walkKeysetIds,
} from "@/__tests__/support/branches/branch-list-keyset.test-helpers";
import {
  NOW,
  operationQueryFor,
  PARITY_QUERIES,
  type ParityQuery,
  SEED_BRANCHES,
  seedCorpus,
} from "@/__tests__/support/branches/branch-list-sql-parity.test-fixtures";
import { drainUntilQuiescent } from "@/__tests__/support/stored-values/drain-until-quiescent";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { withBranchListCustomFieldValues } from "@/app/branches/branch-list-custom-field-values";
import { branchListQuerySchema } from "@/app/branches/branch-list-query";
import { toBranchServerPageQuery } from "@/app/branches/branch-server-page-query";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;
const committedOrganizations = createCommittedTestOrganizationTracker();

const DAY_MINUTES = 24 * 60;
const WALK_LIMIT = 5;
const RENAMED_BRANCH = "other/repo-branch";
const RENAMED_REPOSITORY = "renamed-owner/gadgets";
const LAST_CENTURY_BRANCH = "feat_alpha";
const LAST_CENTURY = new Date("1985-06-01T00:00:00.000Z");
const FACET_FIELDS = [
  BranchListField.Name,
  BranchListField.Owner,
  BranchListField.Status,
  BranchListField.PullRequest,
  BranchListField.LastActivity,
  BranchListField.Repo,
  BranchListField.Tags,
];

describeIfDb("Branch list keyset arm: compiled definition parity", () => {
  afterEach(async () => {
    vi.useRealTimers();
    await committedOrganizations.cleanup();
  });

  it("agrees with the JavaScript kernel on order, total and facet counts at 7, 30 and 90 days for every sort", async () => {
    const organizationId = await committedOrganizations.create();
    await seedCorpus(organizationId, [
      ...SEED_BRANCHES,
      ...[3, 20, 60, 120].map((days, index) => ({
        branchName: `days/${days}`,
        sessions: index === 1 ? 2 : 1,
        lastActiveMinutesAgo: days * DAY_MINUTES,
      })),
    ]);
    await withDb((db) =>
      db.$executeRaw(Prisma.sql`
        UPDATE session_detail
        SET last_activity_at = TIMESTAMP '1970-01-01 00:00:00'
        WHERE artifact_id IN (
          SELECT link.source_id
          FROM artifact_links link
          INNER JOIN artifacts branch ON branch.id = link.target_id
          WHERE branch.organization_id = ${organizationId}::uuid
            AND branch.name = 'feat-alpha'
        )
      `)
    );
    await drainUntilQuiescent();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const totals: number[] = [];
    for (const days of [7, 30, 90]) {
      const startDate = new Date(NOW.getTime() - days * DAY_MINUTES * 60_000);
      const kernelRows = await readKernelRows(
        organizationId,
        operationQueryFor({ startDate })
      );
      for (const sortKey of Object.values(BranchListSortKey)) {
        for (const sortDir of Object.values(BranchListSortDirection)) {
          const filters = { startDate, sortKey, sortDir };
          const kernel = buildBranchServerPageSnapshot(
            kernelRows,
            toBranchServerPageQuery(
              operationQueryFor({
                ...filters,
                limit: BRANCH_LIST_SERVER_PAGE_SIZE_MAX,
              })
            ),
            NOW.toISOString(),
            DEFAULT_BRANCH_STATUS_ORDERING
          ).page;
          const pages = await walkKeysetIds(organizationId, {
            listQuery: expressionForServerQuery(filters),
            limit: WALK_LIMIT,
          });
          const label = `${days}d ${sortKey} ${sortDir}`;
          expect(
            pages.flatMap((page) => page.ids),
            label
          ).toEqual(kernel.items.map((item) => item.id));
          expect(pages[0]?.total, label).toBe(kernel.total);
          expect(
            keysetFacetCounts(pages[0]?.facets, FACET_FIELDS),
            label
          ).toEqual(kernelFacetCounts(kernel.facets));
        }
      }
      totals.push(kernelRows.length);
    }
    expect(totals).toEqual([
      SEED_BRANCHES.length + 1,
      SEED_BRANCHES.length + 2,
      SEED_BRANCHES.length + 3,
    ]);
  });

  it("agrees with pageMode=server on the rows, total and facet counts of every filter in the parity matrix", async () => {
    const organizationId = await committedOrganizations.create();
    const otherOrganizationId = await committedOrganizations.create();
    await seedCorpus(organizationId, SEED_BRANCHES);
    await seedCorpus(otherOrganizationId, [
      { branchName: "feat/alpha", sessions: 5, lastActiveMinutesAgo: 1 },
    ]);
    await withDb((db) =>
      db.$executeRaw(Prisma.sql`
        UPDATE branch_detail
        SET file_change_raw_total = CASE branch_name
              WHEN 'fix/closed' THEN 999
              ELSE file_change_raw_total
            END,
            loc_additions = CASE branch_name
              WHEN 'fix/merged' THEN 900
              ELSE loc_additions
            END
        WHERE organization_id = ${organizationId}::uuid
          AND branch_name IN ('fix/closed', 'fix/merged')
      `)
    );
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const unfiltered = await readServerArm(organizationId, {});
    const unfilteredKeyset = await readKeysetIds(organizationId, { limit: 1 });
    expect(
      keysetFacetCounts(unfilteredKeyset.facets, [BranchListField.Priority])
    ).toEqual({
      [BranchListField.Priority]: {
        [Priority.Low]: 1,
        [Priority.Medium]: 1,
        [Priority.High]: 1,
        [Priority.Urgent]: 1,
      },
    });
    const ownerId = unfiltered.facets.owners.options.find(
      (option) => option.id !== BRANCH_OWNER_UNATTRIBUTED_LABEL
    )?.id;
    const tagId = unfiltered.facets.tags.options[0]?.id;
    if (!(ownerId && tagId)) {
      throw new Error("The parity corpus seeds a resolved owner and a tag");
    }
    const matrix: ParityQuery[] = [
      ...PARITY_QUERIES,
      { name: "owners filter", query: { owners: [ownerId] } },
      {
        name: "owners filter on the unattributed fallback",
        query: { owners: [BRANCH_OWNER_UNATTRIBUTED_LABEL] },
      },
      { name: "tags filter", query: { tags: [tagId] } },
      { name: "search", query: { search: "alpha" } },
      { name: "search by repository", query: { search: "other-owner" } },
      { name: "search with no match", query: { search: "no-such-term" } },
      { name: "loc range from zero", query: { locMin: 0, locMax: 50 } },
      { name: "loc floor alone", query: { locMin: 0 } },
      { name: "loc ceiling alone", query: { locMax: 14 } },
    ];
    for (const { name, query } of matrix) {
      const server = await readServerArm(organizationId, query);
      const { search, ...filters } = query;
      const pages = await walkKeysetIds(organizationId, {
        listQuery: expressionForServerQuery(filters),
        ...(search === undefined ? {} : { search }),
        limit: WALK_LIMIT,
      });
      expect(
        pages.flatMap((page) => page.ids),
        name
      ).toEqual(server.items.map((item) => item.id));
      expect(pages[0]?.total, name).toBe(server.total);
      expect(keysetFacetCounts(pages[0]?.facets, FACET_FIELDS), name).toEqual(
        kernelFacetCounts(server.facets)
      );
    }
  });

  it("agrees with pageMode=server on every search of a branch whose linked repository was renamed and whose stored name was not", async () => {
    const organizationId = await committedOrganizations.create();
    await seedCorpus(organizationId, SEED_BRANCHES);
    await renameBranchRepository(
      organizationId,
      RENAMED_BRANCH,
      RENAMED_REPOSITORY
    );
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const renamedId = (await branchIdsByName(organizationId)).get(
      RENAMED_BRANCH
    );
    const matched: Record<string, boolean> = {};
    for (const search of ["gadgets", "other-owner", "repo-branch"]) {
      const server = await readServerArm(organizationId, { search });
      const pages = await walkKeysetIds(organizationId, {
        search,
        limit: WALK_LIMIT,
      });
      const ids = pages.flatMap((page) => page.ids);
      expect(ids, search).toEqual(server.items.map((item) => item.id));
      expect(pages[0]?.total, search).toBe(server.total);
      expect(keysetFacetCounts(pages[0]?.facets, FACET_FIELDS), search).toEqual(
        kernelFacetCounts(server.facets)
      );
      matched[search] = ids.some((id) => id === renamedId);
    }
    expect(renamedId).toBeDefined();
    expect(matched).toEqual({
      gadgets: false,
      "other-owner": false,
      "repo-branch": true,
    });
  });

  it("agrees with pageMode=server on a window whose bounds are numeric milliseconds", async () => {
    const organizationId = await committedOrganizations.create();
    await seedCorpus(organizationId, SEED_BRANCHES);
    await withDb((db) =>
      db.branchDetail.updateMany({
        where: { organizationId, branchName: LAST_CENTURY_BRANCH },
        data: { lastActivityAt: LAST_CENTURY },
      })
    );
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const lastCenturyId = (await branchIdsByName(organizationId)).get(
      LAST_CENTURY_BRANCH
    );
    const hourAgo = NOW.getTime() - 60 * 60_000;
    const twoHoursAgo = NOW.getTime() - 120 * 60_000;
    const servedLastCentury: Record<string, boolean> = {};
    for (const [name, bounds] of Object.entries({
      "epoch floor": { min: 0 },
      "millisecond floor": { min: hourAgo },
      "millisecond ceiling": { max: twoHoursAgo },
      "millisecond floor and ceiling": { min: twoHoursAgo, max: hourAgo },
    })) {
      const listQuery = branchExpression([
        {
          field: BranchListField.LastActivity,
          operator: ListFilterOperator.IsBetween,
          ...bounds,
          includeEmpty: true,
        },
      ]);
      const { startDate, endDate } = branchListQuerySchema.parse({
        pageMode: BranchListPageMode.Server,
        limit: String(BRANCH_LIST_SERVER_PAGE_SIZE_MAX),
        [LIST_QUERY_EXPRESSION_PARAM]: serializeListQueryExpression(listQuery),
      });
      const server = await readServerArm(organizationId, {
        startDate,
        endDate,
      });
      const pages = await walkKeysetIds(organizationId, {
        listQuery,
        limit: WALK_LIMIT,
      });
      const ids = pages.flatMap((page) => page.ids);
      expect(ids, name).toEqual(server.items.map((item) => item.id));
      expect(pages[0]?.total, name).toBe(server.total);
      expect(keysetFacetCounts(pages[0]?.facets, FACET_FIELDS), name).toEqual(
        kernelFacetCounts(server.facets)
      );
      servedLastCentury[name] = server.items.some(
        (item) => item.id === lastCenturyId
      );
    }
    expect(lastCenturyId).toBeDefined();
    expect(servedLastCentury).toEqual({
      "epoch floor": true,
      "millisecond floor": false,
      "millisecond ceiling": true,
      "millisecond floor and ceiling": false,
    });
  });

  it("serves the rows and envelope extras pageMode=server serves for the same window", async () => {
    const organizationId = await committedOrganizations.create();
    await seedCorpus(organizationId, SEED_BRANCHES);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const filters = {
      startDate: new Date(NOW.getTime() - 7 * DAY_MINUTES * 60_000),
    };

    const server = await withBranchListCustomFieldValues(
      organizationId,
      await readServerArm(organizationId, filters)
    );
    const page = await readKeysetPage(organizationId, {
      listQuery: expressionForServerQuery(filters),
      limit: BRANCH_LIST_SERVER_PAGE_SIZE_MAX,
    });

    expect(page.items).toEqual(server.items);
    expect(page.total).toBe(server.total);
    expect(page.hasMore).toBe(false);
    expect({
      viewerScope: page.viewerScope,
      lastActiveCohort: page.lastActiveCohort,
      sessionBranchCount: page.sessionBranchCount,
      sessionCostUsd: page.sessionCostUsd,
      lifetimeSessionCostUsd: page.lifetimeSessionCostUsd,
    }).toEqual({
      viewerScope: server.viewerScope,
      lastActiveCohort: server.lastActiveCohort,
      sessionBranchCount: server.sessionBranchCount,
      sessionCostUsd: server.sessionCostUsd,
      lifetimeSessionCostUsd: server.lifetimeSessionCostUsd,
    });
    expect(server.lastActiveCohort?.retainedUnavailable.value).toBe(1);
  });
});

async function renameBranchRepository(
  organizationId: string,
  branchName: string,
  fullName: string
) {
  const [owner, name] = fullName.split("/");
  await withDb(async (db) => {
    const installation = await db.gitHubInstallation.create({
      data: {
        organizationId,
        installationId: `installation-${organizationId}`,
        accountId: `account-${organizationId}`,
        accountLogin: owner ?? fullName,
        accountType: "Organization",
        senderLogin: "fixture-user",
        senderId: `sender-${organizationId}`,
        status: GitHubInstallationStatus.ACTIVE,
      },
      select: { id: true },
    });
    const repository = await db.gitHubInstallationRepository.create({
      data: {
        installationId: installation.id,
        ...persistedGitHubRepositoryAuthority({
          githubRepoId: `renamed-${organizationId}`,
          fullName,
        }),
        name: name ?? fullName,
        owner: owner ?? fullName,
        private: false,
      },
      select: { id: true },
    });
    await db.branchDetail.updateMany({
      where: { organizationId, branchName },
      data: { repositoryId: repository.id },
    });
  });
}
