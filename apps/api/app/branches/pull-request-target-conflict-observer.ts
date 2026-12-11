import { GitHubPRState } from "@repo/api/src/types/github-status";
import { SessionMeshImpactMetric } from "@repo/api/src/types/session-mesh-impact";
import { Prisma, withDb } from "@repo/database";
import { normalizeGitHubTargetMergeability } from "@repo/github/pull-request-target-mergeability";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { v7 as uuidv7 } from "uuid";
import { reportSessionMeshImpactEvidenceInvalid } from "@/lib/observability/session-mesh-impact-evidence";
import {
  TargetConflictEvidenceError,
  transitionTargetConflictEpisode,
} from "./target-conflict-episodes";

export async function recordPullRequestTargetConflictObservation(input: {
  organizationId: string;
  pullRequestDetailId: string;
  providerPullRequestId: string;
  prState: GitHubPRState;
  observedAt: Date;
  targetRef: string;
  headSha: string | null | undefined;
  targetSha: string | null | undefined;
  targetMergeability: unknown;
}): Promise<boolean> {
  if (
    (input.prState === GitHubPRState.Open &&
      input.targetMergeability === undefined) ||
    !input.targetRef.trim() ||
    !input.headSha?.trim() ||
    !input.targetSha?.trim()
  ) {
    return false;
  }
  const headSha = input.headSha;
  const targetSha = input.targetSha;
  const state = normalizeGitHubTargetMergeability(input.targetMergeability);
  const recorded = await withDb.tx(async (db) => {
    const authorized = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT id FROM pull_request_detail
      WHERE id = ${input.pullRequestDetailId}::uuid
        AND organization_id = ${input.organizationId}::uuid
        AND github_id = ${input.providerPullRequestId}
      FOR UPDATE
    `);
    if (authorized.length !== 1) {
      return false;
    }
    const key = {
      organizationId: input.organizationId,
      pullRequestDetailId: input.pullRequestDetailId,
    };
    const previous = await db.sessionMeshTargetConflictState.findUnique({
      where: { organizationId_pullRequestDetailId: key },
    });
    const transition = transitionTargetConflictEpisode({
      previous,
      observedAt: input.observedAt,
      targetRef: input.targetRef,
      state,
      prState: input.prState,
      newEpisodeKey: uuidv7(),
    });
    if (!transition) {
      return false;
    }
    if (
      input.prState !== GitHubPRState.Open &&
      (!previous || previous.lastPrState !== GitHubPRState.Open)
    ) {
      return false;
    }
    const observation = await db.sessionMeshTargetConflictObservation.create({
      data: {
        ...key,
        providerPullRequestId: input.providerPullRequestId,
        targetRef: input.targetRef,
        headSha,
        targetSha,
        state,
        prState: input.prState,
        observedAt: input.observedAt,
        episodeKey: transition.episodeKey,
        episodeStarted: transition.episodeStarted,
        coverageGap: transition.coverageGap,
      },
      select: { id: true },
    });
    const data = {
      targetRef: input.targetRef,
      headSha,
      targetSha,
      lastState: state,
      lastPrState: input.prState,
      lastObservedAt: input.observedAt,
      openEpisodeKey: transition.openEpisodeKey,
      openEpisodeStartedAt: transition.openEpisodeStartedAt,
      gapSince: transition.gapSince,
    };
    await db.sessionMeshTargetConflictState.upsert({
      select: { id: true },
      where: { organizationId_pullRequestDetailId: key },
      create: { ...key, ...data, coverageStartedAt: input.observedAt },
      update: data,
    });
    await db.$executeRaw(Prisma.sql`
      SELECT mesh_impact_put(
        ${input.organizationId}::uuid,
        ${`conflict-observation:${observation.id}`},
        ${SessionMeshImpactMetric.TargetConflictEpisodes},
        NULL::uuid,
        ${input.observedAt}::timestamp,
        ${transition.episodeStarted ? 1 : 0}::numeric,
        ${input.prState === GitHubPRState.Open ? 1 : 0}::integer,
        ${input.prState === GitHubPRState.Open && transition.complete ? 1 : 0}::integer
      )
    `);
    return true;
  });
  return recorded;
}

export async function observePullRequestTargetConflict(
  input: Parameters<typeof recordPullRequestTargetConflictObservation>[0]
): Promise<void> {
  try {
    await recordPullRequestTargetConflictObservation(input);
  } catch (error) {
    if (error instanceof TargetConflictEvidenceError) {
      reportSessionMeshImpactEvidenceInvalid(input);
      return;
    }
    log.error("pull_request_target_conflict_observation_failed", {
      organizationId: input.organizationId,
      pullRequestDetailId: input.pullRequestDetailId,
      providerPullRequestId: input.providerPullRequestId,
      observedAt: input.observedAt.toISOString(),
      error: parseError(error),
    });
  }
}
