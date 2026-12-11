import {
  type ArtifactRefRelation,
  ArtifactRefTargetKind,
} from "@repo/api/src/types/session-artifact-link";
import type { WorkItemOccurrence } from "../collectors/parsing/work-item-occurrences.js";
import { EVENT_INSERT_PARAM_CAP } from "./db-constants.js";
import type { Prisma } from "./generated/client.js";
import {
  resolveSegmentWorkItemRefs,
  type SegmentSpan,
  type WorkItemCandidate,
} from "./segment-work-item-ref.js";

async function readSegmentSpans(
  tx: Prisma.TransactionClient,
  sessionId: string
): Promise<(SegmentSpan & { workItemRef: string | null })[]> {
  const rows = await tx.sessionActivitySegment.findMany({
    where: { sessionId },
    select: {
      id: true,
      startMs: true,
      endMs: true,
      phase: true,
      workItemRef: true,
    },
  });
  return rows.map((row) => ({
    id: row.id,
    startMs: Number(row.startMs),
    endMs: Number(row.endMs),
    phase: row.phase,
    workItemRef: row.workItemRef ?? null,
  }));
}

async function readWorkItemCandidates(
  tx: Prisma.TransactionClient,
  sessionId: string
): Promise<WorkItemCandidate[]> {
  const rows = await tx.sessionArtifactLink.findMany({
    where: {
      sessionId,
      artifact: {
        kind: {
          in: [
            ArtifactRefTargetKind.ClosedloopArtifact,
            ArtifactRefTargetKind.PullRequest,
            ArtifactRefTargetKind.Branch,
          ],
        },
      },
    },
    select: {
      relation: true,
      isPrimary: true,
      artifact: {
        select: {
          slug: true,
          kind: true,
          prNumber: true,
          branchName: true,
          repoFullName: true,
        },
      },
    },
  });
  return rows.map((row) => ({
    slug: row.artifact.slug,
    kind: row.artifact.kind as ArtifactRefTargetKind,
    relation: row.relation as ArtifactRefRelation,
    isPrimary: row.isPrimary,
    occurredAtMs: null,
    prNumber: row.artifact.prNumber ?? null,
    branchName: row.artifact.branchName,
    repoFullName: row.artifact.repoFullName,
  }));
}

export async function stampSegmentWorkItemRefs(
  tx: Prisma.TransactionClient,
  sessionId: string,
  occurrences: readonly WorkItemOccurrence[]
): Promise<number> {
  const segments = await readSegmentSpans(tx, sessionId);
  if (segments.length === 0) {
    return 0;
  }
  const candidates = await readWorkItemCandidates(tx, sessionId);
  const refBySegmentId = resolveSegmentWorkItemRefs(
    segments,
    candidates,
    occurrences
  );

  let changed = 0;
  const idsByValue = new Map<string | null, string[]>();
  for (const segment of segments) {
    const value = refBySegmentId.get(segment.id) ?? null;
    if (value !== segment.workItemRef) {
      changed += 1;
    }
    const ids = idsByValue.get(value);
    if (ids) {
      ids.push(segment.id);
    } else {
      idsByValue.set(value, [segment.id]);
    }
  }

  const idsPerStatement = EVENT_INSERT_PARAM_CAP - 2;
  for (const [value, ids] of idsByValue) {
    for (let i = 0; i < ids.length; i += idsPerStatement) {
      const chunk = ids.slice(i, i + idsPerStatement);
      await tx.sessionActivitySegment.updateMany({
        where: {
          sessionId,
          id: { in: chunk },
          ...(value === null ? { workItemRef: { not: null } } : {}),
        },
        data: { workItemRef: value },
      });
    }
  }
  return changed;
}
