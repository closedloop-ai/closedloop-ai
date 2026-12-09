import { randomInt } from "node:crypto";
import { BranchStatus } from "@repo/api/src/types/branch";
import { GitHubPRState } from "@repo/api/src/types/github-status";
import { SessionMeshImpactMetric } from "@repo/api/src/types/session-mesh-impact";
import { ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { GitHubTargetMergeability } from "@repo/github/pull-request-target-mergeability";
import { log } from "@repo/observability/log";
import { FilterToken } from "@repo/observability/telemetry/filter-tokens";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { checkSessionMeshImpactEvidence } from "@/app/cron/audit-data-invariants/session-mesh-impact-evidence";
import {
  observePullRequestTargetConflict,
  recordPullRequestTargetConflictObservation,
} from "./pull-request-target-conflict-observer";

const organizations = createCommittedTestOrganizationTracker();
const start = new Date("2026-12-04T12:00:00.000Z");
let input: Parameters<typeof recordPullRequestTargetConflictObservation>[0];

describe.skipIf(!keys().DATABASE_URL)(
  "prospective target conflicts → durable observations and rollups (PostgreSQL)",
  () => {
    beforeEach(async () => {
      const organizationId = await organizations.create();
      const user = await createTestUser(organizationId);
      const branch = await withDb((db) =>
        db.artifact.create({
          data: {
            organizationId,
            createdById: user.id,
            type: ArtifactType.BRANCH,
            status: BranchStatus.Open,
            name: "Conflict observer proof",
            branch: {
              create: {
                organizationId,
                repositoryFullName: "example/conflict-proof",
                branchName: "feature/observed",
              },
            },
          },
        })
      );
      const pr = await withDb((db) =>
        db.pullRequestDetail.create({
          data: {
            organizationId,
            branchArtifactId: branch.id,
            repositoryFullName: "example/conflict-proof",
            githubId: String(randomInt(100_000_000, 999_999_999)),
            number: 1,
            prState: GitHubPRState.Open,
          },
        })
      );
      input = {
        organizationId,
        pullRequestDetailId: pr.id,
        providerPullRequestId: pr.githubId!,
        observedAt: start,
        targetRef: "main",
        headSha: "measured-head",
        targetSha: "measured-target",
        targetMergeability: GitHubTargetMergeability.Conflicting,
        prState: GitHubPRState.Open,
      };
    });
    afterEach(async () => {
      vi.restoreAllMocks();
      await organizations.cleanup();
    });

    it("deduplicates first-seen conflicts and counts only a later clean→conflicting transition", async () => {
      await record(0);
      await record(1);
      await record(2, GitHubTargetMergeability.Clean);
      await record(3);
      const rows = await observations();
      expect(rows).toHaveLength(4);
      expect(rows.map((row) => row.episodeStarted)).toEqual([
        false,
        false,
        false,
        true,
      ]);
      expect(rows[0]?.episodeKey).toBe(rows[1]?.episodeKey);
      expect(rows[3]?.episodeKey).not.toBe(rows[0]?.episodeKey);
      expect(await totals()).toEqual({
        value: 1,
        observations: 4,
        completeObservations: 3,
      });
    });

    it("retains explicit unknown/gap coverage and does not multiply an unresolved episode", async () => {
      await record(0);
      await record(1, GitHubTargetMergeability.Unknown);
      await record(2);
      await record(20 * 60);
      const rows = await observations();
      expect(rows.map((row) => row.episodeStarted)).toEqual([
        false,
        false,
        false,
        false,
      ]);
      expect(rows.map((row) => row.coverageGap)).toEqual([
        true,
        true,
        true,
        true,
      ]);
      expect(await totals()).toEqual({
        value: 0,
        observations: 4,
        completeObservations: 0,
      });
    });

    it.each([GitHubPRState.Closed, GitHubPRState.Merged])(
      "records known %s and deduplicates reopened warnings without claiming a known onset",
      async (prState) => {
        await record(0);
        await recordPullRequestTargetConflictObservation({
          ...input,
          observedAt: at(1),
          prState,
          targetMergeability: GitHubTargetMergeability.Unknown,
        });
        const closed = await state();
        expect(closed).toMatchObject({
          lastPrState: prState,
          lastState: GitHubTargetMergeability.Unknown,
          openEpisodeKey: null,
        });
        await record(2);
        const rows = await observations();
        expect(rows.map((row) => row.prState)).toEqual([
          GitHubPRState.Open,
          prState,
          GitHubPRState.Open,
        ]);
        expect(rows[0]?.episodeKey).not.toBe(rows[2]?.episodeKey);
        expect(await totals()).toEqual({
          value: 0,
          observations: 2,
          completeObservations: 0,
        });
      }
    );

    it("serializes racing probes and refuses an older clean observation after a newer conflict", async () => {
      await record(-1, GitHubTargetMergeability.Clean);
      await Promise.all([
        record(10),
        record(0, GitHubTargetMergeability.Clean),
      ]);
      expect(await state()).toMatchObject({
        lastObservedAt: at(10),
        lastState: GitHubTargetMergeability.Conflicting,
      });
      const before = (await observations()).length;
      expect(await record(0, GitHubTargetMergeability.Clean)).toBe(false);
      expect(await observations()).toHaveLength(before);
      expect((await totals()).value).toBe(1);
    });

    it("refuses a real PR under another organization even when provider identity matches", async () => {
      const foreign = await organizations.create();
      expect(
        await recordPullRequestTargetConflictObservation({
          ...input,
          organizationId: foreign,
        })
      ).toBe(false);
      expect(await observations()).toHaveLength(0);
      expect(
        await withDb((db) =>
          db.sessionMeshImpactFact.count({ where: { organizationId: foreign } })
        )
      ).toBe(0);
    });

    it("keeps a changed actual target distinct and records the resulting continuity gap", async () => {
      await record(0);
      await recordPullRequestTargetConflictObservation({
        ...input,
        observedAt: at(1),
        targetRef: "release/customer",
        targetSha: "actual-release-target",
      });
      const rows = await observations();
      expect(rows[1]).toMatchObject({
        targetRef: "release/customer",
        targetSha: "actual-release-target",
        headSha: "measured-head",
        coverageGap: true,
        episodeStarted: false,
      });
      expect(rows[0]?.episodeKey).not.toBe(rows[1]?.episodeKey);
      expect(await totals()).toEqual({
        value: 0,
        observations: 2,
        completeObservations: 0,
      });
    });

    it("reports corrupt persisted evidence on the monitored path, and the daily census recovers to zero", async () => {
      await record(0);
      const current = await state();
      expect(current).not.toBeNull();
      await withDb((db) =>
        db.sessionMeshTargetConflictState.update({
          where: { id: current!.id },
          data: { lastState: "corrupt" },
        })
      );
      const census = await checkSessionMeshImpactEvidence(10);
      expect(census.count).toBe(1);
      expect(census.sampleIds).toContain(current!.id);
      const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
      await observePullRequestTargetConflict({ ...input, observedAt: at(1) });
      expect(error).toHaveBeenCalledWith(
        "session_mesh_impact_evidence_invalid",
        expect.objectContaining({
          metric: FilterToken.DataInvariantSessionMeshImpactEvidence,
          value: 1,
          pullRequestDetailId: input.pullRequestDetailId,
        })
      );
      expect(await observations()).toHaveLength(1);
      await withDb((db) =>
        db.sessionMeshTargetConflictState.update({
          where: { id: current!.id },
          data: { lastState: GitHubTargetMergeability.Conflicting },
        })
      );
      expect((await checkSessionMeshImpactEvidence(10)).count).toBe(0);
    });

    it("does not invent unknown observations for old payloads or historical terminal PRs", async () => {
      expect(
        await recordPullRequestTargetConflictObservation({
          ...input,
          targetMergeability: undefined,
        })
      ).toBe(false);
      expect(
        await recordPullRequestTargetConflictObservation({
          ...input,
          prState: GitHubPRState.Merged,
        })
      ).toBe(false);
      expect(await observations()).toHaveLength(0);
      expect(await state()).toBeNull();
    });
  }
);

function at(seconds: number) {
  return new Date(start.getTime() + seconds * 1000);
}
function record(
  seconds: number,
  targetMergeability: GitHubTargetMergeability = GitHubTargetMergeability.Conflicting
) {
  return recordPullRequestTargetConflictObservation({
    ...input,
    observedAt: at(seconds),
    targetMergeability,
  });
}
function observations() {
  return withDb((db) =>
    db.sessionMeshTargetConflictObservation.findMany({
      where: {
        organizationId: input.organizationId,
        pullRequestDetailId: input.pullRequestDetailId,
      },
      orderBy: { observedAt: "asc" },
    })
  );
}
function state() {
  return withDb((db) =>
    db.sessionMeshTargetConflictState.findUnique({
      where: {
        organizationId_pullRequestDetailId: {
          organizationId: input.organizationId,
          pullRequestDetailId: input.pullRequestDetailId,
        },
      },
    })
  );
}
async function totals() {
  const result = await withDb((db) =>
    db.sessionMeshImpactFact.aggregate({
      where: {
        organizationId: input.organizationId,
        metric: SessionMeshImpactMetric.TargetConflictEpisodes,
      },
      _sum: { value: true, observations: true, completeObservations: true },
    })
  );
  return {
    value: Number(result._sum.value ?? 0),
    observations: result._sum.observations ?? 0,
    completeObservations: result._sum.completeObservations ?? 0,
  };
}
