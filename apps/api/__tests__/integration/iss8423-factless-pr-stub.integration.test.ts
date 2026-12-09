import { normalizeRepoFullName } from "@repo/api/src/types/branch";
import { GitHubFetchMechanism } from "@repo/api/src/types/github-read-model";
import { GitHubPRState } from "@repo/api/src/types/github-status";
import { withDb } from "@repo/database";
import { describe, expect, it } from "vitest";
import {
  RECONCILE_DESKTOP_STUB_ATTEMPT_DEBOUNCE_MS,
  RECONCILE_PULL_REQUEST_ATTEMPT_DEBOUNCE_MS,
} from "@/app/cron/reconcile-pull-requests/constants";
import { selectSessionLinkedPullRequestTargets } from "@/app/cron/reconcile-pull-requests/session-linked-targets";
import { joinAmbientTransactionForSessionSyncWrites } from "../utils/db-helpers";
import {
  baseFixture,
  branchRef,
  findBranch,
  findPrByBranchNumber,
  PR_OBSERVED_AT,
  pullRequestRef,
  syncSession,
} from "./agent-session-pr-sync-helpers";

const hasDatabase = Boolean(process.env.DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const REPO = "acme/widgets";
const NORMALIZED_REPO = normalizeRepoFullName(REPO);
const PR_NUMBER = 6160;

const NOW = new Date(
  PR_OBSERVED_AT.getTime() + RECONCILE_PULL_REQUEST_ATTEMPT_DEBOUNCE_MS / 2
);

const JUST_ATTEMPTED = new Date(
  NOW.getTime() - RECONCILE_DESKTOP_STUB_ATTEMPT_DEBOUNCE_MS / 2
);

const ORDINARY_WINDOW_ELAPSED = new Date(
  NOW.getTime() - RECONCILE_PULL_REQUEST_ATTEMPT_DEBOUNCE_MS * 1.25
);

const STUB_WINDOW_ELAPSED = new Date(
  NOW.getTime() - RECONCILE_DESKTOP_STUB_ATTEMPT_DEBOUNCE_MS * 2
);

const RESYNCED_AT = new Date(NOW.getTime() - 60 * 1000);

type PrRefOverrides = {
  prNumber: number;
  title?: string;
  state?: GitHubPRState;
  observedAt?: string;
};

function syncPr(
  fx: Awaited<ReturnType<typeof baseFixture>>,
  branchName: string,
  overrides: PrRefOverrides
) {
  return syncSession({
    ...fx,
    artifactRefs: [
      branchRef(REPO, branchName),
      pullRequestRef({
        repositoryFullName: REPO,
        branchName,
        ...overrides,
      }),
    ],
  });
}

async function syncAndFindPr(
  fx: Awaited<ReturnType<typeof baseFixture>>,
  branchName: string,
  overrides: PrRefOverrides
) {
  await syncPr(fx, branchName, overrides);
  const branch = await findBranch(
    fx.organizationId,
    NORMALIZED_REPO,
    branchName
  );
  if (!branch) {
    throw new Error(`branch ${branchName} did not materialize`);
  }
  const pr = await findPrByBranchNumber(branch.artifactId, overrides.prNumber);
  if (!pr) {
    throw new Error(`PR ${overrides.prNumber} did not materialize`);
  }
  return pr;
}

function selectTargets(organizationId: string) {
  return selectSessionLinkedPullRequestTargets({
    organizationId,
    repositoryId: null,
    repositoryFullName: NORMALIZED_REPO,
    now: NOW,
  });
}

function stampClocks(
  id: string,
  data: { lastVerifiedAt?: Date; lastRefreshAttemptAt?: Date }
) {
  return withDb((db) => db.pullRequestDetail.update({ where: { id }, data }));
}

const STUB_NUMBER_BASE = 9000;
const ORDINARY_NUMBER_BASE = 9100;
const BOTH_ARMS_NUMBER_BASE = 9200;

function numbersFrom(base: number, count: number): number[] {
  return Array.from({ length: count }, (_, index) => base + index);
}

function countInBand(targets: { number: number }[], base: number): number {
  return targets.filter(
    (target) => target.number >= base && target.number < base + 100
  ).length;
}

function seedDesktopPullRequests(
  organizationId: string,
  branchArtifactId: string,
  rows: {
    number: number;
    title: string | null;
    lastVerifiedAt: Date | null;
    lastRefreshAttemptAt: Date | null;
  }[]
) {
  return withDb((db) =>
    db.pullRequestDetail.createMany({
      data: rows.map((row) => ({
        branchArtifactId,
        organizationId,
        repositoryId: null,
        repositoryFullName: NORMALIZED_REPO,
        number: row.number,
        title: row.title,
        fetchMechanism: GitHubFetchMechanism.DesktopSync,
        desktopOriginated: true,
        lastVerifiedAt: row.lastVerifiedAt,
        lastRefreshAttemptAt: row.lastRefreshAttemptAt,
      })),
    })
  );
}

describeIfDb("factless desktop PR stub (ISS-8423)", () => {
  it("writes the row while claiming neither verification nor a refresh attempt", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fx = await baseFixture();
      const pr = await syncAndFindPr(fx, "feature/factless", {
        prNumber: PR_NUMBER,
      });

      expect(pr.fetchMechanism).toBe(GitHubFetchMechanism.DesktopSync);
      expect(pr.htmlUrl).toBe(
        `https://github.com/${NORMALIZED_REPO}/pull/${PR_NUMBER}`
      );
      expect(pr.title).toBeNull();
      expect(pr.lastVerifiedAt).toBeNull();
      expect(pr.lastRefreshAttemptAt).toBeNull();
      expect(pr.prState).toBe(GitHubPRState.Open);

      await expect(selectTargets(fx.organizationId)).resolves.toEqual([
        expect.objectContaining({
          number: PR_NUMBER,
          pullRequestDetailId: pr.id,
        }),
      ]);
    });
  });

  it("selects a stub an older build stamped as verified and attempted", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fx = await baseFixture();
      const pr = await syncAndFindPr(fx, "feature/legacy-stub", {
        prNumber: PR_NUMBER,
      });

      await stampClocks(pr.id, {
        lastVerifiedAt: PR_OBSERVED_AT,
        lastRefreshAttemptAt: PR_OBSERVED_AT,
      });

      await expect(selectTargets(fx.organizationId)).resolves.toEqual([
        expect.objectContaining({ pullRequestDetailId: pr.id }),
      ]);
    });
  });

  it("backs a stub off after an attempt instead of re-selecting it every tick", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fx = await baseFixture();
      const pr = await syncAndFindPr(fx, "feature/just-attempted", {
        prNumber: PR_NUMBER,
      });

      await stampClocks(pr.id, { lastRefreshAttemptAt: JUST_ATTEMPTED });

      await expect(selectTargets(fx.organizationId)).resolves.toEqual([]);
    });
  });

  it("stamps verification but not the retry clock for a state-only ref", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fx = await baseFixture();
      const pr = await syncAndFindPr(fx, "feature/state-only", {
        prNumber: PR_NUMBER,
        state: GitHubPRState.Open,
      });

      expect(pr.prState).toBe(GitHubPRState.Open);
      expect(pr.lastVerifiedAt).toEqual(PR_OBSERVED_AT);
      expect(pr.lastRefreshAttemptAt).toBeNull();
    });
  });

  it("keeps a state-only stub reachable across repeated desktop syncs", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fx = await baseFixture();
      const branchName = "feature/state-only-resync";
      const pr = await syncAndFindPr(fx, branchName, {
        prNumber: PR_NUMBER,
        state: GitHubPRState.Open,
      });

      await stampClocks(pr.id, { lastRefreshAttemptAt: STUB_WINDOW_ELAPSED });
      await expect(selectTargets(fx.organizationId)).resolves.toEqual([
        expect.objectContaining({ pullRequestDetailId: pr.id }),
      ]);

      const resynced = await syncAndFindPr(fx, branchName, {
        prNumber: PR_NUMBER,
        state: GitHubPRState.Open,
        observedAt: RESYNCED_AT.toISOString(),
      });
      await expect(selectTargets(fx.organizationId)).resolves.toEqual([
        expect.objectContaining({ pullRequestDetailId: pr.id }),
      ]);
      expect(resynced.lastVerifiedAt).toEqual(RESYNCED_AT);
      expect(resynced.lastRefreshAttemptAt).toEqual(STUB_WINDOW_ELAPSED);
    });
  });

  it("caps the stub cohort so the verified tail keeps its share of the batch", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fx = await baseFixture();
      const branchName = "feature/reserved-batch";
      await syncAndFindPr(fx, branchName, {
        prNumber: PR_NUMBER,
        title: "Seeded",
      });
      const branch = await findBranch(
        fx.organizationId,
        NORMALIZED_REPO,
        branchName
      );
      if (!branch) {
        throw new Error("branch did not materialize");
      }

      await seedDesktopPullRequests(fx.organizationId, branch.artifactId, [
        ...numbersFrom(STUB_NUMBER_BASE, 14).map((number) => ({
          number,
          title: null,
          lastVerifiedAt: null,
          lastRefreshAttemptAt: STUB_WINDOW_ELAPSED,
        })),
        ...numbersFrom(ORDINARY_NUMBER_BASE, 14).map((number) => ({
          number,
          title: `PR ${number}`,
          lastVerifiedAt: PR_OBSERVED_AT,
          lastRefreshAttemptAt: null,
        })),
        {
          number: BOTH_ARMS_NUMBER_BASE,
          title: null,
          lastVerifiedAt: null,
          lastRefreshAttemptAt: ORDINARY_WINDOW_ELAPSED,
        },
      ]);

      const targets = await selectTargets(fx.organizationId);
      const ids = targets.map((target) => target.pullRequestDetailId);

      expect(targets).toHaveLength(25);
      expect(new Set(ids).size).toBe(ids.length);
      expect(countInBand(targets, STUB_NUMBER_BASE)).toBe(12);
      expect(countInBand(targets, BOTH_ARMS_NUMBER_BASE)).toBe(1);
      expect(countInBand(targets, ORDINARY_NUMBER_BASE)).toBe(12);
    });
  });

  it("stamps both clocks for a fact-carrying ref and debounces it", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fx = await baseFixture();
      const pr = await syncAndFindPr(fx, "feature/with-facts", {
        prNumber: PR_NUMBER,
        title: "Add the widget",
      });

      expect(pr.title).toBe("Add the widget");
      expect(pr.lastVerifiedAt).toEqual(PR_OBSERVED_AT);
      expect(pr.lastRefreshAttemptAt).toEqual(PR_OBSERVED_AT);

      await expect(selectTargets(fx.organizationId)).resolves.toEqual([]);
    });
  });
});
