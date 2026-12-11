import { type BranchRow, BranchStatus } from "@repo/api/src/types/branch";
import {
  BranchListPageMode,
  BranchListPullRequestPresence,
  BranchListSortDirection,
  BranchListSortKey,
} from "@repo/api/src/types/branch-list-contract";
import { DEFAULT_BRANCH_STATUS_ORDERING } from "@repo/api/src/types/branch-status-order";
import { GitHubPRState } from "@repo/api/src/types/github";
import { Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { branchSessionCount } from "@repo/lib/branches/branch-session-count";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  NOW,
  operationQueryFor,
  type SeedBranch,
  seedCorpus,
} from "@/__tests__/support/branches/branch-list-sql-parity.test-fixtures";
import { drainUntilQuiescent } from "@/__tests__/support/stored-values/drain-until-quiescent";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { createBranchListEnrichmentDomain } from "@/app/branches/branch-list-enrichment";
import type { BranchListOperationQuery } from "@/app/branches/branch-list-query";
import { branchReadService } from "@/app/branches/branch-read-service";
import { listServerPageBranches } from "@/app/branches/branch-read-service/server-page-list";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;
const committedOrganizations = createCommittedTestOrganizationTracker();

afterEach(async () => {
  vi.useRealTimers();
  await committedOrganizations.cleanup();
});

const CORPUS: SeedBranch[] = [
  {
    branchName: "tamper/target",
    sessions: 1,
    pullRequest: { state: GitHubPRState.Open },
    fileChanges: [[3, 1]],
    lastActiveMinutesAgo: 10,
  },
  {
    branchName: "tamper/peer",
    sessions: 2,
    pullRequest: { state: GitHubPRState.Open },
    fileChanges: [[50, 50]],
    lastActiveMinutesAgo: 20,
  },
  { branchName: "tamper/plain", sessions: 1, lastActiveMinutesAgo: 30 },
];

describeIfDb("Branch list cells and operands read stored values", () => {
  it("status: the cell and the Status filter follow list_status", async () => {
    const { organizationId, target } = await seededTarget();
    expect((await rowOf(organizationId, target)).status).toBe(
      BranchStatus.Open
    );

    await tamper(target, Prisma.sql`list_status = ${BranchStatus.Closed}`);

    expect((await rowOf(organizationId, target)).status).toBe(
      BranchStatus.Closed
    );
    expect(
      await pageNames(organizationId, { statuses: [BranchStatus.Closed] })
    ).toEqual(["tamper/target"]);
  });

  it("pull request number: the cell and the Pull request sort follow the stored pointer", async () => {
    const { organizationId, target } = await seededTarget();
    const other = await withDb((db) =>
      db.pullRequestDetail.create({
        data: {
          organizationId,
          branchArtifactId: target,
          number: 999,
          title: "stored pointer title",
          prState: GitHubPRState.Open,
          githubCreatedAt: new Date(NOW.getTime() - 86_400_000),
          lastVerifiedAt: new Date(NOW.getTime() - 1_800_000),
          repositoryFullName: "acme/widgets",
        },
        select: { id: true },
      })
    );
    await drainUntilQuiescent();
    expect((await rowOf(organizationId, target)).prNumber).not.toBe(999);

    await tamper(
      target,
      Prisma.sql`list_pull_request_detail_id = ${other.id}::uuid`
    );

    expect((await rowOf(organizationId, target)).prNumber).toBe(999);
    const byPullRequest = await pageNames(organizationId, {
      sortKey: BranchListSortKey.PullRequest,
      sortDir: BranchListSortDirection.Desc,
    });
    expect(byPullRequest[0]).toBe("tamper/target");
    const legacy = await branchReadService.listBranches(organizationId, {
      limit: 25,
      offset: 0,
      search: "stored pointer title",
    });
    expect(legacy.items.map((item) => item.branchName)).toEqual([
      "tamper/target",
    ]);
  });

  it("pull request presence and the multi-PR warning follow the stored count and pointer", async () => {
    const { organizationId, target } = await seededTarget();
    expect((await rowOf(organizationId, target)).multiPrWarning).toBe(false);

    await tamper(target, Prisma.sql`associated_pull_request_count = 2`);
    expect((await rowOf(organizationId, target)).multiPrWarning).toBe(true);

    await tamper(
      target,
      Prisma.sql`associated_pull_request_count = 0, list_pull_request_detail_id = NULL`
    );
    const row = await rowOf(organizationId, target);
    expect(row.prNumber).toBeNull();
    expect(row.multiPrWarning).toBe(false);
    expect(
      await pageNames(organizationId, {
        pullRequests: [BranchListPullRequestPresence.None],
      })
    ).toEqual(["tamper/plain", "tamper/target"].sort());
  });

  it("lines changed: the cell and the LOC range follow the stored LOC", async () => {
    const { organizationId, target } = await seededTarget();
    expect((await rowOf(organizationId, target)).additions).toBe(3);

    await tamper(
      target,
      Prisma.sql`loc_additions = 40, loc_deletions = 2, file_change_raw_total = 42`
    );

    const row = await rowOf(organizationId, target);
    expect([row.additions, row.deletions]).toEqual([40, 2]);
    expect(await pageNames(organizationId, { locMin: 41, locMax: 43 })).toEqual(
      ["tamper/target"]
    );
  });

  it("the LOC operation filter reads file_change_raw_total", async () => {
    const { organizationId, target } = await seededTarget();
    expect(await pageNames(organizationId, { locMin: 4, locMax: 4 })).toEqual([
      "tamper/target",
    ]);

    await tamper(target, Prisma.sql`file_change_raw_total = 500`);

    expect(await pageNames(organizationId, { locMin: 4, locMax: 4 })).toEqual(
      []
    );
  });

  it("sessions: the count and the Sessions sort follow session_count", async () => {
    const { organizationId, target } = await seededTarget();
    expect(await qualifyingSessionCount(organizationId, target)).toBe(1);

    await tamper(target, Prisma.sql`session_count = 7`);

    expect(await qualifyingSessionCount(organizationId, target)).toBe(7);
    const bySessions = await pageNames(organizationId, {
      sortKey: BranchListSortKey.Sessions,
      sortDir: BranchListSortDirection.Desc,
    });
    expect(bySessions[0]).toBe("tamper/target");
  });

  it("sessions: the rendered cell follows a stored count below the described sessions", async () => {
    const { organizationId } = await seededTarget();
    const peer = await branchIdOf(organizationId, "tamper/peer");
    expect(await qualifyingSessionCount(organizationId, peer)).toBe(2);

    await tamper(peer, Prisma.sql`session_count = 0`);

    const bySessions = await readPage(organizationId, {
      sortKey: BranchListSortKey.Sessions,
      sortDir: BranchListSortDirection.Desc,
    });
    const peerRow = bySessions.find((row) => row.id === peer);
    expect(
      peerRow?.canonicalProjection?.common.membership.sessions
    ).toHaveLength(2);
    expect(
      bySessions.map((row) => branchSessionCount(row, row.canonicalProjection))
    ).toEqual([1, 1, 0]);
    expect(bySessions.at(-1)?.branchName).toBe("tamper/peer");
  });

  it("last active: the cell and the date window follow last_activity_at", async () => {
    const { organizationId, target } = await seededTarget();
    const threeDaysAgo = new Date(NOW.getTime() - 3 * 86_400_000);
    const oneDayAgo = new Date(NOW.getTime() - 86_400_000);
    expect(await pageNames(organizationId, { startDate: oneDayAgo })).toContain(
      "tamper/target"
    );

    await tamper(target, Prisma.sql`last_activity_at = ${threeDaysAgo}`);

    const row = await rowOf(organizationId, target);
    expect(row.lastActivityAt).toBe(threeDaysAgo.toISOString());
    expect(row.canonicalLastActiveAt?.value).toBe(threeDaysAgo.toISOString());
    expect(
      await pageNames(organizationId, { startDate: oneDayAgo })
    ).not.toContain("tamper/target");
  });

  it("clamps a future stored instant at read time, on the request clock", async () => {
    const { organizationId, target } = await seededTarget();
    const ahead = new Date(NOW.getTime() + 30 * 60_000);
    await tamper(target, Prisma.sql`last_activity_at = ${ahead}`);
    vi.useFakeTimers({ toFake: ["Date"] });
    const query = {
      pageMode: BranchListPageMode.Server,
      limit: 25,
      offset: 0,
      sortKey: BranchListSortKey.LastActivity,
      sortDir: BranchListSortDirection.Desc,
    };

    vi.setSystemTime(NOW);
    const before = await branchReadService.listBranches(organizationId, query);
    expect(before.items.at(-1)?.branchName).toBe("tamper/target");
    expect(before.lastActiveCohort?.retainedUnavailable?.value).toBe(1);

    vi.setSystemTime(new Date(ahead.getTime() + 60_000));
    const after = await branchReadService.listBranches(organizationId, query);
    expect(after.items[0]?.branchName).toBe("tamper/target");
    expect(after.lastActiveCohort?.retainedUnavailable?.value).toBe(0);
  });
});

async function seededTarget(): Promise<{
  organizationId: string;
  target: string;
}> {
  const organizationId = await committedOrganizations.create();
  await seedCorpus(organizationId, CORPUS);
  return {
    organizationId,
    target: await branchIdOf(organizationId, "tamper/target"),
  };
}

async function branchIdOf(
  organizationId: string,
  name: string
): Promise<string> {
  const branch = await withDb((db) =>
    db.artifact.findFirstOrThrow({
      where: { organizationId, name },
      select: { id: true },
    })
  );
  return branch.id;
}

async function tamper(branchId: string, assignments: Prisma.Sql) {
  await withDb((db) =>
    db.$executeRaw(Prisma.sql`
      UPDATE branch_detail SET ${assignments}
      WHERE artifact_id = ${branchId}::uuid
    `)
  );
}

async function readPage(
  organizationId: string,
  query: Partial<BranchListOperationQuery>
): Promise<BranchRow[]> {
  const response = await withDb((db) =>
    listServerPageBranches(
      db,
      organizationId,
      undefined,
      operationQueryFor(query),
      NOW,
      createBranchListEnrichmentDomain(),
      DEFAULT_BRANCH_STATUS_ORDERING
    )
  );
  return [...response.items];
}

async function pageNames(
  organizationId: string,
  query: Partial<BranchListOperationQuery>
): Promise<string[]> {
  const names = (await readPage(organizationId, query)).map(
    (row) => row.branchName
  );
  return query.sortKey ? names : names.sort();
}

async function rowOf(
  organizationId: string,
  branchId: string
): Promise<BranchRow> {
  const row = (await readPage(organizationId, {})).find(
    (item) => item.id === branchId
  );
  if (!row) {
    throw new Error(`Branch ${branchId} is not on the page`);
  }
  return row;
}

async function qualifyingSessionCount(
  organizationId: string,
  branchId: string
): Promise<number | undefined> {
  return (await rowOf(organizationId, branchId)).canonicalProjection?.common
    .membership.qualifyingSessionCount;
}
