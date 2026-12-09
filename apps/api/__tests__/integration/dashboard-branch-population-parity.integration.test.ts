import { insightsPeriodDays } from "@closedloop-ai/loops-api/insights";
import { stableUtcListWindow } from "@closedloop-ai/loops-api/stable-utc-window";
import { BranchPushSource } from "@repo/api/src/types/artifact";
import { BranchStatus } from "@repo/api/src/types/branch";
import {
  BranchActivityAtomVersion,
  BranchActivityAttributionKind,
  BranchActivityEvidenceCompleteness,
  BranchActivitySource,
} from "@repo/api/src/types/branch-activity";
import {
  BRANCH_LIST_SERVER_PAGE_SIZE,
  BranchListPageMode,
} from "@repo/api/src/types/branch-list-contract";
import { InsightsPeriod, InsightsScope } from "@repo/api/src/types/insights";
import { ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { UNCOMPUTED_SESSION_LAST_ACTIVITY_MS } from "@repo/lib/branches/branch-last-active";
import { afterEach, describe, expect, it } from "vitest";
import { persistedGitHubRepositoryAuthority } from "@/__tests__/fixtures/repository-default-authority";
import { drainUntilQuiescent } from "@/__tests__/support/stored-values/drain-until-quiescent";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
  linkValidSessionToBranch,
} from "@/__tests__/utils/db-helpers";
import { branchReadService } from "@/app/branches/branch-read-service";
import { insightsService } from "@/app/insights/service";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;
const committedOrganizations = createCommittedTestOrganizationTracker();

afterEach(() => committedOrganizations.cleanup());

const REPOSITORY = "acme/parity";
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

type SeedBranch = {
  branchName: string;
  atomOffsetMs?: number;
  sessionLastActivityOffsetMs?: number | null;
  unlinked?: boolean;
};

const SEED: SeedBranch[] = [
  { branchName: "tie-a", atomOffsetMs: -DAY, sessionLastActivityOffsetMs: 0 },
  { branchName: "tie-b", atomOffsetMs: -DAY, sessionLastActivityOffsetMs: 0 },
  { branchName: "stale", atomOffsetMs: -20 * DAY },
  { branchName: "future", atomOffsetMs: 2 * HOUR },
  { branchName: "no-activity", sessionLastActivityOffsetMs: null },
  { branchName: "session-only", sessionLastActivityOffsetMs: -2 * DAY },
  { branchName: "session-only-stale", sessionLastActivityOffsetMs: -30 * DAY },
  { branchName: "unlinked", atomOffsetMs: -DAY, unlinked: true },
];

const WEEK_POPULATION = [
  "future",
  "no-activity",
  "session-only",
  "tie-a",
  "tie-b",
];
const ALL_TIME_POPULATION = [
  ...WEEK_POPULATION,
  "session-only-stale",
  "stale",
].sort();

describeIfDb(
  "Dashboard and Branches list branch population (ISS-11915)",
  () => {
    it("selects the same branches for the same period on both surfaces", async () => {
      await committedOrganizations.run(async () => {
        const organizationId = await committedOrganizations.create();
        const now = new Date();
        await seedCorpus(organizationId, now);
        const ctx = {
          organizationId,
          userId: (await createTestUser(organizationId)).id,
          scope: InsightsScope.Org,
        };

        for (const [period, expected] of [
          [InsightsPeriod.Week, WEEK_POPULATION],
          [InsightsPeriod.All, ALL_TIME_POPULATION],
        ] as const) {
          const window = stableUtcListWindow(insightsPeriodDays(period), now);
          const bounds = {
            ...(window.startDate
              ? { startDate: new Date(window.startDate) }
              : {}),
            ...(window.endDate ? { endDate: new Date(window.endDate) } : {}),
          };
          await drainUntilQuiescent();
          const legacy = await branchReadService.listBranches(organizationId, {
            limit: 50,
            offset: 0,
            ...bounds,
          });
          const server = await branchReadService.listBranches(organizationId, {
            pageMode: BranchListPageMode.Server,
            limit: BRANCH_LIST_SERVER_PAGE_SIZE,
            offset: 0,
            ...bounds,
          });
          const delivery = await insightsService.getDelivery(ctx, period, now);

          expect(legacy.items.map((item) => item.branchName).sort()).toEqual(
            expected
          );
          expect(legacy.total).toBe(expected.length);
          expect(server.total).toBe(expected.length);
          expect(sumValues(delivery.charts.branchesWithoutPr)).toBe(
            expected.length
          );
          expect(sumValues(delivery.charts.checkStatus)).toBe(expected.length);
        }
      });
    });

    it("projects a session-only branch's Last active from its linked session", async () => {
      await committedOrganizations.run(async () => {
        const organizationId = await committedOrganizations.create();
        const now = new Date();
        await seedCorpus(organizationId, now);

        await drainUntilQuiescent();
        const list = await branchReadService.listBranches(organizationId, {
          limit: 50,
          offset: 0,
        });
        const lastActive = new Map(
          list.items.map((item) => [item.branchName, item.lastActivityAt])
        );

        expect(lastActive.get("session-only")).toBe(
          new Date(now.getTime() - 2 * DAY).toISOString()
        );
        expect(lastActive.get("tie-a")).toBe(
          new Date(now.getTime() - DAY).toISOString()
        );
        expect(lastActive.get("tie-b")).toBe(lastActive.get("tie-a"));
        expect(lastActive.get("no-activity")).toBe("");
      });
    });
  }
);

function sumValues(
  buckets: readonly { value: number }[] | undefined
): number | undefined {
  return buckets?.reduce((total, bucket) => total + bucket.value, 0);
}

async function seedCorpus(organizationId: string, now: Date): Promise<void> {
  const user = await createTestUser(organizationId);
  await withDb((db) =>
    db.publicRepository.create({
      data: {
        organizationId,
        ...persistedGitHubRepositoryAuthority({
          githubRepoId: `repo-${organizationId}`,
          fullName: REPOSITORY,
        }),
        owner: "acme",
        name: "parity",
        htmlUrl: `https://github.com/${REPOSITORY}`,
      },
      select: { id: true },
    })
  );
  for (const branch of SEED) {
    await seedBranch(organizationId, user.id, branch, now);
  }
}

async function seedBranch(
  organizationId: string,
  userId: string,
  input: SeedBranch,
  now: Date
): Promise<void> {
  const artifactId = await withDb(async (db) => {
    const artifact = await db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.BRANCH,
        name: input.branchName,
        status: BranchStatus.Open,
      },
      select: { id: true },
    });
    await db.branchDetail.create({
      data: {
        artifactId: artifact.id,
        organizationId,
        repositoryFullName: REPOSITORY,
        branchName: input.branchName,
        firstPushedAt: new Date(now.getTime() - 40 * DAY),
        pushSource: BranchPushSource.Session,
        headSha: "sha-head",
      },
      select: { artifactId: true },
    });
    if (input.atomOffsetMs !== undefined) {
      await db.branchActivityAtom.create({
        data: {
          organizationId,
          branchArtifactId: artifact.id,
          version: BranchActivityAtomVersion.V1,
          source: BranchActivitySource.GitHead,
          sourceEventId: `event-${artifact.id}`,
          occurredAt: new Date(now.getTime() + input.atomOffsetMs),
          attributionKind: BranchActivityAttributionKind.Branch,
          completeness: BranchActivityEvidenceCompleteness.Complete,
        },
        select: { branchArtifactId: true },
      });
    }
    return artifact.id;
  });
  if (input.unlinked) {
    return;
  }
  const sessionArtifactId = await linkValidSessionToBranch({
    organizationId,
    branchArtifactId: artifactId,
    userId,
    label: input.branchName,
  });
  const offset = input.sessionLastActivityOffsetMs;
  const sessionLastActivityAt =
    offset === null
      ? new Date(UNCOMPUTED_SESSION_LAST_ACTIVITY_MS)
      : new Date(now.getTime() + (offset ?? -60 * DAY));
  await withDb((db) =>
    db.sessionDetail.update({
      where: { artifactId: sessionArtifactId },
      data: { lastActivityAt: sessionLastActivityAt },
      select: { artifactId: true },
    })
  );
}
