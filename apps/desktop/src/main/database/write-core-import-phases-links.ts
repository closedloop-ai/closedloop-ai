import { ArtifactRefMethod } from "@repo/api/src/types/session-artifact-link";
import { extractWorkItemOccurrences } from "../collectors/parsing/work-item-occurrences.js";
import { persistArtifactLinks } from "./artifact-link-persistence.js";
import { materializeAgentComponentInvocations } from "./component-invocations.js";
import type { Prisma } from "./generated/client.js";
import type { ImportSessionContext } from "./import-session-context.js";
import {
  COMMIT_SHA_CORRELATION_METHOD,
  NORMALIZED_PR_LINK_METHOD,
} from "./pr-link-maintenance.js";
import { stampSegmentWorkItemRefs } from "./segment-work-item-stamp.js";
import { persistNormalizedPullRequests } from "./write-core-pull-requests.js";

export async function importPhaseArtifactLinks(
  tx: Prisma.TransactionClient,
  ctx: ImportSessionContext
): Promise<{ capturedArtifactLinks: number }> {
  const { session, now, linkedArtifactRefs, log } = ctx;
  await tx.$executeRawUnsafe(
    "DELETE FROM session_artifact_links WHERE session_id = $1 AND method NOT IN ($2, $3, $4)",
    session.sessionId,
    COMMIT_SHA_CORRELATION_METHOD,
    NORMALIZED_PR_LINK_METHOD,
    ArtifactRefMethod.LaunchMetadata
  );
  const { captured: capturedArtifactLinks } = await persistArtifactLinks(
    tx,
    session.sessionId,
    linkedArtifactRefs,
    now,
    log
  );
  return { capturedArtifactLinks };
}

export async function importPhasePullRequests(
  tx: Prisma.TransactionClient,
  ctx: ImportSessionContext
): Promise<{ capturedPullRequests: number }> {
  const { session, harness, now, createdPrHeadBranches, pullRequestPreserved } =
    ctx;
  await tx.$executeRawUnsafe(
    "DELETE FROM session_artifact_links WHERE session_id = $1 AND method = $2",
    session.sessionId,
    NORMALIZED_PR_LINK_METHOD
  );
  const capturedPullRequests = await persistNormalizedPullRequests(
    tx,
    session,
    harness,
    now,
    createdPrHeadBranches,
    pullRequestPreserved
  );
  return { capturedPullRequests };
}

export async function importPhaseSegmentWorkItemRefs(
  tx: Prisma.TransactionClient,
  ctx: ImportSessionContext
): Promise<void> {
  await stampSegmentWorkItemRefs(
    tx,
    ctx.session.sessionId,
    extractWorkItemOccurrences(ctx.session)
  );
}

export async function importPhaseComponentInvocations(
  tx: Prisma.TransactionClient,
  ctx: ImportSessionContext
): Promise<{ invocationSetChanged: boolean }> {
  return await materializeAgentComponentInvocations(
    tx,
    ctx.session,
    ctx.mainId,
    ctx.now,
    ctx.harness,
    ctx.log,
    ctx.parsePolicy
  );
}
