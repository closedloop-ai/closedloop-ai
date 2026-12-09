import { randomUUID } from "node:crypto";
import { GitHubInstallationStatus, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  GitHubRepoSyncDeferralReason,
  GitHubRepoSyncTier,
  reconcileOrgRepoSyncStates,
} from "../../lib/github/github-repo-sync-state";

const env = keys();
const hasDatabase = !!env.DATABASE_URL;

const ORG_ID = randomUUID();
const INSTALLATION_ID = randomUUID();
const OWNER = `iss6579-${randomUUID().slice(0, 8)}`;
const COVERED_REPO = `${OWNER}/covered`;
const STALE_REPO = `${OWNER}/stale`;
const BRANCH_ARTIFACT_ID = randomUUID();

const SWEEP_STATE = {
  watermark: new Date("2026-08-01T00:00:00.000Z"),
  cursor: "cursor-page-2",
  lastSweptAt: new Date("2026-08-02T00:00:00.000Z"),
  consecutiveFailureCount: 3,
  nextRetryAt: new Date("2026-08-03T00:00:00.000Z"),
  deferredReason: GitHubRepoSyncDeferralReason.Budget,
};

const NOW = new Date("2026-08-19T12:00:00.000Z");

describe.skipIf(!hasDatabase)(
  "ISS-6579 repo sync-tier bulk upsert (real Postgres)",
  () => {
    beforeAll(async () => {
      await withDb(async (db) => {
        await db.organization.create({
          data: {
            id: ORG_ID,
            clerkId: `clerk_${ORG_ID}`,
            name: "ISS-6579 Repo Sync Tier Org",
            slug: `iss6579-${ORG_ID}`,
          },
          select: { id: true },
        });
        await db.gitHubInstallation.create({
          data: {
            id: INSTALLATION_ID,
            organizationId: ORG_ID,
            installationId: `iss6579-${randomUUID()}`,
            accountId: "acct-1",
            accountLogin: OWNER,
            accountType: "Organization",
            senderLogin: "sender",
            senderId: "sender-1",
            status: GitHubInstallationStatus.ACTIVE,
          },
          select: { id: true },
        });
        await db.gitHubInstallationRepository.createMany({
          data: [COVERED_REPO, STALE_REPO].map((fullName, index) => ({
            installationId: INSTALLATION_ID,
            githubRepoId: `iss6579-repo-${index}`,
            fullName,
            name: fullName.split("/")[1] ?? fullName,
            owner: OWNER,
            private: false,
          })),
        });
        await db.artifact.create({
          data: {
            id: BRANCH_ARTIFACT_ID,
            organizationId: ORG_ID,
            type: "BRANCH",
            name: "iss6579-branch",
            slug: `iss6579-branch-${BRANCH_ARTIFACT_ID.slice(0, 8)}`,
            status: "active",
          },
          select: { id: true },
        });
        await db.pullRequestDetail.create({
          data: {
            branchArtifactId: BRANCH_ARTIFACT_ID,
            organizationId: ORG_ID,
            repositoryFullName: STALE_REPO,
            number: 1,
          },
          select: { id: true },
        });
      });
    });

    beforeEach(async () => {
      await withDb(async (db) => {
        await db.gitHubRepoSyncState.deleteMany({
          where: { organizationId: ORG_ID },
        });
        await db.gitHubInstallationRepository.updateMany({
          where: { installationId: INSTALLATION_ID },
          data: { removedAt: null },
        });
      });
    });

    afterAll(async () => {
      await withDb(async (db) => {
        await db.gitHubRepoSyncState.deleteMany({
          where: { organizationId: ORG_ID },
        });
        await db.pullRequestDetail.deleteMany({
          where: { organizationId: ORG_ID },
        });
        await db.artifact.deleteMany({ where: { organizationId: ORG_ID } });
        await db.gitHubInstallationRepository.deleteMany({
          where: { installationId: INSTALLATION_ID },
        });
        await db.gitHubInstallation.deleteMany({
          where: { id: INSTALLATION_ID },
        });
        await db.organization.deleteMany({ where: { id: ORG_ID } });
      });
    });

    const findStates = () =>
      withDb((db) =>
        db.gitHubRepoSyncState.findMany({
          where: { organizationId: ORG_ID },
          orderBy: { repositoryFullName: "asc" },
        })
      );

    it("inserts new tier rows and, on re-run, updates only tier + lastTierEvaluatedAt", async () => {
      const inserted = await reconcileOrgRepoSyncStates(ORG_ID, { now: NOW });
      expect(inserted).toEqual({
        repoCount: 2,
        failedRepoCount: 0,
        settled: true,
      });

      const afterInsert = await findStates();
      expect(afterInsert.map((row) => row.repositoryFullName)).toEqual([
        COVERED_REPO,
        STALE_REPO,
      ]);
      for (const row of afterInsert) {
        expect(row.tier).toBe(GitHubRepoSyncTier.Installed);
        expect(row.lastTierEvaluatedAt).toEqual(NOW);
        expect(row.consecutiveFailureCount).toBe(0);
        expect(row.createdAt).toBeInstanceOf(Date);
        expect(row.updatedAt).toEqual(NOW);
        expect(row.watermark).toBeNull();
      }

      await withDb(async (db) => {
        await db.gitHubRepoSyncState.update({
          where: {
            organizationId_repositoryFullName: {
              organizationId: ORG_ID,
              repositoryFullName: STALE_REPO,
            },
          },
          data: SWEEP_STATE,
          select: { id: true },
        });
        await db.gitHubInstallationRepository.updateMany({
          where: { installationId: INSTALLATION_ID, fullName: STALE_REPO },
          data: { removedAt: new Date() },
        });
      });
      const staleBefore = afterInsert.find(
        (row) => row.repositoryFullName === STALE_REPO
      );

      const later = new Date(NOW.getTime() + 60_000);
      const reconciled = await reconcileOrgRepoSyncStates(ORG_ID, {
        now: later,
      });
      expect(reconciled).toEqual({
        repoCount: 2,
        failedRepoCount: 0,
        settled: true,
      });

      const afterUpdate = await findStates();
      const stale = afterUpdate.find(
        (row) => row.repositoryFullName === STALE_REPO
      );
      const covered = afterUpdate.find(
        (row) => row.repositoryFullName === COVERED_REPO
      );
      expect(covered?.tier).toBe(GitHubRepoSyncTier.Installed);
      expect(covered?.lastTierEvaluatedAt).toEqual(later);

      expect(stale?.id).toBe(staleBefore?.id);
      expect(stale?.tier).toBe(GitHubRepoSyncTier.Unsyncable);
      expect(staleBefore?.tier).toBe(GitHubRepoSyncTier.Installed);
      expect(stale?.lastTierEvaluatedAt).toEqual(later);
      expect(stale?.watermark).toEqual(SWEEP_STATE.watermark);
      expect(stale?.cursor).toBe(SWEEP_STATE.cursor);
      expect(stale?.lastSweptAt).toEqual(SWEEP_STATE.lastSweptAt);
      expect(stale?.consecutiveFailureCount).toBe(
        SWEEP_STATE.consecutiveFailureCount
      );
      expect(stale?.nextRetryAt).toEqual(SWEEP_STATE.nextRetryAt);
      expect(stale?.deferredReason).toBe(SWEEP_STATE.deferredReason);
    });

    it("preserves reconciler-owned sweep state through a conflict update of an evaluated repo", async () => {
      await reconcileOrgRepoSyncStates(ORG_ID, { now: NOW });
      await withDb((db) =>
        db.gitHubRepoSyncState.update({
          where: {
            organizationId_repositoryFullName: {
              organizationId: ORG_ID,
              repositoryFullName: COVERED_REPO,
            },
          },
          data: SWEEP_STATE,
          select: { id: true },
        })
      );
      const before = (await findStates()).find(
        (row) => row.repositoryFullName === COVERED_REPO
      );

      const later = new Date(NOW.getTime() + 120_000);
      await reconcileOrgRepoSyncStates(ORG_ID, { now: later });

      const after = (await findStates()).find(
        (row) => row.repositoryFullName === COVERED_REPO
      );
      expect(after?.id).toBe(before?.id);
      expect(after?.createdAt).toEqual(before?.createdAt);
      expect(after?.tier).toBe(GitHubRepoSyncTier.Installed);
      expect(after?.lastTierEvaluatedAt).toEqual(later);
      expect(after?.watermark).toEqual(SWEEP_STATE.watermark);
      expect(after?.cursor).toBe(SWEEP_STATE.cursor);
      expect(after?.lastSweptAt).toEqual(SWEEP_STATE.lastSweptAt);
      expect(after?.consecutiveFailureCount).toBe(
        SWEEP_STATE.consecutiveFailureCount
      );
      expect(after?.nextRetryAt).toEqual(SWEEP_STATE.nextRetryAt);
      expect(after?.deferredReason).toBe(SWEEP_STATE.deferredReason);
      expect(after?.updatedAt).toEqual(later);
      expect(after?.updatedAt).not.toEqual(before?.updatedAt);
    });
  }
);
